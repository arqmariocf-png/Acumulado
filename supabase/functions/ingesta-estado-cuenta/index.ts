// Edge function: recibe un estado de cuenta (CSV, Excel con el formato
// canónico de SPEC.md sección 2, o PDF de BanBajío -- ver _shared/ingesta/
// estado-cuenta.ts y pdf-estado-cuenta.ts), lo parsea, y deja los
// movimientos insertados con estado_clasificacion='pendiente_revision'
// (el default de la tabla). NO corre el motor de conciliación -- eso es un
// paso aparte (llamar a motor-conciliacion con el archivoId que devuelve
// esta función), a propósito: separa "¿el archivo se pudo leer?" de
// "¿qué tan bien clasificó el motor?" como dos resultados distintos que el
// frontend puede mostrar por separado.
//
// POST multipart/form-data: file, empresaId, cuentaId
//
// El parser de Excel usa xlsx@0.18.5 de npm -- ver _shared/ingesta/
// xlsx-cargador.ts para por qué no se pudo usar la distribución parchada
// del CDN de SheetJS (el bundler de edge functions de Supabase la rechaza)
// y qué mitigación queda mientras tanto (límite de tamaño de archivo).
//
// PDF: BanBajío, BBVA, Banorte y Santander son, hasta ahora, los bancos de
// Grupo Loma con un parser de PDF real -- cada uno tiene su propio layout
// (ver pdf-estado-cuenta.ts, pdf-estado-cuenta-bbva.ts,
// pdf-estado-cuenta-banorte.ts y pdf-estado-cuenta-santander.ts
// respectivamente, validados cada uno contra un PDF real distinto). Qué
// parser usar se decide consultando el banco de la cuenta
// (cuentas_bancarias.banco), NO el contenido del archivo -- un banco sin
// parser NO se debe intentar adivinar con el mismo regex de otro banco.

import { clienteServicio, obtenerPerfilAutenticado, empresaOperableEnModulo, puedeEscribirEnEmpresa, respuestaSoloConsulta } from "../_shared/supabase-clients.ts";
import { jsonResponse, respuestaCors } from "../_shared/cors.ts";
import { parseCsv, filasAObjetos } from "../_shared/ingesta/csv.ts";
import { hojaAFilas } from "../_shared/ingesta/xlsx-cargador.ts";
import { pdfAPosiciones, pdfATexto } from "../_shared/ingesta/pdf-cargador.ts";
import { parsearPdfEstadoCuentaBanBajio, type ResultadoParseoPdf } from "../_shared/ingesta/pdf-estado-cuenta.ts";
import { parsearPaginasBBVA } from "../_shared/ingesta/pdf-estado-cuenta-bbva.ts";
import { parsearPdfEstadoCuentaBanorte, type SaldoPrevioConocido } from "../_shared/ingesta/pdf-estado-cuenta-banorte.ts";
import { parsearPdfEstadoCuentaSantander } from "../_shared/ingesta/pdf-estado-cuenta-santander.ts";
import { corteDeArchivo, hoyMexicoIso } from "../_shared/ingesta/corte-estado-cuenta.ts";
import {
  construirIndiceCampos,
  encabezadosFaltantes,
  filtrarMovimientosNuevos,
  revisarSaldosCalculados,
  mapearFilaEstadoCuenta,
  normalizarEncabezadoEstadoCuenta,
  type FilaEstadoCuentaMapeada,
} from "../_shared/ingesta/estado-cuenta.ts";

const TAMANO_MAXIMO_BYTES = 10 * 1024 * 1024; // 10 MB

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return respuestaCors();

  try {
    const perfil = await obtenerPerfilAutenticado(req);
    if (!perfil) return jsonResponse({ error: "No autenticado" }, 401);
    if (perfil.soloConsulta) return respuestaSoloConsulta();

    const form = await req.formData();
    const empresaId = String(form.get("empresaId") ?? "");
    const cuentaId = String(form.get("cuentaId") ?? "");
    const archivo = form.get("file") as File | null;

    if (!empresaId || !cuentaId || !archivo) {
      return jsonResponse({ error: "empresaId, cuentaId y file son requeridos" }, 400);
    }
    if (!puedeEscribirEnEmpresa(perfil, empresaId) || !(await empresaOperableEnModulo(req, empresaId, "conciliacion"))) {
      return jsonResponse({ error: "Sin permiso para cargar archivos de esta empresa" }, 403);
    }
    if (archivo.size > TAMANO_MAXIMO_BYTES) {
      return jsonResponse({ error: `El archivo excede el tamaño máximo permitido (${TAMANO_MAXIMO_BYTES / 1024 / 1024} MB)` }, 400);
    }

    const dbServicio = clienteServicio();

    const rutaStorage = `estados-cuenta/${empresaId}/${cuentaId}/${Date.now()}-${archivo.name}`;
    const bytes = new Uint8Array(await archivo.arrayBuffer());
    const { error: errUpload } = await dbServicio.storage.from("cargas").upload(rutaStorage, bytes, {
      contentType: archivo.type || "application/octet-stream",
    });
    if (errUpload) return jsonResponse({ error: `No se pudo guardar el archivo: ${errUpload.message}` }, 500);

    const { data: archivoRow, error: errArchivo } = await dbServicio
      .from("archivos_cargados")
      .insert({
        empresa_id: empresaId,
        tipo: "estado_cuenta",
        nombre_original: archivo.name,
        storage_path: rutaStorage,
        cargado_por: perfil.id,
        estado: "procesando",
      })
      .select("id")
      .single();
    if (errArchivo) return jsonResponse({ error: errArchivo.message }, 500);
    const archivoId = archivoRow.id;

    const esPdf = archivo.name.toLowerCase().endsWith(".pdf");
    const movimientosMapeados: FilaEstadoCuentaMapeada[] = [];
    const erroresPorFila: { fila: number; errores: string[] }[] = [];
    let saldoCierre: { fecha: string; saldo: number } | null = null;
    // Texto del documento del que se lee hasta qué fecha llega (ver
    // corte-estado-cuenta.ts). Vacío en CSV/Excel.
    let textoCorte = "";
    let saldosCalculados = false;

    if (esPdf) {
      const { data: cuentaRow, error: errCuenta } = await dbServicio.from("cuentas_bancarias").select("banco, ultimos_4").eq("id", cuentaId).single();
      if (errCuenta || !cuentaRow) {
        await marcarArchivoError(dbServicio, archivoId, "No se encontró la cuenta bancaria seleccionada");
        return jsonResponse({ error: "No se encontró la cuenta bancaria seleccionada", archivoId }, 400);
      }

      // Último saldo ya cargado de la cuenta: ancla para el "Detalle de
      // Movimientos" de Banorte cuando el export llega sin la fila "Total:"
      // (caso real 3-nov-2026, Ergodinova). Mismo orden con que se leen los
      // saldos del día: fecha y luego el orden dentro del archivo.
      let saldoPrevio: SaldoPrevioConocido | null = null;
      if (cuentaRow.banco === "Banorte") {
        const { data: ultimo } = await dbServicio
          .from("movimientos")
          .select("saldo, fecha_pago")
          .eq("cuenta_id", cuentaId)
          .not("saldo", "is", null)
          .order("fecha_pago", { ascending: false })
          .order("orden_en_archivo", { ascending: false, nullsFirst: false })
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (ultimo && ultimo.saldo != null) saldoPrevio = { saldo: Number(ultimo.saldo), fecha: String(ultimo.fecha_pago) };
      }

      const parserPorBanco: Record<string, (bytes: Uint8Array) => Promise<ResultadoParseoPdf>> = {
        BanBajio: async (b) => {
          const t = await pdfATexto(b);
          textoCorte = t;
          return parsearPdfEstadoCuentaBanBajio(t);
        },
        // ultimos_4 bloquea el PDF de OTRA cuenta subido por error (caso real
        // 17-sep-2026, PDF de 7382 cargado como 9954) -- ver extraerNumeroCuentaBBVA.
        BBVA: async (b) => {
          const paginas = await pdfAPosiciones(b);
          textoCorte = (paginas[0] ?? []).map((i) => i.texto).join(" ");
          return parsearPaginasBBVA(paginas, cuentaRow.ultimos_4);
        },
        // ultimos_4 permite desambiguar cuando el PDF trae más de un
        // producto (ej. cuenta + inversión) -- ver comentario del
        // encabezado de pdf-estado-cuenta-banorte.ts.
        Banorte: async (b) => {
          const t = await pdfATexto(b);
          textoCorte = t;
          return parsearPdfEstadoCuentaBanorte(t, cuentaRow.ultimos_4, saldoPrevio);
        },
        Santander: async (b) => {
          const t = await pdfATexto(b);
          textoCorte = t;
          return parsearPdfEstadoCuentaSantander(t);
        },
      };
      const parser = parserPorBanco[cuentaRow.banco];
      if (!parser) {
        const msg = `Carga de PDF todavía no soportada para ${cuentaRow.banco} -- sube el CSV/Excel con el formato canónico mientras tanto, o comparte un PDF real de este banco para agregar soporte.`;
        await marcarArchivoError(dbServicio, archivoId, msg);
        return jsonResponse({ error: msg, archivoId }, 400);
      }

      const resultado = await parser(bytes);
      if (resultado.errorDocumento) {
        await marcarArchivoError(dbServicio, archivoId, resultado.errorDocumento);
        return jsonResponse({ error: resultado.errorDocumento, archivoId }, 400);
      }
      erroresPorFila.push(...resultado.erroresPorFila);
      movimientosMapeados.push(...resultado.movimientos);
      saldosCalculados = resultado.saldosCalculados === true;
      // Estado de cuenta sin movimientos en el periodo (9-nov-2026, Delia:
      // Constructora, Banorte 7529, octubre): se guarda UN renglón de saldo
      // en cero al corte para que fn_saldos_diario_cuenta y Tesorería vean
      // el saldo del banco a esa fecha; ya clasificado (N/A) para que el
      // motor no lo busque contra CFDI. Si se vuelve a subir el mismo
      // estado, filtrarMovimientosNuevos lo detecta como existente.
      if (resultado.movimientos.length === 0 && resultado.erroresPorFila.length === 0 && resultado.saldoCierre) {
        saldoCierre = resultado.saldoCierre;
        movimientosMapeados.push({
          fechaPago: saldoCierre.fecha,
          fechaOrden: null,
          folio: null,
          proyecto: null,
          nombreRazonSocial: "Saldo al corte del estado de cuenta (sin movimientos en el periodo)",
          cargoTotal: 0,
          abonoTotal: null,
          saldo: saldoCierre.saldo,
          referenciaTipo: null,
          referenciaNumero: null,
          factura: "N/A - SIN MOVIMIENTOS EN EL PERIODO",
          comentarios: null,
          observacion: `El estado de cuenta ${archivo.name} no trae movimientos en el periodo; este renglón solo registra el saldo del banco al corte.`,
        });
      }
    } else {
      const filas = archivo.name.toLowerCase().endsWith(".csv")
        ? parseCsv(new TextDecoder("utf-8").decode(bytes))
        : hojaAFilas(bytes);

      const objetos = filasAObjetos(filas, normalizarEncabezadoEstadoCuenta);
      if (objetos.length === 0) {
        await marcarArchivoError(dbServicio, archivoId, "El archivo no tiene filas de datos");
        return jsonResponse({ error: "El archivo no tiene filas de datos", archivoId }, 400);
      }

      const indice = construirIndiceCampos(Object.keys(objetos[0]));
      const faltantes = encabezadosFaltantes(indice);
      if (faltantes.length > 0) {
        const msg = `Faltan columnas requeridas: ${faltantes.join(", ")}`;
        await marcarArchivoError(dbServicio, archivoId, msg);
        return jsonResponse({ error: msg, archivoId }, 400);
      }

      objetos.forEach((obj, i) => {
        const resultado = mapearFilaEstadoCuenta(obj, indice, i + 1);
        if (resultado.movimiento) {
          movimientosMapeados.push(resultado.movimiento);
        } else {
          erroresPorFila.push({ fila: resultado.fila, errores: resultado.errores });
        }
      });
    }

    // Evita duplicar movimientos cuando el archivo se traslapa con uno ya
    // cargado antes para esta cuenta (ej. tesorería sube la actualización
    // del mes todos los días, y cada archivo repite los movimientos de días
    // anteriores) -- ver filtrarMovimientosNuevos en estado-cuenta.ts para
    // la llave que se usa (Fecha + Monto + Referencia).
    // Solo las fechas del archivo y por páginas (4-dic-2026): antes se leía
    // toda la cuenta sin paginar y PostgREST corta en 1,000 renglones; las
    // cuentas que pasaron de 1,000 (BBVA 5859 de AEP, Banorte 7022 de ERG)
    // ya no veían lo reciente y cada carga diaria volvía a meter los días
    // anteriores.
    const fechasArchivo = movimientosMapeados.map((m) => m.fechaPago).filter(Boolean).sort();
    const existentesDb: { fecha_pago: string; cargo_total: number | null; abono_total: number | null; referencia_numero: string | null; saldo: number | null }[] = [];
    if (fechasArchivo.length > 0) {
      for (let desde = 0; ; desde += 1000) {
        const { data: pagina, error: errExistentes } = await dbServicio
          .from("movimientos")
          .select("fecha_pago, cargo_total, abono_total, referencia_numero, saldo")
          .eq("cuenta_id", cuentaId)
          .gte("fecha_pago", fechasArchivo[0])
          .lte("fecha_pago", fechasArchivo[fechasArchivo.length - 1])
          .order("id")
          .range(desde, desde + 999);
        if (errExistentes) {
          await marcarArchivoError(dbServicio, archivoId, errExistentes.message);
          return jsonResponse({ error: errExistentes.message, archivoId }, 500);
        }
        existentesDb.push(...(pagina ?? []));
        if (!pagina || pagina.length < 1000) break;
      }
    }
    const existentes = (existentesDb ?? [])
      .map((e) => ({ fechaPago: e.fecha_pago as string, monto: (e.cargo_total ?? e.abono_total) as number | null, referenciaNumero: e.referencia_numero as string | null, esCargo: e.cargo_total != null }))
      .filter((e): e is { fechaPago: string; monto: number; referenciaNumero: string | null; esCargo: boolean } => e.monto != null);

    const { nuevos, omitidosPorExistentes } = filtrarMovimientosNuevos(movimientosMapeados, existentes);
    if (saldosCalculados) {
      const errSaldos = revisarSaldosCalculados(
        movimientosMapeados,
        existentesDb.map((e) => ({ fechaPago: e.fecha_pago, monto: Number(e.cargo_total ?? e.abono_total), referenciaNumero: e.referencia_numero, esCargo: e.cargo_total != null, saldo: e.saldo == null ? null : Number(e.saldo) })),
        nuevos.length,
      );
      if (errSaldos) {
        await marcarArchivoError(dbServicio, archivoId, errSaldos);
        return jsonResponse({ error: errSaldos, archivoId }, 400);
      }
    }
    // Posición de cada movimiento dentro del archivo (orden real de la cadena
    // de saldos del banco): con ella fn_saldos_diario_cuenta sabe cuál es el
    // último saldo del día aunque todos los renglones se inserten en el mismo
    // instante -- ver migración movimientos_orden_y_saldo_determinista.
    const ordenEnArchivo = new Map(movimientosMapeados.map((m, i) => [m, i + 1]));
    const filasProcesadas = nuevos.map((m) => filaAMovimiento(m, empresaId, cuentaId, archivoId, perfil.id, ordenEnArchivo.get(m) ?? null));

    if (filasProcesadas.length > 0) {
      const { error: errInsert } = await dbServicio.from("movimientos").insert(filasProcesadas);
      if (errInsert) {
        await marcarArchivoError(dbServicio, archivoId, errInsert.message);
        return jsonResponse({ error: errInsert.message, archivoId }, 500);
      }
    }

    await dbServicio
      .from("archivos_cargados")
      .update({
        estado: "completado",
        filas_procesadas: filasProcesadas.length,
        filas_error: erroresPorFila.length,
        detalle_error: erroresPorFila.length > 0 ? JSON.stringify(erroresPorFila.slice(0, 50)) : null,
        completed_at: new Date().toISOString(),
      })
      .eq("id", archivoId);

    // Hasta qué fecha llega este estado de cuenta: la que declara el PDF
    // (corte, fin de periodo o generación), si no la del último movimiento
    // que trae; nunca después de hoy. Se registra aunque no haya entrado
    // ningún renglón nuevo: así Finanzas sabe que la cuenta está al día
    // (19-nov-2026, Mallas y Clavos: seis cargas "al 17" sin movimientos
    // nuevos y la hoja seguía diciendo "al 13/11, falta subir lo más
    // reciente").
    const ultimoDelArchivo = movimientosMapeados.reduce<string | null>((max, m) => (m.fechaPago && (!max || m.fechaPago > max) ? m.fechaPago : max), null);
    // El nombre del archivo también cuenta ("ESTADO DE CUENTA AL 20 DE
    // NOVIEMBRE.pdf"): los exports diarios de BBVA no declaran corte en el
    // texto (20-nov-2026).
    // El "Listado de movimientos" de BBVA es lo contable: aunque el nombre o
    // el periodo digan "al 4", llega hasta su último movimiento.
    const estadoCuentaAl = saldosCalculados
      ? ultimoDelArchivo
      : corteDeArchivo(textoCorte, archivo.name ?? "", ultimoDelArchivo, hoyMexicoIso());
    let avisoEstadoCuentaAl: string | null = null;
    if (estadoCuentaAl) {
      const { error: errAl } = await dbServicio.rpc("fn_cuenta_registrar_estado_cuenta", { p_cuenta_id: cuentaId, p_al: estadoCuentaAl });
      if (errAl) avisoEstadoCuentaAl = `No se pudo registrar la fecha del estado de cuenta: ${errAl.message}`;
    }
    const fechaCorta = (iso: string) => iso.split("-").reverse().join("/");
    const sinNuevosConCorte = !saldoCierre && filasProcesadas.length === 0 && omitidosPorExistentes > 0 && !!estadoCuentaAl;

    const partes = saldoCierre
      ? [`el estado de cuenta no trae movimientos en el periodo; se registró el saldo al corte de $${saldoCierre.saldo.toLocaleString("es-MX", { minimumFractionDigits: 2 })} al ${saldoCierre.fecha}${filasProcesadas.length === 0 ? " (ya estaba registrado)" : ""}`]
      : sinNuevosConCorte
        ? [
            `el estado de cuenta llega al ${fechaCorta(estadoCuentaAl!)} y no trae movimientos nuevos: los ${omitidosPorExistentes} que trae ya estaban cargados${ultimoDelArchivo ? `; el saldo de la cuenta sigue en el del último movimiento (${fechaCorta(ultimoDelArchivo)})` : ""}. La cuenta queda al día hasta el ${fechaCorta(estadoCuentaAl!)}`,
          ]
        : [`${filasProcesadas.length} movimiento(s) nuevo(s) guardados${estadoCuentaAl ? `; la cuenta queda al día hasta el ${fechaCorta(estadoCuentaAl)}` : ""}`];
    if (omitidosPorExistentes > 0 && !sinNuevosConCorte) partes.push(`${omitidosPorExistentes} ya existían y no se duplicaron`);
    if (avisoEstadoCuentaAl) partes.push(avisoEstadoCuentaAl);
    if (erroresPorFila.length > 0) partes.push(`${erroresPorFila.length} pendiente(s) de revisar (no bloquean la carga)`);
    const mensaje = `Archivo cargado. ${partes.join(", ")}.`;

    return jsonResponse({
      archivoId,
      archivoCargado: true,
      mensaje,
      filasProcesadas: filasProcesadas.length,
      filasConError: erroresPorFila.length,
      omitidosPorExistentes,
      estadoCuentaAl,
      erroresPorFila: erroresPorFila.slice(0, 50),
      siguientePaso: "Llamar a motor-conciliacion con { empresaId, archivoId } para clasificar estos movimientos.",
    });
  } catch (e) {
    return jsonResponse({ error: String(e) }, 500);
  }
});

async function marcarArchivoError(dbServicio: ReturnType<typeof clienteServicio>, archivoId: string, mensaje: string) {
  await dbServicio.from("archivos_cargados").update({ estado: "error", detalle_error: mensaje }).eq("id", archivoId);
}

function filaAMovimiento(m: FilaEstadoCuentaMapeada, empresaId: string, cuentaId: string, archivoId: string, creadoPor: string, ordenEnArchivo: number | null) {
  return {
    empresa_id: empresaId,
    cuenta_id: cuentaId,
    archivo_id: archivoId,
    orden_en_archivo: ordenEnArchivo,
    folio: m.folio,
    fecha_pago: m.fechaPago,
    fecha_orden: m.fechaOrden,
    proyecto: m.proyecto,
    nombre_razon_social: m.nombreRazonSocial,
    cargo_total: m.cargoTotal,
    abono_total: m.abonoTotal,
    saldo: m.saldo,
    referencia_tipo: m.referenciaTipo,
    referencia_numero: m.referenciaNumero,
    factura: m.factura,
    comentarios: m.comentarios,
    observacion: m.observacion,
    created_by: creadoPor,
  };
}

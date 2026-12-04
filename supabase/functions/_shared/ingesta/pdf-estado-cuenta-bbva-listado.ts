// Cuarto formato de BBVA: "Listado de movimientos" (4-dic-2026, Delia subió
// "ESTADO DE CUENTA AL 4 DE DICIEMBRE.pdf" de AEP 5859 y CSC 9954 y la carga
// decía "No se pudo determinar el año del periodo en el PDF"). Es lo que
// BBVA empresas descarga ahora desde la consulta de movimientos:
//
//   Listado de movimientos
//   Titular  ACEROS Y ENVASADOS…        Saldo final contable  176636.99 MXN
//   Cuenta   007405080194615859          Periodo  28/11/2026-04/12/2026
//   FECHA OP | CONCEPTO | DESCRIPCIÓN | IMPORTE
//   02/12/2026   PREST. 9863153629…   COBRO AUTOMATICO RECIBO…   -49,355.21 MXN
//
// Diferencias con los otros tres formatos:
//   - Un solo IMPORTE con signo y "MXN" (negativo = cargo); los centavos a
//     veces vienen con un dígito ("-5,263.5 MXN", "0.53 MXN").
//   - NO trae saldo por renglón: solo "Saldo final contable" en el
//     encabezado. Los renglones vienen del más reciente al más viejo, así
//     que el saldo de cada uno se calcula hacia atrás desde el saldo final
//     (el más reciente queda con el saldo final; cada anterior = el
//     siguiente − su importe).
//   - CONCEPTO y DESCRIPCIÓN ocupan dos líneas cada uno, arriba y abajo de la
//     línea de la fecha y el importe; se juntan por posición (columna por x0,
//     renglón por cercanía en y a la fecha).
//   - "Cuenta" es la CLABE de 18 dígitos.
//   - Cada página dice "k de N": si falta una página el saldo calculado
//     hacia atrás saldría mal, así que se bloquea.

import type { ResultadoParseoPdf } from "./pdf-estado-cuenta.ts";
import type { FilaEstadoCuentaMapeada } from "./estado-cuenta.ts";
import type { ItemPdfPosicionado } from "./pdf-tipos.ts";

const RE_FECHA = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const RE_IMPORTE = /^(-?)([\d,]*\d(?:\.\d{1,2})?)\s*MXN$/;
const RE_PAGINA = /^(\d+)\s+de\s+(\d+)$/;
const RE_PERIODO = /^(\d{2})\/(\d{2})\/(\d{4})\s*-\s*(\d{2})\/(\d{2})\/(\d{4})$/;
/** Distancia en y entre la línea de la fecha y las líneas de concepto y
 * descripción del mismo renglón (en el PDF real ±6.3; los renglones van
 * cada ~42). */
const TOLERANCIA_Y = 12;

const aNumero = (t: string) => Number(t.replace(/,/g, ""));
const redondear = (n: number) => Math.round(n * 100) / 100;

interface Encabezado {
  /** y de la fila "FECHA OP … IMPORTE" en esa página (null si la página no la trae). */
  y: number;
  xConcepto: number;
  xDescripcion: number;
  xImporte: number;
}

function encabezadoDePagina(items: ItemPdfPosicionado[]): Encabezado | null {
  const fecha = items.find((i) => i.texto === "FECHA OP");
  if (!fecha) return null;
  const enFila = (t: string) => items.find((i) => i.texto === t && Math.abs(i.y - fecha.y) < 2);
  const concepto = enFila("CONCEPTO");
  const descripcion = enFila("DESCRIPCIÓN") ?? enFila("DESCRIPCION");
  const importe = enFila("IMPORTE");
  if (!concepto || !descripcion || !importe) return null;
  return { y: fecha.y, xConcepto: concepto.x0, xDescripcion: descripcion.x0, xImporte: importe.x1 };
}

/** ¿Es el "Listado de movimientos" de BBVA? */
export function esFormatoListadoBBVA(paginas: ItemPdfPosicionado[][]): boolean {
  const primera = paginas[0] ?? [];
  return primera.some((i) => i.texto === "Listado de movimientos") && paginas.some((p) => encabezadoDePagina(p) != null);
}

/** Valor a la derecha de una etiqueta del encabezado ("Saldo final", "Cuenta", "Periodo"). */
function valorDeEtiqueta(items: ItemPdfPosicionado[], etiqueta: string): string | null {
  const et = items.find((i) => i.texto === etiqueta);
  if (!et) return null;
  const candidatos = items
    .filter((i) => Math.abs(i.y - et.y) < 2 && i.x0 > et.x1 && i !== et)
    .sort((a, b) => a.x0 - b.x0);
  // El valor es el primero a la derecha que no sea otra etiqueta conocida.
  return candidatos[0]?.texto ?? null;
}

export function datosListadoBBVA(paginas: ItemPdfPosicionado[][]): {
  saldoFinal: number | null;
  clabe: string | null;
  periodoDesde: string | null;
  periodoHasta: string | null;
} {
  const primera = paginas[0] ?? [];
  const saldoTxt = valorDeEtiqueta(primera, "Saldo final");
  const mSaldo = saldoTxt?.match(RE_IMPORTE);
  const cuenta = valorDeEtiqueta(primera, "Cuenta");
  const periodo = valorDeEtiqueta(primera, "Periodo")?.match(RE_PERIODO);
  return {
    saldoFinal: mSaldo ? (mSaldo[1] === "-" ? -1 : 1) * aNumero(mSaldo[2]) : null,
    clabe: cuenta && /^\d{18}$/.test(cuenta) ? cuenta : null,
    periodoDesde: periodo ? `${periodo[3]}-${periodo[2]}-${periodo[1]}` : null,
    periodoHasta: periodo ? `${periodo[6]}-${periodo[5]}-${periodo[4]}` : null,
  };
}

export function parsearListadoBBVA(paginas: ItemPdfPosicionado[][], cuentaUltimos4?: string): ResultadoParseoPdf {
  const { saldoFinal, clabe } = datosListadoBBVA(paginas);
  if (cuentaUltimos4 && clabe && !clabe.endsWith(cuentaUltimos4)) {
    return {
      movimientos: [],
      erroresPorFila: [],
      errorDocumento: `El PDF es de la cuenta terminación ${clabe.slice(-4)}, no de la cuenta terminación ${cuentaUltimos4} seleccionada -- revisa que sea el PDF correcto.`,
    };
  }
  if (saldoFinal == null) {
    return { movimientos: [], erroresPorFila: [], errorDocumento: 'No se pudo leer el "Saldo final contable" del Listado de movimientos de BBVA' };
  }

  // Todas las páginas: "k de N".
  let totalPaginas: number | null = null;
  const vistas = new Set<number>();
  for (const p of paginas) {
    for (const i of p) {
      const m = i.texto.match(RE_PAGINA);
      if (m) {
        vistas.add(Number(m[1]));
        totalPaginas = Number(m[2]);
      }
    }
  }
  if (totalPaginas != null && (vistas.size !== totalPaginas || paginas.length !== totalPaginas)) {
    return {
      movimientos: [],
      erroresPorFila: [],
      errorDocumento: `El PDF dice que tiene ${totalPaginas} páginas y solo se leyeron ${paginas.length}; sin todas las páginas el saldo de cada movimiento saldría mal -- descarga el listado completo.`,
    };
  }

  interface Renglon {
    fecha: string;
    importe: number;
    concepto: string;
    descripcion: string;
  }
  const renglones: Renglon[] = [];
  const erroresPorFila: { fila: number; errores: string[] }[] = [];

  for (const items of paginas) {
    const enc = encabezadoDePagina(items);
    if (!enc) continue;
    const anclas = items
      .filter((i) => RE_FECHA.test(i.texto) && i.y < enc.y - 2 && i.x0 < enc.xConcepto)
      .sort((a, b) => b.y - a.y);
    for (const ancla of anclas) {
      const [, d, m, a] = ancla.texto.match(RE_FECHA)!;
      const delRenglon = items.filter((i) => i !== ancla && Math.abs(i.y - ancla.y) <= TOLERANCIA_Y);
      const importes = delRenglon.filter((i) => RE_IMPORTE.test(i.texto) && i.x1 > enc.xImporte - 15);
      if (importes.length !== 1) {
        return {
          movimientos: [],
          erroresPorFila: [],
          errorDocumento: `El movimiento del ${ancla.texto} trae ${importes.length} importes y se esperaba 1 -- no se insertó nada, revisa el archivo.`,
        };
      }
      const mi = importes[0].texto.match(RE_IMPORTE)!;
      const importe = (mi[1] === "-" ? -1 : 1) * aNumero(mi[2]);
      const columna = (desde: number, hasta: number) =>
        delRenglon
          .filter((i) => i.x0 >= desde - 3 && i.x0 < hasta - 3 && !RE_IMPORTE.test(i.texto))
          .sort((x, y) => y.y - x.y || x.x0 - y.x0)
          .map((i) => i.texto)
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
      renglones.push({
        fecha: `${a}-${m}-${d}`,
        importe,
        concepto: columna(enc.xConcepto, enc.xDescripcion),
        descripcion: columna(enc.xDescripcion, enc.xImporte - 100),
      });
    }
  }

  if (renglones.length === 0) {
    return { movimientos: [], erroresPorFila: [], errorDocumento: "El Listado de movimientos no trae movimientos en el periodo." };
  }

  // Del más reciente al más viejo: ¿de verdad viene así? (fechas no
  // crecientes). Si no, el saldo hacia atrás no sirve.
  for (let i = 1; i < renglones.length; i++) {
    if (renglones[i].fecha > renglones[i - 1].fecha) {
      return {
        movimientos: [],
        erroresPorFila: [],
        errorDocumento: `Los movimientos no vienen del más reciente al más viejo (${renglones[i - 1].fecha} antes que ${renglones[i].fecha}); no se puede calcular el saldo de cada uno -- no se insertó nada.`,
      };
    }
  }

  let saldo = saldoFinal;
  const movimientos: FilaEstadoCuentaMapeada[] = renglones.map((r) => {
    const fila: FilaEstadoCuentaMapeada = {
      fechaPago: r.fecha,
      fechaOrden: null,
      folio: null,
      proyecto: null,
      // Mismo orden que el formato web ("DESCRIPCIÓN/ CONCEPTO"), así las
      // reglas de clasificación y el ligado por concepto ven el mismo texto.
      nombreRazonSocial: [r.descripcion, r.concepto].filter(Boolean).join("/ ") || null,
      cargoTotal: r.importe < 0 ? redondear(-r.importe) : null,
      abonoTotal: r.importe < 0 ? null : redondear(r.importe),
      saldo: redondear(saldo),
      referenciaTipo: null,
      referenciaNumero: null,
      factura: null,
      comentarios: null,
      observacion: "Extraído automáticamente de un PDF de BBVA (Listado de movimientos); saldo calculado desde el saldo final contable",
    };
    saldo = redondear(saldo - r.importe);
    return fila;
  });

  return { movimientos, erroresPorFila, errorDocumento: null, saldosCalculados: true };
}

import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabase";
import { useAuth, useEmpresaFiltro } from "../../lib/auth";
import { SelectorEmpresa, useEmpresasAlcance } from "../../components/SelectorEmpresa";
import { BotonVerOc } from "../requisiciones/VerOrdenCompra";
import { BotonVerOv } from "./VerOrdenVenta";
import { EditorOrden } from "./EditorOrden";
import { VentaInterempresa } from "./VentaInterempresa";
import { CompraInterempresaDesdeOv } from "./CompraInterempresaDesdeOv";
import { FacturarOrden } from "../../components/FacturarOrden";
import { BotonFacturadaFuera, useOvFacturadasFuera } from "../../components/FacturadaFuera";
import { puedeFacturar } from "../../lib/facturacion";
import { CeldaObraOv } from "../../components/ObraDeOv";
import { rutaVerArchivo } from "../../lib/verArchivo";
import { indiceLigas, ligasDeOrden, separarLigas, textoLigas, type LigaInterempresa, type LigaTexto } from "../../lib/interempresa";
import { csvOrdenes, csvOrdenesConDetalle, etapaOrdenCompra, type LineaExcelOrden, infoTipo, ordenEditable, ordenarFolioReciente, type TipoOrden } from "../../lib/ordenesIa";
import { descargarCsv } from "../../lib/descargarArchivo";
import { FILTROS_PAGO_CLIENTE, esFiltroPagoCliente, etiquetaPagoCliente, pasaFiltroPago, resumenPagoCliente, saldoPorCobrar, textoComo, textoOcCliente, type FiltroPagoCliente, type OvOcCliente } from "../../lib/ovPagoCliente";

const dinero = (n: number | null | undefined) =>
  n == null ? "—" : Number(n).toLocaleString("es-MX", { style: "currency", currency: "MXN", minimumFractionDigits: 2 });

const TONOS: Record<string, string> = {
  gris: "bg-slate-100 text-slate-600",
  rojo: "bg-red-100 text-red-800",
  ambar: "bg-amber-100 text-amber-800",
  azul: "bg-sky-100 text-sky-800",
  verde: "bg-emerald-100 text-emerald-800",
};

interface FilaOrden {
  id: string;
  tipo: TipoOrden;
  folio: string;
  empresa_id: string;
  contraparte: string | null;
  forma_pago: string | null;
  estatus_backoffice?: string | null;
  proyecto: string | null;
  proyecto_id?: string | null;
  total: number | null;
  fecha: string | null;
  fuente: string;
  creada_por: string | null;
  etapa: { etiqueta: string; tono: string };
  editable: boolean;
  cancelable: boolean;
}

/** "A 120" (o "✓"), con "(sandbox)" si no es de producción. */
function textoFacturaOv(f: { serie: string | null; folio: string | null; entorno: string } | undefined): string {
  if (!f) return "";
  return `${[f.serie, f.folio].filter(Boolean).join(" ") || "✓"}${f.entorno === "sandbox" ? " (sandbox)" : ""}`;
}

/** Órdenes propias OC / OS / OV con folio IA (10-oct-2026). Conviven con las
 * del backoffice: lo autorizado, pagado y recibido sigue en sus pantallas.
 * Compras y servicios van en UNA lista (19-oct-2026, Mario: "órdenes de
 * compra y órdenes de servicio dentro del mismo menú para revisarlo en un solo
 * archivo"): ?tipo=OC u OS solo filtra; ?tipo=OV es la pestaña de ventas. */
/** Trae TODAS las filas por páginas de 1,000 (PostgREST no regresa más por
 * consulta). Antes la lista cortaba en 300 y, con 449 órdenes IA, las folios
 * más viejos no salían (Mario, 10-nov-2026: "solo a partir de la 100"). */
async function todasLasPaginas<T>(pagina: (desde: number, hasta: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const todas: T[] = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await pagina(desde, desde + 999);
    if (error) throw error;
    todas.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  return todas;
}

export function Ordenes() {
  const [params, setParams] = useSearchParams();
  const tipoParam = params.get("tipo");
  const vista: "compras" | "OV" = tipoParam === "OV" ? "OV" : "compras";
  const filtro: "todas" | "OC" | "OS" = tipoParam === "OC" || tipoParam === "OS" ? tipoParam : "todas";
  // Tipo con el que abre "+ Nueva" (en el editor se cambia entre OC y OS).
  const tipo: TipoOrden = vista === "OV" ? "OV" : filtro === "OS" ? "OS" : "OC";
  const [empresaId, setEmpresaId] = useEmpresaFiltro();
  // 30-oct-2026: quien captura solo por permiso 'compras' (Jaime) queda
  // acotado a su empresa principal + "Maneja también" (la base lo valida en
  // fn_orden_ia_guardar); aquí solo se avisa y se apaga "+ Nueva" fuera de eso.
  const { data: empresasCaptura } = useQuery({
    queryKey: ["empresas-captura-ordenes"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("auth_empresas_captura_ordenes");
      if (error) throw error;
      return (data ?? []) as string[];
    },
  });
  const { perfil } = useAuth();
  const { data: empresas } = useEmpresasAlcance();
  const queryClient = useQueryClient();
  const [editor, setEditor] = useState<{ id: string | null } | null>(null);
  const [interempresa, setInterempresa] = useState<string | null>(null);
  // OV → OC inter empresa (23-nov-2026, Mario): la OV abierta en el panel.
  const [compraDesdeOv, setCompraDesdeOv] = useState<string | null>(null);
  // Facturar con un clic (23-nov-2026): la OV abierta en el panel de factura.com.
  const [facturando, setFacturando] = useState<string | null>(null);
  // Desde el resumen de la obra (23-oct-2026): ?buscar=<folio u obra>&backoffice=1 abre la lista ya filtrada.
  const [verBackoffice, setVerBackoffice] = useState(params.get("backoffice") === "1");
  const [texto, setTexto] = useState(params.get("buscar") ?? "");
  // OV: OC de la empresa que compró y su estatus de pago (15-dic-2026, Laura).
  const pagoParam = params.get("pago");
  const [filtroPago, setFiltroPago] = useState<FiltroPagoCliente>(esFiltroPagoCliente(pagoParam) ? pagoParam : "todas");
  const [error, setError] = useState<string | null>(null);
  const esDireccion = !!perfil && ["admin", "corporativo", "direccion"].includes(perfil.rol);
  const codigo = (id: string) => empresas?.find((e) => e.id === id)?.codigo ?? "—";

  const lista = useQuery({
    queryKey: ["ordenes-ia", vista, filtro, empresaId, verBackoffice],
    queryFn: async (): Promise<FilaOrden[]> => {
      if (vista === "OV") {
        const data = await todasLasPaginas((desde, hasta) => {
          let q = supabase
            .from("ordenes_venta")
            .select("id, id_ov, empresa_id, cliente, forma_pago, proyecto, proyecto_id, total, fecha_ov, fuente, creada_por, cancelada_en, created_at")
            .order("fecha_ov", { ascending: false })
            .order("created_at", { ascending: false })
            .range(desde, hasta);
          if (!verBackoffice) q = q.eq("fuente", "acumulado");
          if (empresaId) q = q.eq("empresa_id", empresaId);
          return q;
        });
        return data.map((o) => {
          const cancelada = !!o.cancelada_en;
          return {
            id: o.id as string,
            tipo: "OV" as TipoOrden,
            folio: o.id_ov as string,
            empresa_id: o.empresa_id as string,
            contraparte: o.cliente as string | null,
            forma_pago: o.forma_pago as string | null,
            proyecto: o.proyecto as string | null,
            proyecto_id: o.proyecto_id as string | null,
            total: o.total as number | null,
            fecha: o.fecha_ov as string | null,
            fuente: o.fuente as string,
            creada_por: o.creada_por as string | null,
            etapa: cancelada ? { etiqueta: "cancelada", tono: "gris" } : { etiqueta: o.fuente === "acumulado" ? "abierta" : "backoffice", tono: "azul" },
            editable: ordenEditable({ fuente: o.fuente as string, cancelada }),
            cancelable: o.fuente === "acumulado" && !cancelada,
          };
        });
      }
      const data = await todasLasPaginas((desde, hasta) => {
        let q = supabase
          .from("v_oc_pagos")
          .select("id, id_orden, tipo, empresa_id, proveedor, proyecto, total, fecha_creacion, fuente, autorizacion, rechazo_motivo, saldo, programado, recepcion_estado, pagada_backoffice, tipo_pago_backoffice, estatus_backoffice")
          .in("tipo", filtro === "todas" ? ["OC", "OS"] : [filtro])
          .order("fecha_creacion", { ascending: false })
          .order("id_orden", { ascending: false })
          .range(desde, hasta);
        if (!verBackoffice) q = q.eq("fuente", "acumulado");
        if (empresaId) q = q.eq("empresa_id", empresaId);
        return q;
      });
      const ids = data.filter((o) => o.fuente === "acumulado").map((o) => o.id as string);
      const creadores = new Map<string, string | null>();
      for (let i = 0; i < ids.length; i += 200) {
        const { data: c } = await supabase.from("ordenes_compra").select("id, creada_por").in("id", ids.slice(i, i + 200));
        for (const x of c ?? []) creadores.set(x.id as string, x.creada_por as string | null);
      }
      return data.map((o) => {
        const tipoFila = (o.tipo === "OS" ? "OS" : "OC") as "OC" | "OS";
        const etapa = etapaOrdenCompra(o as never, tipoFila);
        return {
          id: o.id as string,
          tipo: tipoFila,
          folio: o.id_orden as string,
          empresa_id: o.empresa_id as string,
          contraparte: o.proveedor as string | null,
          forma_pago: o.tipo_pago_backoffice as string | null,
          estatus_backoffice: o.estatus_backoffice as string | null,
          proyecto: o.proyecto as string | null,
          total: o.total as number | null,
          fecha: o.fecha_creacion as string | null,
          fuente: o.fuente as string,
          creada_por: creadores.get(o.id as string) ?? null,
          etapa,
          editable: ordenEditable({ fuente: o.fuente as string, autorizacion: o.autorizacion as string }),
          // Cualquier OC/OS sin pagos (Mario, 15-oct-2026); las que no son IA
          // solo las cancela dirección (puedeTocar + fn_orden_ia_cancelar).
          cancelable: o.autorizacion !== "rechazada" && !o.pagada_backoffice && Number(o.saldo) >= Number(o.total ?? 0) - 0.01,
        };
      });
    },
  });

  // Órdenes que ya tienen venta inter empresa: completas ya no ofrecen el botón
  // (Mario, 21-oct-2026: "si ya se generó la venta y compra total, que ya no te
  // deje volverlo a hacer"); la base también lo impide (fn_orden_interempresa).
  const interempresaEstado = useQuery({
    queryKey: ["ordenes-ia", "interempresa-estado"],
    enabled: vista !== "OV",
    queryFn: async () => {
      const { data, error: e } = await supabase.rpc("fn_interempresa_estado");
      if (e) throw e;
      return new Map(((data ?? []) as { origen_id: string; completa: boolean }[]).map((x) => [x.origen_id, x.completa]));
    },
  });

  // Qué OV ya generó su compra inter empresa (OV → OC, 23-nov-2026).
  const compraOvEstado = useQuery({
    queryKey: ["ordenes-ia", "interempresa-ov-estado"],
    enabled: vista === "OV",
    queryFn: async () => {
      const { data, error: e } = await supabase.rpc("fn_interempresa_ov_estado");
      if (e) throw e;
      return new Map(((data ?? []) as { ov_id: string; oc_id: string; oc_folio: string; oc_empresa_id: string }[]).map((x) => [x.ov_id, x]));
    },
  });

  // Columna "Inter empresa" (23-nov-2026, Mario: "en qué OC u OV quedó
  // registrado, para no duplicar"): de dónde nació cada orden y qué generó.
  const ligas = useQuery({
    queryKey: ["ordenes-ia", "interempresa-ligas"],
    queryFn: async () => {
      const { data, error: e } = await supabase.rpc("fn_interempresa_ligas");
      if (e) throw e;
      return indiceLigas((data ?? []) as LigaInterempresa[]);
    },
  });
  const ligasDe = (o: FilaOrden) => ligasDeOrden(ligas.data?.get(o.id) ?? [], o.id, codigo);

  // Facturas timbradas por OV (23-nov-2026).
  const facturasOv = useQuery({
    queryKey: ["ordenes-ia", "facturas-ov"],
    enabled: vista === "OV",
    queryFn: async () => {
      const { data, error: e } = await supabase.from("facturas_emitidas").select("id, orden_venta_id, serie, folio, uuid, entorno").eq("estado", "timbrada");
      if (e) throw e;
      return new Map(((data ?? []) as { id: string; orden_venta_id: string | null; serie: string | null; folio: string | null; uuid: string | null; entorno: string }[]).filter((x) => x.orden_venta_id).map((x) => [x.orden_venta_id as string, x]));
    },
  });

  // OV facturadas por fuera (29-dic-2026): no se vuelven a timbrar aquí.
  const facturadasFuera = useOvFacturadasFuera(vista === "OV");

  // OC de la empresa del grupo a la que se vendió y cómo va su pago (fn_ov_oc_cliente).
  const ocCliente = useQuery({
    queryKey: ["ordenes-ia", "ov-oc-cliente"],
    enabled: vista === "OV",
    queryFn: async () => {
      const { data, error: e } = await supabase.rpc("fn_ov_oc_cliente");
      if (e) throw e;
      return new Map(((data ?? []) as OvOcCliente[]).map((x) => [x.ov_id, x]));
    },
  });

  // Más reciente primero por folio: IA-OC-0990 e IA-OS-0991 comparten serie
  // y se acomodan por su número (ordenarFolioReciente).
  const filas = useMemo(() => {
    const q = texto.trim().toLowerCase();
    return ordenarFolioReciente(
      (lista.data ?? []).filter(
        (o) =>
          (!q || `${o.folio} ${o.contraparte ?? ""} ${o.proyecto ?? ""} ${ocCliente.data?.get(o.id)?.oc_folio ?? ""}`.toLowerCase().includes(q)) &&
          (vista !== "OV" || pasaFiltroPago(ocCliente.data?.get(o.id), filtroPago)),
      ),
    );
  }, [lista.data, texto, vista, filtroPago, ocCliente.data]);
  const resumenPago = useMemo(() => resumenPagoCliente(filas.map((o) => ({ r: ocCliente.data?.get(o.id), total: o.total }))), [filas, ocCliente.data]);

  const info = infoTipo(tipo);
  // Cancelada aquí o en el backoffice, o rechazada: sin inter empresa (Laura, 22-oct-2026).
  const cerrada = (o: FilaOrden) => o.etapa.etiqueta === "cancelada" || o.etapa.etiqueta === "rechazada" || /cancel/i.test(o.estatus_backoffice ?? "");
  const puedeTocar = (o: FilaOrden) => esDireccion || o.creada_por === perfil?.id;
  // Ligar la OV a su obra activa: quien captura órdenes o finanzas (fn_ov_ligar_proyecto).
  const ligaObras = !!perfil && (["admin", "direccion", "corporativo", "almacen", "empresa"].includes(perfil.rol) || (perfil.modulos ?? []).includes("compras"));

  const [descargando, setDescargando] = useState(false);
  async function descargar() {
    const conEstado = filas.map((o) => {
      const pc = ocCliente.data?.get(o.id);
      return {
        ...o,
        empresa: codigo(o.empresa_id),
        estado: o.etapa.etiqueta,
        interempresa_ov: textoLigas(separarLigas(ligasDe(o)).ov),
        interempresa_oc: textoLigas(separarLigas(ligasDe(o)).oc),
        oc_cliente: textoOcCliente(pc, codigo),
        estatus_pago_cliente: pc ? etiquetaPagoCliente(pc).texto : "",
        saldo_cliente: pc ? saldoPorCobrar(pc, o.total) : null,
        factura: facturasOv.data?.get(o.id)
          ? textoFacturaOv(facturasOv.data.get(o.id))
          : facturadasFuera.data?.get(o.id)
            ? `Por fuera${facturadasFuera.data.get(o.id)?.facturada_fuera_folio ? ` ${facturadasFuera.data.get(o.id)?.facturada_fuera_folio}` : ""}`
            : "",
      };
    });
    let csv: string;
    if (vista === "OV") {
      // Con el detalle de cada orden (Laura, 22-oct-2026).
      setDescargando(true);
      try {
        const lineas = new Map<string, LineaExcelOrden[]>();
        const ids = filas.map((o) => o.id);
        for (let i = 0; i < ids.length; i += 100) {
          for (let desde = 0; ; desde += 1000) {
            const { data, error: e } = await supabase
              .from("ordenes_venta_lineas")
              .select("id, orden_venta_id, numero, concepto, unidad, cantidad, precio_base, iva")
              .in("orden_venta_id", ids.slice(i, i + 100))
              .order("id")
              .range(desde, desde + 999);
            if (e) throw e;
            for (const l of data ?? []) {
              const lista = lineas.get(l.orden_venta_id as string) ?? [];
              lista.push({ numero: l.numero as number | null, concepto: l.concepto as string | null, unidad: l.unidad as string | null, cantidad: l.cantidad as number | null, precio: l.precio_base as number | null, iva: l.iva as boolean | null });
              lineas.set(l.orden_venta_id as string, lista);
            }
            if ((data ?? []).length < 1000) break;
          }
        }
        csv = csvOrdenesConDetalle(conEstado, lineas, true);
      } catch (e) {
        setError((e as Error).message);
        return;
      } finally {
        setDescargando(false);
      }
    } else {
      csv = csvOrdenes(conEstado);
    }
    descargarCsv(`${vista === "OV" ? "ordenes-venta" : "ordenes-compra-y-servicio"}-${new Date().toISOString().slice(0, 10)}.csv`, csv);
  }

  async function cancelar(o: FilaOrden) {
    const motivo = window.prompt(`¿Por qué se cancela ${o.folio}?`);
    if (!motivo?.trim()) return;
    setError(null);
    const { error: e } = await supabase.rpc("fn_orden_ia_cancelar", { p_id: o.id, p_venta: o.tipo === "OV", p_motivo: motivo });
    if (e) setError(e.message);
    queryClient.invalidateQueries({ queryKey: ["ordenes-ia"] });
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">{vista === "OV" ? "Órdenes de venta (OV)" : "Órdenes de compra y de servicio (OC / OS)"}</h1>
          <p className="text-xs text-slate-500">
            {vista === "OV"
              ? "Folio propio IA-OV; almacén surte la salida contra la OV."
              : "Compras y servicios en una sola lista y una sola serie de folios. Van a \"Por autorizar\" de dirección y de ahí a pagos y recepción como las del backoffice."}
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={descargar} disabled={!filas.length || descargando} className="rounded border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            {descargando ? "Preparando Excel…" : vista === "OV" ? "Descargar Excel (con detalle)" : "Descargar Excel"}
          </button>
          <button
            type="button"
            onClick={() => setEditor({ id: null })}
            disabled={!!empresasCaptura && !!empresaId && !empresasCaptura.includes(empresaId)}
            title={empresasCaptura && empresaId && !empresasCaptura.includes(empresaId) ? "Solo puedes capturar en tu empresa principal y las que manejas" : undefined}
            className="rounded bg-slate-900 px-3 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            + Nueva {vista === "OV" ? "OV" : "OC u OS"}
          </button>
        </div>
      </div>

      <div className="mb-3 flex gap-1 overflow-x-auto border-b border-slate-200">
        {([
          { clave: "compras", etiqueta: "Compras y servicios (OC / OS)", params: {} },
          { clave: "OV", etiqueta: "Ventas (OV)", params: { tipo: "OV" } },
        ] as const).map((t) => (
          <button
            key={t.clave}
            type="button"
            onClick={() => {
              setParams(t.params);
              setEditor(null);
            }}
            className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm ${vista === t.clave ? "border-slate-900 font-medium text-slate-900" : "border-transparent text-slate-500 hover:text-slate-700"}`}
          >
            {t.etiqueta}
          </button>
        ))}
      </div>

      {editor && (
        <EditorOrden
          key={`${tipo}-${editor.id ?? "nueva"}`}
          tipo={tipo}
          id={editor.id}
          empresaInicial={empresaId}
          onCerrar={() => setEditor(null)}
          onGuardada={() => queryClient.invalidateQueries({ queryKey: ["ordenes-ia"] })}
        />
      )}

      {facturando && <FacturarOrden ovId={facturando} onCerrar={() => setFacturando(null)} onFacturada={() => queryClient.invalidateQueries({ queryKey: ["ordenes-ia"] })} />}
      {compraDesdeOv && (
        <CompraInterempresaDesdeOv
          key={compraDesdeOv}
          ovId={compraDesdeOv}
          onCerrar={() => setCompraDesdeOv(null)}
          onGuardada={() => {
            queryClient.invalidateQueries({ queryKey: ["ordenes-ia"] });
          }}
        />
      )}
      {interempresa && (
        <VentaInterempresa
          key={interempresa}
          ocId={interempresa}
          onCerrar={() => setInterempresa(null)}
          onGuardada={() => queryClient.invalidateQueries({ queryKey: ["ordenes-ia"] })}
        />
      )}

      <div className="mb-2 flex flex-wrap items-center gap-3 text-sm">
        <SelectorEmpresa value={empresaId} onChange={setEmpresaId} />
        {empresasCaptura && empresas && empresasCaptura.length < empresas.length && (
          <span className="text-xs text-slate-500">
            Capturas en: {empresas.filter((e) => empresasCaptura.includes(e.id)).map((e) => e.codigo || e.nombre).join(", ") || "ninguna"}
          </span>
        )}
        {vista === "compras" && (
          <div className="flex gap-1 rounded border border-slate-300 p-0.5">
            {(["todas", "OC", "OS"] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setParams(f === "todas" ? {} : { tipo: f })}
                className={`rounded px-2 py-1 text-xs ${filtro === f ? "bg-slate-900 text-white" : "text-slate-600"}`}
              >
                {f === "todas" ? "Todas" : f === "OC" ? "Compras" : "Servicios"}
              </button>
            ))}
          </div>
        )}
        <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder={`Buscar folio, ${info.contraparte.toLowerCase()} u obra`} className="w-64 rounded border border-slate-300 px-2 py-1.5" />
        <label className="flex items-center gap-1 text-slate-600">
          <input type="checkbox" checked={verBackoffice} onChange={(e) => setVerBackoffice(e.target.checked)} />
          Ver también las del backoffice
        </label>
        {lista.data && (
          <span className="text-xs text-slate-500">
            {filas.length === lista.data.length ? `${lista.data.length} órdenes` : `${filas.length} de ${lista.data.length} órdenes`}
          </span>
        )}
      </div>
      {vista === "OV" && (
        <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-xs text-slate-500">Pago de la empresa del grupo que compró:</span>
          <div className="flex gap-1 rounded border border-slate-300 p-0.5">
            {FILTROS_PAGO_CLIENTE.map((f) => (
              <button
                key={f.clave}
                type="button"
                onClick={() => {
                  setFiltroPago(f.clave);
                  const p = new URLSearchParams(params);
                  if (f.clave === "todas") p.delete("pago");
                  else p.set("pago", f.clave);
                  setParams(p, { replace: true });
                }}
                className={`rounded px-2 py-1 text-xs ${filtroPago === f.clave ? "bg-slate-900 text-white" : "text-slate-600"}`}
              >
                {f.etiqueta}
              </button>
            ))}
          </div>
          {ocCliente.data && (
            <span className="text-xs text-slate-600">
              Por pagar: <b>{resumenPago.porCobrarN}</b> OV · <b>{dinero(resumenPago.porCobrarSaldo)}</b>
              {resumenPago.sinOcN > 0 && <span className="text-red-700"> · {resumenPago.sinOcN} sin OC del cliente</span>}
              {" "}· {resumenPago.pagadasN} pagadas
              {!verBackoffice && <span className="text-slate-400"> (prende "Ver también las del backoffice" para ver todas)</span>}
            </span>
          )}
          {ocCliente.error && <span className="text-xs text-red-600">No se pudo leer el estatus de pago: {(ocCliente.error as Error).message}</span>}
        </div>
      )}
      {error && <p className="mb-2 rounded bg-red-50 px-2 py-1 text-sm text-red-700">{error}</p>}
      {lista.isLoading && <p className="text-sm text-slate-500">Cargando…</p>}
      {lista.error && <p className="text-sm text-red-600">Error: {(lista.error as Error).message}</p>}

      {lista.data && (
        <div className="overflow-x-auto rounded border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2">Folio</th>
                {vista === "compras" && <th className="px-3 py-2">Tipo</th>}
                <th className="px-3 py-2">Fecha</th>
                <th className="px-3 py-2">Empresa</th>
                <th className="px-3 py-2">{info.contraparte}</th>
                <th className="px-3 py-2">Proyecto</th>
                <th className="px-3 py-2 text-right">Total c/IVA</th>
                <th className="px-3 py-2">Estado</th>
                {vista === "OV" ? (
                  <>
                    <th className="px-3 py-2" title="OC u OS de la empresa del grupo a la que se le vendió (la que paga esta OV)">
                      OC del cliente
                    </th>
                    <th className="px-3 py-2" title="Cómo va el pago de esa OC: por autorizar, programado, pagado…">
                      Estatus de pago
                    </th>
                    <th className="px-3 py-2" title="Factura timbrada en el sistema o marcada como facturada por fuera">
                      Factura
                    </th>
                  </>
                ) : (
                  <>
                    <th className="px-3 py-2" title="Orden de venta inter empresa ligada: ← de dónde nació, → qué se generó a partir de ella">
                      OV inter empresa
                    </th>
                    <th className="px-3 py-2" title="OC/OS de la otra empresa ligada: ← de dónde nació, → qué se generó a partir de ella">
                      OC/OS otra empresa
                    </th>
                  </>
                )}
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {filas.length === 0 && (
                <tr>
                  <td colSpan={vista === "OV" ? 12 : 11} className="px-3 py-6 text-center text-slate-500">
                    Todavía no hay órdenes con folio IA. Usa "+ Nueva {vista === "OV" ? "OV" : "OC u OS"}".
                  </td>
                </tr>
              )}
              {filas.map((o) => (
                <tr key={o.id} className="border-t border-slate-100">
                  <td className="px-3 py-2 font-mono text-xs font-semibold">
                    {o.folio}
                    {o.fuente !== "acumulado" && <span className="ml-1 rounded bg-slate-100 px-1 py-0.5 font-sans text-[10px] font-normal uppercase text-slate-500">{o.fuente === "api" ? "backoffice" : o.fuente}</span>}
                  </td>
                  {vista === "compras" && (
                    <td className="px-3 py-2 text-xs">
                      <span className={`rounded px-1.5 py-0.5 ${o.tipo === "OS" ? "bg-violet-100 text-violet-800" : "bg-sky-100 text-sky-800"}`}>{o.tipo === "OS" ? "servicio" : "compra"}</span>
                    </td>
                  )}
                  <td className="px-3 py-2 text-xs">{o.fecha ?? "—"}</td>
                  <td className="px-3 py-2 text-xs">{codigo(o.empresa_id)}</td>
                  <td className="px-3 py-2">{o.contraparte ?? "—"}</td>
                  <td className="px-3 py-2 text-xs text-slate-600">
                    {o.tipo === "OV" ? (
                      <CeldaObraOv ovId={o.id} empresaId={o.empresa_id} proyectoTexto={o.proyecto} proyectoId={o.proyecto_id ?? null} puede={ligaObras && !cerrada(o)} />
                    ) : (
                      o.proyecto ?? "—"
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{dinero(o.total)}</td>
                  <td className="px-3 py-2">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] ${TONOS[o.etapa.tono]}`}>{o.etapa.etiqueta}</span>
                  </td>
                  {vista === "OV" ? (
                    <>
                      <td className="px-3 py-2 font-mono text-[11px]">
                        <CeldaOcCliente r={ocCliente.data?.get(o.id)} codigo={codigo} />
                        {separarLigas(ligasDe(o)).oc.some((l) => l.relacion === "origen") && (
                          <div className="mt-0.5 text-slate-400" title="La OV nació de esta orden de compra">
                            base: <CeldaLigas ligas={separarLigas(ligasDe(o)).oc.filter((l) => l.relacion === "origen")} />
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-[11px]">
                        <CeldaPagoCliente r={ocCliente.data?.get(o.id)} total={o.total} />
                      </td>
                      <td className="px-3 py-2 text-[11px]">
                        {facturasOv.data?.get(o.id) ? (
                          <a href={rutaVerArchivo("factura", facturasOv.data.get(o.id)!.id)} target="_blank" rel="noreferrer" className="inline-block rounded-full bg-emerald-50 px-2 py-1 text-emerald-700" title={`UUID ${facturasOv.data.get(o.id)?.uuid ?? ""} · ver PDF`}>
                            Factura {textoFacturaOv(facturasOv.data.get(o.id))}
                          </a>
                        ) : facturadasFuera.data?.get(o.id) || !cerrada(o) ? (
                          <BotonFacturadaFuera ovId={o.id} folioOv={o.folio} marca={facturadasFuera.data?.get(o.id)} puede={puedeFacturar(perfil)} />
                        ) : null}
                        {!facturasOv.data?.get(o.id) && !facturadasFuera.data?.get(o.id) && !cerrada(o) && <div className="mt-0.5 text-slate-400">sin facturar</div>}
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="px-3 py-2 font-mono text-[11px]">
                        <CeldaLigas ligas={separarLigas(ligasDe(o)).ov} />
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px]">
                        <CeldaLigas ligas={separarLigas(ligasDe(o)).oc} />
                      </td>
                    </>
                  )}
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap justify-end gap-2">
                      {o.tipo === "OV" ? <BotonVerOv ovId={o.id} /> : <BotonVerOc ocId={o.id} />}
                      {o.tipo === "OV" && !cerrada(o) && o.fuente === "acumulado" && !facturasOv.data?.get(o.id) && !facturadasFuera.data?.get(o.id) && puedeFacturar(perfil) && (
                        <button type="button" onClick={() => setFacturando(o.id)} title="Timbrar la factura de esta orden de venta en factura.com" className="rounded border border-emerald-300 px-2 py-1 text-xs text-emerald-800 hover:bg-emerald-50">
                          Facturar
                        </button>
                      )}
                      {o.tipo === "OV" && !cerrada(o) && compraOvEstado.data?.get(o.id) && (
                        <span className="rounded-full bg-indigo-50 px-2 py-1 text-[11px] text-indigo-700" title={`Compra inter empresa ${compraOvEstado.data.get(o.id)?.oc_folio} de ${codigo(compraOvEstado.data.get(o.id)?.oc_empresa_id ?? "")}`}>
                          OC {compraOvEstado.data.get(o.id)?.oc_folio} ✓ · {codigo(compraOvEstado.data.get(o.id)?.oc_empresa_id ?? "")}
                        </span>
                      )}
                      {o.tipo === "OV" && !cerrada(o) && !compraOvEstado.data?.get(o.id) && puedeTocar(o) && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditor(null);
                            setCompraDesdeOv(o.id);
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }}
                          title="Generar la orden de compra o de servicio de la empresa del grupo a la que se le vendió, con las mismas partidas"
                          className="rounded border border-indigo-200 px-2 py-1 text-xs text-indigo-700 hover:bg-indigo-50"
                        >
                          OC inter empresa
                        </button>
                      )}
                      {o.tipo !== "OV" && !cerrada(o) && interempresaEstado.data?.get(o.id) === true && (
                        <span className="rounded-full bg-indigo-50 px-2 py-1 text-[11px] text-indigo-700" title="Ya se generaron la venta y la compra inter empresa de todas sus partidas">
                          inter empresa ✓
                        </span>
                      )}
                      {o.tipo !== "OV" && !cerrada(o) && interempresaEstado.data?.get(o.id) !== true && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditor(null);
                            setInterempresa(o.id);
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }}
                          title="Copiar esta orden como base: venta a otra empresa del grupo y su compra, con comisión"
                          className="rounded border border-indigo-200 px-2 py-1 text-xs text-indigo-700 hover:bg-indigo-50"
                        >
                          {interempresaEstado.data?.get(o.id) === false ? "Inter empresa (falta)" : "Inter empresa"}
                        </button>
                      )}
                      {o.editable && puedeTocar(o) && (
                        <button type="button" onClick={() => setEditor({ id: o.id })} className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-700 hover:bg-slate-100">
                          Editar
                        </button>
                      )}
                      {o.cancelable && puedeTocar(o) && (
                        <button type="button" onClick={() => cancelar(o)} className="rounded border border-red-200 px-2 py-1 text-xs text-red-700 hover:bg-red-50">
                          Cancelar
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Una celda de ligas inter empresa (OV, u OC/OS de la otra empresa). */
function CeldaLigas({ ligas }: { ligas: LigaTexto[] }) {
  if (ligas.length === 0) return <span className="text-slate-300">—</span>;
  return (
    <div className="flex flex-col gap-0.5">
      {ligas.map((l) => (
        <Link
          key={`${l.relacion}-${l.liga_id}`}
          to={`/ordenes?tipo=${l.liga_tipo === "OV" ? "OV" : "OC"}&buscar=${encodeURIComponent(l.folio)}`}
          title={l.relacion === "origen" ? "Esta orden nació de esa" : "Se generó a partir de esta orden"}
          className={`whitespace-nowrap hover:underline ${l.relacion === "origen" ? "text-slate-600" : "text-indigo-700"}`}
        >
          {l.texto}
        </Link>
      ))}
    </div>
  );
}

/** OV: la OC de la empresa del grupo que compró (15-dic-2026). */
function CeldaOcCliente({ r, codigo }: { r: OvOcCliente | undefined; codigo: (id: string) => string }) {
  if (!r) return <span className="text-slate-300" title="El cliente no es una empresa del grupo">—</span>;
  if (!r.oc_id) {
    return (
      <span className="font-sans text-red-700" title={`${codigo(r.compra_empresa_id)} no tiene una OC con este monto; usa "OC inter empresa" para generarla`}>
        sin OC · {codigo(r.compra_empresa_id)}
      </span>
    );
  }
  return (
    <Link
      to={`/ordenes?tipo=OC&buscar=${encodeURIComponent(r.oc_folio ?? "")}&backoffice=1`}
      title={textoComo(r.como)}
      className="whitespace-nowrap text-indigo-700 hover:underline"
    >
      {r.oc_folio} ({codigo(r.oc_empresa_id ?? r.compra_empresa_id)}){r.como === "monto" ? " ≈" : ""}
    </Link>
  );
}

/** OV: cómo va el pago de esa OC. */
function CeldaPagoCliente({ r, total }: { r: OvOcCliente | undefined; total: number | null }) {
  if (!r) return <span className="text-slate-300">—</span>;
  const e = etiquetaPagoCliente(r);
  const falta = saldoPorCobrar(r, total);
  return (
    <div className="flex flex-col items-start gap-0.5">
      <span className={`whitespace-nowrap rounded-full px-2 py-0.5 ${TONOS[e.tono]}`}>{e.texto}</span>
      {falta > 0 && r.estatus_pago !== "parcial" && <span className="text-slate-500">falta {dinero(falta)}</span>}
      {r.estatus_pago === "pagada" && r.ultimo_pago && <span className="text-slate-400">pagada el {r.ultimo_pago.slice(8, 10)}/{r.ultimo_pago.slice(5, 7)}</span>}
    </div>
  );
}

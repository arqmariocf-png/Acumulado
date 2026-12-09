import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { FichaContrato, type PestanaFicha } from "../finanzas/FisicoFinanciero";
import {
  TIPOS_CONTRATO,
  avanceFisico,
  importesDoc,
  porCobrarContrato,
  montoContratado,
  normalizarContrato,
  type ContratoObra,
  type TipoContrato,
} from "../../lib/fisicoFinanciero";

// Contratos de obra (Comercial), Avance físico y Estimaciones (Operación)
// (7-dic-2026, acomodo de Laura: "cada pantalla vive en un solo menú; los
// demás solo ponen una liga"). Las tres leen la misma ficha de contrato de
// cada obra que alimenta Finanzas › Presupuestos › Avance físico-financiero.

export type ModoObras = "contratos" | "avance" | "estimaciones";

const TEXTO: Record<ModoObras, { titulo: string; menu: string; ayuda: string; pestana: PestanaFicha; boton: string }> = {
  contratos: {
    titulo: "Contratos de obra",
    menu: "Comercial",
    ayuda: "La ficha del contrato de cada obra: tipo (obra, gasto de la empresa o venta), cliente, monto sin IVA, tasa de IVA, anticipo, retención y convenios. De aquí sale lo contratado del avance físico-financiero.",
    pestana: "contrato",
    boton: "Ficha del contrato",
  },
  avance: {
    titulo: "Avance físico",
    menu: "Operación",
    ayuda: "Lo ejecutado de cada concepto del catálogo del cliente. El % físico de la obra pesa cada concepto por su importe; sin catálogo, el avance financiero usa tareas, suministro y precios unitarios.",
    pestana: "catalogo",
    boton: "Capturar avance",
  },
  estimaciones: {
    titulo: "Estimaciones",
    menu: "Operación",
    ayuda: "Facturas del SAT ligadas a cada obra (estimación, anticipo o factura), estimaciones sin CFDI y las órdenes de venta ligadas a la obra, con su IVA real, lo cobrado y lo que falta por estimar contra el avance.",
    pestana: "facturas",
    boton: "Ligar o registrar",
  },
};

function dinero(n: number | null | undefined): string {
  if (n == null) return "—";
  return (Number(n) || 0).toLocaleString("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 });
}
const pct = (n: number | null) => (n == null ? "—" : `${n.toLocaleString("es-MX", { maximumFractionDigits: 1 })}%`);

export function ObrasContrato({ modo }: { modo: ModoObras }) {
  const { perfil, soloConsulta } = useAuth();
  const [params, setParams] = useSearchParams();
  const t = TEXTO[modo];
  const puede = !soloConsulta && !!perfil && ["admin", "direccion", "empresa"].includes(perfil.rol);
  const [buscar, setBuscar] = useState("");
  const tipo = (["obra", "corporativo", "venta", "todos"].includes(params.get("tipo") ?? "") ? params.get("tipo") : "obra") as TipoContrato | "todos";
  const ficha = params.get("ficha");
  const cambiar = (k: string, v: string | null) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (v) n.set(k, v);
        else n.delete(k);
        return n;
      },
      { replace: true },
    );

  const datos = useQuery({
    queryKey: ["fisico-financiero"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fn_fisico_financiero");
      if (error) throw error;
      return ((data ?? []) as Record<string, unknown>[]).map(normalizarContrato) as ContratoObra[];
    },
  });
  const empresas = useQuery({
    queryKey: ["empresas-organizacion-activas"],
    queryFn: async () => {
      const { data, error } = await supabase.from("empresas").select("id, codigo, nombre").eq("activo", true).order("nombre");
      if (error) throw error;
      return (data ?? []) as { id: string; codigo: string; nombre: string }[];
    },
  });
  const codigo = useMemo(() => new Map((empresas.data ?? []).map((e) => [e.id, e.codigo])), [empresas.data]);

  const filas = useMemo(() => {
    const q = buscar
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .trim();
    return (datos.data ?? [])
      .filter((c) => tipo === "todos" || c.tipo === tipo)
      .filter((c) => {
        if (!q) return true;
        const texto = `${c.nombre} ${c.cliente_nombre ?? ""} ${codigo.get(c.empresa_id) ?? ""}`
          .normalize("NFD")
          .replace(/[̀-ͯ]/g, "")
          .toLowerCase();
        return q.split(/\s+/).every((p) => texto.includes(p));
      })
      .map((c) => {
        const m = montoContratado(c);
        const fis = avanceFisico(c, null);
        let estimado = 0;
        let cobrado = 0;
        let cobradoConIva = 0;
        for (const d of c.cobro) {
          const i = importesDoc(d, c.iva_tasa);
          estimado += i.subtotal;
          cobrado += i.total > 0 ? d.cobrado * (i.subtotal / i.total) : 0;
          cobradoConIva += d.cobrado;
        }
        // Por cobrar con IVA = contratado con IVA − lo cobrado (Laura, 9-dic-2026).
        const porCobrar = porCobrarContrato(m.total, cobradoConIva);
        return { c, m, fis, estimado, cobrado, porCobrar };
      })
      .sort((a, b) => b.m.subtotal - a.m.subtotal || a.c.nombre.localeCompare(b.c.nombre, "es"));
  }, [datos.data, tipo, buscar, codigo]);
  const enFicha = ficha ? (datos.data ?? []).find((c) => c.id === ficha) ?? null : null;

  return (
    <div>
      <p className="text-xs text-slate-500">{t.menu}</p>
      <h1 className="text-2xl font-semibold text-slate-900">{t.titulo}</h1>
      <p className="mb-3 max-w-3xl text-sm text-slate-500">
        {t.ayuda}{" "}
        <Link to="/finanzas/avance-financiero" className="text-sky-700 underline">
          Ver el avance físico-financiero
        </Link>
      </p>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select className="rounded border border-slate-300 px-2 py-1.5 text-sm" value={tipo} onChange={(e) => cambiar("tipo", e.target.value === "obra" ? null : e.target.value)} aria-label="Tipo">
          {TIPOS_CONTRATO.map((x) => (
            <option key={x.clave} value={x.clave}>
              {x.clave === "obra" ? "Obras" : x.titulo}
            </option>
          ))}
          <option value="todos">Todos</option>
        </select>
        <input className="rounded border border-slate-300 px-2 py-1.5 text-sm" placeholder="Buscar obra, cliente o empresa" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        <span className="text-xs text-slate-500">{filas.length} obras</span>
      </div>
      {datos.error && <p className="text-sm text-red-700">{(datos.error as Error).message}</p>}
      {datos.isLoading && <p className="text-sm text-slate-500">Cargando…</p>}
      {!datos.isLoading && filas.length === 0 && <p className="text-sm text-slate-500">No hay obras con este filtro (o tu puesto no ve contratos).</p>}
      {filas.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="text-xs text-slate-500">
              <tr className="border-b border-slate-200 text-left">
                <th className="px-3 py-2">Obra</th>
                <th className="px-2 py-2">Empresa · cliente</th>
                {modo === "contratos" && (
                  <>
                    <th className="px-2 py-2 text-right">Original sin IVA</th>
                    <th className="px-2 py-2 text-right">Convenios</th>
                    <th className="px-2 py-2 text-right">Contratado sin IVA</th>
                    <th className="px-2 py-2 text-right">Con IVA</th>
                    <th className="px-2 py-2 text-right">Anticipo / retención</th>
                  </>
                )}
                {modo === "avance" && (
                  <>
                    <th className="px-2 py-2 text-right">Conceptos</th>
                    <th className="px-2 py-2 text-right">Importe del catálogo</th>
                    <th className="px-2 py-2 text-right">Ejecutado</th>
                    <th className="px-2 py-2 text-right">% físico</th>
                    <th className="px-2 py-2">Última captura</th>
                  </>
                )}
                {modo === "estimaciones" && (
                  <>
                    <th className="px-2 py-2 text-right">Vendido (OV) sin IVA</th>
                    <th className="px-2 py-2 text-right">Documentos</th>
                    <th className="px-2 py-2 text-right">Estimado sin IVA</th>
                    <th className="px-2 py-2 text-right">% del contrato</th>
                    <th className="px-2 py-2 text-right">Cobrado sin IVA</th>
                    <th className="px-2 py-2 text-right">Por cobrar con IVA</th>
                    <th className="px-2 py-2 text-right">Por estimar</th>
                  </>
                )}
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {filas.map(({ c, m, fis, estimado, cobrado, porCobrar }) => (
                <tr key={c.id} className="border-b border-slate-100 align-top">
                  <td className="px-3 py-2">
                    <div className="max-w-[300px] font-medium text-slate-900">{c.nombre}</div>
                    {!c.tiene_ficha && <span className="rounded bg-slate-100 px-1 text-[11px] text-slate-500">sin ficha</span>}
                  </td>
                  <td className="px-2 py-2 text-xs text-slate-600">
                    {codigo.get(c.empresa_id) ?? ""} · {c.cliente_nombre || "sin cliente"}
                  </td>
                  {modo === "contratos" && (
                    <>
                      <td className="px-2 py-2 text-right tabular-nums">
                        {dinero(m.original)}
                        {m.origen && m.origen !== "ficha" && <div className="text-[11px] text-slate-400">del {m.origen === "costeo" ? "costeo" : "catálogo"}</div>}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">{c.convenios.length ? `${dinero(c.convenios_monto)} (${c.convenios.length})` : "—"}</td>
                      <td className="px-2 py-2 text-right tabular-nums font-medium">{m.origen ? dinero(m.subtotal) : "—"}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{m.origen ? dinero(m.total) : "—"}</td>
                      <td className="px-2 py-2 text-right tabular-nums">
                        {c.anticipo_pct || c.retencion_pct ? `${c.anticipo_pct}% / ${c.retencion_pct}%` : "—"}
                      </td>
                    </>
                  )}
                  {modo === "avance" && (
                    <>
                      <td className="px-2 py-2 text-right tabular-nums">{c.catalogo_conceptos || "—"}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{c.catalogo_importe ? dinero(c.catalogo_importe) : "—"}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{c.catalogo_importe ? dinero(c.catalogo_ejecutado) : "—"}</td>
                      <td className="px-2 py-2 text-right tabular-nums font-medium">{fis.origen === "catalogo" ? pct(fis.pct) : <span className="text-xs text-slate-400">sin catálogo</span>}</td>
                      <td className="px-2 py-2 text-xs text-slate-500">{c.catalogo_avance_en ? new Date(c.catalogo_avance_en).toLocaleDateString("es-MX") : "—"}</td>
                    </>
                  )}
                  {modo === "estimaciones" && (
                    <>
                      <td className="px-2 py-2 text-right tabular-nums">
                        {c.ventas_num ? (
                          <Link to={`/ordenes?tipo=OV&buscar=${encodeURIComponent(c.nombre)}&backoffice=1`} className="text-sky-700 underline decoration-dotted" title={`solo las OV de ${codigo.get(c.empresa_id) ?? "la empresa"} a ${c.cliente_nombre || "su cliente"} (sin las de otras empresas del grupo)`}>
                            {dinero(c.ventas_subtotal)} <span className="text-[11px] text-slate-500">({c.ventas_num})</span>
                          </Link>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">{c.cobro.length || "—"}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{dinero(estimado)}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{m.subtotal > 0 ? pct(Math.round((estimado / m.subtotal) * 1000) / 10) : "—"}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{dinero(cobrado)}</td>
                      <td className={`px-2 py-2 text-right tabular-nums ${porCobrar > 0 ? "text-amber-700" : ""}`}>{dinero(porCobrar)}</td>
                      <td className="px-2 py-2 text-right tabular-nums">
                        {fis.pct != null && m.subtotal > 0 ? dinero((m.subtotal * fis.pct) / 100 - estimado) : <span className="text-xs text-slate-400">sin avance por catálogo</span>}
                      </td>
                    </>
                  )}
                  <td className="px-2 py-2 text-right">
                    <button type="button" className="whitespace-nowrap text-xs text-sky-700 underline" onClick={() => cambiar("ficha", c.id)}>
                      {t.boton}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {enFicha && <FichaContrato contrato={enFicha} puedeCapturar={puede} inicial={t.pestana} onCerrar={() => cambiar("ficha", null)} />}
    </div>
  );
}

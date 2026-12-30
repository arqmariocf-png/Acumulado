import { Fragment, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "../../lib/supabase";
import { moneda } from "../../lib/saldosEmpresas";
import { descargarCsv } from "../../lib/descargarArchivo";
import { moverPeriodo, rangoPeriodo, etiquetaPeriodo } from "../../lib/periodoFiltro";
import { csvResumen, cumplimiento, resumenPorEmpresa, resumenPorFecha, totalResumen, type DiaResumen, type PagoResumen } from "../../lib/resumenPagosFecha";

// Resumen por fecha de lo programado contra lo pagado (30-dic-2026, Mario:
// "un resumen para Laura de los pagos programados y ejecutados por fecha").
// Lee pagos_programados (todo tipo: proveedores, nómina, mano de obra,
// préstamos y traspasos), sin cancelados.

interface Fila {
  id: string;
  empresa_id: string;
  monto: number;
  fecha_programada: string;
  pagado_en: string | null;
  estatus: string;
  metodo: string;
}

function fechaCorta(iso: string): string {
  const [a, m, d] = iso.split("-").map(Number);
  return new Date(a, m - 1, d).toLocaleDateString("es-MX", { weekday: "short", day: "numeric", month: "short" });
}

/** Sección de Programación de pagos (30-dic-2026, Mario: "en su programación
 * de pago muéstrales esa información de todas las empresas para no hacer una
 * pestaña más"): periodo propio (semana o mes) y siempre todas las empresas. */
export function ResumenProgramadoPagado({ hoy, nombreEmpresa }: { hoy: string; nombreEmpresa: Map<string, string> }) {
  const [tipo, setTipo] = useState<"semana" | "mes">("mes");
  const [fecha, setFecha] = useState(hoy);
  const [abierto, setAbierto] = useState(true);
  const r = rangoPeriodo(tipo, fecha) ?? { desde: hoy, hasta: hoy };
  const boton = "rounded border border-slate-300 bg-white px-2 py-1 text-slate-700 hover:bg-slate-100";
  return (
    <section id="resumen-pagos" className="mb-6 scroll-mt-20 rounded border border-slate-200 bg-slate-50 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <button onClick={() => setAbierto(!abierto)} className="text-base font-semibold text-slate-900">
          {abierto ? "▾" : "▸"} Programado vs pagado por fecha · todas las empresas
        </button>
        {abierto && (
          <>
            <div className="ml-auto flex overflow-hidden rounded border border-slate-300 bg-white">
              {(["semana", "mes"] as const).map((t) => (
                <button key={t} onClick={() => setTipo(t)} className={`px-3 py-1 ${tipo === t ? "bg-slate-900 text-white" : "text-slate-700"}`}>
                  {t === "semana" ? "Semana" : "Mes"}
                </button>
              ))}
            </div>
            <button onClick={() => setFecha(moverPeriodo(tipo, fecha, -1))} className={boton} aria-label="Anterior">‹</button>
            <span className="min-w-36 text-center font-medium capitalize">{etiquetaPeriodo(tipo, fecha)}</span>
            <button onClick={() => setFecha(moverPeriodo(tipo, fecha, 1))} className={boton} aria-label="Siguiente">›</button>
            {fecha !== hoy && (
              <button onClick={() => setFecha(hoy)} className="text-xs text-sky-700 underline">hoy</button>
            )}
          </>
        )}
      </div>
      {abierto && <ResumenPagosFecha desde={r.desde} hasta={r.hasta} empresaId={null} nombreEmpresa={nombreEmpresa} hoy={hoy} />}
    </section>
  );
}

export function ResumenPagosFecha({ desde, hasta, empresaId, nombreEmpresa, hoy }: { desde: string; hasta: string; empresaId: string | null; nombreEmpresa: Map<string, string>; hoy: string }) {
  const [metodo, setMetodo] = useState("");
  const [abierto, setAbierto] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ["pagos-programados", "resumen-fecha", desde, hasta, empresaId],
    queryFn: async () => {
      const filas: Fila[] = [];
      for (let i = 0; ; i += 1000) {
        let q = supabase
          .from("pagos_programados")
          .select("id, empresa_id, monto, fecha_programada, pagado_en, estatus, metodo")
          .neq("estatus", "cancelado")
          .or(`and(fecha_programada.gte.${desde},fecha_programada.lte.${hasta}),and(pagado_en.gte.${desde},pagado_en.lte.${hasta})`)
          .order("id")
          .range(i, i + 999);
        if (empresaId) q = q.eq("empresa_id", empresaId);
        const { data, error } = await q;
        if (error) throw error;
        filas.push(...((data ?? []) as Fila[]));
        if ((data ?? []).length < 1000) break;
      }
      return filas;
    },
  });

  const pagos = useMemo<PagoResumen[]>(
    () =>
      (data ?? [])
        .filter((f) => !metodo || (metodo === "efectivo" ? f.metodo === "efectivo" : f.metodo !== "efectivo"))
        .map((f) => ({ ...f, monto: Number(f.monto), empresa: nombreEmpresa.get(f.empresa_id) ?? "—" })),
    [data, metodo, nombreEmpresa],
  );
  const dias = useMemo(() => resumenPorFecha(pagos, desde, hasta), [pagos, desde, hasta]);
  const total = useMemo(() => totalResumen(dias), [dias]);
  const porEmpresa = useMemo(() => resumenPorEmpresa(pagos, desde, hasta), [pagos, desde, hasta]);
  const empresasDelDia = (fecha: string) => porEmpresa.map((e) => ({ empresa: e.empresa, dia: e.dias.find((d) => d.fecha === fecha) })).filter((x): x is { empresa: string; dia: DiaResumen } => !!x.dia);

  function descargar() {
    descargarCsv(`resumen-pagos-${desde}-a-${hasta}.csv`, csvResumen([{ empresa: empresaId ? nombreEmpresa.get(empresaId) ?? "" : "Todas", dias }, ...(empresaId ? [] : porEmpresa)]));
  }

  const pct = cumplimiento(total);
  const vencido = dias.filter((d) => d.fecha < hoy).reduce((s, d) => s + d.programado_pendiente.monto, 0);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <select value={metodo} onChange={(e) => setMetodo(e.target.value)} className="rounded border border-slate-300 px-2 py-1.5">
          <option value="">Banco y efectivo</option>
          <option value="banco">Solo banco (transferencia y cheque)</option>
          <option value="efectivo">Solo efectivo</option>
        </select>
        <button onClick={descargar} disabled={dias.length === 0} className="rounded border border-slate-300 bg-white px-3 py-1.5 text-slate-700 hover:bg-slate-100 disabled:opacity-50">
          Descargar (Excel)
        </button>
        <span className="text-xs text-slate-500">Incluye proveedores, nómina, mano de obra, préstamos y traspasos; sin cancelados.</span>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Dato etiqueta="Programado en el periodo" valor={moneda(total.programado.monto)} sub={`${total.programado.n} pagos`} />
        <Dato etiqueta="De eso ya pagado" valor={moneda(total.programado_a_tiempo.monto + total.programado_tarde.monto)} sub={pct == null ? "" : `${pct} % · tarde ${moneda(total.programado_tarde.monto)}`} />
        <Dato etiqueta="Pendiente de lo programado" valor={moneda(total.programado_pendiente.monto)} sub={vencido > 0 ? `${moneda(vencido)} ya vencido` : `${total.programado_pendiente.n} pagos`} alerta={vencido > 0} />
        <Dato etiqueta="Pagado en el periodo" valor={moneda(total.ejecutado.monto)} sub={`${total.ejecutado.n} pagos · efectivo ${moneda(total.ejecutado_efectivo.monto)}`} fuerte />
        <Dato etiqueta="Pagado de otra fecha" valor={moneda(total.ejecutado_otra_fecha.monto)} sub="se adelantó o se atrasó" />
      </div>

      {!empresaId && porEmpresa.length > 1 && (
        <div className="mb-4 overflow-x-auto rounded border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500">
              <tr>
                <th className="px-3 py-2">Por empresa</th>
                <th className="px-3 py-2 text-right">Programado</th>
                <th className="px-3 py-2 text-right">Pagado a tiempo</th>
                <th className="px-3 py-2 text-right">Pagado tarde</th>
                <th className="px-3 py-2 text-right">Pendiente</th>
                <th className="px-3 py-2 text-right">% cumplido</th>
                <th className="border-l border-slate-200 px-3 py-2 text-right">Pagado en el periodo</th>
                <th className="px-3 py-2 text-right">De otra fecha</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {porEmpresa.map((e) => (
                <Renglon key={e.empresa} d={{ ...e.total, fecha: "total" }} titulo={<span className="font-medium">{e.empresa}</span>} hoy={hoy} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {error && <p className="mb-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{(error as Error).message}</p>}
      {isLoading && <p className="text-sm text-slate-400">Cargando…</p>}
      {!isLoading && dias.length === 0 && <p className="text-sm text-slate-500">No hay pagos programados ni hechos en este periodo.</p>}

      {dias.length > 0 && (
        <div className="overflow-x-auto rounded border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500">
              <tr>
                <th className="px-3 py-2">Fecha</th>
                <th className="px-3 py-2 text-right">Programado</th>
                <th className="px-3 py-2 text-right">Pagado a tiempo</th>
                <th className="px-3 py-2 text-right">Pagado tarde</th>
                <th className="px-3 py-2 text-right">Pendiente</th>
                <th className="px-3 py-2 text-right">% cumplido</th>
                <th className="border-l border-slate-200 px-3 py-2 text-right">Pagado ese día</th>
                <th className="px-3 py-2 text-right">De otra fecha</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {dias.map((d) => (
                <Fragment key={d.fecha}>
                  <Renglon d={d} titulo={<span className="capitalize">{fechaCorta(d.fecha)}</span>} hoy={hoy} abierto={abierto === d.fecha} onAbrir={empresaId ? undefined : () => setAbierto(abierto === d.fecha ? null : d.fecha)} verPagos={d.ejecutado.n > 0 ? `/finanzas/historial-pagos?ver=pagos&fecha=${d.fecha}` : undefined} />
                  {abierto === d.fecha &&
                    empresasDelDia(d.fecha).map((e) => <Renglon key={e.empresa} d={e.dia} titulo={<span className="pl-4 text-xs text-slate-600">{e.empresa}</span>} hoy={hoy} sub />)}
                </Fragment>
              ))}
            </tbody>
            <tfoot className="border-t-2 border-slate-300 bg-slate-50 font-semibold">
              <Renglon d={total} titulo="Total" hoy={hoy} />
            </tfoot>
          </table>
        </div>
      )}
      <p className="mt-2 text-xs text-slate-500">
        "Programado" es lo que tenía esa fecha de pago; "Pagado ese día" es lo que se pagó ese día aunque estuviera programado para otro. Pagar antes de la fecha cuenta como a tiempo. {empresaId ? "" : "Clic en un día para verlo por empresa."}
      </p>
    </div>
  );
}

function Renglon({ d, titulo, hoy, abierto, onAbrir, verPagos, sub = false }: { d: DiaResumen; titulo: React.ReactNode; hoy: string; abierto?: boolean; onAbrir?: () => void; verPagos?: string; sub?: boolean }) {
  const c = cumplimiento(d);
  const vencido = d.fecha !== "total" && d.fecha < hoy && d.programado_pendiente.monto > 0;
  const celda = (v: number, extra = "") => <td className={`px-3 py-1.5 text-right tabular-nums ${v === 0 ? "text-slate-300" : ""} ${extra}`}>{moneda(v)}</td>;
  return (
    <tr className={`border-t border-slate-100 ${sub ? "bg-slate-50/60" : ""} ${onAbrir ? "cursor-pointer hover:bg-sky-50" : ""}`} onClick={onAbrir}>
      <td className="px-3 py-1.5">
        {onAbrir && <span className="mr-1 text-slate-400">{abierto ? "▾" : "▸"}</span>}
        {titulo}
      </td>
      {celda(d.programado.monto)}
      {celda(d.programado_a_tiempo.monto, "text-emerald-700")}
      {celda(d.programado_tarde.monto, "text-amber-700")}
      {celda(d.programado_pendiente.monto, vencido ? "font-semibold text-red-700" : "")}
      <td className={`px-3 py-1.5 text-right tabular-nums ${c == null ? "text-slate-300" : c >= 100 ? "text-emerald-700" : vencido ? "text-red-700" : "text-slate-700"}`}>{c == null ? "—" : `${c} %`}</td>
      {celda(d.ejecutado.monto, "border-l border-slate-200 font-medium")}
      {celda(d.ejecutado_otra_fecha.monto, "text-slate-500")}
      <td className="px-3 py-1.5 text-right">
        {verPagos && (
          <Link to={verPagos} onClick={(e) => e.stopPropagation()} className="text-xs text-sky-700 underline decoration-dotted hover:text-sky-900">
            ver pagos
          </Link>
        )}
      </td>
    </tr>
  );
}

function Dato({ etiqueta, valor, sub, fuerte = false, alerta = false }: { etiqueta: string; valor: string; sub?: string; fuerte?: boolean; alerta?: boolean }) {
  return (
    <div className={`rounded border px-3 py-2 ${fuerte ? "border-slate-900 bg-slate-900 text-white" : alerta ? "border-red-200 bg-red-50" : "border-slate-200 bg-white"}`}>
      <p className={`text-[11px] uppercase ${fuerte ? "text-slate-300" : "text-slate-500"}`}>{etiqueta}</p>
      <p className="text-lg font-semibold tabular-nums">{valor}</p>
      {sub && <p className={`text-[11px] ${fuerte ? "text-slate-300" : alerta ? "text-red-700" : "text-slate-500"}`}>{sub}</p>}
    </div>
  );
}

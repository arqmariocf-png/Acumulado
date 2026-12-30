import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabase";
import { moneda } from "../../lib/saldosEmpresas";
import { armarHojaPagos, csvHojaPagos, htmlHojaPagos, type EntradaHoja, type PagoHoja, resumenDiaTotal, type ResumenDiaHoja, type HojaEmpresa } from "../../lib/hojaPagos";
import { abrirParaImprimir, abrirVentanaImpresion } from "../../lib/imprimir";
import { useFechasEstadoCuenta, useSaldosDia } from "./SaldosEmpresas";
import { descargarCsv } from "../../lib/descargarArchivo";

/** Se vuelve a consultar sola cada minuto y al regresar a la pestaña, para
 * ver lo que tesorería va pagando y los estados de cuenta que se suben
 * (21-dic-2026, Laura: "no actualiza los pagos que realiza Delia"). */
const REFRESCO = { refetchInterval: 60_000, refetchOnWindowFocus: true } as const;

function restarDias(iso: string, dias: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - dias);
  return d.toISOString().slice(0, 10);
}

function fechaCorta(iso: string): string {
  const [a, m, d] = iso.split("-");
  return `${d}.${m}.${a.slice(2)}`;
}

/** Hoja de pagos del día por empresa, como el Excel de Laura ("PAGOS
 * 30.09.26"): saldo inicial por cuenta, pagos del día con OC, forma de pago
 * y proyecto, y saldo corrido (30-sep-2026). */
export function HojaPagosDia({ filtroEmpresa, hoy }: { filtroEmpresa: string; hoy: string }) {
  const [fecha, setFecha] = useState(hoy);
  const [abierta, setAbierta] = useState(true);
  const qc = useQueryClient();
  const [actualizando, setActualizando] = useState(false);
  const actualizar = async () => {
    setActualizando(true);
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["pagos-programados"] }),
      qc.invalidateQueries({ queryKey: ["saldos-dia"] }),
      qc.invalidateQueries({ queryKey: ["cuentas-estado-cuenta-al"] }),
    ]);
    setActualizando(false);
  };
  const { data: saldos, isLoading: cargandoSaldos } = useSaldosDia(fecha);
  // Hasta qué día está al día cada cuenta (último estado de cuenta cargado,
  // aunque no trajera movimientos nuevos) y su último movimiento.
  const { data: saldoAl } = useFechasEstadoCuenta(fecha);
  const { data: pagos, isLoading: cargandoPagos, error } = useQuery({
    queryKey: ["pagos-programados", "hoja", fecha],
    queryFn: async () => {
      // Por páginas de 1,000 (30-dic-2026, Laura: "me sale que no se han hecho
      // pagos de ninguna empresa más que Aceros y CSC"): con lo pagado en 45
      // días pasan de 1,000 renglones y PostgREST cortaba el resto.
      const filas: PagoHoja[] = [];
      for (let desde = 0; ; desde += 1000) {
        const { data, error: err } = await supabase
          .from("v_pagos_programados")
          .select("id, empresa_id, empresa_nombre, cuenta_id, id_orden, beneficiario, concepto, monto, fecha_programada, estatus, metodo, tipo_pago_backoffice, oc_proyecto, notas, referencia, pagado_en, tipo")
          .neq("estatus", "cancelado")
          // Del día, vencidos sin pagar, TODO lo pendiente a futuro (10-nov-2026,
          // Laura: "que todo lo que programe se vea") y lo que tesorería pagó en
          // los últimos 45 días aunque estuviera programado para otro día: si el
          // estado de cuenta todavía no lo trae, se resta (21-dic-2026).
          .or(`fecha_programada.eq.${fecha},estatus.eq.pendiente,and(estatus.eq.pagado,pagado_en.gte.${restarDias(fecha, 45)},pagado_en.lte.${fecha})`)
          .order("id")
          .range(desde, desde + 999);
        if (err) throw err;
        filas.push(...((data ?? []) as PagoHoja[]));
        if ((data ?? []).length < 1000) break;
      }
      return filas;
    },
    ...REFRESCO,
  });

  // Traspasos y préstamos que llegan a otra empresa o cuenta: abono en la
  // hoja de la empresa destino (8-oct-2026, Laura).
  const { data: entradas } = useQuery({
    queryKey: ["pagos-programados", "hoja-entradas", fecha],
    queryFn: async () => {
      const [mov, emp, cta] = await Promise.all([
        supabase
          .from("pagos_programados")
          .select("empresa_id, cuenta_id, destino_empresa_id, monto, fecha_programada, estatus, tipo")
          .in("tipo", ["traspaso", "prestamo"])
          .not("destino_empresa_id", "is", null)
          .neq("estatus", "cancelado")
          .or(`fecha_programada.eq.${fecha},and(estatus.eq.pendiente,fecha_programada.lt.${fecha})`),
        supabase.from("empresas").select("id, nombre"),
        supabase.from("cuentas_bancarias").select("id, banco, ultimos_4"),
      ]);
      if (mov.error) throw mov.error;
      const nombre = new Map((emp.data ?? []).map((e) => [e.id as string, e.nombre as string]));
      const cuenta = new Map((cta.data ?? []).map((c) => [c.id as string, `${c.banco} ${c.ultimos_4}`]));
      return (mov.data ?? []).map(
        (m): EntradaHoja => ({
          empresa_id: m.destino_empresa_id as string,
          empresa_nombre: nombre.get(m.destino_empresa_id as string) ?? "",
          origen: `${nombre.get(m.empresa_id as string) ?? ""}${m.cuenta_id ? ` ${cuenta.get(m.cuenta_id as string) ?? ""}` : ""}`.trim(),
          monto: Number(m.monto),
          fecha_programada: m.fecha_programada as string,
          estatus: m.estatus as EntradaHoja["estatus"],
          tipo: m.tipo as EntradaHoja["tipo"],
        }),
      );
    },
    ...REFRESCO,
  });

  const hojas = useMemo(
    () =>
      armarHojaPagos(
        (saldos ?? []).map((s) => ({ cuenta_id: s.cuenta_id, empresa_id: s.empresa_id, empresa_nombre: s.empresa_nombre, banco: s.banco, ultimos_4: s.ultimos_4, alias: s.alias, saldo_inicial: Number(s.saldo_inicial), saldo_final: Number(s.saldo_final), saldo_al: saldoAl ? (saldoAl.get(s.cuenta_id)?.al ?? null) : undefined, ultimo_movimiento: saldoAl?.get(s.cuenta_id)?.ultimo ?? null })),
        pagos ?? [],
        fecha,
        entradas ?? [],
      ).filter((h) => !filtroEmpresa || h.empresa_id === filtroEmpresa),
    [saldos, pagos, fecha, filtroEmpresa, entradas, saldoAl],
  );

  function imprimir() {
    const ventana = abrirVentanaImpresion();
    abrirParaImprimir(htmlHojaPagos(fechaCorta(fecha), hojas), ventana);
  }

  function excel() {
    descargarCsv(`pagos-${fecha}.csv`, csvHojaPagos(hojas));
  }

  return (
    <div className="mb-4 rounded border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-3 py-2">
        <button type="button" onClick={() => setAbierta((v) => !v)} className="text-sm font-semibold text-slate-700">
          {abierta ? "▾" : "▸"} Hoja de pagos del día por empresa
        </button>
        <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value || hoy)} className="rounded border border-slate-300 px-2 py-1 text-xs" />
        <span className="text-xs text-slate-500">saldo inicial de cada cuenta, más traspasos y préstamos que llegan, menos OC, nómina, mano de obra, traspasos y préstamos del día (y los vencidos sin pagar, más lo que tesorería ya pagó y aún no trae el estado de cuenta); se actualiza sola cada minuto; el efectivo y lo programado para después se listan aparte, sin restar</span>
        <span className="ml-auto flex gap-2">
          <button type="button" onClick={actualizar} disabled={actualizando} className="rounded border border-slate-300 px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-50" title="Volver a traer pagos y saldos">
            {actualizando ? "Actualizando…" : "↻ Actualizar"}
          </button>
          <button type="button" onClick={imprimir} disabled={hojas.length === 0} className="rounded border border-slate-300 px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-50">
            Imprimir
          </button>
          <button type="button" onClick={excel} disabled={hojas.length === 0} className="rounded border border-slate-300 px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-50">
            Excel
          </button>
        </span>
      </div>
      {abierta && (
        <div className="space-y-4 p-3">
          {(cargandoSaldos || cargandoPagos) && <p className="text-sm text-slate-400">Cargando…</p>}
          {error && <p className="text-sm text-red-600">{(error as Error).message}</p>}
          {!cargandoSaldos && !cargandoPagos && hojas.length === 0 && <p className="text-sm text-slate-400">Sin saldos ni pagos para esta fecha.</p>}
          {hojas.length > 0 && <ResumenDelDia hojas={hojas} fecha={fecha} hoy={hoy} />}
          {hojas.map((h) => (
            <div key={h.empresa_id} className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-800 text-left text-white">
                    <th colSpan={8} className="px-2 py-1.5 text-sm font-semibold">
                      {h.empresa_nombre}
                      <span className="ml-3 text-[11px] font-normal text-slate-300">{textoDia(h.dia)}</span>
                    </th>
                  </tr>
                  <tr className="bg-slate-800 text-[10px] uppercase text-slate-200">
                    <th className="px-2 py-1 text-left">OC</th>
                    <th className="px-2 py-1 text-left">Proveedor</th>
                    <th className="px-2 py-1 text-right">Abono</th>
                    <th className="px-2 py-1 text-right">Cargo</th>
                    <th className="px-2 py-1 text-right">Saldo</th>
                    <th className="px-2 py-1 text-left">Forma de pago</th>
                    <th className="px-2 py-1 text-left">Proyecto</th>
                    <th className="px-2 py-1 text-left">Comentarios</th>
                  </tr>
                </thead>
                <tbody>
                  {h.renglones.map((r, i) => (
                    <tr key={i} className="border-b border-slate-100">
                      <td className="px-2 py-1 font-mono">{r.oc ?? ""}</td>
                      <td className="px-2 py-1">{r.proveedor}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{r.abono != null ? moneda(r.abono) : ""}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{r.cargo != null ? moneda(r.cargo) : ""}</td>
                      <td className={`px-2 py-1 text-right tabular-nums ${r.saldo < 0 ? "font-medium text-red-700" : ""}`}>{moneda(r.saldo)}</td>
                      <td className="px-2 py-1 text-slate-600">{r.forma_pago ?? ""}</td>
                      <td className="px-2 py-1 text-slate-600">{r.proyecto ?? ""}</td>
                      <td className={`px-2 py-1 ${r.saldo_viejo ? "font-medium text-amber-700" : "text-slate-600"}`}>{r.comentarios ?? ""}</td>
                    </tr>
                  ))}
                  <tr className="bg-sky-50 font-semibold">
                    <td className="px-2 py-1" />
                    <td className="px-2 py-1">Total</td>
                    <td className="px-2 py-1 text-right tabular-nums">{moneda(h.abonos)}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{moneda(h.cargos)}</td>
                    <td className={`px-2 py-1 text-right tabular-nums ${h.saldo < 0 ? "text-red-700" : ""}`}>{moneda(h.saldo)}</td>
                    <td colSpan={3} className="px-2 py-1 font-normal text-slate-600">
                      {h.n_efectivo > 0 && `Efectivo aparte (no sale del banco): ${h.n_efectivo} · ${moneda(h.efectivo)}`}
                    </td>
                  </tr>
                  {h.por_venir.length > 0 && (
                    <>
                      <tr className="bg-slate-100 text-[10px] uppercase text-slate-600">
                        <th colSpan={8} className="px-2 py-1 text-left">
                          Programado para después de esta fecha (no se resta del saldo del día)
                        </th>
                      </tr>
                      {h.por_venir.map((r, i) => (
                        <tr key={`v${i}`} className="border-b border-slate-100 text-slate-700">
                          <td className="px-2 py-1 font-mono">{r.oc ?? ""}</td>
                          <td className="px-2 py-1">{r.proveedor}</td>
                          <td className="px-2 py-1" />
                          <td className="px-2 py-1 text-right tabular-nums">{moneda(r.cargo ?? 0)}</td>
                          <td className="px-2 py-1 text-right tabular-nums text-slate-500">{moneda(r.saldo)}</td>
                          <td className="px-2 py-1 text-slate-600">{r.forma_pago ?? ""}</td>
                          <td className="px-2 py-1 text-slate-600">{r.proyecto ?? ""}</td>
                          <td className="px-2 py-1 text-slate-600">{r.comentarios ?? ""}</td>
                        </tr>
                      ))}
                      <tr className="bg-slate-50 font-semibold text-slate-700">
                        <td className="px-2 py-1" />
                        <td className="px-2 py-1">Programado para después</td>
                        <td className="px-2 py-1" />
                        <td className="px-2 py-1 text-right tabular-nums">{moneda(h.por_venir_total)}</td>
                        <td className="px-2 py-1" />
                        <td colSpan={3} className="px-2 py-1 font-normal text-slate-600">{h.por_venir.length} pago(s)</td>
                      </tr>
                    </>
                  )}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function textoDia(d: ResumenDiaHoja): string {
  return [
    `programado del día ${moneda(d.programado.monto)} (${d.programado.n})`,
    `pagado ese día ${moneda(d.pagado.monto)} (${d.pagado.n})`,
    d.pendiente.n ? `pendiente ${moneda(d.pendiente.monto)}` : null,
    d.vencido.n ? `vencido de otros días ${moneda(d.vencido.monto)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Lo del día de todas las empresas en la misma hoja (30-dic-2026, Mario: "no
 * lo queremos en un apartado aparte… unificar las demás empresas con los
 * movimientos del día que escoge"). */
function ResumenDelDia({ hojas, fecha, hoy }: { hojas: HojaEmpresa[]; fecha: string; hoy: string }) {
  const total = resumenDiaTotal(hojas);
  const pct = (d: ResumenDiaHoja) => (d.programado.monto > 0 ? `${Math.round(((d.programado.monto - d.pendiente.monto) / d.programado.monto) * 100)} %` : "—");
  const celda = (v: number, extra = "") => <td className={`px-2 py-1 text-right tabular-nums ${v === 0 ? "text-slate-300" : ""} ${extra}`}>{moneda(v)}</td>;
  const fila = (nombre: string, d: ResumenDiaHoja, fuerte = false) => (
    <tr key={nombre} className={fuerte ? "bg-sky-50 font-semibold" : "border-b border-slate-100"}>
      <td className="px-2 py-1">{nombre}</td>
      {celda(d.programado.monto)}
      <td className="px-2 py-1 text-right tabular-nums text-slate-500">{d.programado.n || ""}</td>
      {celda(d.pagado.monto, "text-emerald-700")}
      <td className="px-2 py-1 text-right tabular-nums text-slate-500">{d.pagado.n || ""}</td>
      {celda(d.pendiente.monto, d.pendiente.monto > 0 && fecha < hoy ? "text-red-700" : "")}
      {celda(d.vencido.monto, d.vencido.monto > 0 ? "text-red-700" : "")}
      <td className="px-2 py-1 text-right tabular-nums">{pct(d)}</td>
    </tr>
  );
  return (
    <div className="overflow-x-auto rounded border border-slate-200">
      <table className="w-full text-xs">
        <thead>
          <tr className="bg-slate-100 text-[10px] uppercase text-slate-600">
            <th className="px-2 py-1 text-left">Del día · todas las empresas</th>
            <th className="px-2 py-1 text-right">Programado</th>
            <th className="px-2 py-1 text-right">Pagos</th>
            <th className="px-2 py-1 text-right">Pagado ese día</th>
            <th className="px-2 py-1 text-right">Pagos</th>
            <th className="px-2 py-1 text-right">Pendiente del día</th>
            <th className="px-2 py-1 text-right">Vencido de otros días</th>
            <th className="px-2 py-1 text-right">% pagado</th>
          </tr>
        </thead>
        <tbody>
          {hojas.map((h) => fila(h.empresa_nombre, h.dia))}
          {fila("Total", total, true)}
        </tbody>
      </table>
      <p className="px-2 py-1 text-[11px] text-slate-500">"Pagado ese día" incluye lo que se pagó ese día aunque estuviera programado para otra fecha; cada pago sale en la hoja de su empresa.</p>
    </div>
  );
}

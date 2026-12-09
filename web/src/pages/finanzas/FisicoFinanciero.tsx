import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabase";
import { CifraOrigen } from "../../components/Origen";
import { PresupuestoDireccion } from "./PresupuestoDireccion";
import { descargarCsv } from "../../lib/descargarArchivo";
import { leerPresupuestoPegado } from "../../lib/costeoObra";
import { conceptosDesdeLibro, importeCatalogo, numeroCelda, revisarConcepto, type ConceptoCatalogo } from "../../lib/catalogoObraExcel";
import { SEMAFOROS, type ObraAvance, type PresupuestoObra, type RealMes } from "../../lib/avanceFinanciero";
import {
  SEMAFOROS_COBRO,
  TIPOS_CONTRATO,
  csvFisicoFinanciero,
  filaFisicoFinanciero,
  formaDesde,
  importesDoc,
  montoContratado,
  ordenarFilas,
  revisarContrato,
  totalesFF,
  type ContratoObra,
  type FilaFF,
  type FormaContrato,
  type ModoIva,
} from "../../lib/fisicoFinanciero";

// Avance físico-financiero (7-dic-2026, Mario): el reporte oficial. Cobro
// (cliente) | Gasto (obra), con botón Sin IVA / Con IVA, dos semáforos y la
// ficha del contrato de cada obra (tipo, cliente, monto, convenios, facturas
// y estimaciones ligadas y avance por concepto del catálogo del cliente).

const tarjeta = "rounded-xl border border-slate-200 bg-white";
const campo = "w-full rounded border border-slate-300 px-2 py-1.5 text-sm";
const etiqueta = "text-xs text-slate-600";

function dinero(n: number | null | undefined): string {
  if (n == null) return "—";
  return (Number(n) || 0).toLocaleString("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 });
}
function pct(n: number | null | undefined): string {
  return n == null ? "—" : `${n.toLocaleString("es-MX", { maximumFractionDigits: 1 })}%`;
}

function Barra({ valor, otro, alerta }: { valor: number | null; otro?: number | null; alerta?: boolean }) {
  const v = Math.max(0, Math.min(valor ?? 0, 100));
  const o = otro == null ? null : Math.max(0, Math.min(otro, 100));
  return (
    <div className="relative mt-1 h-1.5 w-20 rounded-full bg-slate-100">
      <div className={`h-1.5 rounded-full ${alerta ? "bg-red-600" : "bg-slate-800"}`} style={{ width: `${v}%` }} />
      {o != null && <div className="absolute -top-0.5 h-2.5 w-0.5 bg-sky-600" style={{ left: `${o}%` }} title={`avance físico ${o}%`} />}
    </div>
  );
}

export interface PropsFisicoFinanciero {
  obras: ObraAvance[];
  real: RealMes[];
  presupuestos: PresupuestoObra[];
  contratos: ContratoObra[];
  cargando: boolean;
  puedeCapturar: boolean;
  /** Abre el panel "de dónde sale" de lo gastado o lo pagado de una obra. */
  verGasto: (obraId: string, campo: "real" | "pagado" | "pendiente", cifra: number) => void;
  irACapturar: (obraId: string) => void;
  fichaInicial: string | null;
}

export function FisicoFinanciero({ obras, real, presupuestos, contratos, cargando, puedeCapturar, verGasto, irACapturar, fichaInicial }: PropsFisicoFinanciero) {
  const [modo, setModo] = useState<ModoIva>("sin");
  const [ficha, setFicha] = useState<string | null>(fichaInicial);
  const empresas = useMemo(() => new Map(obras.map((o) => [o.empresa_id, o.empresa_codigo ?? ""])), [obras]);

  const filas = useMemo(() => {
    const porObra = new Map<string, { p: number; r: number; g: number }>();
    const conPresupuesto = new Set<string>();
    for (const p of presupuestos) {
      const x = porObra.get(p.proyecto_id) ?? { p: 0, r: 0, g: 0 };
      x.p += Number(p.monto) || 0;
      porObra.set(p.proyecto_id, x);
      conPresupuesto.add(p.proyecto_id);
    }
    for (const r of real) {
      const x = porObra.get(r.proyecto_id) ?? { p: 0, r: 0, g: 0 };
      x.r += r.real;
      x.g += r.pagado;
      porObra.set(r.proyecto_id, x);
    }
    const contratoDe = new Map(contratos.map((c) => [c.id, c]));
    const salida: FilaFF[] = [];
    for (const o of obras) {
      const c = contratoDe.get(o.id);
      if (!c) continue;
      const x = porObra.get(o.id) ?? { p: 0, r: 0, g: 0 };
      const presupuesto = conPresupuesto.has(o.id) ? x.p : Number(o.presupuesto_control) || 0;
      const m = montoContratado(c);
      if (presupuesto <= 0 && Math.abs(x.r) < 0.01 && m.subtotal <= 0 && c.cobro.length === 0) continue;
      salida.push(filaFisicoFinanciero({ contrato: c, fisicoRespaldo: o.fisico_pct ?? null, presupuesto, gastado: x.r, pagado: x.g }, modo));
    }
    return ordenarFilas(salida);
  }, [obras, real, presupuestos, contratos, modo]);
  const t = totalesFF(filas);
  const enFicha = ficha ? contratos.find((c) => c.id === ficha) ?? null : null;
  const sinContrato = filas.filter((f) => f.contratadoOrigen == null).length;
  const etiquetaModo = modo === "con" ? "con IVA" : "sin IVA";

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg bg-slate-100 p-1 text-sm" role="group" aria-label="IVA">
          {(["sin", "con"] as ModoIva[]).map((m) => (
            <button key={m} type="button" onClick={() => setModo(m)} className={`rounded-md px-3 py-1 ${modo === m ? "bg-white font-semibold shadow-sm" : "text-slate-600"}`}>
              {m === "sin" ? "Sin IVA (rentabilidad)" : "Con IVA (flujo y cobranza)"}
            </button>
          ))}
        </div>
        <button type="button" className="rounded border border-slate-300 px-3 py-1.5 text-sm" onClick={() => descargarCsv(`fisico-financiero-${etiquetaModo.replace(" ", "-")}.csv`, csvFisicoFinanciero(filas, empresas))} disabled={!filas.length}>
          Descargar Excel ({filas.length})
        </button>
      </div>

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Tarjeta titulo={`Contratado (${etiquetaModo})`} valor={dinero(t.contratado)} detalle={`${t.obras} obras${sinContrato ? ` · ${sinContrato} sin contrato capturado` : ""}`} />
        <Tarjeta titulo="Valor avanzado" valor={dinero(t.valorAvanzado)} detalle={`estimado ${dinero(t.estimado)} · por estimar ${dinero(t.porEstimar)}`} />
        <Tarjeta titulo="Cobrado / por cobrar" valor={dinero(t.cobrado)} detalle={`por cobrar ${dinero(t.porCobrar)}`} tono={t.alertasCobro ? "text-amber-700" : undefined} extra={t.alertasCobro ? `${t.alertasCobro} obras cobrando más lento que el avance` : undefined} />
        <Tarjeta titulo="Gastado / presupuesto" valor={dinero(t.gastado)} detalle={`presupuesto ${dinero(t.presupuesto)} · pendiente de pago ${dinero(t.pendientePago)}`} extra={t.alertasGasto ? `${t.alertasGasto} obras con desfase o rebasadas` : undefined} />
        <Tarjeta titulo="Utilidad esperada (sin IVA)" valor={dinero(t.utilidadEsperada)} detalle="contratado − gasto esperado al terminar" tono={t.utilidadEsperada < 0 ? "text-red-700" : undefined} />
      </div>

      {cargando && <p className="text-sm text-slate-500">Cargando…</p>}
      {!cargando && filas.length === 0 && <p className="text-sm text-slate-500">No hay obras con contrato, presupuesto, gasto o facturas con estos filtros.</p>}
      {filas.length > 0 && (
        <div className={`${tarjeta} overflow-x-auto`}>
          <table className="min-w-[1400px] w-full text-sm">
            <thead className="text-xs text-slate-500">
              <tr className="border-b border-slate-200">
                <th rowSpan={2} className="px-3 py-2 text-left align-bottom">Obra</th>
                <th colSpan={7} className="border-l border-slate-200 bg-sky-50 px-3 py-1 text-left font-semibold text-sky-800">Cobro (cliente) · {etiquetaModo}</th>
                <th colSpan={6} className="border-l border-slate-200 bg-amber-50 px-3 py-1 text-left font-semibold text-amber-800">Gasto (obra) · {etiquetaModo}</th>
              </tr>
              <tr className="border-b border-slate-200 text-right">
                <th className="border-l border-slate-200 px-2 py-1">Contratado</th>
                <th className="px-2 py-1">% físico</th>
                <th className="px-2 py-1">Valor avanzado</th>
                <th className="px-2 py-1">Estimado</th>
                <th className="px-2 py-1">Cobrado / por cobrar</th>
                <th className="px-2 py-1">Por estimar</th>
                <th className="px-2 py-1 text-left">Cobro</th>
                <th className="border-l border-slate-200 px-2 py-1">Presupuesto</th>
                <th className="px-2 py-1">Gastado</th>
                <th className="px-2 py-1">Pagado / pendiente</th>
                <th className="px-2 py-1">% gastado</th>
                <th className="px-2 py-1">Utilidad esperada</th>
                <th className="px-2 py-1 text-left">Gasto</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((f) => (
                <FilaTabla key={f.contrato.id} f={f} empresa={empresas.get(f.contrato.empresa_id) ?? ""} abrirFicha={() => setFicha(f.contrato.id)} verGasto={verGasto} irACapturar={irACapturar} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-slate-500">
        Contratado = monto original del contrato + convenios (ficha de cada obra; sin ficha, el costeo del director o el catálogo del cliente). % físico = lo ejecutado de cada concepto del catálogo del cliente
        ponderado por su importe; sin catálogo, el de siempre (tareas, suministro y PU). Valor avanzado = contratado × % físico. Estimado = facturas y estimaciones ligadas a la obra; por estimar = valor avanzado −
        estimado. Gastado = OC, OS y mano de obra de la obra (lo mismo que el resto de las pestañas). Con IVA: el IVA real de cada factura y de cada OC (la mano de obra no lleva); retenciones aparte. La utilidad
        esperada siempre es sin IVA: contratado − (gastado + lo que falta del presupuesto según el avance). Semáforo de cobro: % estimado contra % físico (ámbar 5 puntos atrás, rojo 15). Semáforo de gasto: %
        gastado contra % físico.
      </p>
      {enFicha && <FichaContrato contrato={enFicha} puedeCapturar={puedeCapturar} onCerrar={() => setFicha(null)} />}
    </div>
  );
}

function Tarjeta({ titulo, valor, detalle, tono, extra }: { titulo: string; valor: string; detalle?: string; tono?: string; extra?: string }) {
  return (
    <div className={`${tarjeta} p-4`}>
      <p className="text-xs text-slate-500">{titulo}</p>
      <p className={`text-xl font-semibold tabular-nums ${tono ?? "text-slate-900"}`}>{valor}</p>
      {detalle && <p className="text-xs text-slate-500">{detalle}</p>}
      {extra && <p className="text-xs font-medium text-amber-700">{extra}</p>}
    </div>
  );
}

function FilaTabla({ f, empresa, abrirFicha, verGasto, irACapturar }: { f: FilaFF; empresa: string; abrirFicha: () => void; verGasto: PropsFisicoFinanciero["verGasto"]; irACapturar: (id: string) => void }) {
  const c = f.contrato;
  const sc = SEMAFOROS_COBRO[f.semaforoCobro];
  const sg = SEMAFOROS[f.semaforoGasto];
  return (
    <tr className="border-b border-slate-100 align-top">
      <td className="px-3 py-2">
        <div className="max-w-[260px] font-medium text-slate-900">{c.nombre}</div>
        <div className="text-xs text-slate-500">
          {empresa} · {c.cliente_nombre || "sin cliente"}
          {!c.tiene_ficha && <span className="ml-1 rounded bg-slate-100 px-1">sin ficha</span>}
        </div>
        <div className="mt-0.5 flex gap-2 text-xs">
          <button type="button" className="text-sky-700 underline" onClick={abrirFicha}>
            Ficha del contrato
          </button>
          <Link className="text-sky-700 underline" to={`/proyectos/${c.id}?tab=avance`}>
            tablero
          </Link>
        </div>
      </td>
      <td className="border-l border-slate-100 px-2 py-2 text-right tabular-nums">
        <CifraOrigen onVer={abrirFicha} titulo="Ver el contrato y sus convenios">
          {f.contratadoOrigen ? dinero(f.contratado) : "—"}
        </CifraOrigen>
        {f.contratadoOrigen && f.contratadoOrigen !== "ficha" && <div className="text-[11px] text-slate-400">del {f.contratadoOrigen === "costeo" ? "costeo" : "catálogo"}</div>}
        {c.convenios.length > 0 && <div className="text-[11px] text-slate-400">{c.convenios.length} convenio(s)</div>}
      </td>
      <td className="px-2 py-2 text-right tabular-nums">
        {pct(f.fisicoPct)}
        <div className="text-[11px] text-slate-400">{f.fisicoOrigen === "catalogo" ? "por catálogo" : f.fisicoOrigen === "tareas" ? "tareas/suministro/PU" : ""}</div>
      </td>
      <td className="px-2 py-2 text-right tabular-nums">{dinero(f.valorAvanzado)}</td>
      <td className="px-2 py-2 text-right tabular-nums">
        <CifraOrigen onVer={abrirFicha} titulo="Ver las facturas y estimaciones ligadas">
          {dinero(f.estimado)}
        </CifraOrigen>
        <div className="text-[11px] text-slate-400">{pct(f.estimadoPct)} del contrato{f.ivaEstimado && f.modo === "con" ? " · IVA estimado" : ""}</div>
        <div className="flex justify-end">
          <Barra valor={f.estimadoPct} otro={f.fisicoPct} alerta={f.semaforoCobro === "atrasado"} />
        </div>
      </td>
      <td className="px-2 py-2 text-right tabular-nums">
        {dinero(f.cobrado)}
        <div className={`text-[11px] ${f.porCobrar > 0 ? "text-amber-700" : "text-slate-400"}`}>por cobrar {dinero(f.porCobrar)}</div>
        {f.retenciones > 0 && <div className="text-[11px] text-slate-400">retenciones {dinero(f.retenciones)}</div>}
      </td>
      <td className={`px-2 py-2 text-right tabular-nums ${f.porEstimar > 0 ? "text-amber-700" : ""}`}>{dinero(f.porEstimar)}</td>
      <td className="px-2 py-2">
        <span className={`whitespace-nowrap rounded px-1.5 py-0.5 text-xs ${sc.clase}`}>{sc.texto}</span>
      </td>
      <td className="border-l border-slate-100 px-2 py-2 text-right tabular-nums">
        <CifraOrigen onVer={() => irACapturar(c.id)} titulo="Ver o capturar el presupuesto por categoría">
          {dinero(f.presupuesto)}
        </CifraOrigen>
      </td>
      <td className="px-2 py-2 text-right tabular-nums">
        <CifraOrigen onVer={() => verGasto(c.id, "real", f.gastado)} titulo="Ver cada OC, OS y semana de mano de obra">
          {dinero(f.gastado)}
        </CifraOrigen>
      </td>
      <td className="px-2 py-2 text-right tabular-nums">
        <CifraOrigen onVer={() => verGasto(c.id, "pagado", f.pagado)}>{dinero(f.pagado)}</CifraOrigen>
        <div className={`text-[11px] ${f.pendientePago > 0 ? "text-amber-700" : "text-slate-400"}`}>
          pendiente <CifraOrigen onVer={() => verGasto(c.id, "pendiente", f.pendientePago)}>{dinero(f.pendientePago)}</CifraOrigen>
        </div>
      </td>
      <td className="px-2 py-2 text-right tabular-nums">
        {pct(f.gastadoPct)}
        <div className="flex justify-end">
          <Barra valor={f.gastadoPct} otro={f.fisicoPct} alerta={f.semaforoGasto === "rebasado" || f.semaforoGasto === "desfase"} />
        </div>
      </td>
      <td className={`px-2 py-2 text-right tabular-nums ${f.utilidadEsperada != null && f.utilidadEsperada < 0 ? "text-red-700" : ""}`}>
        {dinero(f.utilidadEsperada)}
        {f.margenPct != null && <div className="text-[11px] text-slate-400">{pct(f.margenPct)} · al terminar {dinero(f.gastoAlTerminar)}</div>}
      </td>
      <td className="px-2 py-2">
        <span className={`whitespace-nowrap rounded px-1.5 py-0.5 text-xs ${sg.clase}`}>{sg.texto}</span>
      </td>
    </tr>
  );
}

// ---------- Ficha del contrato ----------

export type PestanaFicha = "contrato" | "convenios" | "facturas" | "catalogo" | "presupuesto";

export function FichaContrato({ contrato, puedeCapturar, onCerrar, inicial = "contrato" }: { contrato: ContratoObra; puedeCapturar: boolean; onCerrar: () => void; inicial?: PestanaFicha }) {
  const [pestana, setPestana] = useState<PestanaFicha>(inicial);
  const m = montoContratado(contrato);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-3 sm:p-6" onClick={onCerrar}>
      <div className="w-full max-w-4xl rounded-xl bg-white p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <p className="text-xs text-slate-500">Ficha del contrato</p>
            <h2 className="text-lg font-semibold text-slate-900">{contrato.nombre}</h2>
            <p className="text-xs text-slate-500">
              Contratado {dinero(m.subtotal)} sin IVA · {dinero(m.total)} con IVA
              {contrato.actualizado_por_nombre ? ` · actualizó ${contrato.actualizado_por_nombre}` : ""}
            </p>
          </div>
          <button type="button" className="rounded px-2 py-1 text-slate-500 hover:bg-slate-100" onClick={onCerrar} aria-label="Cerrar">
            ✕
          </button>
        </div>
        <div className="mb-3 flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 text-sm">
          {(
            [
              ["contrato", "Contrato"],
              ["convenios", `Convenios (${contrato.convenios.length})`],
              ["facturas", `Facturas y estimaciones (${contrato.cobro.length})`],
              ["catalogo", `Catálogo y avance (${contrato.catalogo_conceptos})`],
              ["presupuesto", "Presupuesto (Dirección) y reporte"],
            ] as [PestanaFicha, string][]
          ).map(([k, t]) => (
            <button key={k} type="button" onClick={() => setPestana(k)} className={`rounded-md px-3 py-1 ${pestana === k ? "bg-white font-semibold shadow-sm" : "text-slate-600"}`}>
              {t}
            </button>
          ))}
        </div>
        {pestana === "contrato" && <FormaFicha contrato={contrato} puede={puedeCapturar} />}
        {pestana === "convenios" && <Convenios contrato={contrato} puede={puedeCapturar} />}
        {pestana === "facturas" && <Facturas contrato={contrato} puede={puedeCapturar} />}
        {pestana === "catalogo" && <Catalogo contrato={contrato} puede={puedeCapturar} />}
        {pestana === "presupuesto" && <PresupuestoDireccion contrato={contrato} puede={puedeCapturar} />}
      </div>
    </div>
  );
}

function useEmpresasOrganizacion() {
  return useQuery({
    queryKey: ["empresas-organizacion-activas"],
    queryFn: async () => {
      const { data, error } = await supabase.from("empresas").select("id, codigo, nombre").eq("activo", true).order("nombre");
      if (error) throw error;
      return (data ?? []) as { id: string; codigo: string; nombre: string }[];
    },
  });
}

function useRefrescar() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["fisico-financiero"] });
}

function FormaFicha({ contrato, puede }: { contrato: ContratoObra; puede: boolean }) {
  const [f, setF] = useState<FormaContrato>(() => formaDesde(contrato));
  const [aviso, setAviso] = useState<string | null>(null);
  const empresas = useEmpresasOrganizacion();
  const refrescar = useRefrescar();
  const cambiar = (c: Partial<FormaContrato>) => setF((x) => ({ ...x, ...c }));
  const guardar = useMutation({
    mutationFn: async () => {
      const r = revisarContrato(f);
      if ("error" in r) throw new Error(r.error);
      const { error } = await supabase.from("obra_contratos").upsert({ proyecto_id: contrato.id, ...r.ok }, { onConflict: "proyecto_id" });
      if (error) throw error;
    },
    onSuccess: () => {
      setAviso("Guardado.");
      refrescar();
    },
    onError: (e) => setAviso((e as Error).message),
  });
  return (
    <form
      className="grid gap-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        guardar.mutate();
      }}
    >
      <fieldset disabled={!puede} className="contents">
        <label className={`${etiqueta} sm:col-span-2`}>
          Tipo
          <select className={campo} value={f.tipo} onChange={(e) => cambiar({ tipo: e.target.value as FormaContrato["tipo"] })}>
            {TIPOS_CONTRATO.map((t) => (
              <option key={t.clave} value={t.clave}>
                {t.titulo} — {t.detalle}
              </option>
            ))}
          </select>
        </label>
        <label className={etiqueta}>
          Empresa que contrata
          <select className={campo} value={f.empresa_id} onChange={(e) => cambiar({ empresa_id: e.target.value })}>
            {(empresas.data ?? []).map((e) => (
              <option key={e.id} value={e.id}>
                {e.codigo} · {e.nombre}
              </option>
            ))}
          </select>
        </label>
        <label className={etiqueta}>
          Cliente del grupo (si es otra empresa nuestra)
          <select className={campo} value={f.cliente_empresa_id} onChange={(e) => cambiar({ cliente_empresa_id: e.target.value })}>
            <option value="">Cliente externo</option>
            {(empresas.data ?? [])
              .filter((e) => e.id !== f.empresa_id)
              .map((e) => (
                <option key={e.id} value={e.id}>
                  {e.codigo} · {e.nombre}
                </option>
              ))}
          </select>
        </label>
        <label className={etiqueta}>
          Cliente
          <input className={campo} value={f.cliente_nombre} onChange={(e) => cambiar({ cliente_nombre: e.target.value })} placeholder="Volkswagen de México" />
        </label>
        <label className={etiqueta}>
          RFC del cliente (para sugerir sus facturas)
          <input className={campo} value={f.cliente_rfc} onChange={(e) => cambiar({ cliente_rfc: e.target.value.toUpperCase() })} maxLength={13} />
        </label>
        <label className={etiqueta}>
          Folio del contrato / pedido
          <input className={campo} value={f.folio_contrato} onChange={(e) => cambiar({ folio_contrato: e.target.value })} />
        </label>
        <label className={etiqueta}>
          Monto original sin IVA
          <input className={campo} inputMode="decimal" value={f.monto_original} onChange={(e) => cambiar({ monto_original: e.target.value })} placeholder="0.00" />
        </label>
        <label className={etiqueta}>
          Tasa de IVA %
          <input className={campo} inputMode="decimal" value={f.iva_tasa} onChange={(e) => cambiar({ iva_tasa: e.target.value })} />
          <span className="text-[11px] text-slate-400">16 normal, 8 frontera, 0 exento</span>
        </label>
        <label className={etiqueta}>
          Anticipo %
          <input className={campo} inputMode="decimal" value={f.anticipo_pct} onChange={(e) => cambiar({ anticipo_pct: e.target.value })} placeholder="0" />
        </label>
        <label className={etiqueta}>
          Retención % (fondo de garantía)
          <input className={campo} inputMode="decimal" value={f.retencion_pct} onChange={(e) => cambiar({ retencion_pct: e.target.value })} placeholder="0" />
        </label>
        <label className={etiqueta}>
          Inicio
          <input type="date" className={campo} value={f.fecha_inicio} onChange={(e) => cambiar({ fecha_inicio: e.target.value })} />
        </label>
        <label className={etiqueta}>
          Término
          <input type="date" className={campo} value={f.fecha_fin} onChange={(e) => cambiar({ fecha_fin: e.target.value })} />
        </label>
        <label className={`${etiqueta} sm:col-span-2`}>
          Notas
          <textarea className={campo} rows={2} value={f.notas} onChange={(e) => cambiar({ notas: e.target.value })} />
        </label>
      </fieldset>
      <div className="flex items-center gap-3 sm:col-span-2">
        {puede ? (
          <button type="submit" disabled={guardar.isPending} className="rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
            {guardar.isPending ? "Guardando…" : contrato.tiene_ficha ? "Guardar cambios" : "Guardar la ficha"}
          </button>
        ) : (
          <span className="text-xs text-slate-500">Solo consulta: capturan dirección, empresa y el director general.</span>
        )}
        {aviso && <span className="text-sm text-slate-600">{aviso}</span>}
      </div>
    </form>
  );
}

function Convenios({ contrato, puede }: { contrato: ContratoObra; puede: boolean }) {
  const refrescar = useRefrescar();
  const [n, setN] = useState({ fecha: "", folio: "", concepto: "", monto: "", tasa: String(Math.round(contrato.iva_tasa * 10000) / 100) });
  const [error, setError] = useState<string | null>(null);
  const agregar = useMutation({
    mutationFn: async () => {
      const monto = Number(n.monto.replace(/[$,\s]/g, ""));
      const tasa = Number(n.tasa);
      if (!n.concepto.trim()) throw new Error("Escribe el concepto del convenio.");
      if (!Number.isFinite(monto) || monto === 0) throw new Error("Escribe el monto sin IVA (negativo si es una reducción).");
      if (!Number.isFinite(tasa) || tasa < 0 || tasa > 50) throw new Error("La tasa de IVA va de 0 a 50 %.");
      const { error: e } = await supabase.from("obra_convenios").insert({
        proyecto_id: contrato.id,
        fecha: n.fecha || undefined,
        folio: n.folio.trim() || null,
        concepto: n.concepto.trim(),
        monto,
        iva_tasa: tasa / 100,
      });
      if (e) throw e;
    },
    onSuccess: () => {
      setN((x) => ({ ...x, folio: "", concepto: "", monto: "" }));
      setError(null);
      refrescar();
    },
    onError: (e) => setError((e as Error).message),
  });
  const quitar = useMutation({
    mutationFn: async (id: string) => {
      const { error: e } = await supabase.from("obra_convenios").delete().eq("id", id);
      if (e) throw e;
    },
    onSuccess: refrescar,
    onError: (e) => setError((e as Error).message),
  });
  return (
    <div>
      <table className="w-full text-sm">
        <thead className="text-xs text-slate-500">
          <tr className="border-b border-slate-200 text-left">
            <th className="py-1">Fecha</th>
            <th>Folio</th>
            <th>Concepto</th>
            <th className="text-right">Monto sin IVA</th>
            <th className="text-right">IVA</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {contrato.convenios.map((v) => (
            <tr key={v.id} className="border-b border-slate-100">
              <td className="py-1">{v.fecha}</td>
              <td>{v.folio ?? "—"}</td>
              <td>{v.concepto}</td>
              <td className="text-right tabular-nums">{dinero(v.monto)}</td>
              <td className="text-right tabular-nums">{dinero(v.monto * v.iva_tasa)}</td>
              <td className="text-right">
                {puede && (
                  <button type="button" className="text-xs text-red-700 underline" onClick={() => confirm("¿Quitar este convenio?") && quitar.mutate(v.id)}>
                    quitar
                  </button>
                )}
              </td>
            </tr>
          ))}
          {contrato.convenios.length === 0 && (
            <tr>
              <td colSpan={6} className="py-2 text-slate-500">
                Sin convenios ni ampliaciones.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {puede && (
        <form
          className="mt-3 grid gap-2 sm:grid-cols-6"
          onSubmit={(e) => {
            e.preventDefault();
            agregar.mutate();
          }}
        >
          <input type="date" className={campo} value={n.fecha} onChange={(e) => setN({ ...n, fecha: e.target.value })} aria-label="Fecha" />
          <input className={campo} placeholder="Folio" value={n.folio} onChange={(e) => setN({ ...n, folio: e.target.value })} />
          <input className={`${campo} sm:col-span-2`} placeholder="Concepto (ampliación, convenio modificatorio…)" value={n.concepto} onChange={(e) => setN({ ...n, concepto: e.target.value })} />
          <input className={campo} inputMode="decimal" placeholder="Monto sin IVA" value={n.monto} onChange={(e) => setN({ ...n, monto: e.target.value })} />
          <div className="flex gap-2">
            <input className={campo} inputMode="decimal" value={n.tasa} onChange={(e) => setN({ ...n, tasa: e.target.value })} aria-label="Tasa de IVA %" title="Tasa de IVA %" />
            <button type="submit" className="rounded bg-slate-900 px-3 text-sm text-white" disabled={agregar.isPending}>
              Agregar
            </button>
          </div>
        </form>
      )}
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
    </div>
  );
}

interface CandidataFactura {
  id: string;
  folio: string;
  fecha: string;
  rfc: string;
  cliente: string | null;
  subtotal: number | null;
  iva: number | null;
  retenciones: number | null;
  total: number;
  metodo_pago: string | null;
  ligada_a: string | null;
  orden: string;
}

function Facturas({ contrato, puede }: { contrato: ContratoObra; puede: boolean }) {
  const refrescar = useRefrescar();
  const [buscar, setBuscar] = useState("");
  const [tipo, setTipo] = useState<"estimacion" | "anticipo" | "factura">("estimacion");
  const [error, setError] = useState<string | null>(null);
  const candidatas = useQuery({
    queryKey: ["fisico-financiero", "facturas", contrato.id, buscar],
    enabled: puede,
    queryFn: async () => {
      const { data, error: e } = await supabase.rpc("fn_fisico_financiero_facturas", { p_proyecto: contrato.id, p_buscar: buscar || null });
      if (e) throw e;
      return (data ?? []) as CandidataFactura[];
    },
  });
  const ligar = useMutation({
    mutationFn: async (cfdi: string) => {
      const { error: e } = await supabase.from("obra_facturas").insert({ proyecto_id: contrato.id, cfdi_id: cfdi, tipo });
      if (e) throw e;
    },
    onSuccess: () => {
      setError(null);
      refrescar();
    },
    onError: (e) => setError((e as Error).message),
  });
  const quitar = useMutation({
    mutationFn: async (id: string) => {
      const { error: e } = await supabase.from("obra_facturas").delete().eq("id", id);
      if (e) throw e;
    },
    onSuccess: refrescar,
    onError: (e) => setError((e as Error).message),
  });
  const ligadas = new Set(contrato.cobro.map((d) => d.cfdi_id).filter(Boolean));
  return (
    <div>
      <h3 className="mb-1 text-sm font-semibold text-slate-800">Ligadas a esta obra</h3>
      <table className="w-full text-sm">
        <thead className="text-xs text-slate-500">
          <tr className="border-b border-slate-200 text-left">
            <th className="py-1">Tipo</th>
            <th>Folio</th>
            <th>Fecha</th>
            <th className="text-right">Sin IVA</th>
            <th className="text-right">IVA</th>
            <th className="text-right">Retenciones</th>
            <th className="text-right">Total</th>
            <th className="text-right">Cobrado</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {contrato.cobro.map((d) => {
            const i = importesDoc(d, contrato.iva_tasa);
            return (
              <tr key={`${d.origen}-${d.id}`} className="border-b border-slate-100">
                <td className="py-1">{d.tipo}{d.origen === "cxc" ? " (cuentas por cobrar)" : ""}</td>
                <td className="max-w-[140px] truncate" title={d.folio ?? ""}>{d.folio ?? "—"}</td>
                <td>{d.fecha ?? "—"}</td>
                <td className="text-right tabular-nums">{dinero(i.subtotal)}</td>
                <td className="text-right tabular-nums">
                  {dinero(i.iva)}
                  {i.ivaEstimado && <span className="ml-1 text-[11px] text-amber-700" title="Sin desglose del XML: separado con la tasa del contrato">≈</span>}
                </td>
                <td className="text-right tabular-nums">{dinero(i.retenciones)}</td>
                <td className="text-right tabular-nums">{dinero(d.total)}</td>
                <td className="text-right tabular-nums">{dinero(d.cobrado)}</td>
                <td className="text-right">
                  {puede && d.origen === "cfdi" && (
                    <button type="button" className="text-xs text-red-700 underline" onClick={() => quitar.mutate(d.id)}>
                      desligar
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
          {contrato.cobro.length === 0 && (
            <tr>
              <td colSpan={9} className="py-2 text-slate-500">
                Ninguna. Liga aquí abajo las facturas emitidas de esta obra (las estimaciones sin CFDI se capturan en Cuentas por cobrar con la obra).
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {puede && <EstimacionSinCfdi contrato={contrato} />}
      {puede && (
        <div className="mt-4">
          <div className="mb-2 flex flex-wrap items-end gap-2">
            <h3 className="text-sm font-semibold text-slate-800">Facturas emitidas para ligar</h3>
            <input className="rounded border border-slate-300 px-2 py-1 text-sm" placeholder="Buscar folio, RFC, cliente o importe" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
            <select className="rounded border border-slate-300 px-2 py-1 text-sm" value={tipo} onChange={(e) => setTipo(e.target.value as typeof tipo)} aria-label="Ligar como">
              <option value="estimacion">Ligar como estimación</option>
              <option value="anticipo">Ligar como anticipo</option>
              <option value="factura">Ligar como factura</option>
            </select>
          </div>
          <p className="mb-1 text-xs text-slate-500">De la empresa que contrata la obra; primero las del RFC (o nombre) del cliente de la ficha.</p>
          <div className="max-h-72 overflow-y-auto">
            <table className="w-full text-sm">
              <tbody>
                {(candidatas.data ?? []).map((c) => (
                  <tr key={c.id} className={`border-b border-slate-100 ${c.orden === "0" ? "bg-emerald-50/50" : ""}`}>
                    <td className="py-1">{c.fecha}</td>
                    <td className="max-w-[220px] truncate" title={c.cliente ?? ""}>{c.cliente ?? c.rfc}</td>
                    <td className="max-w-[120px] truncate text-xs text-slate-500" title={c.folio}>{c.folio}</td>
                    <td className="text-right tabular-nums">{dinero(c.subtotal ?? c.total)}</td>
                    <td className="text-right tabular-nums">{dinero(Number(c.total))}</td>
                    <td className="text-right">
                      {ligadas.has(c.id) ? (
                        <span className="text-xs text-slate-400">ligada</span>
                      ) : c.ligada_a ? (
                        <span className="text-xs text-slate-400" title={c.ligada_a}>en otra obra</span>
                      ) : (
                        <button type="button" className="text-xs text-sky-700 underline" onClick={() => ligar.mutate(c.id)} disabled={ligar.isPending}>
                          ligar
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {candidatas.isLoading && <p className="text-sm text-slate-500">Buscando…</p>}
          </div>
        </div>
      )}
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
    </div>
  );
}

/** Estimación que todavía no se factura (o se factura fuera del SAT de la
 * empresa): queda en Cuentas por cobrar ligada a la obra. Importe con IVA. */
function EstimacionSinCfdi({ contrato }: { contrato: ContratoObra }) {
  const refrescar = useRefrescar();
  const [abierto, setAbierto] = useState(false);
  const [f, setF] = useState({ folio: "", fecha: "", total: "", retenido: "", concepto: "" });
  const [error, setError] = useState<string | null>(null);
  const guardar = useMutation({
    mutationFn: async () => {
      const total = Number(f.total.replace(/[$,\s]/g, ""));
      const retenido = f.retenido.trim() ? Number(f.retenido.replace(/[$,\s]/g, "")) : 0;
      if (!f.folio.trim()) throw new Error("Escribe el folio o número de la estimación.");
      if (!f.fecha) throw new Error("Elige la fecha de la estimación.");
      if (!Number.isFinite(total) || total <= 0) throw new Error("El importe con IVA debe ser mayor a cero.");
      if (!Number.isFinite(retenido) || retenido < 0 || retenido > total) throw new Error("El retenido va de 0 al importe.");
      const { error: e } = await supabase.from("cxc_documentos").insert({
        empresa_id: contrato.empresa_id,
        proyecto_id: contrato.id,
        obra: contrato.nombre,
        tipo: "estimacion",
        folio: f.folio.trim(),
        fecha: f.fecha,
        total,
        retenido,
        concepto: f.concepto.trim() || null,
        cliente_nombre: contrato.cliente_nombre || "Cliente de la obra",
        cliente_rfc: contrato.cliente_rfc,
        cliente_clave: "",
      });
      if (e) throw e;
    },
    onSuccess: () => {
      setF({ folio: "", fecha: "", total: "", retenido: "", concepto: "" });
      setError(null);
      setAbierto(false);
      refrescar();
    },
    onError: (e) => setError((e as Error).message),
  });
  if (!abierto)
    return (
      <button type="button" className="mt-3 text-sm text-sky-700 underline" onClick={() => setAbierto(true)}>
        + Registrar una estimación sin CFDI
      </button>
    );
  return (
    <form
      className="mt-3 grid gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-6"
      onSubmit={(e) => {
        e.preventDefault();
        guardar.mutate();
      }}
    >
      <p className="text-xs text-slate-500 sm:col-span-6">Queda en Cuentas por cobrar con esta obra. Importe con IVA; el retenido es el fondo de garantía o lo que el cliente retiene.</p>
      <input className={campo} placeholder="Folio" value={f.folio} onChange={(e) => setF({ ...f, folio: e.target.value })} />
      <input type="date" className={campo} value={f.fecha} onChange={(e) => setF({ ...f, fecha: e.target.value })} aria-label="Fecha" />
      <input className={campo} inputMode="decimal" placeholder="Importe con IVA" value={f.total} onChange={(e) => setF({ ...f, total: e.target.value })} />
      <input className={campo} inputMode="decimal" placeholder="Retenido" value={f.retenido} onChange={(e) => setF({ ...f, retenido: e.target.value })} />
      <input className={`${campo} sm:col-span-2`} placeholder="Concepto (estimación 3, periodo…)" value={f.concepto} onChange={(e) => setF({ ...f, concepto: e.target.value })} />
      <div className="flex gap-2 sm:col-span-6">
        <button type="submit" className="rounded bg-slate-900 px-3 py-1.5 text-sm text-white disabled:opacity-50" disabled={guardar.isPending}>
          Guardar estimación
        </button>
        <button type="button" className="rounded border border-slate-300 px-3 py-1.5 text-sm" onClick={() => setAbierto(false)}>
          Cancelar
        </button>
      </div>
      {error && <p className="text-sm text-red-700 sm:col-span-6">{error}</p>}
    </form>
  );
}

interface Concepto {
  id: string;
  orden: number;
  clave: string | null;
  concepto: string;
  unidad: string | null;
  cantidad: number;
  precio_unitario: number;
  cantidad_ejecutada: number;
  avance_por_nombre: string | null;
  avance_en: string | null;
}

function Catalogo({ contrato, puede }: { contrato: ContratoObra; puede: boolean }) {
  const refrescar = useRefrescar();
  const [pegado, setPegado] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [editando, setEditando] = useState<string | null>(null);
  const [forma, setForma] = useState({ clave: "", concepto: "", unidad: "", cantidad: "", precio_unitario: "", cantidad_ejecutada: "" });
  const [excel, setExcel] = useState<{ archivo: string; hoja: string; conceptos: ConceptoCatalogo[] } | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [reemplazar, setReemplazar] = useState(false);
  const conceptos = useQuery({
    queryKey: ["fisico-financiero", "catalogo", contrato.id],
    queryFn: async () => {
      const { data, error: e } = await supabase
        .from("proyecto_presupuesto_cliente")
        .select("id, orden, clave, concepto, unidad, cantidad, precio_unitario, cantidad_ejecutada, avance_por_nombre, avance_en")
        .eq("proyecto_id", contrato.id)
        .order("orden");
      if (e) throw e;
      return (data ?? []).map((c) => ({ ...c, cantidad: Number(c.cantidad) || 0, precio_unitario: Number(c.precio_unitario) || 0, cantidad_ejecutada: Number(c.cantidad_ejecutada) || 0 })) as Concepto[];
    },
  });
  const listo = (msg: string | null) => {
    setError(null);
    setAviso(msg);
    refrescar();
  };
  const fallo = (e: unknown) => {
    setAviso(null);
    setError((e as Error).message);
  };
  const ejecutar = useMutation({
    mutationFn: async ({ id, cantidad }: { id: string; cantidad: number }) => {
      const { error: e } = await supabase.from("proyecto_presupuesto_cliente").update({ cantidad_ejecutada: cantidad }).eq("id", id);
      if (e) throw e;
    },
    onSuccess: () => listo(null),
    onError: fallo,
  });
  const guardar = useMutation({
    mutationFn: async (id: string) => {
      const falta = revisarConcepto(forma);
      if (falta) throw new Error(falta);
      const cambios: Record<string, unknown> = {
        clave: forma.clave.trim() || null,
        concepto: forma.concepto.trim(),
        unidad: forma.unidad.trim() || null,
        cantidad: numeroCelda(forma.cantidad),
        precio_unitario: numeroCelda(forma.precio_unitario),
      };
      const antes = (conceptos.data ?? []).find((c) => c.id === id);
      const ejec = forma.cantidad_ejecutada.trim() === "" ? 0 : numeroCelda(forma.cantidad_ejecutada);
      if (antes && ejec !== antes.cantidad_ejecutada) cambios.cantidad_ejecutada = ejec;
      const { error: e } = await supabase.from("proyecto_presupuesto_cliente").update(cambios).eq("id", id);
      if (e) throw e;
    },
    onSuccess: () => {
      setEditando(null);
      listo("Concepto guardado.");
    },
    onError: fallo,
  });
  const borrar = useMutation({
    mutationFn: async (ids: string[]) => {
      for (let i = 0; i < ids.length; i += 200) {
        const { error: e } = await supabase.from("proyecto_presupuesto_cliente").delete().in("id", ids.slice(i, i + 200));
        if (e) throw e;
      }
      return ids.length;
    },
    onSuccess: (n) => listo(n === 1 ? "Concepto borrado." : `${n} conceptos borrados.`),
    onError: fallo,
  });
  const insertar = async (filas: ConceptoCatalogo[], desdeOrden: number) => {
    for (let i = 0; i < filas.length; i += 500) {
      const { error: e } = await supabase
        .from("proyecto_presupuesto_cliente")
        .insert(filas.slice(i, i + 500).map((p, j) => ({ ...p, orden: desdeOrden + i + j + 1, proyecto_id: contrato.id })));
      if (e) throw e;
    }
  };
  const agregar = useMutation({
    mutationFn: async () => {
      const leidas = leerPresupuestoPegado(pegado).map(({ clave, concepto, unidad, cantidad, precio_unitario }) => ({ clave, concepto, unidad, cantidad, precio_unitario }));
      if (!leidas.length) throw new Error("No encontré renglones. Pega desde Excel: clave, concepto, unidad, cantidad, P.U. (o sin clave).");
      await insertar(leidas, Math.max(0, ...(conceptos.data ?? []).map((c) => c.orden)));
      return leidas.length;
    },
    onSuccess: (n) => {
      setPegado("");
      listo(`${n} conceptos agregados.`);
    },
    onError: fallo,
  });
  const importar = useMutation({
    mutationFn: async () => {
      if (!excel) throw new Error("Elige el Excel.");
      const actuales = conceptos.data ?? [];
      if (reemplazar && actuales.length) {
        const ids = actuales.map((c) => c.id);
        for (let i = 0; i < ids.length; i += 200) {
          const { error: e } = await supabase.from("proyecto_presupuesto_cliente").delete().in("id", ids.slice(i, i + 200));
          if (e) throw e;
        }
      }
      await insertar(excel.conceptos, reemplazar ? 0 : Math.max(0, ...actuales.map((c) => c.orden)));
      return excel.conceptos.length;
    },
    onSuccess: (n) => {
      setExcel(null);
      setReemplazar(false);
      listo(`${n} conceptos importados del Excel.`);
    },
    onError: fallo,
  });
  async function leerExcel(f: File | undefined) {
    setExcel(null);
    setError(null);
    setAviso(null);
    if (!f) return;
    setLeyendo(true);
    try {
      const XLSX = await import("xlsx");
      const libro = XLSX.read(new Uint8Array(await f.arrayBuffer()), { type: "array", cellFormula: false, cellHTML: false, cellText: false, dense: true });
      const hojas = libro.SheetNames.map((nombre) => ({
        nombre,
        filas: XLSX.utils.sheet_to_json<unknown[]>(libro.Sheets[nombre], { header: 1, raw: true, defval: null, blankrows: false }),
      }));
      const r = conceptosDesdeLibro(hojas);
      if (!r) throw new Error("No encontré conceptos en el Excel. Necesita columnas de concepto (o descripción), cantidad y P.U.; clave y unidad son opcionales.");
      setExcel({ archivo: f.name, hoja: r.hoja, conceptos: r.conceptos });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLeyendo(false);
    }
  }
  function editar(c: Concepto) {
    setEditando(c.id);
    setForma({
      clave: c.clave ?? "",
      concepto: c.concepto,
      unidad: c.unidad ?? "",
      cantidad: String(c.cantidad),
      precio_unitario: String(c.precio_unitario),
      cantidad_ejecutada: c.cantidad_ejecutada ? String(c.cantidad_ejecutada) : "",
    });
  }
  const lista = conceptos.data ?? [];
  const importe = lista.reduce((s, c) => s + c.cantidad * c.precio_unitario, 0);
  const ejecutado = lista.reduce((s, c) => s + Math.min(c.cantidad_ejecutada, c.cantidad) * c.precio_unitario, 0);
  const ocupado = guardar.isPending || borrar.isPending || importar.isPending || agregar.isPending;
  const chico = "w-full rounded border border-slate-300 px-1 py-0.5 text-sm";
  return (
    <div>
      <p className="mb-2 text-xs text-slate-500">
        El avance físico de la obra = lo ejecutado de cada concepto × su P.U. entre el importe del catálogo ({dinero(importe)}): {importe > 0 ? pct(Math.round((ejecutado / importe) * 1000) / 10) : "—"}.
        Captura la cantidad ejecutada acumulada de cada concepto.
      </p>
      <div className="max-h-[28rem] overflow-y-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-white text-xs text-slate-500">
            <tr className="border-b border-slate-200 text-left">
              <th className="py-1">Clave</th>
              <th>Concepto</th>
              <th>Unidad</th>
              <th className="text-right">Cantidad</th>
              <th className="text-right">P.U.</th>
              <th className="text-right">Importe</th>
              <th className="text-right">Ejecutado</th>
              <th className="text-right">%</th>
              {puede && <th />}
            </tr>
          </thead>
          <tbody>
            {lista.map((c) =>
              editando === c.id ? (
                <tr key={c.id} className="border-b border-sky-100 bg-sky-50 align-top">
                  <td className="py-1 pr-1"><input className={`${chico} w-20`} value={forma.clave} onChange={(e) => setForma({ ...forma, clave: e.target.value })} /></td>
                  <td className="pr-1"><textarea className={chico} rows={2} value={forma.concepto} onChange={(e) => setForma({ ...forma, concepto: e.target.value })} /></td>
                  <td className="pr-1"><input className={`${chico} w-16`} value={forma.unidad} onChange={(e) => setForma({ ...forma, unidad: e.target.value })} /></td>
                  <td className="pr-1"><input className={`${chico} w-24 text-right`} inputMode="decimal" value={forma.cantidad} onChange={(e) => setForma({ ...forma, cantidad: e.target.value })} /></td>
                  <td className="pr-1"><input className={`${chico} w-24 text-right`} inputMode="decimal" value={forma.precio_unitario} onChange={(e) => setForma({ ...forma, precio_unitario: e.target.value })} /></td>
                  <td className="text-right tabular-nums text-xs">{dinero((numeroCelda(forma.cantidad) ?? 0) * (numeroCelda(forma.precio_unitario) ?? 0))}</td>
                  <td className="pr-1"><input className={`${chico} w-24 text-right`} inputMode="decimal" value={forma.cantidad_ejecutada} onChange={(e) => setForma({ ...forma, cantidad_ejecutada: e.target.value })} /></td>
                  <td />
                  <td className="whitespace-nowrap text-xs">
                    <button type="button" className="rounded bg-slate-900 px-2 py-0.5 text-white disabled:opacity-50" disabled={ocupado} onClick={() => guardar.mutate(c.id)}>Guardar</button>{" "}
                    <button type="button" className="text-slate-600 underline" onClick={() => setEditando(null)}>cancelar</button>
                  </td>
                </tr>
              ) : (
                <tr key={c.id} className="border-b border-slate-100">
                  <td className="py-1 text-xs">{c.clave ?? ""}</td>
                  <td className="max-w-[280px]">{c.concepto}</td>
                  <td className="text-xs">{c.unidad ?? ""}</td>
                  <td className="text-right tabular-nums">{c.cantidad.toLocaleString("es-MX")}</td>
                  <td className="text-right tabular-nums">{dinero(c.precio_unitario)}</td>
                  <td className="text-right tabular-nums">{dinero(c.cantidad * c.precio_unitario)}</td>
                  <td className="text-right">
                    <input
                      key={`${c.id}-${c.cantidad_ejecutada}`}
                      className="w-24 rounded border border-slate-300 px-1 py-0.5 text-right text-sm"
                      inputMode="decimal"
                      defaultValue={c.cantidad_ejecutada || ""}
                      disabled={!puede}
                      title={c.avance_por_nombre ? `Capturó ${c.avance_por_nombre}` : undefined}
                      onBlur={(e) => {
                        const v = Number(e.target.value.replace(/,/g, "") || 0);
                        if (!Number.isFinite(v) || v < 0) return setError("La cantidad ejecutada debe ser un número positivo.");
                        if (v !== c.cantidad_ejecutada) ejecutar.mutate({ id: c.id, cantidad: v });
                      }}
                    />
                  </td>
                  <td className="text-right tabular-nums">{c.cantidad > 0 ? pct(Math.round(Math.min(c.cantidad_ejecutada / c.cantidad, 1) * 1000) / 10) : "—"}</td>
                  {puede && (
                    <td className="whitespace-nowrap pl-2 text-xs">
                      <button type="button" className="text-sky-700 underline" disabled={ocupado} onClick={() => editar(c)}>editar</button>{" "}
                      <button
                        type="button"
                        className="text-red-700 underline"
                        disabled={ocupado}
                        onClick={() =>
                          window.confirm(`¿Borrar "${c.concepto}"${c.cantidad_ejecutada ? ` (ya tiene ${c.cantidad_ejecutada.toLocaleString("es-MX")} ejecutado)` : ""}?`) && borrar.mutate([c.id])
                        }
                      >
                        borrar
                      </button>
                    </td>
                  )}
                </tr>
              ),
            )}
            {!conceptos.isLoading && lista.length === 0 && (
              <tr>
                <td colSpan={9} className="py-2 text-slate-500">
                  Sin catálogo del cliente: el avance físico sale de tareas, suministro y precios unitarios.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {puede && lista.length > 0 && (
        <button
          type="button"
          className="mt-1 text-xs text-red-700 underline"
          disabled={ocupado}
          onClick={() => window.confirm(`¿Borrar los ${lista.length} conceptos del catálogo de esta obra (y lo ejecutado capturado)?`) && borrar.mutate(lista.map((c) => c.id))}
        >
          Borrar todo el catálogo ({lista.length})
        </button>
      )}
      {puede && (
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <div className="rounded border border-slate-200 p-3">
            <p className="text-sm font-medium text-slate-800">Subir el Excel del catálogo</p>
            <p className="text-xs text-slate-500">Toma la hoja con más conceptos; columnas concepto (o descripción), cantidad y P.U., y si las trae, clave, unidad y cantidad ejecutada. Títulos y subtotales se saltan.</p>
            <input type="file" accept=".xlsx,.xlsm,.xls,.csv" className="mt-2 block text-xs" disabled={leyendo || ocupado} onChange={(e) => leerExcel(e.target.files?.[0])} />
            {leyendo && <p className="mt-1 text-xs text-slate-500">Leyendo el Excel…</p>}
            {excel && (
              <div className="mt-2 space-y-1 text-xs">
                <p>
                  <span className="font-medium">{excel.archivo}</span> · hoja "{excel.hoja}": {excel.conceptos.length} conceptos por {dinero(importeCatalogo(excel.conceptos))}
                </p>
                <ul className="max-h-32 overflow-y-auto text-slate-600">
                  {excel.conceptos.slice(0, 8).map((c, i) => (
                    <li key={i}>
                      {c.clave ? `${c.clave} · ` : ""}
                      {c.concepto} · {c.cantidad.toLocaleString("es-MX")} {c.unidad ?? ""} × {dinero(c.precio_unitario)}
                    </li>
                  ))}
                  {excel.conceptos.length > 8 && <li>… y {excel.conceptos.length - 8} más</li>}
                </ul>
                {lista.length > 0 && (
                  <label className="flex items-center gap-1">
                    <input type="checkbox" checked={reemplazar} onChange={(e) => setReemplazar(e.target.checked)} />
                    Reemplazar los {lista.length} conceptos actuales (si no, se agregan al final)
                  </label>
                )}
                <button type="button" className="rounded bg-slate-900 px-3 py-1.5 text-sm text-white disabled:opacity-50" disabled={ocupado} onClick={() => importar.mutate()}>
                  {importar.isPending ? "Importando…" : `Importar ${excel.conceptos.length} conceptos`}
                </button>
              </div>
            )}
          </div>
          <div className="rounded border border-slate-200 p-3">
            <label className={etiqueta}>
              O pega desde Excel (clave · concepto · unidad · cantidad · P.U.)
              <textarea className={campo} rows={3} value={pegado} onChange={(e) => setPegado(e.target.value)} />
            </label>
            <button type="button" className="mt-1 rounded bg-slate-900 px-3 py-1.5 text-sm text-white disabled:opacity-50" disabled={!pegado.trim() || ocupado} onClick={() => agregar.mutate()}>
              Agregar al catálogo
            </button>
          </div>
        </div>
      )}
      {aviso && <p className="mt-2 text-sm text-emerald-700">{aviso}</p>}
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
    </div>
  );
}

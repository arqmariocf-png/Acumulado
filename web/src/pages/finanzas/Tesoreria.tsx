import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabase";
import { moneda } from "../../lib/saldosEmpresas";
import { armarTesoreria, coincideBusquedaPago, semaforoTesoreria, type ColorTesoreria } from "../../lib/tesoreria";
import { useSaldosDia } from "./SaldosEmpresas";
import { DatosBancariosProveedor } from "../../components/DatosBancariosProveedor";
import { desgloseIvaPago } from "../../lib/ivaPago";
import { ImportarBancariosProveedores } from "../../components/ImportarBancariosProveedores";
import { PagosSinComprobante } from "../../components/PagosSinComprobante";
import { BotonVerOc } from "../requisiciones/VerOrdenCompra";
import { ComprobantePago } from "../../components/ComprobantePago";
import { ConfirmarPagos } from "../../components/ConfirmarPagos";
import { RegresarPagoError } from "../../components/RegresarPagoError";
import { visibleEnTesoreria } from "../../lib/regresarPago";
import { CuentasDeCargo } from "../../components/CuentasDeCargo";
import { BarraUnaTransferencia, VariasTransferencias } from "../../components/TransferenciasPago";
import { esTransferible } from "../../lib/transferenciasPago";

interface PagoVista {
  id: string;
  empresa_id: string;
  empresa_nombre: string;
  cuenta_id: string | null;
  orden_compra_id: string | null;
  id_orden: string | null;
  oc_proyecto: string | null;
  beneficiario: string;
  concepto: string | null;
  monto: number;
  fecha_programada: string;
  estatus: "pendiente" | "pagado" | "cancelado";
  pagado_en: string | null;
  referencia: string | null;
  notas: string | null;
  metodo: "transferencia" | "efectivo" | "cheque";
  clave: string | null;
  beneficiario_bancario: string | null;
  banco_proveedor: string | null;
  clabe: string | null;
  cuenta_proveedor: string | null;
  rfc_proveedor: string | null;
  tipo?: string | null;
  correo_proveedor: string | null;
  comprobante_nombre: string | null;
  /** Cómo se paga según la OC del backoffice (Tipo_pago). */
  tipo_pago_backoffice: string | null;
  oc_subtotal: number | null;
  oc_iva: number | null;
  oc_total: number | null;
  /** Regresado a dirección con error (5-nov-2026): no se muestra hasta que lo corrijan. */
  devuelto_en: string | null;
  devuelto_motivo: string | null;
}

/** "Transferencia electrónica de fondos" → etiqueta corta; la tarjeta no
 * necesita CLABE del proveedor. */
function formaDePago(tipo: string | null): { texto: string; tarjeta: boolean } | null {
  if (!tipo) return null;
  const t = tipo.toLowerCase();
  if (t.includes("transferencia")) return { texto: "Transferencia", tarjeta: false };
  if (t.includes("efectivo")) return { texto: "Efectivo", tarjeta: false };
  if (t.includes("tarjeta")) return { texto: tipo, tarjeta: true };
  return { texto: tipo, tarjeta: false };
}

interface Cuenta {
  id: string;
  empresa_id: string;
  banco: string;
  ultimos_4: string;
  alias: string | null;
}

const COLOR: Record<ColorTesoreria, string> = {
  verde: "border-emerald-300 bg-emerald-50",
  ambar: "border-amber-300 bg-amber-50",
  rojo: "border-red-300 bg-red-50",
  gris: "border-slate-200 bg-white",
};
const PUNTO: Record<ColorTesoreria, string> = { verde: "bg-emerald-500", ambar: "bg-amber-500", rojo: "bg-red-500", gris: "bg-slate-300" };

function hoyIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Tesorería (Delia, 29-sep-2026): lo que hay que pagar HOY por empresa
 * contra el saldo del banco, con los datos bancarios del beneficiario a la
 * mano. Dirección programa; tesorería paga y marca. Al cierre, saldo del
 * banco menos lo que falta debe cuadrar con lo que ella sube. */
export function Tesoreria({ compacto = false }: { compacto?: boolean }) {
  const queryClient = useQueryClient();
  const hoy = hoyIso();
  // ?empresa=<id> (20-oct-2026, Mario: "cuando doy click [en una empresa del
  // semáforo] debe llevarme a los pagos por hacer de esa empresa").
  const [params, setParams] = useSearchParams();
  const filtroEmpresa = compacto ? "" : params.get("empresa") ?? "";
  const setFiltroEmpresa = (id: string) => {
    const p = new URLSearchParams(params);
    if (id) p.set("empresa", id);
    else p.delete("empresa");
    setParams(p, { replace: true });
  };
  const irAPagos = (id: string) => {
    setFiltroEmpresa(id);
    requestAnimationFrame(() => document.getElementById("por-pagar")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const [aviso, setAviso] = useState<string | null>(null);
  // Buscador de OC por número y nombre (29-dic-2026, Mario).
  const [busqueda, setBusqueda] = useState("");
  // Pagos marcados para registrarlos como UNA sola transferencia (22-dic-2026).
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const alternarMarcado = (id: string) =>
    setMarcados((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const { data: saldos, refetch: recargarSaldos } = useSaldosDia(hoy);
  // Aquí NO se juzga hasta qué día llega el estado de cuenta (21-nov-2026,
  // Mario: "a Delia le salen pendientes los estados de cuenta cuando no hay
  // movimientos; quita esa observación y que no sea una condicionante de que
  // quede en verde su tablero"). El semáforo solo compara pagos contra saldo.
  const { data: cuentas } = useQuery({
    queryKey: ["cuentas-bancarias-todas"],
    queryFn: async () => {
      const { data, error } = await supabase.from("cuentas_bancarias").select("id, empresa_id, banco, ultimos_4, alias").eq("activo", true).order("banco");
      if (error) throw error;
      return (data ?? []) as Cuenta[];
    },
  });
  const { data: pagos, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ["tesoreria", hoy],
    queryFn: async () => {
      const { data, error: err } = await supabase
        .from("v_pagos_programados")
        .select("*")
        .or(`estatus.eq.pendiente,and(estatus.eq.pagado,pagado_en.eq.${hoy})`)
        // El efectivo no es de tesorería (20-oct-2026, Mario: "a Delia no le
        // tocaría ver y confirmar pagos en efectivo"): lo ve y confirma
        // dirección en Efectivo por confirmar.
        .neq("metodo", "efectivo")
        .order("fecha_programada")
        .order("beneficiario");
      if (err) throw err;
      // Los regresados a dirección con error (5-nov-2026) salen de aquí hasta
      // que dirección los dé por corregidos.
      return ((data ?? []) as PagoVista[]).filter(visibleEnTesoreria);
    },
  });

  const empresas = useMemo(
    () =>
      armarTesoreria(
        (saldos ?? []).map((s) => ({ empresa_id: s.empresa_id, empresa_nombre: s.empresa_nombre, saldo_final: Number(s.saldo_final), salidas: Number(s.salidas) })),
        pagos ?? [],
        hoy,
      ),
    [saldos, pagos, hoy],
  );
  const cuentaTexto = useMemo(() => new Map((cuentas ?? []).map((c) => [c.id, `${c.banco} ${c.ultimos_4}${c.alias ? ` · ${c.alias}` : ""}`])), [cuentas]);
  // Saldo del banco por cuenta (último estado de cuenta) y nombre de cada empresa,
  // para el bloque "de qué cuenta sale cada pago" (9-nov-2026, Mario).
  const saldoPorCuenta = useMemo(() => new Map((saldos ?? []).map((s) => [s.cuenta_id, Number(s.saldo_final)])), [saldos]);
  const nombreEmpresa = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of saldos ?? []) m.set(s.empresa_id, s.empresa_nombre);
    for (const p of pagos ?? []) if (!m.has(p.empresa_id)) m.set(p.empresa_id, p.empresa_nombre);
    return m;
  }, [saldos, pagos]);

  // De qué cuenta sale el pago: la elige tesorería al pagar (7-dic-2026,
  // Laura: "quitar la parte en que Laura selecciona la cuenta bancaria, eso lo
  // hace Delia cuando hace los pagos").
  const elegirCuenta = useMutation({
    mutationFn: async ({ id, cuentaId }: { id: string; cuentaId: string | null }) => {
      const { error: err } = await supabase.from("pagos_programados").update({ cuenta_id: cuentaId }).eq("id", id).eq("estatus", "pendiente");
      if (err) throw err;
    },
    onSuccess: () => {
      for (const k of [["tesoreria"], ["pagos-programados"]]) queryClient.invalidateQueries({ queryKey: k });
    },
    onError: (e: Error) => setAviso(e.message),
  });
  const opcionesCuenta = (empresaId: string) => (cuentas ?? []).filter((c) => c.empresa_id === empresaId).map((c) => ({ id: c.id, texto: cuentaTexto.get(c.id) ?? c.banco }));

  const marcar = useMutation({
    mutationFn: async ({ p, pagado }: { p: PagoVista; pagado: boolean }) => {
      let referencia: string | null = p.referencia;
      if (pagado && p.metodo !== "efectivo" && !p.cuenta_id) {
        throw new Error(`Elige primero de qué cuenta sale el pago a ${p.beneficiario}.`);
      }
      if (pagado) {
        const r = window.prompt(`Marcar como pagado ${moneda(Number(p.monto))} a ${p.beneficiario}.\nReferencia del banco (opcional):`, p.referencia ?? "");
        if (r === null) return false;
        referencia = r.trim() || p.referencia;
      }
      const { error: err } = await supabase.from("pagos_programados").update(pagado ? { estatus: "pagado", pagado_en: hoy, referencia } : { estatus: "pendiente", pagado_en: null }).eq("id", p.id);
      if (err) throw err;
      return true;
    },
    onSuccess: (hecho, v) => {
      if (!hecho) return;
      setAviso(v.pagado ? `Pago a ${v.p.beneficiario} marcado como pagado.` : `Pago a ${v.p.beneficiario} reabierto.`);
      for (const k of [["tesoreria"], ["pagos-programados"], ["oc-pagos"], ["requisiciones"]]) queryClient.invalidateQueries({ queryKey: k });
    },
    onError: (e: Error) => setAviso(e.message),
  });

  const regresar = (mensaje: string) => {
    setAviso(mensaje);
    for (const k of [["tesoreria"], ["pagos-programados"], ["oc-pagos"]]) queryClient.invalidateQueries({ queryKey: k });
  };
  const buscados = (pagos ?? []).filter((p) => coincideBusquedaPago(p, busqueda));
  const pendientes = buscados.filter((p) => p.estatus === "pendiente" && p.fecha_programada <= hoy && (!filtroEmpresa || p.empresa_id === filtroEmpresa));
  // Todo lo que dirección dejó "programado a pago" para después: Delia lo ve
  // venir aunque no sea de hoy (Mario, 29-sep-2026).
  const proximos = buscados.filter((p) => p.estatus === "pendiente" && p.fecha_programada > hoy && (!filtroEmpresa || p.empresa_id === filtroEmpresa));
  const pagadosHoy = buscados.filter((p) => p.estatus === "pagado" && (!filtroEmpresa || p.empresa_id === filtroEmpresa));
  const elegidos = (pagos ?? []).filter((p) => marcados.has(p.id) && esTransferible(p));
  const fila = (p: PagoVista) => (
    <FilaPago
      p={p}
      cuenta={p.cuenta_id ? cuentaTexto.get(p.cuenta_id) ?? null : null}
      cuentas={opcionesCuenta(p.empresa_id)}
      onCuenta={(cuentaId) => elegirCuenta.mutate({ id: p.id, cuentaId })}
      hoy={hoy}
      onMarcar={(pagado) => marcar.mutate({ p, pagado })}
      onRegresado={regresar}
      ocupado={marcar.isPending || elegirCuenta.isPending}
      marcado={marcados.has(p.id)}
      onAlternar={esTransferible(p) && !compacto ? () => alternarMarcado(p.id) : undefined}
    />
  );
  const porEmpresa = (lista: PagoVista[]) => {
    const m = new Map<string, PagoVista[]>();
    for (const p of lista) m.set(p.empresa_nombre, [...(m.get(p.empresa_nombre) ?? []), p]);
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  };

  return (
    <div>
      <div id="sin-comprobante" className="scroll-mt-20">
        <PagosSinComprobante compacto={compacto} empresaId={filtroEmpresa} />
      </div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className={`${compacto ? "text-base" : "text-xl"} font-semibold text-slate-900`}>Tesorería · pagos de hoy</h1>
          <p className="text-sm text-slate-500">
            Lo programado por dirección para hoy (y lo vencido) contra el saldo del banco por empresa.{" "}
            <Link to="/carga" className="underline">
              Subir estado de cuenta
            </Link>
            {" · "}
            <Link to="/finanzas/pagos" className="underline">
              Programación completa
            </Link>
            {" · "}
            <Link to="/finanzas/historial-pagos" className="underline">
              Historial de pagos (días y semanas pasadas)
            </Link>
          </p>
          {!compacto && (
            <div className="mt-1">
              <ImportarBancariosProveedores />
            </div>
          )}
        </div>
        {!compacto && (
          <select value={filtroEmpresa} onChange={(e) => setFiltroEmpresa(e.target.value)} className="rounded border border-slate-300 px-2 py-1.5 text-sm">
            <option value="">Todas las empresas</option>
            {empresas.map((e) => (
              <option key={e.empresa_id} value={e.empresa_id}>
                {e.empresa_nombre}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {empresas.map((e) => {
          const s = semaforoTesoreria(e);
          const elegida = filtroEmpresa === e.empresa_id;
          const clase = `block rounded border p-3 text-left hover:shadow-sm ${COLOR[s.color]} ${elegida ? "ring-2 ring-slate-900" : ""} ${filtroEmpresa && !elegida ? "opacity-60" : ""}`;
          const contenido = (
            <>
              <div className="flex items-center gap-2">
                <span className={`h-2.5 w-2.5 rounded-full ${PUNTO[s.color]}`} />
                <p className="truncate text-sm font-semibold text-slate-900">{e.empresa_nombre}</p>
              </div>
              <p className="mt-1 text-xs text-slate-700">{s.texto}</p>
              <dl className="mt-2 grid grid-cols-2 gap-x-2 gap-y-0.5 text-[11px] text-slate-600">
                <dt>Saldo banco</dt>
                <dd className="text-right tabular-nums">{moneda(e.saldo_final)}</dd>
                <dt>Por pagar hoy</dt>
                <dd className="text-right tabular-nums">{e.pendientes_hoy ? moneda(e.pendientes_hoy) : "—"}</dd>
                <dt>Pagado hoy</dt>
                <dd className="text-right tabular-nums">{e.pagados_hoy ? moneda(e.pagados_hoy) : "—"}</dd>
                {e.efectivo_hoy > 0 && (
                  <>
                    <dt>Efectivo</dt>
                    <dd className="text-right tabular-nums">{moneda(e.efectivo_hoy)}</dd>
                  </>
                )}
                <dt className="font-medium text-slate-800">Saldo al cierre</dt>
                <dd className={`text-right font-medium tabular-nums ${s.disponible < 0 ? "text-red-700" : "text-slate-900"}`}>{moneda(s.disponible)}</dd>
              </dl>
              <p className="mt-1 text-[11px] text-slate-500 underline">{elegida ? "ver todas las empresas" : "ver sus pagos por hacer →"}</p>
            </>
          );
          // Clic = los pagos por hacer de esa empresa (en el inicio lleva a Tesorería ya filtrada).
          return compacto ? (
            <Link key={e.empresa_id} to={`/finanzas/tesoreria?empresa=${e.empresa_id}#por-pagar`} className={clase}>
              {contenido}
            </Link>
          ) : (
            <button key={e.empresa_id} type="button" onClick={() => (elegida ? setFiltroEmpresa("") : irAPagos(e.empresa_id))} className={clase}>
              {contenido}
            </button>
          );
        })}
        {!isLoading && empresas.length === 0 && <p className="text-sm text-slate-400">Sin saldos ni pagos para hoy.</p>}
      </div>

      {error && (
        <p className="mb-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {/failed to fetch|load failed|networkerror/i.test((error as Error).message)
            ? "Se perdió la conexión al cargar los pagos (internet o la computadora en reposo). "
            : `${(error as Error).message} `}
          <button
            type="button"
            disabled={isFetching}
            onClick={() => {
              void refetch();
              void recargarSaldos();
            }}
            className="font-medium underline"
          >
            {isFetching ? "Cargando…" : "Reintentar"}
          </button>
        </p>
      )}
      {aviso && <p className={`mb-3 text-xs ${aviso.startsWith("Pago") ? "text-emerald-800" : "text-red-700"}`}>{aviso}</p>}

      {compacto ? (
        <p className="text-xs text-slate-500">
          {pendientes.length} pago(s) por hacer hoy · {proximos.length} programado(s) para después.{" "}
          <Link to="/finanzas/tesoreria" className="underline">
            Abrir tesorería
          </Link>
        </p>
      ) : (
        <>
          {filtroEmpresa && (
            <p className="mb-2 text-sm text-slate-600">
              Mostrando solo {empresas.find((e) => e.empresa_id === filtroEmpresa)?.empresa_nombre ?? "una empresa"} ·{" "}
              <button type="button" onClick={() => setFiltroEmpresa("")} className="underline">
                ver todas
              </button>
            </p>
          )}
          <CuentasDeCargo
            id="cuentas-cargo"
            titulo="De qué cuenta sale cada pago"
            pagos={(pagos ?? []).filter((p) => p.estatus === "pendiente" && (!filtroEmpresa || p.empresa_id === filtroEmpresa))}
            cuentas={cuentas ?? []}
            nombreEmpresa={nombreEmpresa}
            hoy={hoy}
            saldos={saldoPorCuenta}
            onAsignar={(id, cuentaId) => elegirCuenta.mutate({ id, cuentaId })}
            ocupado={elegirCuenta.isPending}
          />
          {elegidos.length > 0 && (
            <BarraUnaTransferencia
              pagos={elegidos}
              cuentasDe={opcionesCuenta}
              nombreEmpresa={(id) => nombreEmpresa.get(id) ?? ""}
              hoy={hoy}
              onLimpiar={() => setMarcados(new Set())}
              onHecho={regresar}
            />
          )}
          {!compacto && (
            <p className="mb-2 text-xs text-slate-500">
              ¿Una transferencia cubrió varias órdenes? Márcalas con la casilla y regístralas juntas. ¿Una orden salió en varias transferencias? Usa "Varias transferencias" en su renglón.
            </p>
          )}
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar OC por número o nombre (1436, Andamios, obra…)"
              aria-label="Buscar OC por número o nombre"
              className="w-full max-w-md rounded border border-slate-300 px-3 py-1.5 text-sm"
            />
            {busqueda.trim() && (
              <span className="text-xs text-slate-500">
                {pendientes.length + pagadosHoy.length + proximos.length} pago(s) ·{" "}
                <button type="button" onClick={() => setBusqueda("")} className="underline">
                  limpiar
                </button>{" "}
                · ¿una OC ya pagada otro día?{" "}
                <Link to={`/ordenes?tipo=OC&buscar=${encodeURIComponent(busqueda.trim())}&backoffice=1`} className="underline">
                  búscala en Órdenes
                </Link>
              </span>
            )}
          </div>
          <Seccion id="por-pagar" titulo="Por pagar hoy" grupos={porEmpresa(pendientes)} vacio="No hay pagos pendientes para hoy." render={fila} />
          <Seccion titulo="Pagados hoy" grupos={porEmpresa(pagadosHoy)} vacio="Todavía no se marca ningún pago hoy." render={fila} />
          <Seccion titulo="Programados a pago para después" grupos={porEmpresa(proximos)} vacio="Dirección no ha programado pagos para los próximos días." render={fila} />
          <ConfirmarPagos
            metodo="transferencia"
            id="confirmar-transferencias"
            titulo="Confirmar varios pagos con un comprobante"
            ayuda="Cuando una sola transferencia cubre varias órdenes: elígelas, sube el comprobante una vez y quedan pagadas y confirmadas."
            empresaId={filtroEmpresa || null}
          />
        </>
      )}
    </div>
  );
}

function Seccion({ id, titulo, grupos, vacio, render }: { id?: string; titulo: string; grupos: [string, PagoVista[]][]; vacio: string; render: (p: PagoVista) => React.ReactNode }) {
  const total = grupos.reduce((s, [, l]) => s + l.reduce((t, p) => t + Number(p.monto), 0), 0);
  return (
    <div id={id} className="mb-4 scroll-mt-20 rounded border border-slate-200 bg-white">
      <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
        <p className="text-sm font-semibold text-slate-700">{titulo}</p>
        <p className="text-sm tabular-nums text-slate-600">{total ? moneda(total) : ""}</p>
      </div>
      {grupos.length === 0 && <p className="px-3 py-4 text-sm text-slate-400">{vacio}</p>}
      {grupos.map(([empresa, lista]) => (
        <div key={empresa}>
          <p className="bg-slate-50 px-3 py-1 text-xs font-medium uppercase text-slate-500">
            {empresa} · {moneda(lista.reduce((t, p) => t + Number(p.monto), 0))}
          </p>
          <table className="w-full text-sm">
            <tbody>{lista.map(render)}</tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

function FilaPago({ p, cuenta, cuentas, onCuenta, hoy, onMarcar, onRegresado, ocupado, marcado, onAlternar }: { p: PagoVista; cuenta: string | null; cuentas: { id: string; texto: string }[]; onCuenta: (cuentaId: string | null) => void; hoy: string; onMarcar: (pagado: boolean) => void; onRegresado: (mensaje: string) => void; ocupado: boolean; marcado?: boolean; onAlternar?: () => void }) {
  const vencido = p.estatus === "pendiente" && p.fecha_programada < hoy;
  const forma = formaDePago(p.tipo_pago_backoffice);
  const desglose = desgloseIvaPago(Number(p.monto), p.oc_total, p.oc_iva);
  return (
    <tr key={p.id} className={`border-t border-slate-100 ${p.estatus === "pagado" ? "text-slate-500" : ""} ${marcado ? "bg-sky-50" : ""}`}>
      <td className="w-6 py-2 pl-3 align-top">
        {onAlternar && <input type="checkbox" checked={!!marcado} onChange={onAlternar} title="Juntar con otras órdenes en una sola transferencia" aria-label={`Juntar el pago a ${p.beneficiario} en una sola transferencia`} />}
      </td>
      <td className="px-3 py-2 align-top">
        <div className="font-medium text-slate-900">{p.beneficiario}</div>
        {/* RFC del proveedor (20-oct-2026, Mario: "en los pagos muéstrale a Delia el RFC"). */}
        {p.tipo === "proveedor" || p.tipo == null ? (
          <div className="text-xs">
            {p.rfc_proveedor ? (
              <span className="font-mono text-slate-700">RFC {p.rfc_proveedor}</span>
            ) : (
              <span className="text-amber-700">sin RFC (se captura en "editar" de los datos bancarios)</span>
            )}
          </div>
        ) : null}
        <div className="text-xs text-slate-500">
          {p.concepto}
          {p.id_orden && (
            <>
              {" "}
              · OC <span className="font-mono">{p.id_orden}</span>{" "}
              {p.orden_compra_id && <BotonVerOc ocId={p.orden_compra_id} etiqueta="ver" className="text-slate-500 underline" />}
            </>
          )}
        </div>
        {p.notas && <div className="mt-0.5 text-xs text-slate-700">💬 {p.notas}</div>}
        {forma && (
          <div className="mt-0.5 text-xs">
            <span className={`rounded-full px-2 py-0.5 ${forma.tarjeta ? "bg-violet-100 text-violet-800" : "bg-sky-100 text-sky-800"}`} title="Forma de pago que trae la OC del backoffice">
              Pagar por: {forma.texto}
            </span>
            {forma.tarjeta && <span className="ml-1 text-slate-500">no requiere CLABE del proveedor</span>}
          </div>
        )}
        <div className="mt-0.5">
          <DatosBancariosProveedor datos={{ clave: p.clave, nombre: p.beneficiario, beneficiario_bancario: p.beneficiario_bancario, banco_proveedor: p.banco_proveedor, clabe: p.clabe, cuenta_proveedor: p.cuenta_proveedor, rfc_proveedor: p.rfc_proveedor, correo_proveedor: p.correo_proveedor }} compacto />
        </div>
        <div className="mt-0.5">
          <ComprobantePago pagoId={p.id} nombre={p.comprobante_nombre} compacto estatus={p.estatus} />
        </div>
      </td>
      <td className="whitespace-nowrap px-3 py-2 align-top text-xs text-slate-500">
        {p.metodo === "efectivo" ? (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-800">efectivo</span>
        ) : p.estatus === "pendiente" ? (
          <select
            value={p.cuenta_id ?? ""}
            disabled={ocupado}
            onChange={(e) => onCuenta(e.target.value || null)}
            className={`max-w-[11rem] rounded border px-1.5 py-0.5 text-xs ${p.cuenta_id ? "border-slate-300 text-slate-800" : "border-amber-400 bg-amber-50 text-amber-800"}`}
            title="Cuenta bancaria de la que sale este pago (la eliges tú al pagar)"
            aria-label={`Cuenta de la que sale el pago a ${p.beneficiario}`}
          >
            <option value="">¿De qué cuenta sale?</option>
            {cuentas.map((c) => (
              <option key={c.id} value={c.id}>
                {c.texto}
              </option>
            ))}
          </select>
        ) : cuenta ? (
          <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-800" title="Cuenta bancaria de la que salió este pago">
            desde {cuenta}
          </span>
        ) : (
          <span className="text-slate-400">sin cuenta</span>
        )}
        <div className={vencido ? "text-red-700" : ""}>{vencido ? `vencido ${p.fecha_programada}` : p.fecha_programada}</div>
        {p.estatus === "pagado" && p.referencia && <div>ref. {p.referencia}</div>}
      </td>
      <td className="whitespace-nowrap px-3 py-2 text-right align-top tabular-nums">
        <div className="font-medium">{moneda(Number(p.monto))}</div>
        {desglose && (
          <div className="text-[11px] font-normal text-slate-500">
            {desglose.iva > 0 ? (
              <>
                <div>Subtotal {moneda(desglose.subtotal)}</div>
                <div>IVA {moneda(desglose.iva)}</div>
              </>
            ) : (
              <div>sin IVA</div>
            )}
          </div>
        )}
      </td>
      <td className="whitespace-nowrap px-3 py-2 text-right align-top text-xs">
        {p.estatus === "pendiente" ? (
          <>
            <button type="button" onClick={() => onMarcar(true)} disabled={ocupado} className="rounded bg-emerald-700 px-2.5 py-1 font-medium text-white disabled:opacity-50">
              Pagado
            </button>
            {p.metodo !== "efectivo" && (
              <div className="mt-1">
                <VariasTransferencias pago={p} cuentas={cuentas} cuentaActual={p.cuenta_id} hoy={hoy} onHecho={onRegresado} />
              </div>
            )}
            {/* Regresar con error (5-nov-2026, Delia): llega como transferencia y debía ser efectivo, cuenta equivocada, monto… */}
            <div className="mt-1">
              <RegresarPagoError pagoId={p.id} beneficiario={p.beneficiario} monto={moneda(Number(p.monto))} onHecho={onRegresado} />
            </div>
          </>
        ) : (
          <button type="button" onClick={() => onMarcar(false)} disabled={ocupado} className="text-slate-500 underline disabled:opacity-50">
            Reabrir
          </button>
        )}
      </td>
    </tr>
  );
}

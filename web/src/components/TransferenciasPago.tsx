import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase, urlFuncion } from "../lib/supabase";
import { errorDeFuncion } from "../lib/funciones";
import { prepararArchivo } from "../lib/comprimirArchivo";
import {
  numero,
  parteVacia,
  partesParaGuardar,
  restaPartes,
  resumenSeleccion,
  revisarUnaTransferencia,
  revisarVariasTransferencias,
  sumaPartes,
  type PagoTransferible,
  type ParteTransferencia,
} from "../lib/transferenciasPago";

// Tesorería (22-dic-2026, Mario: "permite que se registre con una sola
// transferencia varias órdenes de pago… o una orden de pago con varias
// transferencias; ambas opciones").

const pesos = (n: number) => n.toLocaleString("es-MX", { style: "currency", currency: "MXN" });

export interface CuentaOpcion {
  id: string;
  texto: string;
}

function refrescar(qc: ReturnType<typeof useQueryClient>) {
  for (const k of [["tesoreria"], ["pagos-programados"], ["oc-pagos"], ["requisiciones"], ["indicador"]]) qc.invalidateQueries({ queryKey: k });
}

/** Sube UN comprobante y lo liga a todos los pagos (edge pagos-comprobante). */
async function subirComprobante(ids: string[], archivo: File) {
  const form = new FormData();
  form.set("pagoIds", ids.join(","));
  form.set("file", await prepararArchivo(archivo));
  const { data: sesion } = await supabase.auth.getSession();
  const respuesta = await fetch(urlFuncion("pagos-comprobante"), {
    method: "POST",
    headers: { Authorization: `Bearer ${sesion.session?.access_token ?? ""}` },
    body: form,
  });
  const json = await respuesta.json().catch(() => null);
  if (!respuesta.ok) throw await errorDeFuncion(respuesta, json);
}

/** Barra que aparece al marcar varios pagos: se registran como UNA sola
 * transferencia (misma cuenta, referencia, fecha y comprobante). */
export function BarraUnaTransferencia({
  pagos,
  cuentasDe,
  nombreEmpresa,
  hoy,
  onLimpiar,
  onHecho,
}: {
  pagos: PagoTransferible[];
  cuentasDe: (empresaId: string) => CuentaOpcion[];
  nombreEmpresa: (empresaId: string) => string;
  hoy: string;
  onLimpiar: () => void;
  onHecho: (mensaje: string) => void;
}) {
  const qc = useQueryClient();
  const r = resumenSeleccion(pagos);
  const cuentas = r.empresa ? cuentasDe(r.empresa) : [];
  const cuentaComun = (() => {
    const ids = new Set(pagos.map((p) => p.cuenta_id ?? ""));
    const [unica] = [...ids];
    return ids.size === 1 && unica ? unica : cuentas.length === 1 ? cuentas[0].id : "";
  })();
  const [cuenta, setCuenta] = useState("");
  const [referencia, setReferencia] = useState("");
  const [fecha, setFecha] = useState(hoy);
  const [error, setError] = useState<string | null>(null);
  const archivoRef = useRef<HTMLInputElement>(null);
  const cuentaElegida = cuenta || cuentaComun;
  const problema = revisarUnaTransferencia(pagos, cuentaElegida, fecha, hoy);

  const registrar = useMutation({
    mutationFn: async () => {
      if (problema) throw new Error(problema);
      if (r.beneficiarios > 1 && !window.confirm(`Los ${r.n} pagos son de ${r.beneficiarios} beneficiarios distintos. ¿De verdad salieron en UNA sola transferencia?`)) return null;
      const { data, error: err } = await supabase.rpc("fn_pagos_una_transferencia", {
        p_pagos: pagos.map((p) => p.id),
        p_cuenta: cuentaElegida,
        p_referencia: referencia.trim() || null,
        p_fecha: fecha || null,
      });
      if (err) throw err;
      const archivo = archivoRef.current?.files?.[0];
      let sinComprobante = false;
      if (archivo) {
        try {
          await subirComprobante(pagos.map((p) => p.id), archivo);
        } catch {
          sinComprobante = true;
        }
      }
      return { res: data as { pagos: number; total: number; cuenta: string }, conArchivo: !!archivo, sinComprobante };
    },
    onSuccess: (v) => {
      if (!v) return;
      refrescar(qc);
      onLimpiar();
      onHecho(
        `${v.res.pagos} órdenes pagadas con una sola transferencia de ${pesos(Number(v.res.total))} desde ${v.res.cuenta}` +
          (v.sinComprobante ? ". Ojo: el comprobante no se pudo subir; súbelo en cada pago." : v.conArchivo ? ", con el mismo comprobante." : "."),
      );
    },
    onError: (e: Error) => setError(e.message),
  });

  return (
    <div className="sticky top-11 z-20 mb-4 rounded border border-sky-300 bg-sky-50 p-3 text-sm shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-sky-900">
          Una sola transferencia · {r.n} orden(es) · {pesos(r.total)}
        </span>
        {r.empresa && <span className="text-xs text-sky-800">{nombreEmpresa(r.empresa)}</span>}
        {r.beneficiarios > 1 && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">{r.beneficiarios} beneficiarios distintos</span>}
        <span className="flex-1" />
        <button type="button" onClick={onLimpiar} className="text-xs text-slate-600 underline">
          quitar selección
        </button>
      </div>
      {r.variasEmpresas ? (
        <p className="mt-2 text-xs text-red-700">Una transferencia sale de una sola cuenta: elige pagos de la misma empresa.</p>
      ) : r.n < 2 ? (
        <p className="mt-2 text-xs text-slate-600">Marca otra orden para registrarlas juntas. Para pagar UNA orden con varias transferencias usa "Varias transferencias" en su renglón.</p>
      ) : (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="text-xs text-slate-700">
            Salió de la cuenta
            <select value={cuentaElegida} onChange={(e) => setCuenta(e.target.value)} className={`mt-0.5 block rounded border px-2 py-1 text-xs ${cuentaElegida ? "border-slate-300" : "border-amber-400 bg-amber-50"}`}>
              <option value="">¿De qué cuenta?</option>
              {cuentas.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.texto}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-slate-700">
            Referencia del banco
            <input value={referencia} onChange={(e) => setReferencia(e.target.value)} placeholder="opcional" className="mt-0.5 block w-36 rounded border border-slate-300 px-2 py-1 text-xs" />
          </label>
          <label className="text-xs text-slate-700">
            Fecha
            <input type="date" value={fecha} max={hoy} onChange={(e) => setFecha(e.target.value || hoy)} className="mt-0.5 block rounded border border-slate-300 px-2 py-1 text-xs" />
          </label>
          <label className="text-xs text-slate-700">
            Comprobante (uno para todas, opcional)
            <input ref={archivoRef} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="mt-0.5 block text-xs" />
          </label>
          <button
            type="button"
            disabled={registrar.isPending || !!problema}
            title={problema ?? undefined}
            onClick={() => {
              setError(null);
              registrar.mutate();
            }}
            className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
          >
            {registrar.isPending ? "Registrando…" : `Pagadas con una transferencia de ${pesos(r.total)}`}
          </button>
        </div>
      )}
      {error && (
        <p className="mt-2 rounded bg-red-50 px-2 py-1 text-xs text-red-700" onClick={() => setError(null)}>
          {error}
        </p>
      )}
    </div>
  );
}

/** Botón por renglón: un pago pagado con varias transferencias (cada una con
 * su monto, cuenta, referencia y fecha). Lo que no se cubra queda pendiente. */
export function VariasTransferencias({
  pago,
  cuentas,
  cuentaActual,
  hoy,
  onHecho,
}: {
  pago: PagoTransferible;
  cuentas: CuentaOpcion[];
  cuentaActual: string | null;
  hoy: string;
  onHecho: (mensaje: string) => void;
}) {
  const qc = useQueryClient();
  const [abierto, setAbierto] = useState(false);
  const inicial = cuentaActual ?? (cuentas.length === 1 ? cuentas[0].id : "");
  const [partes, setPartes] = useState<ParteTransferencia[]>(() => [parteVacia(inicial, hoy), parteVacia(inicial, hoy)]);
  const [error, setError] = useState<string | null>(null);
  const monto = Number(pago.monto);
  const suma = sumaPartes(partes);
  const resta = restaPartes(monto, partes);
  const problema = revisarVariasTransferencias(monto, partes, hoy);

  const cambiar = (i: number, campo: keyof ParteTransferencia, valor: string) => setPartes((ps) => ps.map((p, j) => (j === i ? { ...p, [campo]: valor } : p)));

  const guardar = useMutation({
    mutationFn: async () => {
      if (problema) throw new Error(problema);
      const { data, error: err } = await supabase.rpc("fn_pago_varias_transferencias", { p_pago: pago.id, p_partes: partesParaGuardar(partes) });
      if (err) throw err;
      return data as { transferencias: number; pagado: number; pendiente: number };
    },
    onSuccess: (r) => {
      refrescar(qc);
      setAbierto(false);
      onHecho(
        `Pago a ${pago.beneficiario} registrado en ${r.transferencias} transferencia(s) por ${pesos(Number(r.pagado))}` +
          (Number(r.pendiente) > 0 ? `; quedan ${pesos(Number(r.pendiente))} pendientes.` : ". Sube el comprobante de cada una en Pagados hoy."),
      );
    },
    onError: (e: Error) => setError(e.message),
  });

  if (!abierto) {
    return (
      <button type="button" onClick={() => setAbierto(true)} className="text-slate-600 underline" title="Este pago salió en varias transferencias (de una o varias cuentas)">
        Varias transferencias
      </button>
    );
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={() => setAbierto(false)}>
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded bg-white p-4 text-left text-sm shadow-lg" onClick={(e) => e.stopPropagation()}>
        <h3 className="font-semibold text-slate-900">Pago en varias transferencias</h3>
        <p className="mt-0.5 text-xs text-slate-600">
          {pago.beneficiario} · {pesos(monto)}. Captura cada transferencia; si no completan el monto, lo que falte se queda pendiente.
        </p>
        <table className="mt-3 w-full text-xs">
          <thead className="text-left text-slate-500">
            <tr>
              <th className="pb-1 pr-2">#</th>
              <th className="pb-1 pr-2">Monto</th>
              <th className="pb-1 pr-2">Cuenta</th>
              <th className="pb-1 pr-2">Referencia</th>
              <th className="pb-1 pr-2">Fecha</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {partes.map((p, i) => (
              <tr key={i} className="border-t border-slate-100">
                <td className="py-1 pr-2 text-slate-500">{i + 1}</td>
                <td className="py-1 pr-2">
                  <input value={p.monto} onChange={(e) => cambiar(i, "monto", e.target.value)} inputMode="decimal" placeholder="0.00" className="w-28 rounded border border-slate-300 px-1.5 py-1 text-right" aria-label={`Monto de la transferencia ${i + 1}`} />
                </td>
                <td className="py-1 pr-2">
                  <select value={p.cuenta_id} onChange={(e) => cambiar(i, "cuenta_id", e.target.value)} className={`max-w-[11rem] rounded border px-1.5 py-1 ${p.cuenta_id ? "border-slate-300" : "border-amber-400 bg-amber-50"}`} aria-label={`Cuenta de la transferencia ${i + 1}`}>
                    <option value="">¿De qué cuenta?</option>
                    {cuentas.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.texto}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="py-1 pr-2">
                  <input value={p.referencia} onChange={(e) => cambiar(i, "referencia", e.target.value)} placeholder="opcional" className="w-28 rounded border border-slate-300 px-1.5 py-1" />
                </td>
                <td className="py-1 pr-2">
                  <input type="date" value={p.fecha} max={hoy} onChange={(e) => cambiar(i, "fecha", e.target.value)} className="rounded border border-slate-300 px-1.5 py-1" />
                </td>
                <td className="py-1">
                  {partes.length > 1 && (
                    <button type="button" onClick={() => setPartes((ps) => ps.filter((_, j) => j !== i))} className="text-slate-500 underline">
                      quitar
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
          <button type="button" onClick={() => setPartes((ps) => [...ps, parteVacia(ps[ps.length - 1]?.cuenta_id ?? inicial, hoy)])} disabled={partes.length >= 20} className="rounded border border-slate-300 px-2 py-1 text-slate-700 disabled:opacity-50">
            + Otra transferencia
          </button>
          {resta > 0.005 && (
            <button type="button" onClick={() => setPartes((ps) => ps.map((p, j) => (j === ps.length - 1 ? { ...p, monto: (numero(p.monto) + resta).toFixed(2) } : p)))} className="text-slate-600 underline">
              completar el monto en la última
            </button>
          )}
          <span className="flex-1" />
          <span className="tabular-nums text-slate-700">
            Suman {pesos(suma)} de {pesos(monto)}
            {resta > 0.005 && <span className="ml-1 text-amber-700">· quedan {pesos(resta)} pendientes</span>}
            {resta < -0.005 && <span className="ml-1 text-red-700">· sobran {pesos(-resta)}</span>}
          </span>
        </div>
        {(error || problema) && <p className={`mt-2 rounded px-2 py-1 text-xs ${error ? "bg-red-50 text-red-700" : "bg-slate-50 text-slate-600"}`}>{error ?? problema}</p>}
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" onClick={() => setAbierto(false)} className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-700">
            Cancelar
          </button>
          <button
            type="button"
            disabled={guardar.isPending || !!problema}
            onClick={() => {
              setError(null);
              guardar.mutate();
            }}
            className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
          >
            {guardar.isPending ? "Registrando…" : `Registrar ${partes.length} transferencia(s)`}
          </button>
        </div>
      </div>
    </div>
  );
}

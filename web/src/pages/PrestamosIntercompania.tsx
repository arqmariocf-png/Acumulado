import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";

interface FilaPrestamo {
  id: string;
  empresa_id: string;
  empresa_nombre: string;
  empresa_contraparte_id: string | null;
  empresa_contraparte_nombre: string | null;
  fecha_pago: string;
  cargo_total: number | null;
  abono_total: number | null;
  monto: number;
  acreedor_id: string | null;
  deudor_id: string | null;
  concepto: string | null;
}

interface SaldoPar {
  aId: string;
  aNombre: string;
  bId: string;
  bNombre: string;
  /** Positivo: b le debe a a. Negativo: a le debe a b. */
  neto: number;
}

function formatoMoneda(v: number): string {
  return Math.abs(v).toLocaleString("es-MX", { style: "currency", currency: "MXN" });
}

/** Agrupa el detalle por PAR de empresas (sin importar el orden) y suma con
 * signo -- positivo si la primera empresa del par es la acreedora neta,
 * negativo si es al revés. Así un préstamo de A a B y otro de B a A se
 * netean en vez de mostrarse como dos saldos separados. */
function calcularSaldosPorPar(filas: FilaPrestamo[]): SaldoPar[] {
  const nombresPorId = new Map<string, string>();
  for (const f of filas) {
    nombresPorId.set(f.empresa_id, f.empresa_nombre);
    if (f.empresa_contraparte_id) nombresPorId.set(f.empresa_contraparte_id, f.empresa_contraparte_nombre ?? f.empresa_contraparte_id);
  }

  const saldos = new Map<string, SaldoPar>();
  for (const f of filas) {
    if (!f.acreedor_id || !f.deudor_id) continue;
    const [aId, bId] = [f.acreedor_id, f.deudor_id].sort();
    const key = `${aId}|${bId}`;
    const signo = f.acreedor_id === aId ? 1 : -1;
    const existente = saldos.get(key) ?? { aId, aNombre: nombresPorId.get(aId) ?? aId, bId, bNombre: nombresPorId.get(bId) ?? bId, neto: 0 };
    existente.neto += signo * f.monto;
    saldos.set(key, existente);
  }
  return [...saldos.values()].filter((s) => Math.abs(s.neto) > 0.01);
}

export function PrestamosIntercompania() {
  const { veTodasLasEmpresas, perfil } = useAuth();
  const qc = useQueryClient();
  // Clasificar (22-dic-2026, Mario: "permite a Laura ver los préstamos entre
  // empresas"): dirección, tesorería y admin ponen la contraparte aquí mismo.
  const puedeClasificar = ["admin", "direccion", "corporativo"].includes(perfil?.rol ?? "");
  const [soloSin, setSoloSin] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);

  const { data: empresas } = useQuery({
    queryKey: ["empresas-prestamos"],
    queryFn: async () => {
      const { data, error } = await supabase.from("empresas").select("id, nombre").eq("activo", true).order("nombre");
      if (error) throw error;
      return data as { id: string; nombre: string }[];
    },
  });
  const refrescar = () => qc.invalidateQueries({ queryKey: ["prestamos-intercompania"] });
  const detectar = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc("fn_prestamos_aplicar_sugeridas");
      if (error) throw error;
      return Number(data ?? 0);
    },
    onSuccess: (n) => {
      refrescar();
      setAviso(n > 0 ? `Se clasificaron ${n} movimiento(s) con su empresa contraparte.` : "No se encontró nada nuevo que clasificar solo; los que faltan se eligen a mano.");
    },
    onError: (e: Error) => setAviso(e.message),
  });
  const contraparte = useMutation({
    mutationFn: async ({ id, empresa }: { id: string; empresa: string }) => {
      const { error } = await supabase.rpc("fn_movimiento_contraparte", { p_movimiento: id, p_empresa: empresa || null });
      if (error) throw error;
    },
    onSuccess: refrescar,
    onError: (e: Error) => setAviso(e.message),
  });

  const { data: prestamos, isLoading } = useQuery({
    queryKey: ["prestamos-intercompania"],
    queryFn: async () => {
      const { data, error } = await supabase.from("v_prestamos_intercompania").select("*").order("fecha_pago", { ascending: false });
      if (error) throw error;
      return data as FilaPrestamo[];
    },
  });

  const saldos = prestamos ? calcularSaldosPorPar(prestamos) : [];
  const sinClasificar = prestamos?.filter((p) => !p.empresa_contraparte_id).length ?? 0;

  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold text-slate-900">Préstamos entre empresas</h1>
      <p className="mb-6 text-sm text-slate-500">
        Saldos entre las empresas del grupo por transferencias clasificadas como préstamo intercompañía.
      </p>

      {isLoading && <p className="text-sm text-slate-500">Cargando…</p>}

      {sinClasificar > 0 && (
        <div className="mb-4 flex max-w-3xl flex-wrap items-center gap-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          <span className="flex-1">
            {sinClasificar} movimiento(s) todavía sin empresa contraparte: no entran en el saldo hasta que se elija a qué empresa del grupo
            fue o de cuál vino.{puedeClasificar ? " Elígela en la columna Contraparte del detalle." : ""}
          </span>
          {puedeClasificar && (
            <button type="button" disabled={detectar.isPending} onClick={() => detectar.mutate()} className="rounded bg-amber-700 px-3 py-1 text-xs font-medium text-white disabled:opacity-50">
              {detectar.isPending ? "Buscando…" : "Detectar contrapartes con el banco"}
            </button>
          )}
        </div>
      )}
      <p className="mb-4 max-w-3xl text-xs text-slate-500">
        Lo que se programa como préstamo entre empresas en Programación de pagos se clasifica solo al subir el estado de cuenta; cada hora se
        revisa también el RFC o nombre de la otra empresa en el concepto del banco y el movimiento espejo en su cuenta.
      </p>
      {aviso && (
        <p className="mb-4 max-w-3xl rounded bg-slate-100 px-3 py-2 text-sm text-slate-700" onClick={() => setAviso(null)}>
          {aviso}
        </p>
      )}

      {veTodasLasEmpresas && (
        <div className="mb-6 overflow-x-auto rounded border border-slate-200 bg-white">
          <p className="border-b border-slate-100 px-3 py-2 text-sm font-semibold text-slate-700">Saldo neto entre empresas</p>
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2">Empresa acreedora (le deben)</th>
                <th className="px-3 py-2">Empresa deudora (debe)</th>
                <th className="px-3 py-2 text-right">Saldo</th>
              </tr>
            </thead>
            <tbody>
              {saldos.map((s) => {
                const acreedor = s.neto > 0 ? s.aNombre : s.bNombre;
                const deudor = s.neto > 0 ? s.bNombre : s.aNombre;
                return (
                  <tr key={`${s.aId}-${s.bId}`} className="border-t border-slate-100">
                    <td className="px-3 py-2 font-medium text-slate-800">{acreedor}</td>
                    <td className="px-3 py-2">{deudor}</td>
                    <td className="px-3 py-2 text-right font-medium">{formatoMoneda(s.neto)}</td>
                  </tr>
                );
              })}
              {saldos.length === 0 && (
                <tr>
                  <td colSpan={3} className="px-3 py-8 text-center text-slate-400">
                    Sin saldos todavía: elige la empresa contraparte de al menos un préstamo en el detalle.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <div className="overflow-x-auto rounded border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-3 py-2">
          <p className="text-sm font-semibold text-slate-700">Detalle de movimientos</p>
          <label className="flex items-center gap-1 text-xs text-slate-600">
            <input type="checkbox" checked={soloSin} onChange={(e) => setSoloSin(e.target.checked)} /> solo sin contraparte ({sinClasificar})
          </label>
        </div>
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
            <tr>
              <th className="px-3 py-2">Fecha</th>
              <th className="px-3 py-2">Empresa</th>
              <th className="px-3 py-2">Concepto del banco</th>
              <th className="px-3 py-2">Contraparte</th>
              <th className="px-3 py-2 text-right">Cargo</th>
              <th className="px-3 py-2 text-right">Abono</th>
            </tr>
          </thead>
          <tbody>
            {prestamos?.filter((p) => !soloSin || !p.empresa_contraparte_id).map((p) => (
              <tr key={p.id} className="border-t border-slate-100">
                <td className="px-3 py-2">{p.fecha_pago}</td>
                <td className="px-3 py-2">{p.empresa_nombre}</td>
                <td className="max-w-xs truncate px-3 py-2 text-xs text-slate-500" title={p.concepto ?? ""}>
                  {p.concepto}
                </td>
                <td className="px-3 py-2">
                  {puedeClasificar ? (
                    <select
                      value={p.empresa_contraparte_id ?? ""}
                      disabled={contraparte.isPending}
                      onChange={(e) => contraparte.mutate({ id: p.id, empresa: e.target.value })}
                      className={`rounded border px-2 py-1 text-xs ${p.empresa_contraparte_id ? "border-slate-300" : "border-amber-400 bg-amber-50"}`}
                    >
                      <option value="">— Sin clasificar —</option>
                      {(empresas ?? [])
                        .filter((e) => e.id !== p.empresa_id)
                        .map((e) => (
                          <option key={e.id} value={e.id}>
                            {e.nombre}
                          </option>
                        ))}
                    </select>
                  ) : (
                    p.empresa_contraparte_nombre ?? <span className="text-amber-600">Sin clasificar</span>
                  )}
                </td>
                <td className="px-3 py-2 text-right">{p.cargo_total != null ? formatoMoneda(p.cargo_total) : "—"}</td>
                <td className="px-3 py-2 text-right">{p.abono_total != null ? formatoMoneda(p.abono_total) : "—"}</td>
              </tr>
            ))}
            {prestamos && prestamos.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-slate-400">
                  Sin préstamos entre empresas todavía.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

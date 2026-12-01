import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabase";
import { agruparEquipos, candidatosJefe, filtrarPersonas, revisarMovimiento, type Equipo, type PersonaEquipo } from "../../lib/equiposSupervisor";

// Equipos por supervisor (1-dic-2026, Mario: "deja que Fernando de recursos
// humanos pueda reasignar supervisores y a su vez gente de los supervisores").
// RH directivo mueve gente de un equipo a otro en bloque y cambia a quién
// reporta cada supervisor. Es personal.supervisor_profile_id: quien queda de
// jefe ve el checador de su gente.

interface Fila extends PersonaEquipo {
  supervisor_nombre: string | null;
}

const campo = "rounded border border-slate-300 px-2 py-1 text-sm";
const boton = "rounded bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50";

export function EquiposSupervisor({ directivo }: { directivo: boolean }) {
  const qc = useQueryClient();
  const { data: personas = [], isLoading } = useQuery({
    queryKey: ["rh-personal-accesos"],
    queryFn: async () => {
      const { data, error } = await supabase.from("v_personal_accesos").select("*").eq("activo", true).order("nombre");
      if (error) throw error;
      return (data ?? []) as Fila[];
    },
  });
  const [abierto, setAbierto] = useState<string | null>(null);
  const [marcados, setMarcados] = useState<string[]>([]);
  const [destino, setDestino] = useState("");
  const [busca, setBusca] = useState("");
  const [aviso, setAviso] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const nombreJefe = (id: string) => personas.find((p) => p.supervisor_profile_id === id)?.supervisor_nombre ?? null;
  const equipos = agruparEquipos(personas, nombreJefe);
  const candidatos = candidatosJefe(personas);
  const clave = (e: Equipo) => e.jefe_profile_id ?? "sin";

  const mover = useMutation({
    mutationFn: async ({ ids, jefe }: { ids: string[]; jefe: string | null }) => {
      const quienes = personas.filter((p) => ids.includes(p.personal_id));
      for (const q of quienes) {
        const problema = revisarMovimiento(q, jefe, personas);
        if (problema) throw new Error(problema);
      }
      const { data, error: err } = await supabase.from("personal").update({ supervisor_profile_id: jefe }).in("id", ids).select("id");
      if (err) throw err;
      if ((data ?? []).length !== ids.length) throw new Error("No se pudo cambiar a todos (sin permiso).");
      const nombre = jefe ? candidatos.find((c) => c.profile_id === jefe)?.nombre ?? "el nuevo jefe" : "sin jefe directo";
      return `${ids.length} ${ids.length === 1 ? "persona pasó" : "personas pasaron"} con ${nombre}.`;
    },
    onSuccess: (m) => {
      setAviso(m);
      setError(null);
      setMarcados([]);
      setDestino("");
      qc.invalidateQueries({ queryKey: ["rh-personal-accesos"] });
    },
    onError: (e) => setError((e as Error).message),
  });

  const alternar = (id: string) => setMarcados((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]));
  const resultadoBusqueda = busca.trim() ? filtrarPersonas(personas, busca) : [];

  if (isLoading) return <p className="text-sm text-slate-400">Cargando…</p>;

  return (
    <div className="space-y-3">
      <p className="max-w-3xl text-sm text-slate-500">
        Cada supervisor con su gente. Abre un equipo, marca a las personas y elige a qué supervisor pasan. También puedes cambiar a quién
        reporta cada supervisor. Quien queda de jefe ve el checador de su gente.
        {!directivo && " Solo RH directivo hace cambios; aquí solo consultas."}
      </p>
      {aviso && (
        <div className="flex justify-between gap-2 rounded border border-emerald-200 bg-emerald-50 p-2 text-sm text-emerald-800">
          <span>{aviso}</span>
          <button className="text-xs underline" onClick={() => setAviso(null)}>cerrar</button>
        </div>
      )}
      {error && (
        <div className="flex justify-between gap-2 rounded border border-red-200 bg-red-50 p-2 text-sm text-red-700">
          <span>{error}</span>
          <button className="text-xs underline" onClick={() => setError(null)}>cerrar</button>
        </div>
      )}

      <div className="max-w-md">
        <input className={`${campo} w-full`} placeholder="Buscar a una persona para ver con quién está…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        {resultadoBusqueda.length > 0 && (
          <ul className="mt-1 rounded border border-slate-200 bg-white text-sm">
            {resultadoBusqueda.slice(0, 12).map((p) => {
              const eq = equipos.find((e) => e.miembros.some((m) => m.personal_id === p.personal_id));
              return (
                <li key={p.personal_id} className="flex items-center justify-between gap-2 border-t border-slate-100 px-2 py-1 first:border-t-0">
                  <span>
                    {p.nombre}
                    <span className="text-xs text-slate-500">{p.puesto ? ` · ${p.puesto}` : ""} · con {eq?.jefe_nombre ?? "—"}</span>
                  </span>
                  {eq && (
                    <button
                      className="text-xs underline"
                      onClick={() => {
                        setAbierto(clave(eq));
                        setMarcados([p.personal_id]);
                        setBusca("");
                      }}
                    >
                      abrir su equipo
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="space-y-2">
        {equipos.map((e) => {
          const k = clave(e);
          const abiertoEste = abierto === k;
          const jefeFila = e.jefe_personal_id ? personas.find((p) => p.personal_id === e.jefe_personal_id) : null;
          const marcadosAqui = marcados.filter((id) => e.miembros.some((m) => m.personal_id === id));
          return (
            <div key={k} className={`rounded border bg-white ${e.jefe_profile_id ? "border-slate-200" : "border-amber-200"}`}>
              <button
                className="flex w-full flex-wrap items-center justify-between gap-2 p-3 text-left"
                onClick={() => {
                  setAbierto(abiertoEste ? null : k);
                  setMarcados([]);
                  setDestino("");
                }}
              >
                <span>
                  <span className="font-medium text-slate-900">{e.jefe_nombre}</span>
                  {jefeFila && (
                    <span className="text-xs text-slate-500">
                      {jefeFila.puesto ? ` · ${jefeFila.puesto}` : ""} · reporta a {jefeFila.supervisor_nombre ?? "nadie"}
                    </span>
                  )}
                </span>
                <span className="text-xs text-slate-500">
                  {e.miembros.length} {e.miembros.length === 1 ? "persona" : "personas"} {abiertoEste ? "▲" : "▼"}
                </span>
              </button>
              {abiertoEste && (
                <div className="space-y-2 border-t border-slate-100 p-3">
                  {jefeFila && directivo && (
                    <label className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="text-slate-600">{e.jefe_nombre} reporta a:</span>
                      <select
                        className={campo}
                        value={jefeFila.supervisor_profile_id ?? ""}
                        disabled={mover.isPending}
                        onChange={(ev) => mover.mutate({ ids: [jefeFila.personal_id], jefe: ev.target.value || null })}
                      >
                        <option value="">Sin jefe directo</option>
                        {candidatos
                          .filter((c) => c.profile_id !== e.jefe_profile_id)
                          .map((c) => (
                            <option key={c.profile_id!} value={c.profile_id!}>
                              {c.nombre}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                  {e.miembros.length === 0 ? (
                    <p className="text-sm text-slate-400">No tiene gente a su cargo.</p>
                  ) : (
                    <table className="w-full text-sm">
                      <tbody>
                        {e.miembros.map((m) => (
                          <tr key={m.personal_id} className="border-t border-slate-100">
                            {directivo && (
                              <td className="w-8 py-1">
                                <input type="checkbox" checked={marcados.includes(m.personal_id)} onChange={() => alternar(m.personal_id)} />
                              </td>
                            )}
                            <td className="py-1">{m.nombre}</td>
                            <td className="py-1 text-xs text-slate-500">{m.puesto ?? "—"}</td>
                            <td className="py-1 text-xs text-slate-500">{m.profile_id ? m.rol ?? "" : "sin cuenta"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  {directivo && e.miembros.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 rounded bg-slate-50 p-2 text-sm">
                      <button
                        className="text-xs underline"
                        onClick={() => setMarcados(marcadosAqui.length === e.miembros.length ? [] : e.miembros.map((m) => m.personal_id))}
                      >
                        {marcadosAqui.length === e.miembros.length ? "quitar todos" : "marcar todos"}
                      </button>
                      <span className="text-slate-600">Pasar {marcadosAqui.length || ""} a:</span>
                      <select className={campo} value={destino} onChange={(ev) => setDestino(ev.target.value)}>
                        <option value="">Elige supervisor…</option>
                        {candidatos
                          .filter((c) => c.profile_id !== e.jefe_profile_id)
                          .map((c) => (
                            <option key={c.profile_id!} value={c.profile_id!}>
                              {c.nombre}
                            </option>
                          ))}
                        {e.jefe_profile_id && <option value="__sin">Sin jefe directo</option>}
                      </select>
                      <button
                        className={boton}
                        disabled={!marcadosAqui.length || !destino || mover.isPending}
                        onClick={() => mover.mutate({ ids: marcadosAqui, jefe: destino === "__sin" ? null : destino })}
                      >
                        {mover.isPending ? "Moviendo…" : "Mover"}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

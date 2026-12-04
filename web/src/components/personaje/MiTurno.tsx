import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { DIAS_SEMANA, textoDias, textoTurno, turnoSiguiente, type Turno } from "../../lib/turnos";

export function useTurnos() {
  return useQuery({
    queryKey: ["turnos"],
    queryFn: async () => {
      const { data, error } = await supabase.from("turnos").select("clave, nombre, hora_inicio, hora_fin, comedor_hora_limite, orden").eq("activo", true).order("orden");
      if (error) throw error;
      return (data ?? []) as Turno[];
    },
    staleTime: 10 * 60 * 1000,
  });
}

export interface MiTurnoDatos {
  personal_id: string;
  turno_clave: string | null;
  dobla_turno: boolean;
  dias_trabajo: number[] | null;
}

export function useMiTurno() {
  const { perfilReal } = useAuth();
  return useQuery({
    queryKey: ["mi-turno", perfilReal?.id],
    enabled: !!perfilReal?.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("personal")
        .select("id, turno_clave, dobla_turno, dias_trabajo")
        .eq("profile_id", perfilReal!.id)
        .eq("activo", true)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return { personal_id: data.id, turno_clave: data.turno_clave, dobla_turno: !!data.dobla_turno, dias_trabajo: data.dias_trabajo } as MiTurnoDatos;
    },
  });
}

/** Mi turno (4-dic-2026, Mario: "es importante dejen seleccionar en su perfil el
 * turno y que permita fines de semana y domingos"). La persona elige su turno,
 * si lo dobla (sigue con el siguiente) y qué días trabaja; el checador, el
 * comedor y el reporte de RH lo toman de aquí. */
export function MiTurno() {
  const queryClient = useQueryClient();
  const { data: turnos = [] } = useTurnos();
  const { data: mio, isLoading } = useMiTurno();
  const [turno, setTurno] = useState<string>("");
  const [dobla, setDobla] = useState(false);
  const [dias, setDias] = useState<number[]>([]);
  const [aviso, setAviso] = useState<string | null>(null);

  useEffect(() => {
    if (!mio) return;
    setTurno(mio.turno_clave ?? "");
    setDobla(mio.dobla_turno);
    setDias(mio.dias_trabajo ?? []);
  }, [mio]);

  const guardar = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("fn_turno_guardar", { p_personal: null, p_turno: turno || null, p_dobla: dobla, p_dias: dias.length ? dias : null });
      if (error) throw error;
    },
    onSuccess: () => {
      setAviso("Listo, guardamos tu turno.");
      queryClient.invalidateQueries({ queryKey: ["mi-turno"] });
    },
    onError: (e) => setAviso((e as Error).message.replace(/^.*?ERROR:\s*/, "")),
  });

  if (isLoading || turnos.length === 0) return null;
  if (!mio) {
    return (
      <div className="rounded border border-slate-200 bg-white p-3 text-sm text-slate-500">
        <h2 className="mb-1 font-semibold text-slate-800">Mi turno</h2>
        Para elegir tu turno necesitas tu expediente activo en RH; pídele a RH que lo ligue a tu cuenta.
      </div>
    );
  }

  const actual = turnos.find((t) => t.clave === turno);
  const siguiente = actual ? turnoSiguiente(turnos, actual.clave) : null;
  const cambiaDia = (iso: number) => setDias((d) => (d.includes(iso) ? d.filter((x) => x !== iso) : [...d, iso].sort((a, b) => a - b)));

  return (
    <div className="space-y-3 rounded border border-slate-200 bg-white p-3 text-sm">
      <div>
        <h2 className="font-semibold text-slate-800">Mi turno</h2>
        <p className="text-xs text-slate-500">Cuando rotes de turno, cámbialo aquí. El checador, el comedor y RH lo toman de aquí.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setTurno("")} className={`rounded-full px-3 py-1 ${turno === "" ? "bg-slate-900 text-white" : "border border-slate-300 text-slate-700"}`}>
          Horario normal
        </button>
        {turnos.map((t) => (
          <button key={t.clave} type="button" onClick={() => setTurno(t.clave)} className={`rounded-full px-3 py-1 ${turno === t.clave ? "bg-slate-900 text-white" : "border border-slate-300 text-slate-700"}`}>
            {textoTurno(t)}
          </button>
        ))}
      </div>
      {actual && siguiente && (
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={dobla} onChange={(e) => setDobla(e.target.checked)} />
          Doblo turno (sigo con el {siguiente.nombre.toLowerCase()} hasta las {siguiente.hora_fin.slice(0, 5)})
        </label>
      )}
      <div>
        <div className="mb-1 text-xs text-slate-600">Días que trabajo (incluye sábado y domingo si te toca)</div>
        <div className="flex flex-wrap gap-1">
          {DIAS_SEMANA.map((d) => (
            <button
              key={d.iso}
              type="button"
              title={d.largo}
              onClick={() => cambiaDia(d.iso)}
              className={`h-9 w-9 rounded-full text-xs font-medium ${dias.includes(d.iso) ? (d.iso >= 6 ? "bg-amber-600 text-white" : "bg-emerald-700 text-white") : "border border-slate-300 text-slate-600"}`}
            >
              {d.corto}
            </button>
          ))}
        </div>
        <p className="mt-1 text-xs text-slate-500">Trabajas: {textoDias(dias)}</p>
      </div>
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => guardar.mutate()} disabled={guardar.isPending} className="rounded bg-emerald-700 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-50">
          {guardar.isPending ? "Guardando…" : "Guardar mi turno"}
        </button>
        {aviso && <span className="text-xs text-slate-700">{aviso}</span>}
      </div>
    </div>
  );
}

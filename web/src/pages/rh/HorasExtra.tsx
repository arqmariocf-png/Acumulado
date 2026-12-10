import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabase";
import { descargarCsv } from "../../lib/descargarArchivo";
import {
  csvResumenHx, ETIQUETA_ESTADO_HX, formatoHoras, horasMaximasDia, normalizarResumen, revisarLiberacion, textoDias, textoHorario,
  type EstadoRegistroHx, type FormaLiberacion, type ResumenHx,
} from "../../lib/horasExtra";

// Horas extra (10-dic-2026, Mario: "un botón de horas extras para que no
// choque con el checador normal y las reglas de cierre… casi siempre se libera
// por proyecto"; "hay trabajos que pasan de un día a otro"). Aparte del
// checador: el jefe directo, RH o dirección liberan días y horario por obra
// para personas elegidas; la persona marca inicio y fin con su ubicación; quien
// liberó valida y solo lo aprobado cuenta. Todo por funciones fn_hx_*.

type Pestana = "mias" | "liberar" | "validar" | "resumen";

interface LibMia {
  id: string;
  folio: string;
  obra: string | null;
  desde: string;
  hasta: string;
  hora_inicio: string;
  hora_fin: string;
  dias_semana: number[] | null;
  tope_horas: number | null;
  motivo: string;
  liberada_por: string | null;
  ahora: { fecha: string; inicio: string; fin: string } | null;
}
interface RegistroMio {
  id: string;
  folio: string;
  obra: string | null;
  fecha: string;
  inicio: string;
  fin: string | null;
  ventana_fin: string;
  horas_calculadas: number | null;
  horas_aprobadas: number | null;
  estado: EstadoRegistroHx;
  cierre_automatico: boolean;
  nota: string | null;
  validada_por: string | null;
}
interface Mis {
  puede_liberar: boolean;
  valida_todo: boolean;
  liberaciones: LibMia[];
  registros: RegistroMio[];
}
interface LiberacionLista {
  id: string;
  folio: string;
  obra: string | null;
  desde: string;
  hasta: string;
  hora_inicio: string;
  hora_fin: string;
  dias_semana: number[] | null;
  tope_horas: number | null;
  motivo: string;
  estado: "activa" | "cancelada";
  cancelada_motivo: string | null;
  liberada_por: string | null;
  mia: boolean;
  personas: { profile_id: string; nombre: string | null }[];
  horas_aprobadas: number;
  horas_por_validar: number;
  abiertas: number;
}
interface PorValidar {
  id: string;
  folio: string;
  obra: string | null;
  nombre: string | null;
  fecha: string;
  inicio: string;
  fin: string | null;
  ventana_fin: string;
  horas_calculadas: number | null;
  estado: EstadoRegistroHx;
  cierre_automatico: boolean;
  lat_inicio: number | null;
  lng_inicio: number | null;
  lat_fin: number | null;
  lng_fin: number | null;
  nota: string | null;
  liberada_por: string | null;
}

const campo = "w-full rounded border border-slate-300 px-2 py-1.5 text-sm";
const etiqueta = "text-xs text-slate-600";
const DIAS = [
  [1, "Lun"],
  [2, "Mar"],
  [3, "Mié"],
  [4, "Jue"],
  [5, "Vie"],
  [6, "Sáb"],
  [7, "Dom"],
] as const;
const COLOR: Record<EstadoRegistroHx, string> = {
  abierta: "bg-sky-100 text-sky-800",
  por_validar: "bg-amber-100 text-amber-800",
  aprobada: "bg-emerald-100 text-emerald-800",
  rechazada: "bg-red-100 text-red-800",
};
const hoyMx = () => new Date(Date.now() - 6 * 3600 * 1000).toISOString().slice(0, 10);
const mensajeError = (e: unknown) => ((e as { message?: string })?.message ?? String(e)).replace(/^.*?ERROR:\s*/, "");
const hora = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("es-MX", { timeZone: "America/Mexico_City", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
const fechaCorta = (f: string) => {
  const [a, m, d] = f.split("-");
  return `${d}/${m}/${a.slice(2)}`;
};

function ubicacion(): Promise<{ lat: number; lng: number; precision: number }> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) return reject(new Error("Este dispositivo no reporta ubicación."));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, precision: p.coords.accuracy }),
      (e) => reject(new Error(e.code === e.PERMISSION_DENIED ? "Necesitas permitir la ubicación para marcar horas extra." : "No se pudo obtener tu ubicación. Activa el GPS.")),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  });
}

export function useHorasExtraMias() {
  return useQuery({
    queryKey: ["horas-extra", "mias"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fn_hx_mis");
      if (error) throw error;
      return data as Mis;
    },
    refetchInterval: 60_000,
  });
}

export function HorasExtra() {
  const [params, setParams] = useSearchParams();
  const mis = useHorasExtraMias();
  const puedeLiberar = !!mis.data?.puede_liberar;
  const tab = ((params.get("tab") as Pestana) || "mias") as Pestana;
  const pestanas: [Pestana, string][] = [["mias", "Mis horas extra"]];
  if (puedeLiberar) pestanas.push(["liberar", "Liberar"], ["validar", "Por validar"], ["resumen", "Resumen"]);
  const activa = pestanas.some(([k]) => k === tab) ? tab : "mias";

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Horas extra</h1>
        <p className="text-sm text-slate-500">
          Aparte del checador: se marcan solo cuando el jefe directo, RH o dirección las liberan, en los días y el horario liberados. Un horario que termina
          después de medianoche cuenta para el día en que empezó. Solo lo aprobado cuenta para pago.
        </p>
      </div>
      {pestanas.length > 1 && (
        <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 text-sm">
          {pestanas.map(([k, t]) => (
            <button key={k} type="button" onClick={() => setParams({ tab: k })} className={`rounded-md px-3 py-1 ${activa === k ? "bg-white font-semibold shadow-sm" : "text-slate-600"}`}>
              {t}
            </button>
          ))}
        </div>
      )}
      {mis.error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{mensajeError(mis.error)}</p>}
      {activa === "mias" && <MisHorasExtra datos={mis.data} cargando={mis.isLoading} />}
      {activa === "liberar" && <Liberar />}
      {activa === "validar" && <Validar />}
      {activa === "resumen" && <Resumen />}
    </div>
  );
}

function MisHorasExtra({ datos, cargando }: { datos: Mis | undefined; cargando: boolean }) {
  const qc = useQueryClient();
  const [aviso, setAviso] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abierta = datos?.registros.find((r) => r.estado === "abierta") ?? null;
  const ahora = (datos?.liberaciones ?? []).filter((l) => l.ahora);
  const proximas = (datos?.liberaciones ?? []).filter((l) => !l.ahora);
  const marcar = useMutation({
    mutationFn: async ({ accion, liberacion }: { accion: "inicio" | "fin"; liberacion?: string }) => {
      const u = await ubicacion();
      const { data, error: e } = await supabase.rpc("fn_hx_marcar", { p_accion: accion, p_lat: u.lat, p_lng: u.lng, p_precision: u.precision, p_liberacion: liberacion ?? null });
      if (e) throw e;
      return data as { accion: string; horas?: number };
    },
    onSuccess: (r) => {
      setError(null);
      setAviso(r.accion === "inicio" ? "Horas extra iniciadas. Al terminar, marca el fin aquí mismo." : `Horas extra terminadas: ${formatoHoras(r.horas)} dentro del horario liberado. Quedan por validar.`);
      qc.invalidateQueries({ queryKey: ["horas-extra"] });
    },
    onError: (e) => {
      setAviso(null);
      setError(mensajeError(e));
    },
  });
  if (cargando) return <p className="text-sm text-slate-500">Cargando…</p>;
  return (
    <div className="space-y-4">
      {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {aviso && <p className="rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{aviso}</p>}

      {abierta ? (
        <div className="rounded-xl border-2 border-sky-300 bg-sky-50 p-4">
          <p className="text-sm text-sky-900">
            Horas extra en curso desde <b>{hora(abierta.inicio)}</b> · {abierta.obra ?? abierta.folio}. El horario liberado termina {hora(abierta.ventana_fin)}.
          </p>
          <button type="button" disabled={marcar.isPending} onClick={() => marcar.mutate({ accion: "fin" })} className="mt-3 w-full rounded-lg bg-sky-700 px-4 py-3 text-base font-semibold text-white disabled:opacity-50 sm:w-auto">
            {marcar.isPending ? "Marcando…" : "⏹ Terminar horas extra"}
          </button>
        </div>
      ) : ahora.length > 0 ? (
        <div className="space-y-2">
          {ahora.map((l) => (
            <div key={l.id} className="rounded-xl border-2 border-violet-300 bg-violet-50 p-4">
              <p className="text-sm text-violet-900">
                <b>{l.obra ?? "Horas extra"}</b> · liberadas de {textoHorario(l.hora_inicio, l.hora_fin)}
                {l.tope_horas ? ` · máximo ${formatoHoras(l.tope_horas)}` : ""} · {l.motivo}
              </p>
              <button type="button" disabled={marcar.isPending} onClick={() => marcar.mutate({ accion: "inicio", liberacion: l.id })} className="mt-3 w-full rounded-lg bg-violet-700 px-4 py-3 text-base font-semibold text-white disabled:opacity-50 sm:w-auto">
                {marcar.isPending ? "Marcando…" : "▶ Iniciar horas extra"}
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className="rounded-lg border border-slate-200 bg-white px-3 py-3 text-sm text-slate-600">
          Ahora no tienes horas extra liberadas. Cuando tu jefe, RH o dirección te las liberen te llega un aviso y aquí aparece el botón.
        </p>
      )}

      {proximas.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <p className="mb-2 text-sm font-semibold text-slate-700">Liberadas para ti</p>
          <ul className="space-y-1 text-sm text-slate-700">
            {proximas.map((l) => (
              <li key={l.id}>
                <b>{l.obra ?? l.folio}</b> · {fechaCorta(l.desde)}
                {l.hasta !== l.desde ? ` al ${fechaCorta(l.hasta)}` : ""} · {textoDias(l.dias_semana)} · {textoHorario(l.hora_inicio, l.hora_fin)} · liberó {l.liberada_por}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              <th className="px-2 py-1.5 text-left">Día</th>
              <th className="px-2 py-1.5 text-left">Obra</th>
              <th className="px-2 py-1.5 text-left">Inicio</th>
              <th className="px-2 py-1.5 text-left">Fin</th>
              <th className="px-2 py-1.5 text-right">Horas</th>
              <th className="px-2 py-1.5 text-left">Estado</th>
            </tr>
          </thead>
          <tbody>
            {(datos?.registros ?? []).length === 0 && (
              <tr>
                <td colSpan={6} className="px-2 py-3 text-slate-500">
                  Sin horas extra en los últimos 45 días.
                </td>
              </tr>
            )}
            {(datos?.registros ?? []).map((r) => (
              <tr key={r.id} className="border-t border-slate-100">
                <td className="px-2 py-1.5">{fechaCorta(r.fecha)}</td>
                <td className="px-2 py-1.5">{r.obra ?? r.folio}</td>
                <td className="px-2 py-1.5">{hora(r.inicio)}</td>
                <td className="px-2 py-1.5">
                  {hora(r.fin)}
                  {r.cierre_automatico && <span className="ml-1 text-[10px] text-amber-700">auto</span>}
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums">{formatoHoras(r.estado === "aprobada" ? r.horas_aprobadas : r.horas_calculadas)}</td>
                <td className="px-2 py-1.5">
                  <span className={`rounded px-1.5 py-0.5 text-xs ${COLOR[r.estado]}`}>{ETIQUETA_ESTADO_HX[r.estado]}</span>
                  {r.nota && <p className="mt-0.5 text-xs text-slate-500">{r.nota}</p>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Liberar() {
  const qc = useQueryClient();
  const hoy = hoyMx();
  const vacia: FormaLiberacion = { proyecto_id: "", desde: hoy, hasta: hoy, hora_inicio: "18:00", hora_fin: "22:00", dias_semana: [1, 2, 3, 4, 5, 6, 7], tope_horas: "", motivo: "", personas: [] };
  const [f, setF] = useState<FormaLiberacion>(vacia);
  const [buscar, setBuscar] = useState("");
  const [aviso, setAviso] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const personas = useQuery({
    queryKey: ["horas-extra", "personas"],
    queryFn: async () => {
      const { data, error: e } = await supabase.rpc("fn_hx_personas_para_liberar");
      if (e) throw e;
      return (data ?? []) as { profile_id: string; nombre: string; puesto: string | null; es_mi_gente: boolean }[];
    },
  });
  const obras = useQuery({
    queryKey: ["horas-extra", "obras"],
    queryFn: async () => {
      const { data, error: e } = await supabase.rpc("fn_hx_obras");
      if (e) throw e;
      return (data ?? []) as { id: string; nombre: string; empresa_codigo: string }[];
    },
  });
  const lista = useQuery({
    queryKey: ["horas-extra", "liberaciones"],
    queryFn: async () => {
      const { data, error: e } = await supabase.rpc("fn_hx_liberaciones", { p_dias: 60 });
      if (e) throw e;
      return (data ?? []) as LiberacionLista[];
    },
  });
  const filtradas = useMemo(() => {
    const t = buscar.trim().toLowerCase();
    return (personas.data ?? []).filter((p) => !t || `${p.nombre} ${p.puesto ?? ""}`.toLowerCase().includes(t));
  }, [personas.data, buscar]);
  const cambiar = (c: Partial<FormaLiberacion>) => setF((x) => ({ ...x, ...c }));
  const liberar = useMutation({
    mutationFn: async () => {
      const falta = revisarLiberacion(f, hoy);
      if (falta) throw new Error(falta);
      const { data, error: e } = await supabase.rpc("fn_hx_liberar", {
        p_proyecto: f.proyecto_id || null,
        p_desde: f.desde,
        p_hasta: f.hasta,
        p_hora_inicio: f.hora_inicio,
        p_hora_fin: f.hora_fin,
        p_dias: f.dias_semana.length === 7 ? null : f.dias_semana,
        p_tope: f.tope_horas.trim() ? Number(f.tope_horas) : null,
        p_motivo: f.motivo,
        p_personas: f.personas,
      });
      if (e) throw e;
      return data as { folio: string };
    },
    onSuccess: (r) => {
      setError(null);
      setAviso(`Liberadas (${r.folio}). Les llegó el aviso a ${f.personas.length} persona(s).`);
      setF(vacia);
      qc.invalidateQueries({ queryKey: ["horas-extra"] });
    },
    onError: (e) => {
      setAviso(null);
      setError(mensajeError(e));
    },
  });
  const cancelar = useMutation({
    mutationFn: async (id: string) => {
      const motivo = window.prompt("¿Por qué se cancela? (ya no se podrán marcar)");
      if (!motivo) return;
      const { error: e } = await supabase.rpc("fn_hx_cancelar", { p_liberacion: id, p_motivo: motivo });
      if (e) throw e;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["horas-extra"] }),
    onError: (e) => setError(mensajeError(e)),
  });
  const maxDia = horasMaximasDia({ hora_inicio: f.hora_inicio || "00:00", hora_fin: f.hora_fin || "00:01", tope_horas: f.tope_horas ? Number(f.tope_horas) : null });

  return (
    <div className="space-y-4">
      <form
        className="space-y-3 rounded-lg border border-slate-200 bg-white p-3"
        data-sin-borrador
        onSubmit={(e) => {
          e.preventDefault();
          liberar.mutate();
        }}
      >
        <p className="text-sm font-semibold text-slate-700">Liberar horas extra</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={`${etiqueta} sm:col-span-2`}>
            Obra (opcional)
            <select className={campo} value={f.proyecto_id} onChange={(e) => cambiar({ proyecto_id: e.target.value })}>
              <option value="">Sin obra (oficina, taller…)</option>
              {(obras.data ?? []).map((o) => (
                <option key={o.id} value={o.id}>
                  {o.empresa_codigo} · {o.nombre}
                </option>
              ))}
            </select>
          </label>
          <label className={etiqueta}>
            Desde
            <input type="date" className={campo} value={f.desde} onChange={(e) => cambiar({ desde: e.target.value, hasta: e.target.value > f.hasta ? e.target.value : f.hasta })} />
          </label>
          <label className={etiqueta}>
            Hasta
            <input type="date" className={campo} value={f.hasta} onChange={(e) => cambiar({ hasta: e.target.value })} />
          </label>
          <label className={etiqueta}>
            Hora de inicio
            <input type="time" className={campo} value={f.hora_inicio} onChange={(e) => cambiar({ hora_inicio: e.target.value })} />
          </label>
          <label className={etiqueta}>
            Hora de fin
            <input type="time" className={campo} value={f.hora_fin} onChange={(e) => cambiar({ hora_fin: e.target.value })} />
            <span className="text-[11px] text-slate-400">Si es menor que la de inicio, termina al día siguiente: {f.hora_inicio && f.hora_fin ? textoHorario(f.hora_inicio, f.hora_fin) : ""}</span>
          </label>
          <div className={`${etiqueta} sm:col-span-2`}>
            Días de la semana
            <div className="mt-1 flex flex-wrap gap-1">
              {DIAS.map(([d, t]) => {
                const on = f.dias_semana.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => cambiar({ dias_semana: on ? f.dias_semana.filter((x) => x !== d) : [...f.dias_semana, d] })}
                    className={`rounded border px-2 py-1 text-xs ${on ? "border-violet-600 bg-violet-600 text-white" : "border-slate-300 text-slate-600"}`}
                  >
                    {t}
                  </button>
                );
              })}
            </div>
          </div>
          <label className={etiqueta}>
            Tope de horas por día (opcional)
            <input className={campo} inputMode="decimal" value={f.tope_horas} onChange={(e) => cambiar({ tope_horas: e.target.value })} placeholder={`máximo ${formatoHoras(maxDia)}`} />
          </label>
          <label className={etiqueta}>
            Motivo
            <input className={campo} value={f.motivo} onChange={(e) => cambiar({ motivo: e.target.value })} placeholder="Colado de losa, entrega al cliente…" />
          </label>
        </div>
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className={etiqueta}>Personas ({f.personas.length} elegidas)</p>
            <input className="rounded border border-slate-300 px-2 py-1 text-sm" placeholder="Buscar…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
          </div>
          <div className="mt-1 max-h-56 overflow-y-auto rounded border border-slate-200">
            {filtradas.map((p) => (
              <label key={p.profile_id} className="flex items-center gap-2 border-b border-slate-100 px-2 py-1 text-sm last:border-0">
                <input
                  type="checkbox"
                  checked={f.personas.includes(p.profile_id)}
                  onChange={(e) => cambiar({ personas: e.target.checked ? [...f.personas, p.profile_id] : f.personas.filter((x) => x !== p.profile_id) })}
                />
                <span>{p.nombre}</span>
                <span className="text-xs text-slate-400">{p.puesto ?? ""}</span>
                {p.es_mi_gente && <span className="ml-auto rounded bg-slate-100 px-1 text-[10px] text-slate-600">mi gente</span>}
              </label>
            ))}
            {filtradas.length === 0 && <p className="px-2 py-2 text-sm text-slate-500">{personas.isLoading ? "Cargando…" : "Nadie con ese nombre."}</p>}
          </div>
        </div>
        {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        {aviso && <p className="rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{aviso}</p>}
        <button type="submit" disabled={liberar.isPending} className="rounded bg-violet-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
          {liberar.isPending ? "Liberando…" : "Liberar horas extra y avisar"}
        </button>
      </form>

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              <th className="px-2 py-1.5 text-left">Folio</th>
              <th className="px-2 py-1.5 text-left">Obra · motivo</th>
              <th className="px-2 py-1.5 text-left">Días y horario</th>
              <th className="px-2 py-1.5 text-left">Personas</th>
              <th className="px-2 py-1.5 text-right">Aprobadas</th>
              <th className="px-2 py-1.5 text-right">Por validar</th>
              <th className="px-2 py-1.5" />
            </tr>
          </thead>
          <tbody>
            {(lista.data ?? []).length === 0 && (
              <tr>
                <td colSpan={7} className="px-2 py-3 text-slate-500">
                  {lista.isLoading ? "Cargando…" : "Sin horas extra liberadas en los últimos 60 días."}
                </td>
              </tr>
            )}
            {(lista.data ?? []).map((l) => (
              <tr key={l.id} className={`border-t border-slate-100 ${l.estado === "cancelada" ? "text-slate-400 line-through" : ""}`}>
                <td className="px-2 py-1.5 font-mono text-xs">{l.folio}</td>
                <td className="px-2 py-1.5">
                  {l.obra ?? "Sin obra"}
                  <p className="text-xs text-slate-500">
                    {l.motivo} · liberó {l.liberada_por}
                  </p>
                </td>
                <td className="px-2 py-1.5 text-xs">
                  {fechaCorta(l.desde)}
                  {l.hasta !== l.desde ? ` al ${fechaCorta(l.hasta)}` : ""} · {textoDias(l.dias_semana)}
                  <br />
                  {textoHorario(l.hora_inicio, l.hora_fin)}
                  {l.tope_horas ? ` · máx. ${formatoHoras(l.tope_horas)}` : ""}
                </td>
                <td className="px-2 py-1.5 text-xs">{l.personas.map((p) => p.nombre).join(", ")}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{formatoHoras(l.horas_aprobadas)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">
                  {formatoHoras(l.horas_por_validar)}
                  {l.abiertas > 0 && <p className="text-[11px] text-sky-700">{l.abiertas} en curso</p>}
                </td>
                <td className="px-2 py-1.5 text-right">
                  {l.estado === "activa" && (
                    <button type="button" className="text-xs text-red-700 hover:underline" onClick={() => cancelar.mutate(l.id)}>
                      cancelar
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Validar() {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [ajuste, setAjuste] = useState<Record<string, { horas: string; nota: string }>>({});
  const lista = useQuery({
    queryKey: ["horas-extra", "por-validar"],
    queryFn: async () => {
      const { data, error: e } = await supabase.rpc("fn_hx_por_validar");
      if (e) throw e;
      return (data ?? []) as PorValidar[];
    },
  });
  const validar = useMutation({
    mutationFn: async ({ id, aprobar }: { id: string; aprobar: boolean }) => {
      const a = ajuste[id];
      const horas = a?.horas?.trim() ? Number(a.horas) : null;
      const { error: e } = await supabase.rpc("fn_hx_validar", { p_registro: id, p_aprobar: aprobar, p_horas: horas, p_nota: a?.nota?.trim() || null });
      if (e) throw e;
    },
    onSuccess: () => {
      setError(null);
      qc.invalidateQueries({ queryKey: ["horas-extra"] });
    },
    onError: (e) => setError(mensajeError(e)),
  });
  const mapa = (lat: number | null, lng: number | null) =>
    lat != null && lng != null ? (
      <a className="text-sky-700 hover:underline" href={`https://maps.google.com/?q=${lat},${lng}`} target="_blank" rel="noreferrer">
        mapa
      </a>
    ) : null;
  const datos = lista.data ?? [];
  return (
    <div className="space-y-3">
      {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {datos.length === 0 && <p className="text-sm text-slate-500">{lista.isLoading ? "Cargando…" : "Nada por validar."}</p>}
      {datos.map((r) => {
        const a = ajuste[r.id] ?? { horas: "", nota: "" };
        return (
          <div key={r.id} className={`rounded-lg border p-3 ${r.estado === "abierta" ? "border-sky-200 bg-sky-50" : "border-slate-200 bg-white"}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-sm font-semibold text-slate-800">
                {r.nombre} · {fechaCorta(r.fecha)} · {r.obra ?? r.folio}
              </p>
              <span className={`rounded px-1.5 py-0.5 text-xs ${COLOR[r.estado]}`}>{ETIQUETA_ESTADO_HX[r.estado]}</span>
            </div>
            <p className="text-xs text-slate-600">
              Inicio {hora(r.inicio)} {mapa(r.lat_inicio, r.lng_inicio)} · Fin {hora(r.fin)} {mapa(r.lat_fin, r.lng_fin)}
              {r.cierre_automatico && " · no marcó el fin (cerrado al terminar el horario)"} · horario hasta {hora(r.ventana_fin)}
            </p>
            {r.estado === "por_validar" && (
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <p className="text-sm">
                  Calculadas: <b>{formatoHoras(r.horas_calculadas)}</b>
                </p>
                <label className={etiqueta}>
                  Ajustar horas
                  <input className="w-24 rounded border border-slate-300 px-2 py-1 text-sm" inputMode="decimal" placeholder={String(r.horas_calculadas ?? "")} value={a.horas} onChange={(e) => setAjuste({ ...ajuste, [r.id]: { ...a, horas: e.target.value } })} />
                </label>
                <label className={`${etiqueta} min-w-[200px] flex-1`}>
                  Nota (obligatoria si ajustas o no apruebas)
                  <input className="w-full rounded border border-slate-300 px-2 py-1 text-sm" value={a.nota} onChange={(e) => setAjuste({ ...ajuste, [r.id]: { ...a, nota: e.target.value } })} />
                </label>
                <button type="button" disabled={validar.isPending} onClick={() => validar.mutate({ id: r.id, aprobar: true })} className="rounded bg-emerald-700 px-3 py-1.5 text-sm text-white disabled:opacity-50">
                  Aprobar
                </button>
                <button type="button" disabled={validar.isPending} onClick={() => validar.mutate({ id: r.id, aprobar: false })} className="rounded border border-red-300 px-3 py-1.5 text-sm text-red-700 disabled:opacity-50">
                  No aprobar
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Resumen() {
  const hoy = hoyMx();
  const [desde, setDesde] = useState(`${hoy.slice(0, 8)}01`);
  const [hasta, setHasta] = useState(hoy);
  const datos = useQuery({
    queryKey: ["horas-extra", "resumen", desde, hasta],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fn_hx_resumen", { p_desde: desde, p_hasta: hasta });
      if (error) throw error;
      return ((data ?? []) as Record<string, unknown>[]).map(normalizarResumen);
    },
  });
  const filas: ResumenHx[] = [...(datos.data ?? [])].sort((a, b) => b.horas_aprobadas - a.horas_aprobadas);
  const total = filas.reduce((s, f) => s + f.horas_aprobadas, 0);
  const porValidar = filas.reduce((s, f) => s + f.horas_por_validar, 0);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className={etiqueta}>
          Desde
          <input type="date" className={campo} value={desde} onChange={(e) => setDesde(e.target.value)} />
        </label>
        <label className={etiqueta}>
          Hasta
          <input type="date" className={campo} value={hasta} onChange={(e) => setHasta(e.target.value)} />
        </label>
        <button type="button" disabled={!filas.length} onClick={() => descargarCsv(`horas-extra-${desde}-${hasta}.csv`, csvResumenHx(filas, desde, hasta))} className="rounded border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-50">
          Descargar Excel
        </button>
      </div>
      <p className="text-sm text-slate-700">
        Aprobadas: <b>{formatoHoras(total)}</b> · por validar: {formatoHoras(porValidar)} · {filas.length} persona(s). Las horas regulares están en Recursos humanos › Tiempos y checador, que
        también trae esta columna aparte.
      </p>
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              <th className="px-2 py-1.5 text-left">Persona</th>
              <th className="px-2 py-1.5 text-right">Días</th>
              <th className="px-2 py-1.5 text-right">Aprobadas</th>
              <th className="px-2 py-1.5 text-right">Por validar</th>
              <th className="px-2 py-1.5 text-right">En curso</th>
              <th className="px-2 py-1.5 text-right">No aprobadas</th>
            </tr>
          </thead>
          <tbody>
            {filas.length === 0 && (
              <tr>
                <td colSpan={6} className="px-2 py-3 text-slate-500">
                  {datos.isLoading ? "Cargando…" : "Sin horas extra en el periodo."}
                </td>
              </tr>
            )}
            {filas.map((f) => (
              <tr key={f.profile_id} className="border-t border-slate-100">
                <td className="px-2 py-1.5">{f.nombre}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{f.dias}</td>
                <td className="px-2 py-1.5 text-right font-semibold tabular-nums">{formatoHoras(f.horas_aprobadas)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{formatoHoras(f.horas_por_validar)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{f.abiertas}</td>
                <td className="px-2 py-1.5 text-right tabular-nums text-slate-500">{formatoHoras(f.horas_rechazadas)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

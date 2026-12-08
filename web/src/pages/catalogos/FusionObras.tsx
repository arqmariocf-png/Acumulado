import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import {
  filtrarObrasFusion,
  gruposObras,
  listaFusionMano,
  ordenarObrasParaConservar,
  puedeFusionarObras,
  resumenFusionObras,
  revisarFusionObras,
  type ObraFusion,
  type ParObra,
} from "../../lib/fusionObras";

// Obras repetidas con distinto nombre (7-dic-2026, Mario: "dale la
// posibilidad solo a Laura de fusionar proyectos que son los mismos pero con
// diferente nombre"). fn_proyectos_fusionar pasa a la obra que se conserva
// todo lo que cuelga de la otra, deja su nombre como alias y la desactiva.

interface Fusion {
  id: string;
  destino_id: string;
  origen_nombre: string;
  referencias: Record<string, string[]>;
  no_movidos: { tabla: string; motivo: string }[];
  nota: string | null;
  created_by_nombre: string | null;
  created_at: string;
  deshecha_en: string | null;
}

const UMBRALES_OBRAS = [0.8, 0.7, 0.6, 0.5, 0.45];

function hora(iso: string): string {
  return new Intl.DateTimeFormat("es-MX", { timeZone: "America/Mexico_City", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
}

export function FusionObras() {
  const { perfil, esAdminGlobal, soloConsulta } = useAuth();
  const qc = useQueryClient();
  const puede = puedeFusionarObras(perfil, esAdminGlobal) && !soloConsulta;
  const [umbral, setUmbral] = useState(0.6);
  const [buscar, setBuscar] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocultos, setOcultos] = useState<Set<string>>(new Set());
  // Fusión a mano: la que se conserva y las que son la misma.
  const [manoDestino, setManoDestino] = useState<string>("");
  const [manoOrigenes, setManoOrigenes] = useState<string[]>([]);
  const [buscarMano, setBuscarMano] = useState("");

  const datos = useQuery({
    queryKey: ["fusion-obras"],
    enabled: puede,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fn_proyectos_para_fusion", { p_umbral: 0.45 });
      if (error) throw error;
      const j = (data ?? {}) as { obras?: ObraFusion[]; pares?: ParObra[]; alias?: { nombre: string; proyecto_id: string }[] };
      return {
        obras: (j.obras ?? []).map((o) => ({ ...o, oc: Number(o.oc) || 0, ov: Number(o.ov) || 0, requisiciones: Number(o.requisiciones) || 0 })),
        pares: j.pares ?? [],
        alias: j.alias ?? [],
      };
    },
  });
  const historial = useQuery({
    queryKey: ["fusion-obras-historial"],
    enabled: puede,
    queryFn: async () => {
      const { data, error } = await supabase.from("proyectos_fusiones").select("id, destino_id, origen_nombre, referencias, no_movidos, nota, created_by_nombre, created_at, deshecha_en").order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      return (data ?? []) as Fusion[];
    },
  });

  const porId = useMemo(() => new Map((datos.data?.obras ?? []).map((o) => [o.id, o])), [datos.data]);
  const aliasDe = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const a of datos.data?.alias ?? []) m.set(a.proyecto_id, [...(m.get(a.proyecto_id) ?? []), a.nombre]);
    return m;
  }, [datos.data]);
  const grupos = useMemo(() => {
    const gs = gruposObras(datos.data?.pares ?? [], umbral)
      .map((g) => ({ ...g, ids: ordenarObrasParaConservar(g.ids, porId) }))
      .filter((g) => !g.ids.every((id) => ocultos.has(id)) && !ocultos.has(g.ids.join("|")));
    if (!buscar.trim()) return gs;
    const visibles = new Set(filtrarObrasFusion(datos.data?.obras ?? [], buscar).map((o) => o.id));
    return gs.filter((g) => g.ids.some((id) => visibles.has(id)));
  }, [datos.data, umbral, porId, ocultos, buscar]);

  const fusionar = useMutation({
    mutationFn: async (v: { destino: string; origenes: string[]; nota: string }) => {
      const { data, error } = await supabase.rpc("fn_proyectos_fusionar", { p_destino: v.destino, p_origenes: v.origenes, p_nota: v.nota || null });
      if (error) throw error;
      return data as { destino: string; fusiones: { origen: string; movidos: number; no_movidos: number }[] };
    },
    onSuccess: (r) => {
      setError(null);
      const nm = r.fusiones.reduce((s, f) => s + f.no_movidos, 0);
      setAviso(`Listo: ${r.fusiones.map((f) => `"${f.origen}"`).join(", ")} quedó en "${r.destino}" (${r.fusiones.reduce((s, f) => s + f.movidos, 0)} registros movidos${nm ? `; ${nm} se quedaron en la vieja porque la que se conserva ya los tenía, ver historial` : ""}).`);
      setManoDestino("");
      setManoOrigenes([]);
      qc.invalidateQueries({ queryKey: ["fusion-obras"] });
      qc.invalidateQueries({ queryKey: ["fusion-obras-historial"] });
      qc.invalidateQueries({ queryKey: ["fisico-financiero"] });
    },
    onError: (e: Error) => {
      setAviso(null);
      setError(e.message);
    },
  });
  const deshacer = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc("fn_proyectos_fusion_deshacer", { p_fusion: id });
      if (error) throw error;
    },
    onSuccess: () => {
      setError(null);
      setAviso("Fusión deshecha: cada obra regresó con lo suyo.");
      qc.invalidateQueries({ queryKey: ["fusion-obras"] });
      qc.invalidateQueries({ queryKey: ["fusion-obras-historial"] });
    },
    onError: (e: Error) => setError(e.message),
  });

  function confirmar(destinoId: string, origenIds: string[]) {
    const destino = porId.get(destinoId);
    const origenes = origenIds.map((id) => porId.get(id)).filter((o): o is ObraFusion => !!o);
    const falta = revisarFusionObras(destino, origenes);
    if (falta || !destino) {
      setError(falta);
      return;
    }
    const nota = window.prompt(`${resumenFusionObras(destino, origenes)}\n\nNota (opcional) y Aceptar para fusionar:`, "");
    if (nota === null) return;
    fusionar.mutate({ destino: destinoId, origenes: origenIds, nota });
  }

  if (!puede) {
    return (
      <div className="max-w-xl rounded border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        Fusionar obras lo hace solo quien tiene ese permiso (Laura Orta) o el director general.
      </div>
    );
  }

  const nombreDestino = (id: string) => porId.get(id)?.nombre ?? "(obra)";
  const listaMano = listaFusionMano(datos.data?.obras ?? [], buscarMano, [manoDestino, ...manoOrigenes].filter(Boolean));
  const destinoMano = porId.get(manoDestino);

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs text-slate-500">Administración › Catálogos</p>
        <h1 className="text-2xl font-semibold text-slate-900">Obras repetidas</h1>
        <p className="max-w-3xl text-sm text-slate-600">
          Obras que son la misma pero se dieron de alta con otro nombre. Elige cuál se conserva y marca las que son la misma: sus órdenes, requisiciones, tableros, planos, precios unitarios, presupuesto y contrato pasan a la que se conserva; el nombre viejo queda como alias (lo que llegue del backoffice con ese nombre cuenta para la que se conserva) y la vieja queda inactiva. Se puede deshacer.
        </p>
      </div>
      {error && <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {aviso && <p className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{aviso}</p>}

      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-3 rounded border border-slate-200 bg-white px-4 py-3 text-sm">
          <span className="font-medium text-slate-800">Parecidas por nombre (misma empresa)</span>
          <select value={umbral} onChange={(e) => setUmbral(Number(e.target.value))} className="rounded border border-slate-300 px-2 py-1">
            {UMBRALES_OBRAS.map((u) => (
              <option key={u} value={u}>
                parecido ≥ {Math.round(u * 100)} %
              </option>
            ))}
          </select>
          <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="buscar obra…" className="rounded border border-slate-300 px-2 py-1" />
          <span className="text-xs text-slate-500">{grupos.length} grupos · el parecido del nombre es solo una sugerencia: revisa que de verdad sean la misma obra.</span>
        </div>
        {datos.isLoading && <p className="text-sm text-slate-500">Cargando…</p>}
        {datos.error && <p className="text-sm text-red-700">{(datos.error as Error).message}</p>}
        {grupos.map((g) => (
          <GrupoObras
            key={g.ids.join("|")}
            ids={g.ids}
            maxima={g.maxima}
            porId={porId}
            aliasDe={aliasDe}
            ocupado={fusionar.isPending}
            onFusionar={confirmar}
            onOcultar={() => setOcultos(new Set([...ocultos, g.ids.join("|")]))}
          />
        ))}
        {!datos.isLoading && grupos.length === 0 && <p className="text-sm text-slate-500">No hay obras parecidas con ese nivel. Baja el parecido o usa la fusión a mano.</p>}
      </section>

      <section className="space-y-2 rounded border border-slate-200 bg-white p-4 text-sm">
        <h2 className="font-semibold text-slate-900">Fusionar a mano</h2>
        <p className="text-xs text-slate-500">Para las que la base no detecta (nombres muy distintos, o de otra empresa del grupo). Primero elige la que se conserva y luego busca y marca las que son la misma: las elegidas se quedan arriba aunque cambies la búsqueda.</p>
        <input value={buscarMano} onChange={(e) => setBuscarMano(e.target.value)} placeholder="buscar obra por nombre, empresa o cliente…" className="w-full max-w-xl rounded border border-slate-300 px-2 py-1" />
        <div className="max-h-80 overflow-y-auto rounded border border-slate-100">
          <table className="w-full text-xs">
            <tbody>
              {listaMano.map((o) => (
                <tr key={o.id} className={`border-b border-slate-100 ${o.id === manoDestino ? "bg-emerald-50" : manoOrigenes.includes(o.id) ? "bg-amber-50" : ""}`}>
                  <td className="px-2 py-1">
                    <label className="inline-flex items-center gap-1">
                      <input type="radio" name="mano-destino" checked={manoDestino === o.id} onChange={() => { setManoDestino(o.id); setManoOrigenes(manoOrigenes.filter((x) => x !== o.id)); }} />
                      conservar
                    </label>
                  </td>
                  <td className="px-2 py-1">
                    <label className="inline-flex items-center gap-1">
                      <input
                        type="checkbox"
                        disabled={!manoDestino || manoDestino === o.id}
                        checked={manoOrigenes.includes(o.id)}
                        onChange={(e) => setManoOrigenes(e.target.checked ? [...manoOrigenes, o.id] : manoOrigenes.filter((x) => x !== o.id))}
                      />
                      es la misma
                    </label>
                  </td>
                  <td className="px-2 py-1">
                    <FilaObra o={o} alias={aliasDe.get(o.id)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button
          type="button"
          disabled={!manoDestino || manoOrigenes.length === 0 || fusionar.isPending}
          onClick={() => confirmar(manoDestino, manoOrigenes)}
          className="rounded bg-slate-900 px-3 py-1.5 text-white disabled:opacity-40"
        >
          {destinoMano ? `Fusionar ${manoOrigenes.length} en "${destinoMano.nombre}"` : "Elige la que se conserva"}
        </button>
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold text-slate-900">Historial</h2>
        {(historial.data ?? []).length === 0 && <p className="text-sm text-slate-500">Todavía no se fusiona ninguna obra.</p>}
        {(historial.data ?? []).map((f) => (
          <div key={f.id} className={`rounded border px-3 py-2 text-xs ${f.deshecha_en ? "border-slate-200 bg-slate-50 text-slate-400" : "border-slate-200 bg-white"}`}>
            <span className="font-medium text-slate-800">"{f.origen_nombre}"</span> → <span className="font-medium">{nombreDestino(f.destino_id)}</span> · {hora(f.created_at)} · {f.created_by_nombre ?? ""}
            {" · "}
            {Object.values(f.referencias ?? {}).reduce((s, v) => s + v.length, 0)} registros movidos
            {f.no_movidos?.length ? <span className="text-amber-700"> · {f.no_movidos.length} se quedaron en la vieja ({[...new Set(f.no_movidos.map((n) => n.tabla))].join(", ")})</span> : null}
            {f.nota && <span> · {f.nota}</span>}
            {f.deshecha_en ? (
              <span> · deshecha {hora(f.deshecha_en)}</span>
            ) : (
              <button type="button" className="ml-2 text-sky-700 underline" disabled={deshacer.isPending} onClick={() => window.confirm(`¿Deshacer la fusión de "${f.origen_nombre}"? Cada obra regresa con lo suyo.`) && deshacer.mutate(f.id)}>
                Deshacer
              </button>
            )}
          </div>
        ))}
      </section>
    </div>
  );
}

function FilaObra({ o, alias }: { o: ObraFusion; alias?: string[] }) {
  return (
    <div>
      <Link to={`/proyectos/${o.id}`} className="font-medium text-slate-900 hover:underline">
        {o.nombre}
      </Link>{" "}
      <span className="text-slate-500">
        · {o.empresa}
        {o.cliente ? ` · ${o.cliente}` : ""} · {o.oc} OC/OS · {o.ov} OV · {o.requisiciones} requisiciones
      </span>
      {!o.activo && <span className="ml-1 rounded bg-slate-100 px-1 text-[11px] text-slate-500">inactiva</span>}
      {alias?.length ? <span className="ml-1 text-[11px] text-violet-700">también llamada: {alias.join(", ")}</span> : null}
    </div>
  );
}

function GrupoObras({
  ids,
  maxima,
  porId,
  aliasDe,
  ocupado,
  onFusionar,
  onOcultar,
}: {
  ids: string[];
  maxima: number;
  porId: Map<string, ObraFusion>;
  aliasDe: Map<string, string[]>;
  ocupado: boolean;
  onFusionar: (destino: string, origenes: string[]) => void;
  onOcultar: () => void;
}) {
  const [destino, setDestino] = useState(ids[0]);
  const [marcadas, setMarcadas] = useState<string[]>([]);
  return (
    <div className="rounded border border-slate-200 bg-white p-3 text-sm">
      <div className="mb-1 flex items-center justify-between text-xs text-slate-500">
        <span>Parecido {Math.round(maxima * 100)} %</span>
        <button type="button" className="underline" onClick={onOcultar}>
          no son la misma (ocultar)
        </button>
      </div>
      <table className="w-full text-xs">
        <tbody>
          {ids.map((id) => {
            const o = porId.get(id);
            if (!o) return null;
            return (
              <tr key={id} className="border-t border-slate-100">
                <td className="w-24 px-1 py-1">
                  <label className="inline-flex items-center gap-1">
                    <input type="radio" checked={destino === id} onChange={() => { setDestino(id); setMarcadas(marcadas.filter((x) => x !== id)); }} />
                    conservar
                  </label>
                </td>
                <td className="w-28 px-1 py-1">
                  <label className="inline-flex items-center gap-1">
                    <input type="checkbox" disabled={destino === id} checked={marcadas.includes(id)} onChange={(e) => setMarcadas(e.target.checked ? [...marcadas, id] : marcadas.filter((x) => x !== id))} />
                    es la misma
                  </label>
                </td>
                <td className="px-1 py-1">
                  <FilaObra o={o} alias={aliasDe.get(id)} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <button type="button" disabled={marcadas.length === 0 || ocupado} onClick={() => onFusionar(destino, marcadas)} className="mt-2 rounded bg-slate-900 px-3 py-1 text-xs text-white disabled:opacity-40">
        Fusionar {marcadas.length || ""} en "{porId.get(destino)?.nombre ?? ""}"
      </button>
    </div>
  );
}

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../lib/supabase";

// Orden de venta ligada a su obra activa (7-dic-2026, Mario: "hay que
// vincular la orden de venta con los proyectos activos"). La base la liga
// sola por nombre (ordenes_venta.proyecto_id); aquí se ve y se corrige a mano
// con fn_ov_ligar_proyecto (la sincronización ya no la mueve).

export interface ObraActiva {
  id: string;
  nombre: string;
  empresa_id: string;
  empresa: string;
  cliente: string | null;
}

export function useObrasActivasOv(habilitado = true) {
  return useQuery({
    queryKey: ["obras-activas-ov"],
    enabled: habilitado,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fn_obras_activas_ov");
      if (error) throw error;
      return (data ?? []) as ObraActiva[];
    },
  });
}

const sinAcentos = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

/** Obras activas que empatan con el texto, primero las de la empresa. */
export function obrasParaOv(obras: ObraActiva[], empresaId: string, texto: string, limite = 15): ObraActiva[] {
  const ps = sinAcentos(texto).split(/\s+/).filter(Boolean);
  return obras
    .filter((o) => ps.every((p) => sinAcentos(`${o.nombre} ${o.cliente ?? ""}`).includes(p)))
    .sort((a, b) => Number(b.empresa_id === empresaId) - Number(a.empresa_id === empresaId) || a.nombre.localeCompare(b.nombre, "es"))
    .slice(0, limite);
}

export function esObraActiva(obras: ObraActiva[], texto: string): boolean {
  const t = sinAcentos(texto);
  return !!t && obras.some((o) => sinAcentos(o.nombre) === t);
}

/** Celda de la lista de OV: la obra ligada y "ligar / cambiar". */
export function CeldaObraOv({
  ovId,
  empresaId,
  proyectoTexto,
  proyectoId,
  puede,
}: {
  ovId: string;
  empresaId: string;
  proyectoTexto: string | null;
  proyectoId: string | null;
  puede: boolean;
}) {
  const qc = useQueryClient();
  const [abierto, setAbierto] = useState(false);
  const [buscar, setBuscar] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const obras = useObrasActivasOv(true);
  const ligada = useMemo(() => (obras.data ?? []).find((o) => o.id === proyectoId) ?? null, [obras.data, proyectoId]);
  const opciones = obrasParaOv(obras.data ?? [], empresaId, buscar);

  async function ligar(id: string | null) {
    setGuardando(true);
    setError(null);
    const { error: e } = await supabase.rpc("fn_ov_ligar_proyecto", { p_ov: ovId, p_proyecto: id });
    setGuardando(false);
    if (e) {
      setError(e.message);
      return;
    }
    setAbierto(false);
    qc.invalidateQueries({ queryKey: ["ordenes-ia"] });
    qc.invalidateQueries({ queryKey: ["fisico-financiero"] });
  }

  return (
    <div className="text-xs">
      {ligada ? (
        <span className="text-slate-700" title="Ligada a la obra activa">
          ✓ {ligada.nombre}
        </span>
      ) : proyectoId ? (
        <span className="text-slate-500" title="La obra ligada está inactiva o es privada">
          {proyectoTexto ?? "obra"} <span className="text-amber-700">(obra inactiva)</span>
        </span>
      ) : (
        <span className="text-amber-700" title="No está ligada a ninguna obra">
          {proyectoTexto ? `${proyectoTexto} · ` : ""}sin obra
        </span>
      )}
      {puede && (
        <button type="button" className="ml-1 text-sky-700 underline" onClick={() => setAbierto(!abierto)}>
          {ligada || proyectoId ? "cambiar" : "ligar"}
        </button>
      )}
      {abierto && (
        <div className="mt-1 w-72 rounded border border-slate-200 bg-white p-2 shadow">
          <input autoFocus value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Busca la obra activa" className="w-full rounded border border-slate-300 px-2 py-1" />
          <ul className="mt-1 max-h-48 overflow-y-auto">
            {opciones.map((o) => (
              <li key={o.id}>
                <button type="button" disabled={guardando} onClick={() => ligar(o.id)} className="w-full rounded px-1 py-0.5 text-left hover:bg-slate-100">
                  {o.nombre} <span className="text-slate-400">· {o.empresa}</span>
                </button>
              </li>
            ))}
            {opciones.length === 0 && <li className="px-1 text-slate-400">Sin obras activas con ese nombre.</li>}
          </ul>
          <button type="button" disabled={guardando} onClick={() => ligar(null)} className="mt-1 text-slate-500 underline">
            No es de ninguna obra
          </button>
          {error && <p className="mt-1 text-red-700">{error}</p>}
        </div>
      )}
    </div>
  );
}

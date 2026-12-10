import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase, urlFuncion } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { errorDeFuncion } from "../../lib/funciones";
import { prepararArchivo } from "../../lib/comprimirArchivo";
import { rutaVerArchivo } from "../../lib/verArchivo";
import { ACEPTA_ADJUNTO, adjuntosDe, esImagenAdjunto, puedeQuitarAdjunto, revisarAdjunto, textoTamano, type AdjuntoRequisicion } from "../../lib/adjuntosRequisicion";

/** Referencias visuales (fotos, fichas técnicas, planos) de una requisición:
 * de toda la requisición o de un renglón, para que almacén compre exactamente
 * lo que se pidió (Mario, 10-dic-2026). Edge `requisiciones-adjuntos`. */

export function useAdjuntosRequisicion(requisicionId: string) {
  return useQuery({
    queryKey: ["requisicion-adjuntos", requisicionId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("requisicion_adjuntos")
        .select("id, requisicion_id, linea_id, nombre_original, tipo_mime, tamano, nota, subido_por, subido_por_nombre, created_at")
        .eq("requisicion_id", requisicionId)
        .order("created_at");
      if (error) throw error;
      return (data ?? []) as AdjuntoRequisicion[];
    },
  });
}

/** Sube varios archivos a una requisición (comprimidos antes). Devuelve los errores por archivo. */
export async function subirAdjuntosRequisicion(requisicionId: string, archivos: File[], lineaId: string | null = null, nota = ""): Promise<string[]> {
  const errores: string[] = [];
  const { data: sesion } = await supabase.auth.getSession();
  for (const archivo of archivos) {
    const motivo = revisarAdjunto(archivo);
    if (motivo) {
      errores.push(motivo);
      continue;
    }
    try {
      const listo = await prepararArchivo(archivo);
      const fd = new FormData();
      fd.append("requisicionId", requisicionId);
      if (lineaId) fd.append("lineaId", lineaId);
      if (nota.trim()) fd.append("nota", nota.trim());
      fd.append("file", listo, listo.name);
      const r = await fetch(urlFuncion("requisiciones-adjuntos"), { method: "POST", headers: { Authorization: `Bearer ${sesion.session?.access_token}` }, body: fd });
      if (!r.ok) {
        const json = await r.json().catch(() => null);
        errores.push(`${archivo.name}: ${(await errorDeFuncion(r, json)).message}`);
      }
    } catch (e) {
      errores.push(`${archivo.name}: ${(e as Error).message}`);
    }
  }
  return errores;
}

function Miniatura({ adjunto }: { adjunto: AdjuntoRequisicion }) {
  const imagen = esImagenAdjunto(adjunto);
  const { data: url } = useQuery({
    queryKey: ["requisicion-adjunto-url", adjunto.id],
    enabled: imagen,
    staleTime: 45_000,
    queryFn: async () => {
      const { data: sesion } = await supabase.auth.getSession();
      const r = await fetch(urlFuncion(`requisiciones-adjuntos?id=${encodeURIComponent(adjunto.id)}`), { headers: { Authorization: `Bearer ${sesion.session?.access_token}` } });
      if (!r.ok) return null;
      const json = (await r.json()) as { url?: string };
      return json.url ?? null;
    },
  });
  if (imagen && url) return <img src={url} alt={adjunto.nombre_original} className="h-16 w-16 rounded border border-slate-200 object-cover" />;
  const ext = adjunto.nombre_original.split(".").pop()?.toUpperCase() ?? "";
  return <span className="flex h-16 w-16 items-center justify-center rounded border border-slate-200 bg-white text-[10px] font-semibold text-slate-500">{imagen ? "…" : ext.slice(0, 4) || "DOC"}</span>;
}

interface Props {
  requisicionId: string;
  /** Renglones activos para elegir a cuál se refiere el archivo. */
  lineas: { id: string; texto: string }[];
}

export function AdjuntosRequisicion({ requisicionId, lineas }: Props) {
  const { perfil, soloConsulta } = useAuth();
  const queryClient = useQueryClient();
  const { data: adjuntos = [], isLoading } = useAdjuntosRequisicion(requisicionId);
  const inputRef = useRef<HTMLInputElement>(null);
  const [lineaId, setLineaId] = useState<string>("");
  const [nota, setNota] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);

  function refrescar() {
    queryClient.invalidateQueries({ queryKey: ["requisicion-adjuntos", requisicionId] });
    queryClient.invalidateQueries({ queryKey: ["requisicion-adjuntos-conteo"] });
  }

  async function subir(lista: FileList | null) {
    if (!lista || lista.length === 0) return;
    setAviso(null);
    setOcupado(true);
    try {
      const errores = await subirAdjuntosRequisicion(requisicionId, Array.from(lista), lineaId || null, nota);
      if (errores.length) setAviso(errores.join(" · "));
      else setNota("");
      refrescar();
    } finally {
      setOcupado(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function quitar(a: AdjuntoRequisicion) {
    if (!window.confirm(`¿Quitar "${a.nombre_original}"?`)) return;
    setAviso(null);
    const { data: sesion } = await supabase.auth.getSession();
    const r = await fetch(urlFuncion("requisiciones-adjuntos"), {
      method: "DELETE",
      headers: { Authorization: `Bearer ${sesion.session?.access_token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ id: a.id }),
    });
    if (!r.ok) {
      const json = await r.json().catch(() => null);
      setAviso((await errorDeFuncion(r, json)).message);
    }
    refrescar();
  }

  const textoLinea = new Map(lineas.map((l) => [l.id, l.texto]));
  const grupos: { titulo: string; lista: AdjuntoRequisicion[] }[] = [
    { titulo: "De toda la requisición", lista: adjuntosDe(adjuntos, null) },
    ...lineas.map((l) => ({ titulo: l.texto, lista: adjuntosDe(adjuntos, l.id) })),
    // Renglones que ya no están activos (cancelados) pero tienen archivos.
    ...[...new Set(adjuntos.map((a) => a.linea_id).filter((x): x is string => !!x && !textoLinea.has(x)))].map((id) => ({ titulo: "Renglón cancelado", lista: adjuntosDe(adjuntos, id) })),
  ].filter((g) => g.lista.length > 0);

  return (
    <div id={`referencias-${requisicionId}`} className="mb-2 rounded border border-slate-200 bg-white px-3 py-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-semibold text-slate-800">📎 Referencias visuales ({adjuntos.length})</span>
        <span className="text-slate-500">Foto, ficha técnica o plano del material para que se compre exactamente lo que se pide.</span>
      </div>

      {isLoading ? (
        <p className="mt-1 text-xs text-slate-400">Cargando…</p>
      ) : grupos.length === 0 ? (
        <p className="mt-1 text-xs text-slate-400">Sin referencias todavía.</p>
      ) : (
        <div className="mt-2 space-y-2">
          {grupos.map((g) => (
            <div key={g.titulo}>
              <p className="text-[11px] font-medium text-slate-500">{g.titulo}</p>
              <ul className="mt-1 flex flex-wrap gap-2">
                {g.lista.map((a) => (
                  <li key={a.id} className="flex w-56 gap-2 rounded border border-slate-100 bg-slate-50 p-1.5 text-[11px]">
                    <a href={rutaVerArchivo("requisicion", a.id)} target="_blank" rel="noreferrer" title="Ver en grande">
                      <Miniatura adjunto={a} />
                    </a>
                    <div className="min-w-0 flex-1">
                      <a href={rutaVerArchivo("requisicion", a.id)} target="_blank" rel="noreferrer" className="block truncate font-medium text-sky-700 underline" title={a.nombre_original}>
                        {a.nombre_original}
                      </a>
                      {a.nota && <p className="line-clamp-2 text-slate-700">{a.nota}</p>}
                      <p className="text-slate-400">
                        {a.subido_por_nombre ?? ""} · {new Date(a.created_at).toLocaleDateString("es-MX")} {textoTamano(a.tamano)}
                      </p>
                      <span className="flex gap-2">
                        <a href={rutaVerArchivo("requisicion", a.id, { descargar: a.nombre_original })} target="_blank" rel="noreferrer" className="text-slate-500 underline">
                          descargar
                        </a>
                        {!soloConsulta && puedeQuitarAdjunto(a, perfil?.id, perfil?.rol) && (
                          <button type="button" onClick={() => quitar(a)} className="text-red-600 underline">
                            quitar
                          </button>
                        )}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {!soloConsulta && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
          <select value={lineaId} onChange={(e) => setLineaId(e.target.value)} className="max-w-[16rem] rounded border border-slate-300 px-2 py-1" aria-label="A qué se refiere">
            <option value="">Para toda la requisición</option>
            {lineas.map((l) => (
              <option key={l.id} value={l.id}>
                Renglón: {l.texto}
              </option>
            ))}
          </select>
          <input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Nota (marca, medida, color…) opcional" className="min-w-[12rem] flex-1 rounded border border-slate-300 px-2 py-1" />
          <button type="button" onClick={() => inputRef.current?.click()} disabled={ocupado} className="rounded bg-sky-700 px-2.5 py-1 font-medium text-white disabled:opacity-50">
            {ocupado ? "Subiendo…" : "📎 Adjuntar foto o documento"}
          </button>
          <input ref={inputRef} type="file" multiple accept={ACEPTA_ADJUNTO} className="hidden" onChange={(e) => subir(e.target.files)} />
        </div>
      )}
      {aviso && <p className="mt-1 text-xs text-red-600">{aviso}</p>}
    </div>
  );
}

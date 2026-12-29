import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../lib/supabase";

/** OV facturada por fuera (29-dic-2026, Mario): excepciones que se facturan
 * fuera del sistema; con la marca puesta no se ofrece "Facturar" y la base
 * no abre el timbrado (fn_ov_para_facturar). */
export interface OvFacturadaFuera {
  id: string;
  facturada_fuera_en: string;
  facturada_fuera_por_nombre: string | null;
  facturada_fuera_folio: string | null;
  facturada_fuera_nota: string | null;
}

export function useOvFacturadasFuera(activo: boolean) {
  return useQuery({
    queryKey: ["ordenes-ia", "ov-facturadas-fuera"],
    enabled: activo,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("ordenes_venta")
        .select("id, facturada_fuera_en, facturada_fuera_por_nombre, facturada_fuera_folio, facturada_fuera_nota")
        .not("facturada_fuera_en", "is", null);
      if (error) throw error;
      return new Map(((data ?? []) as OvFacturadaFuera[]).map((x) => [x.id, x]));
    },
  });
}

const fecha = (s: string) => new Date(s).toLocaleDateString("es-MX", { timeZone: "America/Mexico_City" });

export function textoFacturadaFuera(m: OvFacturadaFuera): string {
  return ["Facturada por fuera", m.facturada_fuera_folio, m.facturada_fuera_nota, `marcó ${m.facturada_fuera_por_nombre ?? "—"} el ${fecha(m.facturada_fuera_en)}`]
    .filter(Boolean)
    .join(" · ");
}

export function BotonFacturadaFuera({ ovId, folioOv, marca, puede }: { ovId: string; folioOv: string; marca: OvFacturadaFuera | undefined; puede: boolean }) {
  const qc = useQueryClient();
  const [abierto, setAbierto] = useState(false);
  const [folio, setFolio] = useState("");
  const [nota, setNota] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function refrescar() {
    await qc.invalidateQueries({ queryKey: ["ordenes-ia"] });
  }

  async function quitar() {
    const motivo = window.prompt(`¿Por qué se quita la marca de facturada por fuera de la ${folioOv}?`);
    if (motivo == null) return;
    const { error: e } = await supabase.rpc("fn_ov_quitar_facturada_fuera", { p_ov: ovId, p_motivo: motivo });
    if (e) window.alert(e.message);
    else await refrescar();
  }

  async function guardar(ev: React.FormEvent) {
    ev.preventDefault();
    setGuardando(true);
    setError(null);
    const { error: e } = await supabase.rpc("fn_ov_marcar_facturada_fuera", { p_ov: ovId, p_folio: folio, p_nota: nota || null });
    setGuardando(false);
    if (e) {
      setError(e.message);
      return;
    }
    setAbierto(false);
    await refrescar();
  }

  if (marca) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 px-2 py-1 text-[11px] text-violet-800" title={textoFacturadaFuera(marca)}>
        Facturada por fuera{marca.facturada_fuera_folio ? ` · ${marca.facturada_fuera_folio}` : ""}
        {puede && (
          <button type="button" onClick={quitar} className="ml-1 underline decoration-dotted" title="Quitar la marca (se pide el motivo)">
            quitar
          </button>
        )}
      </span>
    );
  }
  if (!puede) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setAbierto(true)}
        title="Esta OV ya se facturó fuera del sistema: no se vuelve a timbrar aquí"
        className="rounded border border-violet-300 px-2 py-1 text-xs text-violet-800 hover:bg-violet-50"
      >
        Ya facturada
      </button>
      {abierto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setAbierto(false)}>
          <form data-sin-borrador onSubmit={guardar} onClick={(e) => e.stopPropagation()} className="w-full max-w-md space-y-3 rounded-lg bg-white p-4 text-left shadow-xl">
            <h3 className="text-base font-semibold text-slate-800">Marcar {folioOv} como facturada por fuera</h3>
            <p className="text-xs text-slate-500">Para las excepciones que se facturaron fuera del sistema. Con la marca puesta ya no sale "Facturar" y no se puede timbrar aquí (así no se duplica).</p>
            <label className="block text-sm">
              Folio o UUID de la factura
              <input value={folio} onChange={(e) => setFolio(e.target.value)} autoFocus className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-sm" placeholder="Ej. A-1234 o el UUID" />
            </label>
            <label className="block text-sm">
              Nota (dónde o quién la facturó)
              <input value={nota} onChange={(e) => setNota(e.target.value)} className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-sm" placeholder="Ej. la facturó el contador en el portal del SAT" />
            </label>
            {error && <p className="text-sm text-red-700">{error}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAbierto(false)} className="rounded border border-slate-300 px-3 py-1 text-sm">
                Cancelar
              </button>
              <button type="submit" disabled={guardando || (!folio.trim() && !nota.trim())} className="rounded bg-violet-700 px-3 py-1 text-sm text-white disabled:opacity-50">
                {guardando ? "Guardando…" : "Marcar facturada"}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}

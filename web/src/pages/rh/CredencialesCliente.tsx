import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabase";
import {
  ordenarCredenciales,
  estadoCredencial,
  revisarCredencial,
  textoEstado,
  type CredencialCliente,
  type EstadoCredencial,
} from "../../lib/credencialesCliente";

const campoTexto = "w-full rounded border border-slate-300 px-2 py-1.5 text-sm";
const etiquetaCampo = "mb-1 block text-xs font-medium text-slate-700";

export function hoyMx(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });
}

export const COLOR_ESTADO: Record<EstadoCredencial, string> = {
  vencida: "bg-red-50 text-red-700 border-red-200",
  por_vencer: "bg-amber-50 text-amber-800 border-amber-200",
  vigente: "bg-emerald-50 text-emerald-700 border-emerald-200",
  sin_vencimiento: "bg-slate-50 text-slate-600 border-slate-200",
};

/** Todas las credenciales de clientes que RH puede ver (para la lista de personal). */
export function useCredencialesCliente() {
  return useQuery({
    queryKey: ["rh-credenciales-cliente"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("personal_credenciales_cliente")
        .select("id, personal_id, cliente, tipo, folio, emitida, vence, notas")
        .order("vence", { ascending: true, nullsFirst: false });
      if (error) throw error;
      return data as CredencialCliente[];
    },
  });
}

const TIPOS = ["Credencial de acceso", "Gafete", "Curso de inducción / seguridad", "Permiso de trabajo", "Otro"];

/** Credenciales que dan los clientes a una persona, con su vencimiento. */
export function CredencialesClientePersona({ personalId, puedeEditar }: { personalId: string; puedeEditar: boolean }) {
  const queryClient = useQueryClient();
  const { data: todas, isLoading } = useCredencialesCliente();
  const [editando, setEditando] = useState<CredencialCliente | "nueva" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hoy = hoyMx();
  const propias = ordenarCredenciales((todas ?? []).filter((c) => c.personal_id === personalId));

  const guardar = useMutation({
    mutationFn: async (v: { id: string | null; datos: Omit<CredencialCliente, "id" | "personal_id"> }) => {
      if (v.id) {
        const { data, error } = await supabase.from("personal_credenciales_cliente").update(v.datos).eq("id", v.id).select("id");
        if (error) throw error;
        if (!data?.length) throw new Error("No se pudo guardar (sin permiso).");
      } else {
        const { error } = await supabase.from("personal_credenciales_cliente").insert({ ...v.datos, personal_id: personalId });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      setEditando(null);
      queryClient.invalidateQueries({ queryKey: ["rh-credenciales-cliente"] });
    },
    onError: (e) => setError((e as Error).message),
  });

  const quitar = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("personal_credenciales_cliente").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["rh-credenciales-cliente"] }),
    onError: (e) => setError((e as Error).message),
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);
    const txt = (k: string) => {
      const v = String(fd.get(k) ?? "").trim();
      return v === "" ? null : v;
    };
    const datos = {
      cliente: String(fd.get("cliente") ?? "").trim(),
      tipo: txt("tipo") ?? "Credencial de acceso",
      folio: txt("folio"),
      emitida: txt("emitida"),
      vence: txt("vence"),
      notas: txt("notas"),
    };
    const problema = revisarCredencial(datos);
    if (problema) return setError(problema);
    guardar.mutate({ id: editando && editando !== "nueva" ? editando.id : null, datos });
  }

  const actual = editando && editando !== "nueva" ? editando : null;

  return (
    <section className="rounded border border-slate-200 bg-white p-4">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-800">Credenciales de clientes</h3>
        {puedeEditar && !editando && (
          <button type="button" onClick={() => { setError(null); setEditando("nueva"); }} className="text-xs text-slate-700 underline">
            + Agregar credencial
          </button>
        )}
      </div>
      <p className="mb-2 text-xs text-slate-500">Gafetes o accesos que da el cliente (VW, Audi, BBVA…). Ámbar: vence en 30 días o menos. Rojo: vencida.</p>

      {editando && (
        <form key={actual?.id ?? "nueva"} onSubmit={onSubmit} className="mb-3 grid gap-2 rounded border border-slate-200 bg-slate-50 p-3 sm:grid-cols-3" data-sin-borrador>
          <div>
            <label className={etiquetaCampo}>Cliente *</label>
            <input name="cliente" required defaultValue={actual?.cliente ?? ""} list="clientes-credencial" placeholder="VW, Audi, BBVA…" className={campoTexto} />
            <datalist id="clientes-credencial">
              {["Volkswagen", "Audi", "BBVA", "Abarrotes Neto"].map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
          <div>
            <label className={etiquetaCampo}>Tipo</label>
            <input name="tipo" defaultValue={actual?.tipo ?? "Credencial de acceso"} list="tipos-credencial" className={campoTexto} />
            <datalist id="tipos-credencial">
              {TIPOS.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </div>
          <div>
            <label className={etiquetaCampo}>Folio / número</label>
            <input name="folio" defaultValue={actual?.folio ?? ""} className={campoTexto} />
          </div>
          <div>
            <label className={etiquetaCampo}>Emitida</label>
            <input type="date" name="emitida" defaultValue={actual?.emitida ?? ""} className={campoTexto} />
          </div>
          <div>
            <label className={etiquetaCampo}>Vence</label>
            <input type="date" name="vence" defaultValue={actual?.vence ?? ""} className={campoTexto} />
          </div>
          <div>
            <label className={etiquetaCampo}>Notas</label>
            <input name="notas" defaultValue={actual?.notas ?? ""} className={campoTexto} />
          </div>
          {error && <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-3">{error}</p>}
          <div className="flex gap-2 sm:col-span-3">
            <button disabled={guardar.isPending} className="rounded bg-slate-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
              {guardar.isPending ? "Guardando…" : "Guardar"}
            </button>
            <button type="button" onClick={() => setEditando(null)} className="rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-700">
              Cancelar
            </button>
          </div>
        </form>
      )}

      {isLoading && <p className="text-sm text-slate-400">Cargando…</p>}
      {!isLoading && propias.length === 0 && <p className="text-sm text-slate-400">Sin credenciales de clientes registradas.</p>}
      <ul className="space-y-1.5">
        {propias.map((c) => {
          const estado = estadoCredencial(c.vence, hoy);
          return (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>
                <span className="font-medium text-slate-900">{c.cliente}</span>
                <span className="text-slate-500">
                  {" "}
                  · {c.tipo}
                  {c.folio ? ` · folio ${c.folio}` : ""}
                  {c.vence ? ` · vence ${c.vence}` : ""}
                  {c.notas ? ` · ${c.notas}` : ""}
                </span>
              </span>
              <span className="flex items-center gap-2">
                <span className={`rounded border px-1.5 py-0.5 text-[11px] font-medium ${COLOR_ESTADO[estado]}`}>{textoEstado(c.vence, hoy)}</span>
                {puedeEditar && (
                  <>
                    <button type="button" onClick={() => { setError(null); setEditando(c); }} className="text-xs text-slate-600 underline">
                      editar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm(`¿Quitar la credencial de ${c.cliente}?`)) quitar.mutate(c.id);
                      }}
                      className="text-xs text-red-700 underline"
                    >
                      quitar
                    </button>
                  </>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {!editando && error && <p className="mt-2 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
    </section>
  );
}

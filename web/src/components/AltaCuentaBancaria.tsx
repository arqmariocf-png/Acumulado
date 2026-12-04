import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "../lib/supabase";
import { BANCOS_CON_LECTOR, nombreBanco, revisarCuentaNueva, tieneLector, type CuentaExistente } from "../lib/cuentasBancarias";

/** "+ Dar de alta una cuenta" pegado al selector de cuenta de Carga de
 * archivos (4-dic-2026, Mario: "permite a Delia que pueda dar de alta cuentas
 * y bancos"). Guarda en cuentas_bancarias (RLS: corporativo, empresa y admin
 * en su alcance). */
export function AltaCuentaBancaria({ empresaId, existentes, onCreada }: { empresaId: string; existentes: CuentaExistente[]; onCreada: (id: string) => void }) {
  const queryClient = useQueryClient();
  const [abierto, setAbierto] = useState(false);
  const [banco, setBanco] = useState<string>("BBVA");
  const [otro, setOtro] = useState("");
  const [ultimos4, setUltimos4] = useState("");
  const [alias, setAlias] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const bancoFinal = banco === "otro" ? nombreBanco(otro) : banco;

  async function guardar() {
    const problema = revisarCuentaNueva({ banco: bancoFinal, ultimos4, alias }, existentes);
    if (problema) {
      setError(problema);
      return;
    }
    setGuardando(true);
    setError(null);
    const { data, error: err } = await supabase
      .from("cuentas_bancarias")
      .insert({ empresa_id: empresaId, banco: bancoFinal, ultimos_4: ultimos4.trim(), alias: alias.trim() || null, activo: true })
      .select("id")
      .single();
    setGuardando(false);
    if (err) {
      setError(err.message.includes("row-level security") ? "Tu cuenta no puede dar de alta cuentas en esta empresa." : err.message);
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ["cuentas", empresaId] });
    setAbierto(false);
    setUltimos4("");
    setAlias("");
    setOtro("");
    onCreada(data.id as string);
  }

  if (!abierto) {
    return (
      <button type="button" onClick={() => setAbierto(true)} className="mt-1 text-xs text-sky-700 underline">
        + Dar de alta una cuenta o un banco nuevo
      </button>
    );
  }

  return (
    <div
      className="mt-2 space-y-2 rounded border border-sky-200 bg-sky-50 p-2 text-sm"
      data-sin-borrador
      onKeyDown={(e) => {
        // Está dentro del formulario de carga: Enter no debe subir el archivo.
        if (e.key === "Enter") {
          e.preventDefault();
          void guardar();
        }
      }}
    >
      <div className="flex flex-wrap gap-2">
        <label className="flex flex-col text-xs text-slate-600">
          Banco
          <select value={banco} onChange={(e) => setBanco(e.target.value)} className="rounded border border-slate-300 px-2 py-1 text-sm">
            {BANCOS_CON_LECTOR.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
            <option value="otro">Otro banco…</option>
          </select>
        </label>
        {banco === "otro" && (
          <label className="flex flex-col text-xs text-slate-600">
            Nombre del banco
            <input value={otro} onChange={(e) => setOtro(e.target.value)} placeholder="Banregio, Afirme…" className="w-36 rounded border border-slate-300 px-2 py-1 text-sm" />
          </label>
        )}
        <label className="flex flex-col text-xs text-slate-600">
          Terminación
          <input value={ultimos4} onChange={(e) => setUltimos4(e.target.value.replace(/\D/g, "").slice(0, 4))} inputMode="numeric" placeholder="5403" className="w-20 rounded border border-slate-300 px-2 py-1 text-sm" />
        </label>
        <label className="flex flex-col text-xs text-slate-600">
          Alias (opcional)
          <input value={alias} onChange={(e) => setAlias(e.target.value)} placeholder="Nómina, inversión…" className="w-36 rounded border border-slate-300 px-2 py-1 text-sm" />
        </label>
      </div>
      {banco === "otro" && otro.trim() && !tieneLector(otro) && (
        <p className="text-xs text-amber-800">
          Para {nombreBanco(otro)} todavía no hay lector de PDF: súbelo de todos modos; el archivo queda guardado y se avisa para agregar el formato.
        </p>
      )}
      {error && <p className="text-xs text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={guardar} disabled={guardando} className="rounded bg-sky-700 px-3 py-1 text-xs font-medium text-white disabled:opacity-50">
          {guardando ? "Guardando…" : "Guardar cuenta"}
        </button>
        <button type="button" onClick={() => setAbierto(false)} className="text-xs text-slate-600 underline">
          Cancelar
        </button>
      </div>
    </div>
  );
}

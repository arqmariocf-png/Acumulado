import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { esRh } from "../../lib/modulos";
import { abrirParaImprimir, abrirVentanaImpresion } from "../../lib/imprimir";
import { descargarCsv } from "../../lib/descargarArchivo";
import {
  ESTADO_TEXTO,
  SITUACIONES,
  aprobableEnBloque,
  csvNominaChecador,
  filtrarPersonas,
  htmlNominaChecador,
  montoFinal,
  montoSugerido,
  notaSugerida,
  ordenarPersonas,
  programada,
  resumenNomina,
  situacion,
  type EstadoRevision,
  type OrigenNomina,
  type PersonaNomina,
  type Situacion,
} from "../../lib/nominaChecador";

// Nómina del backoffice contra el checador (30-nov-2026, Mario: "vincular
// esta nómina con el pago vinculado a su checador"). RH revisa cada periodo
// persona por persona (aprobar, ajustar con nota, observar); dirección
// programa a pago lo aprobado (un pago por empresa y forma de pago).

interface Periodo { fin: string; inicio: string; personas: number; total: number; revisadas: number; programadas: number }
interface Cruce { origen: OrigenNomina; inicio: string | null; fin: string; personas: PersonaNomina[] }
interface Expediente { id: string; nombre: string; puesto: string | null }

const dinero = (x: number | null | undefined) => (x == null ? "—" : `$${Number(x).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const fechaCorta = (f: string | null) => (f ? new Date(f + "T12:00:00").toLocaleDateString("es-MX", { day: "numeric", month: "short" }) : "—");
const errorTexto = (e: unknown) => (e && typeof e === "object" && "message" in e ? String((e as { message: string }).message) : String(e));
const COLOR: Record<string, string> = { verde: "bg-green-100 text-green-800", ambar: "bg-amber-100 text-amber-800", rojo: "bg-red-100 text-red-800", gris: "bg-gray-100 text-gray-700" };

export function NominaChecador() {
  const { perfil } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const origen: OrigenNomina = params.get("origen") === "nomina_quincenal" ? "nomina_quincenal" : "nomina_semanal";
  const finParam = params.get("fin");
  const [texto, setTexto] = useState("");
  const [filtro, setFiltro] = useState<Situacion | "todas" | "pendientes" | "revisadas">("todas");
  const [editando, setEditando] = useState<{ id: string; estado: EstadoRevision; monto: string; nota: string } | null>(null);
  const [ligando, setLigando] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [fechaPago, setFechaPago] = useState("");

  const revisa = !!perfil && (esRh(perfil) || perfil.rol === "admin");
  const programa = !!perfil && (perfil.rol === "direccion" || perfil.rol === "admin");

  const periodos = useQuery({
    queryKey: ["nomina-periodos", origen],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fn_nomina_periodos", { p_origen: origen });
      if (error) throw error;
      return (data ?? []) as Periodo[];
    },
  });
  const fin = finParam ?? periodos.data?.[0]?.fin ?? null;

  const cruce = useQuery({
    queryKey: ["nomina-checador", origen, fin],
    enabled: !!fin,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fn_nomina_checador", { p_origen: origen, p_fin: fin });
      if (error) throw error;
      return data as Cruce | null;
    },
  });

  const expedientes = useQuery({
    queryKey: ["nomina-expedientes"],
    enabled: revisa,
    queryFn: async () => {
      const { data, error } = await supabase.from("personal").select("id, nombre, puesto").eq("activo", true).order("nombre");
      if (error) throw error;
      return (data ?? []) as Expediente[];
    },
  });

  const personas = useMemo(() => cruce.data?.personas ?? [], [cruce.data]);
  const resumen = useMemo(() => resumenNomina(personas), [personas]);
  const visibles = useMemo(() => ordenarPersonas(filtrarPersonas(personas, texto, filtro)), [personas, texto, filtro]);
  const enBloque = useMemo(() => personas.filter(aprobableEnBloque), [personas]);

  const refrescar = () => {
    qc.invalidateQueries({ queryKey: ["nomina-checador"] });
    qc.invalidateQueries({ queryKey: ["nomina-periodos"] });
  };

  async function correr(fn: () => Promise<string>) {
    setOcupado(true);
    setMsg(null);
    try {
      setMsg({ ok: true, texto: await fn() });
      refrescar();
    } catch (e) {
      setMsg({ ok: false, texto: errorTexto(e) });
    } finally {
      setOcupado(false);
    }
  }

  const revisar = (items: { backoffice_id: string; estado: EstadoRevision; monto?: number | null; nota?: string | null }[]) =>
    correr(async () => {
      const { data, error } = await supabase.rpc("fn_nomina_revisar", { p_origen: origen, p_fin: fin, p_items: items });
      if (error) throw error;
      setEditando(null);
      return `${data ?? items.length} persona(s) revisada(s).`;
    });

  const quitar = (p: PersonaNomina) =>
    correr(async () => {
      const { error } = await supabase.rpc("fn_nomina_revision_quitar", { p_origen: origen, p_fin: fin, p_backoffice_id: p.backoffice_id });
      if (error) throw error;
      return `Se quitó la revisión de ${p.empleado}.`;
    });

  const ligar = (p: PersonaNomina, personalId: string) =>
    correr(async () => {
      const { error } = await supabase.rpc("fn_nomina_ligar_expediente", { p_backoffice_id: p.backoffice_id, p_personal: personalId });
      if (error) throw error;
      setLigando(null);
      return `${p.empleado} quedó ligado a su expediente.`;
    });

  const cambiarNoCheca = (p: PersonaNomina) =>
    correr(async () => {
      if (!p.personal_id) throw new Error("Primero liga a la persona con su expediente.");
      let motivo: string | null = null;
      if (!p.no_checa) {
        motivo = window.prompt(`¿Por qué ${p.empleado} no checa? (p. ej. trabaja en campo, directivo, medio tiempo)`)?.trim() ?? null;
        if (!motivo) throw new Error("Escribe el motivo para marcarlo como exento.");
      }
      const { error } = await supabase.from("personal").update({ no_checa: !p.no_checa, no_checa_motivo: motivo }).eq("id", p.personal_id);
      if (error) throw error;
      return p.no_checa ? `${p.empleado} vuelve a contar contra el checador.` : `${p.empleado} quedó como exento: no checa.`;
    });

  const programar = () =>
    correr(async () => {
      if (!window.confirm(`Se programan a pago ${resumen.porProgramar} persona(s) aprobadas, un pago por empresa y forma de pago. No programes esta nómina también a mano. ¿Seguir?`)) return "Sin cambios.";
      const { data, error } = await supabase.rpc("fn_nomina_programar", { p_origen: origen, p_fin: fin, p_fecha: fechaPago || null });
      if (error) throw error;
      const pagos = (data ?? []) as { empresa: string; metodo: string; monto: number; personas: number }[];
      qc.invalidateQueries({ queryKey: ["pagos-programados"] });
      return pagos.length ? `Programado: ${pagos.map((x) => `${x.empresa} ${x.metodo} ${dinero(x.monto)} (${x.personas})`).join(" · ")}` : "No había nada aprobado por programar.";
    });

  const imprimir = () => {
    if (!cruce.data) return;
    const v = abrirVentanaImpresion();
    abrirParaImprimir(htmlNominaChecador(ordenarPersonas(personas), { origen, inicio: cruce.data.inicio, fin: cruce.data.fin }), v);
  };

  const cambiarParam = (k: string, v: string | null) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    if (k === "origen") p.delete("fin");
    setParams(p, { replace: true });
  };

  return (
    <div className="space-y-4 p-4">
      <div>
        <h1 className="text-xl font-semibold">Nómina contra checador</h1>
        <p className="text-sm text-gray-600">
          La nómina del backoffice, persona por persona, contra sus marcas del checador. RH aprueba, ajusta (con nota) u observa; nada se descuenta solo.
          Dirección programa a pago lo aprobado. Las faltas y retardos usan la jornada de cada quien (sin perfil: la base, lun–sáb 08:00).
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <div className="flex rounded border">
          {(["nomina_semanal", "nomina_quincenal"] as OrigenNomina[]).map((o) => (
            <button key={o} className={`px-3 py-1.5 text-sm ${origen === o ? "bg-indigo-600 text-white" : ""}`} onClick={() => cambiarParam("origen", o)}>
              {o === "nomina_semanal" ? "Semanal" : "Quincenal"}
            </button>
          ))}
        </div>
        <label className="text-sm">
          Periodo{" "}
          <select className="rounded border px-2 py-1.5" value={fin ?? ""} onChange={(e) => cambiarParam("fin", e.target.value)}>
            {(periodos.data ?? []).map((p) => (
              <option key={p.fin} value={p.fin}>
                {fechaCorta(p.inicio)} al {fechaCorta(p.fin)} · {p.personas} personas · {dinero(p.total)}
                {p.programadas ? " · programada" : p.revisadas ? ` · ${p.revisadas} revisadas` : ""}
              </option>
            ))}
          </select>
        </label>
        <button className="rounded border px-3 py-1.5 text-sm" onClick={imprimir} disabled={!personas.length}>Imprimir</button>
        <button className="rounded border px-3 py-1.5 text-sm" disabled={!personas.length}
          onClick={() => cruce.data && descargarCsv(`Nomina vs checador ${cruce.data.fin}.csv`, csvNominaChecador(ordenarPersonas(personas), cruce.data))}>
          Descargar Excel
        </button>
      </div>

      {(periodos.error || cruce.error) && <div className="rounded bg-red-50 p-2 text-sm text-red-700">{errorTexto(periodos.error ?? cruce.error)}</div>}
      {msg && <div className={`rounded p-2 text-sm ${msg.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-700"}`}>{msg.texto}</div>}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {[
          ["Personas", resumen.personas, () => setFiltro("todas")],
          ["Nómina del backoffice", dinero(resumen.total), () => setFiltro("todas")],
          ["Por revisar", resumen.pendientes, () => setFiltro("pendientes")],
          ["Cobran y no checaron", resumen.porSituacion.sin_marcas, () => setFiltro("sin_marcas")],
          ["Con faltas", resumen.porSituacion.faltas, () => setFiltro("faltas")],
          ["Aprobado", dinero(resumen.aprobado), () => setFiltro("revisadas")],
        ].map(([t, v, f]) => (
          <button key={t as string} className="rounded border p-2 text-left hover:bg-gray-50" onClick={f as () => void} title="ver de dónde sale">
            <div className="text-xs text-gray-500">{t as string}</div>
            <div className="text-lg font-semibold underline decoration-dotted">{v as string}</div>
          </button>
        ))}
      </div>

      {(resumen.porSituacion.sin_expediente > 0 || resumen.porSituacion.sin_cuenta > 0) && (
        <div className="rounded bg-amber-50 p-2 text-sm text-amber-900">
          {resumen.porSituacion.sin_expediente} persona(s) de la nómina no tienen expediente en RH y {resumen.porSituacion.sin_cuenta} no tienen cuenta para checar:
          no se pueden cruzar. Liga cada una con "ligar expediente", dalas de alta en <Link className="underline" to="/rh">RH › Personal</Link> o márcalas como exentas.
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <input className="rounded border px-2 py-1.5 text-sm" placeholder="Buscar persona, empresa, puesto…" value={texto} onChange={(e) => setTexto(e.target.value)} />
        <select className="rounded border px-2 py-1.5 text-sm" value={filtro} onChange={(e) => setFiltro(e.target.value as typeof filtro)}>
          <option value="todas">Todas ({resumen.personas})</option>
          <option value="pendientes">Por revisar ({resumen.pendientes})</option>
          <option value="revisadas">Revisadas ({resumen.revisadas})</option>
          {(Object.keys(SITUACIONES) as Situacion[]).map((s) => (
            <option key={s} value={s}>{SITUACIONES[s].texto} ({resumen.porSituacion[s]})</option>
          ))}
        </select>
        {revisa && enBloque.length > 0 && (
          <button className="rounded bg-green-600 px-3 py-1.5 text-sm text-white disabled:opacity-50" disabled={ocupado}
            onClick={() => revisar(enBloque.map((p) => ({ backoffice_id: p.backoffice_id, estado: "aprobado" as const })))}>
            Aprobar los que cuadran y los exentos ({enBloque.length})
          </button>
        )}
      </div>

      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs text-gray-600">
            <tr>
              <th className="p-2">Persona</th>
              <th className="p-2 text-right">Backoffice</th>
              <th className="p-2 text-right">Días</th>
              <th className="p-2 text-right">Faltas</th>
              <th className="p-2 text-right">Retardos</th>
              <th className="p-2 text-right">Sin salida</th>
              <th className="p-2">Situación</th>
              <th className="p-2">Revisión</th>
            </tr>
          </thead>
          <tbody>
            {cruce.isLoading && <tr><td className="p-3 text-gray-500" colSpan={8}>Cargando…</td></tr>}
            {!cruce.isLoading && !visibles.length && <tr><td className="p-3 text-gray-500" colSpan={8}>Nada que mostrar.</td></tr>}
            {visibles.map((p) => {
              const s = situacion(p);
              const sug = montoSugerido(p);
              const ed = editando?.id === p.backoffice_id ? editando : null;
              const fija = programada(p);
              return (
                <tr key={p.backoffice_id} className="border-b align-top">
                  <td className="p-2">
                    <div className="font-medium">{p.empleado}</div>
                    <div className="text-xs text-gray-500">{[p.empresa, p.puesto].filter(Boolean).join(" · ")}</div>
                    {p.expediente && p.expediente !== p.empleado && <div className="text-xs text-gray-500">expediente: {p.expediente}</div>}
                    {revisa && (
                      <div className="mt-1 flex flex-wrap gap-2 text-xs">
                        <button className="text-indigo-700 underline" onClick={() => setLigando(ligando === p.backoffice_id ? null : p.backoffice_id)}>
                          {p.personal_id ? "cambiar expediente" : "ligar expediente"}
                        </button>
                        {p.personal_id && (
                          <button className="text-indigo-700 underline" disabled={ocupado} onClick={() => cambiarNoCheca(p)}>
                            {p.no_checa ? "sí checa" : "no checa (exento)"}
                          </button>
                        )}
                      </div>
                    )}
                    {ligando === p.backoffice_id && (
                      <select className="mt-1 w-full rounded border px-1 py-1 text-xs" defaultValue="" onChange={(e) => e.target.value && ligar(p, e.target.value)}>
                        <option value="">Elige su expediente…</option>
                        {(expedientes.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.nombre}{x.puesto ? ` · ${x.puesto}` : ""}</option>)}
                      </select>
                    )}
                  </td>
                  <td className="p-2 text-right whitespace-nowrap">
                    {dinero(p.monto)}
                    {p.efectivo > 0 && <div className="text-xs text-gray-500">efectivo {dinero(p.efectivo)}</div>}
                  </td>
                  <td className="p-2 text-right">{p.checador ? `${p.checador.dias_con_entrada ?? 0}/${p.checador.habiles ?? 0}` : "—"}</td>
                  <td className="p-2 text-right">{p.checador?.faltas ?? "—"}</td>
                  <td className="p-2 text-right">{p.checador?.retardos ?? "—"}</td>
                  <td className="p-2 text-right">{p.checador?.dias_sin_salida ?? "—"}</td>
                  <td className="p-2">
                    <span className={`rounded px-1.5 py-0.5 text-xs ${COLOR[SITUACIONES[s].color]}`}>{SITUACIONES[s].texto}</span>
                    {p.no_checa && p.no_checa_motivo && <div className="text-xs text-gray-500">{p.no_checa_motivo}</div>}
                    {sug != null && <div className="text-xs text-gray-600">con faltas descontadas: {dinero(sug)}</div>}
                    {p.personal_id && p.checador && (
                      <Link className="text-xs text-indigo-700 underline" to={`/rh/tiempos?desde=${cruce.data?.inicio ?? ""}&hasta=${cruce.data?.fin ?? ""}&buscar=${encodeURIComponent(p.expediente ?? p.empleado)}`}>
                        ver sus marcas
                      </Link>
                    )}
                  </td>
                  <td className="p-2 min-w-[220px]">
                    {p.revision && !ed && (
                      <div>
                        <span className="font-medium">{ESTADO_TEXTO[p.revision.estado]}</span>
                        {p.revision.estado !== "observado" && <> · {dinero(montoFinal(p))}</>}
                        {fija && <span className="ml-1 rounded bg-indigo-100 px-1 text-xs text-indigo-800">programada a pago</span>}
                        {p.revision.nota && <div className="text-xs text-gray-600">{p.revision.nota}</div>}
                        <div className="text-xs text-gray-400">{p.revision.revisado_nombre}</div>
                        {revisa && !fija && (
                          <div className="mt-1 flex gap-2 text-xs">
                            <button className="text-indigo-700 underline" onClick={() => setEditando({ id: p.backoffice_id, estado: p.revision!.estado, monto: String(p.revision!.monto_aprobado ?? ""), nota: p.revision!.nota ?? "" })}>cambiar</button>
                            <button className="text-red-700 underline" disabled={ocupado} onClick={() => quitar(p)}>quitar</button>
                          </div>
                        )}
                      </div>
                    )}
                    {!p.revision && !ed && revisa && (
                      <div className="flex flex-wrap gap-1">
                        <button className="rounded bg-green-600 px-2 py-1 text-xs text-white" disabled={ocupado} onClick={() => revisar([{ backoffice_id: p.backoffice_id, estado: "aprobado" }])}>Aprobar</button>
                        <button className="rounded border px-2 py-1 text-xs" onClick={() => setEditando({ id: p.backoffice_id, estado: "ajustado", monto: sug != null ? String(sug) : String(p.monto), nota: notaSugerida(p) })}>Ajustar</button>
                        <button className="rounded border px-2 py-1 text-xs" onClick={() => setEditando({ id: p.backoffice_id, estado: "observado", monto: "", nota: notaSugerida(p) })}>Observar</button>
                      </div>
                    )}
                    {!p.revision && !revisa && <span className="text-xs text-gray-500">por revisar (RH)</span>}
                    {ed && (
                      <div className="space-y-1">
                        <div className="text-xs font-medium">{ed.estado === "ajustado" ? "Ajustar el pago" : "Observar (no se paga hasta resolver)"}</div>
                        {ed.estado === "ajustado" && (
                          <input type="number" step="0.01" className="w-full rounded border px-1 py-1 text-xs" value={ed.monto} onChange={(e) => setEditando({ ...ed, monto: e.target.value })} />
                        )}
                        <textarea className="w-full rounded border px-1 py-1 text-xs" rows={2} placeholder="Por qué" value={ed.nota} onChange={(e) => setEditando({ ...ed, nota: e.target.value })} />
                        <div className="flex gap-1">
                          <button className="rounded bg-indigo-600 px-2 py-1 text-xs text-white" disabled={ocupado}
                            onClick={() => revisar([{ backoffice_id: p.backoffice_id, estado: ed.estado, monto: ed.estado === "ajustado" ? Number(ed.monto) : null, nota: ed.nota }])}>
                            Guardar
                          </button>
                          <button className="rounded border px-2 py-1 text-xs" onClick={() => setEditando(null)}>Cancelar</button>
                        </div>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {resumen.porEmpresa.length > 0 && (
        <div className="rounded border p-3">
          <h2 className="mb-2 font-semibold">Por empresa</h2>
          <table className="text-sm">
            <thead className="text-left text-xs text-gray-500"><tr><th className="pr-4">Empresa</th><th className="pr-4 text-right">Personas</th><th className="pr-4 text-right">Backoffice</th><th className="text-right">Aprobado</th></tr></thead>
            <tbody>
              {resumen.porEmpresa.map((e) => (
                <tr key={e.empresa}><td className="pr-4">{e.empresa}</td><td className="pr-4 text-right">{e.personas}</td><td className="pr-4 text-right">{dinero(e.total)}</td><td className="text-right">{dinero(e.aprobado)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {programa && (
        <div className="rounded border border-indigo-200 bg-indigo-50 p-3 text-sm">
          <h2 className="font-semibold">Programar a pago lo aprobado</h2>
          <p className="text-gray-700">
            {resumen.porProgramar} persona(s) aprobadas o ajustadas sin programar · {resumen.programadas} ya programadas · {resumen.pendientes} sin revisar (no entran) · {resumen.observadas} observadas (no entran).
            Se crea un pago por empresa y forma de pago en <Link className="underline" to="/finanzas/pagos">Programación de pagos</Link>. No la programes también a mano.
          </p>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <label>Fecha de pago <input type="date" className="rounded border px-2 py-1" value={fechaPago} onChange={(e) => setFechaPago(e.target.value)} /></label>
            <button className="rounded bg-indigo-600 px-3 py-1.5 text-white disabled:opacity-50" disabled={ocupado || resumen.porProgramar === 0} onClick={programar}>
              Programar a pago ({resumen.porProgramar})
            </button>
            <span className="text-xs text-gray-500">sin fecha: el último día del periodo</span>
          </div>
        </div>
      )}
    </div>
  );
}

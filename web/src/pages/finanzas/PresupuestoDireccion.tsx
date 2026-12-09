// Pestaña "Presupuesto (Dirección)" de la ficha del contrato (9-dic-2026,
// Mario: "este reporte tiene Laura de la obra, ¿puedes identificar y hacer
// este formato y agregarle mis gráficas?"). Conceptos por bloque (la suma por
// categoría es el presupuesto del avance financiero), textos de la segunda
// hoja y el reporte imprimible con las gráficas del avance.
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabase";
import { abrirParaImprimir, abrirVentanaImpresion } from "../../lib/imprimir";
import { logoDeEmpresa } from "../../lib/logoEmpresaCargar";
import { CATEGORIAS_OBRA, TITULO_CATEGORIA, type CategoriaObra, type ObraAvance, type PresupuestoObra, type RealMes } from "../../lib/avanceFinanciero";
import { avanceFisicoDe, type DatosResumenObra } from "../../lib/resumenObra";
import { filaFisicoFinanciero, montoContratado, type ContratoObra } from "../../lib/fisicoFinanciero";
import { conceptosPegados, dinero, htmlPresupuestoObra, resumenPresupuesto, svgReparto, type ConceptoPresupuesto } from "../../lib/presupuestoObraReporte";

const campo = "w-full rounded border border-slate-300 px-2 py-1.5 text-sm";
const etiqueta = "text-xs text-slate-600";

interface Concepto extends ConceptoPresupuesto {
  id: string;
}
interface Textos {
  reporte_subtitulo: string;
  reporte_condiciones: string;
  reporte_bases: string;
  reporte_puntos: string;
  reporte_firmas: string;
}
const VACIO = { bloque: "", concepto: "", categoria: "materiales" as CategoriaObra, monto: "", iva: "16" };

const EJEMPLO_CONDICIONES = "Cliente: …\nEntrega: …\nForma de pago: 30 % anticipo con fianza · 60 % avances · 10 % al cerrar observaciones\nPena convencional: …\nGarantías: …";

export function PresupuestoDireccion({ contrato, puede }: { contrato: ContratoObra; puede: boolean }) {
  const qc = useQueryClient();
  const [forma, setForma] = useState(VACIO);
  const [editando, setEditando] = useState<string | null>(null);
  const [edicion, setEdicion] = useState(VACIO);
  const [pegado, setPegado] = useState("");
  const [verPegar, setVerPegar] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [textos, setTextos] = useState<Textos | null>(null);
  const [imprimiendo, setImprimiendo] = useState(false);

  const conceptos = useQuery({
    queryKey: ["presupuesto-direccion", contrato.id],
    queryFn: async () => {
      const { data, error: e } = await supabase
        .from("obra_presupuesto_conceptos")
        .select("id, categoria, bloque, concepto, monto, iva_tasa, orden, notas")
        .eq("proyecto_id", contrato.id)
        .order("orden");
      if (e) throw e;
      return (data ?? []).map((c) => ({ ...c, monto: Number(c.monto) || 0, iva_tasa: Number(c.iva_tasa) || 0 })) as Concepto[];
    },
  });
  const textosGuardados = useQuery({
    queryKey: ["presupuesto-direccion", contrato.id, "textos"],
    queryFn: async () => {
      const { data, error: e } = await supabase
        .from("obra_contratos")
        .select("reporte_subtitulo, reporte_condiciones, reporte_bases, reporte_puntos, reporte_firmas")
        .eq("proyecto_id", contrato.id)
        .maybeSingle();
      if (e) throw e;
      const d = (data ?? {}) as Partial<Record<keyof Textos, string | null>>;
      return {
        reporte_subtitulo: d.reporte_subtitulo ?? "",
        reporte_condiciones: d.reporte_condiciones ?? "",
        reporte_bases: d.reporte_bases ?? "",
        reporte_puntos: d.reporte_puntos ?? "",
        reporte_firmas: d.reporte_firmas ?? "",
      } as Textos;
    },
  });
  const t = textos ?? textosGuardados.data ?? null;

  const lista = conceptos.data ?? [];
  const m = montoContratado(contrato);
  const r = useMemo(() => resumenPresupuesto(lista, m.subtotal, contrato.iva_tasa), [lista, m.subtotal, contrato.iva_tasa]);
  const bloques = useMemo(() => [...new Set(lista.map((c) => c.bloque))], [lista]);

  const refrescar = () => {
    qc.invalidateQueries({ queryKey: ["presupuesto-direccion", contrato.id] });
    qc.invalidateQueries({ queryKey: ["avance-financiero"] });
    qc.invalidateQueries({ queryKey: ["fisico-financiero"] });
  };
  const listo = (msg: string | null) => {
    setError(null);
    setAviso(msg);
    refrescar();
  };
  const fallo = (e: unknown) => {
    setAviso(null);
    setError((e as Error).message);
  };
  const fila = (f: typeof VACIO) => {
    const monto = Number(String(f.monto).replace(/[$,\s]/g, ""));
    const iva = Number(String(f.iva).replace(/[%\s]/g, "") || 0);
    if (!f.concepto.trim()) throw new Error("Escribe el concepto.");
    if (!Number.isFinite(monto) || monto < 0) throw new Error("El monto debe ser un número.");
    if (!Number.isFinite(iva) || iva < 0 || iva > 50) throw new Error("El IVA va en % (16, 8 o 0).");
    return { bloque: f.bloque.trim() || TITULO_CATEGORIA[f.categoria], concepto: f.concepto.trim(), categoria: f.categoria, monto, iva_tasa: iva / 100 };
  };

  const agregar = useMutation({
    mutationFn: async () => {
      const orden = Math.max(0, ...lista.map((c) => c.orden)) + 1;
      const { error: e } = await supabase.from("obra_presupuesto_conceptos").insert({ proyecto_id: contrato.id, ...fila(forma), orden });
      if (e) throw e;
    },
    onSuccess: () => {
      setForma((f) => ({ ...VACIO, bloque: f.bloque, categoria: f.categoria, iva: f.iva }));
      listo("Concepto agregado.");
    },
    onError: fallo,
  });
  const guardar = useMutation({
    mutationFn: async (id: string) => {
      const { error: e } = await supabase.from("obra_presupuesto_conceptos").update(fila(edicion)).eq("id", id);
      if (e) throw e;
    },
    onSuccess: () => {
      setEditando(null);
      listo("Guardado.");
    },
    onError: fallo,
  });
  const quitar = useMutation({
    mutationFn: async (id: string) => {
      const { error: e } = await supabase.from("obra_presupuesto_conceptos").delete().eq("id", id);
      if (e) throw e;
    },
    onSuccess: () => listo("Concepto quitado."),
    onError: fallo,
  });
  const mover = useMutation({
    mutationFn: async ({ a, b }: { a: Concepto; b: Concepto }) => {
      const e1 = await supabase.from("obra_presupuesto_conceptos").update({ orden: b.orden }).eq("id", a.id);
      if (e1.error) throw e1.error;
      const e2 = await supabase.from("obra_presupuesto_conceptos").update({ orden: a.orden }).eq("id", b.id);
      if (e2.error) throw e2.error;
    },
    onSuccess: () => listo(null),
    onError: fallo,
  });
  const pegar = useMutation({
    mutationFn: async () => {
      const { conceptos: cs, errores } = conceptosPegados(pegado, Math.max(0, ...lista.map((c) => c.orden)));
      if (errores.length) throw new Error(errores.slice(0, 3).join(" "));
      if (!cs.length) throw new Error("No encontré conceptos en lo pegado.");
      const { error: e } = await supabase.from("obra_presupuesto_conceptos").insert(cs.map((c) => ({ proyecto_id: contrato.id, ...c })));
      if (e) throw e;
      return cs.length;
    },
    onSuccess: (n) => {
      setPegado("");
      setVerPegar(false);
      listo(`${n} conceptos agregados.`);
    },
    onError: fallo,
  });
  const guardarTextos = useMutation({
    mutationFn: async () => {
      if (!t) return;
      if (!contrato.tiene_ficha) throw new Error("Primero guarda la ficha del contrato (pestaña Contrato).");
      const limpio = Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v.trim() || null]));
      const { error: e } = await supabase.from("obra_contratos").update(limpio).eq("proyecto_id", contrato.id);
      if (e) throw e;
    },
    onSuccess: () => {
      setTextos(null);
      listo("Textos del reporte guardados.");
    },
    onError: fallo,
  });

  async function imprimir() {
    const ventana = abrirVentanaImpresion();
    setImprimiendo(true);
    setError(null);
    try {
      const [av, pres, emp] = await Promise.all([
        supabase.rpc("fn_avance_financiero"),
        supabase.from("obra_presupuesto").select("proyecto_id, categoria, monto, mes_inicio, mes_fin, reparto").eq("proyecto_id", contrato.id),
        supabase.from("empresas").select("codigo, nombre, razon_social").eq("id", contrato.empresa_id).maybeSingle(),
      ]);
      if (av.error) throw av.error;
      if (pres.error) throw pres.error;
      type ObraCruda = ObraAvance & { requisiciones?: DatosResumenObra["requisiciones"]; pu?: DatosResumenObra["pu"] };
      const d = (av.data ?? {}) as { obras?: ObraCruda[]; real?: RealMes[] };
      const obra = (d.obras ?? []).find((o) => o.id === contrato.id);
      const real = (d.real ?? []).filter((x) => x.proyecto_id === contrato.id).map((x) => ({ ...x, real: Number(x.real) || 0, pagado: Number(x.pagado) || 0 }));
      const presupuestos = (pres.data ?? []).map((p) => ({ ...p, monto: Number(p.monto) || 0 })) as PresupuestoObra[];
      const fisicoRespaldo = obra ? avanceFisicoDe({ tarjetas: obra.tareas, hechas: obra.hechas, requisiciones: obra.requisiciones ?? [], pu: obra.pu ?? [] }).avanceFisico : null;
      const presupuesto = presupuestos.reduce((s, p) => s + p.monto, 0);
      const gastado = real.reduce((s, x) => s + x.real, 0);
      const pagado = real.reduce((s, x) => s + x.pagado, 0);
      const f = filaFisicoFinanciero({ contrato, fisicoRespaldo, presupuesto, gastado, pagado }, "sin");
      const empresa = emp.data as { codigo: string; nombre: string; razon_social: string | null } | null;
      const logo = await logoDeEmpresa(empresa?.codigo);
      const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });
      const textosR = textosGuardados.data;
      const html = htmlPresupuestoObra({
        obra: contrato.nombre,
        subtitulo: textosR?.reporte_subtitulo || null,
        folio: contrato.folio_contrato,
        fecha: hoy,
        empresa: { nombre: empresa?.nombre ?? contrato.empresa_obra, razon_social: empresa?.razon_social, logo },
        cliente: contrato.cliente_nombre,
        ventaSubtotal: m.subtotal,
        ivaTasa: contrato.iva_tasa,
        conceptos: lista,
        presupuestos,
        real,
        avance: {
          fisico: f.fisicoPct == null ? null : Math.round(f.fisicoPct * 10) / 10,
          estimado: f.estimadoPct,
          cobrado: m.subtotal > 0 ? Math.round((f.cobrado / m.subtotal) * 1000) / 10 : null,
          gastado: f.gastadoPct,
        },
        estimado: f.estimado,
        cobrado: f.cobrado,
        condiciones: textosR?.reporte_condiciones || null,
        bases: textosR?.reporte_bases || null,
        puntos: textosR?.reporte_puntos || null,
        firmas: textosR?.reporte_firmas || null,
        hoyMes: hoy.slice(0, 7),
      });
      if (!abrirParaImprimir(html, ventana)) setError("El navegador bloqueó la ventana: permite ventanas emergentes para este sitio.");
    } catch (e) {
      ventana?.close();
      setError((e as Error).message);
    } finally {
      setImprimiendo(false);
    }
  }

  const editarCampo = (c: Concepto) => {
    setEditando(c.id);
    setEdicion({ bloque: c.bloque, concepto: c.concepto, categoria: c.categoria, monto: String(c.monto), iva: String(Math.round(c.iva_tasa * 10000) / 100) });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-xl text-xs text-slate-500">
          El presupuesto para autorización de Dirección General: conceptos por bloque con su IVA. La suma de cada categoría es el presupuesto contra el que se mide el gasto real de la obra (avance
          financiero). El reporte trae además las gráficas de cómo va la obra.
        </p>
        <button type="button" onClick={imprimir} disabled={imprimiendo} className="rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
          {imprimiendo ? "Armando el reporte…" : "Imprimir reporte (PDF)"}
        </button>
      </div>

      <div className="grid gap-2 sm:grid-cols-4">
        <Cifra titulo="Precio de venta" valor={dinero(r.venta.subtotal)} detalle={`${dinero(r.venta.total)} con IVA`} />
        <Cifra titulo="Costo total" valor={dinero(r.costo.subtotal)} detalle={r.costoPct != null ? `${r.costoPct} % de la venta` : "captura el contrato"} />
        <Cifra titulo="Utilidad estimada" valor={dinero(r.utilidad)} tono={r.utilidad < 0 ? "text-red-700" : "text-green-700"} />
        <Cifra titulo="Margen" valor={r.margen != null ? `${r.margen} %` : "—"} tono={r.utilidad < 0 ? "text-red-700" : "text-green-700"} />
      </div>
      {r.venta.subtotal > 0 && r.bloques.length > 0 && (
        <div className="rounded-lg border border-slate-200 p-3">
          <p className="mb-2 text-xs font-semibold text-slate-600">¿A dónde se va el precio de venta?</p>
          <div className="text-[11px] [&_.leyenda]:mt-2 [&_.leyenda]:flex [&_.leyenda]:flex-wrap [&_.leyenda]:gap-x-3 [&_.ley_i]:mr-1 [&_.ley_i]:inline-block [&_.ley_i]:h-2.5 [&_.ley_i]:w-2.5 [&_.ley_i]:rounded-sm" dangerouslySetInnerHTML={{ __html: svgReparto(r) }} />
        </div>
      )}

      {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {aviso && <p className="rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{aviso}</p>}

      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              <th className="px-2 py-1.5 text-left">Concepto</th>
              <th className="px-2 py-1.5 text-left">Categoría</th>
              <th className="px-2 py-1.5 text-right">Sin IVA</th>
              <th className="px-2 py-1.5 text-right">IVA</th>
              <th className="px-2 py-1.5 text-right">Total</th>
              <th className="px-2 py-1.5 text-right">% venta</th>
              {puede && <th className="px-2 py-1.5" />}
            </tr>
          </thead>
          <tbody>
            {conceptos.isLoading && (
              <tr>
                <td colSpan={7} className="px-2 py-3 text-slate-500">
                  Cargando…
                </td>
              </tr>
            )}
            {!conceptos.isLoading && lista.length === 0 && (
              <tr>
                <td colSpan={7} className="px-2 py-3 text-slate-500">
                  Sin conceptos todavía. Agrégalos abajo o pégalos desde Excel.
                </td>
              </tr>
            )}
            {r.bloques.map((b) => (
              <BloqueFilas key={b.nombre} b={b}>
                {b.conceptos.map((c) => {
                  const con = lista.find((x) => x.id === c.id)!;
                  const i = lista.findIndex((x) => x.id === c.id);
                  if (editando === c.id)
                    return (
                      <tr key={c.id} className="bg-amber-50">
                        <td className="px-2 py-1" colSpan={7}>
                          <FormaConcepto valor={edicion} cambiar={setEdicion} bloques={bloques} />
                          <div className="mt-2 flex gap-2">
                            <button type="button" className="rounded bg-slate-900 px-3 py-1 text-xs text-white" onClick={() => guardar.mutate(con.id)} disabled={guardar.isPending}>
                              Guardar
                            </button>
                            <button type="button" className="rounded border border-slate-300 px-3 py-1 text-xs" onClick={() => setEditando(null)}>
                              Cancelar
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  return (
                    <tr key={c.id} className="border-t border-slate-100">
                      <td className="py-1 pl-5 pr-2">{c.concepto}</td>
                      <td className="px-2 py-1 text-xs text-slate-500">{TITULO_CATEGORIA[c.categoria]}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{dinero(c.monto, 2)}</td>
                      <td className="px-2 py-1 text-right tabular-nums text-slate-500">{c.iva ? dinero(c.iva, 2) : "—"}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{dinero(c.total, 2)}</td>
                      <td className="px-2 py-1 text-right tabular-nums text-slate-500">{c.pct != null ? `${c.pct} %` : "—"}</td>
                      {puede && (
                        <td className="whitespace-nowrap px-2 py-1 text-right text-xs">
                          <button type="button" className="px-1 text-slate-500 hover:text-slate-900 disabled:opacity-30" title="Subir" disabled={i <= 0 || mover.isPending} onClick={() => mover.mutate({ a: con, b: lista[i - 1] })}>
                            ↑
                          </button>
                          <button type="button" className="px-1 text-slate-500 hover:text-slate-900 disabled:opacity-30" title="Bajar" disabled={i >= lista.length - 1 || mover.isPending} onClick={() => mover.mutate({ a: con, b: lista[i + 1] })}>
                            ↓
                          </button>
                          <button type="button" className="px-1 text-sky-700 hover:underline" onClick={() => editarCampo(con)}>
                            editar
                          </button>
                          <button
                            type="button"
                            className="px-1 text-red-700 hover:underline"
                            onClick={() => {
                              if (window.confirm(`¿Quitar "${c.concepto}"?`)) quitar.mutate(con.id);
                            }}
                          >
                            borrar
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </BloqueFilas>
            ))}
            {lista.length > 0 && (
              <>
                <tr className="border-t-2 border-slate-900 bg-slate-50 font-semibold">
                  <td className="px-2 py-1.5" colSpan={2}>
                    COSTO TOTAL
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{dinero(r.costo.subtotal, 2)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{dinero(r.costo.iva, 2)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{dinero(r.costo.total, 2)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{r.costoPct != null ? `${r.costoPct} %` : "—"}</td>
                  {puede && <td />}
                </tr>
                <tr className="bg-slate-50 font-semibold text-green-700">
                  <td className="px-2 py-1.5" colSpan={2}>
                    UTILIDAD ESTIMADA
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{dinero(r.utilidad, 2)}</td>
                  <td colSpan={2} />
                  <td className="px-2 py-1.5 text-right tabular-nums">{r.margen != null ? `${r.margen} %` : "—"}</td>
                  {puede && <td />}
                </tr>
              </>
            )}
          </tbody>
        </table>
      </div>

      {puede && (
        <div className="rounded-lg border border-slate-200 p-3">
          <p className="mb-2 text-sm font-semibold text-slate-700">Agregar concepto</p>
          <FormaConcepto valor={forma} cambiar={setForma} bloques={bloques} />
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="rounded bg-slate-900 px-3 py-1.5 text-sm text-white disabled:opacity-50" onClick={() => agregar.mutate()} disabled={agregar.isPending}>
              Agregar
            </button>
            <button type="button" className="rounded border border-slate-300 px-3 py-1.5 text-sm" onClick={() => setVerPegar((v) => !v)}>
              Pegar varios desde Excel
            </button>
          </div>
          {verPegar && (
            <div className="mt-3">
              <p className="text-xs text-slate-500">Columnas: Bloque · Concepto · Categoría (Materiales, Mano de obra, Subcontratos, Renta de equipo, Fletes, Indirectos) · Monto sin IVA · IVA %.</p>
              <textarea className={`${campo} mt-1 font-mono text-xs`} rows={6} value={pegado} onChange={(e) => setPegado(e.target.value)} />
              <button type="button" className="mt-2 rounded bg-slate-900 px-3 py-1.5 text-sm text-white disabled:opacity-50" onClick={() => pegar.mutate()} disabled={pegar.isPending || !pegado.trim()}>
                Agregar lo pegado
              </button>
            </div>
          )}
        </div>
      )}

      <div className="rounded-lg border border-slate-200 p-3">
        <p className="mb-2 text-sm font-semibold text-slate-700">Textos del reporte (segunda hoja)</p>
        {t ? (
          <fieldset disabled={!puede} className="grid gap-3 sm:grid-cols-2">
            <label className={`${etiqueta} sm:col-span-2`}>
              Subtítulo (bajo el nombre de la obra)
              <input className={campo} value={t.reporte_subtitulo} onChange={(e) => setTextos({ ...t, reporte_subtitulo: e.target.value })} placeholder="Presupuesto de obra para autorización · Pedido … de VW a cuenta de Audi" />
            </label>
            <label className={etiqueta}>
              Condiciones del pedido (una por renglón, "Etiqueta: valor")
              <textarea className={campo} rows={6} value={t.reporte_condiciones} onChange={(e) => setTextos({ ...t, reporte_condiciones: e.target.value })} placeholder={EJEMPLO_CONDICIONES} />
            </label>
            <label className={etiqueta}>
              Bases del presupuesto (una por renglón)
              <textarea className={campo} rows={6} value={t.reporte_bases} onChange={(e) => setTextos({ ...t, reporte_bases: e.target.value })} />
            </label>
            <label className={etiqueta}>
              Puntos a considerar (uno por renglón)
              <textarea className={campo} rows={4} value={t.reporte_puntos} onChange={(e) => setTextos({ ...t, reporte_puntos: e.target.value })} />
            </label>
            <label className={etiqueta}>
              Firmas ("Nombre | Puesto", hasta 4)
              <textarea className={campo} rows={4} value={t.reporte_firmas} onChange={(e) => setTextos({ ...t, reporte_firmas: e.target.value })} placeholder={"Laura Orta | Dirección de Finanzas\nMario Contreras | Dirección General"} />
            </label>
            {puede && (
              <div className="sm:col-span-2">
                <button type="button" className="rounded bg-slate-900 px-3 py-1.5 text-sm text-white disabled:opacity-50" onClick={() => guardarTextos.mutate()} disabled={guardarTextos.isPending || !textos}>
                  Guardar textos
                </button>
              </div>
            )}
          </fieldset>
        ) : (
          <p className="text-sm text-slate-500">Cargando…</p>
        )}
      </div>
    </div>
  );
}

function Cifra({ titulo, valor, detalle, tono }: { titulo: string; valor: string; detalle?: string; tono?: string }) {
  return (
    <div className="rounded-lg border border-slate-200 p-2">
      <p className="text-[11px] uppercase tracking-wide text-slate-500">{titulo}</p>
      <p className={`text-lg font-semibold ${tono ?? "text-slate-900"}`}>{valor}</p>
      {detalle && <p className="text-[11px] text-slate-500">{detalle}</p>}
    </div>
  );
}

function BloqueFilas({ b, children }: { b: ReturnType<typeof resumenPresupuesto>["bloques"][number]; children: React.ReactNode }) {
  return (
    <>
      <tr className="border-t border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700">
        <td className="px-2 py-1" colSpan={2}>
          {b.nombre}
        </td>
        <td className="px-2 py-1 text-right tabular-nums">{dinero(b.subtotal, 2)}</td>
        <td className="px-2 py-1 text-right tabular-nums">{b.iva ? dinero(b.iva, 2) : "—"}</td>
        <td className="px-2 py-1 text-right tabular-nums">{dinero(b.total, 2)}</td>
        <td className="px-2 py-1 text-right tabular-nums">{b.pct != null ? `${b.pct} %` : "—"}</td>
        <td />
      </tr>
      {children}
    </>
  );
}

function FormaConcepto({ valor, cambiar, bloques }: { valor: typeof VACIO; cambiar: (v: typeof VACIO) => void; bloques: string[] }) {
  return (
    <div className="grid gap-2 sm:grid-cols-6">
      <label className={`${etiqueta} sm:col-span-2`}>
        Bloque
        <input className={campo} list="bloques-presupuesto" value={valor.bloque} onChange={(e) => cambiar({ ...valor, bloque: e.target.value })} placeholder="Materiales, Comisión de venta…" />
        <datalist id="bloques-presupuesto">
          {bloques.map((b) => (
            <option key={b} value={b} />
          ))}
        </datalist>
      </label>
      <label className={`${etiqueta} sm:col-span-4`}>
        Concepto
        <input className={campo} value={valor.concepto} onChange={(e) => cambiar({ ...valor, concepto: e.target.value })} />
      </label>
      <label className={`${etiqueta} sm:col-span-2`}>
        Categoría (para medir el gasto)
        <select className={campo} value={valor.categoria} onChange={(e) => cambiar({ ...valor, categoria: e.target.value as CategoriaObra })}>
          {CATEGORIAS_OBRA.map((c) => (
            <option key={c.clave} value={c.clave}>
              {c.titulo}
            </option>
          ))}
        </select>
      </label>
      <label className={`${etiqueta} sm:col-span-2`}>
        Monto sin IVA
        <input className={campo} inputMode="decimal" value={valor.monto} onChange={(e) => cambiar({ ...valor, monto: e.target.value })} placeholder="0.00" />
      </label>
      <label className={`${etiqueta} sm:col-span-2`}>
        IVA %
        <input className={campo} inputMode="decimal" value={valor.iva} onChange={(e) => cambiar({ ...valor, iva: e.target.value })} />
        <span className="text-[11px] text-slate-400">16 materiales y fianzas, 0 sueldos y comisión</span>
      </label>
    </div>
  );
}

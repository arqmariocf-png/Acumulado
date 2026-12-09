// Reporte físico-financiero con contrato, cobro y gasto (7-dic-2026, Mario:
// "una ficha por obra con el contrato… un solo reporte oficial… columnas con
// un botón Sin IVA / Con IVA… el IVA real, no un ×1.16"). Puro, con pruebas.
//
// Cobro (cliente): monto contratado (original + convenios) → % de avance
// físico (ponderado por el importe de cada concepto del catálogo del cliente;
// sin catálogo, el de siempre: tareas + suministro + PU) → valor avanzado =
// contratado × físico → estimado/facturado → cobrado / por cobrar → por
// estimar = valor avanzado − estimado.
// Gasto (obra): presupuesto → gastado (OC + OS + mano de obra) → pagado /
// pendiente → % gastado → utilidad esperada = contratado − gasto esperado al
// terminar.
// El IVA sale de cada factura (CFDI) y de cada OC; la mano de obra no lleva IVA.

import { SEMAFOROS, semaforoObra, type Semaforo } from "./avanceFinanciero.ts";

export type TipoContrato = "obra" | "corporativo" | "venta";
export const TIPOS_CONTRATO: { clave: TipoContrato; titulo: string; detalle: string }[] = [
  { clave: "obra", titulo: "Obra", detalle: "se le cobra a un cliente" },
  { clave: "corporativo", titulo: "Gasto de la empresa", detalle: "corporativo, talleres, oficinas: no se cobra" },
  { clave: "venta", titulo: "Venta", detalle: "Retail, Teziutlán, volteo, producción: venta de material" },
];

export type ModoIva = "sin" | "con";

export interface Convenio {
  id: string;
  fecha: string;
  folio: string | null;
  concepto: string;
  monto: number;
  iva_tasa: number;
  notas: string | null;
}

export interface DocCobro {
  origen: "cfdi" | "cxc";
  id: string;
  tipo: string;
  cfdi_id: string | null;
  folio: string | null;
  fecha: string | null;
  metodo_pago: string | null;
  /** Del XML del SAT; null si el CFDI aún no se relee o es estimación sin CFDI. */
  subtotal: number | null;
  iva: number | null;
  retenciones: number | null;
  total: number;
  /** Fondo de garantía u otra retención del documento capturado aquí. */
  retenido: number;
  cobrado: number;
  notas: string | null;
  cliente: string | null;
}

export interface ContratoObra {
  id: string;
  nombre: string;
  tiene_ficha: boolean;
  tipo: TipoContrato;
  empresa_id: string;
  empresa_obra: string;
  cliente_nombre: string | null;
  cliente_rfc: string | null;
  cliente_empresa_id: string | null;
  folio_contrato: string | null;
  monto_original: number | null;
  costeo_subtotal: number | null;
  iva_tasa: number;
  anticipo_pct: number;
  retencion_pct: number;
  fecha_inicio: string | null;
  fecha_fin: string | null;
  notas: string | null;
  actualizado_por_nombre: string | null;
  actualizado_en: string | null;
  convenios: Convenio[];
  convenios_monto: number;
  convenios_iva: number;
  catalogo_conceptos: number;
  catalogo_importe: number;
  catalogo_ejecutado: number;
  catalogo_avance_en: string | null;
  gasto_iva: number;
  gasto_iva_pagado: number;
  gasto_oc_sin_desglose: number;
  cobro: DocCobro[];
  /** Órdenes de venta ligadas a la obra (ordenes_venta.proyecto_id), sin canceladas. */
  ventas_num: number;
  ventas_subtotal: number;
  ventas_total: number;
}

const n = (x: unknown) => Number(x) || 0;
const r2 = (x: number) => Math.round(x * 100) / 100;
const r1 = (x: number) => Math.round(x * 10) / 10;

/** Convierte lo que regresa fn_fisico_financiero (números como texto) a ContratoObra. */
export function normalizarContrato(c: Record<string, unknown>): ContratoObra {
  const num = (k: string) => n(c[k]);
  const numONull = (k: string) => (c[k] == null || c[k] === "" ? null : Number(c[k]));
  return {
    ...(c as unknown as ContratoObra),
    monto_original: numONull("monto_original"),
    costeo_subtotal: numONull("costeo_subtotal"),
    iva_tasa: c.iva_tasa == null ? 0.16 : Number(c.iva_tasa),
    anticipo_pct: num("anticipo_pct"),
    retencion_pct: num("retencion_pct"),
    convenios: ((c.convenios as Convenio[]) ?? []).map((v) => ({ ...v, monto: n(v.monto), iva_tasa: Number(v.iva_tasa ?? 0.16) })),
    convenios_monto: num("convenios_monto"),
    convenios_iva: num("convenios_iva"),
    catalogo_conceptos: num("catalogo_conceptos"),
    catalogo_importe: num("catalogo_importe"),
    catalogo_ejecutado: num("catalogo_ejecutado"),
    gasto_iva: num("gasto_iva"),
    gasto_iva_pagado: num("gasto_iva_pagado"),
    gasto_oc_sin_desglose: num("gasto_oc_sin_desglose"),
    ventas_num: num("ventas_num"),
    ventas_subtotal: num("ventas_subtotal"),
    ventas_total: num("ventas_total"),
    cobro: ((c.cobro as DocCobro[]) ?? []).map((d) => ({
      ...d,
      subtotal: d.subtotal == null ? null : n(d.subtotal),
      iva: d.iva == null ? null : n(d.iva),
      retenciones: d.retenciones == null ? null : n(d.retenciones),
      total: n(d.total),
      retenido: n(d.retenido),
      cobrado: n(d.cobrado),
    })),
  };
}

export type OrigenContrato = "ficha" | "costeo" | "catalogo" | null;

/** Monto contratado: original (ficha; si no, el costeo del director o el
 * catálogo del cliente) + convenios, sin IVA y con el IVA de su tasa. */
export function montoContratado(c: ContratoObra): { original: number | null; origen: OrigenContrato; subtotal: number; iva: number; total: number } {
  let original: number | null = null;
  let origen: OrigenContrato = null;
  if (c.monto_original != null) [original, origen] = [c.monto_original, "ficha"];
  else if (c.costeo_subtotal != null && c.costeo_subtotal > 0) [original, origen] = [c.costeo_subtotal, "costeo"];
  else if (c.catalogo_importe > 0) [original, origen] = [c.catalogo_importe, "catalogo"];
  const subtotal = r2((original ?? 0) + c.convenios_monto);
  const iva = r2((original ?? 0) * c.iva_tasa + c.convenios_iva);
  return { original, origen, subtotal, iva, total: r2(subtotal + iva) };
}

/** Avance físico: ponderado por el importe de cada concepto del catálogo del
 * cliente (lo ejecutado × P.U. entre el importe); sin catálogo, el que ya se
 * calculaba (tareas + suministro + PU). */
export function avanceFisico(c: Pick<ContratoObra, "catalogo_importe" | "catalogo_ejecutado">, respaldo: number | null): { pct: number | null; origen: "catalogo" | "tareas" | null } {
  if (c.catalogo_importe > 0) return { pct: r1(Math.min((c.catalogo_ejecutado / c.catalogo_importe) * 100, 100)), origen: "catalogo" };
  return respaldo == null ? { pct: null, origen: null } : { pct: r1(respaldo), origen: "tareas" };
}

/** Importes reales de un documento de cobro. Si el CFDI aún no trae su
 * desglose (o es una estimación sin CFDI), se separa con la tasa del contrato
 * y se marca como estimado. */
export function importesDoc(d: DocCobro, tasa: number): { subtotal: number; iva: number; retenciones: number; total: number; ivaEstimado: boolean } {
  if (d.subtotal != null) {
    const iva = d.iva ?? r2(d.total - d.subtotal + (d.retenciones ?? 0));
    return { subtotal: d.subtotal, iva, retenciones: r2((d.retenciones ?? 0) + d.retenido), total: d.total, ivaEstimado: false };
  }
  const subtotal = r2(d.total / (1 + tasa));
  return { subtotal, iva: r2(d.total - subtotal), retenciones: d.retenido, total: d.total, ivaEstimado: true };
}

export type SemaforoCobro = "al_dia" | "lento" | "atrasado" | "sin_dato";
export const SEMAFOROS_COBRO: Record<SemaforoCobro, { texto: string; clase: string }> = {
  al_dia: { texto: "Cobro al día", clase: "bg-emerald-50 text-emerald-700" },
  lento: { texto: "Cobrando lento", clase: "bg-amber-100 text-amber-800" },
  atrasado: { texto: "Cobro atrasado", clase: "bg-red-50 text-red-700" },
  sin_dato: { texto: "Sin contrato o avance", clase: "bg-slate-100 text-slate-600" },
};
/** Puntos que lo estimado puede ir detrás del avance físico antes de ámbar / rojo. */
export const TOLERANCIA_COBRO = { lento: 5, atrasado: 15 };

/** Semáforo de cobro: % estimado del contrato contra % de avance físico. */
export function semaforoCobro(estimadoPct: number | null, fisicoPct: number | null): SemaforoCobro {
  if (estimadoPct == null || fisicoPct == null) return "sin_dato";
  const atraso = fisicoPct - estimadoPct;
  if (atraso > TOLERANCIA_COBRO.atrasado) return "atrasado";
  if (atraso > TOLERANCIA_COBRO.lento) return "lento";
  return "al_dia";
}

/** Gasto esperado al terminar (sin IVA): lo gastado más lo que falta del
 * presupuesto según el avance; sin presupuesto, lo gastado llevado al 100 %
 * (solo con al menos 10 % de avance, si no saldría disparado). */
export function gastoAlTerminar(presupuesto: number, gastado: number, fisicoPct: number | null): number | null {
  const avance = Math.max(0, Math.min(fisicoPct ?? 0, 100)) / 100;
  if (presupuesto > 0) return r2(Math.max(gastado, gastado + presupuesto * (1 - avance)));
  if (avance >= 0.1) return r2(gastado / avance);
  return null;
}

export interface EntradaFila {
  contrato: ContratoObra;
  /** Avance físico de tareas + suministro + PU (respaldo sin catálogo). */
  fisicoRespaldo: number | null;
  /** Todo sin IVA, de toda la obra. */
  presupuesto: number;
  gastado: number;
  pagado: number;
}

export interface FilaFF {
  contrato: ContratoObra;
  modo: ModoIva;
  contratado: number;
  contratadoOrigen: OrigenContrato;
  fisicoPct: number | null;
  fisicoOrigen: "catalogo" | "tareas" | null;
  valorAvanzado: number;
  estimado: number;
  /** % estimado del contrato (siempre sin IVA, para el semáforo). */
  estimadoPct: number | null;
  cobrado: number;
  porCobrar: number;
  porEstimar: number;
  retenciones: number;
  ivaEstimado: boolean;
  presupuesto: number;
  gastado: number;
  pagado: number;
  pendientePago: number;
  /** % gastado del presupuesto (sin IVA). */
  gastadoPct: number | null;
  /** Siempre sin IVA: la rentabilidad. */
  gastoAlTerminar: number | null;
  utilidadEsperada: number | null;
  margenPct: number | null;
  semaforoCobro: SemaforoCobro;
  semaforoGasto: Semaforo;
}

/** Lo que falta cobrar del contrato: contratado − cobrado (en el mismo modo, con o sin IVA). */
export function porCobrarContrato(contratado: number, cobrado: number): number {
  return r2(Math.max(contratado - cobrado, 0));
}

/** Una fila del reporte en el modo elegido. */
export function filaFisicoFinanciero(e: EntradaFila, modo: ModoIva): FilaFF {
  const c = e.contrato;
  const con = modo === "con";
  const m = montoContratado(c);
  const fis = avanceFisico(c, e.fisicoRespaldo);
  const contratado = con ? m.total : m.subtotal;
  const valorAvanzado = r2((contratado * (fis.pct ?? 0)) / 100);

  let estSin = 0;
  let estCon = 0;
  let cobradoSin = 0;
  let cobradoCon = 0;
  let retenciones = 0;
  let ivaEstimado = false;
  for (const d of c.cobro) {
    const i = importesDoc(d, c.iva_tasa);
    ivaEstimado ||= i.ivaEstimado;
    estSin += i.subtotal;
    estCon += i.subtotal + i.iva;
    retenciones += i.retenciones;
    cobradoCon += d.cobrado;
    cobradoSin += i.total > 0 ? d.cobrado * (i.subtotal / i.total) : 0;
  }
  const estimado = r2(con ? estCon : estSin);
  const cobrado = r2(con ? cobradoCon : cobradoSin);
  // 9-dic-2026, Laura: "el por cobrar debe salir del monto contratado − lo cobrado".
  const porCobrar = porCobrarContrato(contratado, cobrado);

  // IVA del gasto: el de cada OC (la mano de obra no lleva). El presupuesto
  // con IVA usa la misma proporción de lo gastado.
  const ratioIva = e.gastado > 0 ? c.gasto_iva / e.gastado : 0.16;
  const presupuesto = r2(con ? e.presupuesto * (1 + ratioIva) : e.presupuesto);
  const gastado = r2(con ? e.gastado + c.gasto_iva : e.gastado);
  const pagado = r2(con ? e.pagado + c.gasto_iva_pagado : e.pagado);
  const eac = gastoAlTerminar(e.presupuesto, e.gastado, fis.pct);
  const utilidad = m.subtotal > 0 && eac != null ? r2(m.subtotal - eac) : null;
  const estimadoPct = m.subtotal > 0 ? r1((estSin / m.subtotal) * 100) : null;

  return {
    contrato: c,
    modo,
    contratado,
    contratadoOrigen: m.origen,
    fisicoPct: fis.pct,
    fisicoOrigen: fis.origen,
    valorAvanzado,
    estimado,
    estimadoPct,
    cobrado,
    porCobrar,
    porEstimar: r2(valorAvanzado - estimado),
    retenciones: r2(retenciones),
    ivaEstimado,
    presupuesto,
    gastado,
    pagado,
    pendientePago: r2(Math.max(gastado - pagado, 0)),
    gastadoPct: e.presupuesto > 0 ? r1((e.gastado / e.presupuesto) * 100) : null,
    gastoAlTerminar: eac,
    utilidadEsperada: utilidad,
    margenPct: utilidad != null && m.subtotal > 0 ? r1((utilidad / m.subtotal) * 100) : null,
    semaforoCobro: m.subtotal > 0 ? semaforoCobro(estimadoPct, fis.pct) : "sin_dato",
    semaforoGasto: semaforoObra(e.presupuesto, e.gastado, fis.pct),
  };
}

export type TotalesFF = Pick<FilaFF, "contratado" | "valorAvanzado" | "estimado" | "cobrado" | "porCobrar" | "porEstimar" | "presupuesto" | "gastado" | "pagado" | "pendientePago"> & {
  utilidadEsperada: number;
  obras: number;
  alertasCobro: number;
  alertasGasto: number;
};

export function totalesFF(filas: FilaFF[]): TotalesFF {
  const s = (k: keyof FilaFF) => r2(filas.reduce((a, f) => a + (Number(f[k]) || 0), 0));
  return {
    contratado: s("contratado"),
    valorAvanzado: s("valorAvanzado"),
    estimado: s("estimado"),
    cobrado: s("cobrado"),
    porCobrar: s("porCobrar"),
    porEstimar: s("porEstimar"),
    presupuesto: s("presupuesto"),
    gastado: s("gastado"),
    pagado: s("pagado"),
    pendientePago: s("pendientePago"),
    utilidadEsperada: s("utilidadEsperada"),
    obras: filas.length,
    alertasCobro: filas.filter((f) => f.semaforoCobro === "lento" || f.semaforoCobro === "atrasado").length,
    alertasGasto: filas.filter((f) => f.semaforoGasto === "desfase" || f.semaforoGasto === "rebasado").length,
  };
}

/** Orden del reporte: primero lo que pide atención (cobro atrasado, gasto
 * rebasado), luego por monto contratado. */
export function ordenarFilas(filas: FilaFF[]): FilaFF[] {
  const pc: Record<SemaforoCobro, number> = { atrasado: 0, lento: 1, al_dia: 2, sin_dato: 3 };
  const pg: Record<Semaforo, number> = { rebasado: 0, desfase: 1, en_linea: 2, sin_presupuesto: 3 };
  return [...filas].sort(
    (a, b) =>
      Math.min(pc[a.semaforoCobro], pg[a.semaforoGasto]) - Math.min(pc[b.semaforoCobro], pg[b.semaforoGasto]) ||
      b.contratado - a.contratado ||
      b.gastado - a.gastado ||
      a.contrato.nombre.localeCompare(b.contrato.nombre, "es"),
  );
}

export interface FormaContrato {
  tipo: TipoContrato;
  empresa_id: string;
  cliente_nombre: string;
  cliente_rfc: string;
  cliente_empresa_id: string;
  folio_contrato: string;
  monto_original: string;
  iva_tasa: string;
  anticipo_pct: string;
  retencion_pct: string;
  fecha_inicio: string;
  fecha_fin: string;
  notas: string;
}

const numero = (t: string) => {
  const limpio = t.replace(/[$,\s]/g, "");
  return limpio === "" ? null : Number(limpio);
};

/** Revisa la ficha antes de guardarla; devuelve el renglón para la tabla o el error. */
export function revisarContrato(f: FormaContrato): { error: string } | { ok: Record<string, unknown> } {
  const monto = numero(f.monto_original);
  if (monto != null && (!Number.isFinite(monto) || monto < 0)) return { error: "El monto del contrato no es válido." };
  const tasa = numero(f.iva_tasa);
  if (tasa == null || !Number.isFinite(tasa) || tasa < 0 || tasa > 50) return { error: "La tasa de IVA va de 0 a 50 %." };
  for (const [k, t] of [["anticipo", f.anticipo_pct], ["retención", f.retencion_pct]] as const) {
    const v = numero(t);
    if (v != null && (!Number.isFinite(v) || v < 0 || v > 100)) return { error: `El % de ${k} va de 0 a 100.` };
  }
  if (f.fecha_inicio && f.fecha_fin && f.fecha_fin < f.fecha_inicio) return { error: "La fecha de término no puede ser antes del inicio." };
  const rfc = f.cliente_rfc.trim().toUpperCase();
  if (rfc && !/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/.test(rfc)) return { error: "El RFC del cliente no tiene el formato del SAT." };
  if (f.cliente_empresa_id && f.cliente_empresa_id === f.empresa_id) return { error: "El cliente no puede ser la misma empresa que contrata." };
  if (f.tipo === "obra" && monto == null && !f.cliente_nombre.trim() && !f.cliente_empresa_id) return { error: "Una obra lleva al menos el cliente o el monto del contrato." };
  return {
    ok: {
      tipo: f.tipo,
      empresa_id: f.empresa_id || null,
      cliente_nombre: f.cliente_nombre.trim() || null,
      cliente_rfc: rfc || null,
      cliente_empresa_id: f.cliente_empresa_id || null,
      folio_contrato: f.folio_contrato.trim() || null,
      monto_original: monto,
      // Se captura en % (16) y se guarda como fracción (0.16).
      iva_tasa: Math.round((tasa / 100) * 10000) / 10000,
      anticipo_pct: numero(f.anticipo_pct) ?? 0,
      retencion_pct: numero(f.retencion_pct) ?? 0,
      fecha_inicio: f.fecha_inicio || null,
      fecha_fin: f.fecha_fin || null,
      notas: f.notas.trim() || null,
    },
  };
}

/** Forma inicial desde lo que ya trae la obra. */
export function formaDesde(c: ContratoObra): FormaContrato {
  return {
    tipo: c.tipo,
    empresa_id: c.empresa_id,
    cliente_nombre: c.cliente_nombre ?? "",
    cliente_rfc: c.cliente_rfc ?? "",
    cliente_empresa_id: c.cliente_empresa_id ?? "",
    folio_contrato: c.folio_contrato ?? "",
    monto_original: c.monto_original != null ? String(c.monto_original) : "",
    iva_tasa: String(Math.round(c.iva_tasa * 10000) / 100),
    anticipo_pct: c.anticipo_pct ? String(c.anticipo_pct) : "",
    retencion_pct: c.retencion_pct ? String(c.retencion_pct) : "",
    fecha_inicio: c.fecha_inicio ?? "",
    fecha_fin: c.fecha_fin ?? "",
    notas: c.notas ?? "",
  };
}

/** CSV del reporte (en el modo elegido). */
export function csvFisicoFinanciero(filas: FilaFF[], empresas: Map<string, string>): string {
  const modo = filas[0]?.modo === "con" ? "con IVA" : "sin IVA";
  const enc = [
    "Obra", "Empresa", "Tipo", "Cliente", `Contratado (${modo})`, "% físico", "Físico según", `Valor avanzado (${modo})`, `Estimado (${modo})`, "% estimado",
    `Cobrado (${modo})`, `Por cobrar (${modo})`, `Por estimar (${modo})`, "Semáforo cobro", `Presupuesto (${modo})`, `Gastado (${modo})`, `Pagado (${modo})`,
    `Pendiente de pago (${modo})`, "% gastado", "Semáforo gasto", "Gasto al terminar (sin IVA)", "Utilidad esperada (sin IVA)", "Margen %",
  ];
  const q = (v: unknown) => {
    const t = v == null ? "" : String(v);
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const filasCsv = filas.map((f) =>
    [
      f.contrato.nombre, empresas.get(f.contrato.empresa_id) ?? "", f.contrato.tipo, f.contrato.cliente_nombre ?? "", f.contratado, f.fisicoPct ?? "",
      f.fisicoOrigen === "catalogo" ? "catálogo" : f.fisicoOrigen === "tareas" ? "tareas/suministro/PU" : "", f.valorAvanzado, f.estimado, f.estimadoPct ?? "",
      f.cobrado, f.porCobrar, f.porEstimar, SEMAFOROS_COBRO[f.semaforoCobro].texto, f.presupuesto, f.gastado, f.pagado, f.pendientePago, f.gastadoPct ?? "",
      SEMAFOROS[f.semaforoGasto].texto, f.gastoAlTerminar ?? "", f.utilidadEsperada ?? "", f.margenPct ?? "",
    ].map(q).join(","),
  );
  return [enc.map(q).join(","), ...filasCsv].join("\n");
}

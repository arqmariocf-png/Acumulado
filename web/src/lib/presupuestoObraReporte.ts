// Presupuesto de obra para Dirección General (9-dic-2026, Mario: "este reporte
// tiene Laura de la obra, ¿puedes identificar y hacer este formato y agregarle
// mis gráficas?"). Reproduce el PDF "Presupuesto 9800115411 Dirección General"
// (tarjetas de venta, costo, utilidad y margen; barra "¿A dónde se va el
// precio de venta?"; resumen por bloque con IVA; condiciones, bases, puntos a
// considerar y firmas) y le agrega las gráficas del avance: presupuesto contra
// gastado por categoría, curva mensual acumulada y avance físico contra
// estimado, cobrado y gastado. Puro, con pruebas.

import { CATEGORIAS_OBRA, TITULO_CATEGORIA, presupuestoPorMes, type CategoriaObra, type PresupuestoObra, type RealMes } from "./avanceFinanciero.ts";

export interface ConceptoPresupuesto {
  id?: string;
  categoria: CategoriaObra;
  bloque: string;
  concepto: string;
  /** Sin IVA. */
  monto: number;
  /** Fracción: 0.16, 0. */
  iva_tasa: number;
  orden: number;
  notas?: string | null;
}

export interface Importe {
  subtotal: number;
  iva: number;
  total: number;
}

export interface BloquePresupuesto extends Importe {
  nombre: string;
  conceptos: (ConceptoPresupuesto & { iva: number; total: number; pct: number | null })[];
  /** % del precio de venta (sin IVA). */
  pct: number | null;
}

export interface ResumenPresupuesto {
  bloques: BloquePresupuesto[];
  costo: Importe;
  venta: Importe;
  utilidad: number;
  /** % de la venta. */
  margen: number | null;
  costoPct: number | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const pctDe = (x: number, base: number) => (base > 0 ? Math.round((x / base) * 1000) / 10 : null);

/** Agrupa los conceptos por bloque (en el orden de su primer concepto) con IVA y % de la venta. */
export function resumenPresupuesto(conceptos: ConceptoPresupuesto[], ventaSubtotal: number, ventaIvaTasa: number): ResumenPresupuesto {
  const ordenados = [...conceptos].sort((a, b) => a.orden - b.orden);
  const porBloque = new Map<string, BloquePresupuesto>();
  for (const c of ordenados) {
    const nombre = c.bloque.trim() || "Otros";
    let b = porBloque.get(nombre);
    if (!b) {
      b = { nombre, conceptos: [], subtotal: 0, iva: 0, total: 0, pct: null };
      porBloque.set(nombre, b);
    }
    const monto = Number(c.monto) || 0;
    const iva = r2(monto * (Number(c.iva_tasa) || 0));
    b.conceptos.push({ ...c, monto, iva, total: r2(monto + iva), pct: pctDe(monto, ventaSubtotal) });
    b.subtotal = r2(b.subtotal + monto);
    b.iva = r2(b.iva + iva);
    b.total = r2(b.subtotal + b.iva);
  }
  const bloques = [...porBloque.values()].map((b) => ({ ...b, pct: pctDe(b.subtotal, ventaSubtotal) }));
  const costo = bloques.reduce((s, b) => ({ subtotal: r2(s.subtotal + b.subtotal), iva: r2(s.iva + b.iva), total: r2(s.total + b.total) }), { subtotal: 0, iva: 0, total: 0 });
  const ivaVenta = r2(ventaSubtotal * ventaIvaTasa);
  const utilidad = r2(ventaSubtotal - costo.subtotal);
  return {
    bloques,
    costo,
    venta: { subtotal: r2(ventaSubtotal), iva: ivaVenta, total: r2(ventaSubtotal + ivaVenta) },
    utilidad,
    margen: pctDe(utilidad, ventaSubtotal),
    costoPct: pctDe(costo.subtotal, ventaSubtotal),
  };
}

/** Presupuesto por categoría: los conceptos; si no hay, lo capturado en obra_presupuesto. */
export function presupuestoPorCategoria(conceptos: ConceptoPresupuesto[], presupuestos: PresupuestoObra[]): Map<CategoriaObra, number> {
  const m = new Map<CategoriaObra, number>();
  const fuente = conceptos.length ? conceptos.map((c) => ({ categoria: c.categoria, monto: c.monto })) : presupuestos;
  for (const p of fuente) m.set(p.categoria, r2((m.get(p.categoria) ?? 0) + (Number(p.monto) || 0)));
  return m;
}

export interface FilaCategoria {
  categoria: CategoriaObra;
  titulo: string;
  presupuesto: number;
  gastado: number;
  pagado: number;
  /** % gastado del presupuesto. */
  pct: number | null;
}

/** Presupuesto contra gastado de una obra por categoría (solo las que tienen algo). */
export function filasCategoria(presupuesto: Map<CategoriaObra, number>, real: RealMes[]): FilaCategoria[] {
  const g = new Map<CategoriaObra, { r: number; p: number }>();
  for (const r of real) {
    const x = g.get(r.categoria) ?? { r: 0, p: 0 };
    x.r += Number(r.real) || 0;
    x.p += Number(r.pagado) || 0;
    g.set(r.categoria, x);
  }
  return CATEGORIAS_OBRA.map(({ clave }) => {
    const p = presupuesto.get(clave) ?? 0;
    const x = g.get(clave) ?? { r: 0, p: 0 };
    return { categoria: clave, titulo: TITULO_CATEGORIA[clave], presupuesto: r2(p), gastado: r2(x.r), pagado: r2(x.p), pct: pctDe(x.r, p) };
  }).filter((f) => f.presupuesto > 0 || Math.abs(f.gastado) >= 0.01);
}

export interface PuntoCurva {
  mes: string;
  presupuesto: number;
  gastado: number;
  presupuestoAcum: number;
  gastadoAcum: number;
}

/** Curva mensual acumulada: presupuesto repartido por mes contra lo gastado. */
export function curvaMensual(presupuestos: PresupuestoObra[], real: RealMes[]): PuntoCurva[] {
  const p = new Map<string, number>();
  for (const x of presupuestoPorMes(presupuestos)) p.set(x.mes, (p.get(x.mes) ?? 0) + x.monto);
  const g = new Map<string, number>();
  for (const r of real) g.set(r.mes, (g.get(r.mes) ?? 0) + (Number(r.real) || 0));
  const meses = [...new Set([...p.keys(), ...g.keys()])].sort();
  let pa = 0;
  let ga = 0;
  return meses.map((mes) => {
    const pm = r2(p.get(mes) ?? 0);
    const gm = r2(g.get(mes) ?? 0);
    pa = r2(pa + pm);
    ga = r2(ga + gm);
    return { mes, presupuesto: pm, gastado: gm, presupuestoAcum: pa, gastadoAcum: ga };
  });
}

// ---------- texto de la segunda hoja ----------

/** "Etiqueta: valor" por renglón → pares; un renglón sin dos puntos queda sin etiqueta. */
export function paresCondiciones(texto: string | null | undefined): { etiqueta: string; valor: string }[] {
  return (texto ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const i = l.indexOf(":");
      return i > 0 && i < 40 ? { etiqueta: l.slice(0, i).trim(), valor: l.slice(i + 1).trim() } : { etiqueta: "", valor: l };
    });
}

/** Un renglón por viñeta (quita guiones o viñetas al inicio). */
export function vinetas(texto: string | null | undefined): string[] {
  return (texto ?? "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-•*·]|\d+[.)])\s*/, "").trim())
    .filter(Boolean);
}

/** "Nombre | Puesto" por renglón. */
export function firmas(texto: string | null | undefined): { nombre: string; puesto: string }[] {
  return (texto ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [nombre, ...resto] = l.split("|");
      return { nombre: nombre.trim(), puesto: resto.join("|").trim() };
    })
    .slice(0, 4);
}

/** Lee conceptos pegados de Excel: Bloque · Concepto · Categoría · Monto · IVA %. */
export function conceptosPegados(texto: string, ordenInicial = 0): { conceptos: ConceptoPresupuesto[]; errores: string[] } {
  const conceptos: ConceptoPresupuesto[] = [];
  const errores: string[] = [];
  const categoriaDe = (t: string): CategoriaObra | null => {
    const s = t
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .trim();
    if (!s) return null;
    const c = CATEGORIAS_OBRA.find((x) => x.clave === s.replace(/\s+/g, "_") || x.titulo.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase() === s);
    if (c) return c.clave;
    if (s.startsWith("mater")) return "materiales";
    if (s.startsWith("mano")) return "mano_obra";
    if (s.startsWith("subcon")) return "subcontratos";
    if (s.startsWith("renta") || s.startsWith("equipo")) return "renta_equipo";
    if (s.startsWith("flete")) return "fletes";
    if (s.startsWith("indir") || s.startsWith("comis")) return "indirectos";
    return null;
  };
  const numero = (t: string) => {
    const s = (t ?? "").replace(/[$,\s]/g, "").replace(/%$/, "");
    return s === "" ? NaN : Number(s);
  };
  texto
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .forEach((l, i) => {
      const c = l.split("\t").map((x) => x.trim());
      if (c.length < 4) {
        errores.push(`Renglón ${i + 1}: faltan columnas (Bloque, Concepto, Categoría, Monto, IVA %).`);
        return;
      }
      const monto = numero(c[3]);
      if (!Number.isFinite(monto)) {
        if (i === 0) return; // encabezados
        errores.push(`Renglón ${i + 1}: el monto "${c[3]}" no es un número.`);
        return;
      }
      const categoria = categoriaDe(c[2]) ?? categoriaDe(c[0]);
      if (!categoria) {
        errores.push(`Renglón ${i + 1}: no reconozco la categoría "${c[2]}".`);
        return;
      }
      const iva = c[4] != null && c[4] !== "" ? numero(c[4]) : 0;
      conceptos.push({
        bloque: c[0] || TITULO_CATEGORIA[categoria],
        concepto: c[1],
        categoria,
        monto: r2(monto),
        iva_tasa: Number.isFinite(iva) ? (iva > 1 ? iva / 100 : iva) : 0,
        orden: ordenInicial + conceptos.length + 1,
      });
    });
  return { conceptos, errores };
}

// ---------- gráficas (SVG) ----------

/** Colores por bloque en orden fijo; la utilidad siempre en verde. */
export const COLORES_BLOQUE = ["#7c3aed", "#2563eb", "#d97706", "#0d9488", "#db2777", "#475569", "#0891b2", "#a16207"];
export const COLOR_UTILIDAD = "#16a34a";

function esc(t: string | number | null | undefined): string {
  return String(t ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function dinero(n: number | null | undefined, decimales = 0): string {
  const v = Number(n) || 0;
  return `${v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString("es-MX", { minimumFractionDigits: decimales, maximumFractionDigits: decimales })}`;
}
const pctTxt = (n: number | null | undefined) => (n == null ? "—" : `${n.toLocaleString("es-MX", { maximumFractionDigits: 1 })} %`);

/** Abrevia un monto para un eje: 1.2 M, 350 mil. */
export function abreviar(n: number): string {
  const a = Math.abs(n);
  if (a >= 1_000_000) return `${(n / 1_000_000).toLocaleString("es-MX", { maximumFractionDigits: 1 })} M`;
  if (a >= 1_000) return `${Math.round(n / 1_000).toLocaleString("es-MX")} mil`;
  return String(Math.round(n));
}

/** Barra apilada "¿A dónde se va el precio de venta?" con leyenda. */
export function svgReparto(r: ResumenPresupuesto, ancho = 720): string {
  const venta = r.venta.subtotal;
  if (!(venta > 0)) return "";
  const tramos = r.bloques.map((b, i) => ({ nombre: b.nombre, monto: b.subtotal, color: COLORES_BLOQUE[i % COLORES_BLOQUE.length] }));
  if (r.utilidad > 0) tramos.push({ nombre: "Utilidad", monto: r.utilidad, color: COLOR_UTILIDAD });
  const total = Math.max(venta, r.costo.subtotal);
  const alto = 34;
  let x = 0;
  const rects: string[] = [];
  for (const t of tramos) {
    const w = (Math.max(t.monto, 0) / total) * ancho;
    if (w <= 0) continue;
    const p = Math.round((t.monto / venta) * 100);
    rects.push(
      `<rect x="${x.toFixed(1)}" y="0" width="${Math.max(w - 2, 0.5).toFixed(1)}" height="${alto}" rx="3" fill="${t.color}"><title>${esc(t.nombre)}: ${dinero(t.monto)} (${p} %)</title></rect>` +
        (w > 34 ? `<text x="${(x + w / 2 - 1).toFixed(1)}" y="${alto / 2 + 4}" text-anchor="middle" font-size="11" font-weight="600" fill="#fff">${p}%</text>` : ""),
    );
    x += w;
  }
  const leyenda = tramos
    .map((t) => `<span class="ley"><i style="background:${t.color}"></i>${esc(t.nombre)} · ${Math.round((t.monto / venta) * 100)} %</span>`)
    .join("");
  return `<svg viewBox="0 0 ${ancho} ${alto}" width="100%" role="img" aria-label="Reparto del precio de venta">${rects.join("")}</svg><div class="leyenda">${leyenda}</div>`;
}

/** Barras horizontales pareadas: presupuesto (claro) y gastado (oscuro) por categoría. */
export function svgPresupuestoVsGasto(filas: FilaCategoria[], ancho = 720): string {
  if (!filas.length) return "";
  const etiqueta = 150;
  const valores = 110;
  const zona = ancho - etiqueta - valores;
  const max = Math.max(...filas.map((f) => Math.max(f.presupuesto, f.gastado)), 1);
  const alto = filas.length * 40 + 8;
  const partes = filas.map((f, i) => {
    const y = i * 40 + 4;
    const wp = (f.presupuesto / max) * zona;
    const wg = (Math.max(f.gastado, 0) / max) * zona;
    const rebasa = f.presupuesto > 0 && f.gastado > f.presupuesto;
    return (
      `<text x="0" y="${y + 15}" font-size="11" fill="#334155">${esc(f.titulo)}</text>` +
      `<rect x="${etiqueta}" y="${y}" width="${Math.max(wp, 0.5).toFixed(1)}" height="13" rx="3" fill="#cbd5e1"><title>Presupuesto ${dinero(f.presupuesto)}</title></rect>` +
      `<rect x="${etiqueta}" y="${y + 16}" width="${Math.max(wg, 0.5).toFixed(1)}" height="13" rx="3" fill="${rebasa ? "#dc2626" : "#2563eb"}"><title>Gastado ${dinero(f.gastado)}</title></rect>` +
      `<text x="${ancho}" y="${y + 11}" font-size="10" text-anchor="end" fill="#64748b">${dinero(f.presupuesto)}</text>` +
      `<text x="${ancho}" y="${y + 27}" font-size="10" text-anchor="end" fill="${rebasa ? "#b91c1c" : "#0f172a"}">${dinero(f.gastado)}${f.pct != null ? ` · ${Math.round(f.pct)}%` : ""}</text>`
    );
  });
  return (
    `<svg viewBox="0 0 ${ancho} ${alto}" width="100%" role="img" aria-label="Presupuesto contra gastado por categoría">${partes.join("")}</svg>` +
    `<div class="leyenda"><span class="ley"><i style="background:#cbd5e1"></i>Presupuesto</span><span class="ley"><i style="background:#2563eb"></i>Gastado</span><span class="ley"><i style="background:#dc2626"></i>Gastado arriba del presupuesto</span></div>`
  );
}

/** Líneas acumuladas por mes: presupuesto (gris, punteada) y gastado (azul). */
export function svgCurva(puntos: PuntoCurva[], hoyMes: string, ancho = 720): string {
  if (!puntos.length) return "";
  const alto = 200;
  const izq = 56;
  const abajo = 24;
  const arriba = 8;
  const zonaX = ancho - izq - 10;
  const zonaY = alto - abajo - arriba;
  const max = Math.max(...puntos.map((p) => Math.max(p.presupuestoAcum, p.gastadoAcum)), 1);
  const paso = puntos.length > 1 ? zonaX / (puntos.length - 1) : 0;
  const X = (i: number) => izq + (puntos.length > 1 ? i * paso : zonaX / 2);
  const Y = (v: number) => arriba + zonaY - (v / max) * zonaY;
  const lineas = [0, 0.25, 0.5, 0.75, 1]
    .map((f) => `<line x1="${izq}" x2="${ancho - 10}" y1="${Y(max * f).toFixed(1)}" y2="${Y(max * f).toFixed(1)}" stroke="#e2e8f0"/><text x="${izq - 6}" y="${(Y(max * f) + 3).toFixed(1)}" font-size="9" text-anchor="end" fill="#64748b">${abreviar(max * f)}</text>`)
    .join("");
  const camino = (k: "presupuestoAcum" | "gastadoAcum", hasta: number) =>
    puntos
      .slice(0, hasta)
      .map((p, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(p[k]).toFixed(1)}`)
      .join(" ");
  const nGastado = Math.max(puntos.filter((p) => p.mes <= hoyMes).length, 1);
  const meses = puntos
    .map((p, i) => (puntos.length <= 14 || i % Math.ceil(puntos.length / 12) === 0 ? `<text x="${X(i).toFixed(1)}" y="${alto - 8}" font-size="9" text-anchor="middle" fill="#64748b">${esc(nombreMes(p.mes))}</text>` : ""))
    .join("");
  const ultimo = puntos[nGastado - 1];
  return (
    `<svg viewBox="0 0 ${ancho} ${alto}" width="100%" role="img" aria-label="Presupuesto y gastado acumulados por mes">${lineas}` +
    `<path d="${camino("presupuestoAcum", puntos.length)}" fill="none" stroke="#94a3b8" stroke-width="2" stroke-dasharray="5 4"/>` +
    `<path d="${camino("gastadoAcum", nGastado)}" fill="none" stroke="#2563eb" stroke-width="2.5"/>` +
    puntos
      .slice(0, nGastado)
      .map((p, i) => `<circle cx="${X(i).toFixed(1)}" cy="${Y(p.gastadoAcum).toFixed(1)}" r="3.5" fill="#2563eb" stroke="#fff" stroke-width="1.5"><title>${esc(nombreMes(p.mes))}: gastado ${dinero(p.gastadoAcum)} · presupuesto ${dinero(p.presupuestoAcum)}</title></circle>`)
      .join("") +
    (ultimo ? `<text x="${(X(nGastado - 1) + 6).toFixed(1)}" y="${(Y(ultimo.gastadoAcum) - 6).toFixed(1)}" font-size="10" font-weight="600" fill="#1d4ed8">${abreviar(ultimo.gastadoAcum)}</text>` : "") +
    `${meses}</svg>` +
    `<div class="leyenda"><span class="ley"><i style="background:#94a3b8"></i>Presupuesto acumulado</span><span class="ley"><i style="background:#2563eb"></i>Gastado acumulado</span></div>`
  );
}

export interface AvanceReporte {
  fisico: number | null;
  estimado: number | null;
  cobrado: number | null;
  gastado: number | null;
}

/** Barras 0–100 %: avance físico, estimado, cobrado (del contrato) y gastado (del presupuesto). */
export function svgAvance(a: AvanceReporte, ancho = 720): string {
  const filas: [string, number | null, string][] = [
    ["Avance físico", a.fisico, "#0d9488"],
    ["Estimado (del contrato)", a.estimado, "#7c3aed"],
    ["Cobrado (del contrato)", a.cobrado, COLOR_UTILIDAD],
    ["Gastado (del presupuesto)", a.gastado, a.gastado != null && a.fisico != null && a.gastado > a.fisico + 10 ? "#dc2626" : "#2563eb"],
  ];
  const etiqueta = 170;
  const zona = ancho - etiqueta - 60;
  const alto = filas.length * 26 + 4;
  const partes = filas.map(([t, v, color], i) => {
    const y = i * 26 + 2;
    const w = v == null ? 0 : (Math.min(Math.max(v, 0), 120) / 120) * zona;
    return (
      `<text x="0" y="${y + 14}" font-size="11" fill="#334155">${esc(t)}</text>` +
      `<rect x="${etiqueta}" y="${y + 2}" width="${zona}" height="16" rx="4" fill="#f1f5f9"/>` +
      (v == null ? "" : `<rect x="${etiqueta}" y="${y + 2}" width="${Math.max(w, 1).toFixed(1)}" height="16" rx="4" fill="${color}"/>`) +
      `<text x="${ancho}" y="${y + 14}" font-size="11" font-weight="600" text-anchor="end" fill="#0f172a">${v == null ? "sin dato" : pctTxt(v)}</text>`
    );
  });
  const cien = etiqueta + (100 / 120) * zona;
  return `<svg viewBox="0 0 ${ancho} ${alto}" width="100%" role="img" aria-label="Avance físico contra estimado, cobrado y gastado">${partes.join("")}<line x1="${cien.toFixed(1)}" x2="${cien.toFixed(1)}" y1="0" y2="${alto}" stroke="#94a3b8" stroke-dasharray="3 3"/><text x="${cien.toFixed(1)}" y="${alto}" font-size="8" fill="#64748b" text-anchor="middle">100 %</text></svg>`;
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
export function nombreMes(mes: string): string {
  const [a, m] = mes.split("-").map(Number);
  return `${MESES[(m || 1) - 1]} ${String(a).slice(2)}`;
}

// ---------- documento ----------

export interface DatosReportePresupuesto {
  obra: string;
  subtitulo: string | null;
  folio: string | null;
  fecha: string;
  empresa: { nombre: string; razon_social?: string | null; logo?: string | null };
  cliente: string | null;
  ventaSubtotal: number;
  ivaTasa: number;
  conceptos: ConceptoPresupuesto[];
  presupuestos: PresupuestoObra[];
  real: RealMes[];
  avance: AvanceReporte;
  /** Para el texto bajo las gráficas: lo que va de la obra. */
  estimado: number;
  cobrado: number;
  condiciones: string | null;
  bases: string | null;
  puntos: string | null;
  firmas: string | null;
  hoyMes: string;
}

function fechaLarga(iso: string): string {
  const [a, m, d] = iso.slice(0, 10).split("-").map(Number);
  const meses = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
  return `${d} de ${meses[(m || 1) - 1]} de ${a}`;
}

/** HTML carta del reporte, listo para imprimir o guardar como PDF. */
export function htmlPresupuestoObra(d: DatosReportePresupuesto): string {
  const r = resumenPresupuesto(d.conceptos, d.ventaSubtotal, d.ivaTasa);
  const cats = filasCategoria(presupuestoPorCategoria(d.conceptos, d.presupuestos), d.real);
  const curva = curvaMensual(d.presupuestos, d.real);
  const gastado = cats.reduce((s, f) => s + f.gastado, 0);
  const presupuestoTotal = cats.reduce((s, f) => s + f.presupuesto, 0);
  const empresa = d.empresa.razon_social || d.empresa.nombre;
  const encabezado = `<header>${d.empresa.logo ? `<img src="${esc(d.empresa.logo)}" alt="">` : `<b>${esc(d.empresa.nombre)}</b>`}<div class="der">Presupuesto de obra${d.folio ? ` · Pedido ${esc(d.folio)}` : ""}<br>${esc(fechaLarga(d.fecha))}</div></header>`;
  const pie = (n: number) => `<footer>${esc(empresa)} · Documento interno para Dirección General · Importes en MXN sin IVA salvo indicación · Página ${n}</footer>`;

  const tarjetas = `<div class="tarjetas">
    <div class="t"><span>Precio de venta</span><b>${dinero(r.venta.subtotal)}</b><small>${dinero(r.venta.total)} con IVA</small></div>
    <div class="t"><span>Costo total</span><b>${dinero(r.costo.subtotal)}</b><small>${pctTxt(r.costoPct)} de la venta</small></div>
    <div class="t verde"><span>Utilidad estimada</span><b>${dinero(r.utilidad)}</b><small>antes de ISR de la empresa</small></div>
    <div class="t verde"><span>Margen</span><b>${pctTxt(r.margen)}</b><small>sobre el precio de venta</small></div>
  </div>`;

  const filasTabla = r.bloques
    .map((b, i) => {
      const color = COLORES_BLOQUE[i % COLORES_BLOQUE.length];
      const titulo = `<tr class="bloque"><td colspan="5"><i style="background:${color}"></i>${i + 1}. ${esc(b.nombre)}</td></tr>`;
      const lineas = b.conceptos
        .map((c) => `<tr><td class="concepto">${esc(c.concepto)}${c.notas ? `<small>${esc(c.notas)}</small>` : ""}</td><td>${dinero(c.monto)}</td><td>${c.iva ? dinero(c.iva) : "—"}</td><td>${dinero(c.total)}</td><td>${pctTxt(c.pct)}</td></tr>`)
        .join("");
      const sub = b.conceptos.length > 1 ? `<tr class="sub"><td>Subtotal ${esc(b.nombre.toLowerCase())}</td><td>${dinero(b.subtotal)}</td><td>${b.iva ? dinero(b.iva) : "—"}</td><td>${dinero(b.total)}</td><td>${pctTxt(b.pct)}</td></tr>` : "";
      return titulo + lineas + sub;
    })
    .join("");
  const tabla = `<table class="resumen"><thead><tr><th>Concepto</th><th>Sin IVA</th><th>IVA</th><th>Total</th><th>% venta</th></tr></thead><tbody>${filasTabla}
    <tr class="total"><td>COSTO TOTAL</td><td>${dinero(r.costo.subtotal)}</td><td>${dinero(r.costo.iva)}</td><td>${dinero(r.costo.total)}</td><td>${pctTxt(r.costoPct)}</td></tr>
    <tr class="total"><td>PRECIO DE VENTA</td><td>${dinero(r.venta.subtotal)}</td><td>${dinero(r.venta.iva)}</td><td>${dinero(r.venta.total)}</td><td>100 %</td></tr>
    <tr class="total verde"><td>UTILIDAD ESTIMADA</td><td>${dinero(r.utilidad)}</td><td></td><td></td><td>${pctTxt(r.margen)}</td></tr>
  </tbody></table>`;

  const cond = paresCondiciones(d.condiciones);
  const bases = vinetas(d.bases);
  const puntos = vinetas(d.puntos);
  const fs = firmas(d.firmas);

  const graficas = `<h2>Así va la obra</h2>
    <p class="nota">Gastado = OC, OS y mano de obra de la obra en el sistema (sin IVA), contra este presupuesto. Va gastado ${dinero(gastado)} de ${dinero(presupuestoTotal)} (${pctTxt(presupuestoTotal > 0 ? Math.round((gastado / presupuestoTotal) * 1000) / 10 : null)}); estimado ${dinero(d.estimado)} y cobrado ${dinero(d.cobrado)} del contrato.</p>
    <div class="caja"><h3>Avance físico contra estimado, cobrado y gastado</h3>${svgAvance(d.avance)}</div>
    ${cats.length ? `<div class="caja"><h3>Presupuesto contra gastado por categoría</h3>${svgPresupuestoVsGasto(cats)}</div>` : ""}
    ${curva.length ? `<div class="caja"><h3>Presupuesto y gastado acumulados por mes</h3>${svgCurva(curva, d.hoyMes)}</div>` : ""}`;

  const segunda = `${cond.length ? `<h2>Condiciones del pedido</h2><table class="cond">${cond.map((c) => `<tr><th>${esc(c.etiqueta)}</th><td>${esc(c.valor)}</td></tr>`).join("")}</table>` : ""}
    ${bases.length ? `<h2>Bases del presupuesto</h2><ul>${bases.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : ""}
    ${puntos.length ? `<div class="aviso"><h3>Puntos a considerar</h3><ul>${puntos.map((b) => `<li>${esc(b)}</li>`).join("")}</ul></div>` : ""}
    ${fs.length ? `<div class="firmas">${fs.map((f) => `<div><span></span><b>${esc(f.nombre)}</b><small>${esc(f.puesto)}</small></div>`).join("")}</div>` : ""}`;

  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Presupuesto ${esc(d.folio ?? d.obra)}</title><style>
  @page { size: letter; margin: 14mm 14mm 16mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; color: #0f172a; font-size: 10.5px; margin: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .hoja { page-break-after: always; position: relative; min-height: 244mm; padding-bottom: 10mm; }
  .hoja:last-child { page-break-after: auto; }
  header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #0f172a; padding-bottom: 6px; margin-bottom: 12px; }
  header img { max-height: 40px; max-width: 180px; }
  header .der { text-align: right; font-size: 10px; color: #475569; }
  footer { position: absolute; bottom: 0; left: 0; right: 0; font-size: 8.5px; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 4px; }
  h1 { font-size: 20px; margin: 0; }
  .subt { color: #475569; margin: 2px 0 10px; }
  h2 { font-size: 13px; margin: 14px 0 6px; border-bottom: 1px solid #e2e8f0; padding-bottom: 3px; }
  h3 { font-size: 11px; margin: 0 0 6px; color: #334155; }
  .tarjetas { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 10px; }
  .t { border: 1px solid #e2e8f0; border-radius: 8px; padding: 8px; }
  .t span { display: block; font-size: 9.5px; color: #64748b; text-transform: uppercase; letter-spacing: .03em; }
  .t b { display: block; font-size: 17px; margin: 2px 0; }
  .t small { color: #64748b; font-size: 9.5px; }
  .t.verde b { color: #15803d; }
  .leyenda { display: flex; flex-wrap: wrap; gap: 4px 12px; margin-top: 6px; font-size: 9.5px; color: #334155; }
  .ley i, .bloque i { display: inline-block; width: 9px; height: 9px; border-radius: 2px; margin-right: 4px; vertical-align: -1px; }
  table { width: 100%; border-collapse: collapse; }
  .resumen th { text-align: right; font-size: 9.5px; color: #64748b; border-bottom: 1px solid #cbd5e1; padding: 4px; }
  .resumen th:first-child { text-align: left; }
  .resumen td { padding: 2px 4px; text-align: right; border-bottom: 1px solid #f1f5f9; white-space: nowrap; }
  .resumen td:first-child { text-align: left; white-space: normal; }
  .resumen td.concepto { padding-left: 16px; }
  .resumen td small { color: #64748b; font-size: 8.5px; margin-left: 6px; }
  .resumen tr.bloque td { font-weight: 700; background: #f8fafc; padding-top: 4px; }
  .resumen tr.sub td { font-weight: 600; border-top: 1px solid #cbd5e1; }
  .resumen tr.total td { font-weight: 700; border-top: 1.5px solid #0f172a; background: #f8fafc; }
  .resumen tr.verde td { color: #15803d; }
  .caja { border: 1px solid #e2e8f0; border-radius: 8px; padding: 8px 10px; margin-bottom: 8px; page-break-inside: avoid; }
  .nota { color: #475569; font-size: 10px; margin: 0 0 8px; }
  .cond th { text-align: left; width: 28%; color: #334155; vertical-align: top; padding: 4px 6px 4px 0; border-bottom: 1px solid #f1f5f9; }
  .cond td { padding: 4px 0; border-bottom: 1px solid #f1f5f9; }
  ul { margin: 4px 0 8px 16px; padding: 0; } li { margin: 2px 0; }
  .aviso { border: 1px solid #fcd34d; background: #fffbeb; border-radius: 8px; padding: 8px 10px; margin-top: 10px; }
  .firmas { display: flex; gap: 20px; margin-top: 46px; }
  .firmas div { flex: 1; text-align: center; }
  .firmas span { display: block; border-top: 1px solid #0f172a; margin-bottom: 4px; }
  .firmas small { display: block; color: #64748b; }
  </style></head><body>
  <section class="hoja">${encabezado}
    <h1>${esc(d.obra)}</h1>
    <p class="subt">${esc(d.subtitulo || `Presupuesto de obra para autorización${d.folio ? ` · Pedido ${d.folio}` : ""}${d.cliente ? ` · ${d.cliente}` : ""}`)}</p>
    ${tarjetas}
    ${r.venta.subtotal > 0 && r.bloques.length ? `<div class="caja"><h3>¿A dónde se va el precio de venta?</h3>${svgReparto(r)}</div>` : ""}
    <h2>Resumen por bloque</h2>${r.bloques.length ? tabla : `<p class="nota">Sin conceptos capturados.</p>`}
    ${pie(1)}
  </section>
  <section class="hoja">${encabezado}${graficas}${pie(2)}</section>
  ${segunda.trim() ? `<section class="hoja">${encabezado}${segunda}${pie(3)}</section>` : ""}
  </body></html>`;
}

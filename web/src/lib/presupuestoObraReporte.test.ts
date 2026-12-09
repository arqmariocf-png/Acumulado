import { test } from "node:test";
import assert from "node:assert/strict";
import {
  conceptosPegados,
  curvaMensual,
  filasCategoria,
  firmas,
  htmlPresupuestoObra,
  paresCondiciones,
  presupuestoPorCategoria,
  resumenPresupuesto,
  svgAvance,
  svgReparto,
  vinetas,
  type ConceptoPresupuesto,
} from "./presupuestoObraReporte.ts";

// Presupuesto de ejemplo (datos ficticios).
const C = (bloque: string, concepto: string, categoria: ConceptoPresupuesto["categoria"], monto: number, iva: number, orden: number): ConceptoPresupuesto => ({ bloque, concepto, categoria, monto, iva_tasa: iva, orden });
const conceptos: ConceptoPresupuesto[] = [
  C("Comisión de venta", "Comisión 10 %", "indirectos", 100000, 0, 1),
  C("Materiales", "Perfiles", "materiales", 100000, 0.16, 2),
  C("Materiales", "Placas", "materiales", 200000, 0.16, 3),
  C("Materiales", "Tornillería y Hilti", "materiales", 50000, 0.16, 4),
  C("Materiales", "Incremento AEP → ERG 5 %", "materiales", 20000, 0.16, 5),
  C("Materiales", "Consumibles 5 %", "materiales", 30000, 0.16, 6),
  C("Mano de obra", "Sueldos 1-dic a 15-ene", "mano_obra", 120000, 0, 7),
  C("Mano de obra", "Impuestos y cuotas", "mano_obra", 40000, 0, 8),
  C("Mano de obra", "Sueldos 16-ene a 26-feb", "mano_obra", 110000, 0, 9),
  C("Mano de obra", "Impuestos y cuotas", "mano_obra", 30000, 0, 10),
  C("Indirectos", "Viáticos", "indirectos", 50000, 0, 11),
  C("Indirectos", "Costo de pagos en efectivo 2.5 %", "indirectos", 10000, 0, 12),
  C("Indirectos", "ISR 1.90 %", "indirectos", 19000, 0, 13),
  C("Indirectos", "Fianza de anticipo", "indirectos", 6000, 0.16, 14),
  C("Indirectos", "Fianza de cumplimiento", "indirectos", 3000, 0.16, 15),
  C("Indirectos", "Vicios ocultos (estimada)", "indirectos", 3000, 0.16, 16),
];

test("resumen por bloque cuadra", () => {
  const r = resumenPresupuesto(conceptos, 1500000, 0.16);
  assert.deepEqual(
    r.bloques.map((b) => [b.nombre, b.subtotal]),
    [
      ["Comisión de venta", 100000],
      ["Materiales", 400000],
      ["Mano de obra", 300000],
      ["Indirectos", 91000],
    ],
  );
  assert.equal(r.costo.subtotal, 891000);
  assert.equal(r.utilidad, 609000);
  assert.equal(r.margen, 40.6);
  assert.equal(r.costoPct, 59.4);
  assert.equal(r.venta.total, 1740000);
  assert.equal(r.bloques[1].iva, 64000);
  assert.equal(r.bloques[0].pct, 6.7);
});

test("presupuesto por categoría: conceptos o, sin ellos, lo capturado", () => {
  const m = presupuestoPorCategoria(conceptos, []);
  assert.equal(m.get("indirectos"), 191000);
  const p = presupuestoPorCategoria([], [{ proyecto_id: "o", categoria: "materiales", monto: 100, mes_inicio: "2026-11-01", mes_fin: "2026-12-01", reparto: "parejo" }]);
  assert.equal(p.get("materiales"), 100);
});

test("filas por categoría y curva acumulada", () => {
  const real = [
    { proyecto_id: "o", mes: "2026-11", categoria: "materiales" as const, real: 300, pagado: 100 },
    { proyecto_id: "o", mes: "2026-12", categoria: "materiales" as const, real: 200, pagado: 0 },
    { proyecto_id: "o", mes: "2026-12", categoria: "renta_equipo" as const, real: 50, pagado: 50 },
  ];
  const f = filasCategoria(new Map([["materiales", 1000]]), real);
  assert.deepEqual(
    f.map((x) => [x.categoria, x.presupuesto, x.gastado, x.pct]),
    [
      ["materiales", 1000, 500, 50],
      ["renta_equipo", 0, 50, null],
    ],
  );
  const c = curvaMensual([{ proyecto_id: "o", categoria: "materiales", monto: 1000, mes_inicio: "2026-11-01", mes_fin: "2026-12-01", reparto: "parejo" }], real);
  assert.deepEqual(
    c.map((p) => [p.mes, p.presupuestoAcum, p.gastadoAcum]),
    [
      ["2026-11", 500, 300],
      ["2026-12", 1000, 550],
    ],
  );
});

test("textos de la segunda hoja", () => {
  assert.deepEqual(paresCondiciones("Cliente: Cliente Uno\nEntrega: 26.02.2027\nsin etiqueta"), [
    { etiqueta: "Cliente", valor: "Cliente Uno" },
    { etiqueta: "Entrega", valor: "26.02.2027" },
    { etiqueta: "", valor: "sin etiqueta" },
  ]);
  assert.deepEqual(vinetas("- uno\n• dos\n\n3) tres"), ["uno", "dos", "tres"]);
  assert.deepEqual(firmas("Ana Pérez | Dirección de Finanzas\nLuis"), [
    { nombre: "Ana Pérez", puesto: "Dirección de Finanzas" },
    { nombre: "Luis", puesto: "" },
  ]);
});

test("pegar conceptos de Excel", () => {
  const { conceptos: cs, errores } = conceptosPegados("Bloque\tConcepto\tCategoría\tMonto\tIVA\nMateriales\tPerfiles\tMateriales\t$100,000\t16\nComisión de venta\tComisión\tcomision\t100000\t\nX\tY\tnada\t10\t0", 4);
  assert.equal(cs.length, 2);
  assert.deepEqual([cs[0].categoria, cs[0].monto, cs[0].iva_tasa, cs[0].orden], ["materiales", 100000, 0.16, 5]);
  assert.equal(cs[1].categoria, "indirectos");
  assert.equal(errores.length, 1);
});

test("gráficas y documento", () => {
  const r = resumenPresupuesto(conceptos, 1500000, 0.16);
  const svg = svgReparto(r);
  assert.match(svg, /Utilidad · 41 %/);
  assert.match(svgAvance({ fisico: 20, estimado: 30, cobrado: 30, gastado: null }), /sin dato/);
  const html = htmlPresupuestoObra({
    obra: "Obra de ejemplo",
    subtitulo: null,
    folio: "P-001",
    fecha: "2026-12-09",
    empresa: { nombre: "Empresa", razon_social: "Empresa, S.A. de C.V." },
    cliente: "Cliente Uno",
    ventaSubtotal: 1500000,
    ivaTasa: 0.16,
    conceptos,
    presupuestos: [],
    real: [],
    avance: { fisico: null, estimado: 0, cobrado: 0, gastado: 0 },
    estimado: 0,
    cobrado: 0,
    condiciones: "Cliente: Cliente <Uno>",
    bases: null,
    puntos: null,
    firmas: "Ana Pérez | Dirección de Finanzas",
    hoyMes: "2026-12",
  });
  assert.match(html, /9 de diciembre de 2026/);
  assert.match(html, /\$609,000/);
  assert.match(html, /Cliente &lt;Uno&gt;/);
  assert.match(html, /Página 3/);
});

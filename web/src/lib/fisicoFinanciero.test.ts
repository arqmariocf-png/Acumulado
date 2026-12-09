import { test } from "node:test";
import assert from "node:assert/strict";
import {
  avanceFisico,
  csvFisicoFinanciero,
  filaFisicoFinanciero,
  formaDesde,
  gastoAlTerminar,
  importesDoc,
  montoContratado,
  normalizarContrato,
  ordenarFilas,
  revisarContrato,
  semaforoCobro,
  totalesFF,
  type ContratoObra,
  type DocCobro,
} from "./fisicoFinanciero.ts";

function contrato(c: Partial<ContratoObra> = {}): ContratoObra {
  return {
    id: "o1", nombre: "Nave 40", tiene_ficha: true, tipo: "obra", empresa_id: "erg", empresa_obra: "erg",
    cliente_nombre: "Volkswagen", cliente_rfc: null, cliente_empresa_id: null, folio_contrato: null,
    monto_original: 1_000_000, costeo_subtotal: null, iva_tasa: 0.16, anticipo_pct: 0, retencion_pct: 0,
    fecha_inicio: null, fecha_fin: null, notas: null, actualizado_por_nombre: null, actualizado_en: null,
    convenios: [], convenios_monto: 0, convenios_iva: 0, catalogo_conceptos: 0, catalogo_importe: 0, catalogo_ejecutado: 0,
    catalogo_avance_en: null, gasto_iva: 0, gasto_iva_pagado: 0, gasto_oc_sin_desglose: 0, cobro: [],
    ventas_num: 0, ventas_subtotal: 0, ventas_total: 0, ...c,
  };
}
const doc = (d: Partial<DocCobro> = {}): DocCobro => ({
  origen: "cfdi", id: "d", tipo: "estimacion", cfdi_id: "c", folio: "A", fecha: "2026-11-30", metodo_pago: "PPD",
  subtotal: null, iva: null, retenciones: null, total: 0, retenido: 0, cobrado: 0, notas: null, cliente: null, ...d,
});

test("monto contratado: original + convenios, IVA con la tasa de cada uno; respaldo en costeo y catálogo", () => {
  const m = montoContratado(contrato({ convenios_monto: 200_000, convenios_iva: 32_000 }));
  assert.deepEqual(m, { original: 1_000_000, origen: "ficha", subtotal: 1_200_000, iva: 192_000, total: 1_392_000 });
  assert.equal(montoContratado(contrato({ monto_original: null, costeo_subtotal: 500_000 })).origen, "costeo");
  assert.equal(montoContratado(contrato({ monto_original: null, catalogo_importe: 80_000 })).subtotal, 80_000);
  assert.equal(montoContratado(contrato({ monto_original: null })).origen, null);
  // Tasa frontera 8 %.
  assert.equal(montoContratado(contrato({ iva_tasa: 0.08 })).iva, 80_000);
});

test("avance físico ponderado por el importe del catálogo; sin catálogo el de tareas", () => {
  assert.deepEqual(avanceFisico({ catalogo_importe: 1000, catalogo_ejecutado: 250 }, 90), { pct: 25, origen: "catalogo" });
  assert.deepEqual(avanceFisico({ catalogo_importe: 0, catalogo_ejecutado: 0 }, 40.04), { pct: 40, origen: "tareas" });
  assert.deepEqual(avanceFisico({ catalogo_importe: 0, catalogo_ejecutado: 0 }, null), { pct: null, origen: null });
});

test("importes de la factura: los del XML; sin desglose se separa con la tasa del contrato", () => {
  const real = importesDoc(doc({ subtotal: 95_000, iva: 15_200, retenciones: 5_700, total: 104_500 }), 0.16);
  assert.deepEqual(real, { subtotal: 95_000, iva: 15_200, retenciones: 5_700, total: 104_500, ivaEstimado: false });
  const est = importesDoc(doc({ origen: "cxc", total: 116_000, retenido: 5_000 }), 0.16);
  assert.deepEqual(est, { subtotal: 100_000, iva: 16_000, retenciones: 5_000, total: 116_000, ivaEstimado: true });
});

test("semáforo de cobro: estimado contra avance físico", () => {
  assert.equal(semaforoCobro(50, 52), "al_dia");
  assert.equal(semaforoCobro(40, 50), "lento");
  assert.equal(semaforoCobro(20, 50), "atrasado");
  assert.equal(semaforoCobro(null, 50), "sin_dato");
});

test("gasto al terminar: lo gastado más lo que falta del presupuesto; sin presupuesto, llevado al 100 %", () => {
  assert.equal(gastoAlTerminar(800_000, 300_000, 40), 780_000);
  assert.equal(gastoAlTerminar(800_000, 900_000, 100), 900_000);
  assert.equal(gastoAlTerminar(0, 200_000, 50), 400_000);
  assert.equal(gastoAlTerminar(0, 200_000, 5), null);
});

test("fila del reporte sin IVA y con IVA", () => {
  const c = contrato({
    catalogo_importe: 1_000_000, catalogo_ejecutado: 500_000,
    gasto_iva: 48_000, gasto_iva_pagado: 32_000,
    cobro: [doc({ subtotal: 300_000, iva: 48_000, retenciones: 0, total: 348_000, cobrado: 174_000 })],
  });
  const e = { contrato: c, fisicoRespaldo: 10, presupuesto: 800_000, gastado: 400_000, pagado: 300_000 };
  const sin = filaFisicoFinanciero(e, "sin");
  assert.equal(sin.fisicoPct, 50);
  assert.equal(sin.contratado, 1_000_000);
  assert.equal(sin.valorAvanzado, 500_000);
  assert.equal(sin.estimado, 300_000);
  assert.equal(sin.estimadoPct, 30);
  assert.equal(sin.cobrado, 150_000);
  assert.equal(sin.porCobrar, 850_000);
  assert.equal(sin.porEstimar, 200_000);
  assert.equal(sin.semaforoCobro, "atrasado");
  assert.equal(sin.gastadoPct, 50);
  assert.equal(sin.semaforoGasto, "en_linea");
  assert.equal(sin.gastoAlTerminar, 800_000);
  assert.equal(sin.utilidadEsperada, 200_000);
  assert.equal(sin.margenPct, 20);

  const con = filaFisicoFinanciero(e, "con");
  assert.equal(con.contratado, 1_160_000);
  assert.equal(con.valorAvanzado, 580_000);
  assert.equal(con.estimado, 348_000);
  assert.equal(con.cobrado, 174_000);
  assert.equal(con.porCobrar, 986_000);
  // IVA real del gasto (12 % porque la mano de obra no lleva).
  assert.equal(con.gastado, 448_000);
  assert.equal(con.pagado, 332_000);
  assert.equal(con.presupuesto, 896_000);
  // La utilidad siempre sin IVA.
  assert.equal(con.utilidadEsperada, 200_000);
});

test("totales, orden y CSV", () => {
  const a = filaFisicoFinanciero({ contrato: contrato({ id: "a", nombre: "A" }), fisicoRespaldo: 50, presupuesto: 100, gastado: 200, pagado: 0 }, "sin");
  const b = filaFisicoFinanciero({ contrato: contrato({ id: "b", nombre: "B", monto_original: 5 }), fisicoRespaldo: 0, presupuesto: 100, gastado: 0, pagado: 0 }, "sin");
  const t = totalesFF([a, b]);
  assert.equal(t.obras, 2);
  assert.equal(t.gastado, 200);
  assert.equal(t.alertasGasto, 1);
  assert.equal(ordenarFilas([b, a])[0].contrato.nombre, "A");
  const csv = csvFisicoFinanciero([a], new Map([["erg", "ERG"]]));
  assert.match(csv.split("\n")[0], /Contratado \(sin IVA\)/);
  assert.match(csv.split("\n")[1], /^A,ERG,obra,Volkswagen,1000000,50,/);
});

test("revisar la ficha del contrato y la forma inicial", () => {
  const f = formaDesde(contrato({ anticipo_pct: 30 }));
  assert.equal(f.iva_tasa, "16");
  const ok = revisarContrato({ ...f, monto_original: "$1,250,000.50", cliente_rfc: "vme640813hf6" });
  assert.ok("ok" in ok);
  if ("ok" in ok) {
    assert.equal(ok.ok.monto_original, 1250000.5);
    assert.equal(ok.ok.iva_tasa, 0.16);
    assert.equal(ok.ok.anticipo_pct, 30);
    assert.equal(ok.ok.cliente_rfc, "VME640813HF6");
  }
  assert.deepEqual(revisarContrato({ ...f, iva_tasa: "80" }), { error: "La tasa de IVA va de 0 a 50 %." });
  assert.deepEqual(revisarContrato({ ...f, cliente_rfc: "XX" }), { error: "El RFC del cliente no tiene el formato del SAT." });
  assert.deepEqual(revisarContrato({ ...f, cliente_empresa_id: "erg" }), { error: "El cliente no puede ser la misma empresa que contrata." });
  assert.deepEqual(revisarContrato({ ...f, fecha_inicio: "2026-12-01", fecha_fin: "2026-11-01" }), { error: "La fecha de término no puede ser antes del inicio." });
});

test("normaliza lo que regresa la función (números como texto)", () => {
  const c = normalizarContrato({ ...contrato(), monto_original: "1500.50", iva_tasa: "0.08", cobro: [{ ...doc(), total: "116", subtotal: "100", cobrado: "0" }] } as unknown as Record<string, unknown>);
  assert.equal(c.monto_original, 1500.5);
  assert.equal(c.iva_tasa, 0.08);
  assert.equal(c.cobro[0].subtotal, 100);
  const v = normalizarContrato({ ...contrato(), ventas_num: "3", ventas_total: "1160.5" } as unknown as Record<string, unknown>);
  assert.equal(v.ventas_num, 3);
  assert.equal(v.ventas_total, 1160.5);
});

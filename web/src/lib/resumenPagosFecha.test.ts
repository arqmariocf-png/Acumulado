import { test } from "node:test";
import assert from "node:assert/strict";
import { csvResumen, cumplimiento, resumenPorEmpresa, resumenPorFecha, totalResumen, type PagoResumen } from "./resumenPagosFecha.ts";

const p = (id: string, prog: string, pagado: string | null, monto: number, extra: Partial<PagoResumen> = {}): PagoResumen => ({
  id,
  empresa: "AEP",
  monto,
  fecha_programada: prog,
  pagado_en: pagado,
  estatus: pagado ? "pagado" : "pendiente",
  metodo: "transferencia",
  ...extra,
});

test("programado contra pagado por día", () => {
  const pagos = [
    p("a", "2026-12-28", "2026-12-28", 100), // a tiempo
    p("b", "2026-12-28", "2026-12-29", 50), // tarde
    p("c", "2026-12-28", null, 30), // pendiente
    p("d", "2026-12-30", "2026-12-29", 20, { metodo: "efectivo" }), // adelantado
    p("e", "2026-12-28", null, 999, { estatus: "cancelado" }),
  ];
  const dias = resumenPorFecha(pagos, "2026-12-28", "2026-12-30");
  assert.deepEqual(dias.map((d) => d.fecha), ["2026-12-30", "2026-12-29", "2026-12-28"]);
  const d28 = dias[2];
  assert.deepEqual(d28.programado, { n: 3, monto: 180 });
  assert.equal(d28.programado_a_tiempo.monto, 100);
  assert.equal(d28.programado_tarde.monto, 50);
  assert.equal(d28.programado_pendiente.monto, 30);
  assert.deepEqual(d28.ejecutado, { n: 1, monto: 100 });
  assert.equal(cumplimiento(d28), 83);
  const d29 = dias[1];
  assert.deepEqual(d29.programado, { n: 0, monto: 0 });
  assert.deepEqual(d29.ejecutado, { n: 2, monto: 70 });
  assert.equal(d29.ejecutado_otra_fecha.monto, 70);
  assert.equal(d29.ejecutado_efectivo.monto, 20);
  assert.equal(cumplimiento(d29), null);
  assert.equal(dias[0].programado_a_tiempo.monto, 20); // pagado antes de su fecha = a tiempo
  const t = totalResumen(dias);
  assert.equal(t.programado.monto, 200);
  assert.equal(t.ejecutado.monto, 170);
});

test("fuera del rango no cuenta; por empresa y Excel", () => {
  const pagos = [p("a", "2026-12-01", "2026-12-28", 10), p("b", "2026-12-28", null, 5, { empresa: "CSC" })];
  const dias = resumenPorFecha(pagos, "2026-12-28", "2026-12-28");
  assert.equal(dias[0].programado.monto, 5);
  assert.equal(dias[0].ejecutado.monto, 10);
  const emp = resumenPorEmpresa(pagos, "2026-12-28", "2026-12-28");
  assert.deepEqual(emp.map((e) => e.empresa), ["AEP", "CSC"]);
  const csv = csvResumen(emp);
  assert.match(csv, /2026-12-28,AEP,0,0.00,0.00,0.00,0.00,,1,10.00,10.00,0.00/);
  assert.match(csv, /2026-12-28,CSC,1,5.00,0.00,0.00,5.00,0,0,0.00,0.00,0.00/);
});

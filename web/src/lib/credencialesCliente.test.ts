import { test } from "node:test";
import assert from "node:assert/strict";
import { estadoCredencial, textoEstado, revisarCredencial, peorEstadoPorPersona, ordenarCredenciales, diasParaVencer } from "./credencialesCliente.ts";

const hoy = "2026-12-01";

test("estadoCredencial: vencida, por vencer (≤30 días), vigente y sin fecha", () => {
  assert.equal(estadoCredencial("2026-11-30", hoy), "vencida");
  assert.equal(estadoCredencial("2026-12-01", hoy), "por_vencer");
  assert.equal(estadoCredencial("2026-12-31", hoy), "por_vencer");
  assert.equal(estadoCredencial("2027-01-01", hoy), "vigente");
  assert.equal(estadoCredencial(null, hoy), "sin_vencimiento");
  assert.equal(diasParaVencer("2027-01-01", hoy), 31);
});

test("textoEstado en español", () => {
  assert.equal(textoEstado("2026-11-30", hoy), "vencida hace 1 día");
  assert.equal(textoEstado("2026-12-01", hoy), "vence hoy");
  assert.equal(textoEstado("2026-12-11", hoy), "vence en 10 días");
  assert.equal(textoEstado(null, hoy), "sin vencimiento");
});

test("revisarCredencial pide cliente y fechas en orden", () => {
  assert.match(revisarCredencial({ cliente: " ", emitida: null, vence: null }) ?? "", /cliente/);
  assert.match(revisarCredencial({ cliente: "VW", emitida: "2026-12-01", vence: "2026-11-01" }) ?? "", /antes/);
  assert.equal(revisarCredencial({ cliente: "VW", emitida: "2026-01-01", vence: "2027-01-01" }), null);
});

test("peorEstadoPorPersona toma la peor y cuenta", () => {
  const base = { tipo: "Credencial de acceso", folio: null, emitida: null, notas: null };
  const m = peorEstadoPorPersona(
    [
      { ...base, id: "1", personal_id: "a", cliente: "VW", vence: "2027-06-01" },
      { ...base, id: "2", personal_id: "a", cliente: "Audi", vence: "2026-11-01" },
      { ...base, id: "3", personal_id: "b", cliente: "BBVA", vence: null },
    ],
    hoy,
  );
  assert.deepEqual(m.get("a"), { estado: "vencida", cuantas: 2 });
  assert.deepEqual(m.get("b"), { estado: "sin_vencimiento", cuantas: 1 });
});

test("ordenarCredenciales: primero lo que vence antes, sin fecha al final", () => {
  const r = ordenarCredenciales([
    { cliente: "Sin", vence: null },
    { cliente: "VW", vence: "2027-01-01" },
    { cliente: "Audi", vence: "2026-11-01" },
  ]);
  assert.deepEqual(r.map((x) => x.cliente), ["Audi", "VW", "Sin"]);
});

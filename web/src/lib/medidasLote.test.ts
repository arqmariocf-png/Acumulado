import { test } from "node:test";
import assert from "node:assert/strict";
import { filasDesdeMedidas, limpiarMedidas, llevaMedidas, textoMedidas, totalesMedidas } from "./medidasLote.ts";

test("limpia renglones, junta largos repetidos y ordena", () => {
  const r = limpiarMedidas([
    { largo: "3.60", piezas: "15" },
    { largo: "", piezas: "" },
    { largo: "2,70", piezas: "20" },
    { largo: "3.6", piezas: "5" },
  ]);
  assert.equal(r.error, null);
  assert.deepEqual(r.medidas, [
    { largo_m: 2.7, piezas: 20 },
    { largo_m: 3.6, piezas: 20 },
  ]);
  assert.deepEqual(totalesMedidas(r.medidas), { piezas: 40, metros: 126 });
  assert.equal(textoMedidas(r.medidas), "20 × 2.70 m · 20 × 3.60 m");
});

test("errores: falta dato y largo en centímetros", () => {
  assert.match(limpiarMedidas([{ largo: "2.7", piezas: "" }]).error ?? "", /Renglón 1/);
  assert.match(limpiarMedidas([{ largo: "270", piezas: "4" }]).error ?? "", /en metros/);
});

test("qué productos llevan medidas", () => {
  assert.equal(llevaMedidas({ tipo: "vigueta", nombre: "Vigueta reforzada 12 cm" }), true);
  assert.equal(llevaMedidas({ tipo: "bovedilla", nombre: "Bovedilla" }), false);
  assert.equal(llevaMedidas(null), false);
  assert.deepEqual(filasDesdeMedidas([]), [{ largo: "", piezas: "" }]);
});

test("siguiente folio de lote por empresa", async () => {
  const { siguienteFolioLote } = await import("./medidasLote.ts");
  assert.equal(siguienteFolioLote([]), "001");
  assert.equal(siguienteFolioLote(["001", "002", "004", "O05"]), "006");
  assert.equal(siguienteFolioLote(["Lote 0142"]), "0143");
  assert.equal(siguienteFolioLote([], "VBB"), "VBB-001");
  assert.equal(siguienteFolioLote(["MCC-001", "MCC-005"], "MCC"), "MCC-006");
});

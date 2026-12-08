import { test } from "node:test";
import assert from "node:assert/strict";
import { conceptosDesdeFilas, conceptosDesdeLibro, encabezadosCatalogo, importeCatalogo, numeroCelda, revisarConcepto } from "./catalogoObraExcel.ts";

test("numeroCelda acepta pesos y comas, no texto", () => {
  assert.equal(numeroCelda("$1,234.50"), 1234.5);
  assert.equal(numeroCelda(12), 12);
  assert.equal(numeroCelda("m2"), null);
  assert.equal(numeroCelda(""), null);
});

test("encuentra los encabezados aunque haya título arriba", () => {
  const filas = [
    ["PRESUPUESTO DE OBRA", null, null],
    ["Cliente: AUDI"],
    ["CLAVE", "DESCRIPCIÓN", "UNIDAD", "CANTIDAD", "P.U.", "IMPORTE"],
    ["A-01", "Demolición de firme", "m2", 120, "$350.00", 42000],
    ["", "CIMENTACIÓN", "", "", "", ""],
    ["A-02", "Concreto f'c 250", "m3", "15.5", 3200, 49600],
    ["", "SUBTOTAL", "", 1, 91600, 91600],
  ];
  const cs = conceptosDesdeFilas(filas);
  assert.equal(cs.length, 2);
  assert.deepEqual(cs[0], { clave: "A-01", concepto: "Demolición de firme", unidad: "m2", cantidad: 120, precio_unitario: 350 });
  assert.equal(cs[1].cantidad, 15.5);
  assert.equal(importeCatalogo(cs), 91600);
});

test("encabezados con precio unitario y avance", () => {
  const m = encabezadosCatalogo(["No.", "Concepto", "U.M.", "Cant.", "Precio unitario", "Cantidad ejecutada"]);
  assert.deepEqual(m, { clave: 0, concepto: 1, unidad: 2, cantidad: 3, pu: 4, ejecutado: 5 });
  const cs = conceptosDesdeFilas([["No.", "Concepto", "U.M.", "Cant.", "Precio unitario", "Cantidad ejecutada"], [1, "Muro", "m2", 10, 500, 4]]);
  assert.equal(cs[0].cantidad_ejecutada, 4);
  assert.equal(cs[0].clave, "1");
});

test("sin encabezados lee el orden de siempre", () => {
  const cs = conceptosDesdeFilas([
    ["A1", "Trazo", "m2", 10, 25],
    ["Limpieza", "lote", 1, 800],
  ]);
  assert.equal(cs.length, 2);
  assert.equal(cs[1].clave, null);
  assert.equal(cs[1].precio_unitario, 800);
});

test("de varias hojas toma la que tiene más conceptos", () => {
  const r = conceptosDesdeLibro([
    { nombre: "Portada", filas: [["Obra X"]] },
    { nombre: "Catálogo", filas: [["Concepto", "Unidad", "Cantidad", "PU"], ["Muro", "m2", 2, 3], ["Piso", "m2", 4, 5]] },
  ]);
  assert.equal(r?.hoja, "Catálogo");
  assert.equal(r?.conceptos.length, 2);
});

test("revisarConcepto", () => {
  assert.match(revisarConcepto({ concepto: "", cantidad: "1", precio_unitario: "1" }) ?? "", /concepto/);
  assert.match(revisarConcepto({ concepto: "x", cantidad: "a", precio_unitario: "1" }) ?? "", /cantidad/);
  assert.equal(revisarConcepto({ concepto: "x", cantidad: "1,000", precio_unitario: "$5", cantidad_ejecutada: "" }), null);
});

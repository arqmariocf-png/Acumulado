import { test } from "node:test";
import assert from "node:assert/strict";
import { filtrarObrasFusion, gruposObras, listaFusionMano, ordenarObrasParaConservar, puedeFusionarObras, resumenFusionObras, revisarFusionObras, type ObraFusion } from "./fusionObras.ts";

const obra = (o: Partial<ObraFusion>): ObraFusion => ({
  id: "x", nombre: "Obra", empresa_id: "csc", empresa: "CSC", cliente: null, activo: true, creada: "2026-01-01",
  oc: 0, ov: 0, requisiciones: 0, ...o,
});

test("solo con el permiso o el director general", () => {
  assert.equal(puedeFusionarObras({ modulos: ["fusion_proyectos"] }, false), true);
  assert.equal(puedeFusionarObras({ modulos: ["proyectos"] }, false), false);
  assert.equal(puedeFusionarObras(null, true), true);
});

test("agrupa las parejas parecidas por encima del umbral", () => {
  const g = gruposObras([{ a: "1", b: "2", similitud: 0.8 }, { a: "2", b: "3", similitud: 0.7 }, { a: "4", b: "5", similitud: 0.3 }], 0.6);
  assert.equal(g.length, 1);
  assert.deepEqual([...g[0].ids].sort(), ["1", "2", "3"]);
});

test("se sugiere conservar la activa y la más usada", () => {
  const m = new Map([
    ["a", obra({ id: "a", activo: false, oc: 50 })],
    ["b", obra({ id: "b", oc: 3 })],
    ["c", obra({ id: "c", oc: 10, ov: 2 })],
  ]);
  assert.deepEqual(ordenarObrasParaConservar(["a", "b", "c"], m), ["c", "b", "a"]);
});

test("buscador sin acentos y por palabras", () => {
  const l = [obra({ id: "1", nombre: "Abarrotes Neto Apetatitlán" }), obra({ id: "2", nombre: "Nave 40" })];
  assert.deepEqual(filtrarObrasFusion(l, "apetatitlan neto").map((o) => o.id), ["1"]);
  assert.equal(filtrarObrasFusion(l, "").length, 2);
});

test("revisa la selección y arma el resumen", () => {
  const d = obra({ id: "d", nombre: "CFE" });
  const o = obra({ id: "o", nombre: "C.F.E. Puebla", oc: 4, ov: 1, requisiciones: 2 });
  assert.equal(revisarFusionObras(undefined, [o]), "Elige la obra que se conserva.");
  assert.equal(revisarFusionObras(d, []), "Marca al menos una obra que sea la misma.");
  assert.equal(revisarFusionObras(d, [obra({ id: "e", empresa_id: "erg", empresa: "ERG" })]), null);
  assert.equal(revisarFusionObras(d, [o]), null);
  assert.match(resumenFusionObras(d, [o]), /Se conserva "CFE".*4 OC\/OS por nombre, 1 OV, 2 requisiciones/);
});

test("otra empresa: se permite y avisa del gasto", () => {
  const d = obra({ id: "d", nombre: "Structural Reinforcement", empresa_id: "erg", empresa: "ERG" });
  const o = obra({ id: "o", nombre: "Refuerzo AUDI", empresa_id: "mcf", empresa: "MCF", oc: 3 });
  assert.match(resumenFusionObras(d, [o]), /de otra empresa.*3 OC\/OS no cuentan en el gasto/s);
  assert.doesNotMatch(resumenFusionObras(d, [obra({ id: "o2", empresa_id: "erg" })]), /otra empresa/);
});

test("lista a mano: las elegidas siempre arriba", () => {
  const obras = [obra({ id: "a", nombre: "Monitores Samsung" }), obra({ id: "b", nombre: "Compra de pantallas IKEA" }), obra({ id: "c", nombre: "Otra" })];
  const l = listaFusionMano(obras, "pantallas", ["a"]);
  assert.deepEqual(l.map((x) => x.id), ["a", "b"]);
});

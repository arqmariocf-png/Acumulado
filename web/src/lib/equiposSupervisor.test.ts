import { test } from "node:test";
import assert from "node:assert/strict";
import { agruparEquipos, candidatosJefe, filtrarPersonas, revisarMovimiento, type PersonaEquipo } from "./equiposSupervisor.ts";

const p = (personal_id: string, nombre: string, profile_id: string | null, rol: string | null, supervisor_profile_id: string | null, puesto: string | null = null): PersonaEquipo => ({
  personal_id,
  nombre,
  puesto,
  profile_id,
  rol,
  supervisor_profile_id,
});

const personas = [
  p("1", "Jorge", "uJ", "empresa", null),
  p("2", "Jonathan", "uC", "supervisor", "uJ"),
  p("3", "Rafael", null, null, "uC", "Oficial"),
  p("4", "Fabricio", "uF", "operativo", "uC", "Ayudante"),
  p("5", "Andrés", "uA", "supervisor", "uJ"),
  p("6", "Nuevo", null, null, null),
];

test("candidatosJefe: con cuenta, sin operativos", () => {
  assert.deepEqual(candidatosJefe(personas).map((x) => x.nombre), ["Andrés", "Jonathan", "Jorge"]);
});

test("agruparEquipos: con gente primero, vacíos después y 'sin jefe' al final", () => {
  const eq = agruparEquipos(personas);
  assert.deepEqual(eq.map((e) => `${e.jefe_nombre}:${e.miembros.length}`), ["Jonathan:2", "Jorge:2", "Andrés:0", "Sin jefe directo:2"]);
  assert.equal(eq[0].jefe_personal_id, "2");
  assert.deepEqual(eq[0].miembros.map((m) => m.nombre), ["Fabricio", "Rafael"]);
});

test("revisarMovimiento: no su propio jefe ni círculos", () => {
  const jonathan = personas[1];
  assert.match(revisarMovimiento(jonathan, "uC", personas) ?? "", /propio jefe/);
  // Jorge es jefe de Jonathan: poner a Jonathan como jefe de Jorge haría círculo
  assert.match(revisarMovimiento(personas[0], "uC", personas) ?? "", /círculo/);
  assert.equal(revisarMovimiento(personas[2], "uA", personas), null);
  assert.equal(revisarMovimiento(jonathan, "uA", personas), null);
  assert.equal(revisarMovimiento(jonathan, null, personas), null);
});

test("filtrarPersonas sin acentos por nombre o puesto", () => {
  assert.deepEqual(filtrarPersonas(personas, "andres").map((x) => x.nombre), ["Andrés"]);
  assert.deepEqual(filtrarPersonas(personas, "ayudante").map((x) => x.nombre), ["Fabricio"]);
});

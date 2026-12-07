import { test } from "node:test";
import assert from "node:assert/strict";
import { GRUPOS_MENU, SECCIONES, rutasDeEntrada, seccionDeRuta } from "./menu.ts";

// Acomodo de Laura (7-dic-2026): "cada pantalla vive en un solo menú; los
// demás solo ponen una liga".

test("cada menú pertenece a un grupo que existe y tiene máximo 7 opciones", () => {
  const grupos = new Set(GRUPOS_MENU.map((g) => g.clave));
  for (const s of SECCIONES) {
    assert.ok(s.grupo && grupos.has(s.grupo), `${s.clave} sin grupo`);
    assert.ok(s.entradas.length <= 7, `${s.clave} tiene ${s.entradas.length} opciones`);
  }
});

test("ninguna pantalla vive en dos menús", () => {
  const visto = new Map<string, string>();
  for (const s of SECCIONES)
    for (const e of s.entradas) {
      const ruta = e.ruta.split(/[?#]/)[0];
      if (ruta !== e.ruta) continue; // las ligas con filtro (?vista=, #ancla) son atajos
      assert.ok(!visto.has(ruta), `${ruta} está en ${visto.get(ruta)} y en ${s.clave}`);
      visto.set(ruta, s.clave);
    }
});

test("las pantallas del acomodo quedan en su menú", () => {
  assert.equal(seccionDeRuta("/obras/contratos")?.grupo, "comercial");
  assert.equal(seccionDeRuta("/obras/avance")?.grupo, "operacion");
  assert.equal(seccionDeRuta("/obras/estimaciones")?.grupo, "operacion");
  assert.equal(seccionDeRuta("/finanzas/avance-financiero")?.grupo, "finanzas");
  assert.equal(seccionDeRuta("/finanzas/cobranza")?.grupo, "finanzas");
  assert.equal(seccionDeRuta("/finanzas/por-autorizar")?.grupo, "mi_dia");
  // Una pantalla de un submenú cae en el menú de su entrada.
  assert.equal(seccionDeRuta("/almacen/conteo-tablero")?.clave, "almacen");
  assert.deepEqual(rutasDeEntrada({ ruta: "/a", niveles: [{ etiqueta: "x", ruta: "/b" }] }), ["/a", "/b"]);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { atajosDeRuta, muestraBarra, seccionDeRuta } from "./menuSeccion.ts";
import type { EntradaMenu, SeccionMenu } from "./menu.ts";

const e = (ruta: string, etiqueta = ruta): EntradaMenu => ({ ruta, etiqueta, descripcion: "", uso: "", visible: () => true });
const secciones: SeccionMenu[] = [
  { clave: "obras", titulo: "Obras", proposito: "", entradas: [e("/proyectos", "Proyectos"), e("/requisiciones", "Requisiciones")] },
  { clave: "finanzas", titulo: "Finanzas", proposito: "", entradas: [e("/finanzas/pagos"), e("/finanzas/pagos/historial"), e("/finanzas/tesoreria")] },
  { clave: "sistemas", titulo: "Sistemas", proposito: "", entradas: [e("/guia")] },
];

test("la sección y la entrada de la ruta actual", () => {
  const r = seccionDeRuta(secciones, "/proyectos/abc-123");
  assert.equal(r?.seccion.clave, "obras");
  assert.equal(r?.entrada.etiqueta, "Proyectos");
  assert.equal(seccionDeRuta(secciones, "/requisiciones/")?.entrada.etiqueta, "Requisiciones");
});

test("gana el prefijo más largo y no confunde rutas parecidas", () => {
  assert.equal(seccionDeRuta(secciones, "/finanzas/pagos/historial")?.entrada.ruta, "/finanzas/pagos/historial");
  assert.equal(seccionDeRuta(secciones, "/finanzas/pagos")?.entrada.ruta, "/finanzas/pagos");
  assert.equal(seccionDeRuta(secciones, "/proyectosx"), null);
});

test("sin barra en el inicio, en rutas fuera del menú y en secciones de una sola entrada", () => {
  assert.equal(seccionDeRuta(secciones, "/"), null);
  assert.equal(seccionDeRuta(secciones, "/inicio"), null);
  assert.equal(seccionDeRuta(secciones, "/archivo"), null);
  assert.equal(muestraBarra(seccionDeRuta(secciones, "/guia")), false);
  assert.equal(muestraBarra(seccionDeRuta(secciones, "/finanzas/tesoreria")), true);
  assert.equal(muestraBarra(null), false);
});

test("dentro de una obra sale su tablero de seguimiento junto a precios unitarios", () => {
  const id = "6f5a3ec0-8e10-4bcf-ba09-c38e12098bbf";
  const [a] = atajosDeRuta(`/proyectos/${id}`, "");
  assert.equal(a.ruta, `/proyectos/${id}?tab=avance`);
  assert.equal(a.despuesDe, "/precios");
  assert.equal(a.activo, true);
  assert.equal(atajosDeRuta(`/proyectos/${id}`, "?tab=planos")[0].activo, false);
  assert.equal(atajosDeRuta(`/proyectos/${id}/`, "?tab=avance")[0].activo, true);
  assert.deepEqual(atajosDeRuta("/proyectos", ""), []);
  assert.deepEqual(atajosDeRuta("/precios", ""), []);
});

test("una liga con filtro desde otro menú no se queda con la pantalla", () => {
  const conLiga: SeccionMenu[] = [
    { clave: "tablero", titulo: "Tablero", proposito: "", entradas: [e("/finanzas/cobranza?vista=cartera", "Cobranza"), e("/dashboard")] },
    { clave: "cobranza", titulo: "Por cobrar", proposito: "", entradas: [e("/finanzas/cobranza", "Cuentas por cobrar"), e("/finanzas/x")] },
  ];
  assert.equal(seccionDeRuta(conLiga, "/finanzas/cobranza")?.seccion.clave, "cobranza");
});

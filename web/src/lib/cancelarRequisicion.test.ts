import { test } from "node:test";
import assert from "node:assert/strict";
import { pedirMotivo, puedeCancelarRequisicion, puedeReactivarRequisicion, textoCancelacion, textoCancelacionPartida } from "./cancelarRequisicion.ts";

test("cancelan dirección, empresa, admin, corporativo o quien pidió mientras la edita", () => {
  assert.equal(puedeCancelarRequisicion("direccion", false), true);
  assert.equal(puedeCancelarRequisicion("almacen", false), false);
  assert.equal(puedeCancelarRequisicion("supervisor", true), true);
  assert.equal(puedeReactivarRequisicion("supervisor"), false);
  assert.equal(puedeReactivarRequisicion("empresa"), true);
});

test("dice qué pasó al cancelar", () => {
  assert.equal(textoCancelacion({ canceladas: 6, recortadas: 0, completas: 0, requisicion_cancelada: true }), "Requisición cancelada.");
  assert.match(textoCancelacion({ canceladas: 2, recortadas: 1, completas: 1, requisicion_cancelada: false }), /2 partidas canceladas, 1 con lo que faltaba cancelado, 1 ya completa/);
  assert.match(textoCancelacionPartida("recortada"), /lo que faltaba/);
  assert.match(textoCancelacionPartida("requisicion_cancelada"), /quedó cancelada/);
});

test("el motivo es obligatorio", () => {
  assert.equal(pedirMotivo("?", () => null), null);
  assert.equal(pedirMotivo("?", () => "  ya no se ocupa "), "ya no se ocupa");
  assert.throws(() => pedirMotivo("?", () => "  "), /por qué/);
});

test("se archivan las recibidas en obra o canceladas", async () => {
  const { requisicionArchivable, puedeArchivarRequisicion } = await import("./cancelarRequisicion.ts");
  assert.equal(requisicionArchivable({ estado: "enviada", etapa: "recibida" }), true);
  assert.equal(requisicionArchivable({ estado: "cancelada", etapa: "solicitada" }), true);
  assert.equal(requisicionArchivable({ estado: "enviada", etapa: "en_bodega" }), false);
  assert.equal(requisicionArchivable({ estado: "enviada", etapa: "recibida", archivada_en: "2026-12-08" }), false);
  assert.equal(puedeArchivarRequisicion("direccion"), true);
  assert.equal(puedeArchivarRequisicion("almacen"), false);
});

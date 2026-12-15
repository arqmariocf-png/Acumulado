import { test } from "node:test";
import assert from "node:assert/strict";
import { FORMAS_PAGO_SAT, condicionDesdeSelector, etiquetaFormaPago, etiquetaMetodoPago, formaPagoDe, metodoDeCondicion, valorSelectorMetodo } from "./pagoSat.ts";

test("el catálogo trae las 22 formas de pago del SAT", () => {
  assert.equal(FORMAS_PAGO_SAT.length, 22);
  assert.equal(FORMAS_PAGO_SAT[0].clave, "01");
  assert.equal(FORMAS_PAGO_SAT[FORMAS_PAGO_SAT.length - 1].clave, "99");
});

test("forma de pago por nombre, por clave y las viejas", () => {
  assert.equal(formaPagoDe("Transferencia electrónica de fondos")?.clave, "03");
  assert.equal(formaPagoDe("transferencia electronica de fondos")?.clave, "03");
  assert.equal(formaPagoDe("28")?.nombre, "Tarjeta de débito");
  assert.equal(formaPagoDe("30 Aplicación de anticipos")?.clave, "30");
  assert.equal(formaPagoDe("Cheque")?.clave, "02");
  assert.equal(formaPagoDe("Tarjeta de servicios")?.clave, "29");
  assert.equal(formaPagoDe("Monedero electrónico")?.clave, "05");
  assert.equal(formaPagoDe("algo raro"), null);
  assert.equal(formaPagoDe(null), null);
});

test("etiqueta con la clave del SAT", () => {
  assert.equal(etiquetaFormaPago("Efectivo"), "01 Efectivo");
  assert.equal(etiquetaFormaPago("Por definir"), "99 Por definir");
  assert.equal(etiquetaFormaPago("algo raro"), "algo raro");
});

test("método de pago PUE / PPD desde la condición guardada", () => {
  assert.equal(metodoDeCondicion("contado"), "PUE");
  assert.equal(metodoDeCondicion("efectivo"), "PUE");
  assert.equal(metodoDeCondicion("credito"), "PPD");
  assert.equal(metodoDeCondicion("anticipo"), "PPD");
  assert.equal(metodoDeCondicion(""), null);
  assert.equal(valorSelectorMetodo("anticipo"), "credito");
  assert.equal(valorSelectorMetodo("efectivo"), "contado");
  assert.equal(etiquetaMetodoPago("credito"), "PPD · Pago en parcialidades o diferido");
  assert.equal(etiquetaMetodoPago(null), null);
});

test("el selector no pierde efectivo ni anticipo si el método no cambia", () => {
  assert.equal(condicionDesdeSelector("contado", "efectivo"), "efectivo");
  assert.equal(condicionDesdeSelector("credito", "anticipo"), "anticipo");
  assert.equal(condicionDesdeSelector("credito", "efectivo"), "credito");
  assert.equal(condicionDesdeSelector("contado", "credito"), "contado");
  assert.equal(condicionDesdeSelector("", "credito"), "");
});

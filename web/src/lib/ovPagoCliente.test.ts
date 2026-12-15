import { test } from "node:test";
import assert from "node:assert/strict";
import { etiquetaPagoCliente, esFiltroPagoCliente, pasaFiltroPago, porCobrar, resumenPagoCliente, saldoPorCobrar, textoOcCliente, type OvOcCliente } from "./ovPagoCliente.ts";

const base: OvOcCliente = {
  ov_id: "v1",
  compra_empresa_id: "csc",
  oc_id: "o1",
  oc_folio: "IA-OC-1107",
  oc_tipo: "OC",
  oc_empresa_id: "csc",
  como: "hermana",
  oc_total: 1000,
  pagado: 0,
  programado: 0,
  saldo: 1000,
  proximo_pago: null,
  ultimo_pago: null,
  estatus_pago: "por_autorizar",
};

test("etiqueta del estatus de pago", () => {
  assert.deepEqual(etiquetaPagoCliente({ ...base, estatus_pago: "programada", proximo_pago: "2026-12-16" }), { texto: "pago programado 16/12", tono: "azul" });
  assert.equal(etiquetaPagoCliente({ ...base, estatus_pago: "sin_oc" }).tono, "rojo");
  assert.equal(etiquetaPagoCliente({ ...base, estatus_pago: "pagada" }).texto, "pagada");
  assert.match(etiquetaPagoCliente({ ...base, estatus_pago: "parcial", saldo: 250 }).texto, /falta \$250\.00/);
});

test("lo que falta por pagar", () => {
  assert.equal(porCobrar({ estatus_pago: "pagada" }), false);
  assert.equal(porCobrar({ estatus_pago: "cancelada" }), false);
  assert.equal(saldoPorCobrar({ estatus_pago: "sin_oc", saldo: null }, 500), 500);
  assert.equal(saldoPorCobrar({ estatus_pago: "autorizada", saldo: 300 }, 500), 300);
  assert.equal(saldoPorCobrar({ estatus_pago: "pagada", saldo: 0 }, 500), 0);
});

test("filtros", () => {
  assert.equal(pasaFiltroPago(undefined, "todas"), true);
  assert.equal(pasaFiltroPago(undefined, "entre"), false);
  assert.equal(pasaFiltroPago(base, "por_cobrar"), true);
  assert.equal(pasaFiltroPago({ ...base, estatus_pago: "pagada" }, "por_cobrar"), false);
  assert.equal(pasaFiltroPago({ ...base, estatus_pago: "sin_oc" }, "sin_oc"), true);
  assert.equal(esFiltroPagoCliente("pagadas"), true);
  assert.equal(esFiltroPagoCliente("otra"), false);
});

test("resumen y texto para Excel", () => {
  const r = resumenPagoCliente([
    { r: base, total: 1000 },
    { r: { ...base, ov_id: "v2", estatus_pago: "sin_oc", oc_id: null }, total: 400 },
    { r: { ...base, ov_id: "v3", estatus_pago: "pagada", saldo: 0 }, total: 50 },
    { r: undefined, total: 99 },
  ]);
  assert.deepEqual(r, { porCobrarN: 2, porCobrarSaldo: 1400, sinOcN: 1, pagadasN: 1 });
  const codigo = (id: string) => id.toUpperCase();
  assert.equal(textoOcCliente(base, codigo), "IA-OC-1107 (CSC)");
  assert.equal(textoOcCliente({ ...base, oc_id: null }, codigo), "sin OC (CSC)");
  assert.equal(textoOcCliente(undefined, codigo), "");
});

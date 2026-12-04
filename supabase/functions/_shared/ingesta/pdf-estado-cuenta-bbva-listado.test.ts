import { test } from "node:test";
import assert from "node:assert/strict";
import { parsearPaginasBBVA } from "./pdf-estado-cuenta-bbva.ts";
import { datosListadoBBVA, esFormatoListadoBBVA } from "./pdf-estado-cuenta-bbva-listado.ts";
import { revisarSaldosCalculados } from "./estado-cuenta.ts";
import { POSICIONES_LISTADO_BBVA_AEP_5859, POSICIONES_LISTADO_BBVA_CSC_9954 } from "./pdf-estado-cuenta-bbva-listado.fixture.ts";

test("Listado de movimientos BBVA: se reconoce y lee el encabezado", () => {
  assert.ok(esFormatoListadoBBVA(POSICIONES_LISTADO_BBVA_CSC_9954));
  const d = datosListadoBBVA(POSICIONES_LISTADO_BBVA_CSC_9954);
  assert.equal(d.saldoFinal, 5128790.25);
  assert.equal(d.clabe, "000000000000009954");
  assert.equal(d.periodoDesde, "2026-12-01");
  assert.equal(d.periodoHasta, "2026-12-04");
});

test("Listado de movimientos BBVA, CSC 9954: 8 movimientos y saldo hacia atrás desde el saldo final", () => {
  const r = parsearPaginasBBVA(POSICIONES_LISTADO_BBVA_CSC_9954, "9954");
  assert.equal(r.errorDocumento, null);
  assert.equal(r.movimientos.length, 8);
  const [primero] = r.movimientos;
  assert.equal(primero.fechaPago, "2026-12-02");
  assert.equal(primero.abonoTotal, 109080.87);
  assert.equal(primero.saldo, 5128790.25);
  assert.match(primero.nombreRazonSocial ?? "", /SPEI RECIBIDOBANREGIO 0174224193 058\/ 0961675OC 026 SUMINISTRO/);
  // Igual que lo que ya estaba cargado de esa cuenta: el anterior queda en 5,019,709.38.
  assert.equal(r.movimientos[1].cargoTotal, 58687.54);
  assert.equal(r.movimientos[1].saldo, 5019709.38);
  // Cada saldo = el del siguiente (más reciente) − su importe.
  for (let i = 1; i < r.movimientos.length; i++) {
    const posterior = r.movimientos[i - 1];
    const importe = (posterior.abonoTotal ?? 0) - (posterior.cargoTotal ?? 0);
    assert.equal(r.movimientos[i].saldo, Math.round((posterior.saldo - importe) * 100) / 100);
  }
  assert.equal(r.movimientos.at(-1)!.abonoTotal, 0.53);
  assert.equal(r.saldosCalculados, true);
});

test("Listado de movimientos BBVA, AEP 5859: tres páginas, centavos de un dígito y los repetidos del mismo día", () => {
  const r = parsearPaginasBBVA(POSICIONES_LISTADO_BBVA_AEP_5859, "5859");
  assert.equal(r.errorDocumento, null);
  assert.equal(r.movimientos[0].saldo, 176636.99);
  assert.equal(r.movimientos[0].cargoTotal, 49355.21);
  assert.ok(r.movimientos.some((m) => m.cargoTotal === 5263.5));
  assert.equal(r.movimientos.filter((m) => m.fechaPago === "2026-11-30" && m.cargoTotal === 20000).length, 2);
  assert.equal(r.movimientos.at(-1)!.cargoTotal, 818.12);
});

test("revisarSaldosCalculados: el listado de BBVA sin los SPEI no cuadra con lo ya cargado y se bloquea (caso real AEP 5859)", () => {
  const r = parsearPaginasBBVA(POSICIONES_LISTADO_BBVA_AEP_5859, "5859");
  // Lo ya cargado del "Detalle de movimientos" (con los SPEI): el cobro de
  // $49,355.21 del 2-dic dejó 176,636.99 (igual) pero Actinver ($35,627.43
  // el 1-dic) dejó 399,403.56 y el listado, sin los SPEI de en medio,
  // calcula 379,275.53.
  const ya = [
    { fechaPago: "2026-12-02", monto: 49355.21, referenciaNumero: null, esCargo: true, saldo: 176636.99 },
    { fechaPago: "2026-12-01", monto: 35627.43, referenciaNumero: null, esCargo: true, saldo: 399403.56 },
  ];
  assert.match(revisarSaldosCalculados(r.movimientos, ya, 5) ?? "", /no cuadran con el saldo calculado/);
  // Sin nada nuevo que meter, no hay error.
  assert.equal(revisarSaldosCalculados(r.movimientos, ya, 0), null);
  // Con nuevos y nada con qué comparar, tampoco se confía.
  assert.match(revisarSaldosCalculados(r.movimientos, [], 3) ?? "", /no hay movimientos ya cargados/);
  // Si todo lo ya cargado cuadra, pasa.
  assert.equal(revisarSaldosCalculados(r.movimientos, [ya[0]], 3), null);
});

test("Listado de movimientos BBVA: bloquea si es de otra cuenta o le falta una página", () => {
  assert.match(parsearPaginasBBVA(POSICIONES_LISTADO_BBVA_CSC_9954, "5859").errorDocumento ?? "", /terminación 9954/);
  assert.match(parsearPaginasBBVA(POSICIONES_LISTADO_BBVA_AEP_5859.slice(0, 2), "5859").errorDocumento ?? "", /3 páginas/);
});

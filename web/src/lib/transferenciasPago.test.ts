import { test } from "node:test";
import assert from "node:assert/strict";
import { esTransferible, partesParaGuardar, resumenSeleccion, restaPartes, revisarUnaTransferencia, revisarVariasTransferencias, type PagoTransferible } from "./transferenciasPago.ts";

const pago = (p: Partial<PagoTransferible>): PagoTransferible => ({ id: "x", empresa_id: "csc", beneficiario: "Cemex", monto: 100, estatus: "pendiente", metodo: "transferencia", ...p });
const HOY = "2026-12-22";

test("una transferencia: misma empresa, pendientes, cuenta y fecha", () => {
  const dos = [pago({ id: "a", monto: 220.01 }), pago({ id: "b", monto: 2119 })];
  assert.equal(revisarUnaTransferencia(dos, "c1", HOY, HOY), null);
  assert.deepEqual(resumenSeleccion(dos), { n: 2, total: 2339.01, empresa: "csc", variasEmpresas: false, beneficiarios: 1 });
  assert.match(revisarUnaTransferencia([dos[0]], "c1", HOY, HOY)!, /al menos dos/);
  assert.match(revisarUnaTransferencia(dos, "", HOY, HOY)!, /cuenta/);
  assert.match(revisarUnaTransferencia(dos, "c1", "2026-12-23", HOY)!, /futura/);
  assert.match(revisarUnaTransferencia([dos[0], pago({ id: "c", empresa_id: "aep" })], "c1", HOY, HOY)!, /misma empresa/);
  assert.match(revisarUnaTransferencia([dos[0], pago({ id: "d", metodo: "efectivo", beneficiario: "Caja" })], "c1", HOY, HOY)!, /Caja/);
  assert.equal(resumenSeleccion([dos[0], pago({ beneficiario: "Tobala" })]).beneficiarios, 2);
});

test("varias transferencias: suma, resto pendiente y límites", () => {
  const partes = [
    { monto: "1,000", cuenta_id: "c1", referencia: " A1 ", fecha: HOY },
    { monto: "500", cuenta_id: "c2", referencia: "", fecha: "" },
  ];
  assert.equal(revisarVariasTransferencias(2150.32, partes, HOY), null);
  assert.equal(restaPartes(2150.32, partes), 650.32);
  assert.deepEqual(partesParaGuardar(partes), [
    { monto: 1000, cuenta_id: "c1", referencia: "A1", fecha: HOY },
    { monto: 500, cuenta_id: "c2", referencia: null, fecha: null },
  ]);
  assert.match(revisarVariasTransferencias(1200, partes, HOY)!, /sobran \$300\.00/);
  assert.match(revisarVariasTransferencias(1000, [partes[0]], HOY)!, /Pagado/);
  assert.equal(revisarVariasTransferencias(2000, [partes[0]], HOY), null);
  assert.match(revisarVariasTransferencias(2000, [{ ...partes[0], cuenta_id: "" }], HOY)!, /cuenta/);
  assert.match(revisarVariasTransferencias(2000, [{ ...partes[0], monto: "0" }], HOY)!, /monto/);
  assert.equal(esTransferible({ estatus: "pagado", metodo: "transferencia" }), false);
  assert.equal(esTransferible({ estatus: "pendiente", metodo: "efectivo" }), false);
});

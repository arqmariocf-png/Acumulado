import { test } from "node:test";
import assert from "node:assert/strict";
import { armarHojaPagos, resumenDiaTotal, diaHabilAnterior, notaSaldoInicial, csvHojaPagos, htmlHojaPagos, type CuentaHoja, type PagoHoja } from "./hojaPagos.ts";

const AEP = { empresa_id: "aep", empresa_nombre: "Aceros y Envasados de Puebla" };
const cuentas: CuentaHoja[] = [
  { ...AEP, banco: "BBVA", ultimos_4: "1226", alias: null, saldo_inicial: 21005.95 },
  { ...AEP, banco: "BBVA", ultimos_4: "4239", alias: null, saldo_inicial: 20818.97 },
  { ...AEP, banco: "BBVA", ultimos_4: "5859", alias: null, saldo_inicial: 168450.53 },
];
const pago = (p: Partial<PagoHoja>): PagoHoja => ({ ...AEP, id_orden: null, beneficiario: "", concepto: null, monto: 0, fecha_programada: "2026-09-30", estatus: "pendiente", metodo: "transferencia", tipo_pago_backoffice: null, oc_proyecto: null, notas: null, ...p });

test("hoja de Laura (30-sep): saldo inicial por cuenta, cargos y saldo corrido", () => {
  const pagos = [
    pago({ beneficiario: "NÓMINA FISCAL", monto: 9070.14 }),
    pago({ id_orden: "41075", beneficiario: "MAQUI PRINT SA DE CV", monto: 8133.2, tipo_pago_backoffice: "Transferencia electrónica de fondos", oc_proyecto: "Proyecto X" }),
    pago({ id_orden: "41074", beneficiario: "TUDOGAR", monto: 2383.4, tipo_pago_backoffice: "Tarjeta de débito", notas: "Jorge" }),
    pago({ id_orden: "41069", beneficiario: "DISTRIBUIDORA COLLAR SA DE CV", monto: 32676.95 }),
    pago({ id_orden: "40770", beneficiario: "Cemex S.A.B. DE C.V.", monto: 85120.03 }),
  ];
  const [h] = armarHojaPagos(cuentas, pagos, "2026-09-30");
  assert.equal(h.abonos, 210275.45);
  assert.equal(h.cargos, 137383.72);
  assert.equal(h.saldo, 72891.73);
  assert.deepEqual(h.renglones.map((r) => r.saldo), [21005.95, 41824.92, 210275.45, 202142.25, 199758.85, 167081.9, 81961.87, 72891.73]);
  assert.deepEqual(h.renglones.filter((r) => r.tipo === "pago").map((r) => r.oc), ["41075", "41074", "41069", "40770", null]);
  assert.equal(h.renglones[4].forma_pago, "Tarjeta de débito");
  assert.equal(h.renglones[4].comentarios, "Jorge");
  assert.equal(h.renglones[7].forma_pago, "Transferencia");
});

test("vencidos pendientes entran con comentario; efectivo se lista sin tocar el saldo; cancelados no; futuros en 'por venir'", () => {
  const pagos = [
    pago({ id_orden: "41000", beneficiario: "A", monto: 100, fecha_programada: "2026-09-28" }),
    pago({ id_orden: "41001", beneficiario: "B", monto: 50, fecha_programada: "2026-09-28", estatus: "pagado" }),
    pago({ id_orden: "41002", beneficiario: "C", monto: 70, metodo: "efectivo" }),
    pago({ id_orden: "41003", beneficiario: "D", monto: 10, estatus: "cancelado" }),
    pago({ id_orden: "41004", beneficiario: "E", monto: 10, fecha_programada: "2026-10-01" }),
    pago({ id_orden: "41005", beneficiario: "F", monto: 20, estatus: "pagado", referencia: "123" }),
  ];
  const [h] = armarHojaPagos([], pagos, "2026-09-30");
  assert.deepEqual(h.renglones.map((r) => r.oc), ["41005", "41002", "41000"]);
  assert.equal(h.renglones[2].comentarios, "vencido del 28/09");
  assert.equal(h.renglones[0].comentarios, "pagado · ref 123");
  // El efectivo (IA-OS-0431 de Laura, 10-nov-2026) se ve como renglón pero no
  // resta del banco.
  assert.equal(h.renglones[1].cargo, null);
  assert.equal(h.renglones[1].forma_pago, "Efectivo");
  assert.match(h.renglones[1].comentarios ?? "", /no sale del banco/);
  assert.equal(h.cargos, 120);
  assert.equal(h.saldo, -120);
  assert.equal(h.efectivo, 70);
  assert.equal(h.n_efectivo, 1);
  // Lo programado para después (crédito a futuro) se lista aparte, con su
  // fecha, sin tocar el saldo del día.
  assert.deepEqual(h.por_venir.map((r) => [r.oc, r.cargo, r.comentarios]), [["41004", 10, "programado para el 01/10"]]);
  assert.equal(h.por_venir_total, 10);
});

test("solo con pagos a futuro la empresa también sale en la hoja, y el HTML/CSV los traen", () => {
  const pagos = [pago({ id_orden: "41189", beneficiario: "Cemex", monto: 24795, fecha_programada: "2026-11-20", notas: "crédito 30 días" }), pago({ id_orden: "41190", beneficiario: "Cemex", monto: 5, fecha_programada: "2026-11-12" })];
  const hojas = armarHojaPagos([], pagos, "2026-11-10");
  assert.equal(hojas.length, 1);
  assert.deepEqual(hojas[0].por_venir.map((r) => r.oc), ["41190", "41189"]);
  assert.equal(hojas[0].por_venir_total, 24800);
  assert.equal(hojas[0].cargos, 0);
  assert.match(htmlHojaPagos("10.11.26", hojas), /Programado para después de esta fecha/);
  assert.match(csvHojaPagos(hojas), /41189,Cemex,,24795\.00,24800\.00,Transferencia,,programado para el 20\/11 · crédito 30 días/);
});

test("HTML y CSV traen los totales por empresa", () => {
  const hojas = armarHojaPagos(cuentas, [pago({ id_orden: "41074", beneficiario: "TUDOGAR", monto: 2383.4 })], "2026-09-30");
  const html = htmlHojaPagos("30.09.26", hojas);
  assert.match(html, /PAGOS 30\.09\.26/);
  assert.match(html, /SALDO INICIAL BBVA 1226/);
  assert.match(html, /\$ 207,892\.05/);
  const csv = csvHojaPagos(hojas);
  assert.match(csv, /^﻿Aceros y Envasados de Puebla/);
  assert.match(csv, /41074,TUDOGAR,,2383\.40,207892\.05/);
  assert.match(csv, /,TOTAL,210275\.45,2383\.40,207892\.05/);
});

test("traspaso: cargo en la empresa que manda y abono en la que recibe; nómina con su forma de pago", () => {
  const ERG = { empresa_id: "erg", empresa_nombre: "Ergodinova" };
  const pagos = [
    pago({ beneficiario: "TRASPASO A ERGODINOVA BANORTE 7022", monto: 5000, tipo: "traspaso" }),
    pago({ beneficiario: "NÓMINA FISCAL", concepto: "Semana 41", monto: 1200, tipo: "nomina" }),
  ];
  const entradas = [{ ...ERG, origen: "Aceros y Envasados de Puebla BBVA 1226", monto: 5000, fecha_programada: "2026-09-30", estatus: "pendiente" as const, tipo: "traspaso" as const }];
  const hojas = armarHojaPagos([{ ...AEP, banco: "BBVA", ultimos_4: "1226", alias: null, saldo_inicial: 10000 }], pagos, "2026-09-30", entradas);
  const aep = hojas.find((h) => h.empresa_id === "aep")!;
  const erg = hojas.find((h) => h.empresa_id === "erg")!;
  assert.equal(aep.saldo, 3800);
  assert.deepEqual(aep.renglones.filter((r) => r.tipo === "pago").map((r) => r.forma_pago), ["Nómina fiscal", "Traspaso"]);
  assert.equal(erg.abonos, 5000);
  assert.equal(erg.saldo, 5000);
  assert.equal(erg.renglones[0].proveedor, "TRASPASO DE ACEROS Y ENVASADOS DE PUEBLA BBVA 1226");
});

test("saldo inicial dice de qué día es el estado de cuenta y avisa si está viejo", () => {
  assert.equal(diaHabilAnterior("2026-10-13"), "2026-10-12");
  assert.equal(diaHabilAnterior("2026-10-12"), "2026-10-09"); // lunes → viernes
  assert.deepEqual(notaSaldoInicial("2026-10-12", "2026-10-13"), { texto: "estado de cuenta al 12/10", viejo: false });
  assert.deepEqual(notaSaldoInicial("2026-10-09", "2026-10-12"), { texto: "estado de cuenta al 09/10", viejo: false });
  assert.equal(notaSaldoInicial("2026-09-30", "2026-10-13")?.viejo, true);
  assert.match(notaSaldoInicial("2026-09-30", "2026-10-13")!.texto, /al 30\/09: falta subir/);
  assert.equal(notaSaldoInicial(null, "2026-10-13")?.texto, "sin estado de cuenta cargado");
  assert.equal(notaSaldoInicial(undefined, "2026-10-13"), null);
  // Estado de cuenta más reciente que el último movimiento (19-nov-2026, Mallas y Clavos).
  assert.deepEqual(notaSaldoInicial("2026-11-17", "2026-11-18", "2026-11-13"), { texto: "estado de cuenta al 17/11 (sin movimientos desde el 13/11)", viejo: false });
  assert.equal(notaSaldoInicial("2026-11-17", "2026-11-18", "2026-11-17")?.texto, "estado de cuenta al 17/11");
  const [h] = armarHojaPagos([{ empresa_id: "e", empresa_nombre: "AEP", banco: "Banorte", ultimos_4: "1273", alias: null, saldo_inicial: 100, saldo_al: "2026-09-30" }], [], "2026-10-13");
  assert.equal(h.renglones[0].saldo_viejo, true);
  assert.match(h.renglones[0].comentarios ?? "", /30\/09/);
});

test("pago hecho antes de la fecha de la hoja: no se resta si el estado de cuenta ya lo trae (OC 41187, 22-oct-2026)", () => {
  const cs: CuentaHoja[] = [{ ...AEP, banco: "BBVA", ultimos_4: "5859", alias: null, saldo_inicial: 38658.47, saldo_al: "2026-10-21" }];
  const pagos = [
    pago({ id_orden: "41187", beneficiario: "Bodega Cruz Azul", monto: 19483, fecha_programada: "2026-10-22", estatus: "pagado", pagado_en: "2026-10-20", referencia: "0046454029" }),
    pago({ id_orden: "IA-OC-0079", beneficiario: "Crear Hogar", monto: 2534.1, fecha_programada: "2026-10-22", estatus: "pagado", pagado_en: "2026-10-22" }),
  ];
  const [h] = armarHojaPagos(cs, pagos, "2026-10-22");
  assert.equal(h.cargos, 2534.1);
  assert.equal(h.saldo, 36124.37);
  const r41187 = h.renglones.find((r) => r.oc === "41187")!;
  assert.equal(r41187.cargo, null);
  assert.match(r41187.comentarios!, /pagado el 20\/10 · ref 0046454029 · ya está en el saldo del banco/);
  // Si el estado de cuenta todavía no llega al día del pago, sí se resta.
  const [h2] = armarHojaPagos([{ ...cs[0], saldo_al: "2026-10-19" }], pagos, "2026-10-22");
  assert.equal(h2.cargos, 22017.1);
  assert.match(h2.renglones.find((r) => r.oc === "41187")!.comentarios!, /aún no está en el estado de cuenta/);
});

test("estado de cuenta del mismo día ya subido: el saldo inicial es el del día y lo pagado hoy no se resta otra vez (29-oct-2026)", () => {
  // BBVA 5859 de AEP: al cierre del 28 quedaban $6,255.61; el 29 entró $1,000,000
  // y Laura subió el estado de cuenta del 29. La hoja seguía en $6,255.61.
  const cs: CuentaHoja[] = [{ ...AEP, banco: "BBVA", ultimos_4: "5859", alias: null, saldo_inicial: 6255.61, saldo_final: 1006255.61, saldo_al: "2026-10-29" }];
  const pagos = [
    pago({ id_orden: "41500", beneficiario: "Cemex", monto: 50000, fecha_programada: "2026-10-29", estatus: "pagado", pagado_en: "2026-10-29", referencia: "0046999" }),
    pago({ id_orden: "41501", beneficiario: "Cruz Azul", monto: 20000, fecha_programada: "2026-10-29" }),
  ];
  const [h] = armarHojaPagos(cs, pagos, "2026-10-29");
  assert.equal(h.abonos, 1006255.61);
  assert.match(h.renglones[0].comentarios!, /estado de cuenta al 29\/10, ya con los movimientos de ese día/);
  assert.equal(h.renglones[0].saldo_viejo, false);
  const r41500 = h.renglones.find((r) => r.oc === "41500")!;
  assert.equal(r41500.cargo, null);
  assert.match(r41500.comentarios!, /^pagado · ref 0046999 · ya está en el saldo del banco/);
  assert.equal(h.cargos, 20000);
  assert.equal(h.saldo, 986255.61);
  // Sin el estado de cuenta de hoy (el último es del 28): saldo de la víspera
  // y lo pagado hoy sí se resta, como siempre.
  const [h2] = armarHojaPagos([{ ...cs[0], saldo_al: "2026-10-28" }], pagos, "2026-10-29");
  assert.equal(h2.abonos, 6255.61);
  assert.equal(h2.cargos, 70000);
  assert.equal(h2.renglones.find((r) => r.oc === "41500")!.cargo, 50000);
  assert.deepEqual(notaSaldoInicial("2026-10-29", "2026-10-29"), { texto: "estado de cuenta al 29/10, ya con los movimientos de ese día", viejo: false });
});

test("pagado por tesorería después del último estado de cuenta: aparece y se resta aunque estaba programado otro día (21-dic-2026)", () => {
  const cs: CuentaHoja[] = [
    { cuenta_id: "c5859", ...AEP, banco: "BBVA", ultimos_4: "5859", alias: null, saldo_inicial: 10000, saldo_al: "2026-12-17" },
    { cuenta_id: "c1273", ...AEP, banco: "Banorte", ultimos_4: "1273", alias: null, saldo_inicial: 5000, saldo_al: "2026-12-15" },
  ];
  const pagos = [
    // Programado el 18, Delia lo pagó el 21 desde BBVA: el banco llega al 17.
    pago({ id_orden: "IA-OC-1", beneficiario: "Tobala", monto: 2637.37, fecha_programada: "2026-12-18", estatus: "pagado", pagado_en: "2026-12-21", cuenta_id: "c5859" }),
    // Pagado el 16 desde BBVA: ya está en el estado de cuenta (al 17) → no sale.
    pago({ id_orden: "IA-OC-2", beneficiario: "Viejo", monto: 999, fecha_programada: "2026-12-16", estatus: "pagado", pagado_en: "2026-12-16", cuenta_id: "c5859" }),
    // Pagado el 16 desde Banorte (al 15): todavía no está en el banco → se resta.
    pago({ id_orden: "IA-OC-3", beneficiario: "Banorte", monto: 300, fecha_programada: "2026-12-16", estatus: "pagado", pagado_en: "2026-12-16", cuenta_id: "c1273" }),
    // Efectivo pagado ese día: se lista (movimientos del día, 30-dic-2026)
    // pero no sale del banco, no se resta.
    pago({ id_orden: "IA-OC-4", beneficiario: "Caja", monto: 50, fecha_programada: "2026-12-18", estatus: "pagado", pagado_en: "2026-12-21", metodo: "efectivo" }),
  ];
  const [h] = armarHojaPagos(cs, pagos, "2026-12-21");
  const ocs = h.renglones.filter((r) => r.tipo === "pago").map((r) => r.oc);
  assert.deepEqual(ocs.sort(), ["IA-OC-1", "IA-OC-3", "IA-OC-4"]);
  assert.equal(h.renglones.find((r) => r.oc === "IA-OC-4")!.cargo, null);
  assert.equal(h.efectivo, 50);
  const r1 = h.renglones.find((r) => r.oc === "IA-OC-1")!;
  assert.equal(r1.cargo, 2637.37);
  assert.match(r1.comentarios!, /programado para el 18\/12/);
  assert.doesNotMatch(r1.comentarios!, /vencido/);
  assert.equal(h.cargos, 2937.37);
  assert.equal(h.saldo, 12062.63);
});

test("lo pagado ese día sale en la hoja aunque fuera de otra fecha y el estado de cuenta ya lo traiga; resumen del día por empresa", () => {
  const ERG = { empresa_id: "erg", empresa_nombre: "Ergodinova" };
  const ctas: CuentaHoja[] = [{ ...ERG, cuenta_id: "c1", banco: "Banorte", ultimos_4: "7022", alias: null, saldo_inicial: 1000, saldo_final: 900, saldo_al: "2026-12-22" }];
  const pagos = [
    pago({ ...ERG, cuenta_id: "c1", id_orden: "1", beneficiario: "A", monto: 100, fecha_programada: "2026-12-18", estatus: "pagado", pagado_en: "2026-12-22" }),
    pago({ ...ERG, id_orden: "2", beneficiario: "B", monto: 40, fecha_programada: "2026-12-22" }),
    pago({ ...ERG, id_orden: "3", beneficiario: "C", monto: 30, fecha_programada: "2026-12-20" }),
    pago({ ...ERG, id_orden: "4", beneficiario: "D", monto: 5, fecha_programada: "2026-12-22", estatus: "cancelado" }),
  ];
  const [h] = armarHojaPagos(ctas, pagos, "2026-12-22");
  const a = h.renglones.find((r) => r.oc === "1")!;
  assert.equal(a.cargo, null);
  assert.match(a.comentarios ?? "", /programado para el 18\/12/);
  assert.deepEqual(h.dia, { programado: { n: 1, monto: 40 }, pagado: { n: 1, monto: 100 }, pendiente: { n: 1, monto: 40 }, vencido: { n: 1, monto: 30 } });
  assert.equal(h.saldo, 900 - 40 - 30);
  const [t] = [resumenDiaTotal([h, h])];
  assert.equal(t.pagado.monto, 200);
});

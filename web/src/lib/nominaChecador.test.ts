import { test } from "node:test";
import assert from "node:assert/strict";
import { aprobableEnBloque, csvNominaChecador, filtrarPersonas, htmlNominaChecador, montoSugerido, notaSugerida, ordenarPersonas, resumenNomina, situacion, type PersonaNomina } from "./nominaChecador.ts";

const P = (x: Partial<PersonaNomina>): PersonaNomina => ({
  backoffice_id: "1", empleado: "Juan Pérez", empresa: "CSC", puesto: "Oficial", empresa_id: "e1", monto: 3000, efectivo: 0, transferencia: 3000,
  personal_id: "p1", ligado: false, expediente: "Juan Perez", tiene_cuenta: true, no_checa: false, no_checa_motivo: null,
  checador: { habiles: 6, dias_con_entrada: 6, faltas: 0, retardos: 0, dias_sin_salida: 0 }, revision: null, ...x,
});

test("situación de cada persona", () => {
  assert.equal(situacion(P({})), "cuadra");
  assert.equal(situacion(P({ monto: 0 })), "sin_pago");
  assert.equal(situacion(P({ personal_id: null })), "sin_expediente");
  assert.equal(situacion(P({ no_checa: true, tiene_cuenta: false })), "exento");
  assert.equal(situacion(P({ tiene_cuenta: false, checador: null })), "sin_cuenta");
  assert.equal(situacion(P({ checador: { habiles: 6, dias_con_entrada: 0, faltas: 6 } })), "sin_marcas");
  assert.equal(situacion(P({ checador: { habiles: 6, dias_con_entrada: 5, faltas: 1, retardos: 3 } })), "faltas");
  assert.equal(situacion(P({ checador: { habiles: 6, dias_con_entrada: 6, faltas: 0, retardos: 2 } })), "retardos");
});

test("aprobar en bloque solo lo que no tiene faltas ni está revisado", () => {
  assert.equal(aprobableEnBloque(P({})), true);
  assert.equal(aprobableEnBloque(P({ no_checa: true })), true);
  assert.equal(aprobableEnBloque(P({ checador: { habiles: 6, dias_con_entrada: 5, faltas: 1 } })), false);
  assert.equal(aprobableEnBloque(P({ revision: { estado: "aprobado", monto_aprobado: 3000, efectivo: 0, transferencia: 3000, nota: null, revisado_nombre: "x", revisado_en: null, pago_efectivo_id: null, pago_transferencia_id: null } })), false);
});

test("monto sugerido si se descuentan las faltas", () => {
  assert.equal(montoSugerido(P({})), null);
  assert.equal(montoSugerido(P({ monto: 2725.71, checador: { habiles: 6, dias_con_entrada: 3, faltas: 3 } })), 1362.86);
  assert.equal(montoSugerido(P({ checador: { habiles: 6, dias_con_entrada: 0, faltas: 9 } })), 0);
  assert.match(notaSugerida(P({ checador: { habiles: 6, dias_con_entrada: 4, faltas: 2, retardos: 4, dias_sin_salida: 1 } })), /4 de 6 días con entrada · 2 falta\(s\) · 4 retardo\(s\) · 1 sin salida/);
});

test("resumen, filtro, orden, Excel e impresión", () => {
  const rev = (estado: "aprobado" | "ajustado" | "observado", monto: number | null, pago: string | null = null) => ({ estado, monto_aprobado: monto, efectivo: 0, transferencia: monto, nota: "x", revisado_nombre: "RH", revisado_en: null, pago_efectivo_id: null, pago_transferencia_id: pago });
  const ps = [
    P({ backoffice_id: "1" }),
    P({ backoffice_id: "2", empleado: "Ana López", empresa: "AEP", checador: { habiles: 6, dias_con_entrada: 0, faltas: 6 }, revision: rev("observado", null) }),
    P({ backoffice_id: "3", empleado: "José Ñúñez", monto: 1000, revision: rev("ajustado", 800) }),
    P({ backoffice_id: "4", empleado: "Pedro", monto: 500, revision: rev("aprobado", 500, "pago1") }),
  ];
  const r = resumenNomina(ps);
  assert.equal(r.personas, 4);
  assert.equal(r.total, 7500);
  assert.equal(r.revisadas, 3);
  assert.equal(r.aprobado, 1300);
  assert.equal(r.observadas, 1);
  assert.equal(r.programadas, 1);
  assert.equal(r.porProgramar, 1);
  assert.equal(r.porEmpresa[0].empresa, "AEP");
  assert.equal(filtrarPersonas(ps, "jose nunez", "todas").length, 1);
  assert.equal(filtrarPersonas(ps, "", "pendientes").length, 1);
  assert.equal(filtrarPersonas(ps, "", "sin_marcas").length, 1);
  assert.equal(ordenarPersonas(ps)[0].backoffice_id, "1");
  assert.equal(ordenarPersonas(ps)[1].backoffice_id, "2");
  const csv = csvNominaChecador(ps, { inicio: "2026-11-22", fin: "2026-11-28" });
  assert.equal(csv.split("\n").length, 5);
  assert.match(csv, /Observado/);
  const html = htmlNominaChecador([P({ empleado: "<b>" })], { origen: "nomina_semanal", inicio: "2026-11-22", fin: "2026-11-28" });
  assert.match(html, /Nómina semanal del 2026-11-22 al 2026-11-28/);
  assert.match(html, /&lt;b&gt;/);
});

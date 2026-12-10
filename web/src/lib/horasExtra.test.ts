import { test } from "node:test";
import assert from "node:assert/strict";
import {
  csvResumenHx,
  cruzaMedianoche,
  diasLiberados,
  duracionVentana,
  formatoHoras,
  horasEnVentana,
  horasMaximasDia,
  revisarLiberacion,
  textoDias,
  textoHorario,
  ventanaAbierta,
  ventanaDelDia,
  type FormaLiberacion,
  type LiberacionHx,
} from "./horasExtra.ts";

const noche: LiberacionHx = { desde: "2026-12-10", hasta: "2026-12-12", hora_inicio: "18:00", hora_fin: "02:00", dias_semana: null, tope_horas: null };

test("horario que pasa al día siguiente", () => {
  assert.equal(cruzaMedianoche("18:00", "02:00"), true);
  assert.equal(cruzaMedianoche("08:00", "12:00"), false);
  assert.equal(duracionVentana("18:00", "02:00"), 8);
  assert.equal(duracionVentana("19:30", "22:00"), 2.5);
  assert.equal(textoHorario("18:00", "02:00"), "18:00 a 02:00 (del día siguiente)");
  assert.deepEqual(ventanaDelDia(noche, "2026-12-12"), { inicio: "2026-12-12T18:00", fin: "2026-12-13T02:00" });
});

test("ventana abierta: de ayer pasada la medianoche, tolerancia y fuera de rango", () => {
  assert.equal(ventanaAbierta(noche, "2026-12-10T17:40")?.fecha, "2026-12-10"); // 20 min antes
  assert.equal(ventanaAbierta(noche, "2026-12-10T17:20"), null);
  assert.equal(ventanaAbierta(noche, "2026-12-11T01:30")?.fecha, "2026-12-10"); // la de ayer
  assert.equal(ventanaAbierta(noche, "2026-12-13T01:00")?.fecha, "2026-12-12"); // último día, termina al siguiente
  assert.equal(ventanaAbierta(noche, "2026-12-13T19:00"), null);
  const sabados = { ...noche, desde: "2026-12-07", hasta: "2026-12-20", dias_semana: [6], hora_inicio: "08:00", hora_fin: "14:00" };
  assert.equal(ventanaAbierta(sabados, "2026-12-12T09:00")?.fecha, "2026-12-12");
  assert.equal(ventanaAbierta(sabados, "2026-12-11T09:00"), null);
  assert.deepEqual(diasLiberados(sabados), ["2026-12-12", "2026-12-19"]);
  assert.equal(textoDias([6, 1]), "lun, sáb");
  assert.equal(textoDias(null), "todos los días");
});

test("horas dentro de la ventana y con tope", () => {
  const vi = "2026-12-10T18:00:00-06:00";
  const vf = "2026-12-11T02:00:00-06:00";
  assert.equal(horasEnVentana("2026-12-10T17:45:00-06:00", "2026-12-11T01:30:00-06:00", vi, vf), 7.5);
  assert.equal(horasEnVentana("2026-12-10T18:00:00-06:00", "2026-12-11T03:00:00-06:00", vi, vf), 8);
  assert.equal(horasEnVentana("2026-12-10T18:00:00-06:00", "2026-12-11T03:00:00-06:00", vi, vf, 3), 3);
  assert.equal(horasMaximasDia({ hora_inicio: "18:00", hora_fin: "02:00", tope_horas: 3 }), 3);
  assert.equal(formatoHoras(7.5), "7 h 30 min");
  assert.equal(formatoHoras(0), "0 h");
});

test("revisar la liberación", () => {
  const f: FormaLiberacion = { proyecto_id: "", desde: "2026-12-10", hasta: "2026-12-12", hora_inicio: "18:00", hora_fin: "02:00", dias_semana: [1, 2, 3, 4, 5, 6, 7], tope_horas: "", motivo: "Colado de losa", personas: ["a"] };
  assert.equal(revisarLiberacion(f, "2026-12-10"), null);
  assert.match(revisarLiberacion({ ...f, motivo: " " }, "2026-12-10") ?? "", /motivo/);
  assert.match(revisarLiberacion({ ...f, personas: [] }, "2026-12-10") ?? "", /persona/);
  assert.match(revisarLiberacion({ ...f, hora_fin: "18:00" }, "2026-12-10") ?? "", /iguales/);
  assert.match(revisarLiberacion({ ...f, desde: "2026-12-01" }, "2026-12-10") ?? "", /pasados/);
  assert.match(revisarLiberacion({ ...f, dias_semana: [1] , desde: "2026-12-11", hasta: "2026-12-12"}, "2026-12-10") ?? "", /ninguno/);
  assert.match(revisarLiberacion({ ...f, tope_horas: "30" }, "2026-12-10") ?? "", /tope/);
});

test("Excel del resumen", () => {
  const csv = csvResumenHx([{ profile_id: "1", nombre: "Pérez, Juan", registros: 2, horas_aprobadas: 5.5, horas_por_validar: 2, abiertas: 0, horas_rechazadas: 0, dias: 2 }], "2026-12-01", "2026-12-15");
  assert.match(csv, /^Persona,/);
  assert.match(csv, /"Pérez, Juan",2,5.5,2,0,0/);
});

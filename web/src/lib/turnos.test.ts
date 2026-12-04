import { test } from "node:test";
import assert from "node:assert/strict";
import { diaIso, horaLimiteComedor, proximosDias, textoDias, textoTurno, turnoSiguiente, turnosDeLaPersona, type Turno } from "./turnos.ts";

const T: Turno[] = [
  { clave: "nocturno", nombre: "Nocturno", hora_inicio: "22:00:00", hora_fin: "06:00:00", comedor_hora_limite: "20:00:00", orden: 3 },
  { clave: "matutino", nombre: "Matutino", hora_inicio: "06:00:00", hora_fin: "14:00:00", comedor_hora_limite: "11:00:00", orden: 1 },
  { clave: "vespertino", nombre: "Vespertino", hora_inicio: "14:00:00", hora_fin: "22:00:00", comedor_hora_limite: "16:00:00", orden: 2 },
];

test("turno siguiente y doble turno", () => {
  assert.equal(turnoSiguiente(T, "matutino")?.clave, "vespertino");
  assert.equal(turnoSiguiente(T, "nocturno")?.clave, "matutino");
  assert.deepEqual(turnosDeLaPersona(T, "vespertino", true).map((t) => t.clave), ["vespertino", "nocturno"]);
  assert.deepEqual(turnosDeLaPersona(T, "vespertino", false).map((t) => t.clave), ["vespertino"]);
  assert.deepEqual(turnosDeLaPersona(T, null, true), []);
  assert.equal(textoTurno(T[0]), "Nocturno 22:00 a 06:00");
});

test("textoDias con fines de semana", () => {
  assert.equal(textoDias([1, 2, 3, 4, 5, 6]), "lun a sáb");
  assert.equal(textoDias([7, 1, 2, 3, 4, 5, 6]), "todos los días");
  assert.equal(textoDias([6, 7]), "sáb y dom");
  assert.equal(textoDias([1, 3, 7]), "lun, mié y dom");
  assert.equal(textoDias(null), "según tu jornada");
});

test("días para pedir comida incluyen sábado y domingo", () => {
  assert.equal(diaIso("2026-12-06"), 7);
  assert.equal(diaIso("2026-12-07"), 1);
  // viernes 4-dic-2026 a las 12:00 MX
  const dias = proximosDias(4, new Date("2026-12-04T18:00:00Z"));
  assert.deepEqual(dias.map((d) => d.etiqueta), ["Hoy", "Mañana", "dom 6", "lun 7"]);
  assert.deepEqual(dias.map((d) => d.finDeSemana), [false, true, true, false]);
  assert.equal(horaLimiteComedor(T[0], "11:00:00"), "20:00");
  assert.equal(horaLimiteComedor(null, "11:00:00"), "11:00");
});

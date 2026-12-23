import { test } from "node:test";
import assert from "node:assert/strict";
import { armarReporteChecador, textoReingresos, csvReporteChecador, formatoHoras, htmlReporteChecador, totalesPorPersona, type MarcaReporte, estadoChecador } from "./reporteChecador.ts";

// 9-oct-2026 en México = UTC-6.
const m = (profile_id: string, nombre: string, tipo: MarcaReporte["tipo"], horaMx: string, fecha = "2026-10-09", anulada = false, automatica = false): MarcaReporte => ({
  profile_id,
  nombre,
  tipo,
  created_at: new Date(`${fecha}T${horaMx}:00-06:00`).toISOString(),
  anulada,
  automatica,
});

test("salida del cierre automático: cuenta las horas y queda marcada en fila, CSV y HTML", () => {
  const filas = armarReporteChecador([m("a", "Ana", "entrada", "07:44"), m("a", "Ana", "salida", "15:44", "2026-10-09", false, true)], new Date("2026-10-10T12:00:00-06:00"));
  assert.equal(filas.length, 1);
  assert.equal(filas[0].minutos, 480);
  assert.equal(filas[0].automatica, true);
  assert.ok(csvReporteChecador(filas).includes('"sí"'));
  assert.ok(htmlReporteChecador(filas, "p").includes("(auto)"));
  // Una salida real posterior (no anulada) gana y la fila deja de ser automática.
  const f2 = armarReporteChecador([m("a", "Ana", "entrada", "07:44"), m("a", "Ana", "salida", "15:44", "2026-10-09", false, true), m("a", "Ana", "salida", "19:10")]);
  assert.equal(f2[0].automatica, false);
  assert.equal(f2[0].minutos, 686);
});

test("día completo: 4 etapas y horas activas sin la comida", () => {
  const filas = armarReporteChecador([
    m("a", "Ana", "entrada", "08:00"),
    m("a", "Ana", "comida_inicio", "14:00"),
    m("a", "Ana", "comida_fin", "15:00"),
    m("a", "Ana", "salida", "18:30"),
  ]);
  assert.equal(filas.length, 1);
  assert.equal(filas[0].fecha, "2026-10-09");
  assert.equal(filas[0].minutos, 9.5 * 60);
  assert.deepEqual(filas[0].faltan, []);
  assert.equal(formatoHoras(filas[0].minutos), "9:30 h");
});

test("sin comida cuenta todo; sin salida no hay horas; anuladas no cuentan", () => {
  const filas = armarReporteChecador([
    m("b", "Beto", "entrada", "09:00"),
    m("b", "Beto", "salida", "17:00"),
    m("c", "Caro", "entrada", "08:10"),
    m("c", "Caro", "salida", "12:00", "2026-10-09", true),
  ]);
  const beto = filas.find((f) => f.nombre === "Beto")!;
  assert.equal(beto.minutos, 8 * 60);
  assert.deepEqual(beto.faltan, ["salida a comer", "regreso de comer"]);
  const caro = filas.find((f) => f.nombre === "Caro")!;
  assert.equal(caro.minutos, null);
  assert.ok(caro.faltan.includes("salida"));
});

test("entrada repetida toma la primera y salida la última; separa días; totales", () => {
  const filas = armarReporteChecador([
    m("a", "Ana", "entrada", "08:05"),
    m("a", "Ana", "entrada", "08:00"),
    m("a", "Ana", "salida", "16:00"),
    m("a", "Ana", "salida", "17:00"),
    m("a", "Ana", "entrada", "08:00", "2026-10-08"),
    m("a", "Ana", "salida", "14:00", "2026-10-08"),
  ]);
  assert.deepEqual(filas.map((f) => f.fecha), ["2026-10-09", "2026-10-08"]);
  assert.equal(filas[0].minutos, 9 * 60);
  const t = totalesPorPersona(filas).get("a")!;
  assert.equal(t.minutos, 15 * 60);
  assert.equal(t.dias, 2);
  assert.ok(csvReporteChecador(filas).includes('"Ana","2026-10-09","08:00"'));
  assert.ok(htmlReporteChecador(filas, "semana").includes("landscape"));
});

test("hoy sin salida está en turno, no cuenta como sin cerrar", () => {
  const ahora = new Date("2026-10-09T13:00:00-06:00");
  const filas = armarReporteChecador([m("a", "Ana", "entrada", "08:00"), m("a", "Ana", "entrada", "08:00", "2026-10-08")], ahora);
  const hoy = filas.find((f) => f.fecha === "2026-10-09")!;
  const ayer = filas.find((f) => f.fecha === "2026-10-08")!;
  assert.equal(hoy.enTurno, true);
  assert.equal(ayer.enTurno, false);
  assert.equal(totalesPorPersona(filas).get("a")!.incompletos, 1);
});

test("estado del checador: cada día empieza fuera aunque haya quedado una entrada abierta", () => {
  const ahora = "2026-10-19T16:30:00Z"; // 10:30 MX
  assert.deepEqual(estadoChecador(null, ahora), { estado: "fuera", abiertoDeOtroDia: null });
  // Laura: entrada del 28-sep sin salida.
  assert.deepEqual(estadoChecador({ tipo: "entrada", created_at: "2026-09-28T16:08:34Z" }, ahora), { estado: "fuera", abiertoDeOtroDia: "2026-09-28" });
  assert.deepEqual(estadoChecador({ tipo: "entrada", created_at: "2026-10-19T14:00:00Z" }, ahora), { estado: "dentro", abiertoDeOtroDia: null });
  assert.deepEqual(estadoChecador({ tipo: "comida_inicio", created_at: "2026-10-19T16:00:00Z" }, ahora), { estado: "comida", abiertoDeOtroDia: null });
  // Entrada a las 11 p. m. MX del día 18 (05:00 UTC del 19): turno nocturno,
  // sigue "dentro" el día siguiente mientras no pasen 16 h (4-dic-2026).
  assert.equal(estadoChecador({ tipo: "entrada", created_at: "2026-10-19T05:00:00Z" }, ahora).estado, "dentro");
  // Entrada de las 7 a. m. MX del día 18 sin salida: más de 16 h, día nuevo.
  assert.equal(estadoChecador({ tipo: "entrada", created_at: "2026-10-18T13:00:00Z" }, ahora).estado, "fuera");
  assert.equal(estadoChecador({ tipo: "salida", created_at: "2026-10-19T15:00:00Z" }, ahora).estado, "fuera");
});

test("salió y volvió a entrar: se ve el segundo ingreso y el rato fuera no cuenta", () => {
  // Eric, 22-dic-2026: entrada 09:36, salida 15:38, entrada 16:41, salida 18:27.
  const filas = armarReporteChecador([
    m("e", "Eric", "entrada", "09:36"),
    m("e", "Eric", "salida", "15:38"),
    m("e", "Eric", "entrada", "16:41"),
    m("e", "Eric", "salida", "18:27"),
  ], new Date("2026-10-10T12:00:00-06:00"));
  const f = filas[0];
  assert.equal(f.reingresos.length, 1);
  assert.equal(textoReingresos(f), "15:38 → 16:41");
  assert.equal(f.minutos, 362 + 106);
  assert.deepEqual(f.faltan, []);
  assert.ok(csvReporteChecador(filas).includes("15:38 → 16:41"));
  assert.ok(htmlReporteChecador(filas, "p").includes("Salió y volvió a entrar"));
  // Doble clic (sale y entra en el mismo minuto) no es un segundo ingreso.
  const doble = armarReporteChecador([m("j", "Juan", "entrada", "08:29"), m("j", "Juan", "salida", "08:29"), m("j", "Juan", "entrada", "08:29"), m("j", "Juan", "salida", "12:59")]);
  assert.equal(doble[0].reingresos.length, 0);
  assert.equal(doble[0].minutos, 270);
  // Volvió a entrar y no marcó salida: cuenta lo cerrado y avisa.
  const abierto = armarReporteChecador([m("o", "Óscar", "entrada", "08:00"), m("o", "Óscar", "salida", "17:00"), m("o", "Óscar", "entrada", "20:53")], new Date("2026-10-10T12:00:00-06:00"));
  assert.equal(abierto[0].minutos, 540);
  assert.ok(abierto[0].faltan.some((x) => x.includes("20:53")));
});

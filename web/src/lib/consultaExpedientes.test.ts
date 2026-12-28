import { test } from "node:test";
import assert from "node:assert/strict";
import { consultaExpedientes, soloConsultaExpedientes } from "./modulos.ts";
import { SECCIONES } from "./menu.ts";

test("consulta de expedientes: el área contable ve solo el expediente de RH", () => {
  const paola = { rol: "operativo", modulos: ["rh_consulta"] };
  const belen = { rol: "corporativo", modulos: ["legal", "contabilidad", "rh_consulta"] };
  const laura = { rol: "direccion", modulos: ["rh", "rh_consulta"] };
  assert.equal(consultaExpedientes(paola), true);
  assert.equal(soloConsultaExpedientes(paola), true);
  assert.equal(soloConsultaExpedientes(belen), true);
  assert.equal(soloConsultaExpedientes(laura), false, "quien ya es RH conserva todo");
  assert.equal(soloConsultaExpedientes({ rol: "almacen", modulos: [] }), false);

  const rh = SECCIONES.flatMap((s) => s.entradas).find((e) => e.ruta === "/rh")!;
  const perfil = { ...paola, id: "x" } as never;
  assert.equal(rh.visible(perfil), true);
  const hijos = (rh.niveles ?? []).filter((n) => !n.visible || n.visible(perfil)).flatMap((n) => (n.hijos ?? [n]).filter((h) => !h.visible || h.visible(perfil)).map((h) => h.ruta));
  assert.deepEqual(hijos, ["/rh?tab=documentos"]);
});

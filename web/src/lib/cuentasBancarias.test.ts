import { test } from "node:test";
import assert from "node:assert/strict";
import { nombreBanco, revisarCuentaNueva, tieneLector } from "./cuentasBancarias.ts";

test("nombreBanco junta los bancos conocidos y respeta los nuevos", () => {
  assert.equal(nombreBanco("Ban Bajío"), "BanBajio");
  assert.equal(nombreBanco("bbva"), "BBVA");
  assert.equal(nombreBanco("  Banregio  "), "Banregio");
  assert.ok(tieneLector("banbajio"));
  assert.ok(!tieneLector("Banregio"));
});

test("revisarCuentaNueva pide terminación de 4 dígitos y no repite", () => {
  const ya = [{ banco: "BanBajio", ultimos_4: "5403" }];
  assert.match(revisarCuentaNueva({ banco: "BanBajio", ultimos4: "540", alias: "" }, ya) ?? "", /4 dígitos/);
  assert.match(revisarCuentaNueva({ banco: "Ban Bajío", ultimos4: "5403", alias: "" }, ya) ?? "", /Ya existe/);
  assert.equal(revisarCuentaNueva({ banco: "Banregio", ultimos4: "5403", alias: "" }, ya), null);
  assert.match(revisarCuentaNueva({ banco: "", ultimos4: "1234", alias: "" }, ya) ?? "", /banco/);
});

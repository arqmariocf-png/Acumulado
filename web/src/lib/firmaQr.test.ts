import { test } from "node:test";
import assert from "node:assert/strict";
import { bloqueFirmaRecibe, contenidoResguardoHerramienta, contenidoResponsivaEpp, urlFirma } from "./firmaQr.ts";

test("urlFirma arma la liga sin dobles diagonales", () => {
  assert.equal(urlFirma("https://app.mx/", "abc"), "https://app.mx/firmar/abc");
});

test("contenido del resguardo lista las piezas y el compromiso", () => {
  const c = contenidoResguardoHerramienta(
    [
      { folio: "HE-CSC-0001", nombre: "Taladro", marca: "Makita", modelo: "HP1630", numero_serie: "A1", condicion: "buena" },
      { folio: "HE-CSC-0002", nombre: "Esmeril" },
    ],
    "Arturo Pérez",
    null,
    "Fernanda",
  );
  assert.equal(c.titulo, "Resguardo de herramienta (2 piezas)");
  assert.equal(c.contenido.renglones[0].detalle, "Makita HP1630 · serie A1 · condición buena");
  assert.equal(c.contenido.renglones[1].detalle, null);
  assert.match(c.texto, /Recibe: Arturo Pérez/);
  assert.match(c.texto, /- HE-CSC-0001 Taladro/);
  assert.match(c.texto, /artículo 110/);
  assert.doesNotMatch(c.texto, /Obra:/);
});

test("contenido de la responsiva de EPP", () => {
  const c = contenidoResponsivaEpp("EPP-CSC-0001", [{ descripcion: "Casco", cantidad: 1 }, { descripcion: "Botas", talla: "27", cantidad: 1, unidad: "par" }], "Arturo", "Nave 40", "RH");
  assert.equal(c.titulo, "Responsiva de EPP EPP-CSC-0001");
  assert.equal(c.contenido.renglones[1].detalle, "1 par · talla 27");
  assert.match(c.texto, /Obra: Nave 40/);
});

test("bloque de firma: sin firma, pendiente con QR y firmada", () => {
  assert.match(bloqueFirmaRecibe("Arturo", null), /Recibe<br><strong>Arturo/);
  assert.match(bloqueFirmaRecibe("Arturo", { estado: "pendiente", qrSvg: "<svg></svg>" }), /<svg><\/svg>.*Escanea con tu celular/);
  const f = bloqueFirmaRecibe("Arturo", { estado: "firmada", firmadaPor: "Arturo Pérez", firmadaEn: "2026-12-01T18:00:00Z", metodo: "credencial" });
  assert.match(f, /Firmado digitalmente con su credencial QR/);
  assert.match(f, /Arturo Pérez/);
  assert.doesNotMatch(f, /Escanea/);
});

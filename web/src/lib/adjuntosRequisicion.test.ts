import { test } from "node:test";
import assert from "node:assert/strict";
import { adjuntosDe, conteoPorLinea, esImagenAdjunto, puedeQuitarAdjunto, revisarAdjunto, textoTamano, type AdjuntoRequisicion } from "./adjuntosRequisicion.ts";

const base: AdjuntoRequisicion = {
  id: "a1",
  requisicion_id: "r1",
  linea_id: null,
  nombre_original: "foto.jpg",
  tipo_mime: "image/jpeg",
  tamano: 1000,
  nota: null,
  subido_por: "u1",
  subido_por_nombre: "Ana",
  created_at: "2026-12-10T10:00:00Z",
};

test("revisarAdjunto acepta fotos, PDF y documentos y rechaza lo demás", () => {
  assert.equal(revisarAdjunto({ name: "x.jpg", size: 10, type: "image/jpeg" }), null);
  assert.equal(revisarAdjunto({ name: "ficha.pdf", size: 10, type: "application/pdf" }), null);
  assert.equal(revisarAdjunto({ name: "plano.dwg", size: 10, type: "" }), null);
  assert.match(revisarAdjunto({ name: "virus.exe", size: 10, type: "application/x-msdownload" }) ?? "", /no es foto/);
  assert.match(revisarAdjunto({ name: "vacio.jpg", size: 0, type: "image/jpeg" }) ?? "", /vacío/);
  assert.match(revisarAdjunto({ name: "grande.pdf", size: 26 * 1024 * 1024, type: "application/pdf" }) ?? "", /25 MB/);
});

test("esImagenAdjunto por tipo o por extensión", () => {
  assert.equal(esImagenAdjunto(base), true);
  assert.equal(esImagenAdjunto({ tipo_mime: null, nombre_original: "IMG_1.HEIC" }), true);
  assert.equal(esImagenAdjunto({ tipo_mime: "application/pdf", nombre_original: "a.pdf" }), false);
});

test("adjuntos por renglón y conteo", () => {
  const lista = [base, { ...base, id: "a2", linea_id: "l1" }, { ...base, id: "a3", linea_id: "l1" }, { ...base, id: "a4", linea_id: "l2" }];
  assert.deepEqual(adjuntosDe(lista, null).map((a) => a.id), ["a1"]);
  assert.deepEqual(adjuntosDe(lista, "l1").map((a) => a.id), ["a2", "a3"]);
  const c = conteoPorLinea(lista);
  assert.equal(c.get("l1"), 2);
  assert.equal(c.get("l2"), 1);
  assert.equal(c.get("l3"), undefined);
});

test("quién puede quitar un adjunto", () => {
  assert.equal(puedeQuitarAdjunto(base, "u1", "supervisor"), true);
  assert.equal(puedeQuitarAdjunto(base, "u2", "almacen"), true);
  assert.equal(puedeQuitarAdjunto(base, "u2", "supervisor"), false);
  assert.equal(puedeQuitarAdjunto(base, null, "admin"), false);
});

test("textoTamano", () => {
  assert.equal(textoTamano(500), "500 B");
  assert.equal(textoTamano(2048), "2 KB");
  assert.equal(textoTamano(3 * 1024 * 1024), "3.0 MB");
  assert.equal(textoTamano(null), "");
});

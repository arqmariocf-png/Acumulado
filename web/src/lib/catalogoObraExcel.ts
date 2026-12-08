// Catálogo del cliente de una obra desde un Excel (8-dic-2026, Laura: "en
// catálogo y avance necesito un botón de eliminar o editar conceptos y subir
// el Excel para que se importe todo de jalón"). Busca el renglón de
// encabezados (clave, concepto/descripción, unidad, cantidad, P.U.) en las
// primeras filas de cada hoja; si no lo hay, lee las columnas en el orden de
// siempre (clave · concepto · unidad · cantidad · P.U.).

export interface ConceptoCatalogo {
  clave: string | null;
  concepto: string;
  unidad: string | null;
  cantidad: number;
  precio_unitario: number;
  cantidad_ejecutada?: number;
}

type Celda = unknown;

const sinAcentos = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/** Número de una celda de Excel: acepta "$1,234.50", "1 234", "12%" no. */
export function numeroCelda(v: Celda): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v == null) return null;
  const limpio = String(v).replace(/[$\s]/g, "").replace(/,/g, "");
  if (!limpio || !/^-?\d+(\.\d+)?$/.test(limpio)) return null;
  const n = Number(limpio);
  return Number.isFinite(n) ? n : null;
}

const texto = (v: Celda): string => (v == null ? "" : String(v).replace(/\s+/g, " ").trim());

type Columna = "clave" | "concepto" | "unidad" | "cantidad" | "pu" | "ejecutado";

function columnaDe(encabezado: string): Columna | null {
  const t = sinAcentos(encabezado);
  if (!t) return null;
  if (/^(clave|cve|codigo|no\.?|num\.?|numero|partida|id)$/.test(t) || /^clave\b/.test(t)) return "clave";
  if (/(precio unitario|p\.?\s?u\.?$|^pu$|unitario|costo unitario)/.test(t)) return "pu";
  if (/(ejecutad|avance|acumulad|estimad)/.test(t)) return "ejecutado";
  if (/^(cantidad|cant\.?|volumen|vol\.?)\b/.test(t) || t === "cantidad") return "cantidad";
  if (/^(unidad|u\.?|um|u\.?m\.?|unid\.?)$/.test(t) || /^unidad/.test(t)) return "unidad";
  if (/(concepto|descripcion|actividad|trabajo)/.test(t)) return "concepto";
  return null;
}

/** Índices de columnas si la fila parece de encabezados (concepto, cantidad y P.U. al menos). */
export function encabezadosCatalogo(fila: Celda[]): Partial<Record<Columna, number>> | null {
  const m: Partial<Record<Columna, number>> = {};
  fila.forEach((c, i) => {
    const col = columnaDe(texto(c));
    if (col && m[col] == null) m[col] = i;
  });
  return m.concepto != null && m.cantidad != null && m.pu != null ? m : null;
}

/** Lee los conceptos de las filas de una hoja (header: 1 de SheetJS). */
export function conceptosDesdeFilas(filas: Celda[][]): ConceptoCatalogo[] {
  let mapa: Partial<Record<Columna, number>> | null = null;
  let desde = 0;
  for (let i = 0; i < Math.min(filas.length, 40); i++) {
    const m = encabezadosCatalogo(filas[i] ?? []);
    if (m) {
      mapa = m;
      desde = i + 1;
      break;
    }
  }
  const out: ConceptoCatalogo[] = [];
  for (const f of filas.slice(desde)) {
    if (!f || f.every((c) => texto(c) === "")) continue;
    let clave: string | null, concepto: string, unidad: string | null, cant: number | null, pu: number | null;
    let ejec: number | null = null;
    if (mapa) {
      clave = mapa.clave != null ? texto(f[mapa.clave]) || null : null;
      concepto = texto(f[mapa.concepto!]);
      unidad = mapa.unidad != null ? texto(f[mapa.unidad]) || null : null;
      cant = numeroCelda(f[mapa.cantidad!]);
      pu = numeroCelda(f[mapa.pu!]);
      if (mapa.ejecutado != null) ejec = numeroCelda(f[mapa.ejecutado]);
    } else if (f.length >= 5 && numeroCelda(f[3]) != null && numeroCelda(f[4]) != null) {
      clave = texto(f[0]) || null;
      concepto = texto(f[1]);
      unidad = texto(f[2]) || null;
      cant = numeroCelda(f[3]);
      pu = numeroCelda(f[4]);
    } else if (f.length >= 4 && numeroCelda(f[2]) != null && numeroCelda(f[3]) != null) {
      clave = null;
      concepto = texto(f[0]);
      unidad = texto(f[1]) || null;
      cant = numeroCelda(f[2]);
      pu = numeroCelda(f[3]);
    } else continue;
    // Sin concepto, o sin cantidad y P.U. (títulos de capítulo, subtotales): fuera.
    if (!concepto || cant == null || pu == null) continue;
    if (/^(sub)?total\b/i.test(sinAcentos(concepto))) continue;
    const c: ConceptoCatalogo = { clave, concepto, unidad, cantidad: cant, precio_unitario: pu };
    if (ejec != null && ejec >= 0) c.cantidad_ejecutada = ejec;
    out.push(c);
  }
  return out;
}

/** De todas las hojas, la que trae más conceptos. */
export function conceptosDesdeLibro(hojas: { nombre: string; filas: Celda[][] }[]): { hoja: string; conceptos: ConceptoCatalogo[] } | null {
  let mejor: { hoja: string; conceptos: ConceptoCatalogo[] } | null = null;
  for (const h of hojas) {
    const cs = conceptosDesdeFilas(h.filas);
    if (cs.length && (!mejor || cs.length > mejor.conceptos.length)) mejor = { hoja: h.nombre, conceptos: cs };
  }
  return mejor;
}

/** Revisa un concepto editado a mano. */
export function revisarConcepto(c: { concepto: string; cantidad: string; precio_unitario: string; cantidad_ejecutada?: string }): string | null {
  if (!c.concepto.trim()) return "Escribe el concepto.";
  const cant = numeroCelda(c.cantidad);
  if (cant == null || cant < 0) return "La cantidad debe ser un número positivo.";
  const pu = numeroCelda(c.precio_unitario);
  if (pu == null || pu < 0) return "El P.U. debe ser un número positivo.";
  if (c.cantidad_ejecutada != null && c.cantidad_ejecutada.trim() !== "") {
    const e = numeroCelda(c.cantidad_ejecutada);
    if (e == null || e < 0) return "Lo ejecutado debe ser un número positivo.";
  }
  return null;
}

export function importeCatalogo(cs: Pick<ConceptoCatalogo, "cantidad" | "precio_unitario">[]): number {
  return Math.round(cs.reduce((s, c) => s + c.cantidad * c.precio_unitario, 0) * 100) / 100;
}

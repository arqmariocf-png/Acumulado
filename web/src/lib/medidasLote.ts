// Medidas de un lote de producción (2-dic-2026, Jaime: "en las órdenes de
// producción solo tenemos para poner cantidad pero no para especificar la
// medida de las viguetas"). Un lote sale en varios largos; la base guarda
// ordenes_produccion.medidas = [{largo_m, piezas}] y calcula la cantidad
// planeada (suma de piezas) y los metros lineales. Aquí: limpiar lo capturado,
// los totales y el texto corto para la lista.

export interface MedidaLote {
  largo_m: number;
  piezas: number;
}

export interface FilaMedida {
  largo: string;
  piezas: string;
}

const num = (s: string) => Number(String(s ?? "").replace(/,/g, ".").trim());

/** Renglones capturados → medidas válidas (sin renglones vacíos) o el error. */
export function limpiarMedidas(filas: FilaMedida[]): { medidas: MedidaLote[]; error: string | null } {
  const medidas: MedidaLote[] = [];
  for (const [i, f] of filas.entries()) {
    if (!f.largo.trim() && !f.piezas.trim()) continue;
    const largo = num(f.largo);
    const piezas = num(f.piezas);
    if (!(largo > 0) || !(piezas > 0)) return { medidas: [], error: `Renglón ${i + 1}: escribe el largo en metros y las piezas.` };
    if (largo > 20) return { medidas: [], error: `Renglón ${i + 1}: ${largo} m es demasiado largo; el largo va en metros (ej. 2.70).` };
    const previo = medidas.find((m) => m.largo_m === largo);
    if (previo) previo.piezas += piezas;
    else medidas.push({ largo_m: largo, piezas });
  }
  medidas.sort((a, b) => a.largo_m - b.largo_m);
  return { medidas, error: null };
}

export function totalesMedidas(medidas: MedidaLote[]): { piezas: number; metros: number } {
  const piezas = medidas.reduce((s, m) => s + m.piezas, 0);
  const metros = Math.round(medidas.reduce((s, m) => s + m.piezas * m.largo_m, 0) * 100) / 100;
  return { piezas, metros };
}

const fmtLargo = (n: number) => n.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "20 × 2.70 m · 15 × 3.60 m" */
export function textoMedidas(medidas: MedidaLote[] | null | undefined): string {
  return (medidas ?? []).map((m) => `${m.piezas} × ${fmtLargo(m.largo_m)} m`).join(" · ");
}

/** Productos que se fabrican por largo (vigueta). */
export function llevaMedidas(producto: { tipo?: string | null; nombre?: string | null } | null | undefined): boolean {
  if (!producto) return false;
  return producto.tipo === "vigueta" || /vigueta/i.test(producto.nombre ?? "");
}

export function filasDesdeMedidas(medidas: MedidaLote[] | null | undefined): FilaMedida[] {
  const filas = (medidas ?? []).map((m) => ({ largo: String(m.largo_m), piezas: String(m.piezas) }));
  return filas.length ? filas : [{ largo: "", piezas: "" }];
}

/** Siguiente folio de lote de la empresa (2-dic-2026, Mario: "a Balken y
 * Clavicón dales sus folios con sus iniciales"): <CÓDIGO>-001 (VBB-001,
 * MCC-006), con el número más alto que ya tenga la empresa + 1. La base hace
 * lo mismo (fn_lote_siguiente_folio) y pone el prefijo si se captura solo el
 * número. */
export function siguienteFolioLote(folios: (string | null | undefined)[], codigo?: string | null): string {
  let max = 0;
  let ancho = 3;
  for (const f of folios) {
    const m = String(f ?? "").replace(/[oO](?=\d)/g, "0").match(/(\d+)\s*$/);
    if (!m) continue;
    const n = Number(m[1]);
    if (n > max) max = n;
    if (m[1].length > ancho) ancho = m[1].length;
  }
  const numero = String(max + 1).padStart(ancho, "0");
  return codigo ? `${codigo}-${numero}` : numero;
}

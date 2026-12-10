// Referencias visuales de una requisición (10-dic-2026, Mario: "un botón para
// adjuntar un documento o imagen que se use como referencia visual para que se
// compre exactamente el material solicitado"). Reglas puras, sin DOM.

export const TAMANO_MAXIMO_ADJUNTO = 25 * 1024 * 1024;

/** Lo que se acepta en el selector de archivos. */
export const ACEPTA_ADJUNTO = "image/*,application/pdf,.pdf,.doc,.docx,.xls,.xlsx,.dwg,.dxf";

const EXTENSIONES = ["png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "bmp", "pdf", "doc", "docx", "xls", "xlsx", "dwg", "dxf"];

export interface AdjuntoRequisicion {
  id: string;
  requisicion_id: string;
  linea_id: string | null;
  nombre_original: string;
  tipo_mime: string | null;
  tamano: number | null;
  nota: string | null;
  subido_por: string;
  subido_por_nombre: string | null;
  created_at: string;
}

function extension(nombre: string): string {
  const i = nombre.lastIndexOf(".");
  return i >= 0 ? nombre.slice(i + 1).toLowerCase() : "";
}

export function esImagenAdjunto(a: { tipo_mime?: string | null; nombre_original?: string; name?: string; type?: string }): boolean {
  const tipo = (a.tipo_mime ?? a.type ?? "").toLowerCase();
  if (tipo.startsWith("image/")) return true;
  return /^(png|jpe?g|gif|webp|heic|heif|bmp)$/.test(extension(a.nombre_original ?? a.name ?? ""));
}

/** null si se puede subir; si no, por qué. */
export function revisarAdjunto(archivo: { name: string; size: number; type: string }): string | null {
  if (!archivo.size) return `"${archivo.name}" está vacío.`;
  if (archivo.size > TAMANO_MAXIMO_ADJUNTO) return `"${archivo.name}" pasa de 25 MB.`;
  const tipo = archivo.type.toLowerCase();
  if (tipo.startsWith("image/") || tipo === "application/pdf") return null;
  if (EXTENSIONES.includes(extension(archivo.name))) return null;
  return `"${archivo.name}" no es foto, PDF, Word, Excel ni plano.`;
}

export function textoTamano(bytes: number | null | undefined): string {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Adjuntos de toda la requisición (linea_id null) o de un renglón. */
export function adjuntosDe(lista: AdjuntoRequisicion[], lineaId: string | null): AdjuntoRequisicion[] {
  return lista.filter((a) => (a.linea_id ?? null) === lineaId);
}

/** Cuántos adjuntos tiene cada renglón (para el 📎 de la tabla). */
export function conteoPorLinea(lista: AdjuntoRequisicion[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const a of lista) if (a.linea_id) m.set(a.linea_id, (m.get(a.linea_id) ?? 0) + 1);
  return m;
}

/** Quita lo subió quien lo subió o almacén/dirección/corporativo/admin (igual que la RLS). */
export function puedeQuitarAdjunto(a: Pick<AdjuntoRequisicion, "subido_por">, uid: string | null | undefined, rol: string | null | undefined): boolean {
  if (!uid) return false;
  if (a.subido_por === uid) return true;
  return ["admin", "corporativo", "direccion", "almacen"].includes(rol ?? "");
}

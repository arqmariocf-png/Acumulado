// Firma con QR (1-dic-2026, Mario: "la firma realízala con un QR para que sea
// muy fácil; esto también con todos los demás"). La base es
// firmas_documento (fn_firma_crear / _ver / _firmar / _con_credencial /
// _con_dibujo). Aquí: lo que se firma, la liga y el bloque de la hoja impresa.

export type TipoFirma = "resguardo_herramienta" | "responsiva_epp";
export type MetodoFirma = "qr_cuenta" | "credencial" | "dibujo";

export const TEXTO_METODO: Record<MetodoFirma, string> = {
  qr_cuenta: "con su cuenta (QR)",
  credencial: "con su credencial QR",
  dibujo: "con firma en pantalla",
};

export interface RenglonFirma {
  clave: string;
  descripcion: string;
  detalle?: string | null;
}

export interface ContenidoFirma {
  titulo: string;
  contenido: { renglones: RenglonFirma[]; obra?: string | null; entrega?: string | null; empresa?: string | null };
  texto: string;
}

/** Liga que abre el QR (la persona entra con su cuenta y firma). */
export function urlFirma(origen: string, token: string): string {
  return `${origen.replace(/\/+$/, "")}/firmar/${token}`;
}

/** Texto plano de lo que se firma: es lo que se guarda y se sella con el hash. */
export function textoFirma(titulo: string, para: string, renglones: RenglonFirma[], compromiso: string, obra?: string | null): string {
  const lineas = renglones.map((r) => `- ${r.clave} ${r.descripcion}${r.detalle ? ` (${r.detalle})` : ""}`);
  return [`${titulo}`, `Recibe: ${para}`, obra ? `Obra: ${obra}` : null, ...lineas, compromiso].filter(Boolean).join("\n");
}

export const COMPROMISO_HERRAMIENTA =
  "Recibo la herramienta y el equipo descritos en la condición indicada. Me comprometo a usarlos solo para las labores encomendadas, cuidarlos, regresarlos cuando se me solicite y avisar de inmediato su pérdida, robo o daño. En caso de pérdida o daño por mal uso, autorizo que su valor se descuente vía nómina en los términos del artículo 110 de la Ley Federal del Trabajo.";

export const COMPROMISO_EPP =
  "Recibo el equipo de protección personal descrito, en buen estado. Me comprometo a usarlo durante mi jornada, cuidarlo y devolverlo al término de su vigencia o de mi relación laboral, y a avisar de su pérdida o daño. En caso de pérdida, daño por mal uso o de no devolverlo, autorizo que su valor se descuente vía nómina en los términos del artículo 110 de la Ley Federal del Trabajo.";

export function contenidoResguardoHerramienta(
  piezas: { folio: string; nombre: string; marca?: string | null; modelo?: string | null; numero_serie?: string | null; condicion?: string | null }[],
  para: string,
  obra: string | null,
  entrega: string | null,
): ContenidoFirma {
  const renglones: RenglonFirma[] = piezas.map((p) => ({
    clave: p.folio,
    descripcion: p.nombre,
    detalle: [[p.marca, p.modelo].filter(Boolean).join(" "), p.numero_serie ? `serie ${p.numero_serie}` : "", p.condicion ? `condición ${p.condicion}` : ""].filter(Boolean).join(" · ") || null,
  }));
  const titulo = `Resguardo de herramienta (${piezas.length} ${piezas.length === 1 ? "pieza" : "piezas"})`;
  return { titulo, contenido: { renglones, obra, entrega }, texto: textoFirma(titulo, para, renglones, COMPROMISO_HERRAMIENTA, obra) };
}

export function contenidoResponsivaEpp(
  folio: string,
  lineas: { descripcion: string; talla?: string | null; cantidad: number; unidad?: string | null }[],
  para: string,
  obra: string | null,
  entrega: string | null,
): ContenidoFirma {
  const renglones: RenglonFirma[] = lineas.map((l, i) => ({
    clave: String(i + 1),
    descripcion: l.descripcion,
    detalle: [`${l.cantidad} ${l.unidad ?? "pza"}`, l.talla ? `talla ${l.talla}` : ""].filter(Boolean).join(" · "),
  }));
  const titulo = `Responsiva de EPP ${folio}`;
  return { titulo, contenido: { renglones, obra, entrega }, texto: textoFirma(titulo, para, renglones, COMPROMISO_EPP, obra) };
}

export interface FirmaImpresa {
  estado: "pendiente" | "firmada" | "cancelada";
  /** SVG del QR (pendiente). */
  qrSvg?: string | null;
  firmadaPor?: string | null;
  firmadaEn?: string | null;
  metodo?: MetodoFirma | null;
  firmaPng?: string | null;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function fechaHoraMx(iso: string): string {
  return new Date(iso).toLocaleString("es-MX", { timeZone: "America/Mexico_City", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** Bloque "Recibe" de la hoja impresa: el QR para firmar, o la constancia de
 * la firma digital si ya se firmó. */
export function bloqueFirmaRecibe(nombre: string, firma: FirmaImpresa | null | undefined): string {
  if (!firma || firma.estado === "cancelada") return `<div>Recibe<br><strong>${esc(nombre)}</strong></div>`;
  if (firma.estado === "firmada") {
    const img = firma.firmaPng ? `<img src="${esc(firma.firmaPng)}" alt="firma" style="max-height:60px;display:block;margin:0 auto 4px">` : "";
    return `<div style="border-top:none">${img}<span style="font-size:11px;color:#065f46">✔ Firmado digitalmente ${firma.metodo ? esc(TEXTO_METODO[firma.metodo]) : ""}<br>${firma.firmadaEn ? esc(fechaHoraMx(firma.firmadaEn)) : ""}</span><div style="border-top:1px solid #111;margin-top:4px;padding-top:4px">Recibe<br><strong>${esc(firma.firmadaPor ?? nombre)}</strong></div></div>`;
  }
  const qr = firma.qrSvg ? `<div style="width:110px;margin:0 auto">${firma.qrSvg}</div>` : "";
  return `<div style="border-top:none">${qr}<span style="font-size:11px">Escanea con tu celular para firmar de recibido</span><div style="border-top:1px solid #111;margin-top:4px;padding-top:4px">Recibe<br><strong>${esc(nombre)}</strong></div></div>`;
}

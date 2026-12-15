/** Forma y método de pago con los catálogos del SAT (Laura, 15-dic-2026: "la
 * condición debe de ser el método de pago: PPD / PUE" y "la forma de pago deben
 * de ser: 01 Efectivo … 99 Por definir"). Puro, con pruebas.
 *
 * En la base la forma de pago se guarda con su NOMBRE ("Efectivo",
 * "Transferencia electrónica de fondos"): así siguen funcionando las reglas
 * que buscan "efectivo" al inicio (Efectivo por confirmar, programación de
 * pagos). La clave del SAT sale de aquí al pintar y al facturar.
 *
 * El método de pago se guarda en `condicion_pago`: contado = PUE (una sola
 * exhibición) y crédito = PPD (parcialidades o diferido). Así el crédito sigue
 * calculando su vencimiento con los días del proveedor. Lo que ya estaba
 * capturado como anticipo cuenta como PPD, y efectivo como PUE. */

export interface FormaPagoSat {
  clave: string;
  nombre: string;
}

export const FORMAS_PAGO_SAT: FormaPagoSat[] = [
  { clave: "01", nombre: "Efectivo" },
  { clave: "02", nombre: "Cheque nominativo" },
  { clave: "03", nombre: "Transferencia electrónica de fondos" },
  { clave: "04", nombre: "Tarjeta de crédito" },
  { clave: "05", nombre: "Monedero electrónico" },
  { clave: "06", nombre: "Dinero electrónico" },
  { clave: "08", nombre: "Vales de despensa" },
  { clave: "12", nombre: "Dación en pago" },
  { clave: "13", nombre: "Pago por subrogación" },
  { clave: "14", nombre: "Pago por consignación" },
  { clave: "15", nombre: "Condonación" },
  { clave: "17", nombre: "Compensación" },
  { clave: "23", nombre: "Novación" },
  { clave: "24", nombre: "Confusión" },
  { clave: "25", nombre: "Remisión de deuda" },
  { clave: "26", nombre: "Prescripción o caducidad" },
  { clave: "27", nombre: "A satisfacción del acreedor" },
  { clave: "28", nombre: "Tarjeta de débito" },
  { clave: "29", nombre: "Tarjeta de servicios" },
  { clave: "30", nombre: "Aplicación de anticipos" },
  { clave: "31", nombre: "Intermediario pagos" },
  { clave: "99", nombre: "Por definir" },
];

const norm = (s: string | null | undefined) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/** La forma de pago del catálogo para un texto guardado: por nombre exacto,
 * por clave ("03", "03 Transferencia…") o por las formas viejas ("Cheque"). */
export function formaPagoDe(texto: string | null | undefined): FormaPagoSat | null {
  const t = norm(texto);
  if (!t) return null;
  const porNombre = FORMAS_PAGO_SAT.find((f) => norm(f.nombre) === t);
  if (porNombre) return porNombre;
  const m = t.match(/^(\d{2})\b/);
  if (m) return FORMAS_PAGO_SAT.find((f) => f.clave === m[1]) ?? null;
  if (t === "cheque") return FORMAS_PAGO_SAT[1];
  if (t.includes("transferencia") || t.includes("spei")) return FORMAS_PAGO_SAT[2];
  return null;
}

/** "03 Transferencia electrónica de fondos" para pintar; si no es del
 * catálogo, el texto tal cual. */
export function etiquetaFormaPago(texto: string | null | undefined): string {
  const f = formaPagoDe(texto);
  return f ? `${f.clave} ${f.nombre}` : String(texto ?? "");
}

export type MetodoPago = "PUE" | "PPD";

export const METODOS_PAGO: { valor: "contado" | "credito"; clave: MetodoPago; etiqueta: string }[] = [
  { valor: "contado", clave: "PUE", etiqueta: "PUE · Pago en una sola exhibición" },
  { valor: "credito", clave: "PPD", etiqueta: "PPD · Pago en parcialidades o diferido" },
];

/** Método de pago del SAT según lo guardado en condicion_pago. */
export function metodoDeCondicion(condicion: string | null | undefined): MetodoPago | null {
  const c = norm(condicion);
  if (!c) return null;
  if (c === "credito" || c === "anticipo" || c === "ppd") return "PPD";
  if (c === "contado" || c === "efectivo" || c === "pue") return "PUE";
  return null;
}

/** Valor del selector de método de pago para lo guardado (anticipo → crédito,
 * efectivo → contado): el selector solo ofrece PUE y PPD. */
export function valorSelectorMetodo(condicion: string | null | undefined): "" | "contado" | "credito" {
  const m = metodoDeCondicion(condicion);
  return m === "PPD" ? "credito" : m === "PUE" ? "contado" : "";
}

/** Lo que se guarda al elegir en el selector. Si ya era efectivo o anticipo y
 * el método no cambió, se conserva (efectivo decide a dónde va el pago). */
export function condicionDesdeSelector(valor: string, anterior: string | null | undefined): string {
  if (!valor) return "";
  if (valorSelectorMetodo(anterior) === valor && (anterior === "efectivo" || anterior === "anticipo")) return anterior as string;
  return valor;
}

/** "PUE · Pago en una sola exhibición" para pintar en la orden. */
export function etiquetaMetodoPago(condicion: string | null | undefined): string | null {
  const m = metodoDeCondicion(condicion);
  return m ? METODOS_PAGO.find((x) => x.clave === m)!.etiqueta : null;
}

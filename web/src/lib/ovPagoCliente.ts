// OV vendida a otra empresa del grupo → la OC de esa empresa y cómo va su pago
// (15-dic-2026, Laura: "en las órdenes de venta necesito que me salgan OV - OC
// de la empresa a la que se vendió, y estatus de pago, para pedirlo al
// sistema"). Los datos salen de fn_ov_oc_cliente(); aquí solo textos,
// filtros y sumas. Puro, sin DOM.

export type EstatusPagoCliente = "sin_oc" | "por_autorizar" | "autorizada" | "programada" | "parcial" | "pagada" | "cancelada";

export interface OvOcCliente {
  ov_id: string;
  compra_empresa_id: string;
  oc_id: string | null;
  oc_folio: string | null;
  oc_tipo: string | null;
  oc_empresa_id: string | null;
  como: "liga" | "hermana" | "monto" | null;
  oc_total: number | null;
  pagado: number | null;
  programado: number | null;
  saldo: number | null;
  proximo_pago: string | null;
  ultimo_pago: string | null;
  estatus_pago: EstatusPagoCliente;
}

export type TonoPago = "gris" | "rojo" | "ambar" | "azul" | "verde";

const fechaCorta = (f: string | null | undefined) => (f ? `${f.slice(8, 10)}/${f.slice(5, 7)}` : "");
const pesos = (n: number | null | undefined) =>
  Number(n ?? 0).toLocaleString("es-MX", { style: "currency", currency: "MXN", minimumFractionDigits: 2 });

/** Lo que se pinta en la etiqueta del estatus. */
export function etiquetaPagoCliente(r: Pick<OvOcCliente, "estatus_pago" | "proximo_pago" | "saldo">): { texto: string; tono: TonoPago } {
  switch (r.estatus_pago) {
    case "sin_oc":
      return { texto: "sin OC del cliente", tono: "rojo" };
    case "por_autorizar":
      return { texto: "OC por autorizar", tono: "ambar" };
    case "autorizada":
      return { texto: "autorizada, falta programar el pago", tono: "ambar" };
    case "programada":
      return { texto: r.proximo_pago ? `pago programado ${fechaCorta(r.proximo_pago)}` : "pago programado", tono: "azul" };
    case "parcial":
      return { texto: `pago parcial · falta ${pesos(r.saldo)}`, tono: "azul" };
    case "pagada":
      return { texto: "pagada", tono: "verde" };
    case "cancelada":
      return { texto: "OC cancelada", tono: "gris" };
  }
}

/** De dónde salió la pareja OV ↔ OC, para el título de la celda. */
export function textoComo(como: OvOcCliente["como"]): string {
  if (como === "liga") return "La OC se generó desde esta OV";
  if (como === "hermana") return "OV y OC nacieron de la misma orden (inter empresa)";
  if (como === "monto") return "Encontrada por empresa, monto y fecha (no está ligada)";
  return "";
}

/** Falta que la empresa que compró pague (o que capture su OC). */
export function porCobrar(r: Pick<OvOcCliente, "estatus_pago">): boolean {
  return ["sin_oc", "por_autorizar", "autorizada", "programada", "parcial"].includes(r.estatus_pago);
}

/** Lo que falta por pagar: el saldo de la OC; sin OC, el total de la OV. */
export function saldoPorCobrar(r: Pick<OvOcCliente, "estatus_pago" | "saldo">, totalOv: number | null): number {
  if (!porCobrar(r)) return 0;
  if (r.estatus_pago === "sin_oc") return Number(totalOv ?? 0);
  return Math.max(Number(r.saldo ?? 0), 0);
}

export type FiltroPagoCliente = "todas" | "entre" | "por_cobrar" | "sin_oc" | "pagadas";

export const FILTROS_PAGO_CLIENTE: { clave: FiltroPagoCliente; etiqueta: string }[] = [
  { clave: "todas", etiqueta: "Todas" },
  { clave: "entre", etiqueta: "Entre empresas" },
  { clave: "por_cobrar", etiqueta: "Por pagar" },
  { clave: "sin_oc", etiqueta: "Sin OC del cliente" },
  { clave: "pagadas", etiqueta: "Pagadas" },
];

export function esFiltroPagoCliente(v: string | null): v is FiltroPagoCliente {
  return !!v && FILTROS_PAGO_CLIENTE.some((f) => f.clave === v);
}

export function pasaFiltroPago(r: OvOcCliente | undefined, filtro: FiltroPagoCliente): boolean {
  if (filtro === "todas") return true;
  if (!r) return false;
  if (filtro === "entre") return true;
  if (filtro === "por_cobrar") return porCobrar(r);
  if (filtro === "sin_oc") return r.estatus_pago === "sin_oc";
  return r.estatus_pago === "pagada";
}

/** Sumas para la franja de arriba: cuántas faltan y cuánto. */
export function resumenPagoCliente(filas: { r: OvOcCliente | undefined; total: number | null }[]) {
  let porCobrarN = 0;
  let porCobrarSaldo = 0;
  let sinOcN = 0;
  let pagadasN = 0;
  for (const { r, total } of filas) {
    if (!r) continue;
    if (porCobrar(r)) {
      porCobrarN += 1;
      porCobrarSaldo += saldoPorCobrar(r, total);
    }
    if (r.estatus_pago === "sin_oc") sinOcN += 1;
    if (r.estatus_pago === "pagada") pagadasN += 1;
  }
  return { porCobrarN, porCobrarSaldo: Math.round(porCobrarSaldo * 100) / 100, sinOcN, pagadasN };
}

/** Texto para el Excel: "IA-OC-1107 (CSC)" y el estatus. */
export function textoOcCliente(r: OvOcCliente | undefined, codigo: (id: string) => string): string {
  if (!r) return "";
  if (!r.oc_id) return `sin OC (${codigo(r.compra_empresa_id)})`;
  return `${r.oc_folio ?? ""} (${codigo(r.oc_empresa_id ?? r.compra_empresa_id)})`;
}

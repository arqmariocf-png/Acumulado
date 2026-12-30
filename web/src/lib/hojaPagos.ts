// Hoja de pagos del día por empresa, con la lógica de saldo que usa Laura
// en su Excel "PAGOS 30.09.26" (30-sep-2026): por empresa, primero el saldo
// inicial de cada cuenta como abono, luego los pagos del día como cargo, y
// un saldo corrido renglón por renglón; al final abonos, cargos y saldo.
// Sin DOM: se prueba en node y arma también el HTML imprimible y el CSV.

export interface CuentaHoja {
  /** Para saber hasta qué día está al día la cuenta de la que salió cada pago. */
  cuenta_id?: string;
  empresa_id: string;
  empresa_nombre: string;
  banco: string;
  ultimos_4: string;
  alias: string | null;
  saldo_inicial: number;
  /** Saldo después del último movimiento cargado del mismo día de la hoja
   * (29-oct-2026, Laura: subió el estado de cuenta de hoy y el saldo no
   * cambiaba). Si el estado de cuenta ya llega a la fecha, este es el saldo
   * inicial que se usa. */
  saldo_final?: number | null;
  /** Día del último movimiento cargado hasta la fecha inclusive: de ahí sale
   * el saldo inicial (13-oct-2026, Laura). null = la cuenta no tiene nada. */
  saldo_al?: string | null;
  /** Día del último movimiento cargado cuando `saldo_al` viene de un estado
   * de cuenta más reciente sin movimientos nuevos (19-nov-2026, Mallas y
   * Clavos): la nota dice "sin movimientos desde el dd/mm". */
  ultimo_movimiento?: string | null;
}

export interface PagoHoja {
  empresa_id: string;
  empresa_nombre: string;
  id_orden: string | null;
  beneficiario: string;
  concepto: string | null;
  monto: number;
  fecha_programada: string;
  estatus: "pendiente" | "pagado" | "cancelado";
  metodo: "transferencia" | "efectivo" | "cheque";
  tipo_pago_backoffice: string | null;
  oc_proyecto: string | null;
  notas: string | null;
  referencia?: string | null;
  /** Día en que se marcó pagado. */
  pagado_en?: string | null;
  /** proveedor · nomina · mano_obra · traspaso · prestamo (8-oct-2026). */
  tipo?: TipoPago | null;
  /** Cuenta de la que salió (la elige tesorería). */
  cuenta_id?: string | null;
}

export type TipoPago = "proveedor" | "nomina" | "mano_obra" | "traspaso" | "prestamo";

/** Lo que entra a una empresa por un traspaso o préstamo programado desde
 * otra empresa o cuenta (abono en la hoja de la empresa destino). */
export interface EntradaHoja {
  empresa_id: string;
  empresa_nombre: string;
  origen: string;
  monto: number;
  fecha_programada: string;
  estatus: "pendiente" | "pagado" | "cancelado";
  tipo: "traspaso" | "prestamo";
}

export const ETIQUETA_TIPO_PAGO: Record<TipoPago, string> = {
  proveedor: "Proveedor",
  nomina: "Nómina fiscal",
  mano_obra: "Mano de obra",
  traspaso: "Traspaso",
  prestamo: "Préstamo",
};

export interface RenglonHoja {
  tipo: "saldo" | "pago";
  oc: string | null;
  proveedor: string;
  abono: number | null;
  cargo: number | null;
  saldo: number;
  forma_pago: string | null;
  proyecto: string | null;
  comentarios: string | null;
  /** Saldo inicial de un estado de cuenta viejo (no es del día anterior). */
  saldo_viejo?: boolean;
}

export interface SumaHoja {
  n: number;
  monto: number;
}
export interface ResumenDiaHoja {
  programado: SumaHoja;
  pagado: SumaHoja;
  pendiente: SumaHoja;
  vencido: SumaHoja;
}
function resumenVacio(): ResumenDiaHoja {
  return { programado: { n: 0, monto: 0 }, pagado: { n: 0, monto: 0 }, pendiente: { n: 0, monto: 0 }, vencido: { n: 0, monto: 0 } };
}
function sumar(s: SumaHoja, monto: number) {
  s.n += 1;
  s.monto = r2(s.monto + monto);
}
/** Suma de lo del día de todas las empresas de la hoja. */
export function resumenDiaTotal(hojas: HojaEmpresa[]): ResumenDiaHoja {
  const t = resumenVacio();
  for (const h of hojas)
    for (const k of ["programado", "pagado", "pendiente", "vencido"] as const) {
      t[k].n += h.dia[k].n;
      t[k].monto = r2(t[k].monto + h.dia[k].monto);
    }
  return t;
}

export interface HojaEmpresa {
  empresa_id: string;
  empresa_nombre: string;
  renglones: RenglonHoja[];
  abonos: number;
  cargos: number;
  saldo: number;
  /** Pagos en efectivo del día: no salen del banco, van aparte. */
  efectivo: number;
  n_efectivo: number;
  /** Pendientes programados DESPUÉS de la fecha de la hoja (crédito, pagos
   * a futuro): se listan para que todo lo programado se vea (10-nov-2026,
   * Laura: "que todo lo que programe se vea"), sin tocar el saldo del día. */
  por_venir: RenglonHoja[];
  por_venir_total: number;
  /** Lo del día de la hoja (30-dic-2026, Mario: "unificar las demás empresas
   * con los movimientos del día que escoge"): lo programado para ese día,
   * lo que se pagó ese día (tenga la fecha que tenga), lo programado que
   * sigue pendiente y lo vencido de días anteriores sin pagar. */
  dia: ResumenDiaHoja;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const METODO: Record<PagoHoja["metodo"], string> = { transferencia: "Transferencia", efectivo: "Efectivo", cheque: "Cheque" };

export function ddmm(iso: string): string {
  const [, m, d] = iso.split("-");
  return `${d}/${m}`;
}

/** Día hábil anterior (lunes → sábado no cuenta: los bancos no mueven en
 * fin de semana, así que el lunes basta con el viernes). */
export function diaHabilAnterior(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  do d.setUTCDate(d.getUTCDate() - 1);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return d.toISOString().slice(0, 10);
}

/** De qué día es el saldo inicial y si está viejo (anterior al día hábil
 * previo a la fecha de la hoja). */
export function notaSaldoInicial(saldoAl: string | null | undefined, fecha: string, ultimoMovimiento?: string | null): { texto: string; viejo: boolean } | null {
  if (saldoAl === undefined) return null;
  if (saldoAl === null) return { texto: "sin estado de cuenta cargado", viejo: true };
  // El estado de cuenta llega más lejos que el último movimiento: la cuenta
  // está al día aunque el saldo no haya cambiado.
  const sinMovs = ultimoMovimiento && ultimoMovimiento < saldoAl ? ` (sin movimientos desde el ${ddmm(ultimoMovimiento)})` : "";
  if (saldoAl >= fecha) return { texto: `estado de cuenta al ${ddmm(saldoAl)}, ya con los movimientos de ese día${sinMovs}`, viejo: false };
  const viejo = saldoAl < diaHabilAnterior(fecha);
  return { texto: viejo ? `estado de cuenta al ${ddmm(saldoAl)}: falta subir lo más reciente${sinMovs}` : `estado de cuenta al ${ddmm(saldoAl)}${sinMovs}`, viejo };
}

/** Pagos de la fecha (no cancelados) y los pendientes vencidos de días
 * anteriores, que siguen por pagar. El efectivo se lista pero no toca el
 * saldo del banco (10-nov-2026, Laura: la IA-OS-0431 en efectivo "está
 * programada pero no la veo en mi concentrado"). Lo pendiente con fecha
 * posterior va en `por_venir`, también sin tocar el saldo. */
export function armarHojaPagos(cuentas: CuentaHoja[], pagos: PagoHoja[], fecha: string, entradas: EntradaHoja[] = []): HojaEmpresa[] {
  const mapa = new Map<string, HojaEmpresa>();
  const hoja = (id: string, nombre: string) => {
    let h = mapa.get(id);
    if (!h) {
      h = { empresa_id: id, empresa_nombre: nombre, renglones: [], abonos: 0, cargos: 0, saldo: 0, efectivo: 0, n_efectivo: 0, por_venir: [], por_venir_total: 0, dia: resumenVacio() };
      mapa.set(id, h);
    }
    return h;
  };
  // Último día de estado de cuenta cargado por empresa: un pago hecho hasta
  // ese día ya está restado en el saldo inicial (también los de la misma
  // fecha de la hoja cuando ya se subió el estado de cuenta de ese día).
  const corte = new Map<string, string>();
  const corteCuenta = new Map<string, string>();
  for (const c of cuentas) {
    if (c.saldo_al && (corte.get(c.empresa_id) ?? "") < c.saldo_al) corte.set(c.empresa_id, c.saldo_al);
    if (c.cuenta_id && c.saldo_al) corteCuenta.set(c.cuenta_id, c.saldo_al);
  }
  // Hasta qué día ya está en el banco un pago: el estado de cuenta de SU
  // cuenta si se sabe, si no el más reciente de la empresa.
  const corteDe = (p: PagoHoja) => (p.cuenta_id && corteCuenta.get(p.cuenta_id)) || corte.get(p.empresa_id) || "";
  // Pagado por tesorería después del último estado de cuenta (21-dic-2026,
  // Laura: "no actualiza los pagos que realiza Delia"): Delia paga hoy algo
  // programado para otro día; el banco todavía no lo trae, así que se resta y
  // se lista aunque su fecha programada no sea la de la hoja.
  const pagadoSinBanco = (p: PagoHoja) => p.estatus === "pagado" && !!p.pagado_en && p.pagado_en <= fecha && p.pagado_en > corteDe(p);
  for (const c of cuentas) {
    const h = hoja(c.empresa_id, c.empresa_nombre);
    // Si el estado de cuenta ya trae el día de la hoja, el saldo que cuenta
    // es el de ese día (con sus depósitos y pagos), no el de la víspera.
    const alDia = !!c.saldo_al && c.saldo_al >= fecha && c.saldo_final != null;
    const monto = r2(Number(alDia ? c.saldo_final : c.saldo_inicial) || 0);
    h.abonos = r2(h.abonos + monto);
    h.saldo = r2(h.saldo + monto);
    const nota = notaSaldoInicial(c.saldo_al, fecha, c.ultimo_movimiento);
    h.renglones.push({ tipo: "saldo", oc: null, proveedor: `SALDO INICIAL ${c.banco} ${c.ultimos_4}${c.alias ? ` · ${c.alias}` : ""}`.toUpperCase(), abono: monto, cargo: null, saldo: h.saldo, forma_pago: null, proyecto: null, comentarios: nota?.texto ?? null, saldo_viejo: nota?.viejo ?? false });
  }
  const tocaHoy = (p: { estatus: string; fecha_programada: string }) => p.estatus !== "cancelado" && (p.fecha_programada === fecha || (p.estatus === "pendiente" && p.fecha_programada < fecha));
  // Lo que entra por traspasos o préstamos de otra empresa o cuenta, antes de
  // los pagos: suma al saldo disponible del día.
  for (const e of entradas.filter(tocaHoy)) {
    const h = hoja(e.empresa_id, e.empresa_nombre);
    const monto = r2(Number(e.monto) || 0);
    h.abonos = r2(h.abonos + monto);
    h.saldo = r2(h.saldo + monto);
    const coment = [e.fecha_programada < fecha ? `vencido del ${ddmm(e.fecha_programada)}` : null, e.estatus === "pagado" ? "realizado" : null].filter(Boolean);
    h.renglones.push({
      tipo: "pago",
      oc: null,
      proveedor: `${e.tipo === "prestamo" ? "PRÉSTAMO DE" : "TRASPASO DE"} ${e.origen}`.toUpperCase(),
      abono: monto,
      cargo: null,
      saldo: h.saldo,
      forma_pago: ETIQUETA_TIPO_PAGO[e.tipo],
      proyecto: null,
      comentarios: coment.length ? coment.join(" · ") : null,
    });
  }
  // También lo que se pagó ese día aunque estuviera programado para otro
  // (30-dic-2026): antes solo salía si el estado de cuenta aún no lo traía.
  const pagadoEseDia = (p: PagoHoja) => p.estatus === "pagado" && p.pagado_en === fecha;
  for (const p of pagos) {
    if (p.estatus === "cancelado") continue;
    const monto = r2(Number(p.monto) || 0);
    const h = () => hoja(p.empresa_id, p.empresa_nombre).dia;
    if (p.fecha_programada === fecha) {
      sumar(h().programado, monto);
      if (p.estatus === "pendiente") sumar(h().pendiente, monto);
    } else if (p.estatus === "pendiente" && p.fecha_programada < fecha) sumar(h().vencido, monto);
    if (pagadoEseDia(p)) sumar(h().pagado, monto);
  }
  const delDia = pagos.filter((p) => tocaHoy(p) || pagadoEseDia(p) || (p.metodo !== "efectivo" && pagadoSinBanco(p)));
  // OC de la más reciente a la más vieja (folio como número), luego los
  // pagos sin OC (nómina, préstamos…).
  delDia.sort((a, b) => {
    if (!!a.id_orden !== !!b.id_orden) return a.id_orden ? -1 : 1;
    return (b.id_orden ?? "").localeCompare(a.id_orden ?? "", "es", { numeric: true }) || a.beneficiario.localeCompare(b.beneficiario, "es");
  });
  for (const p of delDia) {
    const h = hoja(p.empresa_id, p.empresa_nombre);
    const monto = r2(Number(p.monto) || 0);
    if (p.metodo === "efectivo") {
      h.efectivo = r2(h.efectivo + monto);
      h.n_efectivo += 1;
      h.renglones.push({
        tipo: "pago",
        oc: p.id_orden,
        proveedor: nombrePago(p),
        abono: null,
        cargo: null,
        saldo: h.saldo,
        forma_pago: "Efectivo",
        proyecto: p.oc_proyecto,
        comentarios: [p.fecha_programada < fecha ? `vencido del ${ddmm(p.fecha_programada)}` : null, p.estatus === "pagado" ? "pagado" : "efectivo: no sale del banco, se confirma en Efectivo por confirmar", p.notas].filter(Boolean).join(" · "),
      });
      continue;
    }
    // Pagado antes de la fecha de la hoja (Mario, 22-oct-2026: la OC 41187
    // programada al 22 se pagó el 20 y la hoja la volvía a restar, saldo
    // negativo) o el mismo día con el estado de cuenta de ese día ya subido
    // (29-oct-2026): si el estado de cuenta ya llega al día del pago, el
    // cargo ya está en el saldo inicial; se lista sin restarlo.
    const pagadoAntes = p.estatus === "pagado" && !!p.pagado_en && p.pagado_en < fecha;
    const yaEnSaldo = p.estatus === "pagado" && !!p.pagado_en && p.pagado_en <= fecha && p.pagado_en <= corteDe(p);
    if (!yaEnSaldo) {
      h.cargos = r2(h.cargos + monto);
      h.saldo = r2(h.saldo - monto);
    }
    const comentarios = [
      p.fecha_programada < fecha && p.estatus !== "pagado" ? `vencido del ${ddmm(p.fecha_programada)}` : null,
      p.fecha_programada !== fecha && p.estatus === "pagado" ? `programado para el ${ddmm(p.fecha_programada)}` : null,
      p.estatus === "pagado" ? `pagado${pagadoAntes ? ` el ${ddmm(p.pagado_en!)}` : ""}${p.referencia ? ` · ref ${p.referencia}` : ""}` : null,
      yaEnSaldo ? "ya está en el saldo del banco; no se resta otra vez" : pagadoAntes ? "aún no está en el estado de cuenta" : null,
      p.notas,
    ].filter(Boolean);
    h.renglones.push({
      tipo: "pago",
      oc: p.id_orden,
      proveedor: nombrePago(p),
      abono: null,
      cargo: yaEnSaldo ? null : monto,
      saldo: h.saldo,
      forma_pago: p.tipo && p.tipo !== "proveedor" ? ETIQUETA_TIPO_PAGO[p.tipo] : (p.tipo_pago_backoffice ?? METODO[p.metodo]),
      proyecto: p.oc_proyecto,
      comentarios: comentarios.length ? comentarios.join(" · ") : null,
    });
  }
  // Lo programado para después de la fecha: por fecha y luego por folio.
  const porVenir = pagos.filter((p) => p.estatus === "pendiente" && p.fecha_programada > fecha);
  porVenir.sort((a, b) => a.fecha_programada.localeCompare(b.fecha_programada) || (b.id_orden ?? "").localeCompare(a.id_orden ?? "", "es", { numeric: true }) || a.beneficiario.localeCompare(b.beneficiario, "es"));
  for (const p of porVenir) {
    const h = hoja(p.empresa_id, p.empresa_nombre);
    const monto = r2(Number(p.monto) || 0);
    h.por_venir_total = r2(h.por_venir_total + monto);
    h.por_venir.push({
      tipo: "pago",
      oc: p.id_orden,
      proveedor: nombrePago(p),
      abono: null,
      cargo: monto,
      saldo: h.por_venir_total,
      forma_pago: p.metodo === "efectivo" ? "Efectivo" : p.tipo && p.tipo !== "proveedor" ? ETIQUETA_TIPO_PAGO[p.tipo] : (p.tipo_pago_backoffice ?? METODO[p.metodo]),
      proyecto: p.oc_proyecto,
      comentarios: [`programado para el ${ddmm(p.fecha_programada)}`, p.notas].filter(Boolean).join(" · "),
    });
  }
  return [...mapa.values()].filter((h) => h.renglones.some((r) => r.tipo === "pago") || h.abonos !== 0 || h.n_efectivo > 0 || h.por_venir.length > 0 || h.dia.programado.n > 0 || h.dia.pagado.n > 0).sort((a, b) => a.empresa_nombre.localeCompare(b.empresa_nombre, "es"));
}

function nombrePago(p: PagoHoja): string {
  return p.id_orden ? p.beneficiario : p.concepto && p.concepto !== p.beneficiario ? `${p.beneficiario} · ${p.concepto}` : p.beneficiario;
}

function esc(t: string | number | null | undefined): string {
  return String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function moneda(n: number | null): string {
  if (n == null) return "";
  return `$ ${Number(n).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Hoja imprimible con el mismo formato del Excel de Laura. */
export function htmlHojaPagos(fechaTexto: string, hojas: HojaEmpresa[]): string {
  const bloques = hojas
    .map(
      (h) => `
  <table>
    <thead>
      <tr class="emp"><th colspan="8">${esc(h.empresa_nombre)}</th></tr>
      <tr><th>OC</th><th>Proveedor</th><th class="r">Abono</th><th class="r">Cargo</th><th class="r">Saldo</th><th>Forma de pago</th><th>Proyecto</th><th>Comentarios</th></tr>
    </thead>
    <tbody>
      ${h.renglones
        .map(
          (r) =>
            `<tr${r.saldo < 0 ? ' class="neg"' : ""}><td>${esc(r.oc)}</td><td class="c">${esc(r.proveedor)}</td><td class="r">${moneda(r.abono)}</td><td class="r">${moneda(r.cargo)}</td><td class="r">${moneda(r.saldo)}</td><td>${esc(r.forma_pago)}</td><td>${esc(r.proyecto)}</td><td>${esc(r.comentarios)}</td></tr>`,
        )
        .join("")}
      <tr class="tot"><td></td><td></td><td class="r">${moneda(h.abonos)}</td><td class="r">${moneda(h.cargos)}</td><td class="r">${moneda(h.saldo)}</td><td colspan="3">${h.n_efectivo ? `Efectivo aparte (no sale del banco): ${h.n_efectivo} · ${moneda(h.efectivo)}` : ""}</td></tr>
      ${
        h.por_venir.length
          ? `<tr class="sub"><th colspan="8">Programado para después de esta fecha (no se resta del saldo del día)</th></tr>` +
            h.por_venir.map((r) => `<tr><td>${esc(r.oc)}</td><td class="c">${esc(r.proveedor)}</td><td class="r"></td><td class="r">${moneda(r.cargo)}</td><td class="r">${moneda(r.saldo)}</td><td>${esc(r.forma_pago)}</td><td>${esc(r.proyecto)}</td><td>${esc(r.comentarios)}</td></tr>`).join("") +
            `<tr class="tot"><td></td><td>Programado para después</td><td></td><td class="r">${moneda(h.por_venir_total)}</td><td></td><td colspan="3">${h.por_venir.length} pago(s)</td></tr>`
          : ""
      }
    </tbody>
  </table>`,
    )
    .join("");
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Pagos ${esc(fechaTexto)}</title>
<style>
  body { font-family: Arial, sans-serif; font-size: 11px; color: #111; margin: 16px; }
  h1 { font-size: 13px; margin: 0 0 10px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 18px; }
  th, td { border: 1px solid #d4d4d8; padding: 3px 5px; }
  thead th { background: #0f2340; color: #fff; font-size: 10px; text-transform: uppercase; }
  tr.emp th { text-align: left; font-size: 12px; text-transform: none; }
  .r { text-align: right; white-space: nowrap; } .c { text-align: center; }
  tr.tot td { background: #dbeafe; font-weight: bold; }
  tr.neg td { color: #b91c1c; }
  tr.sub th { background: #e2e8f0; color: #0f172a; text-align: left; font-size: 10px; text-transform: none; }
  .btn { position: fixed; top: 8px; right: 8px; padding: 6px 12px; background: #0f172a; color: #fff; border: 0; border-radius: 6px; cursor: pointer; }
  @media print { .btn { display: none; } body { margin: 0; } }
</style></head><body>
<button class="btn" onclick="window.print()">Imprimir / guardar PDF</button>
<h1>PAGOS ${esc(fechaTexto)}</h1>
${bloques || "<p>Sin pagos ni saldos para esta fecha.</p>"}
</body></html>`;
}

function celda(v: string | number | null): string {
  if (v == null) return "";
  const t = String(v);
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

/** CSV para abrir en Excel (con BOM para acentos). */
export function csvHojaPagos(hojas: HojaEmpresa[]): string {
  const filas: string[] = [];
  for (const h of hojas) {
    filas.push(celda(h.empresa_nombre));
    filas.push("OC,PROVEEDOR,ABONO,CARGO,SALDO,FORMA DE PAGO,PROYECTO,COMENTARIOS");
    for (const r of h.renglones) filas.push([r.oc, r.proveedor, r.abono?.toFixed(2) ?? null, r.cargo?.toFixed(2) ?? null, r.saldo.toFixed(2), r.forma_pago, r.proyecto, r.comentarios].map(celda).join(","));
    filas.push(["", "TOTAL", h.abonos.toFixed(2), h.cargos.toFixed(2), h.saldo.toFixed(2), "", "", h.n_efectivo ? `Efectivo aparte: ${h.efectivo.toFixed(2)}` : ""].map(celda).join(","));
    if (h.por_venir.length) {
      filas.push(celda("PROGRAMADO PARA DESPUÉS DE ESTA FECHA (no se resta del saldo del día)"));
      for (const r of h.por_venir) filas.push([r.oc, r.proveedor, null, r.cargo?.toFixed(2) ?? null, r.saldo.toFixed(2), r.forma_pago, r.proyecto, r.comentarios].map(celda).join(","));
      filas.push(["", "PROGRAMADO PARA DESPUÉS", "", h.por_venir_total.toFixed(2), "", "", "", `${h.por_venir.length} pago(s)`].map(celda).join(","));
    }
    filas.push("");
  }
  return "﻿" + filas.join("\n");
}

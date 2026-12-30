// Resumen de pagos programados y ejecutados por fecha (30-dic-2026, Mario:
// "un resumen para Laura de los pagos programados y ejecutados por fecha").
// Por cada día: lo que estaba programado para ese día (y cuánto de eso ya se
// pagó, a tiempo o tarde, y cuánto sigue pendiente) contra lo que de verdad se
// pagó ese día (y cuánto de eso estaba programado para otro día). Puro, sin
// DOM, con pruebas.

export interface PagoResumen {
  id: string;
  empresa: string;
  monto: number;
  fecha_programada: string;
  pagado_en: string | null;
  estatus: string;
  metodo: string;
}

export interface Suma {
  n: number;
  monto: number;
}

export interface DiaResumen {
  fecha: string;
  /** Programado para este día (pagado o no). */
  programado: Suma;
  /** De lo programado para este día: pagado ese mismo día o antes. */
  programado_a_tiempo: Suma;
  /** De lo programado para este día: pagado después. */
  programado_tarde: Suma;
  /** De lo programado para este día: sin pagar todavía. */
  programado_pendiente: Suma;
  /** Pagado este día. */
  ejecutado: Suma;
  /** De lo pagado este día: estaba programado para otro día. */
  ejecutado_otra_fecha: Suma;
  /** Pagado en efectivo este día (va aparte del banco). */
  ejecutado_efectivo: Suma;
}

const vacia = (): Suma => ({ n: 0, monto: 0 });
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
function sumar(s: Suma, monto: number) {
  s.n += 1;
  s.monto = r2(s.monto + monto);
}

function dia(fecha: string): DiaResumen {
  return {
    fecha,
    programado: vacia(),
    programado_a_tiempo: vacia(),
    programado_tarde: vacia(),
    programado_pendiente: vacia(),
    ejecutado: vacia(),
    ejecutado_otra_fecha: vacia(),
    ejecutado_efectivo: vacia(),
  };
}

/** Un renglón por día del rango que tenga algo, del más reciente al más viejo.
 * Los cancelados no cuentan. */
export function resumenPorFecha(pagos: PagoResumen[], desde: string, hasta: string): DiaResumen[] {
  const dias = new Map<string, DiaResumen>();
  const de = (f: string) => {
    let d = dias.get(f);
    if (!d) dias.set(f, (d = dia(f)));
    return d;
  };
  const enRango = (f: string | null) => !!f && f >= desde && f <= hasta;
  for (const p of pagos) {
    if (p.estatus === "cancelado") continue;
    const monto = Number(p.monto) || 0;
    const pagado = p.estatus === "pagado" && !!p.pagado_en;
    if (enRango(p.fecha_programada)) {
      const d = de(p.fecha_programada);
      sumar(d.programado, monto);
      if (!pagado) sumar(d.programado_pendiente, monto);
      else if (p.pagado_en! <= p.fecha_programada) sumar(d.programado_a_tiempo, monto);
      else sumar(d.programado_tarde, monto);
    }
    if (pagado && enRango(p.pagado_en)) {
      const d = de(p.pagado_en!);
      sumar(d.ejecutado, monto);
      if (p.pagado_en !== p.fecha_programada) sumar(d.ejecutado_otra_fecha, monto);
      if (p.metodo === "efectivo") sumar(d.ejecutado_efectivo, monto);
    }
  }
  return [...dias.values()].sort((a, b) => b.fecha.localeCompare(a.fecha));
}

export function totalResumen(dias: DiaResumen[]): DiaResumen {
  const t = dia("total");
  const claves = ["programado", "programado_a_tiempo", "programado_tarde", "programado_pendiente", "ejecutado", "ejecutado_otra_fecha", "ejecutado_efectivo"] as const;
  for (const d of dias)
    for (const k of claves) {
      t[k].n += d[k].n;
      t[k].monto = r2(t[k].monto + d[k].monto);
    }
  return t;
}

/** % de lo programado que ya se pagó (a tiempo o tarde); null sin programado. */
export function cumplimiento(d: DiaResumen): number | null {
  if (d.programado.monto <= 0) return null;
  return Math.round(((d.programado_a_tiempo.monto + d.programado_tarde.monto) / d.programado.monto) * 100);
}

/** Lo mismo por empresa: { empresa → días }. */
export function resumenPorEmpresa(pagos: PagoResumen[], desde: string, hasta: string): { empresa: string; dias: DiaResumen[]; total: DiaResumen }[] {
  const por = new Map<string, PagoResumen[]>();
  for (const p of pagos) por.set(p.empresa, [...(por.get(p.empresa) ?? []), p]);
  return [...por.entries()]
    .map(([empresa, lista]) => {
      const dias = resumenPorFecha(lista, desde, hasta);
      return { empresa, dias, total: totalResumen(dias) };
    })
    .filter((e) => e.dias.length > 0)
    .sort((a, b) => b.total.programado.monto + b.total.ejecutado.monto - (a.total.programado.monto + a.total.ejecutado.monto));
}

const celda = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export const COLUMNAS_RESUMEN = [
  "Fecha",
  "Empresa",
  "Programados",
  "Programado $",
  "Pagado a tiempo $",
  "Pagado tarde $",
  "Pendiente $",
  "% cumplido",
  "Pagos hechos",
  "Pagado ese día $",
  "De otra fecha $",
  "Efectivo $",
];

export function csvResumen(filas: { empresa: string; dias: DiaResumen[] }[]): string {
  const out = [COLUMNAS_RESUMEN];
  for (const e of filas)
    for (const d of e.dias) {
      const c = cumplimiento(d);
      out.push([
        d.fecha,
        e.empresa,
        String(d.programado.n),
        d.programado.monto.toFixed(2),
        d.programado_a_tiempo.monto.toFixed(2),
        d.programado_tarde.monto.toFixed(2),
        d.programado_pendiente.monto.toFixed(2),
        c == null ? "" : String(c),
        String(d.ejecutado.n),
        d.ejecutado.monto.toFixed(2),
        d.ejecutado_otra_fecha.monto.toFixed(2),
        d.ejecutado_efectivo.monto.toFixed(2),
      ]);
    }
  return "\uFEFF" + out.map((f) => f.map(celda).join(",")).join("\n");
}

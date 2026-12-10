// Horas extra (10-dic-2026, Mario: "un botón de horas extras para que no
// choque con el checador normal y las reglas de cierre… casi siempre se libera
// por proyecto"; "hay trabajos que pasan de un día a otro"; "dentro del resumen
// de horas, cuántas son horas extras de manera independiente a las
// regulares"). El jefe directo, RH o dirección liberan un rango de días con
// horario para personas elegidas; la persona marca inicio y fin aparte del
// checador; quien liberó valida. Un horario con fin ≤ inicio termina al día
// siguiente. Misma regla que fn_hx_ventana / fn_hx_horas en la base. Puro, con
// pruebas.

export interface LiberacionHx {
  desde: string;
  hasta: string;
  hora_inicio: string; // "HH:MM"
  hora_fin: string;
  dias_semana: number[] | null; // ISO 1 = lunes … 7 = domingo; null = todos
  tope_horas: number | null;
}

export type EstadoRegistroHx = "abierta" | "por_validar" | "aprobada" | "rechazada";

export const ETIQUETA_ESTADO_HX: Record<EstadoRegistroHx, string> = {
  abierta: "en curso",
  por_validar: "por validar",
  aprobada: "aprobada",
  rechazada: "no aprobada",
};

const DIAS = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"];

function minutos(hhmm: string): number {
  const [h, m] = hhmm.slice(0, 5).split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** El horario termina al día siguiente (18:00 → 02:00). */
export function cruzaMedianoche(horaInicio: string, horaFin: string): boolean {
  return minutos(horaFin) <= minutos(horaInicio);
}

/** Horas que dura la ventana de un día. */
export function duracionVentana(horaInicio: string, horaFin: string): number {
  let d = minutos(horaFin) - minutos(horaInicio);
  if (d <= 0) d += 24 * 60;
  return Math.round((d / 60) * 100) / 100;
}

export function textoHorario(horaInicio: string, horaFin: string): string {
  return `${horaInicio.slice(0, 5)} a ${horaFin.slice(0, 5)}${cruzaMedianoche(horaInicio, horaFin) ? " (del día siguiente)" : ""}`;
}

export function textoDias(dias: number[] | null | undefined): string {
  if (!dias || dias.length === 0 || dias.length === 7) return "todos los días";
  return [...dias].sort((a, b) => a - b).map((d) => DIAS[d - 1] ?? "?").join(", ");
}

/** Día ISO (1 lunes … 7 domingo) de una fecha "AAAA-MM-DD". */
export function diaIso(fecha: string): number {
  const d = new Date(`${fecha}T12:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

function sumarDias(fecha: string, n: number): string {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Fechas (día en que empieza cada ventana) que cubre la liberación. */
export function diasLiberados(l: Pick<LiberacionHx, "desde" | "hasta" | "dias_semana">): string[] {
  const salida: string[] = [];
  for (let f = l.desde; f <= l.hasta && salida.length < 70; f = sumarDias(f, 1)) {
    if (!l.dias_semana || l.dias_semana.length === 0 || l.dias_semana.includes(diaIso(f))) salida.push(f);
  }
  return salida;
}

/** Ventana de un día en hora local "AAAA-MM-DDTHH:MM" (el fin puede caer al día siguiente). */
export function ventanaDelDia(l: Pick<LiberacionHx, "hora_inicio" | "hora_fin">, fecha: string): { inicio: string; fin: string } {
  const fin = cruzaMedianoche(l.hora_inicio, l.hora_fin) ? sumarDias(fecha, 1) : fecha;
  return { inicio: `${fecha}T${l.hora_inicio.slice(0, 5)}`, fin: `${fin}T${l.hora_fin.slice(0, 5)}` };
}

/**
 * Ventana abierta en un momento local "AAAA-MM-DDTHH:MM" (con 30 min de
 * tolerancia antes del inicio). Revisa la de ese día y la del anterior, por si
 * la de ayer cruza la medianoche. null = no hay horas extra liberadas a esa hora.
 */
export function ventanaAbierta(l: LiberacionHx, momento: string): { fecha: string; inicio: string; fin: string } | null {
  const hoy = momento.slice(0, 10);
  for (const fecha of [sumarDias(hoy, -1), hoy]) {
    if (fecha < l.desde || fecha > l.hasta) continue;
    if (l.dias_semana && l.dias_semana.length > 0 && !l.dias_semana.includes(diaIso(fecha))) continue;
    const v = ventanaDelDia(l, fecha);
    const desde = new Date(`${v.inicio}:00Z`).getTime() - 30 * 60 * 1000;
    const t = new Date(`${momento.slice(0, 16)}:00Z`).getTime();
    if (t >= desde && t < new Date(`${v.fin}:00Z`).getTime()) return { fecha, ...v };
  }
  return null;
}

/** Horas dentro de la ventana (con tope), igual que fn_hx_horas. Fechas ISO con zona. */
export function horasEnVentana(inicio: string, fin: string, ventanaInicio: string, ventanaFin: string, tope: number | null = null): number {
  const desde = Math.max(Date.parse(inicio), Date.parse(ventanaInicio));
  const hasta = Math.min(Date.parse(fin), Date.parse(ventanaFin));
  const h = Math.max(0, (hasta - desde) / 3600000);
  return Math.round(Math.min(tope ?? 24, h) * 100) / 100;
}

export function formatoHoras(h: number | null | undefined): string {
  const v = Number(h) || 0;
  if (v <= 0) return "0 h";
  const horas = Math.floor(v + 1e-9);
  const min = Math.round((v - horas) * 60);
  if (min === 60) return `${horas + 1} h`;
  return min ? `${horas} h ${min} min` : `${horas} h`;
}

export interface FormaLiberacion {
  proyecto_id: string;
  desde: string;
  hasta: string;
  hora_inicio: string;
  hora_fin: string;
  dias_semana: number[];
  tope_horas: string;
  motivo: string;
  personas: string[];
}

/** Lo que falta o está mal antes de liberar; null = listo. */
export function revisarLiberacion(f: FormaLiberacion, hoy: string): string | null {
  if (!f.desde || !f.hasta) return "Elige las fechas.";
  if (f.hasta < f.desde) return "La fecha final es antes de la inicial.";
  if (f.desde < sumarDias(hoy, -1)) return "No se liberan horas extra para días pasados.";
  if (diasLiberados({ desde: f.desde, hasta: f.hasta, dias_semana: null }).length > 63) return "Se liberan máximo dos meses a la vez.";
  if (!f.hora_inicio || !f.hora_fin) return "Elige el horario.";
  if (f.hora_inicio.slice(0, 5) === f.hora_fin.slice(0, 5)) return "La hora de inicio y la de fin no pueden ser iguales.";
  if (f.dias_semana.length === 0) return "Elige al menos un día de la semana.";
  if (diasLiberados({ desde: f.desde, hasta: f.hasta, dias_semana: f.dias_semana }).length === 0) return "En esas fechas no cae ninguno de los días elegidos.";
  if (f.tope_horas.trim()) {
    const t = Number(f.tope_horas);
    if (!Number.isFinite(t) || t <= 0 || t > 24) return "El tope de horas va de 0.5 a 24.";
  }
  if (!f.motivo.trim()) return "Escribe el motivo (qué trabajo y por qué).";
  if (f.personas.length === 0) return "Elige al menos a una persona.";
  return null;
}

/** Horas máximas por día que se pueden pagar: el tope o lo que dura la ventana. */
export function horasMaximasDia(l: Pick<LiberacionHx, "hora_inicio" | "hora_fin" | "tope_horas">): number {
  const v = duracionVentana(l.hora_inicio, l.hora_fin);
  return l.tope_horas ? Math.min(l.tope_horas, v) : v;
}

export interface ResumenHx {
  profile_id: string;
  nombre: string | null;
  registros: number;
  horas_aprobadas: number;
  horas_por_validar: number;
  abiertas: number;
  horas_rechazadas: number;
  dias: number;
}

export function normalizarResumen(r: Record<string, unknown>): ResumenHx {
  const n = (k: string) => Number(r[k]) || 0;
  return {
    profile_id: String(r.profile_id),
    nombre: (r.nombre as string) ?? null,
    registros: n("registros"),
    horas_aprobadas: n("horas_aprobadas"),
    horas_por_validar: n("horas_por_validar"),
    abiertas: n("abiertas"),
    horas_rechazadas: n("horas_rechazadas"),
    dias: n("dias"),
  };
}

function celda(v: string | number | null | undefined): string {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvResumenHx(filas: ResumenHx[], desde: string, hasta: string): string {
  const enc = ["Persona", "Días con horas extra", "Horas extra aprobadas", "Por validar", "En curso", "No aprobadas", "Periodo"];
  const cuerpo = [...filas]
    .sort((a, b) => (a.nombre ?? "").localeCompare(b.nombre ?? "", "es"))
    .map((f) => [f.nombre, f.dias, f.horas_aprobadas, f.horas_por_validar, f.abiertas, f.horas_rechazadas, `${desde} a ${hasta}`].map(celda).join(","));
  return [enc.join(","), ...cuerpo].join("\n");
}

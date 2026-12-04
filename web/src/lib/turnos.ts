// Turnos y fines de semana (4-dic-2026, Mario: "vamos a rotar turnos, habrá
// quien doble turnos; que dejen seleccionar en su perfil el turno y que
// permita fines de semana y domingos"). Reglas puras de pantalla; la base las
// vuelve a aplicar (fn_turno_guardar, fn_comedor_pedir, cierre del checador).

export interface Turno {
  clave: string;
  nombre: string;
  hora_inicio: string; // "06:00:00"
  hora_fin: string;
  comedor_hora_limite: string | null;
  orden: number;
}

export const DIAS_SEMANA: { iso: number; corto: string; largo: string }[] = [
  { iso: 1, corto: "L", largo: "lunes" },
  { iso: 2, corto: "M", largo: "martes" },
  { iso: 3, corto: "Mi", largo: "miércoles" },
  { iso: 4, corto: "J", largo: "jueves" },
  { iso: 5, corto: "V", largo: "viernes" },
  { iso: 6, corto: "S", largo: "sábado" },
  { iso: 7, corto: "D", largo: "domingo" },
];

const hhmm = (t: string | null | undefined) => (t ?? "").slice(0, 5);

/** "Nocturno 22:00 a 06:00" */
export function textoTurno(t: Turno): string {
  return `${t.nombre} ${hhmm(t.hora_inicio)} a ${hhmm(t.hora_fin)}`;
}

/** El turno que sigue (para doblar): matutino → vespertino → nocturno → matutino. */
export function turnoSiguiente(turnos: Turno[], clave: string): Turno | null {
  const orden = [...turnos].sort((a, b) => a.orden - b.orden);
  const i = orden.findIndex((t) => t.clave === clave);
  if (i < 0 || orden.length < 2) return null;
  return orden[(i + 1) % orden.length];
}

/** Turnos en los que la persona trabaja: el suyo y, si dobla, el siguiente. */
export function turnosDeLaPersona(turnos: Turno[], clave: string | null | undefined, dobla: boolean): Turno[] {
  const propio = turnos.find((t) => t.clave === clave);
  if (!propio) return [];
  const sig = dobla ? turnoSiguiente(turnos, propio.clave) : null;
  return sig ? [propio, sig] : [propio];
}

/** "lun a sáb", "lun, mié y dom", "todos los días" */
export function textoDias(dias: number[] | null | undefined): string {
  const d = [...new Set(dias ?? [])].filter((x) => x >= 1 && x <= 7).sort((a, b) => a - b);
  if (d.length === 0) return "según tu jornada";
  if (d.length === 7) return "todos los días";
  const nombre = (iso: number) => DIAS_SEMANA[iso - 1].largo.slice(0, 3).replace("mie", "mié").replace("sab", "sáb");
  const corrido = d.every((x, i) => i === 0 || x === d[i - 1] + 1);
  if (corrido && d.length >= 3) return `${nombre(d[0])} a ${nombre(d[d.length - 1])}`;
  if (d.length === 1) return nombre(d[0]);
  return `${d.slice(0, -1).map(nombre).join(", ")} y ${nombre(d[d.length - 1])}`;
}

/** Fecha ISO (hora de México) desplazada n días. */
export function fechaMx(desplazarDias = 0, ahora: Date = new Date()): string {
  return new Date(ahora.getTime() - 6 * 3600 * 1000 + desplazarDias * 86400 * 1000).toISOString().slice(0, 10);
}

/** Día ISO (1 = lunes … 7 = domingo) de una fecha "AAAA-MM-DD". */
export function diaIso(fecha: string): number {
  const [a, m, d] = fecha.split("-").map(Number);
  const dow = new Date(Date.UTC(a, m - 1, d)).getUTCDay();
  return dow === 0 ? 7 : dow;
}

/** Próximos n días para pedir comida, con su etiqueta ("Hoy", "Mañana", "sáb 6"). */
export function proximosDias(n: number, ahora: Date = new Date()): { fecha: string; etiqueta: string; finDeSemana: boolean }[] {
  return Array.from({ length: n }, (_, i) => {
    const fecha = fechaMx(i, ahora);
    const iso = diaIso(fecha);
    const corto = DIAS_SEMANA[iso - 1].largo.slice(0, 3).replace("mie", "mié").replace("sab", "sáb");
    const etiqueta = i === 0 ? "Hoy" : i === 1 ? "Mañana" : `${corto} ${Number(fecha.slice(8, 10))}`;
    return { fecha, etiqueta, finDeSemana: iso >= 6 };
  });
}

/** Hora límite para pedir comida en ese turno (o la general sin turno). */
export function horaLimiteComedor(turno: Turno | null | undefined, general: string): string {
  return hhmm(turno?.comedor_hora_limite ?? general);
}

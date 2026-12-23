// Reporte del checador en formato horizontal (Mario, 9-oct-2026): una fila
// por trabajador y día con las 4 etapas (entrada, salida a comer, regreso
// de comer, salida) y las horas activas del día = (salida − entrada) −
// (regreso − salida a comer). Puro, con pruebas; la pantalla y la impresión
// lo usan igual.

export type TipoMarcaReporte = "entrada" | "salida" | "comida_inicio" | "comida_fin";

export interface MarcaReporte {
  profile_id: string;
  nombre: string;
  tipo: TipoMarcaReporte;
  created_at: string;
  anulada?: boolean;
  /** Cierre automático de las 23:59 (no marcó salida): la jornada regular. */
  automatica?: boolean;
}

export interface FilaChecador {
  profile_id: string;
  nombre: string;
  fecha: string; // AAAA-MM-DD en hora de México
  entrada: string | null; // ISO
  comida_inicio: string | null;
  comida_fin: string | null;
  salida: string | null;
  /** La salida (o el regreso de comer) la puso el cierre automático de las 23:59. */
  automatica: boolean;
  /** Minutos activos; null si falta entrada o salida. */
  minutos: number | null;
  /** Qué falta para cerrar el día (vacío si está completo). */
  faltan: string[];
  /** Hoy, con entrada y sin salida: sigue trabajando (no es falta). */
  enTurno: boolean;
  /** Salió y volvió a entrar el mismo día (Eréndira, 23-dic-2026: "no se ve
   * el segundo ingreso a trabajar"): cada salida intermedia con su regreso. */
  reingresos: { salida: string; entrada: string }[];
}

export const ZONA = "America/Mexico_City";

export function fechaLocal(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: ZONA, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

export function horaLocal(iso: string | null): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("es-MX", { timeZone: ZONA, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
}

export function formatoHoras(minutos: number | null): string {
  if (minutos == null) return "—";
  const h = Math.floor(minutos / 60);
  const m = Math.round(minutos % 60);
  return `${h}:${String(m).padStart(2, "0")} h`;
}

const min = (a: string, b: string) => (a < b ? a : b);
const max = (a: string, b: string) => (a > b ? a : b);

/** Arma una fila por persona y día. Entrada = la primera del día; salida =
 * la última; comida = la primera salida a comer y el último regreso. Si
 * marcó salida y volvió a marcar entrada el mismo día, ese regreso queda en
 * `reingresos` y las horas son la suma de cada tramo trabajado (el rato
 * fuera no cuenta). Ordenado por nombre y luego fecha (más reciente primero). */
export function armarReporteChecador(marcas: MarcaReporte[], ahora: Date = new Date()): FilaChecador[] {
  const hoy = fechaLocal(ahora.toISOString());
  const grupos = new Map<string, { fila: FilaChecador; marcas: MarcaReporte[] }>();
  for (const m of marcas) {
    if (m.anulada) continue;
    const fecha = fechaLocal(m.created_at);
    const llave = `${m.profile_id}|${fecha}`;
    let g = grupos.get(llave);
    if (!g) {
      g = { fila: { profile_id: m.profile_id, nombre: m.nombre, fecha, entrada: null, comida_inicio: null, comida_fin: null, salida: null, automatica: false, minutos: null, faltan: [], enTurno: false, reingresos: [] }, marcas: [] };
      grupos.set(llave, g);
    }
    g.marcas.push(m);
    const f = g.fila;
    const t = m.created_at;
    if (m.tipo === "entrada") f.entrada = f.entrada ? min(f.entrada, t) : t;
    else if (m.tipo === "salida") {
      if (!f.salida || t > f.salida) f.automatica = !!m.automatica;
      f.salida = f.salida ? max(f.salida, t) : t;
    } else if (m.tipo === "comida_inicio") f.comida_inicio = f.comida_inicio ? min(f.comida_inicio, t) : t;
    else if (m.tipo === "comida_fin") {
      if (m.automatica && (!f.comida_fin || t > f.comida_fin)) f.automatica = true;
      f.comida_fin = f.comida_fin ? max(f.comida_fin, t) : t;
    }
  }
  for (const { fila: f, marcas: ms } of grupos.values()) {
    // Tramos trabajados: cada entrada abre uno (si no hay otro abierto) y
    // cada salida lo cierra; una salida repetida alarga el último tramo y un
    // regreso de menos de 2 minutos se toma como el mismo tramo (doble clic).
    const orden = [...ms].sort((a, b) => a.created_at.localeCompare(b.created_at));
    const tramos: { entrada: string; salida: string | null }[] = [];
    let pausaMs = 0;
    let comidaAbierta: string | null = null;
    for (const m of orden) {
      const t = m.created_at;
      const ultimo = tramos[tramos.length - 1];
      if (m.tipo === "entrada") {
        if (ultimo && !ultimo.salida) continue;
        if (ultimo && ultimo.salida && Date.parse(t) - Date.parse(ultimo.salida) < 2 * 60000) ultimo.salida = null;
        else tramos.push({ entrada: t, salida: null });
      } else if (m.tipo === "salida") {
        if (ultimo) ultimo.salida = ultimo.salida ? max(ultimo.salida, t) : t;
      } else if (m.tipo === "comida_inicio") {
        if (!comidaAbierta) comidaAbierta = t;
      } else if (m.tipo === "comida_fin") {
        if (comidaAbierta && t > comidaAbierta) pausaMs += Date.parse(t) - Date.parse(comidaAbierta);
        comidaAbierta = null;
      }
    }
    for (let i = 1; i < tramos.length; i++) if (tramos[i - 1].salida) f.reingresos.push({ salida: tramos[i - 1].salida!, entrada: tramos[i].entrada });
    const abierto = tramos.length > 0 && !tramos[tramos.length - 1].salida;
    if (!f.entrada) f.faltan.push("entrada");
    if (f.reingresos.length === 0) {
      if (!f.comida_inicio) f.faltan.push("salida a comer");
      if (!f.comida_fin) f.faltan.push("regreso de comer");
    }
    if (!f.salida) f.faltan.push("salida");
    else if (abierto) f.faltan.push(`salida después de volver a entrar a las ${horaLocal(tramos[tramos.length - 1].entrada)}`);
    f.enTurno = f.fecha === hoy && abierto;
    const cerrados = tramos.filter((x) => x.salida && x.salida > x.entrada);
    if (cerrados.length > 0) {
      const ms = cerrados.reduce((s, x) => s + Date.parse(x.salida!) - Date.parse(x.entrada), 0) - pausaMs;
      f.minutos = Math.max(0, Math.round(ms / 60000));
    }
  }
  return [...grupos.values()].map((g) => g.fila).sort((a, b) => a.nombre.localeCompare(b.nombre, "es") || b.fecha.localeCompare(a.fecha));
}

/** "15:38 → 16:41" por cada vez que salió y volvió a entrar. */
export function textoReingresos(f: FilaChecador): string {
  return f.reingresos.map((r) => `${horaLocal(r.salida)} → ${horaLocal(r.entrada)}`).join(", ");
}

/** Total de minutos activos por persona en el periodo. */
export function totalesPorPersona(filas: FilaChecador[]): Map<string, { minutos: number; dias: number; incompletos: number }> {
  const t = new Map<string, { minutos: number; dias: number; incompletos: number }>();
  for (const f of filas) {
    const x = t.get(f.profile_id) ?? { minutos: 0, dias: 0, incompletos: 0 };
    x.dias += 1;
    if (f.minutos != null) x.minutos += f.minutos;
    else if (!f.enTurno) x.incompletos += 1;
    t.set(f.profile_id, x);
  }
  return t;
}

function fechaTexto(fecha: string): string {
  const [a, m, d] = fecha.split("-").map(Number);
  return new Intl.DateTimeFormat("es-MX", { weekday: "short", day: "2-digit", month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(a, m - 1, d)));
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** CSV para Excel (separado por comas, con BOM para acentos). */
export function csvReporteChecador(filas: FilaChecador[]): string {
  const enc = ["Trabajador", "Fecha", "Entrada", "Salida a comer", "Regreso de comer", "Salió y volvió a entrar", "Salida", "Horas activas", "Falta", "Cierre automático"];
  const lineas = filas.map((f) => [f.nombre, f.fecha, horaLocal(f.entrada), horaLocal(f.comida_inicio), horaLocal(f.comida_fin), textoReingresos(f), horaLocal(f.salida), f.minutos != null ? (f.minutos / 60).toFixed(2) : "", f.faltan.join(" / "), f.automatica ? "sí" : ""]);
  return "﻿" + [enc, ...lineas].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
}

/** Hoja imprimible en horizontal, agrupada por trabajador con su total. */
export function htmlReporteChecador(filas: FilaChecador[], periodo: string): string {
  const totales = totalesPorPersona(filas);
  const porPersona = new Map<string, FilaChecador[]>();
  for (const f of filas) porPersona.set(f.profile_id, [...(porPersona.get(f.profile_id) ?? []), f]);
  const bloques = [...porPersona.values()]
    .map((fs) => {
      const t = totales.get(fs[0].profile_id)!;
      const renglones = fs
        .map((f) => `<tr><td>${esc(fechaTexto(f.fecha))}</td><td>${horaLocal(f.entrada)}</td><td>${horaLocal(f.comida_inicio)}</td><td>${horaLocal(f.comida_fin)}</td><td>${esc(textoReingresos(f))}</td><td>${horaLocal(f.salida)}${f.automatica ? " (auto)" : ""}</td><td class="n">${f.enTurno ? "en turno" : formatoHoras(f.minutos)}</td><td class="f">${f.enTurno ? "" : esc(f.faltan.join(", "))}</td></tr>`)
        .join("");
      return `<tbody><tr class="p"><td colspan="8">${esc(fs[0].nombre)}</td></tr>${renglones}<tr class="t"><td colspan="6">Total ${t.dias} día(s)${t.incompletos ? ` · ${t.incompletos} sin cerrar` : ""}</td><td class="n">${formatoHoras(t.minutos)}</td><td></td></tr></tbody>`;
    })
    .join("");
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Reporte del checador</title><style>
@page{size:letter landscape;margin:12mm}body{font-family:system-ui,sans-serif;font-size:11px;color:#0f172a}h1{font-size:16px;margin:0 0 4px}p{margin:0 0 10px;color:#475569}
table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #e2e8f0;padding:4px 6px;text-align:left}th{background:#0f172a;color:#fff;font-size:10px;text-transform:uppercase}
.p td{background:#f1f5f9;font-weight:600}.t td{font-weight:600;border-bottom:2px solid #94a3b8}.n{text-align:right;white-space:nowrap}.f{color:#b45309;font-size:10px}
</style></head><body><h1>Reporte del checador</h1><p>${esc(periodo)} · horas activas = cada tramo de entrada a salida − tiempo de comida (si salió y volvió a entrar, el rato fuera no cuenta) · (auto) = cierre automático de las 23:59 con la jornada regular</p>
<table><thead><tr><th>Fecha</th><th>Entrada</th><th>Salida a comer</th><th>Regreso de comer</th><th>Salió y volvió a entrar</th><th>Salida</th><th class="n">Horas activas</th><th>Falta</th></tr></thead>${bloques}</table></body></html>`;
}

/** Estado del checador con la última marca (19-oct-2026, Laura y 6 más
 * atorados: una entrada sin salida de otro día dejaba la pantalla en
 * "Dentro" para siempre y el servidor rechazaba la entrada nueva). Cada día
 * (hora de México) empieza en "fuera"; el turno abierto de un día anterior
 * queda incompleto y RH lo ve en ámbar. */
/** Horas que una entrada (o comida) sin salida sigue abierta al cambiar de día:
 * cubre el turno nocturno y el doble (la misma regla tiene checador-marcar). */
export const HORAS_JORNADA_ABIERTA = 16;

export function estadoChecador(ultima: { tipo: string; created_at: string } | null, ahoraIso: string): {
  estado: "fuera" | "dentro" | "comida";
  abiertoDeOtroDia: string | null;
} {
  if (!ultima) return { estado: "fuera", abiertoDeOtroDia: null };
  const otroDia = fechaLocal(ultima.created_at) !== fechaLocal(ahoraIso);
  if (ultima.tipo === "salida") return { estado: "fuera", abiertoDeOtroDia: null };
  // Turno nocturno o doble (4-dic-2026): una jornada abierta hace menos de
  // HORAS_JORNADA_ABIERTA sigue abierta aunque ya sea otro día (entra a las
  // 22:00 y sale a las 06:00). Más vieja que eso, el día empieza en "fuera".
  const horas = (new Date(ahoraIso).getTime() - new Date(ultima.created_at).getTime()) / 3600000;
  if (otroDia && !(horas >= 0 && horas < HORAS_JORNADA_ABIERTA)) return { estado: "fuera", abiertoDeOtroDia: fechaLocal(ultima.created_at) };
  return { estado: ultima.tipo === "comida_inicio" ? "comida" : "dentro", abiertoDeOtroDia: null };
}

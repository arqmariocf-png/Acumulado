// Nómina del backoffice contra el checador (30-nov-2026, Mario: "vincular
// esta nómina con el pago vinculado a su checador"; eligió "validar
// primero", exentos por persona y semanal + quincenal). Reglas puras: cómo
// se clasifica cada persona, cuánto saldría si se descuentan las faltas,
// totales y Excel. RH decide (aprobar, ajustar, observar); nada se descuenta
// solo.

export type OrigenNomina = "nomina_semanal" | "nomina_quincenal";
export type EstadoRevision = "aprobado" | "ajustado" | "observado";

export interface ChecadorPersona {
  habiles?: number | null;
  dias_con_entrada?: number | null;
  faltas?: number | null;
  retardos?: number | null;
  dias_sin_salida?: number | null;
}

export interface RevisionNomina {
  estado: EstadoRevision;
  monto_aprobado: number | null;
  efectivo: number | null;
  transferencia: number | null;
  nota: string | null;
  revisado_nombre: string | null;
  revisado_en: string | null;
  pago_efectivo_id: string | null;
  pago_transferencia_id: string | null;
}

export interface PersonaNomina {
  backoffice_id: string;
  empleado: string;
  empresa: string | null;
  puesto: string | null;
  empresa_id: string | null;
  monto: number;
  efectivo: number;
  transferencia: number;
  personal_id: string | null;
  ligado: boolean | null;
  expediente: string | null;
  tiene_cuenta: boolean | null;
  no_checa: boolean | null;
  no_checa_motivo: string | null;
  checador: ChecadorPersona | null;
  revision: RevisionNomina | null;
}

export type Situacion = "exento" | "sin_expediente" | "sin_cuenta" | "sin_marcas" | "faltas" | "retardos" | "cuadra" | "sin_pago";

export const SITUACIONES: Record<Situacion, { texto: string; color: "verde" | "ambar" | "rojo" | "gris" }> = {
  cuadra: { texto: "Cuadra con el checador", color: "verde" },
  exento: { texto: "No checa (exento)", color: "gris" },
  sin_pago: { texto: "Sin pago esta vez", color: "gris" },
  retardos: { texto: "Con retardos", color: "ambar" },
  faltas: { texto: "Con faltas", color: "rojo" },
  sin_marcas: { texto: "Cobra y no checó", color: "rojo" },
  sin_cuenta: { texto: "Sin cuenta en la app", color: "ambar" },
  sin_expediente: { texto: "Sin expediente en RH", color: "ambar" },
};

const n = (x: unknown) => (x == null || x === "" || Number.isNaN(Number(x)) ? 0 : Number(x));
const r2 = (x: number) => Math.round(x * 100) / 100;

export function situacion(p: PersonaNomina): Situacion {
  if (n(p.monto) <= 0) return "sin_pago";
  if (!p.personal_id) return "sin_expediente";
  if (p.no_checa) return "exento";
  if (!p.tiene_cuenta || !p.checador) return "sin_cuenta";
  if (n(p.checador.dias_con_entrada) === 0) return "sin_marcas";
  if (n(p.checador.faltas) > 0) return "faltas";
  if (n(p.checador.retardos) > 0) return "retardos";
  return "cuadra";
}

/** Se puede aprobar sin pensarlo: cuadra, no checa, retardos sin faltas o sin pago. */
export function aprobableEnBloque(p: PersonaNomina): boolean {
  if (p.revision) return false;
  const s = situacion(p);
  return s === "cuadra" || s === "exento" || s === "retardos";
}

/** Lo que saldría si se descuentan las faltas: pago ÷ días hábiles × días checados. */
export function montoSugerido(p: PersonaNomina): number | null {
  const c = p.checador;
  const hab = n(c?.habiles);
  if (!c || hab <= 0 || n(p.monto) <= 0) return null;
  const faltas = Math.min(n(c.faltas), hab);
  if (faltas <= 0) return null;
  return r2(n(p.monto) - (n(p.monto) / hab) * faltas);
}

export function notaSugerida(p: PersonaNomina): string {
  const c = p.checador;
  if (!c) return "";
  const partes = [`${n(c.dias_con_entrada)} de ${n(c.habiles)} días con entrada`];
  if (n(c.faltas) > 0) partes.push(`${n(c.faltas)} falta(s)`);
  if (n(c.retardos) > 0) partes.push(`${n(c.retardos)} retardo(s)`);
  if (n(c.dias_sin_salida) > 0) partes.push(`${n(c.dias_sin_salida)} sin salida`);
  return partes.join(" · ");
}

export function programada(p: PersonaNomina): boolean {
  return !!(p.revision && (p.revision.pago_efectivo_id || p.revision.pago_transferencia_id));
}

export function montoFinal(p: PersonaNomina): number {
  if (!p.revision) return 0;
  if (p.revision.estado === "observado") return 0;
  return n(p.revision.monto_aprobado);
}

export interface ResumenNomina {
  personas: number;
  total: number;
  revisadas: number;
  pendientes: number;
  aprobado: number;
  observadas: number;
  programadas: number;
  porProgramar: number;
  porSituacion: Record<Situacion, number>;
  porEmpresa: { empresa: string; personas: number; total: number; aprobado: number }[];
}

export function resumenNomina(personas: PersonaNomina[]): ResumenNomina {
  const porSituacion = Object.fromEntries(Object.keys(SITUACIONES).map((k) => [k, 0])) as Record<Situacion, number>;
  const emp = new Map<string, { empresa: string; personas: number; total: number; aprobado: number }>();
  let total = 0, revisadas = 0, aprobado = 0, observadas = 0, programadas = 0, porProgramar = 0;
  for (const p of personas) {
    porSituacion[situacion(p)]++;
    total += n(p.monto);
    const e = emp.get(p.empresa ?? "?") ?? { empresa: p.empresa ?? "?", personas: 0, total: 0, aprobado: 0 };
    e.personas++;
    e.total += n(p.monto);
    if (p.revision) {
      revisadas++;
      if (p.revision.estado === "observado") observadas++;
      aprobado += montoFinal(p);
      e.aprobado += montoFinal(p);
      if (programada(p)) programadas++;
      else if (p.revision.estado !== "observado" && montoFinal(p) > 0) porProgramar++;
    }
    emp.set(e.empresa, e);
  }
  return {
    personas: personas.length,
    total: r2(total),
    revisadas,
    pendientes: personas.length - revisadas,
    aprobado: r2(aprobado),
    observadas,
    programadas,
    porProgramar,
    porSituacion,
    porEmpresa: [...emp.values()].map((e) => ({ ...e, total: r2(e.total), aprobado: r2(e.aprobado) })).sort((a, b) => a.empresa.localeCompare(b.empresa)),
  };
}

const sinAcentos = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function filtrarPersonas(personas: PersonaNomina[], texto: string, filtro: Situacion | "todas" | "pendientes" | "revisadas"): PersonaNomina[] {
  const palabras = sinAcentos(texto).split(/\s+/).filter(Boolean);
  return personas.filter((p) => {
    if (filtro === "pendientes" && p.revision) return false;
    if (filtro === "revisadas" && !p.revision) return false;
    if (filtro !== "todas" && filtro !== "pendientes" && filtro !== "revisadas" && situacion(p) !== filtro) return false;
    const h = sinAcentos([p.empleado, p.empresa, p.puesto, p.expediente].filter(Boolean).join(" "));
    return palabras.every((w) => h.includes(w));
  });
}

/** Orden: lo que hay que atender primero (rojo, ámbar), luego lo que cuadra. */
export function ordenarPersonas(personas: PersonaNomina[]): PersonaNomina[] {
  const peso: Record<Situacion, number> = { sin_marcas: 0, faltas: 1, sin_expediente: 2, sin_cuenta: 3, retardos: 4, cuadra: 5, exento: 6, sin_pago: 7 };
  return [...personas].sort((a, b) => {
    const ra = a.revision ? 1 : 0, rb = b.revision ? 1 : 0;
    if (ra !== rb) return ra - rb;
    const d = peso[situacion(a)] - peso[situacion(b)];
    if (d) return d;
    return (a.empresa ?? "").localeCompare(b.empresa ?? "") || a.empleado.localeCompare(b.empleado);
  });
}

const csvCampo = (x: unknown) => {
  const s = x == null ? "" : String(x);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const ESTADO_TEXTO: Record<EstadoRevision, string> = { aprobado: "Aprobado", ajustado: "Ajustado", observado: "Observado" };

export function csvNominaChecador(personas: PersonaNomina[], periodo: { inicio: string | null; fin: string }): string {
  const enc = ["Periodo", "Empresa", "Empleado", "Puesto", "Expediente", "Pago backoffice", "Efectivo", "Transferencia", "Días hábiles", "Días con entrada", "Faltas", "Retardos", "Sin salida", "Situación", "Monto si se descuentan faltas", "Revisión", "Monto aprobado", "Nota", "Revisó", "Programado a pago"];
  const filas = personas.map((p) => [
    `${periodo.inicio ?? ""} a ${periodo.fin}`, p.empresa, p.empleado, p.puesto, p.expediente ?? "", r2(n(p.monto)), r2(n(p.efectivo)), r2(n(p.transferencia)),
    p.checador?.habiles ?? "", p.checador?.dias_con_entrada ?? "", p.checador?.faltas ?? "", p.checador?.retardos ?? "", p.checador?.dias_sin_salida ?? "",
    SITUACIONES[situacion(p)].texto + (p.no_checa && p.no_checa_motivo ? `: ${p.no_checa_motivo}` : ""), montoSugerido(p) ?? "",
    p.revision ? ESTADO_TEXTO[p.revision.estado] : "Pendiente", p.revision?.monto_aprobado ?? "", p.revision?.nota ?? "", p.revision?.revisado_nombre ?? "", programada(p) ? "Sí" : "",
  ]);
  return [enc, ...filas].map((f) => f.map(csvCampo).join(",")).join("\n");
}

const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const dinero = (x: number) => `$${x.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function htmlNominaChecador(personas: PersonaNomina[], periodo: { origen: OrigenNomina; inicio: string | null; fin: string }): string {
  const res = resumenNomina(personas);
  const titulo = `${periodo.origen === "nomina_semanal" ? "Nómina semanal" : "Nómina quincenal"} del ${periodo.inicio ?? "?"} al ${periodo.fin}`;
  const filas = personas.map((p) => `<tr>
    <td>${esc(p.empresa)}</td><td>${esc(p.empleado)}<div class="m">${esc(p.puesto)}</div></td>
    <td class="n">${dinero(n(p.monto))}</td>
    <td class="n">${p.checador ? `${n(p.checador.dias_con_entrada)}/${n(p.checador.habiles)}` : "—"}</td>
    <td class="n">${p.checador ? n(p.checador.faltas) : "—"}</td><td class="n">${p.checador ? n(p.checador.retardos) : "—"}</td>
    <td>${esc(SITUACIONES[situacion(p)].texto)}</td>
    <td>${p.revision ? esc(ESTADO_TEXTO[p.revision.estado]) : "Pendiente"}</td>
    <td class="n">${p.revision && p.revision.estado !== "observado" ? dinero(montoFinal(p)) : "—"}</td>
    <td>${esc(p.revision?.nota ?? "")}</td></tr>`).join("");
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(titulo)}</title><style>
  @page { size: letter landscape; margin: 12mm }
  body { font-family: Helvetica, Arial, sans-serif; font-size: 10px; color: #111 }
  h1 { font-size: 15px; margin: 0 0 4px } .m { color: #666; font-size: 9px }
  table { width: 100%; border-collapse: collapse; margin-top: 8px } th, td { border-bottom: 1px solid #ddd; padding: 3px 4px; text-align: left; vertical-align: top }
  th { background: #f3f4f6 } .n { text-align: right; white-space: nowrap } .firmas { display: flex; gap: 40px; margin-top: 40px } .firmas div { flex: 1; border-top: 1px solid #333; text-align: center; padding-top: 4px }
  </style></head><body>
  <h1>${esc(titulo)} · revisión contra el checador</h1>
  <div class="m">${res.personas} personas · backoffice ${dinero(res.total)} · revisadas ${res.revisadas} · aprobado ${dinero(res.aprobado)} · observadas ${res.observadas}</div>
  <table><thead><tr><th>Empresa</th><th>Empleado</th><th class="n">Pago backoffice</th><th class="n">Días</th><th class="n">Faltas</th><th class="n">Retardos</th><th>Situación</th><th>Revisión</th><th class="n">Aprobado</th><th>Nota</th></tr></thead>
  <tbody>${filas}</tbody></table>
  <div class="firmas"><div>Revisó (RH)</div><div>Autorizó (dirección)</div></div>
  </body></html>`;
}

// Credenciales de clientes por trabajador (gafetes o accesos de VW, Audi,
// BBVA…) con vencimiento (1-dic-2026, Mario con RH). Reglas puras con pruebas.

export interface CredencialCliente {
  id: string;
  personal_id: string;
  cliente: string;
  tipo: string;
  folio: string | null;
  emitida: string | null;
  vence: string | null;
  notas: string | null;
}

export type EstadoCredencial = "vencida" | "por_vencer" | "vigente" | "sin_vencimiento";

/** Días antes del vencimiento en que se avisa (ámbar). */
export const DIAS_AVISO_CREDENCIAL = 30;

function diasEntre(desde: string, hasta: string): number {
  const a = Date.UTC(+desde.slice(0, 4), +desde.slice(5, 7) - 1, +desde.slice(8, 10));
  const b = Date.UTC(+hasta.slice(0, 4), +hasta.slice(5, 7) - 1, +hasta.slice(8, 10));
  return Math.round((b - a) / 86400000);
}

/** Días que faltan para que venza (negativo = ya venció); null sin fecha. */
export function diasParaVencer(vence: string | null, hoy: string): number | null {
  return vence ? diasEntre(hoy, vence) : null;
}

export function estadoCredencial(vence: string | null, hoy: string): EstadoCredencial {
  const d = diasParaVencer(vence, hoy);
  if (d == null) return "sin_vencimiento";
  if (d < 0) return "vencida";
  if (d <= DIAS_AVISO_CREDENCIAL) return "por_vencer";
  return "vigente";
}

export function textoEstado(vence: string | null, hoy: string): string {
  const d = diasParaVencer(vence, hoy);
  if (d == null) return "sin vencimiento";
  if (d < 0) return `vencida hace ${-d} ${-d === 1 ? "día" : "días"}`;
  if (d === 0) return "vence hoy";
  return `vence en ${d} ${d === 1 ? "día" : "días"}`;
}

/** Lo que falta para guardar una credencial (null = está bien). */
export function revisarCredencial(c: { cliente: string; emitida: string | null; vence: string | null }): string | null {
  if (!c.cliente.trim()) return "Escribe el cliente (VW, Audi, BBVA…).";
  if (c.emitida && c.vence && c.vence < c.emitida) return "La fecha de vencimiento no puede ser antes de la de emisión.";
  return null;
}

/** El peor estado de las credenciales de cada persona (para la lista de personal). */
export function peorEstadoPorPersona(creds: CredencialCliente[], hoy: string): Map<string, { estado: EstadoCredencial; cuantas: number }> {
  const orden: EstadoCredencial[] = ["vencida", "por_vencer", "vigente", "sin_vencimiento"];
  const m = new Map<string, { estado: EstadoCredencial; cuantas: number }>();
  for (const c of creds) {
    const e = estadoCredencial(c.vence, hoy);
    const prev = m.get(c.personal_id);
    if (!prev) m.set(c.personal_id, { estado: e, cuantas: 1 });
    else m.set(c.personal_id, { estado: orden.indexOf(e) < orden.indexOf(prev.estado) ? e : prev.estado, cuantas: prev.cuantas + 1 });
  }
  return m;
}

/** Ordena: vencidas primero, luego las que vencen antes; sin fecha al final. */
export function ordenarCredenciales<T extends { vence: string | null; cliente: string }>(creds: T[]): T[] {
  return [...creds].sort((a, b) => {
    if (a.vence && b.vence) return a.vence.localeCompare(b.vence) || a.cliente.localeCompare(b.cliente, "es");
    if (a.vence) return -1;
    if (b.vence) return 1;
    return a.cliente.localeCompare(b.cliente, "es");
  });
}

// Cancelar requisiciones completas y por partida (8-dic-2026, Laura: "puedes
// agregarme un botón para cancelar requerimientos completos y por partida").
// La base decide (fn_requisicion_cancelar / fn_requisicion_linea_cancelar);
// aquí solo qué botones se pintan y qué se le dice a la persona.

const ROLES_CANCELAN = ["admin", "corporativo", "direccion", "empresa"];

/** Quién ve los botones de cancelar: admin, corporativo, dirección y empresa
 * (la base revisa el alcance), o quien pidió mientras la puede editar. */
export function puedeCancelarRequisicion(rol: string | null | undefined, editablePorSolicitante: boolean): boolean {
  return ROLES_CANCELAN.includes(rol ?? "") || editablePorSolicitante;
}

/** Reactivar una requisición cancelada: solo admin, corporativo, dirección y empresa. */
export function puedeReactivarRequisicion(rol: string | null | undefined): boolean {
  return ROLES_CANCELAN.includes(rol ?? "");
}

export interface ResultadoCancelacion {
  canceladas: number;
  recortadas: number;
  completas: number;
  requisicion_cancelada: boolean;
}

/** Texto para la persona después de cancelar la requisición completa. */
export function textoCancelacion(r: ResultadoCancelacion): string {
  if (r.requisicion_cancelada) return "Requisición cancelada.";
  const partes: string[] = [];
  if (r.canceladas > 0) partes.push(`${r.canceladas} partida${r.canceladas === 1 ? "" : "s"} cancelada${r.canceladas === 1 ? "" : "s"}`);
  if (r.recortadas > 0) partes.push(`${r.recortadas} con lo que faltaba cancelado`);
  if (r.completas > 0) partes.push(`${r.completas} ya completa${r.completas === 1 ? "" : "s"} (no se tocó)`);
  return `Se canceló lo pendiente: ${partes.join(", ")}. Lo ya comprado o recibido sigue en la requisición.`;
}

/** Texto para la persona después de cancelar una partida. */
export function textoCancelacionPartida(resultado: string): string {
  if (resultado === "requisicion_cancelada") return "Partida cancelada. Era la última, así que la requisición quedó cancelada.";
  if (resultado === "recortada") return "Se canceló lo que faltaba de la partida; lo ya pedido o recibido se queda.";
  return "Partida cancelada.";
}

/** Pide el motivo; null si la persona se arrepiente. */
export function pedirMotivo(pregunta: string, preguntar: (msg: string) => string | null): string | null {
  const t = preguntar(pregunta);
  if (t === null) return null;
  const motivo = t.trim();
  if (!motivo) throw new Error("Escribe por qué se cancela.");
  return motivo;
}

// Archivar (8-dic-2026, Laura: "podemos archivar las que ya estén
// completadas"): las recibidas en obra o canceladas salen de la lista; se ven
// con "ver archivadas" y se pueden regresar. Archivan los mismos que reactivan.
export const puedeArchivarRequisicion = puedeReactivarRequisicion;

/** Se archiva lo que ya terminó: recibida en obra o cancelada. */
export function requisicionArchivable(r: { estado: string; etapa: string | null; archivada_en?: string | null }): boolean {
  if (r.archivada_en) return false;
  return r.estado === "cancelada" || (r.etapa === "recibida" && r.estado !== "por_autorizar");
}

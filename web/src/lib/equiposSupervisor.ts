// Equipos por supervisor (1-dic-2026, Mario: "deja que Fernando de recursos
// humanos pueda reasignar supervisores y a su vez gente de los supervisores").
// El jefe directo es personal.supervisor_profile_id (la cuenta del jefe). Reglas
// puras, con pruebas.

export interface PersonaEquipo {
  personal_id: string;
  nombre: string;
  puesto: string | null;
  profile_id: string | null;
  rol: string | null;
  supervisor_profile_id: string | null;
}

export interface Equipo {
  /** Cuenta del jefe; null = "sin jefe directo". */
  jefe_profile_id: string | null;
  jefe_nombre: string;
  /** Expediente del jefe (para cambiarle a quién reporta), si tiene. */
  jefe_personal_id: string | null;
  miembros: PersonaEquipo[];
}

const porNombre = (a: { nombre: string }, b: { nombre: string }) => a.nombre.localeCompare(b.nombre, "es");

/** Quién puede ser jefe directo: cualquiera con cuenta que no sea operativo ni pendiente. */
export function candidatosJefe(personas: PersonaEquipo[]): PersonaEquipo[] {
  return personas.filter((p) => p.profile_id && p.rol && p.rol !== "operativo" && p.rol !== "pendiente").sort(porNombre);
}

/** Agrupa a las personas por jefe directo. Primero los supervisores con gente
 * (más gente primero), luego los candidatos sin gente y al final "sin jefe". */
export function agruparEquipos(personas: PersonaEquipo[], nombreJefe: (profileId: string) => string | null = () => null): Equipo[] {
  const porCuenta = new Map(personas.filter((p) => p.profile_id).map((p) => [p.profile_id as string, p]));
  const grupos = new Map<string, PersonaEquipo[]>();
  const sinJefe: PersonaEquipo[] = [];
  for (const p of personas) {
    if (!p.supervisor_profile_id) sinJefe.push(p);
    else grupos.set(p.supervisor_profile_id, [...(grupos.get(p.supervisor_profile_id) ?? []), p]);
  }
  const equipo = (id: string): Equipo => {
    const jefe = porCuenta.get(id);
    return {
      jefe_profile_id: id,
      jefe_nombre: jefe?.nombre ?? nombreJefe(id) ?? "(cuenta sin expediente)",
      jefe_personal_id: jefe?.personal_id ?? null,
      miembros: (grupos.get(id) ?? []).sort(porNombre),
    };
  };
  const conGente = [...grupos.keys()].map(equipo).sort((a, b) => b.miembros.length - a.miembros.length || a.jefe_nombre.localeCompare(b.jefe_nombre, "es"));
  const vacios = candidatosJefe(personas)
    .filter((c) => !grupos.has(c.profile_id as string))
    .map((c) => equipo(c.profile_id as string));
  return [...conGente, ...vacios, { jefe_profile_id: null, jefe_nombre: "Sin jefe directo", jefe_personal_id: null, miembros: sinJefe.sort(porNombre) }];
}

/** Por qué no se puede poner a `jefe` como jefe de `persona` (o null si se puede):
 * no puede ser su propio jefe ni quedar como jefe de quien es su jefe (directo o
 * más arriba), para no hacer círculos. */
export function revisarMovimiento(persona: PersonaEquipo, jefeProfileId: string | null, personas: PersonaEquipo[]): string | null {
  if (!jefeProfileId) return null;
  if (persona.profile_id && persona.profile_id === jefeProfileId) return `${persona.nombre} no puede ser su propio jefe.`;
  if (!persona.profile_id) return null;
  // Subir desde el nuevo jefe: si en la cadena aparece la persona, sería un círculo.
  const porCuenta = new Map(personas.filter((p) => p.profile_id).map((p) => [p.profile_id as string, p]));
  let actual = jefeProfileId;
  const vistos = new Set<string>();
  while (actual && !vistos.has(actual)) {
    if (actual === persona.profile_id) return `${persona.nombre} ya es jefe (directo o más arriba) de esa persona: quedaría en círculo.`;
    vistos.add(actual);
    actual = porCuenta.get(actual)?.supervisor_profile_id ?? "";
  }
  return null;
}

/** Busca sin acentos por nombre o puesto. */
export function filtrarPersonas(personas: PersonaEquipo[], texto: string): PersonaEquipo[] {
  const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const q = norm(texto.trim());
  if (!q) return personas;
  return personas.filter((p) => norm(`${p.nombre} ${p.puesto ?? ""}`).includes(q));
}

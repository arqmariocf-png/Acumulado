// Fusión de obras repetidas con distinto nombre (7-dic-2026, Mario: "dale la
// posibilidad solo a Laura de fusionar proyectos que son los mismos pero con
// diferente nombre"). La base propone parejas parecidas (trigramas, misma
// empresa); aquí se agrupan, se sugiere cuál conservar y se arma el aviso.

import { agruparSimilares, type GrupoSimilar } from "./fusiones.ts";

export interface ObraFusion {
  id: string;
  nombre: string;
  empresa_id: string;
  empresa: string;
  cliente: string | null;
  activo: boolean;
  creada: string | null;
  oc: number;
  ov: number;
  requisiciones: number;
}

export interface ParObra {
  a: string;
  b: string;
  similitud: number;
}

/** Permiso por persona 'fusion_proyectos' (Laura) o el director general. */
export function puedeFusionarObras(p: { modulos?: string[] | null } | null | undefined, esAdminGlobal: boolean): boolean {
  return esAdminGlobal || (p?.modulos ?? []).includes("fusion_proyectos");
}

export function gruposObras(pares: ParObra[], umbral: number): GrupoSimilar[] {
  return agruparSimilares(
    pares.map((x) => ({ a_id: x.a, b_id: x.b, similitud: Number(x.similitud) || 0 })),
    umbral,
  );
}

const uso = (o: ObraFusion) => o.oc + o.ov + o.requisiciones;

/** Primero la activa, luego la que más se usa, luego la más vieja. */
export function ordenarObrasParaConservar(ids: string[], obras: Map<string, ObraFusion>): string[] {
  return [...ids].sort((x, y) => {
    const a = obras.get(x);
    const b = obras.get(y);
    if (!a || !b) return 0;
    if (a.activo !== b.activo) return a.activo ? -1 : 1;
    if (uso(a) !== uso(b)) return uso(b) - uso(a);
    return (a.creada ?? "").localeCompare(b.creada ?? "");
  });
}

const sinAcentos = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

export function filtrarObrasFusion(obras: ObraFusion[], texto: string): ObraFusion[] {
  const ps = sinAcentos(texto).split(/\s+/).filter(Boolean);
  if (ps.length === 0) return obras;
  return obras.filter((o) => {
    const t = sinAcentos(`${o.nombre} ${o.empresa} ${o.cliente ?? ""}`);
    return ps.every((p) => t.includes(p));
  });
}

/** Qué se mueve y a dónde, para confirmar antes de fusionar. */
export function resumenFusionObras(destino: ObraFusion, origenes: ObraFusion[]): string {
  const total = (k: "oc" | "ov" | "requisiciones") => origenes.reduce((s, o) => s + o[k], 0);
  const nombres = origenes.map((o) => `"${o.nombre}"`).join(", ");
  return (
    `Se conserva "${destino.nombre}" (${destino.empresa}). ${nombres} ${origenes.length === 1 ? "pasa" : "pasan"} a ella: ` +
    `${total("oc")} OC/OS por nombre, ${total("ov")} OV, ${total("requisiciones")} requisiciones, y tableros, planos, ` +
    `precios unitarios, presupuesto, contrato y todo lo demás que cuelga de la obra. ` +
    `El nombre viejo queda como alias (lo que llegue del backoffice con ese nombre cuenta para la que se conserva) ` +
    `y la obra vieja queda inactiva. Se puede deshacer desde el historial.`
  );
}

/** Revisa la selección antes de llamar a la base. */
export function revisarFusionObras(destino: ObraFusion | undefined, origenes: ObraFusion[]): string | null {
  if (!destino) return "Elige la obra que se conserva.";
  if (origenes.length === 0) return "Marca al menos una obra que sea la misma.";
  if (origenes.some((o) => o.id === destino.id)) return "La obra que se conserva no puede fusionarse consigo misma.";
  const otra = origenes.find((o) => o.empresa_id !== destino.empresa_id);
  if (otra) return `"${otra.nombre}" es de ${otra.empresa}; solo se fusionan obras de la misma empresa (${destino.empresa}).`;
  if (origenes.length > 20) return "Máximo 20 obras por fusión.";
  return null;
}

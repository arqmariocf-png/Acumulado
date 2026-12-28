import type { AppRol } from "../types/database";

/** Roles de personal contratado: entran al checador y a los módulos que RH
 * les asigne uno por uno (permisos_modulo). Nunca a finanzas/bancos. */
export const ROLES_BASICOS: AppRol[] = ["operativo", "administrativo", "supervisor", "directivo"];

export function esRolBasico(rol: AppRol | undefined | null): boolean {
  return !!rol && (ROLES_BASICOS as string[]).includes(rol);
}

export const ETIQUETA_ROL_BASICO: Record<string, string> = {
  operativo: "Operativo (checador y tareas)",
  administrativo: "Administrativo",
  supervisor: "Supervisor (ve el checador de su gente)",
  directivo: "Directivo (ve el checador de todos)",
};

/** Módulos que todo rol básico trae de fábrica sin que RH los asigne
 * (Mario, 26-sep-2026: los operativos participan en Tareas y reciben los
 * avisos de seguimiento). La base ya los deja pasar (tablero_visible). */
export const MODULOS_BASE: string[] = ["tareas"];

/** Módulos efectivos de un perfil: los asignados en permisos_modulo más los
 * base si el rol es básico. */
export function modulosEfectivos(rol: AppRol | undefined | null, asignados: string[] | null | undefined): string[] {
  const lista = [...(asignados ?? [])];
  if (esRolBasico(rol)) for (const m of MODULOS_BASE) if (!lista.includes(m)) lista.push(m);
  return lista;
}

/** Módulos que RH puede asignar a una persona con rol básico. La clave es
 * la que guarda permisos_modulo y la que revisa ProtectedRoute. `incluido`:
 * viene de fábrica (MODULOS_BASE), no se quita. */
export const MODULOS_ASIGNABLES: { clave: string; ruta: string; etiqueta: string; descripcion: string; incluido?: boolean }[] = [
  { clave: "inventario", ruta: "/inventario", etiqueta: "Inventario", descripcion: "entradas, salidas, remisiones y existencias" },
  { clave: "produccion", ruta: "/produccion", etiqueta: "Producción", descripcion: "lotes, órdenes de producción y remisiones de planta" },
  { clave: "precios", ruta: "/precios", etiqueta: "Precios unitarios", descripcion: "análisis y catálogo de insumos" },
  { clave: "requisiciones", ruta: "/requisiciones", etiqueta: "Requisiciones", descripcion: "solicitudes de compra" },
  { clave: "tareas", ruta: "/tareas", etiqueta: "Tareas", descripcion: "tableros de actividades", incluido: true },
  { clave: "proyectos", ruta: "/proyectos", etiqueta: "Proyectos", descripcion: "obras y proyectos de la empresa" },
  { clave: "bbva", ruta: "/bbva/folios", etiqueta: "Folios BBVA", descripcion: "semáforo de atención de cuadrillas" },
  { clave: "comedor", ruta: "/comedor?tab=cocina", etiqueta: "Comedor (cocina)", descripcion: "menú, platillos y entregas del comedor" },
  { clave: "compras", ruta: "/ordenes", etiqueta: "Compras (órdenes IA)", descripcion: "captura órdenes de compra, servicio y venta con folio IA" },
  { clave: "cotizador", ruta: "/cotizador", etiqueta: "Cotizador", descripcion: "cotizaciones a clientes con los productos de la empresa" },
  { clave: "punto_venta", ruta: "/punto-venta", etiqueta: "Punto de venta", descripcion: "mostrador de ferretería: cobrar, caja y despacho" },
  { clave: "herramienta", ruta: "/almacen/herramienta", etiqueta: "Herramienta y equipo (almacén)", descripcion: "da de alta, asigna a obras y recibe herramienta" },
  { clave: "cumplimiento", ruta: "/cumplimiento", etiqueta: "Cumplimiento", descripcion: "normas, controles, incidencias e informe al comité" },
  { clave: "checador", ruta: "/bbva/asistencia", etiqueta: "Responsable de checador", descripcion: "ve entradas y salidas de todo el personal" },
  { clave: "caja", ruta: "/finanzas/efectivo", etiqueta: "Caja de efectivo y corte del comedor (solo ver)", descripcion: "ve las OC que se pagan en efectivo y sus pagos; confirmar sigue siendo de dirección" },
  { clave: "logistica", ruta: "/logistica", etiqueta: "Logística (opera)", descripcion: "da de alta unidades, captura reservas y atiende averías" },
  { clave: "seguridad", ruta: "/seguridad/salidas", etiqueta: "Seguridad (caseta)", descripcion: "escanea el QR de las remisiones de salida y registra el conteo al salir el material" },
  { clave: "monitoreo", ruta: "/seguridad/monitor", etiqueta: "Monitoreo de salidas", descripcion: "ve las remisiones de salida de todas las empresas y las verificaciones de la caseta" },
];

/** Deja solo dígitos y, si es un celular mexicano de 10 dígitos, antepone 52 (lo que pide wa.me). */
export function numeroWhatsapp(telefono: string): string {
  const digitos = telefono.replace(/\D/g, "");
  return digitos.length === 10 ? `52${digitos}` : digitos;
}

/** RH directivo (Eréndira, Fernando): todo RH, crea accesos y asigna roles.
 * RH administrativo (Raúl): flujo operativo. Null en rh_nivel = directivo. */
export function esRhDirectivo(p: { rol: string; rh_nivel?: string | null; modulos?: string[] | null } | null | undefined): boolean {
  if (!p) return false;
  if (p.rol === "admin") return true;
  return esRh(p) && (p.rh_nivel ?? "directivo") === "directivo";
}

/** Rol rh, o permiso por persona 'rh' (Laura, dirección, 11-nov-2026: "dale
 * acceso a Laura al sistema de RH"): en la base `auth_rol_rh()` la trata como
 * RH en las policies y funciones de recursos humanos sin quitarle su rol. */
export function esRh(p: { rol: string; modulos?: string[] | null } | null | undefined): boolean {
  if (!p) return false;
  return p.rol === "rh" || (p.modulos ?? []).includes("rh");
}
/** Permiso por persona 'rh_consulta' (28-dic-2026, Mario: "el área contable y
 * Paola Ramírez pueden tener acceso al expediente como consulta"): ve la ficha
 * y los documentos del expediente de todos, sin subir ni editar. */
export function consultaExpedientes(p: { rol: string; modulos?: string[] | null } | null | undefined): boolean {
  return !!p && (p.modulos ?? []).includes("rh_consulta");
}
/** Solo entra a RH por la consulta de expedientes (no es RH, ni rh_documentos, ni admin). */
export function soloConsultaExpedientes(p: { rol: string; modulos?: string[] | null } | null | undefined): boolean {
  return !!p && consultaExpedientes(p) && !esRh(p) && p.rol !== "rh_documentos" && p.rol !== "admin";
}
export const ETIQUETA_NIVEL_RH: Record<"administrativo" | "directivo", string> = { administrativo: "RH administrativo", directivo: "RH directivo" };

/** El sexo se guarda como "M"/"F"; en pantalla va la palabra completa. Con
 * una sola letra el traductor del navegador convertía "M" en "metro". */
export function etiquetaSexo(v: string | null | undefined): string {
  if (!v) return "—";
  const t = String(v).trim().toUpperCase();
  if (t === "M" || t === "H" || t.startsWith("MASC") || t.startsWith("HOM")) return "Masculino";
  if (t === "F" || t.startsWith("FEM") || t.startsWith("MUJ")) return "Femenino";
  return String(v);
}

/** Quién administra los proyectos de una empresa (tableros de avance,
 * control de obra): admin y corporativo en todas; empresa y responsable en
 * la suya; los roles básicos en la suya si RH les dio el módulo 'proyectos'.
 * Misma regla que auth_administra_proyecto / auth_administra_tableros_de. */
export function administraProyectosDe(p: { rol: string; empresa_id?: string | null; modulos?: string[] } | null | undefined, empresaId: string | null | undefined): boolean {
  if (!p) return false;
  if (p.rol === "admin" || p.rol === "corporativo") return true;
  if (!empresaId || p.empresa_id !== empresaId) return false;
  if (p.rol === "empresa" || p.rol === "responsable") return true;
  return esRolBasico(p.rol as AppRol) && (p.modulos ?? []).includes("proyectos");
}

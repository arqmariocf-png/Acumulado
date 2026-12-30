import { consultaExpedientes, esRh, esRhDirectivo, esRolBasico, soloConsultaExpedientes } from "./modulos.ts";
import { esContabilidad } from "./puestos.ts";
import { menuPermitido } from "./rolesDeberSer.ts";
import type { ModuloClave, Profile } from "../types/database";

/** Catálogo único de módulos, por área, con orientación de uso. Lo consumen
 * el menú de arriba, el inicio (agrupado) y la guía de uso; la visibilidad
 * por rol vive aquí y en ningún otro lado. */
export interface EntradaMenu {
  ruta: string;
  etiqueta: string;
  /** Qué es, en una línea (se ve en el menú). */
  descripcion: string;
  /** Cuándo o para qué se usa (se ve en la guía y como tooltip). */
  uso: string;
  visible: (p: Profile) => boolean;
  /** El módulo de organización al que pertenece. Una organización cliente
   * solo ve las entradas cuyo módulo tiene abierto -- y las que no declaran
   * ninguno no las ve, que es el default seguro: un módulo sin interruptor
   * todavía no se le puede vender a nadie. La organización maestra ve todo. */
  modulo?: ModuloClave;
  /** Pantallas de la propia persona o de su cuenta (checador, sus documentos,
   * la guía, la administración de su organización): no dependen de módulos. */
  personal?: true;
  /** Submenú del encabezado (Mario, 26-sep-2026): niveles en vertical bajo
   * la entrada y, dentro de cada nivel, sus pestañas en horizontal (con un
   * tercer nivel también horizontal cuando aplica). Las rutas llevan
   * `?tab=`; para el catálogo y la guía sigue contando solo `ruta`. */
  niveles?: NivelMenu[];
}

export interface NivelMenu {
  etiqueta: string;
  ruta: string;
  visible?: (p: Profile) => boolean;
  hijos?: NivelMenu[];
}

export type GrupoMenu = "mi_dia" | "direccion" | "comercial" | "operacion" | "compras_almacen" | "planta" | "finanzas" | "contabilidad" | "nomina" | "administracion";

/** Un menú: vive en uno de los 7 grupos de la barra superior. */
export interface SeccionMenu {
  clave: string;
  /** Grupo de la barra superior al que pertenece. */
  grupo?: GrupoMenu;
  /** Departamento del organigrama (KPIs) y de los tableros de tareas. */
  area?: string;
  titulo: string;
  /** Para quién es la sección, en una línea. */
  proposito: string;
  entradas: EntradaMenu[];
}

const esAdmin = (p: Profile) => p.rol === "admin";
const esFinanzas = (p: Profile) => p.rol === "corporativo" || p.rol === "direccion" || esAdmin(p);
const bbva = (p: Profile) => !!p.bbva_mantenimiento;
const modulo = (clave: string) => (p: Profile) => esRolBasico(p.rol) && (p.modulos ?? []).includes(clave);
// Permiso por persona sin importar el rol (p. ej. Christian, responsable de
// BBVA, con requisiciones: 14-oct-2026).
const conPermiso = (clave: string) => (p: Profile) => (p.modulos ?? []).includes(clave);
// Roles que ven los módulos financieros completos (misma regla que tenía el
// menú: todo mundo menos los roles acotados).
const veFinanzasCompleto = (p: Profile) =>
  !esRolBasico(p.rol) &&
  !["responsable", "almacen", "rh_documentos", "produccion", "supervisor_bbva", "pendiente"].includes(p.rol) &&
  !(p.rol === "responsable" && bbva(p));
const esBbvaAcotado = (p: Profile) => p.rol === "responsable" && bbva(p);
const veOperacion = (p: Profile) => (veFinanzasCompleto(p) || p.rol === "responsable" || p.rol === "almacen") && !esBbvaAcotado(p);

const veInventario = (p: Profile) => veOperacion(p) || modulo("inventario")(p);
const veOrdenes = (p: Profile) => esAdmin(p) || ["almacen", "corporativo", "direccion", "empresa"].includes(p.rol) || (p.modulos ?? []).includes("compras");
// Herramienta y equipo (17-oct-2026): almacén la administra; los supervisores
// y responsables la piden para sus obras.
// Clientes: los mismos roles que leen `clientes` (clientes_select) y quien cotiza.
const veClientes = (p: Profile) =>
  veOrdenes(p) || p.rol === "produccion" || (p.modulos ?? []).some((m) => m === "cotizador" || m === "legal");
const veHerramienta = (p: Profile) =>
  esAdmin(p) || ["almacen", "corporativo", "empresa", "direccion", "responsable", "supervisor", "administrativo", "directivo"].includes(p.rol) || (p.modulos ?? []).includes("herramienta");
const veSalidas = (p: Profile) => ["admin", "corporativo", "direccion", "almacen", "produccion"].includes(p.rol) || (p.modulos ?? []).some((m) => m === "seguridad" || m === "monitoreo");
// Permiso por persona sin importar el rol (Fernanda, responsable, con el taller
// de carpintería: 24-nov-2026).
const veProduccion = (p: Profile) => p.rol === "produccion" || esAdmin(p) || conPermiso("produccion")(p);
// Logística (9-nov-2026): la ve toda la organización (choferes y supervisores reportan averías).
const veLogistica = (p: Profile) => p.rol !== "pendiente";

/** Los 7 grupos de la barra superior (21-oct-2026, Excel "Acumulado deber
 * ser" de Mario: "toda la lógica de ventanas, menús y orden del sistema").
 * Agrupan por proceso, no por departamento; máximo 7 opciones por menú. */
export const GRUPOS_MENU: { clave: GrupoMenu; titulo: string }[] = [
  // Acomodo de Laura (7-dic-2026): el flujo de la operación —vender →
  // ejecutar → comprar → producir y entregar → pagar y cobrar → registrar—
  // y luego lo que usan todos. Cada pantalla vive en un solo menú.
  { clave: "mi_dia", titulo: "Mi día" },
  { clave: "comercial", titulo: "Comercial" },
  { clave: "operacion", titulo: "Operación" },
  { clave: "compras_almacen", titulo: "Compras y almacén" },
  { clave: "planta", titulo: "Producción y logística" },
  { clave: "finanzas", titulo: "Finanzas" },
  { clave: "contabilidad", titulo: "Contabilidad" },
  { clave: "direccion", titulo: "Dirección" },
  { clave: "nomina", titulo: "Recursos humanos" },
  { clave: "administracion", titulo: "Administración" },
];

/** Los 22 menús del deber ser (más Seguridad y monitoreo, 20-nov-2026), cada uno en su grupo. `area` liga el menú con
 * el departamento del organigrama (KPIs) y con los tableros de tareas. El
 * menú, el inicio, la guía y la barra de la sección usan esta misma lista;
 * un menú sin opciones (Presupuestos, Fletes) no se pinta hasta que tenga. */
export const SECCIONES: SeccionMenu[] = [
  {
    clave: "mi_dia",
    grupo: "mi_dia",
    titulo: "Mi día",
    proposito: "Lo de cada persona: pendientes, tareas, checador, comedor y perfil.",
    entradas: [
      { ruta: "/", etiqueta: "Inicio", descripcion: "mis pendientes y alertas del día según mi puesto", uso: "Lo primero al entrar: lo que te toca hoy y las alertas con liga directa al problema.", visible: (p) => p.rol !== "pendiente", personal: true },
      { ruta: "/tareas", etiqueta: "Mis tareas", descripcion: "una sola lista de actividades, con filtro por área", uso: "Para asignar y dar seguimiento a pendientes por equipo.", visible: (p) => p.rol !== "pendiente" },
      { ruta: "/finanzas/por-autorizar", etiqueta: "Bandeja de aprobaciones", descripcion: "OC del backoffice, requisiciones y Excel que esperan autorización", uso: "Autoriza o rechaza; al programar el pago también se autoriza. Resumen y lista en la misma pantalla.", visible: (p) => p.rol === "direccion" || esAdmin(p), modulo: "conciliacion" },
      { ruta: "/checador", etiqueta: "Checador", descripcion: "entrada, comida y salida con foto y ubicación", uso: "Cada día al llegar, al salir a comer y al terminar. Funciona sin señal y sincroniza después.", visible: () => true , personal: true },
      { ruta: "/comedor", etiqueta: "Comedor", descripcion: "pide tu comida del día; se descuenta de tu nómina", uso: "Antes de la hora límite eliges tus platillos; la cocina entrega y el descuento sale en tu nómina. Cocina, RH y quien lleva la caja ven sus pestañas aquí mismo.", visible: (p) => p.rol !== "pendiente", modulo: "comedor" },
      { ruta: "/vacaciones", etiqueta: "Mis vacaciones", descripcion: "saldo de ley, pedir vacaciones o permiso y ver el estado", uso: "Ve cuántos días te tocan este año, pide tus vacaciones o un permiso y RH lo autoriza; el día anterior te llega el recordatorio.", visible: (p) => p.rol !== "pendiente", modulo: "rh" },
      { ruta: "/personaje", etiqueta: "Mi perfil", descripcion: "personaje, credencial QR, crédito y mis documentos", uso: "Tómate la foto de frente para crear tu personaje; cada tarea terminada y cada día que checas te da experiencia. También ves a tu equipo.", visible: (p) => p.rol !== "pendiente" , personal: true },
    ],
  },
  {
    clave: "tablero",
    grupo: "direccion",
    area: "finanzas",
    titulo: "Tablero",
    // Dirección solo reportes (Mario, 23-oct-2026): la bandeja de aprobaciones
    // (OC por autorizar) vive en Contabilidad.
    proposito: "Cómo va el grupo: reportes para interpretar la información del sistema.",
    entradas: [
      { ruta: "/dashboard", etiqueta: "Resumen del grupo", descripcion: "KPIs, carga por empresa y saldos", uso: "Vista general para dirección; de aquí salen los reportes de Clavicón y saldos.", visible: veFinanzasCompleto , modulo: "conciliacion" },
      { ruta: "/finanzas/obras", etiqueta: "Seguimiento de obras", descripcion: "liga al reporte oficial de avance físico-financiero", uso: "Lleva a Finanzas › Presupuestos › Avance físico-financiero: contrato, avance, estimado y cobrado contra presupuesto, gastado y pagado de cada obra.", visible: (p) => p.rol === "direccion" || esAdmin(p), modulo: "proyectos" },
      { ruta: "/finanzas/cobranza?vista=cartera", etiqueta: "Cobranza", descripcion: "liga a Finanzas › Por cobrar: cartera por antigüedad", uso: "Lleva a la cartera de Finanzas › Por cobrar; la pantalla vive allá.", visible: (p) => p.rol === "direccion" || esAdmin(p), modulo: "conciliacion" },
      { ruta: "/direccion/reportes-areas", etiqueta: "Reportes de las áreas", descripcion: "finanzas, contabilidad, comercial, operación, compras, mantenimiento, producción y legal con semáforos y presentación", uso: "Solo el director general: el mismo molde del reporte de RH para cada área (indicadores con liga a su origen, qué atender, resumen, presentación PDF e histórico). Primera versión, para pulirla área por área.", visible: esAdmin },
    ],
  },
  {
    clave: "analisis",
    grupo: "direccion",
    area: "finanzas",
    titulo: "Análisis",
    proposito: "Resultados y reportes para decidir.",
    entradas: [
      { ruta: "/reportes", etiqueta: "Reportes", descripcion: "reportes a la medida", uso: "Consultas puntuales que no caben en las pantallas normales.", visible: veFinanzasCompleto , modulo: "conciliacion" },
    ],
  },
  {
    clave: "gobierno",
    grupo: "direccion",
    titulo: "Gobierno",
    proposito: "Socios, indicadores por área y comunicación de dirección.",
    entradas: [
      { ruta: "/socio", etiqueta: "Vista de socio", descripcion: "lo que consulta cada socio", uso: "Organizaciones, empresas y sus indicadores, como los ve cada socio.", visible: esAdmin },
      { ruta: "/organigrama/configurar", etiqueta: "Indicadores por área", descripcion: "qué indicadores y umbrales lleva cada área", uso: "Solo dirección: elige los puntos de color de cada área del organigrama.", visible: esAdmin },
      { ruta: "/admin/mensaje-semana", etiqueta: "Mensaje de la semana", descripcion: "tu agradecimiento al equipo, sábados 1 p. m.", uso: "Solo el director general: elige o escribe la frase, pruébala contigo y queda programada para el sábado.", visible: esAdmin },
    ],
  },
  {
    clave: "ventas",
    grupo: "comercial",
    area: "compras",
    titulo: "Ventas",
    proposito: "Cotizar, vender y dar seguimiento a clientes.",
    entradas: [
      { ruta: "/ventas/crm", etiqueta: "CRM", descripcion: "WhatsApp y redes: contactos, cotización automática y seguimiento", uso: "Pega lo que escribió el cliente; el sistema arma la cotización con los productos de la empresa, la revisas y la mandas por WhatsApp; ganada, se vuelve orden de venta.", visible: (p) => veOrdenes(p) || p.rol === "produccion" || (p.modulos ?? []).includes("cotizador"), modulo: "inventario" },
      { ruta: "/cotizador", etiqueta: "Cotizaciones", descripcion: "cotizaciones a clientes de cualquier empresa", uso: "Cotiza con los productos de la empresa y los clientes registrados; el margen solo lo ves tú; aceptada, se convierte en orden de venta.", visible: (p) => veOrdenes(p) || p.rol === "produccion" || (p.modulos ?? []).includes("cotizador"), modulo: "inventario" },
      { ruta: "/obras/contratos", etiqueta: "Contratos de obra", descripcion: "tipo, cliente, monto, IVA, anticipo, retención y convenios de cada obra", uso: "La ficha del contrato de cada obra: de ahí sale lo contratado del avance físico-financiero. Captura el contrato y sus convenios o ampliaciones.", visible: (p) => p.rol === "direccion" || p.rol === "empresa" || esAdmin(p), modulo: "proyectos" },
      { ruta: "/ordenes?tipo=OV", etiqueta: "Órdenes de venta", descripcion: "folio IA-OV: venta a cliente", uso: "Captura cliente y partidas; almacén surte la salida contra la OV.", visible: veOrdenes, modulo: "inventario" },
      { ruta: "/legal?tab=credito", etiqueta: "Crédito a clientes", descripcion: "línea, días de crédito y contrato por cliente", uso: "Dirección autoriza la línea de crédito del cliente y se genera el contrato de los abogados.", visible: (p) => esAdmin(p) || p.rol === "direccion" || (p.modulos ?? []).includes("legal"), modulo: "legal" },
      { ruta: "/catalogos/clientes", etiqueta: "Clientes", descripcion: "datos fiscales y de contacto", uso: "Alta y corrección de clientes; salen en el cotizador, las OV, el punto de venta, el CRM y crédito. Si ya se usó, se desactiva en vez de borrarse.", visible: veClientes, modulo: "inventario" },
      { ruta: "/punto-venta", etiqueta: "Punto de venta (mostrador)", descripcion: "mostrador de ferretería: cobra con código de barras, caja y despacho", uso: "Escanea los productos, cobra (efectivo, tarjeta, transferencia o crédito), imprime el ticket y despacha al escanear el ticket.", visible: (p) => esAdmin(p) || p.rol === "almacen" || p.rol === "corporativo" || (p.modulos ?? []).includes("punto_venta"), modulo: "punto_venta" },
    ],
  },
  {
    clave: "cobranza",
    grupo: "finanzas",
    area: "finanzas",
    titulo: "Por cobrar",
    proposito: "Cartera de clientes y cuadre entre empresas.",
    entradas: [
      { ruta: "/finanzas/cobranza", etiqueta: "Cuentas por cobrar", descripcion: "cartera por antigüedad, cobros, agenda de cobranza y cuadre entre empresas", uso: "Facturas PPD del SAT y estimaciones con su retenido; registra el depósito y se aplica a lo más vencido; gestiones con promesa de pago.", visible: (p) => esFinanzas(p) || p.rol === "empresa", modulo: "conciliacion" },
    ],
  },
  {
    clave: "compras",
    grupo: "compras_almacen",
    area: "compras",
    titulo: "Compras",
    proposito: "Órdenes de compra y servicio, proveedores y su avance.",
    entradas: [
      { ruta: "/ordenes", etiqueta: "Órdenes de compra y servicio", descripcion: "una sola lista y un solo consecutivo", uso: "Material (OC) y servicios o subcontratos (OS) juntos, con filtro por tipo y un solo Excel; dirección las autoriza y se programa el pago. La OS no entra a inventario.", visible: veOrdenes, modulo: "inventario" },
      { ruta: "/compras/catalogo", etiqueta: "Proveedores y costos", descripcion: "alta, precios de lista e histórico de costos", uso: "Da de alta proveedores y lo que te venden con su precio s/IVA; ve cuánto les has pagado por cada cosa y compara precios entre proveedores.", visible: veOrdenes, modulo: "inventario" },
      { ruta: "/inventario/match", etiqueta: "Match con OC/OV", descripcion: "avance de recepción y embarque por orden y partida", uso: "Qué falta por recibir o embarcar de cada orden; lo que el proveedor aún debe.", visible: veInventario , modulo: "inventario" },
    ],
  },
  {
    clave: "almacen",
    grupo: "compras_almacen",
    area: "almacen",
    titulo: "Almacén",
    proposito: "Recibir, entregar, existencias y herramienta.",
    entradas: [
      { ruta: "/inventario/por-recibir", etiqueta: "Por recibir", descripcion: "OC ya pagadas que faltan de confirmar, en bodega u obra", uso: "Tesorería pagó; almacén u obra confirma qué llegó y cuánto, partida por partida.", visible: veInventario, modulo: "inventario" },
      { ruta: "/inventario", etiqueta: "Entradas y salidas", descripcion: "entradas y salidas contra las partidas de la OC/OV", uso: "Al recibir material: elige la OC, marca las partidas que llegaron y guarda; sale el comprobante con QR.", visible: veInventario , modulo: "inventario" },
      { ruta: "/inventario/existencias", etiqueta: "Existencias y conteo", descripcion: "lo que hay en cada almacén", uso: "Para consultar stock antes de pedir o de prometer entrega.", visible: veInventario , modulo: "inventario", niveles: [{ etiqueta: "Existencias", ruta: "/inventario/existencias" }, { etiqueta: "Tablero del conteo (en vivo)", ruta: "/almacen/conteo-tablero", visible: (p) => ["admin", "corporativo", "direccion", "almacen"].includes(p.rol) }, { etiqueta: "Resumen de inventario", ruta: "/inventario/resumen" }] },
      { ruta: "/inventario/conteo", etiqueta: "Conteo de inventario", descripcion: "cuenta y registra los ítems que tienes a la vista; cada uno recibe su etiqueta QR", uso: "El día del conteo: elige la empresa dueña del inventario, captura cada ítem con cantidad, unidad y ubicación, e imprime las etiquetas QR. Queda registrado quién contó qué y cuándo.", visible: (p) => p.rol !== "pendiente" },
      { ruta: "/inventario/remisiones", etiqueta: "Remisiones de almacén", descripcion: "entregas de almacén con QR", uso: "Consultar, reimprimir y confirmar entregas escaneando el QR.", visible: veInventario , modulo: "inventario" },
      { ruta: "/almacen/herramienta", etiqueta: "Herramienta y equipo", descripcion: "piezas con folio, solicitudes de obra y resguardos", uso: "El supervisor pide para su obra; almacén surte con las piezas (folio y etiqueta), imprime el resguardo para firma y recibe de regreso.", visible: veHerramienta, modulo: "inventario" },
    ],
  },
  {
    clave: "tesoreria",
    grupo: "finanzas",
    area: "finanzas",
    titulo: "Tesorería",
    proposito: "Bancos, pagos del día, efectivo y préstamos entre empresas.",
    entradas: [
      { ruta: "/finanzas/tesoreria", etiqueta: "Pagos de hoy", descripcion: "semáforo por empresa y pagos del día con datos bancarios", uso: "Tesorería paga lo que dirección programó: saldo del banco contra lo pendiente de hoy, CLABE a la mano y marca pagado.", visible: esFinanzas, modulo: "conciliacion" },
      { ruta: "/finanzas/pagos", etiqueta: "Programación de pagos", descripcion: "calendario de pagos por empresa y resumen de lo programado contra lo pagado por fecha", uso: "Para programar y dar seguimiento a los pagos de la semana, y ver por día cuánto de lo programado ya se pagó en todas las empresas.", visible: esFinanzas , modulo: "conciliacion" },
      { ruta: "/finanzas/saldos", etiqueta: "Bancos y saldos", descripcion: "inicio y cierre por empresa, sin detalle", uso: "El resumen rápido para finanzas antes de programar pagos.", visible: esFinanzas , modulo: "conciliacion" },
      { ruta: "/saldos", etiqueta: "Saldos diarios por cuenta", descripcion: "corte por cuenta bancaria", uso: "Saldo de inicio y cierre de cada cuenta por día.", visible: esFinanzas , modulo: "conciliacion" },
      { ruta: "/movimientos", etiqueta: "Conciliación bancaria", descripcion: "movimientos bancarios conciliados contra CFDI", uso: "Para revisar lo ambiguo, duplicado o sin factura después de cargar un estado de cuenta.", visible: veFinanzasCompleto , modulo: "conciliacion" },
      { ruta: "/finanzas/efectivo", etiqueta: "Efectivo", descripcion: "OC que se pagan en efectivo: proveedor, monto y orden", uso: "Elige una o varias, confirma el pago y sube un solo comprobante para todas. Con permiso de caja (Jaime) solo se consulta.", visible: (p) => p.rol === "direccion" || esAdmin(p) || conPermiso("caja")(p), modulo: "conciliacion" },
      { ruta: "/prestamos-intercompania", etiqueta: "Préstamos entre empresas", descripcion: "movimientos intercompañía", uso: "Cuando una empresa del grupo le presta a otra: queda registrado de los dos lados.", visible: veFinanzasCompleto , modulo: "conciliacion" },
    ],
  },
  {
    clave: "cuentas_pagar",
    grupo: "finanzas",
    area: "finanzas",
    titulo: "Cuentas por pagar",
    proposito: "Lo que se debe a proveedores, gastos y el historial de pagos.",
    entradas: [
      { ruta: "/finanzas/proveedores", etiqueta: "Saldos por proveedor", descripcion: "saldo por proveedor y por empresa, con su línea de crédito", uso: "El primer candado al revisar OC: cuánto se le debe a cada proveedor y cuánta línea de crédito le queda.", visible: esFinanzas , modulo: "conciliacion" },
      { ruta: "/finanzas/lineas-credito", etiqueta: "Líneas de crédito de proveedores", descripcion: "monto, días y vencimiento por proveedor", uso: "Solo dirección: captura la línea de crédito de cada proveedor y su fecha de vencimiento; de ahí sale el semáforo de cuentas por pagar.", visible: (p) => p.rol === "direccion" || esAdmin(p), modulo: "conciliacion" },
      { ruta: "/gastos", etiqueta: "Comprobación de gastos", descripcion: "caja chica y gastos de obra con factura o nota", uso: "El supervisor sube el comprobante con monto y obra; finanzas recibe el aviso y lo aprueba.", visible: (p) => ["supervisor", "responsable", "directivo", "administrativo", "corporativo", "direccion", "empresa", "admin"].includes(p.rol) , modulo: "conciliacion" },
      { ruta: "/finanzas/deuda", etiqueta: "Deuda financiera", descripcion: "préstamos de bancos, arrendadoras y particulares por empresa", uso: "Sube los préstamos (uno por uno o desde Excel), registra sus pagos y ve saldo, próximos pagos, vencidos y la tabla de amortización.", visible: (p) => p.rol === "direccion" || esAdmin(p) || conPermiso("tesoreria")(p) || conPermiso("contabilidad")(p), modulo: "conciliacion" },
      { ruta: "/finanzas/historial-pagos", etiqueta: "Base de OC y pagos", descripcion: "OC, proveedor, fecha, estatus, detalle y comprobante de cualquier día o semana", uso: "Para consultar en el pasado: qué se pagó, a quién, con qué comprobante; por día, semana o mes, y descargar a Excel.", visible: esFinanzas, modulo: "conciliacion" },
    ],
  },
  {
    clave: "presupuestos",
    grupo: "finanzas",
    area: "finanzas",
    titulo: "Presupuestos",
    proposito: "Presupuesto anual, por obra y contra real.",
    entradas: [
      { ruta: "/finanzas/avance-financiero", etiqueta: "Avance físico-financiero", descripcion: "el reporte oficial de obras: contrato, avance, estimado y cobrado contra presupuesto, gastado y pagado, sin o con IVA", uso: "Ficha del contrato de cada obra (tipo, cliente, monto, convenios, facturas ligadas y avance por concepto); lo gastado (OC, OS y mano de obra) y lo pagado salen solos. Dos semáforos: cobro (estimado contra físico) y gasto (gastado contra físico).", visible: (p) => p.rol === "direccion" || p.rol === "empresa" || esAdmin(p), modulo: "proyectos" },
    ],
  },
  {
    clave: "contabilidad",
    grupo: "contabilidad",
    area: "contabilidad",
    titulo: "Contabilidad",
    proposito: "Carga de archivos, pendientes, datos fiscales y SAT.",
    entradas: [
      { ruta: "/carga", etiqueta: "Carga de archivos", descripcion: "estados de cuenta, CFDI y catálogo OC/OV", uso: "Cada corte: sube el PDF del banco y el zip de CFDI; el catálogo OC/OV se trae del backoffice.", visible: veFinanzasCompleto , modulo: "conciliacion" },
      { ruta: "/pendientes", etiqueta: "Pendientes", descripcion: "concentrado por proveedor", uso: "Qué falta pagar o facturar, agrupado por proveedor.", visible: veFinanzasCompleto , modulo: "conciliacion" },
      { ruta: "/perfil-fiscal", etiqueta: "Perfil fiscal", descripcion: "datos fiscales y legales de cada empresa", uso: "Razón social, RFC, representante legal y domicilio que salen en contratos y documentos.", visible: veFinanzasCompleto , modulo: "conciliacion" },
      { ruta: "/contabilidad/remisiones", etiqueta: "Remisiones por facturar", descripcion: "remisiones de almacén y planta de todas las empresas, listas para facturar", uso: "Cada remisión de salida llega aquí con su folio REM; al entregarse te avisa. Un clic: Facturada (con el CFDI del SAT o el folio) o No lleva factura.", visible: (p) => esAdmin(p) || esContabilidad(p) || p.rol === "corporativo" || p.rol === "direccion", modulo: "conciliacion" },
      { ruta: "/contabilidad/facturacion", etiqueta: "Facturación (factura.com)", descripcion: "conecta cada empresa con factura.com y factura las órdenes de venta con un clic", uso: "Captura una vez las llaves de la API y la serie; después cada OV se timbra con un clic (también desde Órdenes). PDF, XML, reenviar y cancelar.", visible: (p) => esAdmin(p) || esContabilidad(p) || p.rol === "corporativo" || p.rol === "direccion", modulo: "conciliacion" },
      { ruta: "/contabilidad/efirmas-sat", etiqueta: "e.firma del SAT", descripcion: "e.firma de cada empresa para bajar los CFDI del SAT", uso: "Sube el .cer, el .key y la contraseña de cada empresa una vez; con eso la descarga masiva del SAT corre sola. Avisa cuando una e.firma está por vencer.", visible: (p) => esAdmin(p) || esContabilidad(p), modulo: "conciliacion" },
      { ruta: "/finanzas/seguro-social-obras", etiqueta: "Seguro social de obras", descripcion: "contabilidad captura el seguro social del costeo de cada obra", uso: "Cuando dirección asigna personal a una obra: calcula el seguro social y captúralo.", visible: (p) => p.rol === "corporativo" || p.rol === "admin", modulo: "conciliacion" },
    ],
  },
  {
    clave: "obras",
    grupo: "operacion",
    area: "operacion",
    titulo: "Obras",
    proposito: "Ficha de obra, planos, precios unitarios, requisiciones, avance y estimaciones.",
    entradas: [
      { ruta: "/proyectos", etiqueta: "Ficha de obra y planos", descripcion: "obras y proyectos con sus planos y avance", uso: "Para ver o registrar una obra, su responsable y sus archivos.", visible: (p) => veOperacion(p) || modulo("proyectos")(p) || conPermiso("proyectos")(p), modulo: "proyectos" },
      { ruta: "/precios", etiqueta: "Precios unitarios y conceptos", descripcion: "análisis de precio unitario y catálogo de insumos", uso: "Para cotizar: arma el análisis, almacén pone precios, dirección autoriza y se publica.", visible: (p) => veOperacion(p) || modulo("precios")(p) },
      { ruta: "/requisiciones", etiqueta: "Requisiciones", descripcion: "solicitudes de material por obra", uso: "El responsable pide; compras resuelve renglón por renglón.", visible: (p) => veOperacion(p) || modulo("requisiciones")(p) || modulo("proyectos")(p) || conPermiso("requisiciones")(p) || conPermiso("proyectos")(p) },
      { ruta: "/obras/avance", etiqueta: "Avance físico", descripcion: "lo ejecutado de cada concepto del catálogo del cliente, ponderado por importe", uso: "Captura la cantidad ejecutada de cada concepto; el % físico de la obra pesa cada concepto por su importe y es el que usa el avance físico-financiero.", visible: (p) => p.rol === "direccion" || p.rol === "empresa" || esAdmin(p), modulo: "proyectos" },
      { ruta: "/obras/estimaciones", etiqueta: "Estimaciones", descripcion: "facturas y estimaciones de cada obra con su IVA real, cobrado y por estimar", uso: "Liga a cada obra sus facturas del SAT (estimación, anticipo o factura) o registra una estimación sin CFDI; de ahí sale lo estimado y lo cobrado del avance físico-financiero.", visible: (p) => p.rol === "direccion" || p.rol === "empresa" || esAdmin(p), modulo: "proyectos" },
    ],
  },
  {
    clave: "produccion",
    grupo: "planta",
    area: "operacion",
    titulo: "Producción",
    proposito: "Las plantas: Clavicón, Balken y carpintería.",
    entradas: [
      { ruta: "/produccion/clavicon", etiqueta: "Clavicón", descripcion: "mallas y clavos: lotes, órdenes y calendario de máquinas", uso: "Registra materia prima, programa la producción y genera remisiones al cliente.", visible: veProduccion },
      { ruta: "/produccion/balken", etiqueta: "Balken", descripcion: "vigueta y bovedilla, con despiece para cotizar", uso: "Cotiza losas por despiece y controla la producción.", visible: veProduccion },
      { ruta: "/produccion/carpinteria", etiqueta: "Carpintería", descripcion: "taller de carpintería", uso: "Órdenes de producción y remisiones del taller.", visible: veProduccion },
      { ruta: "/produccion/remisiones", etiqueta: "Remisiones de planta", descripcion: "remisiones de salida de producto terminado de todas las empresas", uso: "Elige la empresa y genera la remisión de salida (folio REM, membrete y QR); para Balken también el despiece de vigueta y bovedilla.", visible: (p) => veProduccion(p) || ["almacen", "direccion", "corporativo"].includes(p.rol) },
      { ruta: "/clavicon", etiqueta: "Panorama Clavicón", descripcion: "calendario de procesos y reporte oficial", uso: "Solo dirección: el estado completo de la planta en un documento.", visible: esAdmin },
    ],
  },
  {
    clave: "seguridad",
    grupo: "planta",
    area: "operacion",
    titulo: "Seguridad y monitoreo",
    proposito: "Caseta: qué sale y si cuadra con la remisión.",
    entradas: [
      { ruta: "/seguridad/salidas", etiqueta: "Control de salidas (caseta)", descripcion: "escanea el QR de la remisión, cuenta lo que sale y regístralo", uso: "Cada vez que sale material: escanea el QR de la remisión, cuenta las piezas y registra la salida; una diferencia se avisa a monitoreo.", visible: (p) => veSalidas(p) },
      { ruta: "/seguridad/monitor", etiqueta: "Monitor de salidas", descripcion: "remisiones de salida de todas las empresas y su verificación en caseta", uso: "Qué salió, de qué empresa, si la caseta ya lo verificó y dónde hubo diferencias.", visible: (p) => veSalidas(p) },
    ],
  },
  {
    clave: "fletes",
    grupo: "planta",
    area: "logistica",
    titulo: "Logística",
    proposito: "Unidades, calendario de reservas y averías.",
    entradas: [
      { ruta: "/logistica", etiqueta: "Calendario de reservas", descripcion: "semana por unidad: qué sale, a dónde y con quién", uso: "Reserva una unidad para un viaje u obra; cuando se conecte el API del sistema de reservas, entran solas.", visible: veLogistica, modulo: "logistica" },
      { ruta: "/logistica?tab=unidades", etiqueta: "Unidades", descripcion: "la flotilla por empresa con folio, placas y chofer", uso: "Da de alta cada unidad una vez; el semáforo dice si tiene averías abiertas o está en taller.", visible: veLogistica, modulo: "logistica" },
      { ruta: "/logistica?tab=averias", etiqueta: "Averías", descripcion: "reporta y atiende fallas de las unidades", uso: "Cualquiera reporta una avería (una grave manda la unidad al taller); logística la atiende y registra la reparación.", visible: veLogistica, modulo: "logistica" },
      { ruta: "/logistica?tab=tablero", etiqueta: "Tablero de volteo", descripcion: "inversión, ingresos, egresos, utilidad y recuperación de los camiones de volteo", uso: "El dashboard del volteo: por mes o semana, clientes, materiales y egresos por tipo; cuánto falta para recuperar la inversión; Excel.", visible: veLogistica, modulo: "logistica" },
      { ruta: "/logistica?tab=viajes", etiqueta: "Viajes de volteo", descripcion: "cada viaje de los camiones: cliente u obra, trayecto, material, m³, precio, cobro, km y manifiesto de residuos", uso: "Registra cada salida de volteo (el chofer de la unidad también puede); marca cobrado; imprime la bitácora de la unidad o el manifiesto de residuos; Excel.", visible: veLogistica, modulo: "logistica" },
      { ruta: "/logistica?tab=gastos", etiqueta: "Gastos por unidad", descripcion: "diésel, mantenimiento, llantas, casetas, seguro y verificación por camión", uso: "Captura cada gasto con litros y odómetro cuando es combustible; sale el rendimiento km/l.", visible: veLogistica, modulo: "logistica" },
      { ruta: "/logistica?tab=resumen", etiqueta: "Resumen por unidad", descripcion: "ingresos vs gastos, utilidad, por cobrar, km y km/l de cada camión por mes", uso: "Qué deja cada unidad al mes y qué falta por cobrar; gráfica de los últimos 12 meses.", visible: veLogistica, modulo: "logistica" },
    ],
  },
  {
    clave: "mantenimiento_bbva",
    grupo: "operacion",
    area: "mantenimiento",
    titulo: "Mantenimiento BBVA",
    proposito: "El contrato de CSC con BBVA: folios, control y equilibrio.",
    entradas: [
      { ruta: "/mantenimiento/bbva", etiqueta: "Control BBVA", descripcion: "folios, estatus por paso y conciliación", uso: "Seguimiento de cada folio desde que se abre hasta que se cobra.", visible: (p) => esFinanzas(p) || bbva(p) },
      { ruta: "/bbva/folios", etiqueta: "Folios", descripcion: "semáforo de atención de las cuadrillas", uso: "Qué folios están por vencer o sin atender hoy.", visible: (p) => p.rol === "supervisor_bbva" || esFinanzas(p) || bbva(p) || modulo("bbva")(p) },
      { ruta: "/bbva/equilibrio", etiqueta: "Punto de equilibrio", descripcion: "gasto del equipo contra folios cobrados", uso: "Para saber si la operación BBVA se paga sola en el mes.", visible: (p) => esFinanzas(p) || esRh(p) || bbva(p) },
    ],
  },
  {
    clave: "rh",
    grupo: "nomina",
    area: "rh",
    titulo: "Recursos humanos",
    proposito: "Expedientes, asistencia, EPP y accesos al sistema.",
    entradas: [
      { ruta: "/tareas/area/rh", etiqueta: "Tablero de RH", descripcion: "actividades del equipo de recursos humanos", uso: "El tablero de tareas de RH (RH · Actividades): lo que asigna RH, quién lo tiene y qué está vencido. De ahí se organiza lo demás.", visible: (p) => esRh(p) || p.rol === "rh_documentos" || esAdmin(p), modulo: "rh" },
      {
        ruta: "/rh",
        etiqueta: "Recursos humanos",
        descripcion: "indicadores, personal, operación, vacantes y accesos",
        uso: "Entra a los indicadores; de ahí el flujo de personal (contrato, expediente, alta), checador, asignaciones y accesos.",
        visible: (p) => esRh(p) || p.rol === "rh_documentos" || esAdmin(p) || consultaExpedientes(p),
        modulo: "rh",
        niveles: [
          {
            etiqueta: "Indicadores",
            ruta: "/rh?tab=kpi_checador",
            visible: (p) => esRhDirectivo(p),
            hijos: [
              { etiqueta: "Asistencias y retardos", ruta: "/rh?tab=kpi_checador" },
              { etiqueta: "Vacantes y rotación", ruta: "/rh?tab=kpi_vacantes" },
              { etiqueta: "Cumplimiento de actividades", ruta: "/rh?tab=kpi_actividades" },
            ],
          },
          {
            etiqueta: "Personal",
            ruta: "/rh?tab=contrataciones",
            hijos: [
              { etiqueta: "1. Contrataciones", ruta: "/rh?tab=contrataciones", visible: (p) => p.rol !== "rh_documentos" && !soloConsultaExpedientes(p) },
              { etiqueta: "2. Documentos / Expediente", ruta: "/rh?tab=documentos" },
              { etiqueta: "3. Personal", ruta: "/rh?tab=personal", visible: (p) => p.rol !== "rh_documentos" && !soloConsultaExpedientes(p) },
            ],
          },
          {
            etiqueta: "Operación",
            ruta: "/rh?tab=checador",
            visible: (p) => p.rol !== "rh_documentos" && !soloConsultaExpedientes(p),
            hijos: [
              {
                etiqueta: "4. Checador",
                ruta: "/rh?tab=checador",
                hijos: [
                  { etiqueta: "Marcas", ruta: "/rh?tab=checador&sub=marcas" },
                  { etiqueta: "Sitios", ruta: "/rh?tab=checador&sub=sitios" },
                  { etiqueta: "Jornadas", ruta: "/rh?tab=checador&sub=jornadas" },
                ],
              },
              { etiqueta: "5. Asignaciones diarias", ruta: "/rh?tab=asignaciones" },
            ],
          },
          {
            etiqueta: "Vacantes y actividades",
            ruta: "/rh?tab=actividades",
            visible: (p) => p.rol !== "rh_documentos" && !soloConsultaExpedientes(p),
            hijos: [
              { etiqueta: "Vacantes", ruta: "/rh?tab=vacantes", visible: (p) => esRhDirectivo(p) },
              { etiqueta: "Actividades", ruta: "/rh?tab=actividades" },
            ],
          },
          { etiqueta: "Accesos al sistema", ruta: "/rh?tab=accesos", visible: (p) => !soloConsultaExpedientes(p) },
        ],
      },
      { ruta: "/bbva/asistencia", etiqueta: "Asistencia de mi equipo", descripcion: "marcas del checador de tu gente", uso: "Para revisar quién llegó, a qué hora y desde dónde.", visible: (p) => p.rol === "supervisor" || p.rol === "directivo" || (p.modulos ?? []).includes("checador") || (bbva(p) && p.rol !== "rh") , modulo: "rh" },
      { ruta: "/rh/tiempos", etiqueta: "Tiempos y checador", descripcion: "por persona: faltas, retardos, horas activas contra su jornada y el día por día", uso: "El reporte de RH del checador: cuántos días vino cada quien, a qué hora entra y sale en promedio, cuántas horas trabaja contra su jornada, quién no marca salida; con detalle por día, impresión y Excel.", visible: (p) => esRh(p) || p.rol === "direccion" || esAdmin(p), modulo: "rh" },
      { ruta: "/rh/reporte-director", etiqueta: "Reporte para el director general", descripcion: "plantilla, asistencia, tareas, evaluaciones, nómina, EPP y accesos en una hoja", uso: "Solo director general: el estado completo de recursos humanos del periodo con lo que hay que atender, para imprimir o leer en el celular.", visible: esAdmin, modulo: "rh" },
      { ruta: "/vacaciones?tab=equipo", etiqueta: "Vacaciones y permisos", descripcion: "quién está fuera, quién sale y quién regresa; solicitudes por autorizar y saldos", uso: "RH autoriza solicitudes, registra vacaciones o permisos de cualquiera, ve el calendario de ausencias y el saldo de ley por persona. El jefe directo ve lo de su gente.", visible: (p) => esRh(p) || p.rol === "direccion" || p.rol === "supervisor" || p.rol === "responsable" || p.rol === "directivo" || esAdmin(p), modulo: "rh" },
      { ruta: "/epp/solicitar", etiqueta: "Solicitar EPP", descripcion: "casco, chaleco, botas… para tu gente", uso: "El supervisor o responsable de obra pide el equipo de protección de su gente; RH lo entrega de bodega o lo pide a compras y la persona firma su responsiva.", visible: (p) => ["supervisor", "responsable"].includes(p.rol) || esRh(p) || esAdmin(p), modulo: "rh" },
    ],
  },
  {
    clave: "nomina",
    grupo: "nomina",
    area: "rh",
    titulo: "Nómina",
    proposito: "Pagos de nómina, préstamos y descuentos a empleados.",
    entradas: [
      {
        ruta: "/financiamiento",
        etiqueta: "Préstamos y descuentos",
        descripcion: "estudio, líneas por trabajador y descuentos vía nómina",
        uso: "Estudio por antigüedad, asistencia, tareas, cuidado de herramienta e historial de pago; autoriza la línea de cada trabajador (sin intereses, topes de ley), registra préstamos y anticipos y aplica los descuentos de cada viernes.",
        visible: (p) => esAdmin(p) || p.rol === "direccion" || esRh(p),
        modulo: "rh",
      },
      { ruta: "/rh/evaluacion", etiqueta: "Evaluación de desempeño", descripcion: "formato por persona y periodo con las tareas cumplidas", uso: "Elige persona y periodo: el sistema trae tareas hechas, a tiempo y vencidas, cambios de fecha y asistencia; califica los criterios, escribe acuerdos, firma e imprime. El jefe directo evalúa a su gente.", visible: (p) => esRh(p) || p.rol === "direccion" || p.rol === "supervisor" || p.rol === "responsable" || p.rol === "directivo" || p.rol === "empresa" || esAdmin(p), modulo: "rh" },
      { ruta: "/rh/nomina-checador", etiqueta: "Nómina contra checador", descripcion: "la nómina semanal y quincenal del backoffice contra las marcas de cada quien", uso: "Por periodo, cada persona con su pago del backoffice, días checados, faltas, retardos y días sin salida. RH aprueba, ajusta (con nota) u observa; marca exentos a quien no checa y liga cada nombre con su expediente. Dirección programa a pago lo aprobado: un pago por empresa y forma de pago.", visible: (p) => esRh(p) || p.rol === "direccion" || esAdmin(p), modulo: "rh" },
      { ruta: "/horas-extra", etiqueta: "Horas extra", descripcion: "liberar por obra y persona, validar y resumen aparte de las horas regulares", uso: "El jefe directo, RH o dirección liberan días y horario (puede pasar de un día a otro) para personas elegidas; ellos marcan inicio y fin aparte del checador y quien liberó aprueba o ajusta. Solo lo aprobado cuenta; el resumen trae las horas extra separadas de las regulares.", visible: (p) => esRh(p) || ["direccion", "supervisor", "responsable", "directivo", "empresa"].includes(p.rol) || esAdmin(p), modulo: "rh" },
      { ruta: "/rh/agenda-pagos", etiqueta: "Agenda de pagos de nómina", descripcion: "calendario de pagos de nómina", uso: "Qué se paga cada semana y quincena.", visible: (p) => esRh(p) || esAdmin(p) , modulo: "rh" },
    ],
  },
  {
    clave: "mano_obra",
    grupo: "nomina",
    area: "rh",
    titulo: "Mano de obra",
    proposito: "Contratistas y destajos de obra.",
    entradas: [
      { ruta: "/mano-obra", etiqueta: "Listas de raya", descripcion: "captura de RH por obra y semana; autoriza dirección", uso: "RH captura la mano de obra de cada obra y semana (trabajador, partida, días, monto, forma de pago) y la envía; dirección la autoriza y queda programada a pago. Presupuesto por partida contra lo pagado. Lo autorizado aquí sustituye lo del backoffice para esa obra y semana.", visible: (p) => esRh(p) || ["direccion", "corporativo", "empresa"].includes(p.rol) || esAdmin(p), modulo: "rh" },
      { ruta: "/rh/mano-de-obra", etiqueta: "Pagos de mano de obra", descripcion: "nómina externa de las APIs de Grupo Loma", uso: "Costo de mano de obra por periodo y por obra.", visible: (p) => esRh(p) || esAdmin(p) , modulo: "rh" },
    ],
  },
  {
    clave: "legal",
    grupo: "administracion",
    area: "legal",
    titulo: "Legal y cumplimiento",
    proposito: "Asuntos, contratos, crédito a clientes y controles.",
    entradas: [
      {
        ruta: "/legal",
        etiqueta: "Asuntos y contratos",
        descripcion: "asuntos y juicios, crédito a clientes y contratos",
        uso: "Bitácora de cada asunto con su próxima actuación y documentos; el contrato de crédito de los abogados se llena solo cuando dirección autoriza el crédito del cliente.",
        visible: (p) => esAdmin(p) || p.rol === "direccion" || (p.modulos ?? []).includes("legal"),
        modulo: "legal",
        niveles: [
          { etiqueta: "Asuntos y juicios", ruta: "/legal?tab=asuntos", visible: (p) => esAdmin(p) || (p.modulos ?? []).includes("legal") },
          { etiqueta: "Crédito y contratos", ruta: "/legal?tab=credito" },
          { etiqueta: "Arrendamientos", ruta: "/legal?tab=arrendamientos", visible: (p) => esAdmin(p) || (p.modulos ?? []).includes("legal") },
          { etiqueta: "Datos legales de las empresas", ruta: "/legal?tab=empresa", visible: (p) => esAdmin(p) || (p.modulos ?? []).includes("legal") },
        ],
      },
      {
        ruta: "/cumplimiento",
        etiqueta: "Cumplimiento",
        descripcion: "normas, controles, incidencias e informe al comité",
        uso: "Vuelve cada norma nueva tareas con responsable; prueba los controles contra los datos del sistema (pagos, bancos, SAT, RH, almacén…) y dice qué casos fallan; informa incidencias con calma y arma el informe al comité en una página.",
        visible: (p) => esAdmin(p) || p.rol === "direccion" || (p.modulos ?? []).some((m) => m === "legal" || m === "cumplimiento"),
        modulo: "legal",
        niveles: [
          { etiqueta: "Cambios normativos", ruta: "/cumplimiento?tab=normas" },
          { etiqueta: "Revisar controles", ruta: "/cumplimiento?tab=controles" },
          { etiqueta: "Incidencias", ruta: "/cumplimiento?tab=incidencias" },
          { etiqueta: "Informe al comité", ruta: "/cumplimiento?tab=comite" },
          { etiqueta: "Flujos de control", ruta: "/cumplimiento?tab=flujos" },
        ],
      },
    ],
  },
  {
    clave: "catalogos",
    grupo: "administracion",
    area: "sistemas",
    titulo: "Catálogos",
    proposito: "Empresas, proveedores, items y clientes del grupo.",
    entradas: [
      { ruta: "/catalogos/empresas", etiqueta: "Empresas", descripcion: "razón social, RFC, domicilio y cuenta para depósito", uso: "Dirección da de alta y corrige las empresas del grupo con los datos que salen impresos en órdenes y cotizaciones; las que ya no operan se desactivan.", visible: (p) => esAdmin(p) || p.rol === "direccion", modulo: "inventario" },
      { ruta: "/compras/items", etiqueta: "Items", descripcion: "materiales, consumibles, herramienta y servicios sin proveedor", uso: "Da de alta cada item una vez (clave, unidad, categoría, IVA y precio de referencia s/IVA); sale en el buscador de órdenes y requisiciones y cada proveedor liga su precio.", visible: veOrdenes, modulo: "inventario" },
      { ruta: "/inventario/productos", etiqueta: "Productos por empresa", descripcion: "catálogo de productos por empresa", uso: "Corregir nombres, unidades y códigos de barras.", visible: veInventario , modulo: "inventario" },
      { ruta: "/catalogos/fusiones", etiqueta: "Duplicados y fusiones", descripcion: "items y artículos repetidos o parecidos; fusionarlos con su inventario", uso: "Revisa los grupos de nombres parecidos que detecta la base, elige cuál se conserva y fusiona los demás: inventario, conteos, requisiciones, ventas y precios de proveedor pasan al conservado; se puede deshacer.", visible: (p) => esAdmin(p) || ["almacen", "corporativo", "direccion"].includes(p.rol), modulo: "inventario" },
      { ruta: "/catalogos/fusion-obras", etiqueta: "Obras repetidas", descripcion: "obras que son la misma con otro nombre: fusionarlas con todo lo que tienen", uso: "Solo Laura (permiso por persona) y el director general. Elige cuál se conserva; órdenes, requisiciones, tableros, planos y contrato pasan a ella y el nombre viejo queda como alias. Se puede deshacer.", visible: (p) => esAdmin(p) || (p.modulos ?? []).includes("fusion_proyectos"), modulo: "proyectos" },
    ],
  },
  {
    clave: "configuracion",
    grupo: "administracion",
    area: "sistemas",
    titulo: "Configuración",
    proposito: "Usuarios y permisos, plan del sistema, respaldo y guía.",
    entradas: [
      { ruta: "/admin", etiqueta: "Usuarios y permisos", descripcion: "usuarios, roles, cuentas, reglas y proyectos", uso: "Solo el administrador: dar rol a una cuenta, altas de cuentas bancarias y reglas del motor.", visible: esAdmin , personal: true },
      { ruta: "/admin/plan-sistema", etiqueta: "Plan del sistema", descripcion: "las 100 opciones del deber ser: fase, responsable y avance", uso: "Para dar seguimiento al acomodo del sistema: qué ya funciona, qué falta crear o migrar del backoffice, quién lo lleva y para cuándo.", visible: (p) => esAdmin(p) || p.rol === "direccion" },
      { ruta: "/admin/respaldo-dropbox", etiqueta: "Respaldo en Dropbox", descripcion: "proyectos a cotizar, para leerlos desde Claude", uso: "Solo el director general: conecta tu Dropbox una vez y cada noche se copian proyectos, planos, precios unitarios y cotizaciones (CSV con su índice) para cotizar más rápido desde Claude.", visible: esAdmin },
      { ruta: "/admin/almacenamiento", etiqueta: "Almacenamiento", descripcion: "cuánto pesa cada carpeta y recomprimir lo ya guardado", uso: "Solo el director general: ver qué carpetas pesan más y recomprimir fotos y PDF escaneados que ya estaban guardados, sin moverlos de lugar.", visible: esAdmin },
      { ruta: "/guia", etiqueta: "Guía de uso", descripcion: "qué hace cada módulo y cuándo usarlo", uso: "Cuando alguien nuevo entra al sistema o no sabe a dónde ir.", visible: () => true , personal: true },
    ],
  },
];

/** Alcance de la organización de quien mira. `null` = todavía no cargó, y
 * entonces no se esconde nada por módulo (manda RLS, esto es comodidad). */
export interface AlcanceOrganizacion {
  esMaestra: boolean;
  modulos: ModuloClave[];
}

/** Secciones con solo las entradas visibles para este perfil; las
 * secciones vacías se omiten. Un perfil 'pendiente' no ve nada.
 *
 * Con `alcance`, una organización cliente ve únicamente las entradas de los
 * módulos que tiene abiertos, más las de su propia cuenta. Que un módulo sin
 * interruptor quede fuera es a propósito: es la misma regla de la base --
 * un módulo nuevo no se le abre a nadie hasta que alguien lo decida. */
export function seccionesPara(
  perfil: Profile | null | undefined,
  alcance?: AlcanceOrganizacion | null,
): SeccionMenu[] {
  if (!perfil || perfil.rol === "pendiente") return [];
  const acotar = !!alcance && !alcance.esMaestra;
  const nivelesVisibles = (niveles: NivelMenu[] | undefined): NivelMenu[] | undefined =>
    niveles
      ?.filter((n) => !n.visible || n.visible(perfil))
      .map((n) => ({ ...n, hijos: nivelesVisibles(n.hijos) }))
      .filter((n) => !n.hijos || n.hijos.length > 0);
  return SECCIONES.map((s) => ({
    ...s,
    entradas: s.entradas
      .filter((e) => e.visible(perfil) && (!acotar || e.personal === true || (!!e.modulo && alcance!.modulos.includes(e.modulo))))
      .map((e) => (e.niveles ? { ...e, niveles: nivelesVisibles(e.niveles) } : e)),
  }))
    // Roles del deber ser: esconde los menús que su puesto no usa (apagado
    // hasta que Mario valide las equivalencias; ver lib/rolesDeberSer.ts).
    .filter((s) => s.entradas.length > 0 && menuPermitido(perfil, s.clave));
}

/** Rutas de una entrada: la suya y las de sus niveles (una pantalla que solo
 * vive como pestaña de otra entrada pertenece a la misma sección). */
export function rutasDeEntrada(e: Pick<EntradaMenu, "ruta" | "niveles">): string[] {
  const salida = [e.ruta];
  const recorrer = (ns: NivelMenu[] | undefined) => {
    for (const n of ns ?? []) {
      salida.push(n.ruta);
      recorrer(n.hijos);
    }
  };
  recorrer(e.niveles);
  return [...new Set(salida.map((r) => r.split(/[?#]/)[0]))];
}

const empataRuta = (ruta: string, e: EntradaMenu) => rutasDeEntrada(e).some((r) => ruta === r || ruta.startsWith(`${r}/`));

/** Una entrada con filtro (?vista=, #ancla) es una liga a la pantalla de otro
 * menú: la pantalla pertenece al menú donde vive sin filtro. */
const esLiga = (e: EntradaMenu) => /[?#]/.test(e.ruta);

export function seccionDeRuta(ruta: string): SeccionMenu | undefined {
  const base = ruta.split(/[?#]/)[0];
  return (
    SECCIONES.find((s) => s.entradas.some((e) => !esLiga(e) && empataRuta(base, e))) ??
    SECCIONES.find((s) => s.entradas.some((e) => empataRuta(base, e)))
  );
}

/** ¿Esta ruta le toca a la organización de quien mira? Misma regla que
 * seccionesPara, para que el inicio no ofrezca mosaicos que el menú esconde.
 * Una ruta que no está en el catálogo se considera de plataforma: fuera para
 * una organización cliente. */
export function rutaPermitida(rutaConFiltro: string, alcance?: AlcanceOrganizacion | null): boolean {
  if (!alcance || alcance.esMaestra) return true;
  // Los atajos del tablero llevan filtro (?ver=…, #sección): se valida la ruta.
  const ruta = rutaConFiltro.split(/[?#]/)[0];
  const entrada = SECCIONES.flatMap((s) => s.entradas).find((e) => empataRuta(ruta, e));
  if (!entrada) return false;
  return entrada.personal === true || (!!entrada.modulo && alcance.modulos.includes(entrada.modulo));
}

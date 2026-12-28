import { Suspense, lazy } from "react";
import type { Profile } from "./types/database";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider, useAuth } from "./lib/auth";
import { Layout } from "./components/Layout";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { esContabilidad } from "./lib/puestos";

// Cada página en su propio chunk: nadie necesita el código de Admin o Carga
// en la carga inicial del Dashboard, y viceversa.
const Login = lazy(() => import("./pages/Login").then((m) => ({ default: m.Login })));
const NuevaContrasena = lazy(() => import("./pages/NuevaContrasena").then((m) => ({ default: m.NuevaContrasena })));
const Inicio = lazy(() => import("./pages/Inicio").then((m) => ({ default: m.Inicio })));
const Dashboard = lazy(() => import("./pages/Dashboard").then((m) => ({ default: m.Dashboard })));
const Movimientos = lazy(() => import("./pages/Movimientos").then((m) => ({ default: m.Movimientos })));
const Carga = lazy(() => import("./pages/Carga").then((m) => ({ default: m.Carga })));
const ReportesEspeciales = lazy(() => import("./pages/ReportesEspeciales").then((m) => ({ default: m.ReportesEspeciales })));
const SaldosDiarios = lazy(() => import("./pages/SaldosDiarios").then((m) => ({ default: m.SaldosDiarios })));
const SaldosEmpresas = lazy(() => import("./pages/finanzas/SaldosEmpresas").then((m) => ({ default: m.SaldosEmpresas })));
const HistorialPagos = lazy(() => import("./pages/finanzas/HistorialPagos").then((m) => ({ default: m.HistorialPagos })));
const ObrasFisicoFinanciero = lazy(() => import("./pages/finanzas/ObrasFisicoFinanciero").then((m) => ({ default: m.ObrasFisicoFinanciero })));
const Tesoreria = lazy(() => import("./pages/finanzas/Tesoreria").then((m) => ({ default: m.Tesoreria })));
const EfirmasSat = lazy(() => import("./pages/finanzas/EfirmasSat").then((m) => ({ default: m.EfirmasSat })));
const Facturacion = lazy(() => import("./pages/contabilidad/Facturacion").then((m) => ({ default: m.Facturacion })));
const SeguroSocialObras = lazy(() => import("./pages/finanzas/SeguroSocialObras").then((m) => ({ default: m.SeguroSocialObras })));
const ProgramacionPagos = lazy(() => import("./pages/finanzas/ProgramacionPagos").then((m) => ({ default: m.ProgramacionPagos })));
const CuentasPorPagar = lazy(() => import("./pages/finanzas/CuentasPorPagar").then((m) => ({ default: m.CuentasPorPagar })));
const OrdenesPorAutorizarPagina = lazy(() => import("./pages/finanzas/OrdenesPorAutorizarPagina").then((m) => ({ default: m.OrdenesPorAutorizarPagina })));
const EfectivoPorConfirmar = lazy(() => import("./pages/finanzas/EfectivoPorConfirmar").then((m) => ({ default: m.EfectivoPorConfirmar })));
const LineasCredito = lazy(() => import("./pages/finanzas/LineasCredito").then((m) => ({ default: m.LineasCredito })));
const DeudaFinanciera = lazy(() => import("./pages/finanzas/DeudaFinanciera").then((m) => ({ default: m.DeudaFinanciera })));
const CuentasPorCobrar = lazy(() => import("./pages/finanzas/CuentasPorCobrar").then((m) => ({ default: m.CuentasPorCobrar })));
const ObrasContrato = lazy(() => import("./pages/obras/ObrasContrato").then((m) => ({ default: m.ObrasContrato })));
const AvanceFinanciero = lazy(() => import("./pages/finanzas/AvanceFinanciero").then((m) => ({ default: m.AvanceFinanciero })));
const PrestamosIntercompania = lazy(() => import("./pages/PrestamosIntercompania").then((m) => ({ default: m.PrestamosIntercompania })));
const PerfilFiscal = lazy(() => import("./pages/PerfilFiscal").then((m) => ({ default: m.PerfilFiscal })));
const Pendientes = lazy(() => import("./pages/Pendientes").then((m) => ({ default: m.Pendientes })));
const Checador = lazy(() => import("./pages/Checador").then((m) => ({ default: m.Checador })));
const Personaje = lazy(() => import("./pages/personaje/Personaje").then((m) => ({ default: m.Personaje })));
const Firmar = lazy(() => import("./pages/Firmar").then((m) => ({ default: m.Firmar })));
import { Guia } from "./pages/Guia";
import { Organigrama, Area, ConfigurarKpis } from "./pages/Organigrama";
import { InicioSegunRol } from "./pages/InicioSegunRol";
import { Socio, RutaSocio } from "./pages/Socio";
const Gastos = lazy(() => import("./pages/Gastos").then((m) => ({ default: m.Gastos })));
const Comedor = lazy(() => import("./pages/comedor/Comedor").then((m) => ({ default: m.Comedor })));
const Ordenes = lazy(() => import("./pages/ordenes/Ordenes").then((m) => ({ default: m.Ordenes })));
const Cotizador = lazy(() => import("./pages/cotizador/Cotizador").then((m) => ({ default: m.Cotizador })));
const CatalogoCompras = lazy(() => import("./pages/compras/CatalogoCompras").then((m) => ({ default: m.CatalogoCompras })));
const CatalogoItems = lazy(() => import("./pages/compras/CatalogoItems").then((m) => ({ default: m.CatalogoItems })));
const CatalogoEmpresas = lazy(() => import("./pages/catalogos/CatalogoEmpresas").then((m) => ({ default: m.CatalogoEmpresas })));
const CatalogoClientes = lazy(() => import("./pages/catalogos/CatalogoClientes").then((m) => ({ default: m.CatalogoClientes })));
const FusionObras = lazy(() => import("./pages/catalogos/FusionObras").then((m) => ({ default: m.FusionObras })));
const Fusiones = lazy(() => import("./pages/catalogos/Fusiones").then((m) => ({ default: m.Fusiones })));
const Crm = lazy(() => import("./pages/crm/Crm").then((m) => ({ default: m.Crm })));
const MensajeSemana = lazy(() => import("./pages/admin/MensajeSemana").then((m) => ({ default: m.MensajeSemana })));
const PlanSistemaPagina = lazy(() => import("./pages/admin/PlanSistemaPagina").then((m) => ({ default: m.PlanSistemaPagina })));
const RespaldoDropbox = lazy(() => import("./pages/admin/RespaldoDropbox").then((m) => ({ default: m.RespaldoDropbox })));
const Almacenamiento = lazy(() => import("./pages/admin/Almacenamiento").then((m) => ({ default: m.Almacenamiento })));
const HorasExtra = lazy(() => import("./pages/rh/HorasExtra").then((m) => ({ default: m.HorasExtra })));
const Vacaciones = lazy(() => import("./pages/rh/Vacaciones").then((m) => ({ default: m.Vacaciones })));
const ConteoInventario = lazy(() => import("./pages/inventario/ConteoInventario").then((m) => ({ default: m.ConteoInventario })));
const TableroConteo = lazy(() => import("./pages/inventario/TableroConteo").then((m) => ({ default: m.TableroConteo })));
const SolicitarEpp = lazy(() => import("./pages/rh/SolicitarEpp").then((m) => ({ default: m.SolicitarEpp })));
const Herramienta = lazy(() => import("./pages/herramienta/Herramienta").then((m) => ({ default: m.Herramienta })));
const Logistica = lazy(() => import("./pages/logistica/Logistica").then((m) => ({ default: m.Logistica })));
const PuntoVenta = lazy(() => import("./pages/puntoVenta/PuntoVenta").then((m) => ({ default: m.PuntoVenta })));
const Legal = lazy(() => import("./pages/legal/Legal").then((m) => ({ default: m.Legal })));
const Financiamiento = lazy(() => import("./pages/financiamiento/Financiamiento").then((m) => ({ default: m.Financiamiento })));
const Cumplimiento = lazy(() => import("./pages/cumplimiento/Cumplimiento").then((m) => ({ default: m.Cumplimiento })));
const FoliosCuadrilla = lazy(() => import("./pages/bbva/FoliosCuadrilla").then((m) => ({ default: m.FoliosCuadrilla })));
const Equilibrio = lazy(() => import("./pages/bbva/Equilibrio").then((m) => ({ default: m.Equilibrio })));
const AsistenciaEquipo = lazy(() => import("./pages/bbva/AsistenciaEquipo").then((m) => ({ default: m.AsistenciaEquipo })));
const Proyectos = lazy(() => import("./pages/proyectos/Proyectos").then((m) => ({ default: m.Proyectos })));
const ProyectoDetalle = lazy(() => import("./pages/proyectos/ProyectoDetalle").then((m) => ({ default: m.ProyectoDetalle })));
const AdminLayout = lazy(() => import("./pages/admin/AdminLayout").then((m) => ({ default: m.AdminLayout })));
const Usuarios = lazy(() => import("./pages/admin/Usuarios").then((m) => ({ default: m.Usuarios })));
const Roles = lazy(() => import("./pages/admin/Roles").then((m) => ({ default: m.Roles })));
const Cuentas = lazy(() => import("./pages/admin/Cuentas").then((m) => ({ default: m.Cuentas })));
const Reglas = lazy(() => import("./pages/admin/Reglas").then((m) => ({ default: m.Reglas })));
const Excepciones = lazy(() => import("./pages/admin/Excepciones").then((m) => ({ default: m.Excepciones })));
const AdminProyectos = lazy(() => import("./pages/admin/Proyectos").then((m) => ({ default: m.Proyectos })));
const AdminEmpresas = lazy(() => import("./pages/admin/Empresas").then((m) => ({ default: m.Empresas })));
const MiOrganizacion = lazy(() => import("./pages/admin/MiOrganizacion").then((m) => ({ default: m.MiOrganizacion })));
const Organizaciones = lazy(() => import("./pages/admin/Organizaciones").then((m) => ({ default: m.Organizaciones })));
const SuscripcionAdmin = lazy(() => import("./pages/admin/Suscripcion").then((m) => ({ default: m.Suscripcion })));
const RH = lazy(() => import("./pages/RH").then((m) => ({ default: m.RH })));
const EvaluacionDesempeno = lazy(() => import("./pages/rh/EvaluacionDesempeno").then((m) => ({ default: m.EvaluacionDesempeno })));
const ReporteDirectorRh = lazy(() => import("./pages/rh/ReporteDirector").then((m) => ({ default: m.ReporteDirector })));
const ReportesAreasDireccion = lazy(() => import("./pages/direccion/ReportesAreas").then((m) => ({ default: m.ReportesAreas })));
const ReporteTiemposRh = lazy(() => import("./pages/rh/ReporteTiempos").then((m) => ({ default: m.ReporteTiempos })));
const RequisicionesLayout = lazy(() => import("./pages/requisiciones/RequisicionesLayout").then((m) => ({ default: m.RequisicionesLayout })));
const MisRequisiciones = lazy(() => import("./pages/requisiciones/MisRequisiciones").then((m) => ({ default: m.MisRequisiciones })));
const InventarioPorRecibir = lazy(() => import("./pages/inventario/PorRecibir").then((m) => ({ default: m.PorRecibir })));
const InventarioLayout = lazy(() => import("./pages/inventario/InventarioLayout").then((m) => ({ default: m.InventarioLayout })));
const InventarioMovimientos = lazy(() => import("./pages/inventario/Movimientos").then((m) => ({ default: m.Movimientos })));
const InventarioResumen = lazy(() => import("./pages/inventario/Resumen").then((m) => ({ default: m.Resumen })));
const InventarioExistencias = lazy(() => import("./pages/inventario/Existencias").then((m) => ({ default: m.Existencias })));
const InventarioProductos = lazy(() => import("./pages/inventario/Productos").then((m) => ({ default: m.Productos })));
const InventarioMatch = lazy(() => import("./pages/inventario/Match").then((m) => ({ default: m.Match })));
const InventarioRemisiones = lazy(() => import("./pages/inventario/Remisiones").then((m) => ({ default: m.Remisiones })));
const PanoramaClavicon = lazy(() => import("./pages/produccion/PanoramaClavicon").then((m) => ({ default: m.PanoramaClavicon })));
const RemisionProduccionDetalle = lazy(() => import("./pages/produccion/RemisionProduccionDetalle").then((m) => ({ default: m.RemisionProduccionDetalle })));
const InventarioRemisionDetalle = lazy(() => import("./pages/inventario/RemisionDetalle").then((m) => ({ default: m.RemisionDetalle })));
const PreciosLayout = lazy(() => import("./pages/precios/PreciosLayout").then((m) => ({ default: m.PreciosLayout })));
const PreciosAnalisis = lazy(() => import("./pages/precios/Analisis").then((m) => ({ default: m.Analisis })));
const PreciosPublicados = lazy(() => import("./pages/precios/Publicados").then((m) => ({ default: m.Publicados })));
const PreciosCatalogo = lazy(() => import("./pages/precios/Catalogo").then((m) => ({ default: m.Catalogo })));
const PreciosDetalle = lazy(() => import("./pages/precios/Detalle").then((m) => ({ default: m.Detalle })));
const RemisionesFacturar = lazy(() => import("./pages/contabilidad/RemisionesFacturar").then((m) => ({ default: m.RemisionesFacturar })));
const Tableros = lazy(() => import("./pages/tareas/Tableros").then((m) => ({ default: m.Tableros })));
const TableroDetalle = lazy(() => import("./pages/tareas/TableroDetalle").then((m) => ({ default: m.TableroDetalle })));
const TareasArea = lazy(() => import("./pages/tareas/TareasArea").then((m) => ({ default: m.TareasArea })));
const BbvaMantenimiento = lazy(() => import("./pages/bbva/BbvaMantenimiento").then((m) => ({ default: m.BbvaMantenimiento })));
const ManoDeObra = lazy(() => import("./pages/rh/ManoDeObra").then((m) => ({ default: m.ManoDeObra })));
const NominaChecador = lazy(() => import("./pages/rh/NominaChecador").then((m) => ({ default: m.NominaChecador })));
const ListasRaya = lazy(() => import("./pages/rh/ListasRaya").then((m) => ({ default: m.ListasRaya })));
const VerArchivo = lazy(() => import("./pages/VerArchivo").then((m) => ({ default: m.VerArchivo })));
const AgendaPagos = lazy(() => import("./pages/rh/AgendaPagos").then((m) => ({ default: m.AgendaPagos })));
const Produccion = lazy(() => import("./pages/Produccion").then((m) => ({ default: m.Produccion })));
const ControlSalidas = lazy(() => import("./pages/seguridad/ControlSalidas").then((m) => ({ default: m.ControlSalidas })));
const MonitorSalidas = lazy(() => import("./pages/seguridad/MonitorSalidas").then((m) => ({ default: m.MonitorSalidas })));
const RemisionesEmpresas = lazy(() => import("./pages/produccion/RemisionesEmpresas").then((m) => ({ default: m.RemisionesEmpresas })));

// Mario, 6-oct-2026: "se está trabando mucho". Por defecto react-query daba
// todo por viejo al instante (staleTime 0), lo volvía a pedir al regresar a la
// pestaña y reintentaba 3 veces lo que fallaba: con la base cargada, cada
// corte por tiempo se multiplicaba. Un minuto de vigencia y un reintento; las
// mutaciones siguen invalidando lo que cambian.
const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 60_000, retry: 1 } },
});

function Cargando() {
  return <div className="p-8 text-center text-sm text-slate-500">Cargando…</div>;
}

const veSalidas = (p: Profile) => (p.modulos ?? []).some((m) => m === "seguridad" || m === "monitoreo");

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <Suspense fallback={<Cargando />}>
            <Enrutador />
          </Suspense>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}

function Enrutador() {
  const { recuperandoContrasena } = useAuth();

  // El link de tipo "recovery" (Admin -> Usuarios -> Generar link) puede
  // caer en cualquier ruta -- supabase-js detecta el token apenas carga la
  // página. Mientras esté activo, se muestra sólo el formulario de
  // contraseña nueva y nada más de la app, sin importar en qué URL llegó.
  if (recuperandoContrasena) return <NuevaContrasena />;

  return (
    <Routes>
      <Route path="/login" element={<Login />} />

      <Route element={<ProtectedRoute />}>
        {/* Visor de archivos privados: pide una liga nueva al cargar (ver lib/verArchivo.ts). */}
        <Route path="/archivo" element={<VerArchivo />} />
        <Route element={<Layout />}>
          <Route path="/" element={<InicioSegunRol />} />
          <Route path="/inicio" element={<Inicio />} />
          <Route element={<RutaSocio />}>
            <Route path="/socio" element={<Socio />} />
            <Route path="/organigrama" element={<Organigrama />} />
            <Route path="/area/:clave" element={<Area />} />
          </Route>
          <Route element={<ProtectedRoute soloAdmin />}>
            <Route path="/organigrama/configurar" element={<ConfigurarKpis />} />
            <Route path="/admin/mensaje-semana" element={<MensajeSemana />} />
            <Route path="/admin/respaldo-dropbox" element={<RespaldoDropbox />} />
            <Route path="/admin/almacenamiento" element={<Almacenamiento />} />
          </Route>
          <Route element={<ProtectedRoute roles={["supervisor", "responsable", "directivo", "administrativo", "corporativo", "direccion", "empresa"]} />}>
            <Route path="/gastos" element={<Gastos />} />
          </Route>
          {/* Solicitud de EPP: supervisores, responsables de obra y RH (quién puede, lo decide auth_solicita_epp). */}
          <Route element={<ProtectedRoute roles={["supervisor", "responsable", "rh", "directivo", "administrativo"]} oPermiso={(p) => (p.modulos ?? []).includes("rh")} />}>
            <Route path="/epp/solicitar" element={<SolicitarEpp />} />
          </Route>
          {/* Vacaciones y permisos (3-nov-2026): cualquiera con expediente pide; jefe/RH se deciden en la base. */}
          <Route path="/vacaciones" element={<Vacaciones />} />
          {/* Horas extra (10-dic-2026): cualquiera marca lo que le liberaron; liberar y validar lo decide la base (fn_hx_*). */}
          <Route path="/horas-extra" element={<HorasExtra />} />
          <Route path="/inventario/conteo" element={<ConteoInventario />} />
          <Route element={<ProtectedRoute roles={["almacen", "corporativo", "direccion"]} />}>
            <Route path="/almacen/conteo-tablero" element={<TableroConteo />} />
          </Route>
          {/* Comedor: cualquiera con cuenta pide; cocina y nómina se deciden en la base. */}
          <Route path="/comedor" element={<Comedor />} />
          {/* Punto de venta (ferretería, almacén general): almacén, corporativo o permiso 'punto_venta'. */}
          <Route element={<ProtectedRoute roles={["almacen", "corporativo", "empresa", "direccion", "responsable", "supervisor", "administrativo", "directivo"]} oPermiso={(p) => (p.modulos ?? []).includes("herramienta")} />}>
            <Route path="/almacen/herramienta" element={<Herramienta />} />
          </Route>
          {/* Logística (9-nov-2026): toda la organización ve el calendario y reporta averías; opera quien tiene rol o permiso 'logistica'. */}
          <Route path="/logistica" element={<Logistica />} />
          <Route element={<ProtectedRoute roles={["almacen", "corporativo"]} oPermiso={(p) => (p.modulos ?? []).includes("punto_venta")} />}>
            <Route path="/punto-venta" element={<PuntoVenta />} />
          </Route>
          {/* Cotizador de todas las empresas (15-oct-2026). */}
          <Route element={<ProtectedRoute roles={["almacen", "corporativo", "direccion", "empresa", "produccion"]} oPermiso={(p) => (p.modulos ?? []).some((m) => m === "compras" || m === "cotizador")} />}>
            <Route path="/cotizador" element={<Cotizador />} />
            <Route path="/ventas/crm" element={<Crm />} />
          </Route>
          {/* Órdenes propias OC / OS / OV con folio IA: compras/almacén capturan, dirección autoriza. */}
          <Route element={<ProtectedRoute roles={["almacen", "corporativo", "direccion", "empresa"]} oPermiso={(p) => (p.modulos ?? []).includes("compras")} />}>
            <Route path="/ordenes" element={<Ordenes />} />
            <Route path="/compras/catalogo" element={<CatalogoCompras />} />
            <Route path="/compras/items" element={<CatalogoItems />} />
          </Route>
          {/* Plan del sistema (21-oct-2026): dirección consulta y da seguimiento; los roles solo el director general. */}
          <Route element={<ProtectedRoute roles={["direccion"]} />}>
            <Route path="/admin/plan-sistema" element={<PlanSistemaPagina />} />
          </Route>
          {/* Catálogos (21-oct-2026): empresas para dirección; clientes para quien los lee o cotiza. */}
          <Route element={<ProtectedRoute roles={["direccion"]} />}>
            <Route path="/catalogos/empresas" element={<CatalogoEmpresas />} />
          </Route>
          {/* Duplicados y fusiones (19-nov-2026): almacén, dirección y corporativo; la base guarda la guarda. */}
          <Route element={<ProtectedRoute roles={["almacen", "corporativo", "direccion"]} />}>
            <Route path="/catalogos/fusiones" element={<Fusiones />} />
          </Route>
          {/* Obras repetidas (7-dic-2026): solo permiso por persona fusion_proyectos (Laura) o el director general; la base lo exige. */}
          <Route element={<ProtectedRoute roles={["direccion"]} oPermiso={(p) => (p.modulos ?? []).includes("fusion_proyectos")} />}>
            <Route path="/catalogos/fusion-obras" element={<FusionObras />} />
          </Route>
          <Route element={<ProtectedRoute roles={["almacen", "corporativo", "direccion", "empresa", "produccion"]} oPermiso={(p) => (p.modulos ?? []).some((m) => m === "compras" || m === "cotizador" || m === "legal")} />}>
            <Route path="/catalogos/clientes" element={<CatalogoClientes />} />
          </Route>
          {/* Legal: permiso por persona ('legal') sin cambiar el rol; dirección entra a crédito y contratos. */}
          <Route element={<ProtectedRoute roles={["direccion"]} oPermiso={(p) => (p.modulos ?? []).includes("legal")} />}>
            <Route path="/legal" element={<Legal />} />
          </Route>
          {/* Cuentas de nómina y financiamiento: RH, dirección y admin. */}
          <Route element={<ProtectedRoute roles={["direccion", "rh"]} oPermiso={(p) => (p.modulos ?? []).includes("rh")} />}>
            <Route path="/financiamiento" element={<Financiamiento />} />
          </Route>
          {/* Cumplimiento: permiso 'legal' o 'cumplimiento'; dirección consulta y registra incidencias. */}
          <Route element={<ProtectedRoute roles={["direccion"]} oPermiso={(p) => (p.modulos ?? []).some((m) => m === "legal" || m === "cumplimiento")} />}>
            <Route path="/cumplimiento" element={<Cumplimiento />} />
          </Route>
          {/* Finanzas/bancos: cerrado para los roles básicos de personal
              (operativo, administrativo, supervisor, directivo) -- "finanzas"
              no es un módulo asignable. */}
          <Route element={<ProtectedRoute modulo="finanzas" />}>
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/movimientos" element={<Movimientos />} />
            <Route path="/carga" element={<Carga />} />
            <Route path="/reportes" element={<ReportesEspeciales />} />
            <Route path="/prestamos-intercompania" element={<PrestamosIntercompania />} />
            <Route path="/perfil-fiscal" element={<PerfilFiscal />} />
            <Route path="/pendientes" element={<Pendientes />} />
          </Route>
          <Route path="/checador" element={<Checador />} />
          <Route path="/personaje" element={<Personaje />} />
          {/* Firma con QR (1-dic-2026): lo que abre el QR o el aviso. */}
          <Route path="/firmar" element={<Firmar />} />
          <Route path="/firmar/:token" element={<Firmar />} />
          <Route path="/mis-documentos" element={<Navigate to="/personaje?tab=documentos" replace />} />
          <Route path="/guia" element={<Guia />} />

          <Route element={<ProtectedRoute roles={["supervisor_bbva", "corporativo", "direccion"]} oPermiso={(p) => p.bbva_mantenimiento} modulo="bbva" />}>
            <Route path="/bbva/folios" element={<FoliosCuadrilla />} />
          </Route>
          <Route element={<ProtectedRoute roles={["corporativo", "direccion", "rh"]} oPermiso={(p) => p.bbva_mantenimiento || (p.modulos ?? []).includes("rh")} />}>
            <Route path="/bbva/equilibrio" element={<Equilibrio />} />
          </Route>
          <Route element={<ProtectedRoute roles={["rh", "supervisor", "directivo"]} oPermiso={(p) => p.bbva_mantenimiento || (p.modulos ?? []).includes("checador") || (p.modulos ?? []).includes("rh")} />}>
            <Route path="/bbva/asistencia" element={<AsistenciaEquipo />} />
          </Route>
          <Route element={<ProtectedRoute modulo="proyectos" />}>
            <Route path="/proyectos" element={<Proyectos />} />
            <Route path="/proyectos/:id" element={<ProyectoDetalle />} />
          </Route>

          <Route element={<ProtectedRoute roles={["corporativo", "direccion"]} />}>
            <Route path="/saldos" element={<SaldosDiarios />} />
            <Route path="/finanzas/saldos" element={<SaldosEmpresas />} />
            <Route path="/finanzas/pagos" element={<ProgramacionPagos />} />
            <Route path="/finanzas/tesoreria" element={<Tesoreria />} />
            <Route path="/finanzas/historial-pagos" element={<HistorialPagos />} />
            <Route path="/finanzas/proveedores" element={<CuentasPorPagar />} />
            <Route path="/finanzas/por-autorizar" element={<OrdenesPorAutorizarPagina />} />
          </Route>
          {/* Caja de efectivo (30-oct-2026): con permiso por persona 'caja' (Jaime) se consulta; confirma dirección. */}
          <Route element={<ProtectedRoute roles={["corporativo", "direccion"]} oPermiso={(p) => (p.modulos ?? []).includes("caja")} />}>
            <Route path="/finanzas/efectivo" element={<EfectivoPorConfirmar />} />
          </Route>
          <Route element={<ProtectedRoute roles={["direccion"]} modulo="proyectos" />}>
            <Route path="/finanzas/obras" element={<ObrasFisicoFinanciero />} />
          </Route>
          {/* Cuentas por cobrar (23-oct-2026, Laura): cartera, cobros, agenda y entre empresas. */}
          <Route element={<ProtectedRoute roles={["direccion", "corporativo", "empresa"]} />}>
            <Route path="/finanzas/cobranza" element={<CuentasPorCobrar />} />
          </Route>
          {/* Avance financiero de obras (22-oct-2026, Laura): presupuesto contra real por obra. */}
          <Route element={<ProtectedRoute roles={["direccion", "empresa"]} modulo="proyectos" />}>
            <Route path="/finanzas/avance-financiero" element={<AvanceFinanciero />} />
            {/* Acomodo de Laura (7-dic-2026): la ficha del contrato vive en Comercial y el avance y las estimaciones en Operación. */}
            <Route path="/obras/contratos" element={<ObrasContrato modo="contratos" />} />
            <Route path="/obras/avance" element={<ObrasContrato modo="avance" />} />
            <Route path="/obras/estimaciones" element={<ObrasContrato modo="estimaciones" />} />
          </Route>
          {/* Contabilidad (Belén, corporativo) captura el seguro social del costeo de obras. */}
          <Route element={<ProtectedRoute roles={["corporativo"]} />}>
            <Route path="/finanzas/seguro-social-obras" element={<SeguroSocialObras />} />
          </Route>
          {/* e.firma del SAT (7-oct-2026): admin y contabilidad (Belén, permiso por persona). */}
          <Route element={<ProtectedRoute roles={[]} oPermiso={esContabilidad} />}>
            <Route path="/contabilidad/efirmas-sat" element={<EfirmasSat />} />
          </Route>
          {/* Remisiones por facturar (4-nov-2026): contabilidad (permiso), corporativo y dirección; admin siempre. */}
          <Route element={<ProtectedRoute roles={["corporativo", "direccion"]} oPermiso={esContabilidad} />}>
            <Route path="/contabilidad/remisiones" element={<RemisionesFacturar />} />
            {/* Facturación con factura.com (23-nov-2026): mismos roles. */}
            <Route path="/contabilidad/facturacion" element={<Facturacion />} />
          </Route>
          {/* Menú exclusivo de dirección (Laura): líneas de crédito con
              vencimiento. Admin siempre pasa. */}
          <Route element={<ProtectedRoute roles={["direccion"]} />}>
            <Route path="/finanzas/lineas-credito" element={<LineasCredito />} />
          </Route>
          {/* Deuda financiera (21-oct-2026): dirección y admin capturan; tesorería
              (Delia) también y contabilidad (Belén) consulta, por permiso. */}
          <Route element={<ProtectedRoute roles={["direccion"]} oPermiso={(p) => (p.modulos ?? []).some((m) => m === "tesoreria" || m === "contabilidad")} />}>
            <Route path="/finanzas/deuda" element={<DeudaFinanciera />} />
          </Route>

          {/* Sin roles restringidos aquí a propósito: además de admin/corporativo/
              dirección, alguien con el permiso acotado profiles.bbva_mantenimiento
              (ej. Christian Bonifacio) también debe entrar, y ese permiso no es
              un rol de ProtectedRoute -- la visibilidad real la da RLS sobre
              bbva_mantenimiento_snapshots. */}
          <Route path="/mantenimiento/bbva" element={<BbvaMantenimiento />} />

          <Route element={<ProtectedRoute modulo="inventario" />}>
          <Route path="/inventario" element={<InventarioLayout />}>
            <Route index element={<InventarioMovimientos />} />
            <Route path="resumen" element={<InventarioResumen />} />
            <Route path="existencias" element={<InventarioExistencias />} />
            <Route path="productos" element={<InventarioProductos />} />
            <Route path="match" element={<InventarioMatch />} />
            <Route path="por-recibir" element={<InventarioPorRecibir />} />
            <Route path="remisiones" element={<InventarioRemisiones />} />
            <Route path="remisiones/:id" element={<InventarioRemisionDetalle />} />
          </Route>
          </Route>

          {/* Con módulo 'proyectos' también entran (Jonathan): quien opera
              los proyectos de su empresa crea sus requerimientos. */}
          <Route element={<ProtectedRoute modulo="requisiciones" oPermiso={(p) => (p.modulos ?? []).includes("proyectos")} />}>
          <Route path="/requisiciones" element={<RequisicionesLayout />}>
            <Route index element={<MisRequisiciones />} />
            {/* Rutas viejas de resolución: todo vive en la lista (29-sep-2026). */}
            <Route path="oc-pendientes" element={<Navigate to="/requisiciones" replace />} />
            <Route path="resolucion" element={<Navigate to="/requisiciones" replace />} />
          </Route>
          </Route>

          <Route element={<ProtectedRoute modulo="tareas" />}>
            <Route path="/tareas" element={<Tableros />} />
            <Route path="/tareas/area/:area" element={<TareasArea />} />
            <Route path="/tareas/:tableroId" element={<TableroDetalle />} />
          </Route>

          {/* El detalle vive fuera del layout de pestanas: es una
              tarjeta completa y ahi las pestanas estorban. */}
          <Route element={<ProtectedRoute modulo="precios" />}>
            <Route path="/precios/:id" element={<PreciosDetalle />} />
            <Route path="/precios" element={<PreciosLayout />}>
              <Route index element={<PreciosAnalisis />} />
              <Route path="publicados" element={<PreciosPublicados />} />
              <Route path="catalogo" element={<PreciosCatalogo />} />
            </Route>
          </Route>

          <Route element={<ProtectedRoute roles={["rh", "rh_documentos"]} oPermiso={(p) => (p.modulos ?? []).includes("rh") || (p.modulos ?? []).includes("rh_consulta")} />}>
            <Route path="/rh" element={<RH />} />
          </Route>

          {/* Evaluación de desempeño (23-oct-2026): RH, dirección y el jefe directo de la persona. */}
          <Route element={<ProtectedRoute roles={["rh", "direccion", "supervisor", "responsable", "directivo", "empresa"]} modulo="rh" />}>
            <Route path="/rh/evaluacion" element={<EvaluacionDesempeno />} />
          </Route>
          {/* Reporte de RH para el director general (29-oct-2026): la función devuelve null a quien no sea el admin maestro. */}
          <Route element={<ProtectedRoute roles={["admin"]} modulo="rh" />}>
            <Route path="/rh/reporte-director" element={<ReporteDirectorRh />} />
            <Route path="/direccion/reportes-areas" element={<ReportesAreasDireccion />} />
          </Route>
          {/* Tiempos y checador (29-oct-2026): RH, dirección y admin. */}
          <Route element={<ProtectedRoute roles={["rh", "direccion"]} modulo="rh" />}>
            <Route path="/rh/tiempos" element={<ReporteTiemposRh />} />
          </Route>
          {/* Nómina contra checador (30-nov-2026): RH revisa, dirección programa a pago. */}
          <Route element={<ProtectedRoute roles={["rh", "direccion"]} oPermiso={(p) => (p.modulos ?? []).includes("rh")} />}>
            <Route path="/rh/nomina-checador" element={<NominaChecador />} />
          </Route>
          {/* Listas de raya de mano de obra (27-nov-2026): RH captura, dirección autoriza; corporativo y empresa consultan. */}
          <Route element={<ProtectedRoute roles={["rh", "direccion", "corporativo", "empresa"]} oPermiso={(p) => (p.modulos ?? []).includes("rh")} />}>
            <Route path="/mano-obra" element={<ListasRaya />} />
          </Route>
          <Route element={<ProtectedRoute roles={["rh"]} oPermiso={(p) => (p.modulos ?? []).includes("rh")} />}>
            <Route path="/rh/mano-de-obra" element={<ManoDeObra />} />
            <Route path="/rh/agenda-pagos" element={<AgendaPagos />} />
          </Route>

          <Route element={<ProtectedRoute soloAdmin />}>
            <Route path="/clavicon" element={<PanoramaClavicon />} />
          </Route>

          <Route element={<ProtectedRoute roles={["produccion", "corporativo", "direccion", "empresa", "responsable", "almacen"]} modulo="produccion" oPermiso={veSalidas} />}>
            <Route path="/produccion/remisiones/:id" element={<RemisionProduccionDetalle />} />
          </Route>

          {/* Seguridad y monitoreo (Mario, 20-nov-2026): la caseta escanea el QR
              de la remisión de salida y cuenta lo que sale; monitoreo lo revisa. */}
          <Route element={<ProtectedRoute roles={["almacen", "corporativo", "direccion", "produccion"]} oPermiso={veSalidas} />}>
            <Route path="/seguridad/salidas" element={<ControlSalidas />} />
            <Route path="/seguridad/monitor" element={<MonitorSalidas />} />
          </Route>

          {/* Remisiones de salida de planta de todas las empresas, para quien
              no entra a Producción (almacén y dirección; Mario, 20-nov-2026). */}
          <Route element={<ProtectedRoute roles={["produccion", "corporativo", "direccion", "almacen"]} modulo="produccion" />}>
            <Route path="/produccion/remisiones" element={<RemisionesEmpresas />} />
          </Route>

          <Route element={<ProtectedRoute roles={["produccion"]} modulo="produccion" oPermiso={(p) => (p.modulos ?? []).includes("produccion")} />}>
            {/* Una sola pantalla para las plantas del grupo, parametrizada
                por la planta en la URL (clavicon | balken | carpinteria). */}
            <Route path="/produccion" element={<Navigate to="/produccion/clavicon" replace />} />
            <Route path="/produccion/:planta" element={<Produccion />} />
          </Route>

          <Route element={<ProtectedRoute soloAdmin />}>
            <Route path="/admin" element={<AdminLayout />}>
              <Route index element={<Usuarios />} />
              <Route path="cuentas" element={<Cuentas />} />
              <Route path="reglas" element={<Reglas />} />
              <Route path="excepciones" element={<Excepciones />} />
              <Route path="proyectos" element={<AdminProyectos />} />
              <Route path="empresas" element={<AdminEmpresas />} />
              <Route path="organizacion" element={<MiOrganizacion />} />
              <Route path="organizaciones" element={<Organizaciones />} />
              <Route path="suscripcion" element={<SuscripcionAdmin />} />
              <Route path="roles" element={<Roles />} />
            </Route>
          </Route>
        </Route>
      </Route>

      {/* Cualquier ruta que no exista (link viejo, typo, etc.) regresa al
          inicio en vez de mostrar una pantalla en blanco. */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

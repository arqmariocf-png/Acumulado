import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { MarcasChecador } from "./rh/MarcasChecador";
import { UbicacionesChecador } from "./rh/UbicacionesChecador";
import { Vacantes } from "./rh/Vacantes";
import { Actividades } from "./rh/Actividades";
import { PerfilesJornada } from "./rh/PerfilesJornada";
import { SolicitudesNda } from "./rh/SolicitudesNda";
import { EquipoProteccion } from "./rh/EquipoProteccion";
import { Accesos } from "./rh/Accesos";
import { EquiposSupervisor } from "./rh/EquiposSupervisor";
import { PestanaDocumentos } from "./rh/Expediente";
import { KpiActividades, KpiChecador, KpiVacantes } from "./rh/KpisRh";
import { htmlFiniquito, revisarSalarios, salarioReal, sueldoSemanalDesde } from "../lib/documentosRh";
import { esRh, esRhDirectivo, soloConsultaExpedientes } from "../lib/modulos";
import { abrirParaImprimir } from "../lib/imprimir";
import { patronDe } from "./MisDocumentos";
import { COLOR_ESTADO, hoyMx, useCredencialesCliente } from "./rh/CredencialesCliente";
import { peorEstadoPorPersona } from "../lib/credencialesCliente";
import type {
  AsignacionDiaria,
  Contratacion,
  EmpresaPerfilLegal,
  Personal,
  TipoContrato, FrecuenciaPago } from "../types/database";

type Pestana = "personal" | "asignaciones" | "contrataciones" | "documentos" | "checador" | "kpi_checador" | "kpi_vacantes" | "kpi_actividades" | "vacantes" | "actividades" | "accesos" | "equipos" | "epp";

// Navegación de RH (Mario, 26-sep-2026): al entrar se cae en Indicadores
// (RH directivo y admin; RH administrativo cae en Personal). Las secciones
// van en un menú vertical y, dentro de cada una, las pestañas de segundo
// nivel en horizontal; el checador tiene un tercer nivel también horizontal.
// `directivo`: solo la ve RH directivo (o admin). "Nómina y asistencia" se
// retiró: lo que necesitaba está en Accesos y en Checador.
const PESTANAS: { valor: Pestana; etiqueta: string; directivo?: boolean }[] = [
  { valor: "kpi_checador", etiqueta: "Asistencias y retardos", directivo: true },
  { valor: "kpi_vacantes", etiqueta: "Vacantes y rotación", directivo: true },
  { valor: "kpi_actividades", etiqueta: "Cumplimiento de actividades", directivo: true },
  { valor: "contrataciones", etiqueta: "1. Contrataciones" },
  { valor: "documentos", etiqueta: "2. Documentos / Expediente" },
  { valor: "personal", etiqueta: "3. Personal" },
  { valor: "checador", etiqueta: "4. Checador" },
  { valor: "asignaciones", etiqueta: "5. Asignaciones diarias" },
  { valor: "epp", etiqueta: "6. Equipo de protección (EPP)" },
  { valor: "vacantes", etiqueta: "Vacantes", directivo: true },
  { valor: "actividades", etiqueta: "Actividades" },
  // Accesos: RH administrativo (Raúl) también entra para mandar links y
  // contraseñas temporales (Mario, 2-oct-2026); crear cuentas, rol y módulos
  // siguen siendo de RH directivo.
  { valor: "accesos", etiqueta: "Accesos al sistema" },
  // Equipos por supervisor (1-dic-2026, Mario: Fernando reasigna supervisores
  // y la gente de cada supervisor). Cambiar es de RH directivo.
  { valor: "equipos", etiqueta: "Equipos por supervisor" },
];

type Seccion = "indicadores" | "personal" | "operacion" | "gestion" | "accesos";

const SECCIONES: { clave: Seccion; etiqueta: string; descripcion: string; pestanas: Pestana[] }[] = [
  { clave: "indicadores", etiqueta: "Indicadores", descripcion: "KPI de asistencia, rotación y cumplimiento", pestanas: ["kpi_checador", "kpi_vacantes", "kpi_actividades"] },
  { clave: "personal", etiqueta: "Personal", descripcion: "Contrato, expediente y datos", pestanas: ["contrataciones", "documentos", "personal"] },
  { clave: "operacion", etiqueta: "Operación", descripcion: "Checador, asignaciones y EPP", pestanas: ["checador", "asignaciones", "epp"] },
  { clave: "gestion", etiqueta: "Vacantes y actividades", descripcion: "Captura de vacantes y tablero", pestanas: ["vacantes", "actividades"] },
  { clave: "accesos", etiqueta: "Accesos", descripcion: "Cuentas, roles y jefe directo", pestanas: ["accesos", "equipos"] },
];


/** Lunes de la semana ISO que contiene `d`, en formato YYYY-MM-DD. */

const campoTexto = "w-full rounded border border-slate-300 px-2 py-1.5 text-sm";
const etiquetaCampo = "mb-1 block text-xs font-medium text-slate-700";

/** FormData trae "" para un campo vacío -- las columnas opcionales de
 * `personal` son NULL, no cadena vacía, así que se normaliza aquí en vez de
 * guardar strings vacíos que después se ven como "algo" en vez de "nada". */
function oVacio(fd: FormData, campo: string): string | null {
  const v = (fd.get(campo) as string | null)?.trim();
  return v ? v : null;
}

function useEmpresas() {
  return useQuery({
    queryKey: ["empresas"],
    queryFn: async () => {
      const { data, error } = await supabase.from("empresas").select("id, nombre").order("nombre");
      if (error) throw error;
      return data as { id: string; nombre: string }[];
    },
  });
}

function usePersonal() {
  return useQuery({
    queryKey: ["rh-personal"],
    queryFn: async () => {
      const { data, error } = await supabase.from("personal").select("*").order("nombre");
      if (error) throw error;
      return data as Personal[];
    },
  });
}

export function RH() {
  const { perfil } = useAuth();
  // 'rh_documentos' (ej. Raúl) solo captura expedientes, bajo supervisión de
  // 'rh' (ej. Eréndira) -- no debe ver ni las otras pestañas (sueldos,
  // asignaciones diarias, datos de personal editables) aunque RLS ya se lo
  // bloquee del lado del dato, ver 20260828020000_rh_documentos_rol_enum.sql.
  // Consulta de expedientes (área contable, 28-dic-2026): solo el expediente, sin subir.
  const soloConsulta = soloConsultaExpedientes(perfil);
  const soloDocumentos = perfil?.rol === "rh_documentos" || soloConsulta;
  const directivo = esRhDirectivo(perfil);
  const pestanas = soloDocumentos ? PESTANAS.filter((p) => p.valor === "documentos") : PESTANAS.filter((p) => !p.directivo || directivo);
  const secciones = SECCIONES.map((s) => ({ ...s, pestanas: s.pestanas.filter((v) => pestanas.some((p) => p.valor === v)) })).filter((s) => s.pestanas.length > 0);
  // La pestaña vive en la URL (?tab=documentos&personal=<id>) para que desde
  // Personal se pueda abrir directo el expediente de alguien. Sin ?tab se cae
  // en la primera sección que la persona puede ver (Indicadores para el
  // directivo, Personal para el administrativo).
  const [params, setParams] = useSearchParams();
  const tabUrl = params.get("tab") as Pestana | null;
  const pestana: Pestana = soloDocumentos ? "documentos" : tabUrl && pestanas.some((p) => p.valor === tabUrl) ? tabUrl : secciones[0]?.pestanas[0] ?? "contrataciones";
  const seccion = secciones.find((s) => s.pestanas.includes(pestana)) ?? secciones[0];
  const setPestana = (v: Pestana) => {
    const sig = new URLSearchParams(params);
    sig.set("tab", v);
    if (v !== "documentos") sig.delete("personal");
    if (v !== "checador") sig.delete("sub");
    setParams(sig, { replace: true });
  };

  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold text-slate-900">Recursos Humanos</h1>
      {soloConsulta && <p className="mb-3 text-xs text-slate-500">Consulta de expedientes del personal (solo lectura).</p>}
      {esRh(perfil) && (
        <p className="mb-3 text-xs text-slate-500">{directivo ? "RH directivo: indicadores, todo el módulo, accesos y roles." : "RH administrativo: contratos, expedientes, personal, checador, asignaciones, actividades y links de acceso."}</p>
      )}

      <div className="flex flex-col gap-4 md:flex-row">
        {/* Nivel 1: secciones en vertical (en pantalla chica, una fila desplazable). */}
        {secciones.length > 1 && (
          <nav className="flex shrink-0 gap-1 overflow-x-auto md:w-48 md:flex-col md:overflow-visible" aria-label="Secciones de RH">
            {secciones.map((s) => {
              const activa = s.clave === seccion?.clave;
              return (
                <button
                  key={s.clave}
                  onClick={() => setPestana(s.pestanas[0])}
                  className={`shrink-0 rounded border px-3 py-2 text-left text-sm ${activa ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"}`}
                >
                  <div className="font-medium">{s.etiqueta}</div>
                  <div className={`hidden text-[11px] md:block ${activa ? "text-slate-300" : "text-slate-400"}`}>{s.descripcion}</div>
                </button>
              );
            })}
          </nav>
        )}

        <div className="min-w-0 flex-1">
          {/* Nivel 2: pestañas de la sección en horizontal. */}
          {seccion && seccion.pestanas.length > 1 && (
            <div className="mb-4 flex flex-wrap gap-2 border-b border-slate-200 pb-2">
              {seccion.pestanas.map((v) => {
                const p = PESTANAS.find((x) => x.valor === v)!;
                return (
                  <button
                    key={p.valor}
                    onClick={() => setPestana(p.valor)}
                    className={`rounded px-3 py-1.5 text-sm ${pestana === p.valor ? "bg-slate-900 text-white" : "bg-white text-slate-600 hover:bg-slate-100"} border border-slate-200`}
                  >
                    {p.etiqueta}
                  </button>
                );
              })}
            </div>
          )}

          {pestana === "personal" && <PestanaPersonal />}
          {pestana === "asignaciones" && <PestanaAsignaciones />}
          {pestana === "epp" && <EquipoProteccion />}
          {pestana === "contrataciones" && <PestanaContrataciones />}
          {pestana === "documentos" && <PestanaDocumentos personalInicial={params.get("personal")} soloConsulta={soloConsulta} />}
          {pestana === "checador" && <PestanaChecador sub={params.get("sub")} setSub={(v) => { const sig = new URLSearchParams(params); sig.set("sub", v); setParams(sig, { replace: true }); }} />}
          {pestana === "kpi_checador" && <KpiChecador />}
          {pestana === "kpi_vacantes" && <KpiVacantes />}
          {pestana === "kpi_actividades" && <KpiActividades />}
          {pestana === "vacantes" && <Vacantes />}
          {pestana === "actividades" && <Actividades />}
          {pestana === "accesos" && <Accesos directivo={directivo} />}
          {pestana === "equipos" && <EquiposSupervisor directivo={directivo} />}
        </div>
      </div>
    </div>
  );
}

// ── Nómina y asistencia ──────────────────────────────────────────────────



// ── Personal ─────────────────────────────────────────────────────────────

/** Expedientes completos vs en regularización, en total y por empresa
 * (Mario, 26-sep-2026). "En regularización" = le falta algún documento
 * obligatorio (v_documentos_faltantes_personal). */
function IndicadorExpedientes() {
  const { data } = useQuery({
    queryKey: ["rh-expedientes-empresa"],
    queryFn: async () => {
      const { data, error } = await supabase.from("v_expedientes_por_empresa").select("*");
      if (error) throw error;
      return (data ?? []) as { empresa_id: string; empresa_codigo: string; empresa_nombre: string; total: number; completos: number; en_regularizacion: number }[];
    },
  });
  if (!data || data.length === 0) return null;
  const total = data.reduce((s, f) => s + Number(f.total), 0);
  const completos = data.reduce((s, f) => s + Number(f.completos), 0);
  const regularizando = total - completos;
  const pct = total > 0 ? Math.round((completos / total) * 100) : 0;
  const color = (reg: number, tot: number) => (reg === 0 ? "bg-emerald-500" : tot > 0 && (tot - reg) / tot >= 0.8 ? "bg-amber-400" : "bg-red-500");
  return (
    <section className="mb-4 rounded border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className={`inline-block h-3 w-3 rounded-full ${color(regularizando, total)}`} />
        <p className="text-sm text-slate-800">
          <b>Expedientes:</b> {completos} de {total} completos ({pct} %) ·{" "}
          <span className={regularizando > 0 ? "font-medium text-amber-700" : "text-emerald-700"}>{regularizando} en regularización</span>
        </p>
      </div>
      <div className="mt-2 h-2 w-full overflow-hidden rounded bg-slate-100">
        <div className={`h-2 ${color(regularizando, total)}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {data.map((f) => (
          <span
            key={f.empresa_id}
            title={`${f.empresa_nombre}: ${f.completos} completos, ${f.en_regularizacion} en regularización`}
            className="flex items-center gap-1.5 rounded border border-slate-200 px-2 py-0.5 text-xs text-slate-700"
          >
            <span className={`inline-block h-2 w-2 rounded-full ${color(Number(f.en_regularizacion), Number(f.total))}`} />
            {f.empresa_codigo} {f.completos}/{f.total}
            {Number(f.en_regularizacion) > 0 && <span className="text-amber-700">· {f.en_regularizacion} por regularizar</span>}
          </span>
        ))}
      </div>
      <p className="mt-1 text-[11px] text-slate-400">Empresa según la última contratación; "en regularización" = falta algún documento obligatorio del expediente.</p>
    </section>
  );
}

function PestanaPersonal() {
  const { data: personal, isLoading } = usePersonal();
  const queryClient = useQueryClient();
  const [mostrarForm, setMostrarForm] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const crear = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      const { error } = await supabase.from("personal").insert(payload);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["rh-personal"] });
      setMostrarForm(false);
    },
    onError: (err) => setError((err as Error).message),
  });

  // Editar los datos de una persona (Raúl, 2-oct-2026): mismo formulario que
  // el alta, prellenado. RLS de personal ya deja actualizar a cualquier RH.
  const [editando, setEditando] = useState<Personal | null>(null);
  const dv = (campo: keyof Personal) => {
    const v = editando?.[campo];
    return v == null || typeof v === "boolean" ? "" : String(v);
  };
  const actualizar = useMutation({
    mutationFn: async ({ id, cambios }: { id: string; cambios: Record<string, unknown> }) => {
      const { data, error } = await supabase.from("personal").update(cambios).eq("id", id).select("id");
      if (error) throw error;
      if (!data || data.length === 0) throw new Error("No se pudo actualizar (sin permiso o el registro ya no existe)");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["rh-personal"] });
      queryClient.invalidateQueries({ queryKey: ["rh-personal-accesos"] });
      setEditando(null);
    },
    onError: (err) => setError((err as Error).message),
  });

  // Baja / reactivación: el registro se conserva (expediente, asignaciones y
  // contrataciones históricas siguen ligadas); solo cambia activo + motivo.
  const [bajaDe, setBajaDe] = useState<Personal | null>(null);
  const [mostrarBajas, setMostrarBajas] = useState(false);
  const cambiarEstado = useMutation({
    mutationFn: async (p: { id: string; activo: boolean; fecha_baja: string | null; motivo_baja: string | null; finiquito_entregado_en?: null }) => {
      const { id, ...cambios } = p;
      const { data, error } = await supabase.from("personal").update(cambios).eq("id", id).select("id");
      if (error) throw error;
      if (!data || data.length === 0) throw new Error("No se pudo actualizar (sin permiso o el registro ya no existe)");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["rh-personal"] });
      queryClient.invalidateQueries({ queryKey: ["rh-documentos-faltantes"] });
      queryClient.invalidateQueries({ queryKey: ["rh-expediente"] });
      setBajaDe(null);
    },
    onError: (err) => setError((err as Error).message),
  });

  function onSubmitBaja(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!bajaDe) return;
    setError(null);
    const fd = new FormData(e.currentTarget);
    const motivo = String(fd.get("motivo") ?? "otro");
    const nota = String(fd.get("nota") ?? "").trim();
    cambiarEstado.mutate({
      id: bajaDe.id,
      activo: false,
      fecha_baja: String(fd.get("fecha_baja") ?? hoyIso()),
      motivo_baja: nota ? `${motivo}: ${nota}` : motivo,
    });
  }

  // Área operativa (punto de equilibrio): RH marca quién es del equipo de
  // mantenimiento BBVA; el gasto de nómina de esas personas se atribuye ahí.
  const cambiarArea = useMutation({
    mutationFn: async (p: { id: string; area: string | null }) => {
      const { error } = await supabase.from("personal").update({ area: p.area }).eq("id", p.id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["rh-personal"] });
      queryClient.invalidateQueries({ queryKey: ["bbva-equilibrio-equipo"] });
    },
    onError: (err) => setError((err as Error).message),
  });

  const listado = (personal ?? []).filter((p) => mostrarBajas || p.activo);
  const { data: credenciales } = useCredencialesCliente();
  const credPorPersona = peorEstadoPorPersona(credenciales ?? [], hoyMx());
  const bajas = (personal ?? []).filter((p) => !p.activo).length;

  // Carta finiquito: toda baja la necesita. Se genera desde aquí con la
  // última contratación (patrón, puesto, sueldo) y se marca cuando se entregó.
  const finiquitosPendientes = (personal ?? []).filter((p) => !p.activo && !p.finiquito_entregado_en);
  const { data: contratacionesTodas } = useContrataciones();
  const empresaIds = Array.from(new Set((contratacionesTodas ?? []).map((c) => c.empresa_id)));
  const { data: perfilesLegales } = useQuery({
    queryKey: ["perfil-legal", empresaIds],
    enabled: empresaIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from("empresas_perfil_legal").select("*").in("empresa_id", empresaIds);
      if (error) throw error;
      return data as EmpresaPerfilLegal[];
    },
  });
  const [avisoVentana, setAvisoVentana] = useState<string | null>(null);
  function generarFiniquito(p: Personal) {
    const contratacion = (contratacionesTodas ?? []).find((c) => c.personal_id === p.id) ?? null; // ya vienen ordenadas por fecha_inicio desc
    const patron = contratacion
      ? patronDe(perfilesLegales, contratacion.empresa_id, contratacion.empresa?.nombre ?? null)
      : patronDe(undefined, "", null);
    const ok = abrirParaImprimir(htmlFiniquito(p, contratacion, patron));
    setAvisoVentana(ok ? null : "El navegador bloqueó la ventana. Permite ventanas emergentes para este sitio e inténtalo de nuevo.");
  }
  const marcarFiniquito = useMutation({
    mutationFn: async (p: { id: string; entregado: boolean }) => {
      const { data, error } = await supabase
        .from("personal")
        .update({ finiquito_entregado_en: p.entregado ? new Date().toISOString() : null })
        .eq("id", p.id)
        .select("id");
      if (error) throw error;
      if (!data || data.length === 0) throw new Error("No se pudo actualizar");
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["rh-personal"] }),
    onError: (err) => setError((err as Error).message),
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);
    const datos = {
      nombre: fd.get("nombre"),
      puesto: oVacio(fd, "puesto"),
      fecha_nacimiento: oVacio(fd, "fecha_nacimiento"),
      sexo: oVacio(fd, "sexo"),
      estado_civil: oVacio(fd, "estado_civil"),
      telefono: oVacio(fd, "telefono"),
      correo: oVacio(fd, "correo"),
      curp: oVacio(fd, "curp"),
      rfc: oVacio(fd, "rfc"),
      nss: oVacio(fd, "nss"),
      talla_camisa: oVacio(fd, "talla_camisa"),
      talla_pantalon: oVacio(fd, "talla_pantalon"),
      talla_calzado: oVacio(fd, "talla_calzado"),
      domicilio_particular: oVacio(fd, "domicilio_particular"),
      domicilio_notificaciones: oVacio(fd, "domicilio_notificaciones"),
      ine_numero_identificacion: oVacio(fd, "ine_numero_identificacion"),
      ine_clave_elector: oVacio(fd, "ine_clave_elector"),
      infonavit_tiene_credito: fd.get("infonavit_tiene_credito") === "on",
      infonavit_numero_credito: oVacio(fd, "infonavit_numero_credito"),
      contacto_emergencia_nombre: oVacio(fd, "contacto_emergencia_nombre"),
      contacto_emergencia_telefono: oVacio(fd, "contacto_emergencia_telefono"),
      contacto_emergencia_parentesco: oVacio(fd, "contacto_emergencia_parentesco"),
      beneficiario_nombre: oVacio(fd, "beneficiario_nombre"),
      beneficiario_parentesco: oVacio(fd, "beneficiario_parentesco"),
      fecha_ingreso: fd.get("fecha_ingreso"),
    };
    if (editando) actualizar.mutate({ id: editando.id, cambios: datos });
    else crear.mutate(datos);
  }

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm text-slate-500">{personal?.length ?? 0} persona(s) registrada(s).</p>
        <button
          onClick={() => {
            setEditando(null);
            setMostrarForm((v) => !v);
          }}
          className="rounded bg-slate-900 px-3 py-1.5 text-sm font-medium text-white"
        >
          {mostrarForm ? "Cancelar" : "+ Dar de alta"}
        </button>
      </div>

      <IndicadorExpedientes />

      <SolicitudesNda personal={personal ?? []} />

      {(mostrarForm || editando) && (
        <form key={editando?.id ?? "nuevo"} onSubmit={onSubmit} className="mb-6 max-w-3xl space-y-4 rounded border border-slate-200 bg-white p-4">
          {editando && <p className="text-sm font-semibold text-slate-800">Editar datos de {editando.nombre}</p>}
          <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold text-slate-700">Datos generales</legend>
            <div>
              <label className={etiquetaCampo}>Nombre completo *</label>
              <input name="nombre" defaultValue={dv("nombre")} required className={campoTexto} />
            </div>
            <div>
              <label className={etiquetaCampo}>Puesto</label>
              <input name="puesto" defaultValue={dv("puesto")} className={campoTexto} />
            </div>
            <div>
              <label className={etiquetaCampo}>Fecha de ingreso (primera contratación) *</label>
              <input type="date" name="fecha_ingreso" defaultValue={dv("fecha_ingreso")} required className={campoTexto} />
            </div>
            <div>
              <label className={etiquetaCampo}>Fecha de nacimiento</label>
              <input type="date" name="fecha_nacimiento" defaultValue={dv("fecha_nacimiento")} className={campoTexto} />
            </div>
            <div>
              <label className={etiquetaCampo}>Sexo</label>
              <select name="sexo" className={campoTexto} defaultValue={dv("sexo")}>
                <option value="">—</option>
                <option value="M">Masculino</option>
                <option value="F">Femenino</option>
              </select>
            </div>
            <div>
              <label className={etiquetaCampo}>Estado civil</label>
              <input name="estado_civil" defaultValue={dv("estado_civil")} className={campoTexto} />
            </div>
            <div>
              <label className={etiquetaCampo}>Teléfono</label>
              <input name="telefono" defaultValue={dv("telefono")} className={campoTexto} />
            </div>
            <div>
              <label className={etiquetaCampo}>Correo</label>
              <input type="email" name="correo" defaultValue={dv("correo")} className={campoTexto} />
            </div>
          </fieldset>

          <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold text-slate-700">Identidad y domicilios</legend>
            <div>
              <label className={etiquetaCampo}>CURP</label>
              <input name="curp" defaultValue={dv("curp")} className={campoTexto} />
            </div>
            <div>
              <label className={etiquetaCampo}>RFC</label>
              <input name="rfc" defaultValue={dv("rfc")} className={campoTexto} />
            </div>
            <div>
              <label className={etiquetaCampo}>NSS (Número de Seguridad Social)</label>
              <input name="nss" defaultValue={dv("nss")} inputMode="numeric" maxLength={11} placeholder="11 dígitos" className={campoTexto} />
            </div>
            <div>
              <label className={etiquetaCampo}>Domicilio particular</label>
              <input name="domicilio_particular" defaultValue={dv("domicilio_particular")} className={campoTexto} />
            </div>
            <div>
              <label className={etiquetaCampo}>Domicilio de notificaciones (si es distinto)</label>
              <input name="domicilio_notificaciones" defaultValue={dv("domicilio_notificaciones")} className={campoTexto} />
            </div>
            <div>
              <label className={etiquetaCampo}>INE — No. de identificación</label>
              <input name="ine_numero_identificacion" defaultValue={dv("ine_numero_identificacion")} className={campoTexto} />
            </div>
            <div>
              <label className={etiquetaCampo}>INE — Clave de elector</label>
              <input name="ine_clave_elector" defaultValue={dv("ine_clave_elector")} className={campoTexto} />
            </div>
          </fieldset>

          <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <legend className="mb-2 text-sm font-semibold text-slate-700">Tallas (uniforme y equipo de protección)</legend>
            <div>
              <label className={etiquetaCampo}>Camisa / playera</label>
              <input name="talla_camisa" defaultValue={dv("talla_camisa")} list="tallas-camisa" placeholder="CH, M, G, XL…" className={campoTexto} />
            </div>
            <div>
              <label className={etiquetaCampo}>Pantalón</label>
              <input name="talla_pantalon" defaultValue={dv("talla_pantalon")} placeholder="Ej. 32" className={campoTexto} />
            </div>
            <div>
              <label className={etiquetaCampo}>Calzado</label>
              <input name="talla_calzado" defaultValue={dv("talla_calzado")} placeholder="Ej. 27" className={campoTexto} />
            </div>
            <datalist id="tallas-camisa">
              {["XCH", "CH", "M", "G", "XG", "XXG"].map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </fieldset>

          <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold text-slate-700">INFONAVIT</legend>
            <div className="flex items-center gap-2 pt-5">
              <input type="checkbox" name="infonavit_tiene_credito" id="infonavit_tiene_credito" defaultChecked={!!editando?.infonavit_tiene_credito} />
              <label htmlFor="infonavit_tiene_credito" className="text-sm text-slate-700">
                Tiene crédito INFONAVIT
              </label>
            </div>
            <div>
              <label className={etiquetaCampo}>No. de crédito</label>
              <input name="infonavit_numero_credito" defaultValue={dv("infonavit_numero_credito")} className={campoTexto} />
            </div>
          </fieldset>

          <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <legend className="mb-2 text-sm font-semibold text-slate-700">Contacto de emergencia (obligatorio)</legend>
            <div>
              <label className={etiquetaCampo}>Nombre *</label>
              <input name="contacto_emergencia_nombre" defaultValue={dv("contacto_emergencia_nombre")} required className={campoTexto} />
            </div>
            <div>
              <label className={etiquetaCampo}>Teléfono *</label>
              <input name="contacto_emergencia_telefono" defaultValue={dv("contacto_emergencia_telefono")} required pattern="[0-9 +()-]{7,}" title="Teléfono de al menos 7 dígitos" className={campoTexto} />
            </div>
            <div>
              <label className={etiquetaCampo}>Parentesco *</label>
              <input name="contacto_emergencia_parentesco" defaultValue={dv("contacto_emergencia_parentesco")} required className={campoTexto} />
            </div>
          </fieldset>

          <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold text-slate-700">Beneficiario (Art. 25/501 LFT)</legend>
            <div>
              <label className={etiquetaCampo}>Nombre</label>
              <input name="beneficiario_nombre" defaultValue={dv("beneficiario_nombre")} className={campoTexto} />
            </div>
            <div>
              <label className={etiquetaCampo}>Parentesco</label>
              <input name="beneficiario_parentesco" defaultValue={dv("beneficiario_parentesco")} className={campoTexto} />
            </div>
          </fieldset>

          {error && <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

          <div className="flex gap-2">
            <button disabled={crear.isPending || actualizar.isPending} className="rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
              {crear.isPending || actualizar.isPending ? "Guardando…" : editando ? "Guardar cambios" : "Guardar"}
            </button>
            {editando && (
              <button type="button" onClick={() => setEditando(null)} className="rounded border border-slate-300 px-4 py-2 text-sm text-slate-700">
                Cancelar
              </button>
            )}
          </div>
        </form>
      )}

      {isLoading && <p className="text-sm text-slate-400">Cargando…</p>}

      {bajaDe && (
        <form onSubmit={onSubmitBaja} className="space-y-3 rounded border border-amber-300 bg-amber-50 p-4">
          <p className="text-sm font-medium text-slate-800">Dar de baja a {bajaDe.nombre}</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className={etiquetaCampo}>Fecha de baja</label>
              <input type="date" name="fecha_baja" required defaultValue={hoyIso()} className={campoTexto} />
            </div>
            <div>
              <label className={etiquetaCampo}>Motivo</label>
              <select name="motivo" required className={campoTexto}>
                <option value="renuncia">Renuncia</option>
                <option value="termino_contrato">Término de contrato</option>
                <option value="despido">Despido</option>
                <option value="abandono">Abandono de trabajo</option>
                <option value="otro">Otro</option>
              </select>
            </div>
            <div>
              <label className={etiquetaCampo}>Nota (opcional)</label>
              <input name="nota" className={campoTexto} placeholder="Ej. se va a otra empresa" />
            </div>
          </div>
          <p className="text-xs text-slate-600">
            El registro no se borra: expediente, asignaciones y contrataciones quedan como historial. Deja de aparecer en asignaciones
            diarias y en expedientes incompletos, y se puede reactivar si regresa. <b>Al confirmar, recuerda elaborar la carta finiquito</b>:
            queda como pendiente aquí mismo hasta que la marques entregada.
          </p>
          {error && <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <div className="flex gap-2">
            <button disabled={cambiarEstado.isPending} className="rounded bg-amber-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
              {cambiarEstado.isPending ? "Guardando…" : "Confirmar baja"}
            </button>
            <button type="button" onClick={() => setBajaDe(null)} className="rounded border border-slate-300 px-4 py-2 text-sm text-slate-700">
              Cancelar
            </button>
          </div>
        </form>
      )}

      {!mostrarForm && !editando && !bajaDe && error && <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {finiquitosPendientes.length > 0 && (
        <div className="rounded border border-amber-300 bg-amber-50 p-4">
          <p className="text-sm font-medium text-amber-900">
            Carta finiquito pendiente ({finiquitosPendientes.length}): al dar de baja hay que elaborarla, firmarla y guardarla en el expediente.
          </p>
          {avisoVentana && <p className="mt-1 text-xs text-amber-800">{avisoVentana}</p>}
          <ul className="mt-2 space-y-1">
            {finiquitosPendientes.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  {p.nombre}
                  <span className="text-slate-500">
                    {" "}
                    · baja {p.fecha_baja ?? ""}
                    {p.motivo_baja ? ` · ${p.motivo_baja.replace(/_/g, " ")}` : ""}
                  </span>
                </span>
                <span className="flex gap-3">
                  <button type="button" onClick={() => generarFiniquito(p)} className="text-xs font-medium text-amber-800 hover:underline">
                    Generar carta finiquito
                  </button>
                  <button
                    type="button"
                    disabled={marcarFiniquito.isPending}
                    onClick={() => marcarFiniquito.mutate({ id: p.id, entregado: true })}
                    className="text-xs text-slate-700 hover:underline disabled:opacity-50"
                  >
                    Ya se entregó
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {bajas > 0 && (
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" checked={mostrarBajas} onChange={(e) => setMostrarBajas(e.target.checked)} />
          Mostrar bajas ({bajas})
        </label>
      )}

      <div className="overflow-x-auto rounded border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
            <tr>
              <th className="px-3 py-2">Nombre</th>
              <th className="px-3 py-2">Puesto</th>
              <th className="px-3 py-2">Fecha de ingreso</th>
              <th className="px-3 py-2">Teléfono</th>
              <th className="px-3 py-2">Estatus</th>
              <th className="px-3 py-2">Área</th>
              <th className="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {listado.map((p) => (
              <tr key={p.id} className={`border-t border-slate-100 ${p.activo ? "" : "text-slate-400"}`}>
                <td className="px-3 py-2">
                  <Link to={`/rh?tab=documentos&personal=${p.id}`} className="font-medium text-slate-900 underline decoration-slate-300 hover:decoration-slate-900" title="Abrir su expediente (todos sus documentos)">
                    {p.nombre}
                  </Link>
                  {p.activo && (!p.contacto_emergencia_nombre || !p.contacto_emergencia_telefono) && (
                    <span className="ml-2 rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-medium text-red-700" title="Falta capturar nombre y teléfono del contacto de emergencia">
                      sin contacto de emergencia
                    </span>
                  )}
                  {(() => {
                    const cr = credPorPersona.get(p.id);
                    if (!cr || !p.activo || (cr.estado !== "vencida" && cr.estado !== "por_vencer")) return null;
                    return (
                      <Link
                        to={`/rh?tab=documentos&personal=${p.id}`}
                        className={`ml-2 rounded border px-1.5 py-0.5 text-[10px] font-medium ${COLOR_ESTADO[cr.estado]}`}
                        title="Credenciales de clientes: ver en su expediente"
                      >
                        {cr.estado === "vencida" ? "credencial de cliente vencida" : "credencial de cliente por vencer"}
                      </Link>
                    );
                  })()}
                </td>
                <td className="px-3 py-2">
                  {p.puesto ?? "—"}
                  {(p.talla_camisa || p.talla_pantalon || p.talla_calzado) && (
                    <div className="text-[11px] text-slate-500">
                      Tallas: {[p.talla_camisa && `camisa ${p.talla_camisa}`, p.talla_pantalon && `pantalón ${p.talla_pantalon}`, p.talla_calzado && `calzado ${p.talla_calzado}`].filter(Boolean).join(" · ")}
                    </div>
                  )}
                </td>
                <td className="px-3 py-2">{p.fecha_ingreso}</td>
                <td className="px-3 py-2">{p.telefono ?? "—"}</td>
                <td className="px-3 py-2">
                  {p.activo
                    ? "Activo"
                    : `Baja ${p.fecha_baja ?? ""}${p.motivo_baja ? ` · ${p.motivo_baja.replace(/_/g, " ")}` : ""}${p.finiquito_entregado_en ? " · finiquito entregado" : " · finiquito pendiente"}`}
                </td>
                <td className="px-3 py-2">
                  <select
                    value={p.area ?? ""}
                    disabled={!p.activo || cambiarArea.isPending}
                    onChange={(e) => cambiarArea.mutate({ id: p.id, area: e.target.value || null })}
                    className="rounded border border-slate-300 px-1 py-0.5 text-xs"
                    title="Área. Mantenimiento BBVA alimenta el punto de equilibrio de esa área."
                  >
                    <option value="">—</option>
                    <option value="operativo">Operativo</option>
                    <option value="administrativo">Administrativo</option>
                    <option value="bbva_puebla">Mantenimiento BBVA</option>
                  </select>
                </td>
                <td className="px-3 py-2 text-right">
                  {p.activo ? (
                    <span className="flex justify-end gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setError(null);
                          setMostrarForm(false);
                          setBajaDe(null);
                          setEditando(p);
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                        className="text-xs text-slate-700 hover:underline"
                      >
                        Editar
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setError(null);
                          setMostrarForm(false);
                          setEditando(null);
                          setBajaDe(p);
                        }}
                        className="text-xs text-amber-700 hover:underline"
                      >
                        Dar de baja
                      </button>
                    </span>
                  ) : (
                    <span className="flex justify-end gap-3">
                      <button type="button" onClick={() => generarFiniquito(p)} className="text-xs text-amber-800 hover:underline">
                        Carta finiquito
                      </button>
                      <button
                        type="button"
                        disabled={cambiarEstado.isPending}
                        onClick={() => {
                          setError(null);
                          cambiarEstado.mutate({ id: p.id, activo: true, fecha_baja: null, motivo_baja: null, finiquito_entregado_en: null });
                        }}
                        className="text-xs text-slate-700 hover:underline disabled:opacity-50"
                      >
                        Reactivar
                      </button>
                    </span>
                  )}
                </td>
              </tr>
            ))}
            {listado.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-slate-400">
                  {personal?.length === 0 ? "Todavía no hay personal registrado." : "No hay personal activo."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Asignaciones diarias ("mover personal") ─────────────────────────────

function hoyIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function useAsignacionesDelDia(fecha: string) {
  return useQuery({
    queryKey: ["rh-asignaciones", fecha],
    enabled: !!fecha,
    queryFn: async () => {
      const { data, error } = await supabase.from("asignaciones_diarias").select("*").eq("fecha", fecha);
      if (error) throw error;
      return data as AsignacionDiaria[];
    },
  });
}

function PestanaAsignaciones() {
  const [fecha, setFecha] = useState(hoyIso());
  const { data: personal } = usePersonal();
  const { data: empresas } = useEmpresas();
  const { data: asignaciones, isLoading } = useAsignacionesDelDia(fecha);
  const queryClient = useQueryClient();

  const [aviso, setAviso] = useState<{ tipo: "ok" | "error"; texto: string } | null>(null);

  const guardar = useMutation({
    mutationFn: async (payload: { personal_id: string; fecha: string; empresa_id: string; proyecto: string | null; nombre: string }) => {
      const { nombre: _nombre, ...fila } = payload;
      const { error } = await supabase.from("asignaciones_diarias").upsert(fila, { onConflict: "personal_id,fecha" });
      if (error) throw error;
      return payload.nombre;
    },
    onSuccess: (nombre) => {
      setAviso({ tipo: "ok", texto: `Asignación de ${nombre} guardada.` });
      queryClient.invalidateQueries({ queryKey: ["rh-asignaciones", fecha] });
      queryClient.invalidateQueries({ queryKey: ["asistencia-semanal"] });
    },
    onError: (err) => setAviso({ tipo: "error", texto: `No se guardó: ${(err as Error).message}` }),
  });

  const quitar = useMutation({
    mutationFn: async (personalId: string) => {
      const { error } = await supabase.from("asignaciones_diarias").delete().eq("personal_id", personalId).eq("fecha", fecha);
      if (error) throw error;
    },
    onSuccess: () => {
      setAviso({ tipo: "ok", texto: "Asignación quitada." });
      queryClient.invalidateQueries({ queryKey: ["rh-asignaciones", fecha] });
    },
    onError: (err) => setAviso({ tipo: "error", texto: `No se quitó: ${(err as Error).message}` }),
  });

  const personalActivo = personal?.filter((p) => p.activo) ?? [];
  const asignacionPorPersonal = new Map((asignaciones ?? []).map((a) => [a.personal_id, a]));

  return (
    <div>
      <div className="mb-4 flex items-center gap-3">
        <label className="text-sm font-medium text-slate-700">Día:</label>
        <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} className="rounded border border-slate-300 px-2 py-1.5 text-sm" />
      </div>
      <p className="mb-3 text-xs text-slate-500">
        Asigna a qué empresa/obra trabajó cada persona ese día -- es la base del prorrateo inter-empresa. Cambiar la
        empresa y guardar reasigna el día completo (no crea un segundo renglón).
      </p>

      {isLoading && <p className="text-sm text-slate-400">Cargando…</p>}
      {aviso && (
        <p className={`mb-3 rounded border px-3 py-2 text-sm ${aviso.tipo === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-red-200 bg-red-50 text-red-700"}`}>
          {aviso.texto}
        </p>
      )}

      <div className="overflow-x-auto rounded border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
            <tr>
              <th className="px-3 py-2">Persona</th>
              <th className="px-3 py-2">Empresa / obra ese día</th>
              <th className="px-3 py-2">Proyecto (obra específica)</th>
              <th className="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {/* Las filas se montan hasta que llegan las asignaciones del día y
                se remontan al cambiar de día o al guardar: antes se quedaban
                con el valor inicial vacío y parecía que "no guardaba". */}
            {asignaciones &&
              personalActivo.map((p) => {
                const a = asignacionPorPersonal.get(p.id);
                return (
                  <FilaAsignacion
                    key={`${p.id}-${fecha}-${a?.empresa_id ?? ""}-${a?.proyecto ?? ""}`}
                    personal={p}
                    fecha={fecha}
                    asignacion={a}
                    empresas={empresas ?? []}
                    guardando={guardar.isPending || quitar.isPending}
                    onGuardar={(empresaId, proyecto) => guardar.mutate({ personal_id: p.id, fecha, empresa_id: empresaId, proyecto, nombre: p.nombre })}
                    onQuitar={() => quitar.mutate(p.id)}
                  />
                );
              })}
            {personalActivo.length === 0 && (
              <tr>
                <td colSpan={4} className="px-3 py-6 text-center text-slate-400">
                  No hay personal activo. Da de alta a alguien en la pestaña "Personal".
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function FilaAsignacion({
  personal,
  asignacion,
  empresas,
  guardando,
  onGuardar,
  onQuitar,
}: {
  personal: Personal;
  fecha: string;
  asignacion: AsignacionDiaria | undefined;
  empresas: { id: string; nombre: string }[];
  guardando: boolean;
  onGuardar: (empresaId: string, proyecto: string | null) => void;
  onQuitar: () => void;
}) {
  const [empresaId, setEmpresaId] = useState(asignacion?.empresa_id ?? "");
  const [proyecto, setProyecto] = useState(asignacion?.proyecto ?? "");
  const sinCambios = empresaId === (asignacion?.empresa_id ?? "") && proyecto.trim() === (asignacion?.proyecto ?? "");

  return (
    <tr className="border-t border-slate-100">
      <td className="px-3 py-2">{personal.nombre}</td>
      <td className="px-3 py-2">
        <select value={empresaId} onChange={(e) => setEmpresaId(e.target.value)} className="rounded border border-slate-300 px-2 py-1 text-sm">
          <option value="">— sin asignar —</option>
          {empresas.map((e) => (
            <option key={e.id} value={e.id}>
              {e.nombre}
            </option>
          ))}
        </select>
      </td>
      <td className="px-3 py-2">
        <input value={proyecto} onChange={(e) => setProyecto(e.target.value)} placeholder="opcional" className="w-full rounded border border-slate-300 px-2 py-1 text-sm" />
      </td>
      <td className="px-3 py-2">
        <button
          onClick={() => (empresaId ? onGuardar(empresaId, proyecto.trim() || null) : onQuitar())}
          disabled={guardando || sinCambios}
          className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
        >
          {asignacion && sinCambios ? "Guardado" : "Guardar"}
        </button>
      </td>
    </tr>
  );
}

// ── Contrataciones ───────────────────────────────────────────────────────

const TIPOS_CONTRATO: { valor: TipoContrato; etiqueta: string }[] = [
  { valor: "laboral_determinado", etiqueta: "Contrato laboral (tiempo determinado)" },
  { valor: "laboral_indeterminado", etiqueta: "Contrato laboral (tiempo indeterminado)" },
  { valor: "prestacion_servicios", etiqueta: "Prestación de servicios" },
  { valor: "confidencialidad", etiqueta: "Confidencialidad" },
];

const ETIQUETA_TIPO_CONTRATO: Record<TipoContrato, string> = Object.fromEntries(
  TIPOS_CONTRATO.map((t) => [t.valor, t.etiqueta]),
) as Record<TipoContrato, string>;

function useContrataciones() {
  return useQuery({
    queryKey: ["rh-contrataciones"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("contrataciones")
        .select("*, personal:personal_id(nombre), empresa:empresa_id(nombre)")
        .order("fecha_inicio", { ascending: false });
      if (error) throw error;
      return data as ContratacionLista[];
    },
  });
}

type ContratacionLista = Contratacion & { personal: { nombre: string } | null; empresa: { nombre: string } | null };

/** Estado del acceso al sistema de la persona contratada (cuenta creada o
 * qué falta del expediente); la gestión completa vive en la pestaña
 * "Accesos al sistema". */
function AccesoContratacion({ personalId }: { personalId: string }) {
  const { data } = useQuery({
    queryKey: ["rh-personal-accesos"],
    queryFn: async () => {
      const { data, error } = await supabase.from("v_personal_accesos").select("personal_id, profile_id, rol, docs_indispensables").eq("activo", true);
      if (error) throw error;
      return data as { personal_id: string; profile_id: string | null; rol: string | null; docs_indispensables: number }[];
    },
  });
  const p = data?.find((x) => x.personal_id === personalId);
  if (!p) return <span className="text-slate-400">—</span>;
  if (p.profile_id) return <span className="text-emerald-700">Cuenta creada · rol {p.rol}</span>;
  if (Number(p.docs_indispensables) >= 3) return <span className="text-sky-700">Expediente completo · crear en "Accesos al sistema"</span>;
  return <span className="text-amber-700">Faltan documentos indispensables ({p.docs_indispensables}/3)</span>;
}

function PestanaContrataciones() {
  const { data: personal } = usePersonal();
  const { data: empresas } = useEmpresas();
  const { data: contrataciones, isLoading } = useContrataciones();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  // Salarios del formulario: el real (fiscal + no fiscal) se muestra en una
  // casilla que no se edita.
  const [frecuenciaForm, setFrecuenciaForm] = useState<FrecuenciaPago>("semanal");
  const [tipoForm, setTipoForm] = useState<TipoContrato>("laboral_determinado");
  const indeterminado = tipoForm === "laboral_indeterminado";
  const { perfil } = useAuth();
  const corrigeSueldos = perfil?.rol === "admin" || (perfil?.modulos ?? []).includes("rh_sueldos");
  const [corrigiendo, setCorrigiendo] = useState<ContratacionLista | null>(null);
  const [fiscalTxt, setFiscalTxt] = useState("");
  const [noFiscalTxt, setNoFiscalTxt] = useState("");
  const numeroOVacio = (t: string) => (t.trim() === "" ? null : Number(t));
  const real = salarioReal(frecuenciaForm, numeroOVacio(fiscalTxt), numeroOVacio(noFiscalTxt));
  const [bajaDe, setBajaDe] = useState<ContratacionLista | null>(null);
  const [verBajas, setVerBajas] = useState(false);

  const crear = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      const { error } = await supabase.from("contrataciones").insert(payload);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["rh-contrataciones"] });
    },
    onError: (err) => setError((err as Error).message),
  });

  // Baja del contrato (RH): estatus 'rescindido' con fecha y motivo; la base
  // guarda quién y cuándo. Opcionalmente también da de baja a la persona.
  const darBaja = useMutation({
    mutationFn: async (v: { contrato: ContratacionLista; fecha: string; motivo: string; bajaPersona: boolean }) => {
      const { data, error } = await supabase
        .from("contrataciones")
        .update({ estatus: "rescindido", baja_fecha: v.fecha, baja_motivo: v.motivo })
        .eq("id", v.contrato.id)
        .select("id");
      if (error) throw error;
      if (!data || data.length === 0) throw new Error("No se pudo dar de baja el contrato (sin permiso).");
      if (v.bajaPersona) {
        const { error: e2 } = await supabase
          .from("personal")
          .update({ activo: false, fecha_baja: v.fecha, motivo_baja: v.motivo })
          .eq("id", v.contrato.personal_id);
        if (e2) throw new Error(`El contrato quedó dado de baja, pero no la persona: ${e2.message}`);
      }
    },
    onSuccess: () => {
      setBajaDe(null);
      queryClient.invalidateQueries({ queryKey: ["rh-contrataciones"] });
      queryClient.invalidateQueries({ queryKey: ["rh-personal"] });
    },
    onError: (err) => setError((err as Error).message),
  });

  const reactivar = useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase.from("contrataciones").update({ estatus: "vigente" }).eq("id", id).select("id");
      if (error) throw error;
      if (!data || data.length === 0) throw new Error("No se pudo reactivar el contrato (sin permiso).");
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["rh-contrataciones"] }),
    onError: (err) => setError((err as Error).message),
  });

  function onSubmitBaja(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!bajaDe) return;
    setError(null);
    const fd = new FormData(e.currentTarget);
    const motivo = String(fd.get("motivo") ?? "otro");
    const nota = String(fd.get("nota") ?? "").trim();
    darBaja.mutate({
      contrato: bajaDe,
      fecha: String(fd.get("fecha_baja") || hoyIso()),
      motivo: nota ? `${motivo}: ${nota}` : motivo,
      bajaPersona: fd.get("baja_persona") === "on",
    });
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);
    const frecuencia = (fd.get("frecuencia_pago") === "quincenal" ? "quincenal" : "semanal") as FrecuenciaPago;
    const fiscal = numeroOVacio(fiscalTxt);
    const noFiscal = numeroOVacio(noFiscalTxt);
    const problema = revisarSalarios(fiscal, noFiscal);
    if (problema) {
      setError(problema);
      return;
    }
    const form = e.currentTarget;
    crear.mutate(
      {
        personal_id: fd.get("personal_id"),
        empresa_id: fd.get("empresa_id"),
        puesto: fd.get("puesto"),
        frecuencia_pago: frecuencia,
        sueldo_periodo: fiscal,
        sueldo_semanal: fiscal == null ? null : sueldoSemanalDesde(frecuencia, fiscal),
        sueldo_no_fiscal_periodo: noFiscal,
        fecha_inicio: fd.get("fecha_inicio"),
        duracion_dias: indeterminado ? null : Number(fd.get("duracion_dias")),
        tipo_contrato: tipoForm,
      },
      {
        onSuccess: () => {
          form.reset();
          setFiscalTxt("");
          setNoFiscalTxt("");
          setFrecuenciaForm("semanal");
          setTipoForm("laboral_determinado");
        },
      },
    );
  }

  const lista = (contrataciones ?? []).filter((c) => verBajas || c.estatus !== "rescindido");
  const nBajas = (contrataciones ?? []).filter((c) => c.estatus === "rescindido").length;
  const periodoTxt = frecuenciaForm === "quincenal" ? "quincenal" : "semanal";

  return (
    <div>
      <form onSubmit={onSubmit} className="mb-6 grid max-w-3xl grid-cols-1 gap-3 rounded border border-slate-200 bg-white p-4 sm:grid-cols-3">
        <div>
          <label className={etiquetaCampo}>Persona *</label>
          <select name="personal_id" required className={campoTexto} defaultValue="">
            <option value="" disabled>
              Selecciona…
            </option>
            {personal?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={etiquetaCampo}>Empresa (patrón que firma) *</label>
          <select name="empresa_id" required className={campoTexto} defaultValue="">
            <option value="" disabled>
              Selecciona…
            </option>
            {empresas?.map((e) => (
              <option key={e.id} value={e.id}>
                {e.nombre}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={etiquetaCampo}>Tipo de contrato *</label>
          <select name="tipo_contrato" required className={campoTexto} value={tipoForm} onChange={(e) => setTipoForm(e.target.value as TipoContrato)}>
            {TIPOS_CONTRATO.map((t) => (
              <option key={t.valor} value={t.valor}>
                {t.etiqueta}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={etiquetaCampo}>Puesto *</label>
          <input name="puesto" required className={campoTexto} />
        </div>
        <div>
          <label className={etiquetaCampo}>Frecuencia de pago *</label>
          <select name="frecuencia_pago" required className={campoTexto} value={frecuenciaForm} onChange={(e) => setFrecuenciaForm(e.target.value === "quincenal" ? "quincenal" : "semanal")}>
            <option value="semanal">Semanal</option>
            <option value="quincenal">Quincenal</option>
          </select>
        </div>
        <div>
          <label className={etiquetaCampo}>Salario fiscal por periodo</label>
          <input type="number" step="0.01" min="0.01" name="sueldo_periodo" value={fiscalTxt} onChange={(e) => setFiscalTxt(e.target.value)} className={campoTexto} />
          <p className="mt-0.5 text-[11px] text-slate-500">Opcional. Es el único que aparece en el contrato (semana o quincena).</p>
        </div>
        <div>
          <label className={etiquetaCampo}>Salario no fiscal por periodo</label>
          <input type="number" step="0.01" min="0" name="sueldo_no_fiscal_periodo" value={noFiscalTxt} onChange={(e) => setNoFiscalTxt(e.target.value)} className={campoTexto} />
          <p className="mt-0.5 text-[11px] text-slate-500">No va en el contrato; solo para nómina interna.</p>
        </div>
        <div>
          <label className={etiquetaCampo}>Salario real por periodo (suma)</label>
          <input
            readOnly
            tabIndex={-1}
            aria-readonly="true"
            value={real.periodo > 0 ? `$${real.periodo.toLocaleString("es-MX", { minimumFractionDigits: 2 })} ${periodoTxt}` : "—"}
            className={`${campoTexto} cursor-not-allowed bg-slate-100 font-semibold text-slate-900`}
          />
          <p className="mt-0.5 text-[11px] text-slate-500">
            Fiscal + no fiscal; se calcula solo.{frecuenciaForm === "quincenal" && real.periodo > 0 ? ` ≈ $${real.semanal.toLocaleString("es-MX")} semanal.` : ""}
          </p>
        </div>
        <div>
          <label className={etiquetaCampo}>Fecha de inicio *</label>
          <input type="date" name="fecha_inicio" required className={campoTexto} />
        </div>
        {!indeterminado && (
          <div>
            <label className={etiquetaCampo}>Duración (días) *</label>
            <input type="number" min="1" name="duracion_dias" required className={campoTexto} />
          </div>
        )}
        <div className="sm:col-span-3">
          {error && <p className="mb-2 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <button disabled={crear.isPending} className="rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
            {crear.isPending ? "Guardando…" : "Registrar contrato"}
          </button>
        </div>
      </form>

      {isLoading && <p className="text-sm text-slate-400">Cargando…</p>}

      {corrigiendo && (
        <CorregirSueldo
          contrato={corrigiendo}
          onCerrar={() => setCorrigiendo(null)}
          onGuardado={() => {
            setCorrigiendo(null);
            queryClient.invalidateQueries({ queryKey: ["rh-contrataciones"] });
          }}
        />
      )}

      {bajaDe && (
        <form onSubmit={onSubmitBaja} className="mb-4 max-w-3xl space-y-3 rounded border border-amber-300 bg-amber-50 p-4">
          <p className="text-sm font-medium text-slate-800">
            Dar de baja el contrato de {bajaDe.personal?.nombre ?? "la persona"} · {bajaDe.empresa?.nombre ?? ""} · {bajaDe.puesto}
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className={etiquetaCampo}>Fecha de baja</label>
              <input type="date" name="fecha_baja" required defaultValue={hoyIso()} className={campoTexto} />
            </div>
            <div>
              <label className={etiquetaCampo}>Motivo</label>
              <select name="motivo" required className={campoTexto}>
                <option value="renuncia">Renuncia</option>
                <option value="termino_contrato">Término de contrato</option>
                <option value="despido">Despido</option>
                <option value="abandono">Abandono de trabajo</option>
                <option value="mutuo_acuerdo">Mutuo acuerdo</option>
                <option value="cambio_contrato">Cambio de contrato o de empresa</option>
                <option value="otro">Otro</option>
              </select>
            </div>
            <div>
              <label className={etiquetaCampo}>Nota (opcional)</label>
              <input name="nota" className={campoTexto} placeholder="Ej. pasa a contrato indeterminado" />
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" name="baja_persona" defaultChecked />
            Dar de baja también a la persona: deja de estar activa en Personal, sus documentos pasan a "Archivados" y queda pendiente su carta finiquito
          </label>
          <p className="text-xs text-slate-600">El contrato no se borra: queda en la lista como "baja" con la fecha, el motivo y quién la dio. Se puede reactivar.</p>
          {error && <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <div className="flex gap-2">
            <button disabled={darBaja.isPending} className="rounded bg-amber-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
              {darBaja.isPending ? "Guardando…" : "Confirmar baja del contrato"}
            </button>
            <button type="button" onClick={() => setBajaDe(null)} className="rounded border border-slate-300 px-4 py-2 text-sm text-slate-700">
              Cancelar
            </button>
          </div>
        </form>
      )}

      {nBajas > 0 && (
        <label className="mb-2 flex items-center gap-2 text-xs text-slate-600">
          <input type="checkbox" checked={verBajas} onChange={(e) => setVerBajas(e.target.checked)} />
          Mostrar contratos dados de baja ({nBajas})
        </label>
      )}

      <div className="overflow-x-auto rounded border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
            <tr>
              <th className="px-3 py-2">Persona</th>
              <th className="px-3 py-2">Empresa (patrón)</th>
              <th className="px-3 py-2">Tipo de contrato</th>
              <th className="px-3 py-2">Puesto</th>
              <th className="px-3 py-2 text-right">Sueldo</th>
              <th className="px-3 py-2">Inicio</th>
              <th className="px-3 py-2">Fin</th>
              <th className="px-3 py-2">Estatus</th>
              <th className="px-3 py-2">Acceso al sistema</th>
              <th className="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {lista.map((c) => (
              <tr key={c.id} className={`border-t border-slate-100 ${c.estatus === "rescindido" ? "bg-slate-50 text-slate-500" : ""}`}>
                <td className="px-3 py-2">{c.personal?.nombre ?? "—"}</td>
                <td className="px-3 py-2">{c.empresa?.nombre ?? "—"}</td>
                <td className="px-3 py-2">{ETIQUETA_TIPO_CONTRATO[c.tipo_contrato] ?? c.tipo_contrato}</td>
                <td className="px-3 py-2">{c.puesto}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right">
                  <div className="font-medium text-slate-900">
                    ${Number(c.sueldo_total_periodo ?? 0).toLocaleString("es-MX")} {c.frecuencia_pago === "quincenal" ? "quincenal" : "semanal"}
                    <span className="ml-1 text-[11px] font-normal text-slate-400">real</span>
                  </div>
                  <div className="text-xs text-slate-500">
                    fiscal {c.sueldo_periodo != null ? `$${Number(c.sueldo_periodo).toLocaleString("es-MX")}` : "—"}
                    {" · "}no fiscal {c.sueldo_no_fiscal_periodo != null ? `$${Number(c.sueldo_no_fiscal_periodo).toLocaleString("es-MX")}` : "—"}
                  </div>
                  {c.frecuencia_pago === "quincenal" && <div className="text-xs text-slate-400">≈ ${Number(c.sueldo_total_semanal ?? 0).toLocaleString("es-MX")} semanal</div>}
                  {c.sueldo_corregido_por_nombre && <div className="text-[11px] text-slate-400">corrigió {c.sueldo_corregido_por_nombre}</div>}
                  {corrigeSueldos && (
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setCorrigiendo(c);
                        window.scrollTo({ top: 0, behavior: "smooth" });
                      }}
                      className="mt-0.5 text-[11px] text-sky-700 underline"
                    >
                      corregir sueldo
                    </button>
                  )}
                </td>
                <td className="px-3 py-2">{c.fecha_inicio}</td>
                <td className="px-3 py-2">{c.fecha_fin ?? <span className="text-slate-500">indefinido</span>}</td>
                <td className="px-3 py-2">
                  {c.estatus === "rescindido" ? (
                    <span className="text-xs">
                      <span className="font-medium text-amber-800">baja {c.baja_fecha ?? ""}</span>
                      {c.baja_motivo && <div>{c.baja_motivo.replace(/_/g, " ")}</div>}
                      {c.baja_por_nombre && <div className="text-slate-400">por {c.baja_por_nombre}</div>}
                    </span>
                  ) : (
                    c.estatus
                  )}
                </td>
                <td className="px-3 py-2 text-xs">
                  <AccesoContratacion personalId={c.personal_id} />
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right">
                  {c.estatus === "rescindido" ? (
                    <button
                      type="button"
                      disabled={reactivar.isPending}
                      onClick={() => {
                        if (window.confirm(`¿Reactivar el contrato de ${c.personal?.nombre ?? "esta persona"}?`)) reactivar.mutate(c.id);
                      }}
                      className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-700 hover:bg-slate-100"
                    >
                      Reactivar
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setBajaDe(c);
                        window.scrollTo({ top: 0, behavior: "smooth" });
                      }}
                      className="rounded border border-amber-300 px-2 py-1 text-xs text-amber-800 hover:bg-amber-50"
                    >
                      Dar de baja
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {lista.length === 0 && !isLoading && (
              <tr>
                <td colSpan={10} className="px-3 py-6 text-center text-slate-400">
                  Todavía no hay contrataciones registradas.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}


/** Corrección de salarios de un contrato ya capturado: solo quien tiene el
 * permiso por persona 'rh_sueldos' (Eréndira) o admin; la base lo exige
 * (trigger contrataciones_guarda_sueldos) y guarda quién corrigió. */
function CorregirSueldo({ contrato, onCerrar, onGuardado }: { contrato: ContratacionLista; onCerrar: () => void; onGuardado: () => void }) {
  const [frecuencia, setFrecuencia] = useState<FrecuenciaPago>(contrato.frecuencia_pago);
  const [fiscalTxt, setFiscalTxt] = useState(contrato.sueldo_periodo != null ? String(contrato.sueldo_periodo) : "");
  const [noFiscalTxt, setNoFiscalTxt] = useState(contrato.sueldo_no_fiscal_periodo != null ? String(contrato.sueldo_no_fiscal_periodo) : "");
  const [error, setError] = useState<string | null>(null);
  const num = (t: string) => (t.trim() === "" ? null : Number(t));
  const real = salarioReal(frecuencia, num(fiscalTxt), num(noFiscalTxt));
  const guardar = useMutation({
    mutationFn: async () => {
      const fiscal = num(fiscalTxt);
      const noFiscal = num(noFiscalTxt);
      const problema = revisarSalarios(fiscal, noFiscal);
      if (problema) throw new Error(problema);
      const { data, error } = await supabase
        .from("contrataciones")
        .update({
          frecuencia_pago: frecuencia,
          sueldo_periodo: fiscal,
          sueldo_semanal: fiscal == null ? null : sueldoSemanalDesde(frecuencia, fiscal),
          sueldo_no_fiscal_periodo: noFiscal,
        })
        .eq("id", contrato.id)
        .select("id");
      if (error) throw error;
      if (!data || data.length === 0) throw new Error("No se pudo guardar (sin permiso).");
    },
    onSuccess: onGuardado,
    onError: (e) => setError((e as Error).message),
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        guardar.mutate();
      }}
      className="mb-4 max-w-3xl space-y-3 rounded border border-sky-300 bg-sky-50 p-4"
    >
      <p className="text-sm font-medium text-slate-800">
        Corregir sueldo · {contrato.personal?.nombre ?? ""} · {contrato.empresa?.nombre ?? ""} · {contrato.puesto}
      </p>
      <div className="grid gap-3 sm:grid-cols-4">
        <div>
          <label className={etiquetaCampo}>Frecuencia</label>
          <select value={frecuencia} onChange={(e) => setFrecuencia(e.target.value === "quincenal" ? "quincenal" : "semanal")} className={campoTexto}>
            <option value="semanal">Semanal</option>
            <option value="quincenal">Quincenal</option>
          </select>
        </div>
        <div>
          <label className={etiquetaCampo}>Salario fiscal</label>
          <input type="number" step="0.01" min="0.01" value={fiscalTxt} onChange={(e) => setFiscalTxt(e.target.value)} className={campoTexto} />
        </div>
        <div>
          <label className={etiquetaCampo}>Salario no fiscal</label>
          <input type="number" step="0.01" min="0" value={noFiscalTxt} onChange={(e) => setNoFiscalTxt(e.target.value)} className={campoTexto} />
        </div>
        <div>
          <label className={etiquetaCampo}>Salario real (suma)</label>
          <input
            readOnly
            tabIndex={-1}
            value={real.periodo > 0 ? `$${real.periodo.toLocaleString("es-MX", { minimumFractionDigits: 2 })}` : "—"}
            className={`${campoTexto} cursor-not-allowed bg-slate-100 font-semibold`}
          />
        </div>
      </div>
      <p className="text-xs text-slate-600">Queda registrado quién corrigió y cuándo. Si ya se imprimió el contrato, vuelve a imprimirlo con el salario correcto.</p>
      {error && <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button disabled={guardar.isPending} className="rounded bg-sky-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
          {guardar.isPending ? "Guardando…" : "Guardar corrección"}
        </button>
        <button type="button" onClick={onCerrar} className="rounded border border-slate-300 px-4 py-2 text-sm text-slate-700">
          Cancelar
        </button>
      </div>
    </form>
  );
}

// ── Checador: marcas, correcciones y sitios ───────────────────────────────

type SubChecador = "marcas" | "sitios" | "jornadas";
const SUB_CHECADOR: { valor: SubChecador; etiqueta: string }[] = [
  { valor: "marcas", etiqueta: "Marcas y correcciones" },
  { valor: "sitios", etiqueta: "Sitios de checado" },
  { valor: "jornadas", etiqueta: "Perfiles de jornada" },
];

/** Tercer nivel (horizontal) del checador. `sub` vive en la URL (?sub=). */
function PestanaChecador({ sub, setSub }: { sub: string | null; setSub: (v: SubChecador) => void }) {
  const [prellenado, setPrellenado] = useState<{ lat: number; lng: number } | null>(null);
  const actual: SubChecador = SUB_CHECADOR.some((s) => s.valor === sub) ? (sub as SubChecador) : "marcas";
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-1">
        {SUB_CHECADOR.map((s) => (
          <button
            key={s.valor}
            onClick={() => setSub(s.valor)}
            className={`rounded-full border px-3 py-1 text-xs ${actual === s.valor ? "border-slate-700 bg-slate-700 text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"}`}
          >
            {s.etiqueta}
          </button>
        ))}
      </div>
      {actual === "marcas" && <MarcasChecador onCrearSitioDesde={(c) => { setPrellenado(c); setSub("sitios"); window.scrollTo({ top: 0, behavior: "smooth" }); }} />}
      {actual === "sitios" && <UbicacionesChecador key={prellenado ? `${prellenado.lat},${prellenado.lng}` : "sin"} prellenado={prellenado} onConsumirPrellenado={() => setPrellenado(null)} />}
      {actual === "jornadas" && <PerfilesJornada />}
    </div>
  );
}

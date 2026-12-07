import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabase";
import { useAuth, useEmpresaFiltro } from "../../lib/auth";
import { esRolBasico } from "../../lib/modulos";
import { SelectorEmpresa, useEmpresasAlcance } from "../../components/SelectorEmpresa";
import { puedeCrearObra, revisarObra } from "../../lib/altaObra";
import type { Proyecto, PuEstado } from "../../types/database";
import { PuntosSemaforoPu } from "./SemaforoPreciosUnitarios";
import { AlmacenPorProyecto, PuntosAlmacen, useRequisicionesPorProyecto } from "./AlmacenProyectos";
import { AsignarObras } from "./AsignarObras";


function useProyectos(empresaId: string, busqueda: string, incluirInactivos: boolean) {
  return useQuery({
    queryKey: ["proyectos-ventana", empresaId, busqueda, incluirInactivos],
    queryFn: async () => {
      let q = supabase.from("proyectos").select("*, empresas(nombre)").order("activo", { ascending: false }).order("nombre");
      if (!incluirInactivos) q = q.eq("activo", true);
      if (empresaId) q = q.eq("empresa_id", empresaId);
      if (busqueda.trim()) q = q.ilike("nombre", `%${busqueda.trim()}%`);
      const { data, error } = await q.limit(300);
      if (error) throw error;
      return data as (Proyecto & { empresas: { nombre: string } | null })[];
    },
  });
}

function useSemaforoProyectos(ids: string[]) {
  return useQuery({
    queryKey: ["pu-semaforo-proyectos", ids],
    enabled: ids.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from("pu_analisis").select("proyecto_id, estado, cliente_autorizado_en").in("proyecto_id", ids);
      if (error) throw error;
      const por = new Map<string, { estado: PuEstado; cliente_autorizado_en: string | null }[]>();
      for (const f of (data ?? []) as { proyecto_id: string; estado: PuEstado; cliente_autorizado_en: string | null }[]) {
        const lista = por.get(f.proyecto_id) ?? [];
        lista.push({ estado: f.estado, cliente_autorizado_en: f.cliente_autorizado_en });
        por.set(f.proyecto_id, lista);
      }
      return por;
    },
  });
}

export function Proyectos() {
  const { perfil, veTodasLasEmpresas, eligeEmpresa, esAdminGlobal, empresaActiva, empresasAlcance } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [empresaId, setEmpresaId] = useEmpresaFiltro();
  const [mostrarAlta, setMostrarAlta] = useState(false);
  const { data: empresasAlta } = useEmpresasAlcance();
  // Dar de alta obras desde la app (9-nov-2026, Mario: "permite a Timo abrir
  // tableros y proyectos"): antes todas llegaban del backoffice. La base
  // (proyectos_insert_empresa) acota a las empresas del alcance y, a un rol
  // básico o responsable, lo deja como responsable de la obra para que la vea.
  const puedeAlta = puedeCrearObra(perfil);
  const crearObra = useMutation({
    mutationFn: async (o: { nombre: string; empresa_id: string; cliente: string; tipo: string }) => {
      const { data: existentes, error: errEx } = await supabase.from("proyectos").select("nombre, empresa_id, activo").eq("empresa_id", o.empresa_id).limit(1000);
      if (errEx) throw errEx;
      const falta = revisarObra(o, (existentes ?? []) as { nombre: string; empresa_id: string; activo: boolean }[]);
      if (falta) throw new Error(falta);
      const { data, error: err } = await supabase
        .from("proyectos")
        .insert({ nombre: o.nombre.trim(), empresa_id: o.empresa_id, cliente: o.cliente.trim() || null, tipo: o.tipo.trim() || null, activo: true })
        .select("id")
        .single();
      if (err) throw err;
      return data.id as string;
    },
    onSuccess: (id) => {
      setError(null);
      setMostrarAlta(false);
      queryClient.invalidateQueries({ queryKey: ["proyectos-ventana"] });
      queryClient.invalidateQueries({ queryKey: ["tableros"] });
      navigate(`/proyectos/${id}`);
    },
    onError: (err) => setError((err as Error).message),
  });
  function onAlta(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    crearObra.mutate({
      nombre: String(fd.get("nombre") ?? ""),
      empresa_id: String(fd.get("empresa_id") ?? ""),
      cliente: String(fd.get("cliente") ?? ""),
      tipo: String(fd.get("tipo") ?? ""),
    });
  }
  const [busqueda, setBusqueda] = useState("");
  const [verInactivos, setVerInactivos] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Roles básicos (supervisor, administrativo…): solo sus obras asignadas,
  // de la empresa que sean (Mario, 5-oct-2026; Timoteo es de CSC y lleva
  // obras de MCF). La base ya acota a las asignadas.
  const soloAsignadas = esRolBasico(perfil?.rol);
  const { data: proyectos, isLoading } = useProyectos(soloAsignadas ? "" : empresaId, busqueda, verInactivos);
  // Desactivar deja el proyecto fuera de las listas y de los selectores
  // (requisiciones, PU, tableros) sin borrar nada; se puede reactivar.
  // admin y corporativo en todas; el rol empresa en su empresa.
  const puedeDesactivar = (empresa: string) => !!perfil && (perfil.rol === "admin" || perfil.rol === "corporativo" || ((perfil.rol === "empresa" || perfil.rol === "direccion") && (empresasAlcance ?? []).includes(empresa)));
  const cambiarActivo = useMutation({
    mutationFn: async ({ id, activo }: { id: string; activo: boolean }) => {
      const { error: err } = await supabase.rpc("fn_proyecto_cambiar_activo", { p_proyecto: id, p_activo: activo });
      if (err) throw err;
    },
    onSuccess: () => {
      setError(null);
      queryClient.invalidateQueries({ queryKey: ["proyectos-ventana"] });
      queryClient.invalidateQueries({ queryKey: ["proyecto-detalle"] });
    },
    onError: (err) => setError((err as Error).message),
  });
  const { data: semaforos } = useSemaforoProyectos((proyectos ?? []).map((p) => p.id));
  const { data: reqPorProyecto } = useRequisicionesPorProyecto((proyectos ?? []).map((p) => p.id));
  const veResumenObras = esAdminGlobal || perfil?.rol === "direccion" || perfil?.rol === "empresa";
  // Atajos a los bloques de la página (Mario, 21-oct-2026: "para no tener que
  // hacer scroll para ir a las ventanas correctas").
  const atajos = [
    ...(veResumenObras ? [{ id: "resumen-obras", etiqueta: "Resumen de obras" }] : []),
    { id: "requerimientos-por-obra", etiqueta: "Requerimientos por obra" },
    { id: "lista-obras", etiqueta: "Lista de obras" },
  ];
  const irA = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-xl font-semibold text-slate-900">Proyectos</h1>
        {atajos.map((a) => (
          <button key={a.id} type="button" onClick={() => irA(a.id)} className="rounded-full border border-slate-300 bg-white px-3 py-1 text-xs text-slate-700 hover:bg-slate-100">
            {a.etiqueta} ↓
          </button>
        ))}
        {puedeAlta && (
          <button type="button" onClick={() => setMostrarAlta((v) => !v)} className="ml-auto rounded bg-slate-900 px-3 py-1.5 text-sm font-medium text-white">
            {mostrarAlta ? "Cancelar" : "+ Nueva obra"}
          </button>
        )}
      </div>

      {/* El formulario va pegado al botón (regla del 5-nov-2026). */}
      {mostrarAlta && (
        <form onSubmit={onAlta} className="mb-6 max-w-xl rounded border border-slate-300 bg-white p-4 shadow-sm">
          <div className="mb-3">
            <label className="mb-1 block text-xs font-medium text-slate-700">Nombre de la obra *</label>
            <input name="nombre" required autoFocus className="w-full rounded border border-slate-300 px-2 py-1.5 text-sm" placeholder="Ej. Abarrotes Neto Apizaco" />
          </div>
          <div className="mb-3">
            <label className="mb-1 block text-xs font-medium text-slate-700">Empresa *</label>
            <select name="empresa_id" required className="w-full rounded border border-slate-300 px-2 py-1.5 text-sm" defaultValue={empresaActiva && empresaActiva !== "todas" ? empresaActiva : perfil?.empresa_id ?? ""}>
              <option value="">Elige…</option>
              {(empresasAlta ?? []).map((e) => (
                <option key={e.id} value={e.id}>
                  {e.nombre}
                </option>
              ))}
            </select>
          </div>
          <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Cliente</label>
              <input name="cliente" className="w-full rounded border border-slate-300 px-2 py-1.5 text-sm" placeholder="A quién se le hace la obra" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Tipo de obra</label>
              <input name="tipo" className="w-full rounded border border-slate-300 px-2 py-1.5 text-sm" placeholder="Ej. Construcciones no residenciales" />
            </div>
          </div>
          <p className="mb-3 text-xs text-slate-500">
            La obra se crea con su tablero de seguimiento. Si las OC del backoffice llegan con este mismo nombre, se le cargan a ella.
            {perfil && !["admin", "corporativo", "direccion", "empresa"].includes(perfil.rol) ? " Quedas como responsable de la obra." : ""}
          </p>
          <button type="submit" disabled={crearObra.isPending} className="rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
            {crearObra.isPending ? "Creando…" : "Crear obra"}
          </button>
        </form>
      )}

      {/* El físico-financiero de todas las obras vive en un solo reporte oficial
          (Finanzas › Presupuestos › Avance físico-financiero, 7-dic-2026); aquí solo la liga. */}
      {veResumenObras && (
        <div id="resumen-obras" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-4">
          <div>
            <p className="font-medium text-slate-900">Avance físico-financiero de las obras</p>
            <p className="text-sm text-slate-500">Contrato, avance, estimado y cobrado contra presupuesto, gastado y pagado, sin IVA o con IVA, con sus dos semáforos.</p>
          </div>
          <Link to="/finanzas/avance-financiero" className="rounded bg-slate-900 px-3 py-2 text-sm font-medium text-white">
            Abrir el reporte
          </Link>
        </div>
      )}

      <AsignarObras />

      <div className="mb-4 flex flex-wrap gap-3">
        {eligeEmpresa && !soloAsignadas && <SelectorEmpresa value={empresaId} onChange={setEmpresaId} />}
        {soloAsignadas && <span className="text-xs text-slate-500">Tus obras asignadas</span>}
        <input
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          placeholder="Buscar proyecto por nombre…"
          className="rounded border border-slate-300 px-2 py-1.5 text-sm"
        />
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-3 text-xs text-slate-600">
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={verInactivos} onChange={(e) => setVerInactivos(e.target.checked)} /> ver proyectos desactivados
        </label>
        {proyectos && <span className="text-slate-400">{proyectos.filter((p) => p.activo).length} vivos{verInactivos ? ` · ${proyectos.filter((p) => !p.activo).length} desactivados` : ""}</span>}
      </div>
      {error && <p className="mb-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {isLoading && <p className="text-sm text-slate-500">Cargando…</p>}

      <div id="requerimientos-por-obra">
        {proyectos && reqPorProyecto && (
          <AlmacenPorProyecto proyectos={proyectos.map((p) => ({ id: p.id, nombre: p.nombre, empresa: veTodasLasEmpresas ? p.empresas?.nombre : null }))} porProyecto={reqPorProyecto} />
        )}
      </div>

      <div id="lista-obras" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {proyectos?.map((p) => (
          <div key={p.id} className={`relative rounded border bg-white p-4 hover:border-slate-400 hover:shadow-sm ${p.activo ? "border-slate-200" : "border-dashed border-slate-300 opacity-70"}`}>
            <Link to={`/proyectos/${p.id}`} className="block">
              <h2 className="font-semibold text-slate-900">
                {p.nombre}
                {!p.activo && <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 align-middle text-[10px] font-normal uppercase text-slate-500">desactivado</span>}
              </h2>
              <p className="mt-1 text-xs text-slate-500">{p.empresas?.nombre}</p>
              <p className="mt-2 text-sm text-slate-600">{p.cliente ? `Cliente: ${p.cliente}` : "Sin cliente asignado"}</p>
              {semaforos && <PuntosSemaforoPu filas={semaforos.get(p.id) ?? []} />}
              {reqPorProyecto && <PuntosAlmacen filas={reqPorProyecto.get(p.id) ?? []} />}
            </Link>
            {puedeDesactivar(p.empresa_id) && (
              <button
                onClick={() => {
                  if (p.activo && !window.confirm(`¿Desactivar "${p.nombre}"? Deja de aparecer en las listas y selectores; se puede reactivar después.`)) return;
                  cambiarActivo.mutate({ id: p.id, activo: !p.activo });
                }}
                disabled={cambiarActivo.isPending}
                className="mt-3 text-xs text-slate-400 hover:text-slate-700 hover:underline disabled:opacity-50"
              >
                {p.activo ? "Desactivar proyecto" : "Reactivar proyecto"}
              </button>
            )}
          </div>
        ))}
        {proyectos?.length === 0 && !isLoading && <p className="text-sm text-slate-400">No hay proyectos para este filtro.</p>}
      </div>
    </div>
  );
}

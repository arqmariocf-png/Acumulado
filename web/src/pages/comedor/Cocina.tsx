import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabase";
import { moneda } from "../../lib/saldosEmpresas";
import { cuentaParaCocina, porAutorizar, porPreparar, productosMostrador, ventaMostrador, type PedidoComedor } from "../../lib/comedor";
import { hoyMx, mensajeError, useConfigComedor } from "./comun";
import { FichaCredencial, LectorCredencial, type PersonaCredencial } from "../../components/LectorCredencial";

interface Platillo {
  id: string;
  nombre: string;
  descripcion: string | null;
  categoria: string | null;
  precio: number;
  activo: boolean;
  /** Siempre en el menú: entra solo todos los días (20-nov-2026, Mario). */
  fijo: boolean;
}

/** Cocina: catálogo de platillos, menú del día y entregas. Solo lo
 * entregado se descuenta en nómina. */
export function Cocina() {
  const queryClient = useQueryClient();
  const { data: config } = useConfigComedor();
  // ?fecha=AAAA-MM-DD abre ese día (el aviso "Comidas de mañana" trae mañana).
  const [params] = useSearchParams();
  const [fecha, setFecha] = useState(() => (/^\d{4}-\d{2}-\d{2}$/.test(params.get("fecha") ?? "") ? params.get("fecha")! : hoyMx()));
  const [aviso, setAviso] = useState<string | null>(null);
  const [nuevo, setNuevo] = useState({ nombre: "", categoria: "", descripcion: "", precio: "" });
  const [buscar, setBuscar] = useState("");
  const [credencial, setCredencial] = useState<PersonaCredencial | null>(null);
  // Código de la credencial leída: con él se cobra en el mostrador (18-dic-2026).
  const [codigoQr, setCodigoQr] = useState("");
  const [cantidades, setCantidades] = useState<Record<string, number>>({});
  const [rechazando, setRechazando] = useState<{ id: string; motivo: string } | null>(null);

  const refrescar = () => queryClient.invalidateQueries({ queryKey: ["comedor"] });
  const falla = (e: unknown) => setAviso(mensajeError(e));

  const { data: platillos = [] } = useQuery({
    queryKey: ["comedor", "platillos"],
    queryFn: async () => {
      const { data, error } = await supabase.from("comedor_platillos").select("id, nombre, descripcion, categoria, precio, activo, fijo").order("categoria").order("nombre");
      if (error) throw error;
      return (data ?? []) as Platillo[];
    },
  });
  const { data: menu = [] } = useQuery({
    queryKey: ["comedor", "menu", fecha],
    queryFn: async () => {
      const { data, error } = await supabase.from("comedor_menu").select("id, platillo_id, cupo").eq("fecha", fecha);
      if (error) throw error;
      return (data ?? []) as { id: string; platillo_id: string; cupo: number | null }[];
    },
  });
  const { data: pedidos = [] } = useQuery({
    queryKey: ["comedor", "pedidos-dia", fecha],
    queryFn: async () => {
      const { data, error } = await supabase.from("v_comedor_pedidos").select("*").eq("fecha", fecha).order("trabajador_nombre");
      if (error) throw error;
      return (data ?? []) as PedidoComedor[];
    },
  });

  const autorizar = useMutation({
    mutationFn: async (v: { id: string; ok: boolean; motivo: string | null }) => {
      if (!v.ok && !(v.motivo ?? "").trim()) throw new Error("Escribe el motivo del rechazo.");
      const { error } = await supabase.rpc("fn_comedor_autorizar", { p_pedido: v.id, p_autorizar: v.ok, p_motivo: v.motivo?.trim() || null });
      if (error) throw error;
      return v.ok;
    },
    onSuccess: (ok) => {
      setRechazando(null);
      setAviso(ok ? "Autorizado: ya está en los pedidos del día." : "Rechazado; se le avisó a la persona.");
      refrescar();
    },
    onError: falla,
  });

  const agregarPlatillo = useMutation({
    mutationFn: async () => {
      const precio = Number(nuevo.precio);
      if (!nuevo.nombre.trim()) throw new Error("Escribe el nombre del platillo.");
      if (!(precio >= 0) || nuevo.precio === "") throw new Error("Escribe el precio.");
      const { error } = await supabase.from("comedor_platillos").insert({
        empresa_id: config!.empresa_id,
        nombre: nuevo.nombre.trim(),
        categoria: nuevo.categoria.trim() || null,
        descripcion: nuevo.descripcion.trim() || null,
        precio,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setNuevo({ nombre: "", categoria: "", descripcion: "", precio: "" });
      setAviso("Platillo agregado.");
      refrescar();
    },
    onError: falla,
  });

  const editarPlatillo = useMutation({
    mutationFn: async ({ id, cambios }: { id: string; cambios: Partial<Platillo> }) => {
      const { error } = await supabase.from("comedor_platillos").update(cambios).eq("id", id);
      if (error) throw error;
    },
    onSuccess: refrescar,
    onError: falla,
  });

  const alternarMenu = useMutation({
    mutationFn: async (platilloId: string) => {
      const existe = menu.find((m) => m.platillo_id === platilloId);
      if (existe) {
        const { error } = await supabase.from("comedor_menu").delete().eq("id", existe.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("comedor_menu").insert({ empresa_id: config!.empresa_id, fecha, platillo_id: platilloId });
        if (error) throw error;
      }
    },
    onSuccess: refrescar,
    onError: falla,
  });

  const copiarAyer = useMutation({
    mutationFn: async () => {
      const ayer = new Date(`${fecha}T12:00:00Z`);
      ayer.setUTCDate(ayer.getUTCDate() - 1);
      const { data, error } = await supabase.from("comedor_menu").select("platillo_id, cupo").eq("fecha", ayer.toISOString().slice(0, 10));
      if (error) throw error;
      const nuevos = (data ?? []).filter((m) => !menu.some((x) => x.platillo_id === m.platillo_id));
      if (nuevos.length === 0) throw new Error("No hay nada nuevo que copiar del día anterior.");
      const { error: e2 } = await supabase.from("comedor_menu").insert(nuevos.map((m) => ({ empresa_id: config!.empresa_id, fecha, platillo_id: m.platillo_id, cupo: m.cupo })));
      if (e2) throw e2;
    },
    onSuccess: () => {
      setAviso("Menú copiado del día anterior.");
      refrescar();
    },
    onError: falla,
  });

  const cupo = useMutation({
    mutationFn: async ({ id, valor }: { id: string; valor: number | null }) => {
      const { error } = await supabase.from("comedor_menu").update({ cupo: valor }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: refrescar,
    onError: falla,
  });

  const entregar = useMutation({
    mutationFn: async ({ id, entregado }: { id: string; entregado: boolean }) => {
      const { error } = await supabase.rpc("fn_comedor_entregar", { p_pedido: id, p_entregado: entregado });
      if (error) throw error;
    },
    onSuccess: refrescar,
    onError: falla,
  });

  const cancelar = useMutation({
    mutationFn: async (id: string) => {
      if (!window.confirm("¿Cancelar este pedido?")) return;
      const { error } = await supabase.rpc("fn_comedor_cancelar", { p_pedido: id });
      if (error) throw error;
    },
    onSuccess: refrescar,
    onError: falla,
  });

  const vender = useMutation({
    mutationFn: async (lineas: { platillo_id: string; cantidad: number }[]) => {
      const { error } = await supabase.rpc("fn_comedor_venta_qr", { p_codigo: codigoQr, p_lineas: lineas, p_nota: null });
      if (error) throw error;
    },
    onSuccess: (_d, lineas) => {
      const v = ventaMostrador(productosMostrador(platillos), Object.fromEntries(lineas.map((l) => [l.platillo_id, l.cantidad])));
      setAviso(`Cobrado a ${credencial?.nombre ?? "la persona"}: ${moneda(v.total)}. Se descuenta vía nómina y ya se avisó a dirección, tesorería y RH.`);
      setCantidades({});
      refrescar();
    },
    onError: falla,
  });

  const guardarHora = useMutation({
    mutationFn: async (hora: string) => {
      const { error } = await supabase.from("comedor_config").update({ hora_limite: hora, updated_at: new Date().toISOString() }).eq("grupo_id", config!.grupo_id);
      if (error) throw error;
    },
    onSuccess: () => {
      setAviso("Hora límite actualizada.");
      refrescar();
    },
    onError: falla,
  });

  if (!config) return <p className="text-sm text-slate-500">El comedor no está configurado.</p>;

  const activos = pedidos.filter(cuentaParaCocina);
  const pendientesAutorizar = porAutorizar(pedidos);
  const entregados = activos.filter((p) => p.estado === "entregado");
  const preparar = porPreparar(pedidos);
  const q = buscar.trim().toLowerCase();

  return (
    <div className="space-y-5">
      {/* Entrega con la credencial QR del personaje (18-oct-2026). */}
      <div className="space-y-2">
        <LectorCredencial titulo="Entregar con la credencial del trabajador" onLeida={(p, codigo) => {
            setCredencial(p);
            setCodigoQr(codigo);
            setCantidades({});
          }}
        />
        {credencial && (
          <FichaCredencial persona={credencial}>
            {!credencial.comedor ? (
              <p className="mt-1 text-amber-800">No pidió comida hoy.</p>
            ) : credencial.comedor.estado === "entregado" ? (
              <p className="mt-1 text-slate-600">Ya se le entregó hoy: {credencial.comedor.detalle}.</p>
            ) : credencial.comedor.estado === "cancelado" ? (
              <p className="mt-1 text-slate-600">Su pedido de hoy está cancelado.</p>
            ) : (
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <span>
                  {credencial.comedor.detalle} · {moneda(credencial.comedor.total)}
                </span>
                <button
                  type="button"
                  className="rounded bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white"
                  disabled={entregar.isPending}
                  onClick={() => {
                    entregar.mutate({ id: credencial.comedor!.id, entregado: true });
                    setCredencial({ ...credencial, comedor: { ...credencial.comedor!, estado: "entregado" } });
                  }}
                >
                  Entregar
                </button>
              </div>
            )}
            <VentaMostrador
              productos={productosMostrador(platillos)}
              cantidades={cantidades}
              setCantidades={setCantidades}
              expediente={credencial.expediente}
              cobrando={vender.isPending}
              onCobrar={(lineas) => vender.mutate(lineas)}
            />
          </FichaCredencial>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">
          Día
          <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} className="rounded border border-slate-300 px-2 py-1" />
        </label>
        <button type="button" onClick={() => setFecha(hoyMx())} className={`rounded border px-2 py-1 text-xs ${fecha === hoyMx() ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>
          Hoy
        </button>
        <button type="button" onClick={() => setFecha(hoyMx(1))} className={`rounded border px-2 py-1 text-xs ${fecha === hoyMx(1) ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>
          Mañana
        </button>
        <label className="flex items-center gap-2">
          Hora límite para pedir
          <input type="time" defaultValue={config.hora_limite.slice(0, 5)} onBlur={(e) => e.target.value && e.target.value !== config.hora_limite.slice(0, 5) && guardarHora.mutate(e.target.value)} className="rounded border border-slate-300 px-2 py-1" />
        </label>
        {aviso && <span className="text-slate-600">{aviso}</span>}
      </div>

      {pendientesAutorizar.length > 0 && (
        <section className="rounded border border-amber-300 bg-amber-50 p-3">
          <h3 className="mb-1 text-sm font-semibold text-amber-900">Pidieron después de la hora límite: autoriza o rechaza ({pendientesAutorizar.length})</h3>
          <ul className="divide-y divide-amber-200 text-sm">
            {pendientesAutorizar.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="font-medium">{p.trabajador_nombre}</span>
                {p.turno && <span className="rounded bg-indigo-50 px-1.5 text-xs text-indigo-800">turno {p.turno}</span>}
                {p.origen === "mostrador" && <span className="rounded bg-emerald-50 px-1.5 text-xs text-emerald-800">mostrador (QR)</span>}
                <span className="text-slate-700">{p.detalle}</span>
                {p.nota && <span className="text-xs text-slate-500">“{p.nota}”</span>}
                <span className="ml-auto tabular-nums">{moneda(Number(p.total))}</span>
                {rechazando?.id === p.id ? (
                  <>
                    <input
                      autoFocus
                      value={rechazando.motivo}
                      onChange={(e) => setRechazando({ id: p.id, motivo: e.target.value })}
                      placeholder="Motivo (lo ve la persona)"
                      className="w-48 rounded border border-slate-300 px-2 py-1 text-xs"
                    />
                    <button type="button" onClick={() => autorizar.mutate({ id: p.id, ok: false, motivo: rechazando.motivo })} className="rounded bg-red-700 px-2.5 py-1 text-xs font-medium text-white">
                      Rechazar
                    </button>
                    <button type="button" onClick={() => setRechazando(null)} className="text-xs text-slate-600 underline">
                      no
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" onClick={() => autorizar.mutate({ id: p.id, ok: true, motivo: null })} className="rounded bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white">
                      Autorizar
                    </button>
                    <button type="button" onClick={() => setRechazando({ id: p.id, motivo: "" })} className="rounded border border-red-300 px-2.5 py-1 text-xs text-red-700">
                      Rechazar
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h3 className="mb-1 text-sm font-semibold text-slate-800">
          Pedidos del {fecha}: {activos.length} · entregados {entregados.length} · {moneda(activos.reduce((s, p) => s + Number(p.total), 0))}
        </h3>
        {preparar.length > 0 && (
          <p className="mb-2 text-xs text-slate-600">
            Por preparar: {preparar.map((x) => `${x.piezas} ${x.platillo}`).join(" · ")}
          </p>
        )}
        <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar trabajador…" className="mb-2 w-full max-w-xs rounded border border-slate-300 px-2 py-1 text-sm" />
        <ul className="divide-y divide-slate-100 rounded border border-slate-200 bg-white text-sm">
          {pedidos
            .filter((p) => !q || (p.trabajador_nombre ?? "").toLowerCase().includes(q))
            .map((p) => (
              <li key={p.id} className={`flex flex-wrap items-center gap-2 px-3 py-2 ${p.estado === "cancelado" ? "text-slate-400 line-through" : ""}`}>
                <span className="font-medium">{p.trabajador_nombre}</span>
                <span className="text-xs text-slate-500">{p.empresa_trabajador}</span>
                {p.turno && <span className="rounded bg-indigo-50 px-1.5 text-xs text-indigo-800">turno {p.turno}</span>}
                {p.origen === "mostrador" && <span className="rounded bg-emerald-50 px-1.5 text-xs text-emerald-800">mostrador (QR)</span>}
                {p.fuera_de_hora && (
                  <span className={`rounded px-1.5 text-xs ${p.estado === "rechazado" ? "bg-red-50 text-red-800" : p.estado === "por_autorizar" ? "bg-amber-100 text-amber-900" : "bg-emerald-50 text-emerald-800"}`}>
                    {p.estado === "rechazado" ? "fuera de horario · rechazado" : p.estado === "por_autorizar" ? "fuera de horario · por autorizar" : `fuera de horario · autorizó ${p.autorizado_por_nombre ?? "cocina"}`}
                  </span>
                )}
                <span className="text-slate-700">{p.detalle}</span>
                <span className="ml-auto tabular-nums">{moneda(Number(p.total))}</span>
                {p.estado === "pedido" && (
                  <>
                    <button type="button" onClick={() => entregar.mutate({ id: p.id, entregado: true })} className="rounded bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white">
                      Entregado
                    </button>
                    <button type="button" onClick={() => cancelar.mutate(p.id)} className="text-xs text-red-700 underline">
                      cancelar
                    </button>
                  </>
                )}
                {p.estado === "entregado" && !p.descuento_aplicado_en && (
                  <button type="button" onClick={() => entregar.mutate({ id: p.id, entregado: false })} className="text-xs text-slate-500 underline">
                    deshacer entrega
                  </button>
                )}
                {p.descuento_aplicado_en && <span className="text-xs text-slate-500">descontado</span>}
              </li>
            ))}
          {pedidos.length === 0 && <li className="px-3 py-2 text-slate-400">Sin pedidos para este día.</li>}
        </ul>
      </section>

      <section>
        <div className="mb-1 flex flex-wrap items-center gap-3">
          <h3 className="text-sm font-semibold text-slate-800">Menú del {fecha}</h3>
          <button type="button" onClick={() => copiarAyer.mutate()} className="text-xs text-slate-600 underline">
            copiar el menú del día anterior
          </button>
        </div>
        <p className="mb-2 text-xs text-slate-500">Marca los platillos que se ofrecen ese día. El cupo es opcional: al llenarse ya no se aceptan pedidos de ese platillo. Los marcados "siempre en el menú" entran solos cada día.</p>
        <ul className="divide-y divide-slate-100 rounded border border-slate-200 bg-white text-sm">
          {platillos.map((pl) => {
            const enMenu = menu.find((m) => m.platillo_id === pl.id);
            return (
              <li key={pl.id} className={`flex flex-wrap items-center gap-2 px-3 py-1.5 ${pl.activo ? "" : "opacity-50"}`}>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={!!enMenu} disabled={!pl.activo} onChange={() => alternarMenu.mutate(pl.id)} />
                  <span className="font-medium">{pl.nombre}</span>
                </label>
                <span className="text-xs text-slate-500">{pl.categoria ?? ""}</span>
                <span className="tabular-nums">
                  $
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    defaultValue={pl.precio}
                    onBlur={(e) => Number(e.target.value) !== Number(pl.precio) && editarPlatillo.mutate({ id: pl.id, cambios: { precio: Number(e.target.value) } })}
                    className="ml-1 w-20 rounded border border-slate-200 px-1 py-0.5 text-right"
                    aria-label="Precio"
                  />
                </span>
                {enMenu && (
                  <span className="text-xs">
                    cupo
                    <input
                      type="number"
                      min="1"
                      defaultValue={enMenu.cupo ?? ""}
                      onBlur={(e) => cupo.mutate({ id: enMenu.id, valor: e.target.value ? Number(e.target.value) : null })}
                      className="ml-1 w-16 rounded border border-slate-200 px-1 py-0.5 text-right"
                      aria-label="Cupo"
                    />
                  </span>
                )}
                <label className="ml-auto flex items-center gap-1 text-xs text-slate-600" title="Entra solo al menú de todos los días; se puede quitar de un día en concreto">
                  <input type="checkbox" checked={pl.fijo} disabled={!pl.activo} onChange={() => editarPlatillo.mutate({ id: pl.id, cambios: { fijo: !pl.fijo } })} />
                  siempre en el menú
                </label>
                <button type="button" onClick={() => editarPlatillo.mutate({ id: pl.id, cambios: { activo: !pl.activo } })} className="text-xs text-slate-500 underline">
                  {pl.activo ? "desactivar" : "activar"}
                </button>
              </li>
            );
          })}
          {platillos.length === 0 && <li className="px-3 py-2 text-slate-400">Agrega tu primer platillo abajo.</li>}
        </ul>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            agregarPlatillo.mutate();
          }}
          className="mt-2 flex flex-wrap items-center gap-2 text-sm"
        >
          <input value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} placeholder="Platillo nuevo" className="rounded border border-slate-300 px-2 py-1" />
          <input value={nuevo.categoria} onChange={(e) => setNuevo({ ...nuevo, categoria: e.target.value })} placeholder="Categoría (comida, bebida…)" className="rounded border border-slate-300 px-2 py-1" />
          <input value={nuevo.descripcion} onChange={(e) => setNuevo({ ...nuevo, descripcion: e.target.value })} placeholder="Descripción" className="min-w-[10rem] flex-1 rounded border border-slate-300 px-2 py-1" />
          <input type="number" min="0" step="0.5" value={nuevo.precio} onChange={(e) => setNuevo({ ...nuevo, precio: e.target.value })} placeholder="Precio" className="w-24 rounded border border-slate-300 px-2 py-1" />
          <button type="submit" disabled={agregarPlatillo.isPending} className="rounded bg-slate-900 px-3 py-1 font-medium text-white disabled:opacity-50">
            Agregar
          </button>
        </form>
      </section>
    </div>
  );
}

/** Venta en el mostrador con la credencial QR: refrescos (y lo que haya
 * activo) que se pagan con su QR y se descuentan vía nómina. */
function VentaMostrador({
  productos,
  cantidades,
  setCantidades,
  expediente,
  cobrando,
  onCobrar,
}: {
  productos: Platillo[];
  cantidades: Record<string, number>;
  setCantidades: (c: Record<string, number>) => void;
  expediente: boolean;
  cobrando: boolean;
  onCobrar: (lineas: { platillo_id: string; cantidad: number }[]) => void;
}) {
  const venta = ventaMostrador(productos, cantidades);
  const cambiar = (id: string, delta: number) => setCantidades({ ...cantidades, [id]: Math.max(0, (cantidades[id] ?? 0) + delta) });
  if (!expediente) {
    return <p className="mt-2 text-amber-800">Sin expediente activo en RH: no se le puede cobrar con su QR (no hay a quién descontarle).</p>;
  }
  return (
    <div className="mt-2 rounded border border-emerald-200 bg-white p-2">
      <p className="text-xs font-semibold text-slate-700">Cobrar con su QR · se descuenta vía nómina</p>
      <ul className="mt-1 divide-y divide-slate-100">
        {productos.map((p) => (
          <li key={p.id} className="flex items-center gap-2 py-1">
            <span className="min-w-0 flex-1 truncate">
              {p.nombre} <span className="text-xs text-slate-500">{moneda(p.precio)}</span>
            </span>
            <button type="button" className="h-8 w-8 rounded border border-slate-300 text-lg leading-none" onClick={() => cambiar(p.id, -1)} aria-label={`Quitar ${p.nombre}`}>
              −
            </button>
            <span className="w-6 text-center tabular-nums">{cantidades[p.id] ?? 0}</span>
            <button type="button" className="h-8 w-8 rounded border border-slate-300 text-lg leading-none" onClick={() => cambiar(p.id, 1)} aria-label={`Agregar ${p.nombre}`}>
              +
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="font-semibold">Total {moneda(venta.total)}</span>
        <button
          type="button"
          className="rounded bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
          disabled={cobrando || venta.lineas.length === 0}
          onClick={() => {
            if (window.confirm(`¿Cobrar ${moneda(venta.total)} a su nómina?`)) onCobrar(venta.lineas);
          }}
        >
          {cobrando ? "Cobrando…" : "Cobrar a su nómina"}
        </button>
      </div>
    </div>
  );
}

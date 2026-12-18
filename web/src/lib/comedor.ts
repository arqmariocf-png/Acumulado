// Comedor (30-sep-2026): el trabajador pide desde su app y se le descuenta
// por nómina. Reglas puras para la pantalla; la base las vuelve a aplicar
// (fn_comedor_pedir, fn_comedor_entregar, fn_comedor_aplicar_descuento).

export interface PlatilloMenu {
  platillo_id: string;
  nombre: string;
  precio: number;
}

export interface PedidoComedor {
  id: string;
  fecha: string;
  profile_id: string;
  trabajador_nombre: string | null;
  empresa_trabajador_id: string | null;
  empresa_trabajador: string | null;
  /** por_autorizar / rechazado: pedido después de la hora límite que la cocina
   * autoriza o rechaza (4-dic-2026); no se prepara ni se descuenta. */
  estado: "pedido" | "entregado" | "cancelado" | "por_autorizar" | "rechazado";
  total: number;
  piezas: number;
  detalle: string;
  descuento_aplicado_en: string | null;
  /** Turno del pedido (null = horario normal). Quien dobla turno pide uno por turno. */
  turno?: string | null;
  fuera_de_hora?: boolean;
  nota?: string | null;
  autorizado_por_nombre?: string | null;
  rechazo_motivo?: string | null;
  /** 'app' = lo pidió desde su teléfono; 'mostrador' = se lo vendió la cocina
   * escaneando su credencial QR (18-dic-2026, refrescos). */
  origen?: "app" | "mostrador";
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Hora límite en México (UTC−6, sin horario de verano desde 2022). */
export function cierrePedido(fecha: string, horaLimite: string): Date {
  const [h, m] = horaLimite.split(":").map(Number);
  const [a, mes, d] = fecha.split("-").map(Number);
  return new Date(Date.UTC(a, mes - 1, d, h + 6, m ?? 0));
}

export function puedePedir(fecha: string, horaLimite: string, ahora: Date = new Date()): boolean {
  return ahora.getTime() <= cierrePedido(fecha, horaLimite).getTime();
}

export function totalSeleccion(menu: PlatilloMenu[], cantidades: Record<string, number>): number {
  return r2(menu.reduce((s, p) => s + p.precio * Math.max(0, cantidades[p.platillo_id] ?? 0), 0));
}

export interface RenglonNomina {
  profile_id: string;
  trabajador: string;
  empresa_trabajador_id: string | null;
  empresa: string;
  comidas: number;
  total: number;
  pendiente: number;
  aplicado: number;
}

/** Descuento por trabajador: solo lo ENTREGADO; separa lo ya aplicado. */
export function resumenNomina(pedidos: PedidoComedor[]): RenglonNomina[] {
  const m = new Map<string, RenglonNomina>();
  for (const p of pedidos) {
    if (p.estado !== "entregado") continue;
    const k = p.profile_id;
    const r = m.get(k) ?? {
      profile_id: k,
      trabajador: p.trabajador_nombre ?? "—",
      empresa_trabajador_id: p.empresa_trabajador_id,
      empresa: p.empresa_trabajador ?? "—",
      comidas: 0,
      total: 0,
      pendiente: 0,
      aplicado: 0,
    };
    r.comidas += 1;
    r.total = r2(r.total + Number(p.total));
    if (p.descuento_aplicado_en) r.aplicado = r2(r.aplicado + Number(p.total));
    else r.pendiente = r2(r.pendiente + Number(p.total));
    m.set(k, r);
  }
  return [...m.values()].sort((a, b) => a.empresa.localeCompare(b.empresa) || a.trabajador.localeCompare(b.trabajador));
}

/** CSV para nómina (UTF-8 con BOM para que Excel respete los acentos). */
export function csvNomina(renglones: RenglonNomina[], desde: string, hasta: string): string {
  const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const filas = [
    ["Empresa", "Trabajador", "Comidas", "Descuento pendiente", "Ya aplicado", `Periodo ${desde} a ${hasta}`],
    ...renglones.map((r) => [r.empresa, r.trabajador, r.comidas, r.pendiente.toFixed(2), r.aplicado.toFixed(2), ""]),
  ];
  return "﻿" + filas.map((f) => f.map(esc).join(",")).join("\n");
}

/** Cuántas piezas de cada platillo hay que preparar (pedidos no cancelados). */
export function porPreparar(pedidos: PedidoComedor[]): { platillo: string; piezas: number }[] {
  const m = new Map<string, number>();
  for (const p of pedidos) {
    if (!cuentaParaCocina(p) || !p.detalle) continue;
    for (const parte of p.detalle.split(", ")) {
      const i = parte.indexOf(" ");
      const n = Number(parte.slice(0, i));
      const nombre = parte.slice(i + 1);
      if (!Number.isFinite(n) || !nombre) continue;
      m.set(nombre, (m.get(nombre) ?? 0) + n);
    }
  }
  return [...m.entries()].map(([platillo, piezas]) => ({ platillo, piezas })).sort((a, b) => b.piezas - a.piezas);
}

/** Lo que la cocina tiene que preparar: lo pedido o entregado (no lo
 * cancelado, ni lo fuera de horario que falta autorizar o se rechazó). */
export function cuentaParaCocina(p: Pick<PedidoComedor, "estado">): boolean {
  return p.estado === "pedido" || p.estado === "entregado";
}

/** Pedidos fuera de horario que la cocina tiene que autorizar. */
export function porAutorizar(pedidos: PedidoComedor[]): PedidoComedor[] {
  return pedidos.filter((p) => p.estado === "por_autorizar");
}

/** Texto del estado para la persona que pidió. */
export function textoEstadoPedido(p: PedidoComedor): string {
  if (p.estado === "cancelado") return "cancelado";
  if (p.estado === "por_autorizar") return "fuera de horario · esperando autorización de la cocina";
  if (p.estado === "rechazado") return `no autorizado${p.rechazo_motivo ? `: ${p.rechazo_motivo}` : ""}`;
  if (p.descuento_aplicado_en) return "descontado";
  if (p.estado === "entregado") return "por descontar";
  return p.fuera_de_hora ? "autorizado fuera de horario · por entregar" : "por entregar";
}

// Venta en el mostrador con la credencial QR (18-dic-2026, Mario: refrescos
// que se pagan con el QR y se descuentan vía nómina).

export interface ProductoVenta {
  id: string;
  nombre: string;
  precio: number;
  categoria: string | null;
  activo: boolean;
}

/** Productos para vender en el mostrador: activos, bebidas primero. */
export function productosMostrador<T extends ProductoVenta>(platillos: T[]): T[] {
  const esBebida = (p: ProductoVenta) => /^bebida/i.test((p.categoria ?? "").trim());
  return platillos
    .filter((p) => p.activo)
    .sort((a, b) => Number(esBebida(b)) - Number(esBebida(a)) || a.nombre.localeCompare(b.nombre, "es"));
}

/** Renglones para fn_comedor_venta_qr (solo cantidades enteras > 0) y su total. */
export function ventaMostrador(productos: ProductoVenta[], cantidades: Record<string, number>) {
  const lineas: { platillo_id: string; cantidad: number }[] = [];
  let total = 0;
  let piezas = 0;
  for (const p of productos) {
    const c = Math.floor(Number(cantidades[p.id] ?? 0));
    if (!(c > 0)) continue;
    lineas.push({ platillo_id: p.id, cantidad: c });
    total += p.precio * c;
    piezas += c;
  }
  return { lineas, total: r2(total), piezas };
}

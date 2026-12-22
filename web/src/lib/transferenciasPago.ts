// Reglas de "una transferencia para varias órdenes" y "una orden en varias
// transferencias" (22-dic-2026, Mario: "permite que se registre con una sola
// transferencia varias órdenes de pago… o una orden de pago con varias
// transferencias; ambas opciones"). La base revisa lo mismo en
// fn_pagos_una_transferencia y fn_pago_varias_transferencias.

export interface PagoTransferible {
  id: string;
  empresa_id: string;
  beneficiario: string;
  monto: number;
  estatus: string;
  metodo: string;
  cuenta_id?: string | null;
}

export interface ParteTransferencia {
  monto: string;
  cuenta_id: string;
  referencia: string;
  fecha: string;
}

const centavos = (n: number) => Math.round(n * 100) / 100;

/** Un pago se puede juntar con otros en una transferencia o partir en varias. */
export function esTransferible(p: Pick<PagoTransferible, "estatus" | "metodo">): boolean {
  return p.estatus === "pendiente" && p.metodo !== "efectivo";
}

export function resumenSeleccion(pagos: PagoTransferible[]) {
  const empresas = new Set(pagos.map((p) => p.empresa_id));
  const beneficiarios = new Set(pagos.map((p) => p.beneficiario.trim().toUpperCase()));
  return {
    n: pagos.length,
    total: centavos(pagos.reduce((s, p) => s + Number(p.monto), 0)),
    empresa: empresas.size === 1 ? [...empresas][0] : null,
    variasEmpresas: empresas.size > 1,
    beneficiarios: beneficiarios.size,
  };
}

/** null = se puede registrar; si no, qué falta. */
export function revisarUnaTransferencia(pagos: PagoTransferible[], cuentaId: string, fecha: string, hoy: string): string | null {
  if (pagos.length < 2) return "Elige al menos dos pagos para registrarlos con una sola transferencia.";
  if (pagos.length > 100) return "Son demasiados pagos para una sola transferencia (máximo 100).";
  const malo = pagos.find((p) => !esTransferible(p));
  if (malo) return `El pago a ${malo.beneficiario} no está pendiente por transferencia.`;
  if (resumenSeleccion(pagos).variasEmpresas) return "Una transferencia sale de una sola cuenta: elige pagos de la misma empresa.";
  if (!cuentaId) return "Elige de qué cuenta salió la transferencia.";
  if (fecha && fecha > hoy) return "La fecha de la transferencia no puede ser futura.";
  return null;
}

export function parteVacia(cuentaId = "", hoy = ""): ParteTransferencia {
  return { monto: "", cuenta_id: cuentaId, referencia: "", fecha: hoy };
}

export function numero(texto: string): number {
  const n = Number(String(texto).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

export function sumaPartes(partes: ParteTransferencia[]): number {
  return centavos(partes.reduce((s, p) => s + numero(p.monto), 0));
}

/** Lo que faltaría por pagar después de las transferencias capturadas. */
export function restaPartes(monto: number, partes: ParteTransferencia[]): number {
  return centavos(Number(monto) - sumaPartes(partes));
}

export function revisarVariasTransferencias(monto: number, partes: ParteTransferencia[], hoy: string): string | null {
  if (partes.length === 0) return "Captura al menos una transferencia.";
  if (partes.length > 20) return "Son demasiadas transferencias para un pago (máximo 20).";
  for (let i = 0; i < partes.length; i++) {
    const p = partes[i];
    if (numero(p.monto) <= 0) return `La transferencia ${i + 1} no tiene monto.`;
    if (!p.cuenta_id) return `Elige la cuenta de la transferencia ${i + 1}.`;
    if (p.fecha && p.fecha > hoy) return `La transferencia ${i + 1} tiene fecha futura.`;
  }
  const resta = restaPartes(monto, partes);
  if (resta < -0.005) return `Las transferencias suman más que el pago (sobran $${(-resta).toFixed(2)}).`;
  if (partes.length === 1 && resta <= 0.005) return 'Con una sola transferencia por el total usa "Pagado".';
  return null;
}

/** Lo que se manda a fn_pago_varias_transferencias. */
export function partesParaGuardar(partes: ParteTransferencia[]) {
  return partes.map((p) => ({
    monto: centavos(numero(p.monto)),
    cuenta_id: p.cuenta_id,
    referencia: p.referencia.trim() || null,
    fecha: p.fecha || null,
  }));
}

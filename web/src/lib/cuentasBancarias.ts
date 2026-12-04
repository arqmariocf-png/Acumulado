// Alta de cuentas bancarias (4-dic-2026, Mario: "permite a Delia que pueda dar
// de alta cuentas y bancos"). El banco ya no es una lista cerrada en la base;
// aquí van los conocidos (los que tienen lector de PDF) y "otro".

/** Bancos con lector de PDF de estado de cuenta (cuentas_bancarias.banco). */
export const BANCOS_CON_LECTOR = ["BBVA", "Banorte", "Santander", "BanBajio"] as const;

export interface CuentaNueva {
  banco: string;
  ultimos4: string;
  alias: string;
}

export interface CuentaExistente {
  banco: string;
  ultimos_4: string;
}

const normal = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** Banco escrito a mano → el nombre con el que ya se guarda si es uno de los
 * conocidos ("bbva bancomer" no, pero "banbajío" o "BAN BAJIO" sí). */
export function nombreBanco(texto: string): string {
  const t = normal(texto).replace(/\s/g, "");
  const conocido = BANCOS_CON_LECTOR.find((b) => b.toLowerCase() === t);
  return conocido ?? texto.replace(/\s+/g, " ").trim();
}

export function tieneLector(banco: string): boolean {
  return BANCOS_CON_LECTOR.some((b) => b.toLowerCase() === normal(banco).replace(/\s/g, ""));
}

/** Error para mostrar, o null si se puede guardar. */
export function revisarCuentaNueva(c: CuentaNueva, existentes: CuentaExistente[]): string | null {
  const banco = nombreBanco(c.banco);
  if (banco.length < 2) return "Escribe el banco.";
  if (banco.length > 40) return "El nombre del banco es muy largo.";
  if (!/^\d{4}$/.test(c.ultimos4.trim())) return "La terminación son los últimos 4 dígitos de la cuenta.";
  if (existentes.some((e) => normal(e.banco) === normal(banco) && e.ultimos_4 === c.ultimos4.trim())) {
    return `Ya existe la cuenta ${banco} ····${c.ultimos4.trim()} en esta empresa.`;
  }
  return null;
}

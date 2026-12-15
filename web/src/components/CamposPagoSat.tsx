import { FORMAS_PAGO_SAT, METODOS_PAGO, condicionDesdeSelector, formaPagoDe, valorSelectorMetodo } from "../lib/pagoSat";

/** Opciones del selector de forma de pago con las claves del SAT. Si lo
 * guardado no es del catálogo (capturas viejas), se ofrece tal cual para no
 * borrarlo al abrir la orden. */
export function OpcionesFormaPago({ valor, vacio }: { valor: string; vacio?: string }) {
  const fuera = valor && !formaPagoDe(valor) ? valor : null;
  return (
    <>
      {vacio !== undefined && <option value="">{vacio}</option>}
      {fuera && <option value={fuera}>{fuera}</option>}
      {FORMAS_PAGO_SAT.map((f) => (
        <option key={f.clave} value={f.nombre}>
          {f.clave} {f.nombre}
        </option>
      ))}
    </>
  );
}

/** Valor normalizado de la forma de pago para el selector ("Cheque" → "Cheque nominativo"). */
export function valorFormaPago(texto: string | null | undefined): string {
  return formaPagoDe(texto)?.nombre ?? String(texto ?? "");
}

/** Selector de método de pago (PUE / PPD) que guarda en condicion_pago. */
export function SelectMetodoPago({
  condicion,
  onChange,
  vacio,
  className,
}: {
  condicion: string;
  onChange: (condicion: string) => void;
  vacio?: string;
  className?: string;
}) {
  return (
    <select value={valorSelectorMetodo(condicion)} onChange={(e) => onChange(condicionDesdeSelector(e.target.value, condicion))} className={className}>
      {vacio !== undefined && <option value="">{vacio}</option>}
      {METODOS_PAGO.map((m) => (
        <option key={m.valor} value={m.valor}>
          {m.etiqueta}
        </option>
      ))}
    </select>
  );
}

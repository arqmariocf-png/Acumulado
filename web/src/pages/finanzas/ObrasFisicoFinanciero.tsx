import { Navigate } from "react-router-dom";

/** Finanzas → Físico-financiero de obras (19-oct-2026). Desde el 7-dic-2026
 * hay un solo reporte oficial: Finanzas › Presupuestos › Avance
 * físico-financiero; esta ruta (y "Seguimiento de obras" de Dirección) lleva
 * ahí. */
export function ObrasFisicoFinanciero() {
  return <Navigate to="/finanzas/avance-financiero" replace />;
}

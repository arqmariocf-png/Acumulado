import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "../lib/supabase";
import { textoHorario } from "../lib/horasExtra";

// Aviso en el checador (10-dic-2026): las horas extra se marcan aparte, en
// /horas-extra, para no chocar con la entrada/salida ni con el cierre
// automático. Aquí solo se avisa si hay horas extra liberadas ahora o en curso.
interface Mis {
  liberaciones: { id: string; obra: string | null; hora_inicio: string; hora_fin: string; ahora: unknown }[];
  registros: { estado: string; obra: string | null }[];
}

export function AvisoHorasExtra() {
  const { data } = useQuery({
    queryKey: ["horas-extra", "mias"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fn_hx_mis");
      if (error) throw error;
      return data as Mis;
    },
    refetchInterval: 60_000,
    retry: 0,
  });
  if (!data) return null;
  const abierta = data.registros.find((r) => r.estado === "abierta");
  const ahora = data.liberaciones.find((l) => l.ahora);
  if (!abierta && !ahora) return null;
  return (
    <Link
      to="/horas-extra"
      className={`mb-3 block rounded-lg border-2 px-3 py-3 text-sm ${abierta ? "border-sky-300 bg-sky-50 text-sky-900" : "border-violet-300 bg-violet-50 text-violet-900"}`}
    >
      {abierta ? (
        <>
          <b>Horas extra en curso</b> · {abierta.obra ?? ""} — toca aquí para terminarlas (aparte de tu salida del checador).
        </>
      ) : (
        <>
          <b>Tienes horas extra liberadas ahora</b> · {ahora?.obra ?? ""} {ahora ? textoHorario(ahora.hora_inicio, ahora.hora_fin) : ""} — toca aquí para iniciarlas (se marcan aparte del checador).
        </>
      )}
    </Link>
  );
}

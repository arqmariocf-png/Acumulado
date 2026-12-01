import { Link, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";

// Aviso arriba de cualquier pantalla cuando la persona tiene algo por firmar
// de recibido (firma con QR, 1-dic-2026): liga directa a /firmar.
export function AvisoFirmasPendientes() {
  const { perfil } = useAuth();
  const { pathname } = useLocation();
  const { data = [] } = useQuery({
    queryKey: ["mis-firmas-pendientes", perfil?.id],
    enabled: !!perfil?.id && perfil.rol !== "pendiente",
    staleTime: 60_000,
    queryFn: async () => {
      const { data: d, error } = await supabase
        .from("firmas_documento")
        .select("id, token, titulo")
        .eq("para_profile_id", perfil!.id)
        .eq("estado", "pendiente")
        .gte("vence_en", new Date().toISOString())
        .order("created_at", { ascending: false })
        .limit(10);
      if (error) throw error;
      return (d ?? []) as { id: string; token: string; titulo: string }[];
    },
  });
  if (!data.length || pathname.startsWith("/firmar")) return null;
  const destino = data.length === 1 ? `/firmar/${data[0].token}` : "/firmar";
  return (
    <div className="mx-auto mb-3 max-w-7xl px-4">
      <Link to={destino} className="block rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 hover:bg-amber-100">
        ✍️ <span className="font-semibold">{data.length === 1 ? `Tienes por firmar: ${data[0].titulo}.` : `Tienes ${data.length} documentos por firmar de recibido.`}</span> Ábrelo y pulsa
        "Firmo de recibido". <span className="underline">Firmar</span>
      </Link>
    </div>
  );
}

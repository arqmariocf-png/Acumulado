import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { TEXTO_METODO, fechaHoraMx, type MetodoFirma, type RenglonFirma } from "../lib/firmaQr";

// Firmar de recibido (1-dic-2026, Mario: "la firma realízala con un QR para
// que sea muy fácil"). /firmar/<token> = lo que abre el QR o el aviso: la
// persona ve lo que recibe y firma con un toque desde su cuenta. /firmar sin
// token = mis firmas pendientes.

interface FirmaVista {
  id: string;
  titulo: string;
  contenido: { renglones?: RenglonFirma[]; obra?: string | null; entrega?: string | null };
  contenido_texto: string;
  para_nombre: string;
  estado: "pendiente" | "firmada" | "cancelada";
  vencida: boolean;
  creado_por_nombre: string | null;
  created_at: string;
  firmada_en: string | null;
  firmada_por_nombre: string | null;
  metodo: MetodoFirma | null;
  puedo_firmar: boolean;
}

export function Firmar() {
  const { token } = useParams();
  return <div className="mx-auto max-w-xl space-y-4 p-4">{token ? <FirmarDocumento token={token} /> : <MisFirmas />}</div>;
}

function FirmarDocumento({ token }: { token: string }) {
  const qc = useQueryClient();
  const { data, error, isLoading } = useQuery({
    queryKey: ["firma", token],
    queryFn: async () => {
      const { data: d, error: e } = await supabase.rpc("fn_firma_ver", { p_token: token });
      if (e) throw e;
      return d as FirmaVista;
    },
  });
  const firmar = useMutation({
    mutationFn: async () => {
      const { error: e } = await supabase.rpc("fn_firma_firmar", { p_token: token });
      if (e) throw e;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["firma", token] });
      void qc.invalidateQueries({ queryKey: ["mis-firmas"] });
    },
  });

  if (isLoading) return <p className="text-sm text-slate-400">Cargando…</p>;
  if (error || !data)
    return (
      <div className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">
        {(error as Error | null)?.message ?? "No se encontró la firma."}
        <div className="mt-2">
          <Link to="/firmar" className="underline">
            Ver mis firmas pendientes
          </Link>
        </div>
      </div>
    );

  const renglones = data.contenido?.renglones ?? [];
  const compromiso = data.contenido_texto.split("\n").slice(-1)[0];
  return (
    <div className="space-y-3">
      <h1 className="text-lg font-semibold text-slate-900">{data.titulo}</h1>
      <p className="text-sm text-slate-600">
        Para <strong>{data.para_nombre}</strong>
        {data.contenido?.obra ? ` · obra ${data.contenido.obra}` : ""}
        {data.creado_por_nombre ? ` · entrega ${data.creado_por_nombre}` : ""}
      </p>
      <ul className="divide-y divide-slate-100 rounded border border-slate-200 bg-white text-sm">
        {renglones.map((r, i) => (
          <li key={i} className="px-3 py-2">
            <span className="font-mono text-xs text-slate-500">{r.clave}</span> <span className="text-slate-900">{r.descripcion}</span>
            {r.detalle && <div className="text-xs text-slate-500">{r.detalle}</div>}
          </li>
        ))}
      </ul>
      <p className="rounded bg-slate-50 p-3 text-xs text-slate-600">{compromiso}</p>

      {data.estado === "firmada" ? (
        <div className="rounded bg-emerald-50 p-3 text-sm text-emerald-900">
          ✔ Firmado por <strong>{data.firmada_por_nombre}</strong> {data.metodo ? TEXTO_METODO[data.metodo] : ""}
          {data.firmada_en ? ` · ${fechaHoraMx(data.firmada_en)}` : ""}
        </div>
      ) : data.estado === "cancelada" ? (
        <p className="rounded bg-slate-100 p-3 text-sm text-slate-600">Esta firma se canceló.</p>
      ) : data.vencida ? (
        <p className="rounded bg-amber-50 p-3 text-sm text-amber-800">La liga venció: pide a quien te entregó que genere otra.</p>
      ) : data.puedo_firmar ? (
        <button
          className="w-full rounded bg-emerald-700 px-4 py-3 text-base font-semibold text-white disabled:opacity-50"
          disabled={firmar.isPending}
          onClick={() => firmar.mutate()}
        >
          {firmar.isPending ? "Firmando…" : "Firmo de recibido"}
        </button>
      ) : (
        <p className="rounded bg-amber-50 p-3 text-sm text-amber-800">Esta firma es para {data.para_nombre}: debe abrirla desde su propia cuenta.</p>
      )}
      {firmar.error && <p className="text-sm text-red-700">{(firmar.error as Error).message}</p>}
    </div>
  );
}

function MisFirmas() {
  const { perfil } = useAuth();
  const { data = [], isLoading } = useQuery({
    queryKey: ["mis-firmas", perfil?.id],
    enabled: !!perfil?.id,
    queryFn: async () => {
      const { data: d, error } = await supabase
        .from("firmas_documento")
        .select("id, token, titulo, estado, created_at, creado_por_nombre, firmada_en, vence_en")
        .eq("para_profile_id", perfil!.id)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return (d ?? []) as { id: string; token: string; titulo: string; estado: string; created_at: string; creado_por_nombre: string | null; firmada_en: string | null; vence_en: string }[];
    },
  });
  const pendientes = data.filter((f) => f.estado === "pendiente" && f.vence_en >= new Date().toISOString());
  return (
    <div className="space-y-3">
      <h1 className="text-lg font-semibold text-slate-900">Mis firmas</h1>
      {isLoading && <p className="text-sm text-slate-400">Cargando…</p>}
      {!isLoading && pendientes.length === 0 && <p className="text-sm text-slate-500">No tienes nada por firmar.</p>}
      {pendientes.map((f) => (
        <Link key={f.id} to={`/firmar/${f.token}`} className="block rounded border border-amber-200 bg-amber-50 p-3 text-sm hover:bg-amber-100">
          <span className="font-medium text-amber-900">{f.titulo}</span>
          <div className="text-xs text-amber-800">
            {f.creado_por_nombre ? `Entrega ${f.creado_por_nombre} · ` : ""}
            {fechaHoraMx(f.created_at)} · toca para firmar
          </div>
        </Link>
      ))}
      {data.filter((f) => f.estado === "firmada").length > 0 && (
        <div>
          <h2 className="mb-1 text-sm font-semibold text-slate-700">Ya firmadas</h2>
          <ul className="space-y-1 text-sm">
            {data
              .filter((f) => f.estado === "firmada")
              .map((f) => (
                <li key={f.id}>
                  <Link to={`/firmar/${f.token}`} className="underline">
                    {f.titulo}
                  </Link>{" "}
                  <span className="text-xs text-slate-500">{f.firmada_en ? fechaHoraMx(f.firmada_en) : ""}</span>
                </li>
              ))}
          </ul>
        </div>
      )}
    </div>
  );
}

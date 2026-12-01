import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { supabase } from "../lib/supabase";
import { TEXTO_METODO, fechaHoraMx, urlFirma, type FirmaImpresa, type MetodoFirma } from "../lib/firmaQr";
import { CamaraQr } from "./LectorCredencial";
import { FirmaDigital } from "./FirmaDigital";

// Panel de firma con QR (1-dic-2026, Mario: "la firma realízala con un QR para
// que sea muy fácil"). Quien entrega lo ve en su pantalla: la persona escanea el
// QR con su celular (entra con su cuenta y firma con un toque) o le llega el
// aviso; también se puede escanear su credencial QR o firmar con el dedo aquí.

export interface FirmaCreada {
  id: string;
  token: string;
  para_profile_id: string | null;
  para_nombre: string;
}

interface EstadoFirma {
  estado: "pendiente" | "firmada" | "cancelada";
  firmada_en: string | null;
  firmada_por_nombre: string | null;
  metodo: MetodoFirma | null;
  vencida: boolean;
}

export async function qrSvgDe(texto: string): Promise<string> {
  const QRCode = await import("qrcode");
  return QRCode.toString(texto, { type: "svg", errorCorrectionLevel: "M", margin: 1 });
}

/** Lo que va en la hoja impresa según cómo esté la firma. */
export async function firmaParaImprimir(firma: FirmaCreada | null, estado?: EstadoFirma | null, png?: string | null): Promise<FirmaImpresa | null> {
  if (!firma) return null;
  if (estado?.estado === "firmada")
    return { estado: "firmada", firmadaPor: estado.firmada_por_nombre, firmadaEn: estado.firmada_en, metodo: estado.metodo, firmaPng: png ?? null };
  return { estado: "pendiente", qrSvg: await qrSvgDe(urlFirma(window.location.origin, firma.token)) };
}

export function PanelFirmaQr({
  firma,
  onCerrar,
  onImprimir,
}: {
  firma: FirmaCreada;
  onCerrar: () => void;
  /** Imprime el documento con el QR o con la constancia de la firma. Recibe
   * una promesa: la ventana de impresión se abre en el clic (celular). */
  onImprimir?: (impresa: Promise<FirmaImpresa | null>) => void;
}) {
  const [qr, setQr] = useState<string | null>(null);
  const [modo, setModo] = useState<"qr" | "credencial" | "dedo">("qr");
  const [codigo, setCodigo] = useState("");
  const [png, setPng] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const url = urlFirma(window.location.origin, firma.token);

  useEffect(() => {
    let vivo = true;
    import("qrcode").then((Q) => Q.toDataURL(url, { margin: 1, width: 320 })).then((d) => vivo && setQr(d));
    return () => {
      vivo = false;
    };
  }, [url]);

  const { data: estado, refetch } = useQuery({
    queryKey: ["firma-estado", firma.token],
    queryFn: async () => {
      const { data, error: e } = await supabase.rpc("fn_firma_ver", { p_token: firma.token });
      if (e) throw e;
      return data as EstadoFirma;
    },
    refetchInterval: (q) => ((q.state.data as EstadoFirma | undefined)?.estado === "pendiente" || !q.state.data ? 3000 : false),
  });
  const firmada = estado?.estado === "firmada";

  const conCredencial = useMutation({
    mutationFn: async (c: string) => {
      const { error: e } = await supabase.rpc("fn_firma_con_credencial", { p_id: firma.id, p_codigo: c });
      if (e) throw e;
    },
    onSuccess: () => {
      setError(null);
      void refetch();
    },
    onError: (e) => setError((e as Error).message),
  });
  const conDedo = useMutation({
    mutationFn: async () => {
      if (!png) throw new Error("Pide que firme en el recuadro.");
      const { error: e } = await supabase.rpc("fn_firma_con_dibujo", { p_id: firma.id, p_png: png, p_nombre: firma.para_nombre });
      if (e) throw e;
    },
    onSuccess: () => {
      setError(null);
      void refetch();
    },
    onError: (e) => setError((e as Error).message),
  });

  const imprimir = () => {
    if (!onImprimir) return;
    onImprimir(firmaParaImprimir(firma, estado ?? null, modo === "dedo" ? png : null));
  };

  return (
    <div className="space-y-3 rounded border border-emerald-300 bg-white p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-medium text-slate-900">Firma de recibido · {firma.para_nombre}</h2>
          <p className="text-xs text-slate-500">
            {firma.para_profile_id ? "También le llegó un aviso a su celular para firmar." : "No tiene cuenta en el sistema: que firme con el dedo aquí."}
          </p>
        </div>
        <button className="text-xs underline" onClick={onCerrar}>
          cerrar
        </button>
      </div>

      {firmada ? (
        <div className="rounded bg-emerald-50 p-3 text-sm text-emerald-900">
          ✔ Firmado por <strong>{estado?.firmada_por_nombre}</strong> {estado?.metodo ? TEXTO_METODO[estado.metodo] : ""}
          {estado?.firmada_en ? ` · ${fechaHoraMx(estado.firmada_en)}` : ""}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-1 text-xs">
            {firma.para_profile_id && (
              <button className={`rounded-full border px-3 py-1 ${modo === "qr" ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300"}`} onClick={() => setModo("qr")}>
                QR para su celular
              </button>
            )}
            {firma.para_profile_id && (
              <button className={`rounded-full border px-3 py-1 ${modo === "credencial" ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300"}`} onClick={() => setModo("credencial")}>
                Escanear su credencial
              </button>
            )}
            <button className={`rounded-full border px-3 py-1 ${modo === "dedo" || !firma.para_profile_id ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300"}`} onClick={() => setModo("dedo")}>
              Firmar con el dedo aquí
            </button>
          </div>

          {firma.para_profile_id && modo === "qr" && (
            <div className="flex flex-col items-center gap-2">
              {qr ? <img src={qr} alt="QR para firmar" className="h-56 w-56" /> : <p className="text-sm text-slate-400">Generando QR…</p>}
              <p className="text-center text-sm text-slate-600">
                Que {firma.para_nombre} lo escanee con la cámara de su celular y pulse <strong>"Firmo de recibido"</strong>.
              </p>
              <p className="text-xs text-slate-400">Esperando la firma… (se actualiza solo)</p>
            </div>
          )}

          {firma.para_profile_id && modo === "credencial" && (
            <div className="space-y-2">
              <p className="text-sm text-slate-600">Que abra Mi perfil › Mi QR en su celular y escanéalo aquí.</p>
              <CamaraQr onCodigo={(c) => conCredencial.mutate(c)} />
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (codigo.trim()) conCredencial.mutate(codigo.trim());
                }}
                data-sin-borrador
              >
                <input className="flex-1 rounded border border-slate-300 px-2 py-1 text-sm" placeholder="o con lector de mano" value={codigo} onChange={(e) => setCodigo(e.target.value)} />
                <button className="rounded border border-slate-300 px-2 py-1 text-xs">Registrar</button>
              </form>
            </div>
          )}

          {(modo === "dedo" || !firma.para_profile_id) && (
            <div className="space-y-2">
              <p className="text-sm text-slate-600">{firma.para_nombre} firma en el recuadro:</p>
              <FirmaDigital onCambio={setPng} />
              <button className="rounded bg-slate-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50" disabled={!png || conDedo.isPending} onClick={() => conDedo.mutate()}>
                {conDedo.isPending ? "Guardando…" : "Guardar firma"}
              </button>
            </div>
          )}
        </>
      )}

      {error && <p className="rounded border border-red-200 bg-red-50 px-2 py-1 text-sm text-red-700">{error}</p>}
      {onImprimir && (
        <button className="rounded border border-slate-300 px-3 py-1.5 text-sm" onClick={imprimir}>
          {firmada ? "Imprimir con la firma" : "Imprimir con el QR para firmar"}
        </button>
      )}
    </div>
  );
}

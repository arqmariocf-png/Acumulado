// Referencias visuales de una requisición (foto o documento del material que
// se pide). El bucket "cargas" es privado y sin policies de Storage para
// authenticated, así que el archivo se sube y se firma aquí con la
// service_role; el registro (requisicion_adjuntos) se escribe con el cliente
// del propio usuario, así la RLS decide quién adjunta, quién ve y quién borra.
//
// POST multipart/form-data: requisicionId, lineaId?, nota?, file -> sube y registra
// GET  ?id=<uuid>                                                 -> liga firmada (60 s)
// DELETE json: { id }                                             -> borra registro y objeto
//
// Helpers en línea (sin _shared): lo desplegado de cada función trae su propia
// copia de _shared y no siempre coincide con el repo.

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

function clienteComoUsuario(req: Request): SupabaseClient {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
}

function clienteServicio(): SupabaseClient {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
}

const TAMANO_MAXIMO_BYTES = 25 * 1024 * 1024;

function nombreSeguro(nombre: string): string {
  const base = nombre.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  return (base || "archivo").slice(0, 120);
}

async function subir(req: Request): Promise<Response> {
  const usuario = clienteComoUsuario(req);
  const { data: { user } } = await usuario.auth.getUser();
  if (!user) return jsonResponse({ error: "No autenticado" }, 401);

  const { data: soloConsulta, error: errSolo } = await usuario.rpc("auth_solo_consulta");
  if (errSolo || soloConsulta === true) {
    return jsonResponse({ error: "Cuenta de solo consulta: puedes ver la información, pero no capturar, editar ni borrar." }, 403);
  }

  const form = await req.formData();
  const requisicionId = String(form.get("requisicionId") ?? "");
  const lineaId = String(form.get("lineaId") ?? "") || null;
  const nota = String(form.get("nota") ?? "").trim().slice(0, 500) || null;
  const archivo = form.get("file") as File | null;
  if (!requisicionId || !archivo) return jsonResponse({ error: "requisicionId y file son requeridos" }, 400);
  if (archivo.size > TAMANO_MAXIMO_BYTES) {
    return jsonResponse({ error: `El archivo pasa de ${TAMANO_MAXIMO_BYTES / 1024 / 1024} MB` }, 400);
  }

  const { data: req0, error: errReq } = await usuario.from("requisiciones").select("id").eq("id", requisicionId).maybeSingle();
  if (errReq || !req0) return jsonResponse({ error: "Requisición no encontrada o sin acceso" }, 403);

  const servicio = clienteServicio();
  const ruta = `requisiciones/${requisicionId}/${Date.now()}-${nombreSeguro(archivo.name)}`;
  const bytes = new Uint8Array(await archivo.arrayBuffer());
  const { error: errUp } = await servicio.storage.from("cargas").upload(ruta, bytes, {
    contentType: archivo.type || "application/octet-stream",
  });
  if (errUp) return jsonResponse({ error: `No se pudo guardar el archivo: ${errUp.message}` }, 500);

  const { data: fila, error: errIns } = await usuario
    .from("requisicion_adjuntos")
    .insert({
      requisicion_id: requisicionId,
      linea_id: lineaId,
      storage_path: ruta,
      nombre_original: archivo.name || "archivo",
      tipo_mime: archivo.type || null,
      tamano: archivo.size,
      nota,
      subido_por: user.id,
    })
    .select("*")
    .single();
  if (errIns) {
    await servicio.storage.from("cargas").remove([ruta]);
    return jsonResponse({ error: errIns.message }, 403);
  }
  return jsonResponse({ adjunto: fila });
}

async function descargar(req: Request, id: string): Promise<Response> {
  const usuario = clienteComoUsuario(req);
  const { data: fila, error } = await usuario.from("requisicion_adjuntos").select("storage_path, nombre_original").eq("id", id).maybeSingle();
  if (error || !fila) return jsonResponse({ error: "Archivo no encontrado o sin acceso" }, 404);
  const { data: firmada, error: errF } = await clienteServicio().storage.from("cargas").createSignedUrl(fila.storage_path, 60);
  if (errF || !firmada) return jsonResponse({ error: errF?.message ?? "No se pudo generar la liga" }, 500);
  return jsonResponse({ url: firmada.signedUrl, nombre: fila.nombre_original });
}

async function borrar(req: Request): Promise<Response> {
  const body = await req.json().catch(() => null);
  const id = body?.id as string | undefined;
  if (!id) return jsonResponse({ error: "id es requerido" }, 400);
  const usuario = clienteComoUsuario(req);
  const { data: fila, error } = await usuario.from("requisicion_adjuntos").select("storage_path").eq("id", id).maybeSingle();
  if (error || !fila) return jsonResponse({ error: "Archivo no encontrado o sin acceso" }, 404);
  const { error: errDel, count } = await usuario.from("requisicion_adjuntos").delete({ count: "exact" }).eq("id", id);
  if (errDel) return jsonResponse({ error: errDel.message }, 500);
  if (!count) return jsonResponse({ error: "Solo quien lo subió (o almacén/dirección) puede quitarlo" }, 403);
  await clienteServicio().storage.from("cargas").remove([fila.storage_path]);
  return jsonResponse({ ok: true });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    if (req.method === "POST") return await subir(req);
    if (req.method === "GET") {
      const id = new URL(req.url).searchParams.get("id");
      if (!id) return jsonResponse({ error: "id es requerido" }, 400);
      return await descargar(req, id);
    }
    if (req.method === "DELETE") return await borrar(req);
    return jsonResponse({ error: "Método no soportado" }, 405);
  } catch (err) {
    return jsonResponse({ error: (err as Error).message }, 500);
  }
});

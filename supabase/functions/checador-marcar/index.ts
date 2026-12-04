// Checador con evidencia: la marca de entrada/salida entra por aquí con la
// ubicación GPS y una foto tomada en el momento (pedido 21-sep-2026). Es el
// único camino para insertar en checador_registros -- la policy de insert
// directo se cerró para que nadie marque sin evidencia.
//
// POST multipart/form-data: tipo (entrada|salida|comida_inicio|comida_fin), foto (image/*, obligatoria en entrada/salida), lat, lng, precision
//   marcadaEn (ISO, opcional): hora real en que se marcó cuando la app
//   estaba sin señal y guardó la marca en el teléfono; se acepta hasta 7
//   días atrás y la marca queda con esa hora y sincronizada_offline = true.
//   -> { id, tipo, created_at }
// GET ?registroId=<uuid> -> { url } (signed URL 120 s de la foto; solo el
//   dueño de la marca, rh o admin)

import { respuestaCors, jsonResponse } from "../_shared/cors.ts";
import { clienteComoUsuario, clienteServicio, obtenerPerfilAutenticado, respuestaSoloConsulta } from "../_shared/supabase-clients.ts";

const FOTO_MAXIMA_BYTES = 6 * 1024 * 1024;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return respuestaCors();

  try {
    const perfil = await obtenerPerfilAutenticado(req);
    if (!perfil) return jsonResponse({ error: "No autenticado" }, 401);
    if (perfil.rol === "pendiente") return jsonResponse({ error: "Tu cuenta todavía no tiene acceso." }, 403);

    if (req.method === "GET") {
      const registroId = new URL(req.url).searchParams.get("registroId");
      if (!registroId) return jsonResponse({ error: "registroId es requerido" }, 400);
      // RLS de checador_registros: dueño, rh o admin.
      const { data: fila, error } = await clienteComoUsuario(req).from("checador_registros").select("foto_path").eq("id", registroId).maybeSingle();
      if (error || !fila) return jsonResponse({ error: "Marca no encontrada o sin permiso" }, 404);
      if (!fila.foto_path) return jsonResponse({ error: "Esta marca no tiene foto" }, 404);
      const { data: firmada, error: errFirma } = await clienteServicio().storage.from("cargas").createSignedUrl(fila.foto_path, 120);
      if (errFirma || !firmada) return jsonResponse({ error: errFirma?.message ?? "No se pudo firmar la foto" }, 500);
      return jsonResponse({ url: firmada.signedUrl });
    }

    // Ver una foto o archivo sí se puede; capturar no.
    if (perfil.soloConsulta) return respuestaSoloConsulta();

    const form = await req.formData();
    const tipo = String(form.get("tipo") ?? "");
    const foto = form.get("foto") as File | null;
    const lat = Number(form.get("lat"));
    const lng = Number(form.get("lng"));
    const precision = Number(form.get("precision"));
    const dispositivo = String(form.get("dispositivo") ?? "").slice(0, 200) || null;
    const marcadaEnCrudo = String(form.get("marcadaEn") ?? "").trim();
    let marcadaEn: Date | null = null;
    if (marcadaEnCrudo) {
      marcadaEn = new Date(marcadaEnCrudo);
      const ahoraMs = Date.now();
      if (Number.isNaN(marcadaEn.getTime())) return jsonResponse({ error: "marcadaEn inválida" }, 400);
      if (marcadaEn.getTime() > ahoraMs + 5 * 60 * 1000) return jsonResponse({ error: "La hora de la marca no puede estar en el futuro." }, 400);
      if (marcadaEn.getTime() < ahoraMs - 7 * 24 * 60 * 60 * 1000) return jsonResponse({ error: "La marca pendiente tiene más de 7 días; pide a RH que la registre a mano." }, 400);
    }

    const TIPOS = ["entrada", "salida", "comida_inicio", "comida_fin"];
    if (!TIPOS.includes(tipo)) return jsonResponse({ error: "tipo debe ser entrada, salida, comida_inicio o comida_fin" }, 400);
    // Foto obligatoria en entrada y salida; la comida solo pide ubicación.
    const pideFoto = tipo === "entrada" || tipo === "salida";
    if (pideFoto && (!foto || foto.size === 0)) return jsonResponse({ error: "La foto es obligatoria para marcar." }, 400);
    if (foto && foto.size > FOTO_MAXIMA_BYTES) return jsonResponse({ error: "La foto es demasiado grande (máximo 6 MB)." }, 400);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return jsonResponse({ error: "La ubicación es obligatoria para marcar. Activa el GPS y permite el acceso a tu ubicación." }, 400);
    }

    const dbServicio = clienteServicio();

    // Misma regla que la pantalla: entrada y salida se alternan. Para una
    // marca offline se valida contra la última marca ANTERIOR a su hora.
    let consultaUltima = dbServicio
      .from("checador_registros")
      .select("tipo, created_at")
      .eq("profile_id", perfil.id)
      .is("anulada_en", null)
      .order("created_at", { ascending: false })
      .limit(1);
    if (marcadaEn) consultaUltima = consultaUltima.lt("created_at", marcadaEn.toISOString());
    const { data: ultimaCruda } = await consultaUltima.maybeSingle();
    // Cada día (hora de México) empieza de nuevo (19-oct-2026: Laura y 6 más
    // dejaron una entrada sin salida otro día y ya no podían marcar entrada).
    const diaMx = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });
    // Turno nocturno o doble (4-dic-2026): una jornada abierta hace menos de
    // 16 h sigue abierta aunque ya sea otro día (entra 22:00, sale 06:00). Misma
    // regla que estadoChecador (web/src/lib/reporteChecador.ts).
    const momento = marcadaEn ?? new Date();
    const abierta =
      !!ultimaCruda &&
      (diaMx(new Date(ultimaCruda.created_at)) === diaMx(momento) ||
        (ultimaCruda.tipo !== "salida" && momento.getTime() - new Date(ultimaCruda.created_at).getTime() < 16 * 3600 * 1000));
    const ultima = abierta ? ultimaCruda : null;
    // Secuencia: entrada -> (comida_inicio -> comida_fin)* -> salida.
    const permitidos: Record<string, string[]> = {
      ninguna: ["entrada"],
      salida: ["entrada"],
      entrada: ["comida_inicio", "salida"],
      comida_fin: ["comida_inicio", "salida"],
      comida_inicio: ["comida_fin"],
    };
    const siguientes = permitidos[ultima?.tipo ?? "ninguna"] ?? ["entrada"];
    if (!siguientes.includes(tipo)) return jsonResponse({ error: `Tu siguiente marca debe ser: ${siguientes.join(" o ")}.` }, 409);

    const ahora = marcadaEn ?? new Date();
    let ruta: string | null = null;
    if (foto && foto.size > 0) {
      const extension = (foto.type.split("/")[1] || "jpg").replace(/[^a-z0-9]/gi, "").slice(0, 5) || "jpg";
      ruta = `checador/${perfil.id}/${ahora.toISOString().slice(0, 10)}/${ahora.getTime()}-${tipo}.${extension}`;
      const { error: errUpload } = await dbServicio.storage.from("cargas").upload(ruta, new Uint8Array(await foto.arrayBuffer()), {
        contentType: foto.type || "image/jpeg",
      });
      if (errUpload) return jsonResponse({ error: `No se pudo guardar la foto: ${errUpload.message}` }, 500);
    }

    const { data: insertado, error: errInsert } = await dbServicio
      .from("checador_registros")
      .insert({
        profile_id: perfil.id,
        tipo,
        lat,
        lng,
        precision_m: Number.isFinite(precision) ? precision : null,
        foto_path: ruta,
        dispositivo,
        created_at: ahora.toISOString(),
        marcada_en: ahora.toISOString(),
        sincronizada_offline: !!marcadaEn,
      })
      .select("id, tipo, created_at")
      .single();
    if (errInsert) return jsonResponse({ error: errInsert.message }, 500);

    return jsonResponse(insertado);
  } catch (err) {
    return jsonResponse({ error: (err as Error).message }, 500);
  }
});

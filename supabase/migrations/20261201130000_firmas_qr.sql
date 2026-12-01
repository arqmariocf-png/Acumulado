-- Firma con QR (1-dic-2026, Mario: "la firma realízala con un QR para que sea
-- muy fácil; esto también con todos los demás"). Un documento que alguien debe
-- firmar de recibido (resguardo de herramienta, responsiva de EPP) genera una
-- liga con token: el QR se muestra en pantalla y en la hoja impresa, y le
-- llega un aviso push a la persona. Se firma de tres maneras:
--   qr_cuenta  : la persona abre la liga con SU sesión y pulsa "Firmo de
--                recibido" (solo la persona a la que va dirigido).
--   credencial : quien entrega escanea la credencial QR de la persona
--                (Mi perfil › Mi QR; dura 10 minutos y sale de su sesión).
--   dibujo     : quien no tiene cuenta firma con el dedo en el dispositivo de
--                quien entrega.
-- Queda la foto de lo que se firmó (contenido), quién, cuándo, cómo, IP,
-- navegador y un hash. No se edita ni se borra; se cancela.
-- (Ya aplicado en producción como firmas_qr.)

create table if not exists public.firmas_documento (
  id uuid primary key default gen_random_uuid(),
  grupo_id uuid not null references public.grupos(id),
  empresa_id uuid references public.empresas(id),
  tipo text not null check (tipo in ('resguardo_herramienta', 'responsiva_epp')),
  referencia jsonb not null default '{}'::jsonb,
  titulo text not null,
  contenido jsonb not null default '{}'::jsonb,
  contenido_texto text not null,
  para_profile_id uuid references auth.users(id),
  para_personal_id uuid references public.personal(id),
  para_nombre text not null,
  token text not null unique,
  creado_por uuid references auth.users(id) default auth.uid(),
  creado_por_nombre text,
  created_at timestamptz not null default now(),
  vence_en timestamptz not null default now() + interval '30 days',
  estado text not null default 'pendiente' check (estado in ('pendiente', 'firmada', 'cancelada')),
  firmada_en timestamptz,
  firmada_por uuid references auth.users(id),
  firmada_por_nombre text,
  metodo text check (metodo in ('qr_cuenta', 'credencial', 'dibujo')),
  firma_png text check (firma_png is null or (firma_png like 'data:image/png;base64,%' and length(firma_png) <= 200000)),
  registro_por uuid references auth.users(id),
  hash text,
  ip text,
  navegador text,
  cancelada_motivo text
);

create index if not exists firmas_documento_grupo_idx on public.firmas_documento (grupo_id);
create index if not exists firmas_documento_empresa_idx on public.firmas_documento (empresa_id);
create index if not exists firmas_documento_para_idx on public.firmas_documento (para_profile_id);
create index if not exists firmas_documento_para_personal_idx on public.firmas_documento (para_personal_id);
create index if not exists firmas_documento_creado_idx on public.firmas_documento (creado_por);
create index if not exists firmas_documento_firmada_por_idx on public.firmas_documento (firmada_por);
create index if not exists firmas_documento_registro_idx on public.firmas_documento (registro_por);
create index if not exists firmas_documento_tipo_idx on public.firmas_documento (tipo, estado);

-- Quién genera y ve las firmas de cada tipo.
create or replace function public.fn_firma_opera_tipo(p_tipo text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case p_tipo
    when 'resguardo_herramienta' then public.auth_opera_herramienta()
    when 'responsiva_epp' then public.auth_opera_epp()
    else false
  end;
$$;

revoke all on function public.fn_firma_opera_tipo(text) from public, anon;
grant execute on function public.fn_firma_opera_tipo(text) to authenticated;

alter table public.firmas_documento enable row level security;

create policy frontera_organizacion on public.firmas_documento as restrictive for all
  using (grupo_id = any ((select public.auth_grupos_alcance())::uuid[]))
  with check (grupo_id = any ((select public.auth_grupos_alcance())::uuid[]));

create policy espectador_sin_datos on public.firmas_documento as restrictive for select to authenticated
  using (not (select public.auth_es_espectador()));

create policy director_general on public.firmas_documento for all to authenticated
  using ((select public.auth_admin_global_definer()))
  with check ((select public.auth_admin_global_definer()));

create policy firmas_documento_select on public.firmas_documento for select to authenticated
  using (
    para_profile_id = (select auth.uid())
    or creado_por = (select auth.uid())
    or public.fn_firma_opera_tipo(tipo)
  );

create trigger solo_consulta before insert or update or delete on public.firmas_documento
  for each statement execute function public.bloquear_solo_consulta();

grant select on public.firmas_documento to authenticated;

-- Crear la firma pendiente. Devuelve id y token. Avisa por push a la persona si
-- tiene cuenta.
create or replace function public.fn_firma_crear(
  p_tipo text,
  p_referencia jsonb,
  p_titulo text,
  p_contenido jsonb,
  p_contenido_texto text,
  p_para_profile uuid,
  p_para_personal uuid,
  p_para_nombre text,
  p_empresa uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_grupo uuid;
  v_perfil uuid := p_para_profile;
  v_token text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  v_id uuid;
begin
  if auth.uid() is null or not public.fn_firma_opera_tipo(p_tipo) then
    raise exception 'No puedes generar esta firma.' using errcode = '42501';
  end if;
  if nullif(btrim(p_para_nombre), '') is null then raise exception 'Falta a quién va la firma.'; end if;
  if nullif(btrim(p_contenido_texto), '') is null then raise exception 'Falta lo que se firma.'; end if;
  select grupo_id into v_grupo from public.profiles where id = auth.uid();
  if p_empresa is not null and not (p_empresa = any (public.auth_empresas_organizacion())) then
    raise exception 'La empresa no es de tu organización.';
  end if;
  if v_perfil is null and p_para_personal is not null then
    select profile_id into v_perfil from public.personal where id = p_para_personal and grupo_id = v_grupo;
  end if;
  if v_perfil is not null and not exists (select 1 from public.profiles where id = v_perfil and grupo_id = v_grupo) then
    raise exception 'La persona no es de tu organización.';
  end if;

  insert into public.firmas_documento (grupo_id, empresa_id, tipo, referencia, titulo, contenido, contenido_texto,
                                       para_profile_id, para_personal_id, para_nombre, token, creado_por_nombre)
  values (v_grupo, p_empresa, p_tipo, coalesce(p_referencia, '{}'::jsonb), btrim(p_titulo), coalesce(p_contenido, '{}'::jsonb),
          p_contenido_texto, v_perfil, p_para_personal, btrim(p_para_nombre), v_token,
          (select nombre from public.profiles where id = auth.uid()))
  returning id into v_id;

  if v_perfil is not null then
    perform public.fn_push_aviso(array[v_perfil], 'Firma de recibido', btrim(p_titulo) || ': ábrelo y firma con un toque.', '/firmar/' || v_token);
  end if;
  return jsonb_build_object('id', v_id, 'token', v_token, 'para_profile_id', v_perfil);
end;
$$;

revoke all on function public.fn_firma_crear(text, jsonb, text, jsonb, text, uuid, uuid, text, uuid) from public, anon;
grant execute on function public.fn_firma_crear(text, jsonb, text, jsonb, text, uuid, uuid, text, uuid) to authenticated;

-- Ver una firma por su token (la página /firmar/<token>): la persona a la que
-- va, quien la generó o quien opera ese tipo. Dice si quien pregunta puede
-- firmar.
create or replace function public.fn_firma_ver(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  f public.firmas_documento;
begin
  if auth.uid() is null then raise exception 'Entra con tu cuenta para firmar.'; end if;
  select * into f from public.firmas_documento where token = btrim(p_token);
  if f.id is null then raise exception 'Esta liga de firma no existe.'; end if;
  if not (f.grupo_id = any (public.auth_grupos_alcance())) then raise exception 'Esta liga de firma no existe.'; end if;
  if not (f.para_profile_id = auth.uid() or f.creado_por = auth.uid() or public.fn_firma_opera_tipo(f.tipo) or public.auth_admin_global()) then
    raise exception 'Esta firma es para %: entra con su cuenta.', f.para_nombre;
  end if;
  return jsonb_build_object(
    'id', f.id, 'tipo', f.tipo, 'titulo', f.titulo, 'contenido', f.contenido, 'contenido_texto', f.contenido_texto,
    'para_nombre', f.para_nombre, 'para_profile_id', f.para_profile_id, 'estado', f.estado,
    'vencida', f.estado = 'pendiente' and f.vence_en < now(),
    'creado_por_nombre', f.creado_por_nombre, 'created_at', f.created_at,
    'firmada_en', f.firmada_en, 'firmada_por_nombre', f.firmada_por_nombre, 'metodo', f.metodo,
    'puedo_firmar', f.estado = 'pendiente' and f.vence_en >= now() and f.para_profile_id = auth.uid(),
    'token', f.token);
end;
$$;

revoke all on function public.fn_firma_ver(text) from public, anon;
grant execute on function public.fn_firma_ver(text) to authenticated;

-- Cierra la firma (uso interno de las tres maneras).
create or replace function public.fn_firma_cerrar(p_id uuid, p_firmante uuid, p_nombre text, p_metodo text, p_png text)
returns public.firmas_documento
language plpgsql
security definer
set search_path = public
as $$
declare
  f public.firmas_documento;
  v_headers json := current_setting('request.headers', true)::json;
  v_ahora timestamptz := now();
begin
  select * into f from public.firmas_documento where id = p_id for update;
  if f.id is null then raise exception 'Firma no encontrada.'; end if;
  if f.estado <> 'pendiente' then raise exception 'Esta firma ya está %.', f.estado; end if;
  if f.vence_en < v_ahora then raise exception 'La liga de firma ya venció: genera otra.'; end if;
  update public.firmas_documento
     set estado = 'firmada', firmada_en = v_ahora, firmada_por = p_firmante, firmada_por_nombre = p_nombre,
         metodo = p_metodo, firma_png = p_png, registro_por = auth.uid(),
         hash = encode(sha256(convert_to(f.contenido_texto || '|' || coalesce(p_firmante::text, p_nombre) || '|' || v_ahora::text || '|' || coalesce(p_png, ''), 'UTF8')), 'hex'),
         ip = nullif(split_part(coalesce(v_headers ->> 'x-forwarded-for', ''), ',', 1), ''),
         navegador = left(v_headers ->> 'user-agent', 300)
   where id = p_id
  returning * into f;
  return f;
end;
$$;

revoke all on function public.fn_firma_cerrar(uuid, uuid, text, text, text) from public, anon, authenticated;

-- 1) La persona firma con su sesión (abrió el QR o el aviso).
create or replace function public.fn_firma_firmar(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  f public.firmas_documento;
begin
  if auth.uid() is null then raise exception 'Entra con tu cuenta para firmar.'; end if;
  select * into f from public.firmas_documento where token = btrim(p_token);
  if f.id is null or not (f.grupo_id = any (public.auth_grupos_alcance())) then raise exception 'Esta liga de firma no existe.'; end if;
  if f.para_profile_id is distinct from auth.uid() then
    raise exception 'Esta firma es para %: solo esa persona la firma desde su cuenta.', f.para_nombre;
  end if;
  f := public.fn_firma_cerrar(f.id, auth.uid(), (select nombre from public.profiles where id = auth.uid()), 'qr_cuenta', null);
  return jsonb_build_object('id', f.id, 'firmada_en', f.firmada_en, 'firmada_por_nombre', f.firmada_por_nombre);
end;
$$;

revoke all on function public.fn_firma_firmar(text) from public, anon;
grant execute on function public.fn_firma_firmar(text) to authenticated;

-- 2) Quien entrega escanea la credencial QR de la persona.
create or replace function public.fn_firma_con_credencial(p_id uuid, p_codigo text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  f public.firmas_documento;
  c public.credenciales_qr;
  v_codigo text := regexp_replace(btrim(coalesce(p_codigo, '')), '^ACU1:', '');
  v_esperado uuid;
begin
  select * into f from public.firmas_documento where id = p_id;
  if f.id is null or not (f.grupo_id = any (public.auth_grupos_alcance())) then raise exception 'Firma no encontrada.'; end if;
  if not (public.fn_firma_opera_tipo(f.tipo) or f.creado_por = auth.uid()) then
    raise exception 'Solo quien entrega registra la firma con la credencial.' using errcode = '42501';
  end if;
  select * into c from public.credenciales_qr where codigo = v_codigo;
  if c.profile_id is null then raise exception 'Credencial no reconocida. Pide que abra su QR otra vez.'; end if;
  if c.expira < now() then raise exception 'La credencial ya venció. Pide que abra su QR otra vez.'; end if;
  if c.grupo_id <> f.grupo_id then raise exception 'Credencial de otra organización.'; end if;
  v_esperado := coalesce(f.para_profile_id, (select profile_id from public.personal where id = f.para_personal_id));
  if v_esperado is null then
    raise exception '% no tiene cuenta en el sistema: que firme con el dedo.', f.para_nombre;
  end if;
  if c.profile_id <> v_esperado then
    raise exception 'Esa credencial es de %, no de %.', (select nombre from public.profiles where id = c.profile_id), f.para_nombre;
  end if;
  f := public.fn_firma_cerrar(f.id, c.profile_id, (select nombre from public.profiles where id = c.profile_id), 'credencial', null);
  return jsonb_build_object('id', f.id, 'firmada_en', f.firmada_en, 'firmada_por_nombre', f.firmada_por_nombre);
end;
$$;

revoke all on function public.fn_firma_con_credencial(uuid, text) from public, anon;
grant execute on function public.fn_firma_con_credencial(uuid, text) to authenticated;

-- 3) Firma con el dedo en el dispositivo de quien entrega.
create or replace function public.fn_firma_con_dibujo(p_id uuid, p_png text, p_nombre text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  f public.firmas_documento;
begin
  select * into f from public.firmas_documento where id = p_id;
  if f.id is null or not (f.grupo_id = any (public.auth_grupos_alcance())) then raise exception 'Firma no encontrada.'; end if;
  if not (public.fn_firma_opera_tipo(f.tipo) or f.creado_por = auth.uid()) then
    raise exception 'Solo quien entrega registra la firma.' using errcode = '42501';
  end if;
  if p_png is null or p_png not like 'data:image/png;base64,%' then raise exception 'Falta la firma.'; end if;
  f := public.fn_firma_cerrar(f.id, f.para_profile_id, coalesce(nullif(btrim(p_nombre), ''), f.para_nombre), 'dibujo', p_png);
  return jsonb_build_object('id', f.id, 'firmada_en', f.firmada_en, 'firmada_por_nombre', f.firmada_por_nombre);
end;
$$;

revoke all on function public.fn_firma_con_dibujo(uuid, text, text) from public, anon;
grant execute on function public.fn_firma_con_dibujo(uuid, text, text) to authenticated;

create or replace function public.fn_firma_cancelar(p_id uuid, p_motivo text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  f public.firmas_documento;
begin
  select * into f from public.firmas_documento where id = p_id;
  if f.id is null or not (f.grupo_id = any (public.auth_grupos_alcance())) then raise exception 'Firma no encontrada.'; end if;
  if not (public.fn_firma_opera_tipo(f.tipo) or f.creado_por = auth.uid()) then raise exception 'No puedes cancelar esta firma.' using errcode = '42501'; end if;
  if f.estado <> 'pendiente' then raise exception 'Solo se cancela una firma pendiente.'; end if;
  update public.firmas_documento set estado = 'cancelada', cancelada_motivo = nullif(btrim(p_motivo), '') where id = p_id;
end;
$$;

revoke all on function public.fn_firma_cancelar(uuid, text) from public, anon;
grant execute on function public.fn_firma_cancelar(uuid, text) to authenticated;

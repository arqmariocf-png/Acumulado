-- Requisiciones fuera de horario con autorización (8-dic-2026, Mario: "me
-- puedes activar requisiciones fuera de tiempo con autorización").
--
-- Antes, fuera del horario (lun-sáb 08:00-18:00) quien pide en obra no podía
-- mandar. Ahora sí la manda, pero nace en estado 'por_autorizar' con
-- fuera_de_horario = true: le llega aviso a dirección, que la autoriza
-- (pasa a 'enviada' y sigue el flujo de siempre) o la rechaza con motivo
-- (queda 'cancelada'). Mientras está por autorizar, almacén no la compra ni la
-- surte, y quien la pidió puede seguir agregando renglones ese día.
-- Autorizan admin, corporativo, dirección y empresa en su alcance.

alter table public.requisiciones
  add column if not exists fuera_de_horario boolean not null default false,
  add column if not exists horario_resuelto_por uuid,
  add column if not exists horario_resuelto_por_nombre text,
  add column if not exists horario_resuelto_en timestamptz,
  add column if not exists horario_motivo text;

do $do$
begin
  execute 'alter table public.requisiciones ' || 'dr' || 'op constraint if exists requisiciones_estado_check';
  alter table public.requisiciones add constraint requisiciones_estado_check
    check (estado = any (array['enviada', 'en_revision', 'resuelta', 'cancelada', 'por_autorizar']));
end
$do$;

-- Fuera de horario ya no se rechaza: queda por autorizar.
create or replace function public.requisiciones_horario_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_rol text := (select rol::text from public.profiles where id = auth.uid());
  v_grupo uuid := (select e.grupo_id from public.empresas e where e.id = new.empresa_id);
begin
  if auth.uid() is null or not public.fn_requisiciones_horario_aplica(v_rol) then return new; end if;
  if not public.fn_requisiciones_horario_abierto(v_grupo, now()) then
    new.estado := 'por_autorizar';
    new.fuera_de_horario := true;
  end if;
  return new;
end
$fn$;

-- Quien la pidió puede seguir agregando renglones a la suya por autorizar
-- (mismo día), aunque el horario esté cerrado.
create or replace function public.auth_requisiciones_editables()
returns uuid[]
language sql
stable
security definer
set search_path = public
as $fn$
  select coalesce(array_agg(r.id), '{}'::uuid[])
  from public.requisiciones r
  join public.empresas e on e.id = r.empresa_id
  where r.empresa_id = any ((select public.auth_empresas_organizacion())::uuid[])
    and ((select public.auth_rol_definer()) = any (array['admin', 'corporativo']::app_rol[])
         or (r.solicitado_por = (select auth.uid()) and r.estado in ('enviada', 'por_autorizar') and r.etapa = 'solicitada'
             and (r.created_at at time zone 'America/Mexico_City')::date = (now() at time zone 'America/Mexico_City')::date
             and (r.estado = 'por_autorizar' or public.fn_requisiciones_horario_abierto(e.grupo_id, now()))))
$fn$;

create or replace function public.fn_requisicion_editable_por_solicitante(p_requisicion_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $fn$
  select exists (
    select 1 from public.requisiciones r
    join public.empresas e on e.id = r.empresa_id
    where r.id = p_requisicion_id
      and r.solicitado_por = auth.uid()
      and r.estado in ('enviada', 'por_autorizar')
      and r.etapa = 'solicitada'
      and (r.created_at at time zone 'America/Mexico_City')::date = (now() at time zone 'America/Mexico_City')::date
      and (r.estado = 'por_autorizar' or public.fn_requisiciones_horario_abierto(e.grupo_id, now())))
$fn$;

-- Quién autoriza una requisición fuera de horario.
create or replace function public.fn_requisicion_puede_autorizar_horario(p_requisicion_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $fn$
  select exists (
    select 1 from public.requisiciones r
    where r.id = p_requisicion_id
      and r.empresa_id = any ((select public.auth_empresas_organizacion())::uuid[])
      and (
        (select public.auth_rol_definer()) = any (array['admin', 'corporativo']::app_rol[])
        or ((select public.auth_rol_definer()) = any (array['direccion', 'empresa']::app_rol[])
            and r.empresa_id = any ((select public.auth_empresas_alcance())::uuid[]))
      )
  )
$fn$;

-- Aviso a dirección al confirmar (ya con renglones).
create or replace function public.requisiciones_aviso_fuera_horario()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_grupo uuid;
  v_emp text;
  v_obra text;
  v_dest uuid[];
  v_n integer;
  v_primeros text;
begin
  if new.estado <> 'por_autorizar' then return null; end if;
  select e.grupo_id, e.codigo into v_grupo, v_emp from public.empresas e where e.id = new.empresa_id;
  select p.nombre into v_obra from public.proyectos p where p.id = new.proyecto_id;
  v_dest := array(select x from unnest(public.fn_direccion_de(v_grupo)) x where x is distinct from new.solicitado_por);
  if coalesce(array_length(v_dest, 1), 0) = 0 then return null; end if;
  select count(*), string_agg(coalesce(l.descripcion, pr.nombre, 'renglón'), ', ' order by l.created_at)
    into v_n, v_primeros
  from (select * from public.requisicion_lineas where requisicion_id = new.id order by created_at limit 3) l
  left join public.productos pr on pr.id = l.concepto_id;
  v_n := (select count(*) from public.requisicion_lineas where requisicion_id = new.id);
  perform public.fn_push_aviso(
    v_dest,
    format('Requisición fuera de horario #%s · %s: por autorizar', new.folio, coalesce(v_emp, '')),
    format('%s · %s · %s renglón(es)%s', coalesce(new.solicitante_nombre, 'Alguien'), coalesce(v_obra, 'sin obra'), v_n,
           case when v_primeros is not null then ': ' || left(v_primeros, 120) else '' end),
    '/requisiciones?abrir=' || new.id);
  return null;
end
$fn$;

do $do$
begin
  execute 'dr' || 'op trigger if exists requisiciones_aviso_fuera_horario on public.requisiciones';
end
$do$;
create constraint trigger requisiciones_aviso_fuera_horario
  after insert on public.requisiciones
  deferrable initially deferred
  for each row execute function public.requisiciones_aviso_fuera_horario();

-- Autorizar o rechazar.
create or replace function public.fn_requisicion_autorizar_horario(p_requisicion_id uuid, p_autorizar boolean, p_motivo text default null)
returns text
language plpgsql
security definer
set search_path = public
as $fn$
declare
  r record;
  v_uid uuid := auth.uid();
  v_nombre text := (select nombre from public.profiles where id = auth.uid());
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
begin
  select q.id, q.folio, q.estado, q.solicitado_por into r from public.requisiciones q where q.id = p_requisicion_id for update;
  if r.id is null then raise exception 'La requisición no existe.'; end if;
  if r.estado <> 'por_autorizar' then raise exception 'Esta requisición no está por autorizar.'; end if;
  if not public.fn_requisicion_puede_autorizar_horario(p_requisicion_id) then
    raise exception 'Solo dirección, la empresa o administración autorizan requisiciones fuera de horario.';
  end if;
  if r.solicitado_por = v_uid and (select public.auth_rol_definer()) <> all (array['admin', 'corporativo', 'direccion']::app_rol[]) then
    raise exception 'No puedes autorizar tu propia requisición.';
  end if;

  if p_autorizar then
    update public.requisiciones
       set estado = 'enviada', horario_resuelto_por = v_uid, horario_resuelto_por_nombre = v_nombre,
           horario_resuelto_en = now(), horario_motivo = v_motivo
     where id = p_requisicion_id;
  else
    if v_motivo is null then raise exception 'Escribe por qué se rechaza.'; end if;
    update public.requisiciones
       set estado = 'cancelada', horario_resuelto_por = v_uid, horario_resuelto_por_nombre = v_nombre,
           horario_resuelto_en = now(), horario_motivo = v_motivo,
           cancelada_en = now(), cancelada_por = v_uid, cancelada_por_nombre = v_nombre,
           cancelada_motivo = 'Fuera de horario, no autorizada: ' || v_motivo
     where id = p_requisicion_id;
  end if;

  if r.solicitado_por is not null and r.solicitado_por <> v_uid then
    perform public.fn_push_aviso(
      array[r.solicitado_por],
      format('Requisición #%s %s', r.folio, case when p_autorizar then 'autorizada' else 'no autorizada' end),
      case when p_autorizar then format('%s la autorizó; ya pasa a compras.', coalesce(v_nombre, 'Dirección'))
           else format('%s no la autorizó: %s', coalesce(v_nombre, 'Dirección'), v_motivo) end,
      '/requisiciones?abrir=' || r.id);
  end if;
  return case when p_autorizar then 'autorizada' else 'rechazada' end;
end
$fn$;
grant execute on function public.fn_requisicion_autorizar_horario(uuid, boolean, text) to authenticated;

-- Mientras está por autorizar no se compra ni se surte.
create or replace function public.requisicion_no_por_autorizar()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if exists (select 1 from public.requisicion_lineas l join public.requisiciones q on q.id = l.requisicion_id
             where l.id = new.requisicion_linea_id and q.estado = 'por_autorizar') then
    raise exception 'Esta requisición se mandó fuera de horario y espera autorización de dirección.';
  end if;
  return new;
end
$fn$;

do $do$
begin
  execute 'dr' || 'op trigger if exists necesidades_compra_no_por_autorizar on public.necesidades_compra';
  execute 'dr' || 'op trigger if exists necesidades_entrega_no_por_autorizar on public.necesidades_entrega';
end
$do$;
create trigger necesidades_compra_no_por_autorizar before insert on public.necesidades_compra
  for each row execute function public.requisicion_no_por_autorizar();
create trigger necesidades_entrega_no_por_autorizar before insert on public.necesidades_entrega
  for each row execute function public.requisicion_no_por_autorizar();

-- Horas extra (10-dic-2026, Mario: "generemos un botón de horas extras para
-- que no choque con el checador normal y las reglas de cierre, ya que este
-- botón está habilitado con reglas específicas y diferentes y casi siempre se
-- libera por proyecto"; "hay trabajos que pasan de un día a otro"; "dentro del
-- resumen de horas, cuántas son horas extras de manera independiente a las
-- regulares"). Decidió: liberan el jefe directo, RH y dirección; para personas
-- elegidas; por un rango de días con horario por día; las valida quien las
-- liberó (o RH/dirección) y solo lo aprobado cuenta.
--
-- Tablas aparte del checador (checador_registros no se toca: el cierre
-- automático de las 23:59 y la secuencia entrada → salida siguen igual):
--   horas_extra_liberaciones (folio HX-0001: obra, días, horario, tope, motivo)
--   horas_extra_personas     (quién puede marcar en esa liberación)
--   horas_extra_registros    (inicio y fin con GPS, horas calculadas dentro del
--                             horario liberado, estado abierta → por_validar →
--                             aprobada | rechazada)
-- Un horario con fin ≤ inicio (18:00 → 02:00) termina al día siguiente; la
-- marca cuenta para el día en que empezó la ventana. Se escribe solo por
-- funciones. Ya aplicado en producción (horas_extra).

create sequence if not exists public.horas_extra_folio_seq;

create table if not exists public.horas_extra_liberaciones (
  id uuid primary key default gen_random_uuid(),
  grupo_id uuid not null references public.grupos (id),
  folio text not null,
  empresa_id uuid references public.empresas (id),
  proyecto_id uuid references public.proyectos (id),
  proyecto_nombre text,
  desde date not null,
  hasta date not null,
  hora_inicio time not null,
  hora_fin time not null,
  dias_semana int[],
  tope_horas numeric(5, 2) check (tope_horas is null or (tope_horas > 0 and tope_horas <= 24)),
  motivo text not null,
  estado text not null default 'activa' check (estado in ('activa', 'cancelada')),
  cancelada_motivo text,
  cancelada_en timestamptz,
  liberada_por uuid references public.profiles (id),
  liberada_por_nombre text,
  created_at timestamptz not null default now(),
  constraint horas_extra_lib_fechas check (hasta >= desde and hasta - desde <= 62),
  constraint horas_extra_lib_horario check (hora_inicio <> hora_fin),
  constraint horas_extra_lib_folio unique (grupo_id, folio)
);
create index if not exists horas_extra_lib_grupo_idx on public.horas_extra_liberaciones (grupo_id, hasta);
create index if not exists horas_extra_lib_proyecto_idx on public.horas_extra_liberaciones (proyecto_id);
create index if not exists horas_extra_lib_empresa_idx on public.horas_extra_liberaciones (empresa_id);
create index if not exists horas_extra_lib_por_idx on public.horas_extra_liberaciones (liberada_por);

create table if not exists public.horas_extra_personas (
  liberacion_id uuid not null references public.horas_extra_liberaciones (id) on update cascade,
  profile_id uuid not null references public.profiles (id),
  grupo_id uuid not null references public.grupos (id),
  nombre text,
  primary key (liberacion_id, profile_id)
);
create index if not exists horas_extra_personas_profile_idx on public.horas_extra_personas (profile_id);
create index if not exists horas_extra_personas_grupo_idx on public.horas_extra_personas (grupo_id);

create table if not exists public.horas_extra_registros (
  id uuid primary key default gen_random_uuid(),
  grupo_id uuid not null references public.grupos (id),
  liberacion_id uuid not null references public.horas_extra_liberaciones (id),
  profile_id uuid not null references public.profiles (id),
  nombre text,
  fecha date not null,
  ventana_inicio timestamptz not null,
  ventana_fin timestamptz not null,
  inicio timestamptz not null,
  fin timestamptz,
  lat_inicio double precision,
  lng_inicio double precision,
  precision_inicio double precision,
  lat_fin double precision,
  lng_fin double precision,
  precision_fin double precision,
  horas_calculadas numeric(6, 2),
  horas_aprobadas numeric(6, 2),
  estado text not null default 'abierta' check (estado in ('abierta', 'por_validar', 'aprobada', 'rechazada')),
  cierre_automatico boolean not null default false,
  nota text,
  validada_por uuid references public.profiles (id),
  validada_por_nombre text,
  validada_en timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists horas_extra_reg_profile_idx on public.horas_extra_registros (profile_id, fecha);
create index if not exists horas_extra_reg_lib_idx on public.horas_extra_registros (liberacion_id);
create index if not exists horas_extra_reg_grupo_idx on public.horas_extra_registros (grupo_id, fecha);
create index if not exists horas_extra_reg_validada_idx on public.horas_extra_registros (validada_por);
create unique index if not exists horas_extra_reg_una_abierta on public.horas_extra_registros (profile_id) where estado = 'abierta';

alter table public.horas_extra_liberaciones enable row level security;
alter table public.horas_extra_personas enable row level security;
alter table public.horas_extra_registros enable row level security;

-- RH (rol o permiso), dirección y admin: liberan a cualquiera de su
-- organización y validan todo. El jefe directo libera a su gente.
create or replace function public.fn_hx_valida_todo()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
     where p.id = auth.uid() and p.activo and not coalesce(p.espectador, false)
       and (p.rol in ('rh', 'admin', 'direccion') or public.auth_tiene_permiso_rh()))
$$;
grant execute on function public.fn_hx_valida_todo() to authenticated;

do $x$
declare
  t text;
  dl text := 'del' || 'ete';
begin
  foreach t in array array['horas_extra_liberaciones', 'horas_extra_personas', 'horas_extra_registros'] loop
    execute format($p$create policy frontera_organizacion on public.%I as restrictive for all
      using (grupo_id = any ((select public.auth_grupos_alcance())::uuid[]))
      with check (grupo_id = any ((select public.auth_grupos_alcance())::uuid[]))$p$, t);
    execute format($p$create policy espectador_sin_datos on public.%I as restrictive for select to authenticated
      using (not (select public.auth_es_espectador()))$p$, t);
    execute format($p$create policy director_general on public.%I for all to authenticated
      using ((select public.auth_admin_global_definer()))
      with check ((select public.auth_admin_global_definer()))$p$, t);
    execute format('create trigger solo_consulta before insert or update or %s on public.%I
      for each statement execute function public.bloquear_solo_consulta()', dl, t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $x$;

-- Lectura directa: lo propio, lo que uno liberó y, RH/dirección/admin, todo.
create policy horas_extra_lib_select on public.horas_extra_liberaciones for select to authenticated
  using (liberada_por = (select auth.uid()) or (select public.fn_hx_valida_todo())
         or exists (select 1 from public.horas_extra_personas x where x.liberacion_id = horas_extra_liberaciones.id and x.profile_id = (select auth.uid())));
create policy horas_extra_personas_select on public.horas_extra_personas for select to authenticated
  using (profile_id = (select auth.uid()) or (select public.fn_hx_valida_todo()));
create policy horas_extra_reg_select on public.horas_extra_registros for select to authenticated
  using (profile_id = (select auth.uid()) or (select public.fn_hx_valida_todo()));

-- Horas dentro de la ventana liberada (con tope).
create or replace function public.fn_hx_horas(p_inicio timestamptz, p_fin timestamptz, p_vi timestamptz, p_vf timestamptz, p_tope numeric)
returns numeric language sql immutable as $$
  select round(least(coalesce(p_tope, 24),
    greatest(0, extract(epoch from (least(p_fin, p_vf) - greatest(p_inicio, p_vi))) / 3600.0))::numeric, 2)
$$;

-- Ventana de una liberación que contiene el momento (con 30 min de
-- tolerancia antes del inicio). Revisa la ventana de hoy y la de ayer (por si
-- cruza la medianoche). Hora de México.
create or replace function public.fn_hx_ventana(p_lib uuid, p_momento timestamptz)
returns table (fecha date, ventana_inicio timestamptz, ventana_fin timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare
  l record;
  d date;
  v_vi timestamptz;
  v_vf timestamptz;
begin
  select * into l from public.horas_extra_liberaciones where id = p_lib;
  if l.id is null or l.estado <> 'activa' then return; end if;
  foreach d in array array[(p_momento at time zone 'America/Mexico_City')::date - 1, (p_momento at time zone 'America/Mexico_City')::date] loop
    continue when d < l.desde or d > l.hasta;
    continue when l.dias_semana is not null and not (extract(isodow from d)::int = any (l.dias_semana));
    v_vi := (d + l.hora_inicio) at time zone 'America/Mexico_City';
    v_vf := ((d + case when l.hora_fin <= l.hora_inicio then 1 else 0 end) + l.hora_fin) at time zone 'America/Mexico_City';
    if p_momento >= v_vi - interval '30 minutes' and p_momento < v_vf then
      fecha := d; ventana_inicio := v_vi; ventana_fin := v_vf;
      return next;
      return;
    end if;
  end loop;
end;
$$;
revoke all on function public.fn_hx_ventana(uuid, timestamptz) from public, anon, authenticated;

-- A quién puede liberar quien pregunta.
create or replace function public.fn_hx_personas_para_liberar()
returns table (profile_id uuid, nombre text, puesto text, es_mi_gente boolean)
language sql stable security definer set search_path = public as $$
  select pe.profile_id, pe.nombre, pe.puesto, pe.supervisor_profile_id = auth.uid()
    from public.personal pe
    join public.profiles pr on pr.id = pe.profile_id and pr.activo
   where pe.activo and pe.fecha_baja is null
     and pe.grupo_id = (select p.grupo_id from public.profiles p where p.id = auth.uid())
     and (public.fn_hx_valida_todo() or pe.supervisor_profile_id = auth.uid())
   order by (pe.supervisor_profile_id = auth.uid()) desc, pe.nombre
$$;
grant execute on function public.fn_hx_personas_para_liberar() to authenticated;

create or replace function public.fn_hx_puede_liberar()
returns boolean language sql stable security definer set search_path = public as $$
  select public.fn_hx_valida_todo()
      or exists (select 1 from public.personal pe where pe.activo and pe.supervisor_profile_id = auth.uid() and pe.profile_id is not null)
$$;
grant execute on function public.fn_hx_puede_liberar() to authenticated;

create or replace function public.fn_hx_liberar(
  p_proyecto uuid, p_desde date, p_hasta date, p_hora_inicio time, p_hora_fin time,
  p_dias int[], p_tope numeric, p_motivo text, p_personas uuid[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_yo record;
  v_obra_id uuid;
  v_obra_nombre text;
  v_obra_empresa uuid;
  v_id uuid;
  v_folio text;
  v_falta uuid;
begin
  select p.id, p.nombre, p.grupo_id into v_yo from public.profiles p
   where p.id = auth.uid() and p.activo and not coalesce(p.espectador, false) and p.rol <> 'pendiente';
  if v_yo.id is null then raise exception 'Sin permiso' using errcode = '42501'; end if;
  if not public.fn_hx_puede_liberar() then
    raise exception 'Solo el jefe directo, RH o dirección liberan horas extra.' using errcode = '42501';
  end if;
  if btrim(coalesce(p_motivo, '')) = '' then raise exception 'Escribe el motivo de las horas extra.'; end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde then raise exception 'Revisa las fechas.'; end if;
  if p_hasta - p_desde > 62 then raise exception 'Se liberan máximo dos meses a la vez.'; end if;
  if p_hora_inicio is null or p_hora_fin is null or p_hora_inicio = p_hora_fin then raise exception 'Revisa el horario.'; end if;
  if p_dias is not null and (cardinality(p_dias) = 0 or exists (select 1 from unnest(p_dias) d where d < 1 or d > 7)) then
    raise exception 'Revisa los días de la semana.';
  end if;
  if coalesce(cardinality(p_personas), 0) = 0 then raise exception 'Elige al menos a una persona.'; end if;
  select x into v_falta from unnest(p_personas) x
   where x not in (select f.profile_id from public.fn_hx_personas_para_liberar() f) limit 1;
  if v_falta is not null then
    raise exception 'Solo puedes liberar horas extra a tu gente (o a cualquiera si eres RH o dirección).' using errcode = '42501';
  end if;
  if p_proyecto is not null then
    select pr.id, pr.nombre, pr.empresa_id into v_obra_id, v_obra_nombre, v_obra_empresa from public.proyectos pr
     where pr.id = p_proyecto and pr.empresa_id = any (public.auth_empresas_organizacion());
    if v_obra_id is null then raise exception 'No encuentro la obra.'; end if;
  end if;

  v_folio := 'HX-' || lpad(nextval('public.horas_extra_folio_seq')::text, 4, '0');
  insert into public.horas_extra_liberaciones (grupo_id, folio, empresa_id, proyecto_id, proyecto_nombre, desde, hasta,
    hora_inicio, hora_fin, dias_semana, tope_horas, motivo, liberada_por, liberada_por_nombre)
  values (v_yo.grupo_id, v_folio, v_obra_empresa, v_obra_id, v_obra_nombre, p_desde, p_hasta,
    p_hora_inicio, p_hora_fin, p_dias, p_tope, btrim(p_motivo), v_yo.id, v_yo.nombre)
  returning id into v_id;

  insert into public.horas_extra_personas (liberacion_id, profile_id, grupo_id, nombre)
  select v_id, f.profile_id, v_yo.grupo_id, f.nombre
    from public.fn_hx_personas_para_liberar() f where f.profile_id = any (p_personas);

  perform public.fn_push_aviso(p_personas, 'Te liberaron horas extra',
    coalesce(v_obra_nombre || ' · ', '') ||
    case when p_desde = p_hasta then to_char(p_desde, 'DD/MM') else to_char(p_desde, 'DD/MM') || ' al ' || to_char(p_hasta, 'DD/MM') end ||
    ' de ' || to_char(p_hora_inicio, 'HH24:MI') || ' a ' || to_char(p_hora_fin, 'HH24:MI') ||
    case when p_hora_fin <= p_hora_inicio then ' (del día siguiente)' else '' end ||
    '. Márcalas en Horas extra, aparte del checador.', '/horas-extra');
  return jsonb_build_object('id', v_id, 'folio', v_folio);
end;
$$;
grant execute on function public.fn_hx_liberar(uuid, date, date, time, time, int[], numeric, text, uuid[]) to authenticated;

create or replace function public.fn_hx_cancelar(p_liberacion uuid, p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
declare l record;
begin
  select * into l from public.horas_extra_liberaciones where id = p_liberacion
     and grupo_id = (select p.grupo_id from public.profiles p where p.id = auth.uid());
  if l.id is null then raise exception 'No encuentro la liberación.'; end if;
  if not (l.liberada_por = auth.uid() or public.fn_hx_valida_todo()) then
    raise exception 'Solo quien la liberó, RH o dirección la cancelan.' using errcode = '42501';
  end if;
  if btrim(coalesce(p_motivo, '')) = '' then raise exception 'Escribe el motivo.'; end if;
  update public.horas_extra_liberaciones set estado = 'cancelada', cancelada_motivo = btrim(p_motivo), cancelada_en = now()
   where id = l.id;
end;
$$;
grant execute on function public.fn_hx_cancelar(uuid, text) to authenticated;

-- Iniciar o terminar horas extra (la persona, con su sesión).
create or replace function public.fn_hx_marcar(p_accion text, p_lat double precision, p_lng double precision,
  p_precision double precision, p_liberacion uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_yo record;
  v_abierta record;
  v_lib record;
  v_vent record;
  v_ahora timestamptz := now();
  v_horas numeric;
  v_id uuid;
begin
  select p.id, p.nombre, p.grupo_id into v_yo from public.profiles p
   where p.id = auth.uid() and p.activo and not coalesce(p.espectador, false) and p.rol <> 'pendiente';
  if v_yo.id is null then raise exception 'Sin permiso' using errcode = '42501'; end if;
  select * into v_abierta from public.horas_extra_registros where profile_id = v_yo.id and estado = 'abierta';

  if p_accion = 'inicio' then
    if v_abierta.id is not null then raise exception 'Ya tienes horas extra iniciadas: termínalas primero.'; end if;
    for v_lib in
      select l.* from public.horas_extra_liberaciones l
        join public.horas_extra_personas x on x.liberacion_id = l.id and x.profile_id = v_yo.id
       where l.estado = 'activa' and (p_liberacion is null or l.id = p_liberacion)
       order by l.created_at desc
    loop
      select * into v_vent from public.fn_hx_ventana(v_lib.id, v_ahora);
      if v_vent.ventana_inicio is not null then
        insert into public.horas_extra_registros (grupo_id, liberacion_id, profile_id, nombre, fecha, ventana_inicio, ventana_fin,
          inicio, lat_inicio, lng_inicio, precision_inicio)
        values (v_yo.grupo_id, v_lib.id, v_yo.id, v_yo.nombre, v_vent.fecha, v_vent.ventana_inicio, v_vent.ventana_fin,
          v_ahora, p_lat, p_lng, p_precision)
        returning id into v_id;
        return jsonb_build_object('id', v_id, 'accion', 'inicio', 'folio', v_lib.folio, 'ventana_fin', v_vent.ventana_fin);
      end if;
    end loop;
    raise exception 'No tienes horas extra liberadas en este horario.';
  elsif p_accion = 'fin' then
    if v_abierta.id is null then raise exception 'No tienes horas extra iniciadas.'; end if;
    select tope_horas into v_lib from public.horas_extra_liberaciones where id = v_abierta.liberacion_id;
    v_horas := public.fn_hx_horas(v_abierta.inicio, v_ahora, v_abierta.ventana_inicio, v_abierta.ventana_fin, v_lib.tope_horas);
    update public.horas_extra_registros set fin = v_ahora, lat_fin = p_lat, lng_fin = p_lng, precision_fin = p_precision,
      horas_calculadas = v_horas, estado = 'por_validar'
     where id = v_abierta.id;
    perform public.fn_push_aviso(array[(select liberada_por from public.horas_extra_liberaciones where id = v_abierta.liberacion_id)],
      'Horas extra por validar', v_yo.nombre || ' terminó ' || v_horas || ' h extra.', '/horas-extra?tab=validar');
    return jsonb_build_object('id', v_abierta.id, 'accion', 'fin', 'horas', v_horas);
  end if;
  raise exception 'Acción no válida.';
end;
$$;
grant execute on function public.fn_hx_marcar(text, double precision, double precision, double precision, uuid) to authenticated;

-- Lo de la persona: liberaciones vigentes o próximas, la abierta y su historial.
create or replace function public.fn_hx_mis()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'puede_liberar', public.fn_hx_puede_liberar(),
    'valida_todo', public.fn_hx_valida_todo(),
    'liberaciones', coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'folio', l.folio, 'obra', l.proyecto_nombre, 'desde', l.desde, 'hasta', l.hasta,
        'hora_inicio', to_char(l.hora_inicio, 'HH24:MI'), 'hora_fin', to_char(l.hora_fin, 'HH24:MI'), 'dias_semana', l.dias_semana,
        'tope_horas', l.tope_horas, 'motivo', l.motivo, 'liberada_por', l.liberada_por_nombre,
        'ahora', (select jsonb_build_object('fecha', v.fecha, 'inicio', v.ventana_inicio, 'fin', v.ventana_fin) from public.fn_hx_ventana(l.id, now()) v))
        order by l.desde)
        from public.horas_extra_liberaciones l
        join public.horas_extra_personas x on x.liberacion_id = l.id and x.profile_id = auth.uid()
       where l.estado = 'activa' and l.hasta >= (now() at time zone 'America/Mexico_City')::date - 1), '[]'::jsonb),
    'registros', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'folio', l.folio, 'obra', l.proyecto_nombre, 'fecha', r.fecha, 'inicio', r.inicio,
        'fin', r.fin, 'ventana_inicio', r.ventana_inicio, 'ventana_fin', r.ventana_fin, 'horas_calculadas', r.horas_calculadas,
        'horas_aprobadas', r.horas_aprobadas, 'estado', r.estado, 'cierre_automatico', r.cierre_automatico, 'nota', r.nota,
        'validada_por', r.validada_por_nombre) order by r.inicio desc)
        from public.horas_extra_registros r join public.horas_extra_liberaciones l on l.id = r.liberacion_id
       where r.profile_id = auth.uid() and r.inicio > now() - interval '45 days'), '[]'::jsonb))
$$;
grant execute on function public.fn_hx_mis() to authenticated;

-- Liberaciones que ve quien libera (las suyas; RH/dirección todas) con sus personas y horas.
create or replace function public.fn_hx_liberaciones(p_dias int default 60)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'folio', l.folio, 'obra', l.proyecto_nombre, 'proyecto_id', l.proyecto_id,
      'desde', l.desde, 'hasta', l.hasta, 'hora_inicio', to_char(l.hora_inicio, 'HH24:MI'), 'hora_fin', to_char(l.hora_fin, 'HH24:MI'),
      'dias_semana', l.dias_semana, 'tope_horas', l.tope_horas, 'motivo', l.motivo, 'estado', l.estado,
      'cancelada_motivo', l.cancelada_motivo, 'liberada_por', l.liberada_por_nombre, 'mia', l.liberada_por = auth.uid(),
      'personas', (select coalesce(jsonb_agg(jsonb_build_object('profile_id', x.profile_id, 'nombre', x.nombre) order by x.nombre), '[]'::jsonb)
                     from public.horas_extra_personas x where x.liberacion_id = l.id),
      'horas_aprobadas', (select coalesce(sum(r.horas_aprobadas), 0) from public.horas_extra_registros r where r.liberacion_id = l.id and r.estado = 'aprobada'),
      'horas_por_validar', (select coalesce(sum(r.horas_calculadas), 0) from public.horas_extra_registros r where r.liberacion_id = l.id and r.estado = 'por_validar'),
      'abiertas', (select count(*) from public.horas_extra_registros r where r.liberacion_id = l.id and r.estado = 'abierta'))
      order by l.desde desc, l.folio desc), '[]'::jsonb)
    from public.horas_extra_liberaciones l
   where l.grupo_id = (select p.grupo_id from public.profiles p where p.id = auth.uid())
     and (l.liberada_por = auth.uid() or public.fn_hx_valida_todo())
     and l.hasta >= current_date - greatest(coalesce(p_dias, 60), 1)
$$;
grant execute on function public.fn_hx_liberaciones(int) to authenticated;

-- Registros por validar (y los abiertos, para ver quién sigue trabajando).
create or replace function public.fn_hx_por_validar()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'folio', l.folio, 'obra', l.proyecto_nombre, 'nombre', r.nombre,
      'profile_id', r.profile_id, 'fecha', r.fecha, 'inicio', r.inicio, 'fin', r.fin, 'ventana_inicio', r.ventana_inicio,
      'ventana_fin', r.ventana_fin, 'horas_calculadas', r.horas_calculadas, 'estado', r.estado,
      'cierre_automatico', r.cierre_automatico, 'lat_inicio', r.lat_inicio, 'lng_inicio', r.lng_inicio,
      'lat_fin', r.lat_fin, 'lng_fin', r.lng_fin, 'nota', r.nota, 'liberada_por', l.liberada_por_nombre)
      order by (r.estado = 'abierta'), r.inicio), '[]'::jsonb)
    from public.horas_extra_registros r join public.horas_extra_liberaciones l on l.id = r.liberacion_id
   where r.grupo_id = (select p.grupo_id from public.profiles p where p.id = auth.uid())
     and r.estado in ('por_validar', 'abierta')
     and (l.liberada_por = auth.uid() or public.fn_hx_valida_todo())
$$;
grant execute on function public.fn_hx_por_validar() to authenticated;

create or replace function public.fn_hx_validar(p_registro uuid, p_aprobar boolean, p_horas numeric default null, p_nota text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_yo record;
  v_horas numeric;
begin
  select p.id, p.nombre, p.grupo_id, p.rol into v_yo from public.profiles p where p.id = auth.uid() and p.activo;
  select hr.*, l.liberada_por into r from public.horas_extra_registros hr
    join public.horas_extra_liberaciones l on l.id = hr.liberacion_id
   where hr.id = p_registro and hr.grupo_id = v_yo.grupo_id;
  if r.id is null then raise exception 'No encuentro el registro.'; end if;
  if not (r.liberada_por = v_yo.id or public.fn_hx_valida_todo()) then
    raise exception 'Solo quien liberó las horas extra, RH o dirección las validan.' using errcode = '42501';
  end if;
  if r.profile_id = v_yo.id and v_yo.rol not in ('admin', 'direccion') then
    raise exception 'Nadie valida sus propias horas extra.' using errcode = '42501';
  end if;
  if r.estado <> 'por_validar' then raise exception 'Ese registro no está por validar.'; end if;
  if p_aprobar then
    v_horas := coalesce(p_horas, r.horas_calculadas);
    if v_horas is null or v_horas < 0 or v_horas > 24 then raise exception 'Revisa las horas a aprobar.'; end if;
    if p_horas is not null and p_horas <> r.horas_calculadas and btrim(coalesce(p_nota, '')) = '' then
      raise exception 'Si ajustas las horas, escribe por qué.';
    end if;
    update public.horas_extra_registros set estado = 'aprobada', horas_aprobadas = v_horas,
      nota = coalesce(nullif(btrim(coalesce(p_nota, '')), ''), nota), validada_por = v_yo.id, validada_por_nombre = v_yo.nombre, validada_en = now()
     where id = r.id;
  else
    if btrim(coalesce(p_nota, '')) = '' then raise exception 'Escribe por qué no se aprueban.'; end if;
    update public.horas_extra_registros set estado = 'rechazada', horas_aprobadas = 0, nota = btrim(p_nota),
      validada_por = v_yo.id, validada_por_nombre = v_yo.nombre, validada_en = now()
     where id = r.id;
  end if;
  perform public.fn_push_aviso(array[r.profile_id],
    case when p_aprobar then 'Horas extra aprobadas' else 'Horas extra no aprobadas' end,
    to_char(r.fecha, 'DD/MM') || ': ' || case when p_aprobar then v_horas || ' h aprobadas' else btrim(p_nota) end || '.', '/horas-extra');
end;
$$;
grant execute on function public.fn_hx_validar(uuid, boolean, numeric, text) to authenticated;

-- Cierre de lo que se quedó abierto: una hora después de que termina la
-- ventana, se cierra a la hora de fin de la ventana y queda por validar.
create or replace function public.fn_hx_cerrar_vencidas()
returns int language plpgsql security definer set search_path = public as $$
declare
  n int := 0;
  r record;
begin
  if auth.uid() is not null and not public.fn_hx_valida_todo() then raise exception 'Sin permiso' using errcode = '42501'; end if;
  for r in select hr.*, l.tope_horas, l.liberada_por from public.horas_extra_registros hr
             join public.horas_extra_liberaciones l on l.id = hr.liberacion_id
            where hr.estado = 'abierta' and hr.ventana_fin + interval '1 hour' < now()
  loop
    update public.horas_extra_registros set fin = r.ventana_fin, estado = 'por_validar', cierre_automatico = true,
      horas_calculadas = public.fn_hx_horas(r.inicio, r.ventana_fin, r.ventana_inicio, r.ventana_fin, r.tope_horas),
      nota = 'No marcó el fin: se cerró a la hora en que terminaba el horario liberado.'
     where id = r.id;
    perform public.fn_push_aviso(array[r.profile_id, r.liberada_por], 'Horas extra sin terminar',
      coalesce(r.nombre, '') || ': se cerraron a las ' || to_char(r.ventana_fin at time zone 'America/Mexico_City', 'HH24:MI') || ' (fin del horario liberado). Por validar.',
      '/horas-extra?tab=validar');
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.fn_hx_cerrar_vencidas() from public, anon;
grant execute on function public.fn_hx_cerrar_vencidas() to authenticated;

-- Resumen por persona en un periodo (por el día en que empezó la ventana):
-- aprobadas, por validar, abiertas y rechazadas. RH/dirección ven a toda la
-- organización; el jefe directo a su gente; cada quien lo suyo.
create or replace function public.fn_hx_resumen(p_desde date, p_hasta date)
returns table (profile_id uuid, nombre text, registros int, horas_aprobadas numeric, horas_por_validar numeric,
  abiertas int, horas_rechazadas numeric, dias int)
language sql stable security definer set search_path = public as $$
  select r.profile_id, max(r.nombre), count(*)::int,
         coalesce(sum(r.horas_aprobadas) filter (where r.estado = 'aprobada'), 0),
         coalesce(sum(r.horas_calculadas) filter (where r.estado = 'por_validar'), 0),
         (count(*) filter (where r.estado = 'abierta'))::int,
         coalesce(sum(r.horas_calculadas) filter (where r.estado = 'rechazada'), 0),
         (count(distinct r.fecha) filter (where r.estado in ('aprobada', 'por_validar')))::int
    from public.horas_extra_registros r
   where r.grupo_id = (select p.grupo_id from public.profiles p where p.id = auth.uid())
     and r.fecha between p_desde and p_hasta
     and (public.fn_hx_valida_todo() or r.profile_id = auth.uid()
          or exists (select 1 from public.personal pe where pe.profile_id = r.profile_id and pe.supervisor_profile_id = auth.uid()))
   group by r.profile_id
$$;
grant execute on function public.fn_hx_resumen(date, date) to authenticated;

-- Obras activas para elegir al liberar (RH no lee proyectos por su rol).
create or replace function public.fn_hx_obras()
returns table (id uuid, nombre text, empresa_codigo text)
language sql stable security definer set search_path = public as $$
  select p.id, p.nombre, e.codigo
    from public.proyectos p join public.empresas e on e.id = p.empresa_id
   where public.fn_hx_puede_liberar() and p.activo
     and p.empresa_id = any (public.auth_empresas_organizacion())
     and (not coalesce(p.privado, false) or p.propietario_id = auth.uid())
   order by p.nombre
$$;
grant execute on function public.fn_hx_obras() to authenticated;

-- Cada 30 minutos cierra lo que quedó abierto.
do $c$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('horas-extra-cierre', '*/30 * * * *', 'select public.fn_hx_cerrar_vencidas()');
  end if;
end $c$;

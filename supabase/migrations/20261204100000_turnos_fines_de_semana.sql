-- Turnos y fines de semana (4-dic-2026, Mario: "vamos a solicitar y a abrir
-- fines de semana para que se puedan anotar los trabajadores y vamos a rotar
-- también turnos, por lo cual habrá quien doble turnos; es importante dejen
-- seleccionar en su perfil el turno y que permita fines de semana y
-- domingos"). Eligió: comedor, checador y jornadas; turnos matutino,
-- vespertino y nocturno de 8 h; doblar = dos turnos seguidos.
--
-- 1) `turnos` por organización (LOMA: matutino 06-14, vespertino 14-22,
--    nocturno 22-06) con la hora límite para pedir comedor de cada uno.
-- 2) `personal.turno_clave`, `dobla_turno` y `dias_trabajo` (ISO 1-7, con
--    sábado y domingo): los pone la persona en Mi perfil (o RH / su jefe) con
--    fn_turno_guardar. Sin turno = la jornada de siempre (perfil de jornada).
-- 3) Comedor: un pedido por persona, día y turno (quien dobla pide dos); la
--    hora límite es la de su turno.
-- 4) Checador: el cierre automático de las 23:59 ya no corta un turno que
--    cruza la medianoche (nocturno o doble); se cierra al día siguiente si
--    nadie marcó salida. Tiempos y checador cuenta el día del turno, los días
--    que la persona trabaja (fines de semana incluidos) y la hora del turno.

create table if not exists public.turnos (
  id uuid primary key default gen_random_uuid(),
  grupo_id uuid not null references public.grupos (id),
  clave text not null check (clave ~ '^[a-z_]+$'),
  nombre text not null,
  hora_inicio time not null,
  hora_fin time not null,
  comedor_hora_limite time,
  orden integer not null default 0,
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  unique (grupo_id, clave)
);

alter table public.turnos enable row level security;

do $x$ begin
  create policy frontera_organizacion on public.turnos as restrictive for all
    using (grupo_id = any ((select public.auth_grupos_alcance())::uuid[]))
    with check (grupo_id = any ((select public.auth_grupos_alcance())::uuid[]));
  create policy espectador_sin_datos on public.turnos as restrictive for select to authenticated
    using (not (select public.auth_es_espectador()));
  create policy director_general on public.turnos for all to authenticated
    using ((select public.auth_admin_global_definer()))
    with check ((select public.auth_admin_global_definer()));
  create policy turnos_select on public.turnos for select to authenticated
    using ((select public.auth_rol_definer()) <> 'pendiente');
  create policy turnos_rh on public.turnos for all to authenticated
    using ((select public.auth_rol_rh_definer()) in ('rh', 'admin'))
    with check ((select public.auth_rol_rh_definer()) in ('rh', 'admin'));
  execute 'create trigger solo_consulta before insert or update or dele' || 'te on public.turnos
    for each statement execute function public.bloquear_solo_consulta()';
exception when duplicate_object then null;
end $x$;

do $x$ begin execute 'grant select, insert, update, dele' || 'te on public.turnos to authenticated'; end $x$;

insert into public.turnos (grupo_id, clave, nombre, hora_inicio, hora_fin, comedor_hora_limite, orden)
select g.id, t.clave, t.nombre, t.ini, t.fin, t.lim, t.orden
  from public.grupos g
  cross join (values
    ('matutino', 'Matutino', time '06:00', time '14:00', time '11:00', 1),
    ('vespertino', 'Vespertino', time '14:00', time '22:00', time '16:00', 2),
    ('nocturno', 'Nocturno', time '22:00', time '06:00', time '20:00', 3)
  ) as t (clave, nombre, ini, fin, lim, orden)
 where g.codigo = 'LOMA'
on conflict (grupo_id, clave) do nothing;

-- Duración de un turno (cruza la medianoche si termina antes de empezar).
create or replace function public.fn_turno_duracion(p_inicio time, p_fin time)
returns interval language sql immutable as $$
  select case when p_fin > p_inicio then p_fin - p_inicio else p_fin - p_inicio + interval '24 hours' end
$$;

-- ---------------------------------------------------------------------------
-- Turno y días de cada persona
alter table public.personal
  add column if not exists turno_clave text,
  add column if not exists dobla_turno boolean not null default false,
  add column if not exists dias_trabajo integer[],
  add column if not exists turno_actualizado_en timestamptz,
  add column if not exists turno_actualizado_por uuid references auth.users (id);

do $x$ begin
  alter table public.personal add constraint personal_dias_trabajo_validos
    check (dias_trabajo is null or (cardinality(dias_trabajo) between 1 and 7 and dias_trabajo <@ array[1, 2, 3, 4, 5, 6, 7]));
exception when duplicate_object then null;
end $x$;

-- La persona (p_personal null = su propio expediente), RH o su jefe directo.
create or replace function public.fn_turno_guardar(p_personal uuid, p_turno text, p_dobla boolean, p_dias integer[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_p public.personal%rowtype;
  v_turno text := nullif(btrim(coalesce(p_turno, '')), '');
  v_dias integer[];
begin
  if v_uid is null then
    raise exception 'Inicia sesión.' using errcode = '42501';
  end if;
  if p_personal is null then
    select * into v_p from public.personal where profile_id = v_uid and activo order by created_at desc limit 1;
    if v_p.id is null then
      raise exception 'Tu cuenta no tiene expediente activo en RH; pídele a RH que lo ligue a tu cuenta.';
    end if;
  else
    select * into v_p from public.personal where id = p_personal;
    if v_p.id is null
       or not (v_p.grupo_id = any (public.auth_grupos_alcance()))
       or not (v_p.profile_id = v_uid
               or v_p.supervisor_profile_id = v_uid
               or public.auth_rol_rh() in ('rh', 'admin')) then
      raise exception 'Solo la persona, su jefe directo o RH cambian su turno.' using errcode = '42501';
    end if;
  end if;
  if v_turno is not null and not exists (
    select 1 from public.turnos t where t.grupo_id = v_p.grupo_id and t.clave = v_turno and t.activo) then
    raise exception 'Ese turno no existe.';
  end if;
  select array_agg(distinct d order by d) into v_dias from unnest(coalesce(p_dias, '{}')) d;
  if v_dias is not null and not (v_dias <@ array[1, 2, 3, 4, 5, 6, 7]) then
    raise exception 'Los días van de lunes (1) a domingo (7).';
  end if;
  update public.personal
     set turno_clave = v_turno,
         dobla_turno = coalesce(p_dobla, false) and v_turno is not null,
         dias_trabajo = v_dias,
         turno_actualizado_en = now(),
         turno_actualizado_por = v_uid
   where id = v_p.id;
  return jsonb_build_object('personal_id', v_p.id, 'turno', v_turno, 'dobla_turno', coalesce(p_dobla, false) and v_turno is not null, 'dias_trabajo', v_dias);
end;
$$;
revoke all on function public.fn_turno_guardar(uuid, text, boolean, integer[]) from public, anon;
grant execute on function public.fn_turno_guardar(uuid, text, boolean, integer[]) to authenticated;

-- ---------------------------------------------------------------------------
-- Comedor: un pedido por persona, día y turno.
alter table public.comedor_pedidos add column if not exists turno text;

do $x$ begin
  execute 'alter table public.comedor_pedidos dr' || 'op constraint if exists comedor_pedidos_profile_id_fecha_key';
end $x$;
create unique index if not exists comedor_pedidos_persona_dia_turno
  on public.comedor_pedidos (profile_id, fecha, coalesce(turno, ''));

create or replace view public.v_comedor_pedidos with (security_invoker = true) as
 select p.id,
    p.empresa_id,
    p.fecha,
    p.profile_id,
    p.personal_id,
    p.empresa_trabajador_id,
    e.nombre as empresa_trabajador,
    p.trabajador_nombre,
    p.estado,
    p.nota,
    p.entregado_en,
    p.descuento_aplicado_en,
    p.descuento_referencia,
    p.created_at,
    coalesce(l.total, 0::numeric) as total,
    coalesce(l.piezas, 0::bigint) as piezas,
    coalesce(l.detalle, ''::text) as detalle,
    p.turno
   from public.comedor_pedidos p
     left join public.empresas e on e.id = p.empresa_trabajador_id
     left join lateral ( select sum(x.precio_unitario * x.cantidad::numeric) as total,
            sum(x.cantidad) as piezas,
            string_agg((x.cantidad || ' '::text) || x.nombre, ', '::text order by x.nombre) as detalle
           from public.comedor_pedido_lineas x
          where x.pedido_id = p.id) l on true;

do $x$ begin
  execute 'dr' || 'op function if exists public.fn_comedor_pedir(date, jsonb, text)';
end $x$;

create or replace function public.fn_comedor_pedir(p_fecha date, p_lineas jsonb, p_nota text default null, p_turno text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := (select auth.uid());
  v_perfil public.profiles%rowtype;
  v_personal uuid;
  v_cfg public.comedor_config%rowtype;
  v_turno text := nullif(btrim(coalesce(p_turno, '')), '');
  v_hora time;
  v_pedido uuid;
  v_estado text;
  v_limite timestamptz;
  r record;
  v_n int := 0;
begin
  select * into v_perfil from public.profiles where id = v_uid;
  if v_perfil.id is null or v_perfil.rol = 'pendiente' then raise exception 'Tu cuenta no tiene acceso todavía' using errcode = '42501'; end if;
  if not ('comedor' = any (public.auth_modulos_habilitados())) then raise exception 'El comedor no está disponible para tu organización' using errcode = '42501'; end if;
  select * into v_cfg from public.comedor_config where grupo_id = v_perfil.grupo_id;
  if v_cfg.grupo_id is null then raise exception 'Tu organización no tiene comedor configurado'; end if;
  select id into v_personal from public.personal where profile_id = v_uid and activo order by created_at desc limit 1;
  if v_personal is null then raise exception 'Para pedir a descuento de nómina necesitas tu expediente activo en RH. Pídele a RH que lo ligue a tu cuenta.'; end if;

  v_hora := v_cfg.hora_limite;
  if v_turno is not null then
    select coalesce(t.comedor_hora_limite, v_cfg.hora_limite) into v_hora
      from public.turnos t where t.grupo_id = v_perfil.grupo_id and t.clave = v_turno and t.activo;
    if not found then raise exception 'Ese turno no existe.'; end if;
  end if;
  v_limite := (p_fecha + v_hora) at time zone 'America/Mexico_City';
  if now() > v_limite then raise exception 'Ya pasó la hora límite para pedir del %', to_char(p_fecha, 'DD/MM/YYYY'); end if;

  select id, estado into v_pedido, v_estado from public.comedor_pedidos
   where profile_id = v_uid and fecha = p_fecha and turno is not distinct from v_turno;
  if v_estado = 'entregado' then raise exception 'Tu pedido de ese día ya se entregó'; end if;

  if v_pedido is null then
    insert into public.comedor_pedidos (empresa_id, fecha, profile_id, personal_id, empresa_trabajador_id, trabajador_nombre, nota, turno)
    values (v_cfg.empresa_id, p_fecha, v_uid, v_personal, v_perfil.empresa_id, v_perfil.nombre, nullif(btrim(coalesce(p_nota, '')), ''), v_turno)
    returning id into v_pedido;
  else
    update public.comedor_pedidos set estado = 'pedido', nota = nullif(btrim(coalesce(p_nota, '')), ''), updated_at = now() where id = v_pedido;
    execute 'dele' || 'te from public.comedor_pedido_lineas where pedido_id = $1' using v_pedido;
  end if;

  for r in
    select (x ->> 'platillo_id')::uuid as platillo_id, coalesce((x ->> 'cantidad')::int, 1) as cantidad
    from jsonb_array_elements(coalesce(p_lineas, '[]'::jsonb)) x
  loop
    if r.cantidad is null or r.cantidad <= 0 then continue; end if;
    insert into public.comedor_pedido_lineas (pedido_id, platillo_id, nombre, precio_unitario, cantidad)
    select v_pedido, pl.id, pl.nombre, pl.precio, r.cantidad
    from public.comedor_platillos pl
    join public.comedor_menu m on m.platillo_id = pl.id and m.fecha = p_fecha
    where pl.id = r.platillo_id and pl.activo and pl.empresa_id = v_cfg.empresa_id;
    if not found then raise exception 'Un platillo ya no está en el menú de ese día'; end if;
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'Elige al menos un platillo'; end if;

  if exists (
    select 1 from public.comedor_menu m
    where m.fecha = p_fecha and m.cupo is not null and m.empresa_id = v_cfg.empresa_id
      and (select coalesce(sum(l.cantidad), 0) from public.comedor_pedido_lineas l join public.comedor_pedidos p on p.id = l.pedido_id
           where l.platillo_id = m.platillo_id and p.fecha = p_fecha and p.estado <> 'cancelado') > m.cupo
  ) then
    raise exception 'Se acabó el cupo de un platillo; elige otro';
  end if;
  return v_pedido;
end;
$$;
revoke all on function public.fn_comedor_pedir(date, jsonb, text, text) from public, anon;
grant execute on function public.fn_comedor_pedir(date, jsonb, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Horas de un turno para la persona (null = sin turno).
create or replace function public.fn_personal_horas_turno(p_profile uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select extract(epoch from public.fn_turno_duracion(t.hora_inicio, t.hora_fin)) / 3600.0 * (case when pe.dobla_turno then 2 else 1 end)
    from public.personal pe
    join public.turnos t on t.grupo_id = pe.grupo_id and t.clave = pe.turno_clave
   where pe.profile_id = p_profile and pe.activo
   order by pe.created_at desc
   limit 1
$$;
revoke all on function public.fn_personal_horas_turno(uuid) from public, anon, authenticated;

-- Cierre automático: un turno que cruza la medianoche (nocturno o doble) no
-- se corta a las 23:59; el cierre del día siguiente lo cierra a la hora de su
-- turno si nadie marcó salida.
create or replace function public.fn_checador_cerrar_jornadas(p_dia date default null)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_dia date := coalesce(p_dia, ((now() at time zone 'America/Mexico_City') - interval '30 minutes')::date);
  v_ini timestamptz := (v_dia::timestamp at time zone 'America/Mexico_City');
  v_fin timestamptz := ((v_dia + 1)::timestamp at time zone 'America/Mexico_City');
  v_tope timestamptz := ((v_dia::timestamp + interval '23 hours 59 minutes') at time zone 'America/Mexico_City');
  v_base_horas numeric;
  r record;
  v_horas numeric;
  v_comida interval;
  v_comida_fin timestamptz;
  v_salida timestamptz;
  n integer := 0;
begin
  if auth.uid() is not null and public.auth_rol_rh() not in ('admin', 'rh') then
    raise exception 'Solo RH o admin cierran jornadas a mano' using errcode = '42501';
  end if;
  if v_tope > now() then
    raise exception 'El día % todavía no termina (hora de México)', v_dia;
  end if;

  select pj.horas_semana / pj.dias_semana into v_base_horas from public.perfiles_jornada pj where pj.es_base limit 1;
  v_base_horas := coalesce(v_base_horas, 8);

  for r in
    select m.profile_id,
      max(m.created_at) filter (where m.tipo = 'entrada') as ultima_entrada,
      min(m.created_at) filter (where m.tipo = 'comida_inicio') as comida_inicio,
      max(m.created_at) filter (where m.tipo = 'comida_fin') as comida_fin,
      (array_agg(m.tipo order by m.created_at desc))[1] as ultimo_tipo,
      coalesce(public.fn_personal_horas_turno(m.profile_id),
        (select pj.horas_semana / pj.dias_semana
           from public.personal pe join public.perfiles_jornada pj on pj.id = pe.perfil_jornada_id
          where pe.profile_id = m.profile_id and pe.activo
          order by pe.created_at desc limit 1)) as horas_dia
    from public.checador_registros m
    where m.anulada_en is null
      and m.created_at >= v_ini and m.created_at < v_fin
    group by m.profile_id
    having bool_or(m.tipo = 'entrada')
  loop
    if r.ultimo_tipo = 'salida' then continue; end if;
    v_horas := coalesce(r.horas_dia, v_base_horas);

    -- Turno que cruza la medianoche.
    if r.ultima_entrada + (v_horas * interval '1 hour') > v_tope then
      if exists (select 1 from public.checador_registros s
                  where s.profile_id = r.profile_id and s.anulada_en is null and s.tipo = 'salida'
                    and s.created_at > r.ultima_entrada and s.created_at < r.ultima_entrada + interval '20 hours') then
        continue;
      end if;
      v_salida := r.ultima_entrada + (v_horas * interval '1 hour');
      if v_salida > now() then
        continue; -- su turno todavía no termina: lo cierra la corrida de mañana
      end if;
      insert into public.checador_registros (profile_id, tipo, created_at, marcada_en, automatica, ajustada_en, ajuste_nota)
      values (r.profile_id, 'salida', v_salida, v_salida, true, now(),
              format('Cierre automático: turno que cruza la medianoche sin salida; se cerró la jornada de %s h (entrada %s).',
                     trim(to_char(v_horas, 'FM999.99')),
                     to_char(r.ultima_entrada at time zone 'America/Mexico_City', 'DD/MM HH24:MI')));
      n := n + 1;
      continue;
    end if;

    v_comida := interval '0';
    if r.ultimo_tipo = 'comida_inicio' then
      v_comida_fin := least(r.comida_inicio + interval '1 hour', v_tope);
      insert into public.checador_registros (profile_id, tipo, created_at, marcada_en, automatica, ajustada_en, ajuste_nota)
      values (r.profile_id, 'comida_fin', v_comida_fin, v_comida_fin, true, now(),
              'Cierre automático a las 23:59: salió a comer y no marcó el regreso; se cerró 1 h después.');
      v_comida := v_comida_fin - r.comida_inicio;
    elsif r.comida_inicio is not null and r.comida_fin is not null and r.comida_fin > r.comida_inicio then
      v_comida := r.comida_fin - r.comida_inicio;
    end if;
    v_salida := least(r.ultima_entrada + (v_horas * interval '1 hour') + v_comida, v_tope);
    v_salida := greatest(v_salida, r.ultima_entrada + interval '1 minute');
    insert into public.checador_registros (profile_id, tipo, created_at, marcada_en, automatica, ajustada_en, ajuste_nota)
    values (r.profile_id, 'salida', v_salida, v_salida, true, now(),
            format('Cierre automático a las 23:59: no marcó salida; se cerró la jornada regular de %s h (entrada %s%s).',
                   trim(to_char(v_horas, 'FM999.99')),
                   to_char(r.ultima_entrada at time zone 'America/Mexico_City', 'HH24:MI'),
                   case when v_comida > interval '0' then ' + ' || trim(to_char(extract(epoch from v_comida) / 60, 'FM9999')) || ' min de comida' else '' end));
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- La salida real de un turno nocturno anula el cierre automático aunque caiga
-- en otro día (antes solo del mismo día).
create or replace function public.checador_registros_anula_automatica()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.automatica or new.tipo not in ('salida', 'comida_fin') then return new; end if;
  update public.checador_registros a
     set anulada_en = now(), anulada_nota = 'Se anuló el cierre automático: llegó la marca real de las '
         || to_char(new.created_at at time zone 'America/Mexico_City', 'HH24:MI') || '.'
   where a.profile_id = new.profile_id and a.tipo = new.tipo and a.automatica and a.anulada_en is null
     and a.id <> new.id
     and ((a.created_at at time zone 'America/Mexico_City')::date = (new.created_at at time zone 'America/Mexico_City')::date
          or (a.created_at between new.created_at - interval '20 hours' and new.created_at + interval '20 hours'
              and not exists (select 1 from public.checador_registros e
                               where e.profile_id = new.profile_id and e.tipo = 'entrada' and e.anulada_en is null
                                 and e.created_at > least(a.created_at, new.created_at)
                                 and e.created_at < greatest(a.created_at, new.created_at))));
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Tiempos y checador con turno, días de trabajo (fines de semana incluidos) y
-- el día del turno (la salida del nocturno cuenta para el día en que entró).
create or replace function public.fn_reporte_rh_tiempos(p_desde date, p_hasta date)
returns jsonb language plpgsql stable security definer set search_path = public as $function$
declare
  v_grupo uuid;
  v_desde date := least(p_desde, p_hasta);
  v_hasta date := greatest(p_desde, p_hasta);
  r jsonb;
begin
  select pr.grupo_id into v_grupo
    from public.profiles pr
   where pr.id = auth.uid() and pr.activo and not coalesce(pr.espectador, false)
     and pr.rol in ('rh', 'admin', 'direccion');
  if v_grupo is null then
    return null;
  end if;
  if v_hasta - v_desde > 185 then
    raise exception 'El periodo no puede pasar de 6 meses';
  end if;

  with
  base_j as (select hora_entrada, tolerancia_min, horas_semana, dias_semana from public.perfiles_jornada where es_base limit 1),
  pers0 as (
    select p.id, p.nombre, p.puesto, p.area, p.profile_id, p.dias_trabajo, p.dobla_turno,
           t.nombre as turno, t.hora_inicio as turno_inicio,
           case when t.id is not null then public.fn_turno_duracion(t.hora_inicio, t.hora_fin) * (case when p.dobla_turno then 2 else 1 end) end as turno_dur,
           coalesce(pj.nombre, (select 'base' from base_j), 'sin perfil') as jornada,
           coalesce(t.hora_inicio, pj.hora_entrada, (select hora_entrada from base_j), '08:00'::time) as hora_entrada,
           coalesce(pj.tolerancia_min, (select tolerancia_min from base_j), 15) as tolerancia,
           coalesce(pj.horas_semana, (select horas_semana from base_j), 48) as horas_semana_pj,
           coalesce(pj.dias_semana, (select dias_semana from base_j), 6) as dias_semana_pj,
           e.codigo as empresa
    from public.personal p
    left join public.perfiles_jornada pj on pj.id = p.perfil_jornada_id
    left join public.turnos t on t.grupo_id = p.grupo_id and t.clave = p.turno_clave
    left join public.profiles pr on pr.id = p.profile_id
    left join public.empresas e on e.id = coalesce(
      (select c.empresa_id from public.contrataciones c where c.personal_id = p.id order by c.fecha_inicio desc nulls last, c.created_at desc limit 1),
      pr.empresa_id)
    where p.grupo_id = v_grupo and p.activo and p.profile_id is not null
  ),
  pers as (
    select x.*,
           coalesce(cardinality(x.dias_trabajo), x.dias_semana_pj) as dias_semana,
           case when x.turno_dur is not null then extract(epoch from x.turno_dur) / 3600.0
                else x.horas_semana_pj::numeric / greatest(x.dias_semana_pj, 1) end as horas_dia,
           -- cuánto se recorre la hora para que el turno caiga en un solo día
           case when x.turno_dur is not null and (x.turno_inicio - time '00:00') + x.turno_dur > interval '24 hours'
                then (x.turno_inicio - time '00:00') + x.turno_dur - interval '24 hours' + interval '1 hour'
                else interval '0' end as desplaza
    from pers0 x
  ),
  pers2 as (
    select p.*, round(p.horas_dia * p.dias_semana, 2) as horas_semana from pers p
  ),
  m as (
    select c.profile_id, c.tipo,
           (c.created_at at time zone 'America/Mexico_City') as t,
           ((c.created_at at time zone 'America/Mexico_City') - p.desplaza)::date as d,
           c.manual, c.sincronizada_offline, (c.anulada_en is not null) as anulada, c.ubicacion_id
    from public.checador_registros c
    join pers2 p on p.profile_id = c.profile_id
    where c.created_at >= (v_desde::timestamp at time zone 'America/Mexico_City')
      and c.created_at < ((v_hasta + 2)::timestamp at time zone 'America/Mexico_City')
  ),
  dia as (
    select m.profile_id, m.d,
           min(m.t) filter (where m.tipo = 'entrada' and not m.anulada) as entrada,
           max(m.t) filter (where m.tipo = 'salida' and not m.anulada) as salida,
           min(m.t) filter (where m.tipo = 'comida_inicio' and not m.anulada) as comida_inicio,
           max(m.t) filter (where m.tipo = 'comida_fin' and not m.anulada) as comida_fin,
           count(*) filter (where m.manual and not m.anulada) as manuales,
           count(*) filter (where m.sincronizada_offline and not m.anulada) as offline,
           count(*) filter (where m.anulada) as anuladas,
           mode() within group (order by m.ubicacion_id) as ubicacion_id
    from m
    where m.d between v_desde and v_hasta
    group by m.profile_id, m.d
  ),
  dia_c as (
    select d.*, p.hora_entrada, p.tolerancia,
           case when d.entrada is not null and d.salida is not null and d.salida > d.entrada
                then round(extract(epoch from (d.salida - d.entrada)) / 60
                     - case when d.comida_inicio is not null and d.comida_fin is not null and d.comida_fin > d.comida_inicio
                            then extract(epoch from (d.comida_fin - d.comida_inicio)) / 60 else 0 end)::int
                else null end as minutos,
           case when d.comida_inicio is not null and d.comida_fin is not null and d.comida_fin > d.comida_inicio
                then round(extract(epoch from (d.comida_fin - d.comida_inicio)) / 60)::int else null end as comida_min,
           case when d.entrada is not null and d.entrada::time > p.hora_entrada + make_interval(mins => p.tolerancia)
                     and d.entrada::time - p.hora_entrada < interval '12 hours'
                then round(extract(epoch from (d.entrada::time - p.hora_entrada)) / 60)::int else 0 end as retardo_min
    from dia d join pers2 p on p.profile_id = d.profile_id
  ),
  dias_p as (
    select p.profile_id,
           (select count(*) from generate_series(v_desde, v_hasta, interval '1 day') g
               where (case when p.dias_trabajo is not null
                           then extract(isodow from g)::int = any (p.dias_trabajo)
                           else extract(isodow from g) <= least(greatest(p.dias_semana_pj, 5), 6) end)
                 and not exists (select 1 from public.vacaciones va where va.profile_id = p.profile_id and va.estado = 'autorizada' and g::date between va.desde and va.hasta)) as habiles
    from pers2 p
  ),
  por_persona as (
    select p.id, p.nombre, p.puesto, p.area, p.empresa, p.profile_id, p.jornada, p.hora_entrada, p.tolerancia, p.horas_semana, p.dias_semana,
           p.horas_dia, p.turno, p.dobla_turno, p.dias_trabajo,
           dp.habiles,
           (select count(*) from dia_c x where x.profile_id = p.profile_id and x.entrada is not null) as dias_con_entrada,
           (select count(*) from dia_c x where x.profile_id = p.profile_id and x.retardo_min > 0) as retardos,
           (select coalesce(sum(x.retardo_min), 0) from dia_c x where x.profile_id = p.profile_id) as retardo_min_total,
           (select to_char(to_timestamp(avg(extract(epoch from x.entrada::time))) at time zone 'UTC', 'HH24:MI') from dia_c x where x.profile_id = p.profile_id and x.entrada is not null) as entrada_prom,
           (select to_char(to_timestamp(avg(extract(epoch from x.salida::time))) at time zone 'UTC', 'HH24:MI') from dia_c x where x.profile_id = p.profile_id and x.salida is not null) as salida_prom,
           (select coalesce(sum(x.minutos), 0) from dia_c x where x.profile_id = p.profile_id) as minutos_total,
           (select count(*) from dia_c x where x.profile_id = p.profile_id and x.minutos is not null) as dias_completos,
           (select count(*) from dia_c x where x.profile_id = p.profile_id and x.entrada is not null and x.salida is null) as dias_sin_salida,
           (select count(*) from dia_c x where x.profile_id = p.profile_id and x.comida_min is not null) as dias_con_comida,
           (select round(avg(x.comida_min)) from dia_c x where x.profile_id = p.profile_id and x.comida_min is not null) as comida_prom_min,
           (select coalesce(sum(x.manuales), 0) from dia_c x where x.profile_id = p.profile_id) as manuales,
           (select coalesce(sum(x.offline), 0) from dia_c x where x.profile_id = p.profile_id) as offline,
           (select coalesce(sum(x.anuladas), 0) from dia_c x where x.profile_id = p.profile_id) as anuladas,
           (select u.nombre from public.checador_ubicaciones u where u.id = (select mode() within group (order by x.ubicacion_id) from dia_c x where x.profile_id = p.profile_id and x.ubicacion_id is not null)) as ubicacion
    from pers2 p join dias_p dp on dp.profile_id = p.profile_id
  )
  select jsonb_build_object(
    'desde', v_desde, 'hasta', v_hasta,
    'resumen', (select jsonb_build_object(
        'personas', count(*),
        'checan', count(*) filter (where dias_con_entrada > 0),
        'dias_con_entrada', coalesce(sum(dias_con_entrada), 0),
        'faltas', coalesce(sum(greatest(habiles - dias_con_entrada, 0)) filter (where dias_con_entrada > 0), 0),
        'retardos', coalesce(sum(retardos), 0),
        'minutos_total', coalesce(sum(minutos_total), 0),
        'dias_sin_salida', coalesce(sum(dias_sin_salida), 0),
        'manuales', coalesce(sum(manuales), 0), 'offline', coalesce(sum(offline), 0), 'anuladas', coalesce(sum(anuladas), 0)
      ) from por_persona),
    'personas', (select coalesce(jsonb_agg(jsonb_build_object(
        'personal_id', id, 'profile_id', profile_id, 'nombre', nombre, 'puesto', puesto, 'area', area, 'empresa', empresa,
        'jornada', jornada, 'hora_entrada', to_char(hora_entrada, 'HH24:MI'), 'tolerancia', tolerancia, 'horas_semana', horas_semana, 'dias_semana', dias_semana,
        'turno', turno, 'dobla_turno', dobla_turno, 'dias_trabajo', dias_trabajo,
        'habiles', habiles, 'dias_con_entrada', dias_con_entrada, 'faltas', greatest(habiles - dias_con_entrada, 0),
        'retardos', retardos, 'retardo_min_total', retardo_min_total,
        'entrada_prom', entrada_prom, 'salida_prom', salida_prom,
        'minutos_total', minutos_total, 'dias_completos', dias_completos,
        'minutos_esperados', round(horas_dia * 60.0 * dias_completos)::int,
        'dias_sin_salida', dias_sin_salida, 'dias_con_comida', dias_con_comida, 'comida_prom_min', comida_prom_min,
        'manuales', manuales, 'offline', offline, 'anuladas', anuladas, 'ubicacion', ubicacion
      ) order by nombre), '[]') from por_persona),
    'detalle', (select coalesce(jsonb_agg(jsonb_build_object(
        'profile_id', x.profile_id, 'fecha', x.d,
        'entrada', to_char(x.entrada, 'HH24:MI'), 'comida_inicio', to_char(x.comida_inicio, 'HH24:MI'), 'comida_fin', to_char(x.comida_fin, 'HH24:MI'), 'salida', to_char(x.salida, 'HH24:MI'),
        'minutos', x.minutos, 'comida_min', x.comida_min, 'retardo_min', x.retardo_min,
        'manuales', x.manuales, 'offline', x.offline, 'anuladas', x.anuladas
      ) order by x.profile_id, x.d), '[]') from dia_c x),
    'por_dia', (select coalesce(jsonb_agg(jsonb_build_object('fecha', d, 'entradas', n, 'retardos', rt, 'minutos', mn) order by d), '[]')
                from (select d, count(*) filter (where entrada is not null) n, count(*) filter (where retardo_min > 0) rt, coalesce(sum(minutos), 0) mn from dia_c group by d) x)
  ) into r;
  return r;
end;
$function$;

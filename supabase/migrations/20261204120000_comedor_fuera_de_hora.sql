-- Comedor fuera de horario con autorización de cocina (4-dic-2026, Mario: "si
-- hay personas que piden de comer después de hora, permítelos aceptarlos con
-- autorización de Moni"). Después de la hora límite (la de su turno) la
-- persona puede pedir para HOY: el pedido nace 'por_autorizar', le llega un
-- aviso a la cocina (permiso comedor: Moni) y a quien recibe avisos del
-- comedor, y la cocina lo autoriza (pasa a 'pedido') o lo rechaza con motivo
-- ('rechazado'); a la persona le llega la respuesta. Lo que está por autorizar
-- o rechazado no se prepara, no se entrega ni se descuenta.

do $x$ begin
  execute 'alter table public.comedor_pedidos dr' || 'op constraint if exists comedor_pedidos_estado_check';
end $x$;
do $x$ begin
  alter table public.comedor_pedidos add constraint comedor_pedidos_estado_check
    check (estado in ('pedido', 'entregado', 'cancelado', 'por_autorizar', 'rechazado'));
exception when duplicate_object then null;
end $x$;

alter table public.comedor_pedidos
  add column if not exists fuera_de_hora boolean not null default false,
  add column if not exists autorizado_por uuid references auth.users (id),
  add column if not exists autorizado_por_nombre text,
  add column if not exists autorizado_en timestamptz,
  add column if not exists rechazo_motivo text;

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
    p.turno,
    p.fuera_de_hora,
    p.autorizado_por_nombre,
    p.autorizado_en,
    p.rechazo_motivo
   from public.comedor_pedidos p
     left join public.empresas e on e.id = p.empresa_trabajador_id
     left join lateral ( select sum(x.precio_unitario * x.cantidad::numeric) as total,
            sum(x.cantidad) as piezas,
            string_agg((x.cantidad || ' '::text) || x.nombre, ', '::text order by x.nombre) as detalle
           from public.comedor_pedido_lineas x
          where x.pedido_id = p.id) l on true;

-- Pedir: antes de la hora límite igual que siempre; después, solo para hoy y
-- queda por autorizar.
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
  v_fuera boolean := false;
  v_hoy date := (now() at time zone 'America/Mexico_City')::date;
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
  if now() > v_limite then
    if p_fecha < v_hoy then raise exception 'Ese día ya pasó.'; end if;
    v_fuera := true;
  end if;

  select id, estado into v_pedido, v_estado from public.comedor_pedidos
   where profile_id = v_uid and fecha = p_fecha and turno is not distinct from v_turno;
  if v_estado = 'entregado' then raise exception 'Tu pedido de ese día ya se entregó'; end if;
  if v_fuera and v_estado = 'pedido' then
    raise exception 'Ya pasó la hora límite y tu pedido de ese día ya está; si necesitas cambiarlo, pídeselo a la cocina.';
  end if;

  if v_pedido is null then
    insert into public.comedor_pedidos (empresa_id, fecha, profile_id, personal_id, empresa_trabajador_id, trabajador_nombre, nota, turno, estado, fuera_de_hora)
    values (v_cfg.empresa_id, p_fecha, v_uid, v_personal, v_perfil.empresa_id, v_perfil.nombre, nullif(btrim(coalesce(p_nota, '')), ''), v_turno,
            case when v_fuera then 'por_autorizar' else 'pedido' end, v_fuera)
    returning id into v_pedido;
  else
    update public.comedor_pedidos
       set estado = case when v_fuera then 'por_autorizar' else 'pedido' end,
           fuera_de_hora = v_fuera,
           autorizado_por = null, autorizado_por_nombre = null, autorizado_en = null, rechazo_motivo = null,
           nota = nullif(btrim(coalesce(p_nota, '')), ''), updated_at = now()
     where id = v_pedido;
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
           where l.platillo_id = m.platillo_id and p.fecha = p_fecha and p.estado not in ('cancelado', 'rechazado')) > m.cupo
  ) then
    raise exception 'Se acabó el cupo de un platillo; elige otro';
  end if;
  return v_pedido;
end;
$$;
revoke all on function public.fn_comedor_pedir(date, jsonb, text, text) from public, anon;
grant execute on function public.fn_comedor_pedir(date, jsonb, text, text) to authenticated;

-- La cocina autoriza o rechaza lo pedido fuera de horario.
create or replace function public.fn_comedor_autorizar(p_pedido uuid, p_autorizar boolean, p_motivo text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_p public.comedor_pedidos%rowtype;
  v_nombre text;
begin
  if not public.auth_opera_comedor() then raise exception 'Solo la cocina autoriza pedidos fuera de horario' using errcode = '42501'; end if;
  select * into v_p from public.comedor_pedidos where id = p_pedido for update;
  if v_p.id is null or not (v_p.empresa_id = any (public.auth_empresas_organizacion())) then raise exception 'Pedido no encontrado'; end if;
  if v_p.estado <> 'por_autorizar' then raise exception 'Ese pedido no está por autorizar'; end if;
  if not p_autorizar and nullif(btrim(coalesce(p_motivo, '')), '') is null then raise exception 'Escribe el motivo del rechazo'; end if;
  select nullif(btrim(coalesce(pr.nombre, '')), '') into v_nombre from public.profiles pr where pr.id = auth.uid();
  update public.comedor_pedidos
     set estado = case when p_autorizar then 'pedido' else 'rechazado' end,
         autorizado_por = auth.uid(),
         autorizado_por_nombre = v_nombre,
         autorizado_en = now(),
         rechazo_motivo = case when p_autorizar then null else btrim(p_motivo) end,
         updated_at = now()
   where id = p_pedido;
  perform public.fn_push_aviso(
    array[v_p.profile_id],
    case when p_autorizar then 'Comedor: tu pedido fuera de horario está autorizado' else 'Comedor: tu pedido fuera de horario no se autorizó' end,
    case when p_autorizar then coalesce(v_nombre, 'La cocina') || ' lo autorizó; pasa por tu comida.'
         else coalesce(v_nombre, 'La cocina') || ': ' || btrim(p_motivo) end,
    '/comedor');
end;
$$;
revoke all on function public.fn_comedor_autorizar(uuid, boolean, text) from public, anon;
grant execute on function public.fn_comedor_autorizar(uuid, boolean, text) to authenticated;

-- Entregar: lo por autorizar o rechazado no se entrega.
create or replace function public.fn_comedor_entregar(p_pedido uuid, p_entregado boolean default true)
returns void language plpgsql security definer set search_path = public as $$
declare v_p public.comedor_pedidos%rowtype;
begin
  if not public.auth_opera_comedor() then raise exception 'Solo la cocina marca entregas' using errcode = '42501'; end if;
  select * into v_p from public.comedor_pedidos where id = p_pedido;
  if v_p.id is null or not (v_p.empresa_id = any (public.auth_empresas_organizacion())) then raise exception 'Pedido no encontrado'; end if;
  if v_p.estado = 'cancelado' then raise exception 'Ese pedido está cancelado'; end if;
  if v_p.estado = 'por_autorizar' then raise exception 'Ese pedido es fuera de horario: primero autorízalo'; end if;
  if v_p.estado = 'rechazado' then raise exception 'Ese pedido fuera de horario se rechazó'; end if;
  if v_p.descuento_aplicado_en is not null then raise exception 'Ese pedido ya se descontó en nómina'; end if;
  update public.comedor_pedidos
     set estado = case when p_entregado then 'entregado' else 'pedido' end,
         entregado_en = case when p_entregado then now() end,
         entregado_por = case when p_entregado then (select auth.uid()) end,
         updated_at = now()
   where id = p_pedido;
end;
$$;

-- Cancelar: lo propio por autorizar se cancela aunque ya pasó la hora.
create or replace function public.fn_comedor_cancelar(p_pedido uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_p public.comedor_pedidos%rowtype;
  v_limite timestamptz;
begin
  select * into v_p from public.comedor_pedidos where id = p_pedido;
  if v_p.id is null then raise exception 'Pedido no encontrado'; end if;
  if v_p.estado = 'entregado' then raise exception 'Ese pedido ya se entregó'; end if;
  if v_p.profile_id = (select auth.uid()) then
    if v_p.estado = 'pedido' then
      select (v_p.fecha + coalesce(t.comedor_hora_limite, c.hora_limite)) at time zone 'America/Mexico_City' into v_limite
        from public.comedor_config c
        left join public.turnos t on t.grupo_id = c.grupo_id and t.clave = v_p.turno
       where c.empresa_id = v_p.empresa_id;
      if now() > v_limite then raise exception 'Ya pasó la hora límite; pide a la cocina que lo cancele'; end if;
    end if;
  elsif not public.auth_opera_comedor() then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  update public.comedor_pedidos set estado = 'cancelado', updated_at = now() where id = p_pedido;
end;
$$;

-- Aviso: lo fuera de horario le llega a la cocina (permiso comedor) además de
-- a quien recibe los avisos del comedor.
create or replace function public.comedor_pedidos_aviso()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_a uuid[];
  v_grupo uuid;
  v_platillos text;
  v_fecha text;
  v_cuando text;
  v_titulo text;
  v_cuerpo text;
begin
  if tg_op = 'UPDATE' and old.estado = new.estado then return null; end if;
  if new.estado not in ('pedido', 'cancelado', 'por_autorizar') then return null; end if;
  select e.grupo_id into v_grupo from public.empresas e where e.id = new.empresa_id;
  select array_remove(c.aviso_pedidos_a, new.profile_id) into v_a from public.comedor_config c where c.grupo_id = v_grupo;
  if new.estado = 'por_autorizar' then
    select array_agg(distinct x) into v_a
      from (select unnest(coalesce(v_a, '{}'::uuid[])) as x
            union
            select pm.profile_id from public.permisos_modulo pm join public.profiles pr on pr.id = pm.profile_id
             where pm.modulo = 'comedor' and pr.grupo_id = v_grupo and pr.activo) s
     where x is distinct from new.profile_id;
  end if;
  if v_a is null or array_length(v_a, 1) is null then return null; end if;
  select string_agg(case when l.cantidad > 1 then l.cantidad || ' × ' else '' end || l.nombre, ', ' order by l.nombre)
    into v_platillos from public.comedor_pedido_lineas l where l.pedido_id = new.id;
  v_fecha := to_char(new.fecha, 'DD/MM');
  v_cuando := case when new.fecha = (now() at time zone 'America/Mexico_City')::date then 'hoy'
                   when new.fecha = (now() at time zone 'America/Mexico_City')::date + 1 then 'mañana ' || v_fecha
                   else 'el ' || v_fecha end;
  if new.estado = 'cancelado' then
    v_titulo := 'Comedor: pedido cancelado';
    v_cuerpo := coalesce(new.trabajador_nombre, 'Alguien') || ' canceló su comida de ' || v_cuando || '.';
  elsif new.estado = 'por_autorizar' then
    v_titulo := 'Comedor: pedido fuera de horario por autorizar';
    v_cuerpo := coalesce(new.trabajador_nombre, 'Alguien') || ' pidió ' || coalesce(v_platillos, 'comida') || ' para ' || v_cuando
             || coalesce(' (turno ' || new.turno || ')', '') || ' después de la hora límite' || coalesce(' · ' || nullif(new.nota, ''), '')
             || '. Autorízalo o recházalo en Cocina.';
  else
    v_titulo := case when new.fuera_de_hora then 'Comedor: pedido fuera de horario autorizado' else 'Comedor: alguien se anotó' end;
    v_cuerpo := coalesce(new.trabajador_nombre, 'Alguien') || ' pidió ' || coalesce(v_platillos, 'comida') || ' para ' || v_cuando
             || coalesce(' · ' || nullif(new.nota, ''), '') || '.';
  end if;
  perform public.fn_push_aviso(v_a, v_titulo, v_cuerpo, '/comedor?tab=cocina&fecha=' || new.fecha);
  return null;
end $$;

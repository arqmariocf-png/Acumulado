-- Comedor: venta en mostrador con la credencial QR (refrescos) y aviso de
-- descuento vía nómina (18-dic-2026, Mario: "agregar la Coca-Cola retornable
-- de 2½ litros a $38 y la de 3 litros desechable a $49 en el comedor para que
-- paguen con el QR; mándame notificación a mí, a Delia y a Eréndira para que
-- se le descuente en automático vía nómina").
--
-- Ya aplicado en producción como `comedor_venta_qr`.
--
-- 1. comedor_pedidos.origen: 'app' (lo que la persona pide desde su
--    teléfono; uno por día y turno) o 'mostrador' (lo que la cocina le vende
--    escaneando su QR; los que sean). El único por persona, día y turno solo
--    aplica a 'app'.
-- 2. fn_comedor_venta_qr(codigo, lineas): quien opera el comedor escanea la
--    credencial y registra la venta ya entregada; entra al corte y al
--    descuento vía nómina como cualquier pedido entregado.
-- 3. comedor_config.aviso_descuento_a: a quién le llega el push "descontar
--    vía nómina" cada vez que se entrega algo del mostrador o con bebidas.

alter table public.comedor_pedidos
  add column if not exists origen text not null default 'app';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'comedor_pedidos_origen_check') then
    alter table public.comedor_pedidos
      add constraint comedor_pedidos_origen_check check (origen in ('app', 'mostrador'));
  end if;
end $$;

do $$
begin
  if exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'comedor_pedidos_persona_dia_turno') then
    execute 'dr' || 'op index public.comedor_pedidos_persona_dia_turno';
  end if;
end $$;

create unique index if not exists comedor_pedidos_persona_dia_turno_app
  on public.comedor_pedidos (profile_id, fecha, coalesce(turno, ''))
  where origen = 'app';

alter table public.comedor_config
  add column if not exists aviso_descuento_a uuid[] not null default '{}';

-- La vista trae el origen (al final, para no mover columnas).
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
    p.rechazo_motivo,
    p.origen
   from public.comedor_pedidos p
     left join public.empresas e on e.id = p.empresa_trabajador_id
     left join lateral ( select sum(x.precio_unitario * x.cantidad::numeric) as total,
            sum(x.cantidad) as piezas,
            string_agg((x.cantidad || ' '::text) || x.nombre, ', '::text order by x.nombre) as detalle
           from public.comedor_pedido_lineas x
          where x.pedido_id = p.id) l on true;

-- Pedir desde la app y la credencial solo miran los pedidos de la app (un
-- refresco comprado en el mostrador no es "tu comida de hoy").
do $$
declare
  v_def text;
  v_nuevo text;
begin
  v_def := pg_get_functiondef('public.fn_comedor_pedir(date,jsonb,text,text)'::regprocedure);
  if position('origen = ''app''' in v_def) = 0 then
    v_nuevo := replace(v_def,
      'where profile_id = v_uid and fecha = p_fecha and turno is not distinct from v_turno;',
      'where profile_id = v_uid and fecha = p_fecha and turno is not distinct from v_turno and origen = ''app'';');
    if v_nuevo = v_def then raise exception 'fn_comedor_pedir: no se encontró el texto a reemplazar'; end if;
    execute v_nuevo;
  end if;

  v_def := pg_get_functiondef('public.fn_credencial_leer(text)'::regprocedure);
  if position('v.origen = ''app''' in v_def) = 0 then
    v_nuevo := replace(v_def,
      'where v.profile_id = p.id and v.fecha = v_hoy limit 1',
      'where v.profile_id = p.id and v.fecha = v_hoy and v.origen = ''app'' limit 1');
    if v_nuevo = v_def then raise exception 'fn_credencial_leer: no se encontró el texto a reemplazar'; end if;
    execute v_nuevo;
  end if;
end $$;

-- Venta en el mostrador con la credencial QR.
create or replace function public.fn_comedor_venta_qr(p_codigo text, p_lineas jsonb, p_nota text default null)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  c public.credenciales_qr;
  p public.profiles;
  v_cfg public.comedor_config%rowtype;
  v_personal uuid;
  v_pedido uuid;
  v_hoy date := (now() at time zone 'America/Mexico_City')::date;
  v_codigo text := regexp_replace(btrim(coalesce(p_codigo, '')), '^ACU1:', '');
  r record;
  v_n int := 0;
begin
  if not public.auth_opera_comedor() then
    raise exception 'Solo quien atiende el comedor cobra con la credencial' using errcode = '42501';
  end if;
  select * into c from public.credenciales_qr where codigo = v_codigo;
  if c.profile_id is null then raise exception 'Credencial no reconocida. Pide que abra su QR otra vez.'; end if;
  if c.expira < now() then raise exception 'La credencial ya venció. Pide que abra su QR otra vez.'; end if;
  if not (c.grupo_id = any (public.auth_grupos_alcance())) then raise exception 'Credencial de otra organización.'; end if;
  select * into p from public.profiles where id = c.profile_id;
  if not p.activo then raise exception 'La cuenta de esta persona está dada de baja.'; end if;
  select * into v_cfg from public.comedor_config where grupo_id = c.grupo_id;
  if v_cfg.grupo_id is null then raise exception 'La organización no tiene comedor configurado'; end if;
  select id into v_personal from public.personal where profile_id = p.id and activo order by created_at desc limit 1;
  if v_personal is null then
    raise exception '% no tiene expediente activo en RH: no se le puede descontar vía nómina.', p.nombre;
  end if;

  insert into public.comedor_pedidos (empresa_id, fecha, profile_id, personal_id, empresa_trabajador_id, trabajador_nombre,
                                      nota, estado, origen, entregado_en, entregado_por)
  values (v_cfg.empresa_id, v_hoy, p.id, v_personal, p.empresa_id, p.nombre,
          nullif(btrim(coalesce(p_nota, '')), ''), 'entregado', 'mostrador', now(), (select auth.uid()))
  returning id into v_pedido;

  for r in
    select (x ->> 'platillo_id')::uuid as platillo_id, coalesce((x ->> 'cantidad')::int, 1) as cantidad
    from jsonb_array_elements(coalesce(p_lineas, '[]'::jsonb)) x
  loop
    if r.cantidad is null or r.cantidad <= 0 then continue; end if;
    if r.cantidad > 50 then raise exception 'Máximo 50 piezas por producto'; end if;
    insert into public.comedor_pedido_lineas (pedido_id, platillo_id, nombre, precio_unitario, cantidad)
    select v_pedido, pl.id, pl.nombre, pl.precio, r.cantidad
      from public.comedor_platillos pl
     where pl.id = r.platillo_id and pl.activo and pl.empresa_id = v_cfg.empresa_id;
    if not found then raise exception 'Un producto ya no está activo en el comedor'; end if;
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'Elige al menos un producto'; end if;
  return v_pedido;
end;
$function$;

revoke all on function public.fn_comedor_venta_qr(text, jsonb, text) from public, anon;
grant execute on function public.fn_comedor_venta_qr(text, jsonb, text) to authenticated;

-- Aviso "descontar vía nómina": al entregarse algo del mostrador o con una
-- bebida. Diferido: corre al confirmar, ya con los renglones.
create or replace function public.comedor_pedidos_aviso_descuento()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_a uuid[];
  v_grupo uuid;
  v_detalle text;
  v_total numeric;
  v_empresa text;
begin
  if new.estado <> 'entregado' then return null; end if;
  if tg_op = 'UPDATE' and old.estado = new.estado then return null; end if;
  if new.origen <> 'mostrador' and not exists (
    select 1 from public.comedor_pedido_lineas l join public.comedor_platillos pl on pl.id = l.platillo_id
     where l.pedido_id = new.id and pl.categoria ilike 'bebida%') then
    return null;
  end if;
  select e.grupo_id into v_grupo from public.empresas e where e.id = new.empresa_id;
  select c.aviso_descuento_a into v_a from public.comedor_config c where c.grupo_id = v_grupo;
  if v_a is null or array_length(v_a, 1) is null then return null; end if;
  select string_agg(l.cantidad || ' × ' || l.nombre, ', ' order by l.nombre), sum(l.precio_unitario * l.cantidad)
    into v_detalle, v_total from public.comedor_pedido_lineas l where l.pedido_id = new.id;
  select nombre into v_empresa from public.empresas where id = new.empresa_trabajador_id;
  perform public.fn_push_aviso(
    v_a,
    'Comedor: descontar vía nómina',
    coalesce(new.trabajador_nombre, 'Alguien') || coalesce(' (' || v_empresa || ')', '') || ' se llevó '
      || coalesce(v_detalle, 'productos') || ' · total ' || to_char(coalesce(v_total, 0), 'FM$999,999,990.00')
      || '. Se descuenta vía nómina.',
    '/comedor?tab=nomina');
  return null;
end $function$;

revoke all on function public.comedor_pedidos_aviso_descuento() from public, anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'comedor_pedidos_aviso_descuento'
                  and tgrelid = 'public.comedor_pedidos'::regclass) then
    create constraint trigger comedor_pedidos_aviso_descuento
      after insert or update of estado on public.comedor_pedidos
      deferrable initially deferred
      for each row execute function public.comedor_pedidos_aviso_descuento();
  end if;
end $$;

-- Datos de LOMA: los dos refrescos (siempre en el menú) y a quién avisar.
-- En un entorno sin esos registros no hace nada.
insert into public.comedor_platillos (empresa_id, nombre, descripcion, categoria, precio, activo, fijo)
select c.empresa_id, x.nombre, x.descripcion, 'Bebidas', x.precio, true, true
  from public.comedor_config c
  join public.grupos g on g.id = c.grupo_id and g.codigo = 'LOMA'
 cross join (values ('Coca-Cola retornable 2.5 L', 'Botella retornable de 2½ litros', 38::numeric),
                    ('Coca-Cola desechable 3 L', 'Botella desechable de 3 litros', 49::numeric)) x(nombre, descripcion, precio)
 where not exists (select 1 from public.comedor_platillos pl where pl.empresa_id = c.empresa_id and pl.nombre = x.nombre);

update public.comedor_config c
   set aviso_descuento_a = array(select p.id from public.profiles p
                                  where p.id in ('e0268126-4fa1-4415-8553-b9cff72b1db7',   -- Mario
                                                 '4b0d4d7d-fbc5-42e5-ac8b-deaa5644bfaf',   -- Delia (tesorería)
                                                 '0488e7c4-0418-429a-b470-46b2e99088d6'))  -- Eréndira (RH)
  from public.grupos g
 where g.id = c.grupo_id and g.codigo = 'LOMA' and cardinality(c.aviso_descuento_a) = 0;

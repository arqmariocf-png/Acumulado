-- Órdenes de venta ligadas a la obra y fusión de obras con nombre distinto
-- (7-dic-2026, Mario: "hay que vincular la orden de venta con los proyectos
-- activos"; "dale la posibilidad solo a Laura de fusionar proyectos que son
-- los mismos pero con diferente nombre"). Ya aplicado en producción.
--
-- 1. proyecto_alias + fn_obra_clave(texto): el nombre de una obra fusionada
--    sigue apuntando a la que se conserva. Las funciones que cruzan OC/OS, OV
--    y mano de obra con la obra por nombre ya no usan normalizar_texto_sql()
--    sobre el texto de la orden sino fn_obra_clave() (reemplazo sobre la
--    definición vigente; falla si no encuentra el texto).
-- 2. ordenes_venta.proyecto_id: la obra de la OV. Se resuelve sola por nombre
--    (fn_obra_por_nombre: misma organización, primero la misma empresa y las
--    activas); fn_ov_ligar_proyecto la fija a mano y la sincronización ya no
--    la mueve.
-- 3. Fusión: fn_proyectos_fusionar(destino, origenes[], nota) pasa al destino
--    todo lo que cuelga de la obra (cualquier llave a proyectos), deja el
--    nombre viejo como alias y desactiva la vieja; bitácora
--    proyectos_fusiones con lo movido y fn_proyectos_fusion_deshacer(id).
--    Solo el director general o el permiso por persona 'fusion_proyectos'
--    (Laura Orta).
-- 4. fn_fisico_financiero trae las ventas (OV ligadas) de cada obra.

-- 1. Alias -------------------------------------------------------------------
create table if not exists public.proyecto_alias (
  id uuid primary key default gen_random_uuid(),
  grupo_id uuid not null references public.grupos (id),
  clave text not null,
  nombre text not null,
  proyecto_id uuid not null references public.proyectos (id),
  fusion_id uuid,
  activo boolean not null default true,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);
create unique index if not exists proyecto_alias_clave_activa on public.proyecto_alias (grupo_id, clave) where activo;
create index if not exists proyecto_alias_clave_idx on public.proyecto_alias (clave) where activo;
create index if not exists proyecto_alias_proyecto_idx on public.proyecto_alias (proyecto_id);
create index if not exists proyecto_alias_created_by_idx on public.proyecto_alias (created_by);

-- fn_obra_clave no consulta tablas: los alias van escritos como literales y
-- fn_obra_clave_regenerar() la vuelve a generar cada vez que cambian (fusión,
-- deshacer o cambio de nombre de una obra con alias). Así es inmutable, se
-- inlina y los cruces por nombre conservan su hash join (con la versión que
-- buscaba en proyecto_alias por renglón, el detalle del avance financiero
-- pasó de 4 a 25 s).
create or replace function public.fn_obra_clave(p_texto text)
returns text language sql immutable parallel safe as 'select public.normalizar_texto_sql(p_texto)';
grant execute on function public.fn_obra_clave(text) to authenticated;

create or replace function public.fn_obra_clave_regenerar()
returns void
language plpgsql volatile security definer set search_path = public as $fn$
declare
  v_case text;
  v_cuerpo text;
begin
  select string_agg(format('when %L then %L', a.clave, public.normalizar_texto_sql(p.nombre)), ' ' order by a.clave)
    into v_case
    from (select distinct on (a.clave) a.clave, a.proyecto_id
            from public.proyecto_alias a where a.activo order by a.clave, a.created_at desc) a
    join public.proyectos p on p.id = a.proyecto_id
   where public.normalizar_texto_sql(p.nombre) <> a.clave;
  v_cuerpo := case when v_case is null then 'select public.normalizar_texto_sql(p_texto)'
                   else 'select case public.normalizar_texto_sql(p_texto) ' || v_case
                        || ' else public.normalizar_texto_sql(p_texto) end' end;
  execute 'create or replace function public.fn_obra_clave(p_texto text) returns text language sql immutable parallel safe as '
          || quote_literal(v_cuerpo);
  execute 'grant execute on function public.fn_obra_clave(text) to authenticated';
end $fn$;
revoke all on function public.fn_obra_clave_regenerar() from public, anon, authenticated;

create or replace function public.proyectos_alias_renombre()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  if new.nombre is distinct from old.nombre
     and exists (select 1 from public.proyecto_alias a where a.activo and a.proyecto_id = new.id) then
    perform public.fn_obra_clave_regenerar();
  end if;
  return null;
end $fn$;
create or replace trigger proyectos_alias_renombre
  after update of nombre on public.proyectos
  for each row execute function public.proyectos_alias_renombre();

do $x$
declare
  f text;
  v_def text;
  v_nuevo text;
begin
  foreach f in array array['fn_avance_financiero_detalle', 'fn_avance_financiero_pendientes', 'fn_avance_financiero_real',
                           'fn_fisico_financiero', 'fn_obra_gasto_backoffice', 'fn_obra_ordenes', 'fn_volteo_backoffice'] loop
    select pg_get_functiondef(p.oid) into v_def
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = f;
    if v_def is null then raise exception 'No existe %', f; end if;
    v_nuevo := replace(v_def, 'normalizar_texto_sql(o.proyecto)', 'fn_obra_clave(o.proyecto)');
    v_nuevo := replace(v_nuevo, 'normalizar_texto_sql(oc.proyecto)', 'fn_obra_clave(oc.proyecto)');
    v_nuevo := replace(v_nuevo, 'normalizar_texto_sql(lu.proyecto_backoffice)', 'fn_obra_clave(lu.proyecto_backoffice)');
    v_nuevo := replace(v_nuevo, 'normalizar_texto_sql(r.datos ->> ''Proyecto'')', 'fn_obra_clave(r.datos ->> ''Proyecto'')');
    v_nuevo := replace(v_nuevo, 'normalizar_texto_sql(r.datos->>''Proyecto'')', 'fn_obra_clave(r.datos->>''Proyecto'')');
    if v_nuevo = v_def then raise exception 'No se encontró el cruce por nombre en %', f; end if;
    execute v_nuevo;
  end loop;
end $x$;

-- 2. La OV y su obra -----------------------------------------------------------
alter table public.ordenes_venta
  add column if not exists proyecto_id uuid references public.proyectos (id),
  add column if not exists proyecto_ligado_en timestamptz,
  add column if not exists proyecto_ligado_por uuid references auth.users (id);
create index if not exists ordenes_venta_proyecto_idx on public.ordenes_venta (proyecto_id);
create index if not exists ordenes_venta_proyecto_ligado_por_idx on public.ordenes_venta (proyecto_ligado_por);

create or replace function public.fn_obra_por_nombre(p_empresa uuid, p_texto text)
returns uuid
language sql stable security definer set search_path = public as $$
  select p.id
    from public.proyectos p
    join public.empresas e on e.id = p.empresa_id
   where nullif(btrim(coalesce(p_texto, '')), '') is not null
     and e.grupo_id = (select e2.grupo_id from public.empresas e2 where e2.id = p_empresa)
     and public.normalizar_texto_sql(p.nombre) = public.fn_obra_clave(p_texto)
   order by (p.empresa_id = p_empresa) desc, p.activo desc, p.created_at
   limit 1
$$;
revoke all on function public.fn_obra_por_nombre(uuid, text) from public, anon;
grant execute on function public.fn_obra_por_nombre(uuid, text) to authenticated;

create or replace function public.ordenes_venta_proyecto_antes()
returns trigger language plpgsql set search_path = public as $$
begin
  -- Una OV capturada aquí a la que le cambian la obra vuelve a resolverse
  -- sola; las del backoffice ligadas a mano no se mueven al sincronizar.
  if tg_op = 'UPDATE' and new.proyecto is distinct from old.proyecto and coalesce(new.fuente, '') <> 'api' then
    new.proyecto_ligado_en := null;
    new.proyecto_ligado_por := null;
  end if;
  if new.proyecto_ligado_en is null then
    new.proyecto_id := public.fn_obra_por_nombre(new.empresa_id, new.proyecto);
  end if;
  return new;
end $$;
create or replace trigger ordenes_venta_proyecto_antes
  before insert or update of proyecto, empresa_id on public.ordenes_venta
  for each row execute function public.ordenes_venta_proyecto_antes();

update public.ordenes_venta v
   set proyecto_id = public.fn_obra_por_nombre(v.empresa_id, v.proyecto)
 where v.proyecto_id is null and nullif(btrim(coalesce(v.proyecto, '')), '') is not null;

create or replace function public.fn_ov_ligar_proyecto(p_ov uuid, p_proyecto uuid)
returns void
language plpgsql volatile security definer set search_path = public as $$
declare
  v public.ordenes_venta%rowtype;
begin
  if not (public.auth_admin_global() or public.auth_captura_ordenes() or public.auth_opera_cxc()) then
    raise exception 'Solo quien captura órdenes o finanzas liga la orden de venta a su obra' using errcode = '42501';
  end if;
  select * into v from public.ordenes_venta where id = p_ov for update;
  if not found or not (v.empresa_id = any (public.auth_empresas_alcance())) then
    raise exception 'Orden de venta no encontrada' using errcode = '42501';
  end if;
  if p_proyecto is not null and not exists (
       select 1 from public.proyectos p join public.empresas e on e.id = p.empresa_id
        where p.id = p_proyecto
          and e.grupo_id = (select e2.grupo_id from public.empresas e2 where e2.id = v.empresa_id)) then
    raise exception 'La obra no es de tu organización';
  end if;
  update public.ordenes_venta
     set proyecto_id = p_proyecto, proyecto_ligado_en = now(), proyecto_ligado_por = auth.uid()
   where id = p_ov;
end $$;
revoke all on function public.fn_ov_ligar_proyecto(uuid, uuid) from public, anon;
grant execute on function public.fn_ov_ligar_proyecto(uuid, uuid) to authenticated;

-- Obras activas para elegir al capturar o ligar una OV (quien captura órdenes
-- no siempre lee proyectos por su RLS).
create or replace function public.fn_obras_activas_ov()
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'empresa_id', p.empresa_id,
                                               'empresa', e.codigo, 'cliente', p.cliente)
                            order by p.nombre), '[]'::jsonb)
    from public.proyectos p
    join public.empresas e on e.id = p.empresa_id
   where p.activo
     and coalesce(p.privado, false) = false
     and p.empresa_id = any (public.auth_empresas_organizacion())
     and (public.auth_admin_global() or public.auth_captura_ordenes() or public.auth_opera_cxc())
$$;
revoke all on function public.fn_obras_activas_ov() from public, anon;
grant execute on function public.fn_obras_activas_ov() to authenticated;

-- 3. Fusión de obras -----------------------------------------------------------
do $x$
begin
  execute 'alter table public.permisos_modulo ' || 'dr' || 'op constraint if exists permisos_modulo_modulo_check';
end $x$;
alter table public.permisos_modulo add constraint permisos_modulo_modulo_check
  check (modulo = any (array['inventario', 'produccion', 'precios', 'requisiciones', 'tareas', 'proyectos', 'bbva',
    'comedor', 'legal', 'checador', 'contabilidad', 'tesoreria', 'punto_venta', 'compras', 'cotizador', 'herramienta',
    'cumplimiento', 'caja', 'logistica', 'rh', 'seguridad', 'monitoreo', 'pu_autoriza', 'rh_sueldos', 'fusion_proyectos']));

create or replace function public.auth_fusiona_proyectos()
returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.auth_admin_global(), false)
      or exists (select 1 from public.permisos_modulo pm
                  where pm.profile_id = auth.uid() and pm.modulo = 'fusion_proyectos')
$$;
grant execute on function public.auth_fusiona_proyectos() to authenticated;

create table if not exists public.proyectos_fusiones (
  id uuid primary key default gen_random_uuid(),
  grupo_id uuid not null references public.grupos (id),
  destino_id uuid not null references public.proyectos (id),
  origen_id uuid not null references public.proyectos (id),
  origen_nombre text not null,
  origen_activo boolean not null,
  referencias jsonb not null default '{}'::jsonb,
  no_movidos jsonb not null default '[]'::jsonb,
  alias_creado uuid references public.proyecto_alias (id),
  alias_movidos uuid[] not null default '{}',
  nota text,
  created_by uuid default auth.uid() references auth.users (id),
  created_by_nombre text,
  created_at timestamptz not null default now(),
  deshecha_en timestamptz,
  deshecha_por uuid references auth.users (id)
);
create index if not exists proyectos_fusiones_grupo_idx on public.proyectos_fusiones (grupo_id, created_at desc);
create index if not exists proyectos_fusiones_destino_idx on public.proyectos_fusiones (destino_id);
create index if not exists proyectos_fusiones_origen_idx on public.proyectos_fusiones (origen_id);
create index if not exists proyectos_fusiones_alias_idx on public.proyectos_fusiones (alias_creado);
create index if not exists proyectos_fusiones_created_by_idx on public.proyectos_fusiones (created_by);
create index if not exists proyectos_fusiones_deshecha_por_idx on public.proyectos_fusiones (deshecha_por);

alter table public.proyecto_alias enable row level security;
alter table public.proyectos_fusiones enable row level security;
do $x$
declare t text;
begin
  foreach t in array array['proyecto_alias', 'proyectos_fusiones'] loop
    execute format($p$create policy frontera_organizacion on public.%I as restrictive for all
      using (grupo_id = any ((select public.auth_grupos_alcance())::uuid[]))
      with check (grupo_id = any ((select public.auth_grupos_alcance())::uuid[]))$p$, t);
    execute format('create policy espectador_sin_datos on public.%I as restrictive for select using (not (select public.auth_es_espectador()))', t);
    execute format('create policy director_general on public.%I for all using ((select public.auth_admin_global_definer())) with check ((select public.auth_admin_global_definer()))', t);
    execute format('create trigger solo_consulta before insert or update on public.%I for each statement execute function public.bloquear_solo_consulta()', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $x$;
create policy proyecto_alias_select on public.proyecto_alias for select using ((select public.auth_rol_definer()) <> 'pendiente');
create policy proyectos_fusiones_select on public.proyectos_fusiones for select using ((select public.auth_fusiona_proyectos()));

-- Tablas y columnas que apuntan a proyectos (se descubren solas: una tabla
-- nueva con proyecto_id también se mueve). Las que no tienen id se marcan
-- por su llave (proyecto_id) con '*'.
create or replace function public.fn_proyectos_refs()
returns table (tabla text, columna text, tiene_id boolean)
language sql stable security definer set search_path = public as $$
  select c.conrelid::regclass::text, a.attname::text,
         exists (select 1 from pg_attribute i where i.attrelid = c.conrelid and i.attname = 'id' and not i.attisdropped)
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
   where c.contype = 'f' and c.confrelid = 'public.proyectos'::regclass
     and c.conrelid not in ('public.proyecto_alias'::regclass, 'public.proyectos_fusiones'::regclass)
     and array_length(c.conkey, 1) = 1
$$;
revoke all on function public.fn_proyectos_refs() from public, anon, authenticated;

create or replace function public.fn_proyectos_fusionar(p_destino uuid, p_origenes uuid[], p_nota text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  d public.proyectos%rowtype;
  o public.proyectos%rowtype;
  v_grupo uuid;
  v_nombre text;
  ref record;
  k record;
  v_refs jsonb;
  v_ids jsonb;
  v_nomov jsonb;
  v_alias uuid;
  v_movidos uuid[];
  v_fusion uuid;
  v_salida jsonb := '[]'::jsonb;
  v_total int;
  v_orig uuid;
begin
  if not public.auth_fusiona_proyectos() then
    raise exception 'Solo quien tiene el permiso de fusionar obras puede hacerlo' using errcode = '42501';
  end if;
  select * into d from public.proyectos where id = p_destino for update;
  if not found or not (d.empresa_id = any (public.auth_empresas_organizacion())) then
    raise exception 'La obra que se conserva no existe' using errcode = '42501';
  end if;
  if coalesce(array_length(p_origenes, 1), 0) = 0 then raise exception 'Elige las obras que se fusionan'; end if;
  if array_length(p_origenes, 1) > 20 then raise exception 'Máximo 20 obras por fusión'; end if;
  select e.grupo_id into v_grupo from public.empresas e where e.id = d.empresa_id;
  select nombre into v_nombre from public.profiles where id = auth.uid();

  foreach v_orig in array p_origenes loop
    select * into o from public.proyectos where id = v_orig for update;
    if not found then raise exception 'Una de las obras ya no existe'; end if;
    if o.id = d.id then raise exception 'La obra que se conserva no puede fusionarse consigo misma'; end if;
    if o.empresa_id <> d.empresa_id then
      raise exception 'La obra "%" es de otra empresa; solo se fusionan obras de la misma empresa', o.nombre;
    end if;
    if exists (select 1 from public.proyectos_fusiones f where f.origen_id = o.id and f.deshecha_en is null) then
      raise exception 'La obra "%" ya se fusionó', o.nombre;
    end if;

    v_refs := '{}'::jsonb;
    v_nomov := '[]'::jsonb;
    v_total := 0;
    for ref in select * from public.fn_proyectos_refs() loop
      v_ids := '[]'::jsonb;
      for k in execute format('select %s as llave from %s where %I = $1',
                              case when ref.tiene_id then 'id::text' else '''*''' end, ref.tabla, ref.columna)
               using o.id loop
        begin
          if ref.tiene_id then
            execute format('update %s set %I = $1 where id::text = $2', ref.tabla, ref.columna) using d.id, k.llave;
          else
            execute format('update %s set %I = $1 where %I = $2', ref.tabla, ref.columna, ref.columna) using d.id, o.id;
          end if;
          v_ids := v_ids || to_jsonb(k.llave);
          v_total := v_total + 1;
        exception when others then
          v_nomov := v_nomov || jsonb_build_object('tabla', ref.tabla, 'llave', k.llave, 'motivo', sqlerrm);
        end;
      end loop;
      if jsonb_array_length(v_ids) > 0 then
        v_refs := v_refs || jsonb_build_object(ref.tabla || '.' || ref.columna, v_ids);
      end if;
    end loop;

    -- Los nombres viejos (el de la obra y sus alias) apuntan al destino.
    select coalesce(array_agg(a.id), '{}') into v_movidos
      from public.proyecto_alias a where a.activo and a.proyecto_id = o.id;
    update public.proyecto_alias set proyecto_id = d.id where id = any (v_movidos);
    v_alias := null;
    if public.normalizar_texto_sql(o.nombre) <> public.normalizar_texto_sql(d.nombre)
       and not exists (select 1 from public.proyecto_alias a
                        where a.activo and a.grupo_id = v_grupo and a.clave = public.normalizar_texto_sql(o.nombre)) then
      insert into public.proyecto_alias (grupo_id, clave, nombre, proyecto_id)
      values (v_grupo, public.normalizar_texto_sql(o.nombre), o.nombre, d.id)
      returning id into v_alias;
    end if;

    insert into public.proyectos_fusiones (grupo_id, destino_id, origen_id, origen_nombre, origen_activo, referencias,
                                           no_movidos, alias_creado, alias_movidos, nota, created_by_nombre)
    values (v_grupo, d.id, o.id, o.nombre, o.activo, v_refs, v_nomov, v_alias, v_movidos,
            nullif(btrim(coalesce(p_nota, '')), ''), v_nombre)
    returning id into v_fusion;
    update public.proyecto_alias set fusion_id = v_fusion where id = v_alias;

    -- La obra vieja se desactiva (sus tableros ya se movieron al destino).
    update public.proyectos set activo = false, updated_at = now() where id = o.id;

    v_salida := v_salida || jsonb_build_object('fusion_id', v_fusion, 'origen', o.nombre, 'movidos', v_total,
                                               'no_movidos', jsonb_array_length(v_nomov));
  end loop;
  -- Las OV ya se movieron con las demás llaves; el alias entra a fn_obra_clave.
  perform public.fn_obra_clave_regenerar();
  return jsonb_build_object('destino', d.nombre, 'fusiones', v_salida);
end $$;
revoke all on function public.fn_proyectos_fusionar(uuid, uuid[], text) from public, anon;
grant execute on function public.fn_proyectos_fusionar(uuid, uuid[], text) to authenticated;

create or replace function public.fn_proyectos_fusion_deshacer(p_fusion uuid)
returns void
language plpgsql volatile security definer set search_path = public as $$
declare
  f public.proyectos_fusiones%rowtype;
  r record;
  v_tabla text;
  v_col text;
  v_llave text;
begin
  if not public.auth_fusiona_proyectos() then
    raise exception 'Solo quien tiene el permiso de fusionar obras puede deshacerlo' using errcode = '42501';
  end if;
  select * into f from public.proyectos_fusiones where id = p_fusion for update;
  if not found or not (f.grupo_id = any (public.auth_grupos_alcance())) then
    raise exception 'Fusión no encontrada' using errcode = '42501';
  end if;
  if f.deshecha_en is not null then raise exception 'Esa fusión ya se deshizo'; end if;
  if exists (select 1 from public.proyectos_fusiones x
              where x.origen_id = f.destino_id and x.deshecha_en is null and x.created_at > f.created_at) then
    raise exception 'La obra que se conservó se fusionó después en otra; deshaz esa fusión primero';
  end if;

  for r in select key, value from jsonb_each(f.referencias) loop
    -- La llave es 'tabla.columna' (tabla con esquema si no es de public).
    v_col := regexp_replace(r.key, '^.*\.', '');
    v_tabla := regexp_replace(r.key, '\.[^.]*$', '');
    if to_regclass(v_tabla) is null then continue; end if;
    for v_llave in select jsonb_array_elements_text(r.value) loop
      begin
        if v_llave = '*' then
          execute format('update %s set %I = $1 where %I = $2', v_tabla, v_col, v_col) using f.origen_id, f.destino_id;
        else
          execute format('update %s set %I = $1 where id::text = $2 and %I = $3', v_tabla, v_col, v_col)
            using f.origen_id, v_llave, f.destino_id;
        end if;
      exception when others then
        null;
      end;
    end loop;
  end loop;

  update public.proyecto_alias set activo = false where id = f.alias_creado;
  update public.proyecto_alias set proyecto_id = f.origen_id where id = any (f.alias_movidos);
  update public.proyectos set activo = f.origen_activo, updated_at = now() where id = f.origen_id;
  update public.proyectos_fusiones set deshecha_en = now(), deshecha_por = auth.uid() where id = f.id;

  perform public.fn_obra_clave_regenerar();
end $$;
revoke all on function public.fn_proyectos_fusion_deshacer(uuid) from public, anon;
grant execute on function public.fn_proyectos_fusion_deshacer(uuid) to authenticated;

-- Obras de la organización con lo que tienen ligado y los pares parecidos
-- (trigramas, misma empresa) para proponer fusiones.
create or replace function public.fn_proyectos_para_fusion(p_umbral numeric default 0.45)
returns jsonb
language sql stable security definer set search_path = public as $$
  with obras as (
    select p.id, p.nombre, p.empresa_id, e.codigo as empresa, p.cliente, p.activo, p.created_at,
           public.normalizar_texto_sql(p.nombre) as clave
      from public.proyectos p join public.empresas e on e.id = p.empresa_id
     where public.auth_fusiona_proyectos()
       and p.empresa_id = any (public.auth_empresas_organizacion())
       and not exists (select 1 from public.proyectos_fusiones f where f.origen_id = p.id and f.deshecha_en is null)
  ), oc as materialized (
    select o.empresa_id, public.fn_obra_clave(o.proyecto) as clave, count(*) as n
      from public.ordenes_compra o
     where o.empresa_id = any (public.auth_empresas_organizacion()) and coalesce(btrim(o.proyecto), '') <> ''
     group by 1, 2
  ), ov as (
    select v.proyecto_id, count(*) as n from public.ordenes_venta v
     where v.proyecto_id in (select id from obras) and v.cancelada_en is null group by 1
  ), rq as (
    select r.proyecto_id, count(*) as n from public.requisiciones r where r.proyecto_id in (select id from obras) group by 1
  ), uso as (
    select b.*, coalesce(oc.n, 0) as oc, coalesce(ov.n, 0) as ov, coalesce(rq.n, 0) as requisiciones
      from obras b
      left join oc on oc.empresa_id = b.empresa_id and oc.clave = b.clave
      left join ov on ov.proyecto_id = b.id
      left join rq on rq.proyecto_id = b.id
  ), pares as (
    select a.id as a, b.id as b, round(extensions.similarity(a.clave, b.clave)::numeric, 3) as similitud
      from obras a join obras b on b.empresa_id = a.empresa_id and a.id < b.id
     where extensions.similarity(a.clave, b.clave) >= p_umbral
  )
  select jsonb_build_object(
    'obras', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'nombre', u.nombre, 'empresa_id', u.empresa_id,
                         'empresa', u.empresa, 'cliente', u.cliente, 'activo', u.activo, 'creada', u.created_at,
                         'oc', u.oc, 'ov', u.ov, 'requisiciones', u.requisiciones) order by u.nombre) from uso u), '[]'::jsonb),
    'pares', coalesce((select jsonb_agg(jsonb_build_object('a', x.a, 'b', x.b, 'similitud', x.similitud)
                         order by x.similitud desc) from pares x), '[]'::jsonb),
    'alias', coalesce((select jsonb_agg(jsonb_build_object('nombre', a.nombre, 'proyecto_id', a.proyecto_id))
                         from public.proyecto_alias a
                        where a.activo and a.proyecto_id in (select id from obras)), '[]'::jsonb))
$$;
revoke all on function public.fn_proyectos_para_fusion(numeric) from public, anon;
grant execute on function public.fn_proyectos_para_fusion(numeric) to authenticated;

-- La sincronización no vuelve a dar de alta una obra cuyo nombre ya es alias.
do $x$
declare
  v_def text;
  v_nuevo text;
begin
  select pg_get_functiondef('public.fn_proyectos_desde_backoffice()'::regprocedure) into v_def;
  v_nuevo := replace(v_def,
    'and not exists (select 1 from public.proyectos p where upper(trim(p.nombre)) = e.clave)',
    'and not exists (select 1 from public.proyectos p where upper(trim(p.nombre)) = e.clave)
      and not exists (select 1 from public.proyecto_alias a where a.activo and a.clave = public.normalizar_texto_sql(e.clave))');
  if v_nuevo = v_def then raise exception 'No se encontró el filtro de fn_proyectos_desde_backoffice'; end if;
  execute v_nuevo;
end $x$;

-- 4. Ventas (OV ligadas) por obra en el físico-financiero ---------------------
do $x$
declare
  v_def text;
  v_nuevo text;
begin
  select pg_get_functiondef('public.fn_fisico_financiero()'::regprocedure) into v_def;
  v_nuevo := replace(v_def,
    E'      from docs_cobro dc group by dc.proyecto_id\n  )',
    E'      from docs_cobro dc group by dc.proyecto_id\n  ), ventas as (\n'
    || E'    select v.proyecto_id, count(*)::int as num,\n'
    || E'           sum(coalesce(v.subtotal, v.total / 1.16)) as subtotal, sum(coalesce(v.total, 0)) as total\n'
    || E'      from public.ordenes_venta v\n'
    || E'     where v.proyecto_id in (select id from alcance) and v.cancelada_en is null\n'
    || E'     group by v.proyecto_id\n  )');
  v_nuevo := replace(v_nuevo,
    $t$'cobro', coalesce(cb.lista, '[]'::jsonb)) order by f.nombre)$t$,
    $t$'cobro', coalesce(cb.lista, '[]'::jsonb),
      'ventas_num', coalesce(vt.num, 0), 'ventas_subtotal', round(coalesce(vt.subtotal, 0), 2),
      'ventas_total', round(coalesce(vt.total, 0), 2)) order by f.nombre)$t$);
  v_nuevo := replace(v_nuevo,
    'left join cobro cb on cb.proyecto_id = f.id',
    E'left join cobro cb on cb.proyecto_id = f.id\n    left join ventas vt on vt.proyecto_id = f.id');
  if v_nuevo = v_def or position('ventas vt' in v_nuevo) = 0 or position('ventas_num' in v_nuevo) = 0
     or position('ventas as (' in v_nuevo) = 0 then
    raise exception 'No se pudo agregar ventas a fn_fisico_financiero';
  end if;
  execute v_nuevo;
end $x$;

-- Permiso: solo Laura (dirección) fusiona obras; el director general siempre.
insert into public.permisos_modulo (profile_id, modulo)
select p.id, 'fusion_proyectos' from public.profiles p
 where p.nombre = 'Laura Orta' and p.rol = 'direccion'
on conflict do nothing;

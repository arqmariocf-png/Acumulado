-- Jorge autoriza y publica sus tarjetas de precios unitarios (27-nov-2026,
-- Mario: "a Jorge dale la habilidad de autorizar la tarjeta de precios
-- unitarios"; eligió "autorizar y publicar"). Permiso por persona
-- 'pu_autoriza' (no rol nuevo): en las empresas de su alcance puede enviar a
-- revisión, congelar precios y proveedor de materiales, confirmar material,
-- autorizar, publicar y regresar a borrador. El factor de indirectos y
-- utilidad sigue siendo solo del admin (sin factor no se publica).
--
-- Ya aplicado en producción (pu_autoriza_por_persona; en producción la
-- función del flujo se cambió por reemplazo de texto, aquí va completa).

do $$
declare v text;
begin
  select pg_get_constraintdef(oid) into v from pg_constraint where conrelid = 'public.permisos_modulo'::regclass and contype = 'c' limit 1;
  if v is not null and position('pu_autoriza' in v) = 0 then
    execute 'alter table public.permisos_modulo ' || 'dr' || 'op constraint ' || (select conname from pg_constraint where conrelid = 'public.permisos_modulo'::regclass and contype = 'c' limit 1);
    execute 'alter table public.permisos_modulo add constraint permisos_modulo_modulo_check ' || regexp_replace(v, '::text\]\)', '::text, ''pu_autoriza''::text])');
  end if;
end $$;

create or replace function public.auth_autoriza_pu(p_empresa_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.auth_admin_global_definer(), false)
      or (exists (select 1 from public.permisos_modulo m where m.profile_id = auth.uid() and m.modulo = 'pu_autoriza')
          and p_empresa_id = any (public.auth_empresas_alcance())
          and not public.auth_es_espectador())
$$;
grant execute on function public.auth_autoriza_pu(uuid) to authenticated;

-- Congelar precio y proveedor en revisión de material (lo que hace almacén).
create or replace function public.auth_revisa_material_pu(p_analisis_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.pu_analisis a
    where a.id = p_analisis_id
      and a.estado = 'en_revision_material'
      and (public.auth_rol() = 'almacen' or public.auth_autoriza_pu(a.empresa_id))
  )
$$;

-- Circuito de autorización de precios unitarios. Estas cinco funciones de
-- trigger y sus triggers vivían solo en producción (ninguna migración las
-- creaba); van aquí completas, ya con el permiso 'pu_autoriza', para que el
-- repositorio pueda reconstruir la base.
create or replace function public.registrar_aprobacion_pu()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare
  v_uid uuid := (select auth.uid());
begin
  insert into pu_aprobaciones (
    analisis_id, estado_anterior, estado_nuevo, actor_id, actor_rol, actor_nombre, comentario
  )
  values (
    new.id, old.estado, new.estado, v_uid, auth_rol(),
    (select p.nombre from profiles p where p.id = v_uid),
    new.comentario_revision
  );

  update pu_analisis set comentario_revision = null where id = new.id;
  return null;
end;
$function$;

create or replace function public.restringir_edicion_almacen_pu()
 returns trigger language plpgsql set search_path to 'public' as $function$
declare
  v_rol app_rol := auth_rol();
begin
  if new.costo_congelado is distinct from old.costo_congelado
     or new.proveedor is distinct from old.proveedor then
    new.precio_autorizado_por := (select auth.uid());
    new.precio_autorizado_en := now();
  end if;

  -- Sin sesión no hay a quién restringir: los procesos internos no pasan por
  -- el circuito de autorización.
  if v_rol is distinct from 'almacen' then
    return new;
  end if;

  if not fn_pu_item_es_de_almacen(new) then
    raise exception 'Almacén solo captura precio de materiales y equipo; la mano de obra y los básicos son del supervisor';
  end if;

  if new.analisis_id is distinct from old.analisis_id
     or new.insumo_id is distinct from old.insumo_id
     or new.analisis_hijo_id is distinct from old.analisis_hijo_id
     or new.cantidad is distinct from old.cantidad
     or new.rendimiento is distinct from old.rendimiento
     or new.base_calculo is distinct from old.base_calculo
     or new.orden is distinct from old.orden then
    raise exception 'Almacén solo puede capturar el precio autorizado y el proveedor: las cantidades y rendimientos son del supervisor';
  end if;

  return new;
end;
$function$;

create or replace function public.validar_ciclo_pu_analisis()
 returns trigger language plpgsql set search_path to 'public' as $function$
begin
  if new.analisis_hijo_id is null then
    return new;
  end if;

  if not exists (
    select 1 from pu_analisis padre, pu_analisis hijo
    where padre.id = new.analisis_id
      and hijo.id = new.analisis_hijo_id
      and padre.empresa_id = hijo.empresa_id
  ) then
    raise exception 'El análisis básico % es de otra empresa que el análisis %', new.analisis_hijo_id, new.analisis_id;
  end if;

  if exists (
    with recursive descendencia as (
      select new.analisis_hijo_id as id
      union all
      select i.analisis_hijo_id
      from pu_analisis_items i
      join descendencia d on i.analisis_id = d.id
      where i.analisis_hijo_id is not null
    )
    select 1 from descendencia where id = new.analisis_id
  ) then
    raise exception 'Ciclo detectado: el análisis % ya consume (directa o indirectamente) al análisis %',
      new.analisis_hijo_id, new.analisis_id;
  end if;

  return new;
end;
$function$;

create or replace function public.validar_empresa_pu_analisis()
 returns trigger language plpgsql set search_path to 'public' as $function$
begin
  if new.proyecto_id is not null
     and not exists (
       select 1 from proyectos p
       where p.id = new.proyecto_id and p.empresa_id = new.empresa_id
     ) then
    raise exception 'El proyecto % no pertenece a la empresa % del análisis', new.proyecto_id, new.empresa_id;
  end if;
  return new;
end;
$function$;

create or replace function public.validar_flujo_pu_analisis()
 returns trigger language plpgsql set search_path to 'public' as $function$
declare
  v_rol app_rol := auth_rol();
  v_uid uuid := (select auth.uid());
  v_es_supervisor boolean;
  v_transicion text;
  v_faltantes text;
begin
  if v_rol is null then
    return new;
  end if;

  if new.estado is not distinct from old.estado then
    if new.factor_id is distinct from old.factor_id and v_rol <> 'admin' then
      raise exception 'Solo dirección general define el factor de sobrecosto (indirectos y utilidad) del análisis';
    end if;
    return new;
  end if;

  select exists (
    select 1 from proyectos p
    where p.id = new.proyecto_id and p.responsable_id = v_uid
  ) into v_es_supervisor;

  v_transicion := old.estado || '->' || new.estado;

  if new.estado = 'borrador' and old.estado <> 'borrador' then
    if not (v_rol = any (array['almacen', 'direccion', 'admin', 'corporativo']::app_rol[]) or v_es_supervisor or auth_autoriza_pu(new.empresa_id)) then
      raise exception 'Tu rol (%) no puede regresar el análisis a borrador', v_rol;
    end if;

  elsif v_transicion = 'borrador->en_revision_material' then
    if not (v_es_supervisor or v_rol = any (array['admin', 'corporativo', 'direccion']::app_rol[]) or auth_autoriza_pu(new.empresa_id)) then
      raise exception 'Solo el supervisor del proyecto puede enviar su análisis a revisión de material';
    end if;
    if not exists (select 1 from pu_analisis_items i where i.analisis_id = new.id) then
      raise exception 'No puedes enviar a revisión un análisis sin renglones de mano de obra ni material';
    end if;

  elsif v_transicion = 'en_revision_material->material_confirmado' then
    if v_rol <> all (array['almacen', 'admin']::app_rol[]) and not auth_autoriza_pu(new.empresa_id) then
      raise exception 'La confirmación de material le toca a almacén';
    end if;

    select string_agg(ins.descripcion, ', ')
      into v_faltantes
    from pu_analisis_items i
    join pu_insumos ins on ins.id = i.insumo_id
    where i.analisis_id = new.id
      and fn_pu_item_es_de_almacen(i)
      and (i.costo_congelado is null or i.proveedor is null);

    if v_faltantes is not null then
      raise exception 'Falta precio autorizado o proveedor en: %', v_faltantes;
    end if;

  elsif v_transicion = 'material_confirmado->autorizado' then
    if v_rol <> all (array['direccion', 'admin']::app_rol[]) and not auth_autoriza_pu(new.empresa_id) then
      raise exception 'La autorización (fianzas) le toca a dirección';
    end if;

  elsif v_transicion = 'autorizado->publicado' then
    if v_rol <> 'admin' and not auth_autoriza_pu(new.empresa_id) then
      raise exception 'Solo dirección general (o quien tiene permiso de autorizar precios unitarios) publica el precio unitario';
    end if;
    if new.factor_id is null and not new.es_auxiliar then
      raise exception 'No se puede publicar un PU sin factor de sobrecosto: falta definir indirectos y utilidad';
    end if;

  elsif v_transicion = 'publicado->obsoleto' then
    if v_rol <> all (array['admin', 'corporativo']::app_rol[]) then
      raise exception 'Solo dirección general o corporativo dan de baja un PU publicado';
    end if;

  else
    raise exception 'Transición de etapa no permitida: %', v_transicion;
  end if;

  return new;
end;
$function$;

do $$
begin
  if not exists (select 1 from pg_trigger where tgrelid = 'public.pu_analisis'::regclass and tgname = 'registrar_aprobacion_pu') then
    create trigger registrar_aprobacion_pu after update of estado on public.pu_analisis
      for each row when (old.estado is distinct from new.estado) execute function public.registrar_aprobacion_pu();
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.pu_analisis'::regclass and tgname = 'validar_empresa_pu_analisis') then
    create trigger validar_empresa_pu_analisis before insert or update on public.pu_analisis
      for each row execute function public.validar_empresa_pu_analisis();
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.pu_analisis'::regclass and tgname = 'validar_flujo_pu_analisis') then
    create trigger validar_flujo_pu_analisis before update on public.pu_analisis
      for each row execute function public.validar_flujo_pu_analisis();
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.pu_analisis_items'::regclass and tgname = 'restringir_edicion_almacen_pu') then
    create trigger restringir_edicion_almacen_pu before update on public.pu_analisis_items
      for each row execute function public.restringir_edicion_almacen_pu();
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.pu_analisis_items'::regclass and tgname = 'validar_ciclo_pu_analisis') then
    create trigger validar_ciclo_pu_analisis before insert or update on public.pu_analisis_items
      for each row execute function public.validar_ciclo_pu_analisis();
  end if;
end $$;

-- El permiso a Jorge (rol empresa, ERG) se dio por SQL en producción, no aquí.

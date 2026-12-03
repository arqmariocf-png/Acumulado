-- Reclasificar gastos del avance financiero (2-dic-2026, Mario: "los gastos
-- sí, directo del sistema, pero con la posibilidad de moverlos manualmente en
-- su clasificación"). Lo real sigue saliendo del sistema (OC/OS por nombre de
-- obra, mano de obra de la API, compras del control sin OC); Laura puede mover
-- una OC/OS completa, o una compra del control de obra, a otra categoría.
-- null = la clasificación automática por el texto de sus partidas.

alter table public.ordenes_compra
  add column if not exists categoria_obra text,
  add column if not exists categoria_obra_nota text,
  add column if not exists categoria_obra_por uuid references auth.users (id),
  add column if not exists categoria_obra_por_nombre text,
  add column if not exists categoria_obra_en timestamptz;

alter table public.proyecto_control_compras
  add column if not exists categoria_obra text,
  add column if not exists categoria_obra_nota text,
  add column if not exists categoria_obra_por uuid references auth.users (id),
  add column if not exists categoria_obra_por_nombre text,
  add column if not exists categoria_obra_en timestamptz;

do $x$ begin
  alter table public.ordenes_compra add constraint ordenes_compra_categoria_obra_valida
    check (categoria_obra is null or categoria_obra in ('materiales', 'mano_obra', 'subcontratos', 'renta_equipo', 'fletes', 'indirectos'));
exception when duplicate_object then null;
end $x$;
do $x$ begin
  alter table public.proyecto_control_compras add constraint proyecto_control_compras_categoria_obra_valida
    check (categoria_obra is null or categoria_obra in ('materiales', 'mano_obra', 'subcontratos', 'renta_equipo', 'fletes', 'indirectos'));
exception when duplicate_object then null;
end $x$;

-- Quién reclasifica: los que capturan el presupuesto de obra (admin, dirección,
-- empresa), en las empresas de su alcance.
create or replace function public.fn_gasto_obra_reclasificar(p_origen text, p_id uuid, p_categoria text, p_nota text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_empresa uuid;
  v_nombre text;
begin
  if auth.uid() is null or not public.auth_opera_presupuesto_obra() then
    raise exception 'Solo dirección o el administrador reclasifican gastos de obra.';
  end if;
  if p_categoria is not null and p_categoria not in ('materiales', 'mano_obra', 'subcontratos', 'renta_equipo', 'fletes', 'indirectos') then
    raise exception 'Categoría no válida: %', p_categoria;
  end if;
  select nullif(btrim(coalesce(pr.nombre, '')), '') into v_nombre from public.profiles pr where pr.id = auth.uid();

  if p_origen = 'oc' then
    select empresa_id into v_empresa from public.ordenes_compra where id = p_id;
    if v_empresa is null or not (v_empresa = any (public.auth_empresas_alcance())) then
      raise exception 'La orden no existe o no es de tus empresas.';
    end if;
    update public.ordenes_compra
       set categoria_obra = p_categoria,
           categoria_obra_nota = case when p_categoria is null then null else nullif(btrim(coalesce(p_nota, '')), '') end,
           categoria_obra_por = case when p_categoria is null then null else auth.uid() end,
           categoria_obra_por_nombre = case when p_categoria is null then null else v_nombre end,
           categoria_obra_en = case when p_categoria is null then null else now() end
     where id = p_id;
  elsif p_origen = 'control' then
    select p.empresa_id into v_empresa
      from public.proyecto_control_compras cc
      join public.proyecto_controles pc on pc.id = cc.control_id
      join public.proyectos p on p.id = pc.proyecto_id
     where cc.id = p_id;
    if v_empresa is null or not (v_empresa = any (public.auth_empresas_alcance())) then
      raise exception 'La compra no existe o no es de tus empresas.';
    end if;
    update public.proyecto_control_compras
       set categoria_obra = p_categoria,
           categoria_obra_nota = case when p_categoria is null then null else nullif(btrim(coalesce(p_nota, '')), '') end,
           categoria_obra_por = case when p_categoria is null then null else auth.uid() end,
           categoria_obra_por_nombre = case when p_categoria is null then null else v_nombre end,
           categoria_obra_en = case when p_categoria is null then null else now() end
     where id = p_id;
  else
    raise exception 'Solo se reclasifican órdenes de compra/servicio o compras del control de obra.';
  end if;
  return jsonb_build_object('origen', p_origen, 'id', p_id, 'categoria', p_categoria);
end;
$$;
revoke all on function public.fn_gasto_obra_reclasificar(text, uuid, text, text) from public, anon;
grant execute on function public.fn_gasto_obra_reclasificar(text, uuid, text, text) to authenticated;

-- Las dos funciones del real respetan la clasificación manual. Se reescriben
-- por reemplazo sobre la definición vigente (falla si no encuentra el texto).
do $x$
declare
  v_def text;
  v_nuevo text;
  f text;
begin
  foreach f in array array['fn_avance_financiero_real', 'fn_avance_financiero_detalle'] loop
    select pg_get_functiondef(p.oid) into v_def from pg_proc p
     where p.proname = f and p.pronamespace = 'public'::regnamespace;
    if v_def is null then
      raise exception 'No existe %', f;
    end if;
    if position('categoria_obra' in v_def) > 0 then
      continue; -- ya aplicada
    end if;
    v_nuevo := v_def;
    -- 1) Partidas de la OC: si la OC tiene categoría manual, todas van a ella.
    v_nuevo := replace(v_nuevo,
      $a$select oc.id, public.fn_categoria_partida_obra(public.normalizar_texto_sql(l.item), oc.tipo) as categoria,$a$,
      $b$select oc.id, coalesce(oo.categoria_obra, public.fn_categoria_partida_obra(public.normalizar_texto_sql(l.item), oc.tipo)) as categoria,$b$);
    v_nuevo := replace(v_nuevo,
      $a$join public.ordenes_compra_lineas l on l.orden_compra_id = oc.id
     group by 1, 2$a$,
      $b$join public.ordenes_compra_lineas l on l.orden_compra_id = oc.id
      join public.ordenes_compra oo on oo.id = oc.id
     group by 1, 2$b$);
    -- 2) OC sin partidas.
    v_nuevo := replace(v_nuevo,
      $a$coalesce(li.categoria, case when oc.tipo = 'OS' then 'subcontratos' else 'materiales' end) as categoria,$a$,
      $b$coalesce(li.categoria, (select oo.categoria_obra from public.ordenes_compra oo where oo.id = oc.id), case when oc.tipo = 'OS' then 'subcontratos' else 'materiales' end) as categoria,$b$);
    -- 3) Compras del control de obra.
    v_nuevo := replace(v_nuevo,
      $a$coalesce(public.fn_categoria_partida_obra(public.normalizar_texto_sql(concat_ws(' ', cc.categoria, cc.descripcion)), 'OC'), 'materiales')$a$,
      $b$coalesce(cc.categoria_obra, public.fn_categoria_partida_obra(public.normalizar_texto_sql(concat_ws(' ', cc.categoria, cc.descripcion)), 'OC'), 'materiales')$b$);
    if position('coalesce(oo.categoria_obra' in v_nuevo) = 0 or position('join public.ordenes_compra oo on oo.id = oc.id' in v_nuevo) = 0
       or position('cc.categoria_obra' in v_nuevo) = 0 or position('(select oo.categoria_obra' in v_nuevo) = 0 then
      raise exception 'No se encontró el texto a reemplazar en %', f;
    end if;
    execute v_nuevo;
  end loop;
end $x$;

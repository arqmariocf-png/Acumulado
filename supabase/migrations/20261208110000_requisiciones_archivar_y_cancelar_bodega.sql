-- Requisiciones: cancelar lo que se quedó en bodega y archivar las completadas
-- (8-dic-2026, Laura: "req 11 partida cortador anular 1/2 x 1, cancelar porque
-- ya no lo necesitaron; req 17 botes vacíos de 19 lts…; req 62 apagadores de
-- escalera, no se compraron; y podemos archivar las que ya estén completadas").
--
-- 1) Cancelar una partida con material registrado en bodega que ya no va a
--    obra: fn_requisicion_linea_cancelar respondía "ya está completa" porque
--    contaba lo de bodega como resuelto. Ahora admin, corporativo, dirección y
--    empresa (los que reactivan) pueden cancelar todo lo que no llegó a obra ni
--    va en camino; lo que estaba en bodega se queda en bodega (se anota).
-- 2) Archivar: requisiciones.archivada_en/_por/_por_nombre. Se archivan las
--    recibidas en obra o canceladas (una o todas las de la empresa) y la lista
--    las esconde salvo "ver archivadas". Desarchivar regresa.

alter table public.requisiciones
  add column if not exists archivada_en timestamptz,
  add column if not exists archivada_por uuid,
  add column if not exists archivada_por_nombre text;

create index if not exists requisiciones_archivada_idx on public.requisiciones (empresa_id) where archivada_en is null;

-- Cancela lo que no llegó a obra (ni va en camino), aunque esté en bodega.
create or replace function public.fn_requisicion_linea_cancelar_bodega(p_linea_id uuid, p_motivo text)
returns text
language plpgsql
security definer
set search_path = public
as $fn$
declare
  l record;
  v record;
  v_uid uuid := auth.uid();
  v_nombre text := (select nombre from public.profiles where id = auth.uid());
  v_queda numeric;
  v_falta numeric;
  v_bodega numeric;
begin
  select rl.id, rl.cantidad_solicitada, rl.unidad_medida, rl.cancelada_en into l
  from public.requisicion_lineas rl where rl.id = p_linea_id for update;
  if l.id is null or l.cancelada_en is not null then return 'ya_cancelada'; end if;

  select * into v from public.fn_requisicion_linea_entrega_base() b where b.requisicion_linea_id = p_linea_id;
  v_queda := coalesce(v.final, 0) + coalesce(v.en_transito, 0);
  v_bodega := coalesce(v.en_bodega, 0);
  v_falta := l.cantidad_solicitada - v_queda;
  if v_falta <= 0.0001 then return 'sin_pendiente'; end if;

  update public.necesidades_compra set estado = 'cancelada'
   where requisicion_linea_id = p_linea_id and estado = 'pendiente';
  update public.necesidades_entrega set estado = 'cancelada'
   where requisicion_linea_id = p_linea_id and estado = 'pendiente';

  if v_queda <= 0.0001 then
    update public.requisicion_lineas
       set cancelada_en = now(), cancelada_por = v_uid, cancelada_por_nombre = v_nombre,
           cancelada_motivo = p_motivo, cantidad_cancelada = l.cantidad_solicitada
     where id = p_linea_id;
  else
    update public.requisicion_lineas
       set cantidad_solicitada = v_queda,
           cantidad_cancelada = cantidad_cancelada + v_falta,
           cancelada_motivo = p_motivo, cancelada_por = v_uid, cancelada_por_nombre = v_nombre
     where id = p_linea_id;
  end if;
  insert into public.requisicion_linea_eventos (requisicion_linea_id, tipo, cantidad, nota)
  values (p_linea_id, 'comentario', v_falta,
          format('Se canceló lo que no llegó a obra: %s %s de %s.%s Motivo: %s',
                 trim(to_char(v_falta, 'FM999999990.###')), l.unidad_medida,
                 trim(to_char(l.cantidad_solicitada, 'FM999999990.###')),
                 case when v_bodega > 0.0001 then format(' Lo registrado en bodega (%s) se queda en bodega.', trim(to_char(v_bodega, 'FM999999990.###'))) else '' end,
                 p_motivo));
  return case when v_queda <= 0.0001 then 'cancelada' else 'recortada' end;
end
$fn$;
revoke all on function public.fn_requisicion_linea_cancelar_bodega(uuid, text) from public, anon, authenticated;

-- fn_requisicion_linea_cancelar: si la partida "ya está completa" por lo de
-- bodega y quien cancela es admin/corporativo/dirección/empresa, cancela lo que
-- no llegó a obra.
do $do$
declare
  v_def text := pg_get_functiondef('public.fn_requisicion_linea_cancelar(uuid, text)'::regprocedure);
  v_viejo text := $t$  if v_res = 'sin_pendiente' then
    raise exception 'Esta partida ya está completa (comprada o recibida); no queda nada por cancelar.';
  end if;$t$;
  v_nuevo text := $t$  if v_res = 'sin_pendiente'
     and (select public.auth_rol_definer()) = any (array['admin', 'corporativo', 'direccion', 'empresa']::app_rol[]) then
    v_res := public.fn_requisicion_linea_cancelar_bodega(p_linea_id, v_motivo);
  end if;
  if v_res = 'sin_pendiente' then
    raise exception 'Esta partida ya está completa en obra; no queda nada por cancelar.';
  end if;$t$;
begin
  if position(v_viejo in v_def) = 0 then
    raise exception 'No encontré el texto a reemplazar en fn_requisicion_linea_cancelar';
  end if;
  execute replace(v_def, v_viejo, v_nuevo);
end
$do$;

-- Quién archiva: los que reactivan (admin, corporativo, dirección, empresa) en su alcance.
create or replace function public.fn_requisicion_puede_archivar(p_requisicion_id uuid)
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

create or replace function public.fn_requisicion_archivar(p_requisicion_id uuid, p_archivar boolean default true)
returns void
language plpgsql
security definer
set search_path = public
as $fn$
declare
  r record;
begin
  select q.id, q.estado, q.etapa into r from public.requisiciones q where q.id = p_requisicion_id for update;
  if r.id is null then raise exception 'La requisición no existe.'; end if;
  if not public.fn_requisicion_puede_archivar(p_requisicion_id) then
    raise exception 'Solo dirección, la empresa o administración archivan requisiciones.';
  end if;
  if p_archivar and not (r.estado = 'cancelada' or r.etapa = 'recibida') then
    raise exception 'Solo se archivan requisiciones recibidas en obra o canceladas.';
  end if;
  update public.requisiciones
     set archivada_en = case when p_archivar then now() end,
         archivada_por = case when p_archivar then auth.uid() end,
         archivada_por_nombre = case when p_archivar then (select nombre from public.profiles where id = auth.uid()) end
   where id = p_requisicion_id;
end
$fn$;
grant execute on function public.fn_requisicion_archivar(uuid, boolean) to authenticated;

-- Archiva de una vez las completadas (recibidas en obra) y canceladas de una
-- empresa, o de todo el alcance con null.
create or replace function public.fn_requisiciones_archivar_completas(p_empresa_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_n integer;
begin
  if (select public.auth_rol_definer()) <> all (array['admin', 'corporativo', 'direccion', 'empresa']::app_rol[]) then
    raise exception 'Solo dirección, la empresa o administración archivan requisiciones.';
  end if;
  update public.requisiciones r
     set archivada_en = now(), archivada_por = auth.uid(),
         archivada_por_nombre = (select nombre from public.profiles where id = auth.uid())
   where r.archivada_en is null
     and (r.estado = 'cancelada' or (r.etapa = 'recibida' and r.estado <> 'por_autorizar'))
     and (p_empresa_id is null or r.empresa_id = p_empresa_id)
     and public.fn_requisicion_puede_archivar(r.id);
  get diagnostics v_n = row_count;
  return v_n;
end
$fn$;
grant execute on function public.fn_requisiciones_archivar_completas(uuid) to authenticated;

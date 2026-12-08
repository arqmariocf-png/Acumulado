-- Cancelar requisiciones completas y por partida (8-dic-2026, Laura: "puedes
-- agregarme un botón para cancelar requerimientos completos y por partida").
--
-- Antes solo cancelaba quien pidió (el mismo día, sin nada comprado) o
-- admin/corporativo, y no había forma de cancelar una partida. Ahora:
--   * Cancela admin, corporativo, dirección y empresa en su alcance, y quien
--     pidió mientras su requisición siga editable.
--   * Una partida sin nada comprado ni recibido se cancela completa: queda
--     marcada (no se borra) y deja de contar en el avance y en lo pendiente.
--   * Si ya tiene algo comprado o recibido, se cancela solo lo que falta: la
--     cantidad baja a lo comprado/recibido y queda anotado en su bitácora.
--   * Cancelar la requisición completa hace lo mismo con cada partida; si todas
--     quedan canceladas, la requisición pasa a 'cancelada'.
--   * Se avisa por push a quien la pidió (si la canceló otra persona).
--   * Se puede reactivar (la partida o la requisición).

alter table public.requisicion_lineas
  add column if not exists cancelada_en timestamptz,
  add column if not exists cancelada_por uuid,
  add column if not exists cancelada_por_nombre text,
  add column if not exists cancelada_motivo text,
  add column if not exists cantidad_cancelada numeric not null default 0;

alter table public.requisiciones
  add column if not exists cancelada_en timestamptz,
  add column if not exists cancelada_por uuid,
  add column if not exists cancelada_por_nombre text,
  add column if not exists cancelada_motivo text;


-- Lo pendiente por resolver ya no cuenta las partidas canceladas.
create or replace view public.avance_resolucion_linea with (security_invoker = true) as
 select rl.id as requisicion_linea_id,
    rl.requisicion_id,
    rl.concepto_id,
    rl.cantidad_solicitada,
    rl.unidad_medida,
    coalesce(sum(nc.cantidad) filter (where nc.estado <> 'cancelada'), 0::numeric) as cantidad_a_compra,
    coalesce(sum(ne.cantidad) filter (where ne.estado <> 'cancelada'), 0::numeric) as cantidad_a_entrega,
    rl.cantidad_solicitada
      - coalesce(sum(nc.cantidad) filter (where nc.estado <> 'cancelada'), 0::numeric)
      - coalesce(sum(ne.cantidad) filter (where ne.estado <> 'cancelada'), 0::numeric) as cantidad_sin_resolver,
    rl.descripcion
   from public.requisicion_lineas rl
     left join public.necesidades_compra nc on nc.requisicion_linea_id = rl.id
     left join public.necesidades_entrega ne on ne.requisicion_linea_id = rl.id
  where rl.cancelada_en is null
  group by rl.id, rl.requisicion_id, rl.concepto_id, rl.cantidad_solicitada, rl.unidad_medida, rl.descripcion;

-- El avance por partida (y con él la etapa, el recordatorio y "Ya lo recibí")
-- deja fuera las partidas canceladas.
do $do$
declare
  v_def text := pg_get_functiondef('public.fn_requisicion_linea_entrega_base()'::regprocedure);
  v_nueva text;
begin
  if position('rl.cancelada_en is null' in v_def) > 0 then return; end if;
  v_nueva := replace(v_def,
    E'  ) oc on true\n), calc as (',
    E'  ) oc on true\n  where rl.cancelada_en is null\n), calc as (');
  if v_nueva = v_def then
    raise exception 'No se encontró dónde filtrar las partidas canceladas en fn_requisicion_linea_entrega_base';
  end if;
  execute v_nueva;
end
$do$;

-- Quién cancela una requisición.
create or replace function public.fn_requisicion_puede_cancelar(p_requisicion_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $fn$
  select exists (
    select 1
    from public.requisiciones r
    where r.id = p_requisicion_id
      and r.empresa_id = any ((select public.auth_empresas_organizacion())::uuid[])
      and (
        (select public.auth_rol_definer()) = any (array['admin', 'corporativo']::app_rol[])
        or ((select public.auth_rol_definer()) = any (array['direccion', 'empresa']::app_rol[])
            and r.empresa_id = any ((select public.auth_empresas_alcance())::uuid[]))
        or r.id = any ((select public.auth_requisiciones_editables())::uuid[])
      )
  )
$fn$;

-- Cancela una partida (completa o lo que falta). Uso interno: sin permisos ni aviso.
create or replace function public.fn_requisicion_linea_cancelar_aplicar(p_linea_id uuid, p_motivo text)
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
begin
  select rl.id, rl.cantidad_solicitada, rl.unidad_medida, rl.cancelada_en into l
  from public.requisicion_lineas rl where rl.id = p_linea_id for update;
  if l.id is null then raise exception 'La partida no existe.'; end if;
  if l.cancelada_en is not null then return 'ya_cancelada'; end if;

  -- Lo que se pensaba comprar y no se ha ligado a ninguna orden se cancela.
  update public.necesidades_compra set estado = 'cancelada'
   where requisicion_linea_id = p_linea_id and estado = 'pendiente';
  update public.necesidades_entrega set estado = 'cancelada'
   where requisicion_linea_id = p_linea_id and estado = 'pendiente';

  select * into v from public.fn_requisicion_linea_entrega_base() b where b.requisicion_linea_id = p_linea_id;
  v_queda := greatest(coalesce(v.final, 0) + coalesce(v.en_transito, 0) + coalesce(v.en_bodega, 0),
                      coalesce(v.comprado, 0), coalesce(v.pedido, 0));

  if v_queda <= 0.0001 then
    update public.requisicion_lineas
       set cancelada_en = now(), cancelada_por = v_uid, cancelada_por_nombre = v_nombre,
           cancelada_motivo = p_motivo, cantidad_cancelada = l.cantidad_solicitada
     where id = p_linea_id;
    return 'cancelada';
  end if;

  v_falta := l.cantidad_solicitada - v_queda;
  if v_falta <= 0.0001 then return 'sin_pendiente'; end if;

  update public.requisicion_lineas
     set cantidad_solicitada = v_queda,
         cantidad_cancelada = cantidad_cancelada + v_falta,
         cancelada_motivo = p_motivo, cancelada_por = v_uid, cancelada_por_nombre = v_nombre
   where id = p_linea_id;
  insert into public.requisicion_linea_eventos (requisicion_linea_id, tipo, cantidad, nota)
  values (p_linea_id, 'comentario', v_falta,
          format('Se canceló lo que faltaba: %s %s de %s (queda lo ya pedido o recibido). Motivo: %s',
                 trim(to_char(v_falta, 'FM999999990.###')), l.unidad_medida,
                 trim(to_char(l.cantidad_solicitada, 'FM999999990.###')), p_motivo));
  return 'recortada';
end
$fn$;
revoke all on function public.fn_requisicion_linea_cancelar_aplicar(uuid, text) from public, anon, authenticated;

create or replace function public.fn_requisicion_avisar_cancelacion(p_requisicion_id uuid, p_texto text)
returns void
language plpgsql
security definer
set search_path = public
as $fn$
declare
  r record;
begin
  select q.id, q.folio, q.solicitado_por, p.nombre as obra into r
  from public.requisiciones q left join public.proyectos p on p.id = q.proyecto_id
  where q.id = p_requisicion_id;
  if r.solicitado_por is null or r.solicitado_por = auth.uid() then return; end if;
  perform public.fn_push_aviso(
    array[r.solicitado_por],
    format('Requisición #%s: %s', r.folio, p_texto),
    format('%s · %s', coalesce(r.obra, 'sin obra'), coalesce((select nombre from public.profiles where id = auth.uid()), 'Dirección')),
    '/requisiciones?abrir=' || r.id);
end
$fn$;
revoke all on function public.fn_requisicion_avisar_cancelacion(uuid, text) from public, anon, authenticated;

-- Cancela una partida.
create or replace function public.fn_requisicion_linea_cancelar(p_linea_id uuid, p_motivo text)
returns text
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_req uuid;
  v_estado text;
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
  v_res text;
  v_activas integer;
  v_desc text;
begin
  select rl.requisicion_id, q.estado, coalesce(rl.descripcion, pr.nombre)
    into v_req, v_estado, v_desc
  from public.requisicion_lineas rl
  join public.requisiciones q on q.id = rl.requisicion_id
  left join public.productos pr on pr.id = rl.concepto_id
  where rl.id = p_linea_id;
  if v_req is null then raise exception 'La partida no existe.'; end if;
  if not public.fn_requisicion_puede_cancelar(v_req) then
    raise exception 'No puedes cancelar partidas de esta requisición.';
  end if;
  if v_estado = 'cancelada' then raise exception 'La requisición ya está cancelada.'; end if;
  if v_motivo is null then raise exception 'Escribe por qué se cancela.'; end if;

  v_res := public.fn_requisicion_linea_cancelar_aplicar(p_linea_id, v_motivo);
  if v_res = 'ya_cancelada' then raise exception 'La partida ya estaba cancelada.'; end if;
  if v_res = 'sin_pendiente' then
    raise exception 'Esta partida ya está completa (comprada o recibida); no queda nada por cancelar.';
  end if;

  select count(*) into v_activas from public.requisicion_lineas
   where requisicion_id = v_req and cancelada_en is null;
  if v_activas = 0 then
    update public.requisiciones
       set estado = 'cancelada', cancelada_en = now(), cancelada_por = auth.uid(),
           cancelada_por_nombre = (select nombre from public.profiles where id = auth.uid()),
           cancelada_motivo = v_motivo
     where id = v_req;
    perform public.fn_requisicion_avisar_cancelacion(v_req, 'cancelada · ' || v_motivo);
    return 'requisicion_cancelada';
  end if;
  perform public.fn_requisicion_recalcular_entrega(v_req, 'Partida cancelada');
  perform public.fn_requisicion_avisar_cancelacion(v_req,
    case v_res when 'cancelada' then 'partida cancelada' else 'se canceló lo que faltaba de una partida' end
    || ' (' || left(coalesce(v_desc, ''), 60) || ') · ' || v_motivo);
  return v_res;
end
$fn$;
grant execute on function public.fn_requisicion_linea_cancelar(uuid, text) to authenticated;

-- Cancela la requisición completa: cada partida completa o lo que le falta.
create or replace function public.fn_requisicion_cancelar(p_requisicion_id uuid, p_motivo text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_estado text;
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
  l record;
  v_res text;
  n_cancel integer := 0;
  n_recorte integer := 0;
  n_completas integer := 0;
  v_activas integer;
begin
  select estado into v_estado from public.requisiciones where id = p_requisicion_id;
  if v_estado is null then raise exception 'La requisición no existe.'; end if;
  if not public.fn_requisicion_puede_cancelar(p_requisicion_id) then
    raise exception 'No puedes cancelar esta requisición.';
  end if;
  if v_estado = 'cancelada' then raise exception 'La requisición ya está cancelada.'; end if;
  if v_motivo is null then raise exception 'Escribe por qué se cancela.'; end if;

  for l in select id from public.requisicion_lineas where requisicion_id = p_requisicion_id and cancelada_en is null loop
    v_res := public.fn_requisicion_linea_cancelar_aplicar(l.id, v_motivo);
    if v_res = 'cancelada' then n_cancel := n_cancel + 1;
    elsif v_res = 'recortada' then n_recorte := n_recorte + 1;
    elsif v_res = 'sin_pendiente' then n_completas := n_completas + 1;
    end if;
  end loop;

  select count(*) into v_activas from public.requisicion_lineas
   where requisicion_id = p_requisicion_id and cancelada_en is null;
  if v_activas = 0 then
    update public.requisiciones
       set estado = 'cancelada', cancelada_en = now(), cancelada_por = auth.uid(),
           cancelada_por_nombre = (select nombre from public.profiles where id = auth.uid()),
           cancelada_motivo = v_motivo
     where id = p_requisicion_id;
    perform public.fn_requisicion_avisar_cancelacion(p_requisicion_id, 'cancelada · ' || v_motivo);
  else
    if n_cancel + n_recorte = 0 then
      raise exception 'Todo lo de esta requisición ya está comprado o recibido; no queda nada por cancelar.';
    end if;
    perform public.fn_requisicion_recalcular_entrega(p_requisicion_id, 'Se canceló lo pendiente');
    perform public.fn_requisicion_avisar_cancelacion(p_requisicion_id,
      'se canceló lo pendiente (lo ya comprado o recibido sigue) · ' || v_motivo);
  end if;
  return jsonb_build_object('canceladas', n_cancel, 'recortadas', n_recorte, 'completas', n_completas,
                            'requisicion_cancelada', v_activas = 0);
end
$fn$;
grant execute on function public.fn_requisicion_cancelar(uuid, text) to authenticated;

-- Reactivar una partida cancelada completa.
create or replace function public.fn_requisicion_linea_reactivar(p_linea_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_req uuid;
  v_estado text;
begin
  select rl.requisicion_id, q.estado into v_req, v_estado
  from public.requisicion_lineas rl join public.requisiciones q on q.id = rl.requisicion_id
  where rl.id = p_linea_id and rl.cancelada_en is not null;
  if v_req is null then raise exception 'La partida no está cancelada.'; end if;
  if not public.fn_requisicion_puede_cancelar(v_req) then
    raise exception 'No puedes reactivar partidas de esta requisición.';
  end if;
  if v_estado = 'cancelada' then raise exception 'Reactiva primero la requisición.'; end if;
  update public.requisicion_lineas
     set cancelada_en = null, cancelada_por = null, cancelada_por_nombre = null, cancelada_motivo = null,
         cantidad_cancelada = 0
   where id = p_linea_id;
  perform public.fn_requisicion_recalcular_entrega(v_req, 'Partida reactivada');
end
$fn$;
grant execute on function public.fn_requisicion_linea_reactivar(uuid) to authenticated;

-- Reactivar una requisición cancelada (con las partidas que se cancelaron con ella).
create or replace function public.fn_requisicion_reactivar(p_requisicion_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $fn$
declare
  r record;
begin
  select id, estado, cancelada_en into r from public.requisiciones where id = p_requisicion_id;
  if r.id is null or r.estado <> 'cancelada' then raise exception 'La requisición no está cancelada.'; end if;
  if not ((select public.auth_rol_definer()) = any (array['admin', 'corporativo']::app_rol[])
          or ((select public.auth_rol_definer()) = any (array['direccion', 'empresa']::app_rol[])
              and exists (select 1 from public.requisiciones q where q.id = p_requisicion_id
                          and q.empresa_id = any ((select public.auth_empresas_alcance())::uuid[])))) then
    raise exception 'Solo dirección, la empresa o administración reactivan una requisición.';
  end if;
  update public.requisicion_lineas
     set cancelada_en = null, cancelada_por = null, cancelada_por_nombre = null, cancelada_motivo = null,
         cantidad_cancelada = 0
   where requisicion_id = p_requisicion_id
     and cancelada_en is not null
     and (r.cancelada_en is null or cancelada_en >= r.cancelada_en - interval '5 seconds');
  update public.requisiciones
     set estado = 'enviada', cancelada_en = null, cancelada_por = null, cancelada_por_nombre = null, cancelada_motivo = null
   where id = p_requisicion_id;
  perform public.fn_requisicion_recalcular_entrega(p_requisicion_id, 'Requisición reactivada');
end
$fn$;
grant execute on function public.fn_requisicion_reactivar(uuid) to authenticated;

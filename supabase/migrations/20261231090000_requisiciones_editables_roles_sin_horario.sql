-- "new row violates row-level security policy for table requisicion_lineas"
-- (31-dic-2026, Jorge Esperón, rol empresa). El horario para pedir no aplica a
-- empresa, almacén, RH, dirección, admin ni corporativo
-- (fn_requisiciones_horario_aplica): su requisición nace 'enviada' fuera de
-- horario. Pero auth_requisiciones_editables y
-- fn_requisicion_editable_por_solicitante sí exigían el horario abierto, así
-- que la requisición se creaba y sus renglones se rechazaban (quedaba vacía).
-- Ahora el horario solo cuenta para los roles a los que aplica.
-- Ya aplicado en producción como requisiciones_editables_roles_sin_horario.

create or replace function public.auth_requisiciones_editables()
 returns uuid[]
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select coalesce(array_agg(r.id), '{}'::uuid[])
  from public.requisiciones r
  join public.empresas e on e.id = r.empresa_id
  where r.empresa_id = any ((select public.auth_empresas_organizacion())::uuid[])
    and ((select public.auth_rol_definer()) = any (array['admin', 'corporativo']::app_rol[])
         or (r.solicitado_por = (select auth.uid()) and r.estado in ('enviada', 'por_autorizar') and r.etapa = 'solicitada'
             and (r.created_at at time zone 'America/Mexico_City')::date = (now() at time zone 'America/Mexico_City')::date
             and (r.estado = 'por_autorizar'
                  or not public.fn_requisiciones_horario_aplica((select public.auth_rol_definer())::text)
                  or public.fn_requisiciones_horario_abierto(e.grupo_id, now()))))
$function$;

create or replace function public.fn_requisicion_editable_por_solicitante(p_requisicion_id uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select exists (
    select 1 from public.requisiciones r
    join public.empresas e on e.id = r.empresa_id
    where r.id = p_requisicion_id
      and r.solicitado_por = auth.uid()
      and r.estado in ('enviada', 'por_autorizar')
      and r.etapa = 'solicitada'
      and (r.created_at at time zone 'America/Mexico_City')::date = (now() at time zone 'America/Mexico_City')::date
      and (r.estado = 'por_autorizar'
           or not public.fn_requisiciones_horario_aplica(public.auth_rol_definer()::text)
           or public.fn_requisiciones_horario_abierto(e.grupo_id, now())))
$function$;

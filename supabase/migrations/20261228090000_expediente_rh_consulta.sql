-- Consulta del expediente de los trabajadores para el área contable
-- (28-dic-2026, Mario: "el área contable y Paola Ramírez pueden tener acceso
-- al expediente como consulta de los trabajadores"). Permiso por persona
-- 'rh_consulta' (no es rol: no cambia lo que ya ven): solo LECTURA de la
-- ficha (personal), los documentos del expediente (y sus archivos, que la edge
-- rh-documentos firma con la RLS de quien pide), contratos, credenciales de
-- clientes y tipos de documento, de su organización (la frontera restrictiva
-- de cada tabla sigue aplicando). No sube, no edita, no verifica.
-- Sembrado: Belén Vergara (contador general), Allison Salgado (auxiliar de
-- contabilidad) y Paola Catalina Ramírez Robles (auxiliar de nóminas).

alter table public.permisos_modulo drop constraint if exists permisos_modulo_modulo_check;
alter table public.permisos_modulo add constraint permisos_modulo_modulo_check
  check (modulo = any (array['inventario', 'produccion', 'precios', 'requisiciones', 'tareas', 'proyectos', 'bbva',
    'comedor', 'legal', 'checador', 'contabilidad', 'tesoreria', 'punto_venta', 'compras', 'cotizador', 'herramienta',
    'cumplimiento', 'caja', 'logistica', 'rh', 'seguridad', 'monitoreo', 'pu_autoriza', 'rh_sueldos', 'fusion_proyectos',
    'rh_consulta']));

create or replace function public.auth_consulta_expedientes()
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.permisos_modulo pm
    join public.profiles p on p.id = pm.profile_id
    where pm.profile_id = auth.uid() and pm.modulo = 'rh_consulta'
      and p.activo and not coalesce(p.espectador, false) and p.rol <> 'pendiente')
$$;
revoke all on function public.auth_consulta_expedientes() from public, anon;
grant execute on function public.auth_consulta_expedientes() to authenticated;

create policy personal_select_consulta on public.personal
  for select to authenticated using ((select public.auth_consulta_expedientes()));
create policy documentos_personal_select_consulta on public.documentos_personal
  for select to authenticated using ((select public.auth_consulta_expedientes()));
create policy tipos_documento_personal_select_consulta on public.tipos_documento_personal
  for select to authenticated using ((select public.auth_consulta_expedientes()));
create policy contrataciones_select_consulta on public.contrataciones
  for select to authenticated using ((select public.auth_consulta_expedientes()));
create policy personal_credenciales_cliente_select_consulta on public.personal_credenciales_cliente
  for select to authenticated using ((select public.auth_consulta_expedientes()));

insert into public.permisos_modulo (profile_id, modulo)
select p.id, 'rh_consulta' from public.profiles p
 where p.activo and p.nombre in ('Belen Vergara Mata', 'Allison Aneth Salgado Carreto', 'Paola Catalina Ramirez Robles')
   and p.rol <> 'pendiente'
on conflict do nothing;

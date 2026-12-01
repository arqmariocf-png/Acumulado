-- Credenciales de clientes por trabajador (1-dic-2026, Mario con RH: "en caso
-- de que tengan credenciales para los clientes con su vencimiento"). Gafetes
-- o accesos que da el cliente (VW, Audi, BBVA…) a cada persona, con folio y
-- fecha de vencimiento; el semáforo lo calcula la pantalla.
-- Ve y captura RH (rol rh o permiso rh) y admin, como el expediente; la
-- persona ve las suyas.
-- (Ya aplicado en producción como credenciales_cliente_personal.)

create table if not exists public.personal_credenciales_cliente (
  id uuid primary key default gen_random_uuid(),
  grupo_id uuid not null references public.grupos(id),
  personal_id uuid not null references public.personal(id) on delete cascade,
  cliente text not null check (length(trim(cliente)) > 0),
  tipo text not null default 'Credencial de acceso',
  folio text,
  emitida date,
  vence date,
  notas text,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (vence is null or emitida is null or vence >= emitida)
);

create index if not exists personal_credenciales_cliente_personal_idx on public.personal_credenciales_cliente (personal_id);
create index if not exists personal_credenciales_cliente_grupo_idx on public.personal_credenciales_cliente (grupo_id);
create index if not exists personal_credenciales_cliente_vence_idx on public.personal_credenciales_cliente (vence);
create index if not exists personal_credenciales_cliente_created_by_idx on public.personal_credenciales_cliente (created_by);

-- El grupo sale de la persona (nadie lo captura).
create or replace function public.personal_credenciales_cliente_antes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.grupo_id := (select grupo_id from public.personal where id = new.personal_id);
  new.cliente := trim(new.cliente);
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.personal_credenciales_cliente_antes() from public, anon, authenticated;

create trigger personal_credenciales_cliente_antes
  before insert or update on public.personal_credenciales_cliente
  for each row execute function public.personal_credenciales_cliente_antes();

alter table public.personal_credenciales_cliente enable row level security;

create policy frontera_organizacion on public.personal_credenciales_cliente as restrictive for all
  using (grupo_id = any ((select public.auth_grupos_alcance())::uuid[]))
  with check (grupo_id = any ((select public.auth_grupos_alcance())::uuid[]));

create policy espectador_sin_datos on public.personal_credenciales_cliente as restrictive for select to authenticated
  using (not (select public.auth_es_espectador()));

create policy director_general on public.personal_credenciales_cliente for all to authenticated
  using ((select public.auth_admin_global_definer()))
  with check ((select public.auth_admin_global_definer()));

create policy personal_credenciales_cliente_select on public.personal_credenciales_cliente for select to authenticated
  using (
    (select public.auth_rol_rh_definer()) = any (array['rh'::app_rol, 'admin'::app_rol])
    and ((select public.auth_admin_global_definer()) or 'rh' = any ((select public.auth_modulos_habilitados())::text[]))
  );

create policy personal_credenciales_cliente_select_propio on public.personal_credenciales_cliente for select to authenticated
  using (personal_id in (select p.id from public.personal p where p.profile_id = auth.uid()));

create policy personal_credenciales_cliente_insert on public.personal_credenciales_cliente for insert to authenticated
  with check (
    (select public.auth_rol_rh_definer()) = any (array['rh'::app_rol, 'admin'::app_rol])
    and (select public.auth_suscripcion_permite_escribir_definer())
    and ((select public.auth_admin_global_definer()) or 'rh' = any ((select public.auth_modulos_habilitados())::text[]))
  );

create policy personal_credenciales_cliente_update on public.personal_credenciales_cliente for update to authenticated
  using (
    (select public.auth_rol_rh_definer()) = any (array['rh'::app_rol, 'admin'::app_rol])
    and (select public.auth_suscripcion_permite_escribir_definer())
    and ((select public.auth_admin_global_definer()) or 'rh' = any ((select public.auth_modulos_habilitados())::text[]))
  )
  with check (
    (select public.auth_rol_rh_definer()) = any (array['rh'::app_rol, 'admin'::app_rol])
    and (select public.auth_suscripcion_permite_escribir_definer())
    and ((select public.auth_admin_global_definer()) or 'rh' = any ((select public.auth_modulos_habilitados())::text[]))
  );

create policy personal_credenciales_cliente_delete on public.personal_credenciales_cliente for delete to authenticated
  using (
    (select public.auth_rol_rh_definer()) = any (array['rh'::app_rol, 'admin'::app_rol])
    and (select public.auth_suscripcion_permite_escribir_definer())
    and ((select public.auth_admin_global_definer()) or 'rh' = any ((select public.auth_modulos_habilitados())::text[]))
  );

create trigger solo_consulta before insert or update or delete on public.personal_credenciales_cliente
  for each statement execute function public.bloquear_solo_consulta();

grant select, insert, update, delete on public.personal_credenciales_cliente to authenticated;

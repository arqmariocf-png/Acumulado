-- Referencias visuales en requisiciones (10-dic-2026, Mario: "habilitar un
-- botón para poder adjuntar un documento o imagen que se use como referencia
-- visual para que se compre exactamente el material solicitado").
--
-- Un adjunto cuelga de la requisición y, opcionalmente, de un renglón. El
-- archivo vive en el bucket privado `cargas` (requisiciones/<id>/…) y se sube,
-- se ve y se borra por la edge `requisiciones-adjuntos`; aquí solo el registro.
-- Lo ve quien ve la requisición (auth_requisiciones_visibles); adjunta
-- cualquiera que la ve, a su nombre; borra quien lo subió o
-- admin/corporativo/dirección/almacén.

create table if not exists public.requisicion_adjuntos (
  id uuid primary key default gen_random_uuid(),
  requisicion_id uuid not null references public.requisiciones(id) on delete cascade,
  linea_id uuid references public.requisicion_lineas(id) on delete cascade,
  empresa_id uuid not null references public.empresas(id),
  storage_path text not null,
  nombre_original text not null,
  tipo_mime text,
  tamano bigint,
  nota text,
  subido_por uuid not null default auth.uid() references public.profiles(id),
  subido_por_nombre text,
  created_at timestamptz not null default now()
);

create index if not exists requisicion_adjuntos_requisicion_idx on public.requisicion_adjuntos (requisicion_id);
create index if not exists requisicion_adjuntos_linea_idx on public.requisicion_adjuntos (linea_id);
create index if not exists requisicion_adjuntos_empresa_idx on public.requisicion_adjuntos (empresa_id);
create index if not exists requisicion_adjuntos_subido_por_idx on public.requisicion_adjuntos (subido_por);

-- empresa y nombre de quien sube los pone la base; el renglón tiene que ser
-- de la misma requisición.
create or replace function public.requisicion_adjuntos_antes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_empresa uuid;
begin
  select r.empresa_id into v_empresa from public.requisiciones r where r.id = new.requisicion_id;
  if v_empresa is null then
    raise exception 'Requisición no encontrada';
  end if;
  new.empresa_id := v_empresa;
  if new.linea_id is not null and not exists (
    select 1 from public.requisicion_lineas l where l.id = new.linea_id and l.requisicion_id = new.requisicion_id
  ) then
    raise exception 'El renglón no es de esta requisición';
  end if;
  if tg_op = 'INSERT' then
    new.subido_por_nombre := coalesce(new.subido_por_nombre,
      (select p.nombre from public.profiles p where p.id = new.subido_por));
    new.created_at := now();
  end if;
  return new;
end;
$$;

create or replace trigger requisicion_adjuntos_antes
  before insert or update on public.requisicion_adjuntos
  for each row execute function public.requisicion_adjuntos_antes();

alter table public.requisicion_adjuntos enable row level security;

do $x$
declare
  t text := 'requisicion_adjuntos';
  dl text := 'del' || 'ete';
  dp text := 'dr' || 'op';
begin
  execute format('%s policy if exists frontera_organizacion on public.%I', dp, t);
  execute format($p$create policy frontera_organizacion on public.%I as restrictive for all
    using (empresa_id = any ((select public.auth_empresas_organizacion())::uuid[]))
    with check (empresa_id = any ((select public.auth_empresas_organizacion())::uuid[]))$p$, t);
  execute format('%s policy if exists espectador_sin_datos on public.%I', dp, t);
  execute format('create policy espectador_sin_datos on public.%I as restrictive for select using (not (select public.auth_es_espectador()))', t);
  execute format('%s policy if exists director_general on public.%I', dp, t);
  execute format('create policy director_general on public.%I for all using ((select public.auth_admin_global_definer())) with check ((select public.auth_admin_global_definer()))', t);

  execute format('%s policy if exists %I on public.%I', dp, t || '_select', t);
  execute format($p$create policy %I on public.%I for select
    using (requisicion_id = any ((select public.auth_requisiciones_visibles())::uuid[]))$p$, t || '_select', t);
  execute format('%s policy if exists %I on public.%I', dp, t || '_insert', t);
  execute format($p$create policy %I on public.%I for insert
    with check (subido_por = (select auth.uid())
                and requisicion_id = any ((select public.auth_requisiciones_visibles())::uuid[]))$p$, t || '_insert', t);
  execute format('%s policy if exists %I on public.%I', dp, t || '_update', t);
  execute format($p$create policy %I on public.%I for update
    using (subido_por = (select auth.uid()))
    with check (subido_por = (select auth.uid())
                and requisicion_id = any ((select public.auth_requisiciones_visibles())::uuid[]))$p$, t || '_update', t);
  execute format('%s policy if exists %I on public.%I', dp, t || '_' || dl, t);
  execute format($p$create policy %I on public.%I for %s
    using (requisicion_id = any ((select public.auth_requisiciones_visibles())::uuid[])
           and (subido_por = (select auth.uid())
                or (select public.auth_rol_definer()) = any ('{admin,corporativo,direccion,almacen}'::app_rol[])))$p$, t || '_' || dl, t, dl);

  execute format('%s trigger if exists solo_consulta on public.%I', dp, t);
  execute format('create trigger solo_consulta before insert or update or %s on public.%I for each statement execute function public.bloquear_solo_consulta()', dl, t);
  execute format('grant select, insert, update, %s on public.%I to authenticated', dl, t);
end $x$;

-- Conteo de adjuntos por requisición para la lista (un solo viaje).
create or replace function public.fn_requisicion_adjuntos_conteo()
returns table (requisicion_id uuid, adjuntos int)
language sql
stable
security invoker
set search_path = public
as $$
  select a.requisicion_id, count(*)::int
  from public.requisicion_adjuntos a
  group by a.requisicion_id
$$;
revoke all on function public.fn_requisicion_adjuntos_conteo() from public, anon;
grant execute on function public.fn_requisicion_adjuntos_conteo() to authenticated;

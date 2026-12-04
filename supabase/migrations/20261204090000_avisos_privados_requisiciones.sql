-- Aviso privado de requisiciones nuevas (4-dic-2026, Mario: "avísame cuando
-- entren requisiciones para irlas revisando en modo oculto"). Push solo a
-- quien esté en avisos_privados (Mario); nadie más lo ve: la tabla solo la lee
-- el director general y la pantalla no la muestra. Constraint trigger diferido
-- (como comedor_pedidos_aviso): corre al confirmar, cuando ya están los
-- renglones de la requisición.

create table if not exists public.avisos_privados (
  id uuid primary key default gen_random_uuid(),
  grupo_id uuid not null references public.grupos (id),
  evento text not null check (evento in ('requisicion_nueva')),
  profile_id uuid not null references public.profiles (id),
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  unique (grupo_id, evento, profile_id)
);
create index if not exists avisos_privados_profile_idx on public.avisos_privados (profile_id);

alter table public.avisos_privados enable row level security;

do $x$ begin
  create policy frontera_organizacion on public.avisos_privados as restrictive for all
    using (grupo_id = any ((select public.auth_grupos_alcance())::uuid[]))
    with check (grupo_id = any ((select public.auth_grupos_alcance())::uuid[]));
  create policy espectador_sin_datos on public.avisos_privados as restrictive for select to authenticated
    using (not (select public.auth_es_espectador()));
  create policy director_general on public.avisos_privados for all to authenticated
    using ((select public.auth_admin_global_definer()))
    with check ((select public.auth_admin_global_definer()));
  create trigger solo_consulta before insert or update or delete on public.avisos_privados
    for each statement execute function public.bloquear_solo_consulta();
exception when duplicate_object then null;
end $x$;

grant select, insert, update, delete on public.avisos_privados to authenticated;

create or replace function public.requisiciones_aviso_privado()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_grupo uuid;
  v_destinos uuid[];
  v_obra text;
  v_empresa text;
  v_n int;
  v_lista text;
begin
  select e.grupo_id, e.codigo into v_grupo, v_empresa from public.empresas e where e.id = new.empresa_id;
  select array_agg(a.profile_id) into v_destinos
    from public.avisos_privados a
   where a.grupo_id = v_grupo and a.evento = 'requisicion_nueva' and a.activo
     and a.profile_id is distinct from new.solicitado_por;
  if v_destinos is null then
    return null;
  end if;
  select p.nombre into v_obra from public.proyectos p where p.id = new.proyecto_id;
  select count(*), string_agg(t.txt, ', ' order by t.creado)
    into v_n, v_lista
    from (
      select l.created_at as creado,
             trim(to_char(l.cantidad_solicitada, 'FM999999990.##') || ' ' || coalesce(l.unidad_medida, '') || ' '
                  || coalesce(nullif(btrim(l.descripcion), ''), pr.nombre, 'renglón')) as txt
        from public.requisicion_lineas l
        left join public.productos pr on pr.id = l.concepto_id
       where l.requisicion_id = new.id
       order by l.created_at
    ) t;
  perform public.fn_push_aviso(
    v_destinos,
    'Requisición nueva #' || coalesce(new.folio::text, '') || ' · ' || coalesce(v_empresa, ''),
    concat_ws(' · ',
      coalesce(new.solicitante_nombre, 'Alguien'),
      coalesce(v_obra, 'sin obra'),
      v_n || ' renglón' || case when v_n = 1 then '' else 'es' end,
      left(v_lista, 160)),
    '/requisiciones?abrir=' || new.id);
  return null;
end;
$$;
revoke all on function public.requisiciones_aviso_privado() from public, anon, authenticated;

do $x$ begin
  create constraint trigger requisiciones_aviso_privado
    after insert on public.requisiciones
    deferrable initially deferred
    for each row execute function public.requisiciones_aviso_privado();
exception when duplicate_object then null;
end $x$;

-- Mario (director general de LOMA) recibe el aviso.
insert into public.avisos_privados (grupo_id, evento, profile_id)
select g.id, 'requisicion_nueva', p.id
  from public.grupos g
  join public.profiles p on p.grupo_id = g.id and p.rol = 'admin' and p.activo
 where g.codigo = 'LOMA'
on conflict do nothing;

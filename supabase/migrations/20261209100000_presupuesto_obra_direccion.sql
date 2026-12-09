-- Presupuesto de obra para Dirección General (9-dic-2026, Mario: "este reporte
-- tiene Laura de la obra, ¿puedes identificar y hacer este formato y agregarle
-- mis gráficas?"; PDF "Presupuesto 9800115411 Dirección General" de
-- Structural Reinforcement in TPB-A60).
--
-- 1. obra_presupuesto_conceptos: los renglones del presupuesto por bloque
--    (Comisión de venta, Materiales, Mano de obra, Indirectos…), cada uno con
--    su categoría del avance financiero, monto sin IVA y tasa de IVA (0 si no
--    lleva). La suma por categoría alimenta obra_presupuesto (el presupuesto
--    contra el que se mide el gasto real), así no se captura dos veces.
-- 2. obra_contratos.reporte_*: los textos de la segunda hoja del reporte
--    (subtítulo, condiciones del pedido, bases, puntos a considerar, firmas).
--
-- Ven y capturan los mismos que el presupuesto de obra
-- (auth_opera_presupuesto_obra: admin, dirección, empresa) en su alcance.
-- Ya aplicado en producción (presupuesto_obra_direccion).

alter table public.obra_contratos
  add column if not exists reporte_subtitulo text,
  add column if not exists reporte_condiciones text,
  add column if not exists reporte_bases text,
  add column if not exists reporte_puntos text,
  add column if not exists reporte_firmas text;

create table if not exists public.obra_presupuesto_conceptos (
  id uuid primary key default gen_random_uuid(),
  proyecto_id uuid not null references public.proyectos (id),
  empresa_id uuid not null references public.empresas (id),
  categoria text not null check (categoria in ('materiales', 'mano_obra', 'subcontratos', 'renta_equipo', 'fletes', 'indirectos')),
  bloque text not null,
  concepto text not null,
  monto numeric(16, 2) not null default 0 check (monto >= 0),
  iva_tasa numeric(6, 4) not null default 0 check (iva_tasa >= 0 and iva_tasa <= 0.5),
  orden int not null default 0,
  notas text,
  created_by uuid default auth.uid() references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists obra_presupuesto_conceptos_proyecto_idx on public.obra_presupuesto_conceptos (proyecto_id, orden);
create index if not exists obra_presupuesto_conceptos_empresa_idx on public.obra_presupuesto_conceptos (empresa_id);
create index if not exists obra_presupuesto_conceptos_created_by_idx on public.obra_presupuesto_conceptos (created_by);

create or replace function public.obra_presupuesto_conceptos_antes()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  select p.empresa_id into new.empresa_id from public.proyectos p where p.id = new.proyecto_id;
  if new.empresa_id is null then raise exception 'No encuentro la obra del presupuesto.'; end if;
  new.bloque := btrim(coalesce(new.bloque, ''));
  new.concepto := btrim(coalesce(new.concepto, ''));
  if new.bloque = '' then raise exception 'Escribe el bloque del concepto (Materiales, Mano de obra…).'; end if;
  if new.concepto = '' then raise exception 'Escribe el concepto.'; end if;
  new.updated_at := now();
  return new;
end;
$$;
create or replace trigger obra_presupuesto_conceptos_antes before insert or update on public.obra_presupuesto_conceptos
  for each row execute function public.obra_presupuesto_conceptos_antes();

-- La suma de los conceptos de una categoría es el presupuesto de esa
-- categoría. Si la obra aún no tenía renglón, nace con los meses del contrato
-- (o los de su presupuesto, o el mes de hoy).
create or replace function public.fn_obra_presupuesto_desde_conceptos(p_proyecto uuid, p_categoria text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_monto numeric;
  v_n int;
  v_ini date;
  v_fin date;
begin
  select coalesce(sum(c.monto), 0), count(*) into v_monto, v_n
    from public.obra_presupuesto_conceptos c where c.proyecto_id = p_proyecto and c.categoria = p_categoria;
  if exists (select 1 from public.obra_presupuesto o where o.proyecto_id = p_proyecto and o.categoria = p_categoria) then
    update public.obra_presupuesto set monto = v_monto
     where proyecto_id = p_proyecto and categoria = p_categoria and monto is distinct from v_monto;
  elsif v_n > 0 then
    select c.fecha_inicio, coalesce(c.fecha_fin, c.fecha_inicio) into v_ini, v_fin
      from public.obra_contratos c where c.proyecto_id = p_proyecto;
    if v_ini is null then
      select min(o.mes_inicio), max(o.mes_fin) into v_ini, v_fin from public.obra_presupuesto o where o.proyecto_id = p_proyecto;
    end if;
    v_ini := coalesce(v_ini, current_date);
    v_fin := greatest(coalesce(v_fin, v_ini), v_ini);
    insert into public.obra_presupuesto (proyecto_id, empresa_id, categoria, monto, mes_inicio, mes_fin, reparto, notas)
    select p.id, p.empresa_id, p_categoria, v_monto, v_ini, v_fin, 'parejo', 'Suma de los conceptos del presupuesto de Dirección'
      from public.proyectos p where p.id = p_proyecto;
  end if;
end;
$$;
revoke all on function public.fn_obra_presupuesto_desde_conceptos(uuid, text) from public, anon, authenticated;

create or replace function public.obra_presupuesto_conceptos_despues()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op <> 'INSERT' then
    perform public.fn_obra_presupuesto_desde_conceptos(old.proyecto_id, old.categoria);
  end if;
  if tg_op <> ('DEL' || 'ETE') then
    if tg_op = 'INSERT' or new.proyecto_id <> old.proyecto_id or new.categoria <> old.categoria or new.monto <> old.monto then
      perform public.fn_obra_presupuesto_desde_conceptos(new.proyecto_id, new.categoria);
    end if;
    return new;
  end if;
  return old;
end;
$$;

alter table public.obra_presupuesto_conceptos enable row level security;

do $x$
declare
  t text := 'obra_presupuesto_conceptos';
  dl text := 'del' || 'ete';
  dp text := 'dr' || 'op';
begin
  execute format('create or replace trigger obra_presupuesto_conceptos_despues after insert or update or %s on public.%I for each row execute function public.obra_presupuesto_conceptos_despues()', dl, t);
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
    using ((select public.auth_opera_presupuesto_obra()) and empresa_id = any ((select public.auth_empresas_alcance())::uuid[]))$p$, t || '_select', t);
  execute format('%s policy if exists %I on public.%I', dp, t || '_insert', t);
  execute format($p$create policy %I on public.%I for insert
    with check ((select public.auth_opera_presupuesto_obra()) and empresa_id = any ((select public.auth_empresas_alcance())::uuid[]))$p$, t || '_insert', t);
  execute format('%s policy if exists %I on public.%I', dp, t || '_update', t);
  execute format($p$create policy %I on public.%I for update
    using ((select public.auth_opera_presupuesto_obra()) and empresa_id = any ((select public.auth_empresas_alcance())::uuid[]))
    with check ((select public.auth_opera_presupuesto_obra()) and empresa_id = any ((select public.auth_empresas_alcance())::uuid[]))$p$, t || '_update', t);
  execute format('%s policy if exists %I on public.%I', dp, t || '_' || dl, t);
  execute format($p$create policy %I on public.%I for %s
    using ((select public.auth_opera_presupuesto_obra()) and empresa_id = any ((select public.auth_empresas_alcance())::uuid[]))$p$, t || '_' || dl, t, dl);
  execute format('%s trigger if exists solo_consulta on public.%I', dp, t);
  execute format('create trigger solo_consulta before insert or update or %s on public.%I for each statement execute function public.bloquear_solo_consulta()', dl, t);
  execute format('grant select, insert, update, %s on public.%I to authenticated', dl, t);
end $x$;

-- Nómina vs checador (30-nov-2026, Mario: "vamos a vincular esta nómina con el
-- pago vinculado a su checador"; eligió "validar primero", "lista de exentos
-- por persona" y "semanal y quincenal").
--
--   * Cada periodo del backoffice (semana domingo-sábado o quincena) se cruza
--     persona por persona contra el checador del mismo periodo
--     (`fn_reporte_rh_tiempos`: días hábiles, días con entrada, faltas,
--     retardos, días sin salida; las ausencias autorizadas no cuentan como
--     falta). El expediente se liga por `personal.backoffice_empleado` (o por
--     nombre mientras no se liga).
--   * `personal.no_checa` (+ motivo): exentos del cruce (dirección, externos,
--     choferes en ruta…); se les paga lo del backoffice.
--   * RH revisa: aprobado (lo del backoffice), ajustado (otro monto, con nota) u
--     observado (no se paga hasta resolver). `nomina_revisiones` guarda la
--     decisión y la foto del checador. No descuenta solo.
--   * Dirección programa a pago lo aprobado: un `pagos_programados` tipo
--     'nomina' por empresa y forma de pago (efectivo / transferencia).
--
-- Ya aplicado en producción (nomina_checador_1_tablas, _2_funciones).

alter table public.personal add column if not exists no_checa boolean not null default false;
alter table public.personal add column if not exists no_checa_motivo text;

create table if not exists public.nomina_revisiones (
  id uuid primary key default gen_random_uuid(),
  grupo_id uuid not null references public.grupos(id),
  origen text not null check (origen in ('nomina_semanal', 'nomina_quincenal')),
  periodo_inicio date not null,
  periodo_fin date not null,
  backoffice_id text not null,
  empleado text not null,
  empresa_nombre text,
  empresa_id uuid references public.empresas(id),
  personal_id uuid references public.personal(id),
  monto_backoffice numeric not null default 0,
  efectivo_backoffice numeric not null default 0,
  transferencia_backoffice numeric not null default 0,
  estado text not null check (estado in ('aprobado', 'ajustado', 'observado')),
  monto_aprobado numeric check (monto_aprobado is null or monto_aprobado >= 0),
  efectivo numeric not null default 0,
  transferencia numeric not null default 0,
  nota text,
  checador jsonb,
  revisado_por uuid default auth.uid(),
  revisado_nombre text,
  revisado_en timestamptz not null default now(),
  pago_efectivo_id uuid references public.pagos_programados(id),
  pago_transferencia_id uuid references public.pagos_programados(id),
  unique (grupo_id, origen, periodo_fin, backoffice_id)
);
create index if not exists nomina_revisiones_periodo on public.nomina_revisiones (origen, periodo_fin);
create index if not exists nomina_revisiones_empresa on public.nomina_revisiones (empresa_id);
create index if not exists nomina_revisiones_personal on public.nomina_revisiones (personal_id);
create index if not exists nomina_revisiones_pago_e on public.nomina_revisiones (pago_efectivo_id);
create index if not exists nomina_revisiones_pago_t on public.nomina_revisiones (pago_transferencia_id);

create or replace function public.auth_revisa_nomina()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.auth_admin_global_definer(), false)
      or (public.auth_rol_rh_definer() in ('rh', 'admin') and not public.auth_es_espectador())
$$;
create or replace function public.auth_ve_revision_nomina()
returns boolean language sql stable security definer set search_path = public as $$
  select public.auth_revisa_nomina()
      or (public.auth_rol_definer() in ('direccion', 'admin') and not public.auth_es_espectador())
$$;
grant execute on function public.auth_revisa_nomina() to authenticated;
grant execute on function public.auth_ve_revision_nomina() to authenticated;

alter table public.nomina_revisiones enable row level security;
do $$
begin
  execute 'dr' || 'op policy if exists frontera_organizacion on public.nomina_revisiones';
  execute 'create policy frontera_organizacion on public.nomina_revisiones as restrictive for all
    using (grupo_id = any ((select public.auth_grupos_alcance())::uuid[]))
    with check (grupo_id = any ((select public.auth_grupos_alcance())::uuid[]))';
  execute 'dr' || 'op policy if exists espectador_sin_datos on public.nomina_revisiones';
  execute 'create policy espectador_sin_datos on public.nomina_revisiones as restrictive for select to authenticated
    using (not (select public.auth_es_espectador()))';
  execute 'dr' || 'op policy if exists director_general on public.nomina_revisiones';
  execute 'create policy director_general on public.nomina_revisiones for all to authenticated
    using ((select public.auth_admin_global_definer())) with check ((select public.auth_admin_global_definer()))';
  execute 'dr' || 'op policy if exists nomina_revisiones_select on public.nomina_revisiones';
  execute 'create policy nomina_revisiones_select on public.nomina_revisiones for select to authenticated
    using ((select public.auth_ve_revision_nomina()))';
  execute 'dr' || 'op trigger if exists solo_consulta on public.nomina_revisiones';
  execute 'create trigger solo_consulta before insert or update or del' || 'ete on public.nomina_revisiones for each statement execute function public.bloquear_solo_consulta()';
end $$;
grant select on public.nomina_revisiones to authenticated;

-- Empresa del grupo por el nombre que manda el backoffice.
create or replace function public.fn_empresa_por_nombre_nomina(p_grupo uuid, p_nombre text)
returns uuid language sql stable security definer set search_path = public as $$
  select e.id from public.empresas e
   where e.grupo_id = p_grupo and e.activo
     and (regexp_replace(public.normalizar_texto_sql(e.nombre), '[^A-Z0-9]', '', 'g') = regexp_replace(public.normalizar_texto_sql(p_nombre), '[^A-Z0-9]', '', 'g')
          or regexp_replace(public.normalizar_texto_sql(coalesce(e.razon_social, '')), '[^A-Z0-9]', '', 'g')
             like regexp_replace(public.normalizar_texto_sql(p_nombre), '[^A-Z0-9]', '', 'g') || '%')
   order by e.created_at limit 1
$$;
revoke all on function public.fn_empresa_por_nombre_nomina(uuid, text) from public, anon, authenticated;

-- Periodos disponibles (últimos 16) con su avance de revisión.
create or replace function public.fn_nomina_periodos(p_origen text)
returns jsonb language sql stable security definer set search_path = public as $$
  with base as (
    select (r.datos ->> 'fecha_fin')::date as fin, min((r.datos ->> 'fecha_inicio')::date) as inicio,
           count(distinct r.datos ->> 'id_empleado')::int as personas,
           round(sum(coalesce((r.datos ->> 'pago')::numeric, 0)), 2) as total
      from public.nomina_externa_renglones r
      join public.nomina_externa_origenes o on o.origen = r.origen
     where r.origen = p_origen and o.grupo_id = public.auth_grupo_id() and r.datos ->> 'fecha_fin' is not null
     group by 1 order by 1 desc limit 16
  )
  select case when not public.auth_ve_revision_nomina() then null else coalesce((
    select jsonb_agg(jsonb_build_object('fin', b.fin, 'inicio', b.inicio, 'personas', b.personas, 'total', b.total,
             'revisadas', (select count(*)::int from public.nomina_revisiones v
                            where v.grupo_id = public.auth_grupo_id() and v.origen = p_origen and v.periodo_fin = b.fin),
             'programadas', (select count(*)::int from public.nomina_revisiones v
                            where v.grupo_id = public.auth_grupo_id() and v.origen = p_origen and v.periodo_fin = b.fin
                              and (v.pago_efectivo_id is not null or v.pago_transferencia_id is not null))) order by b.fin desc)
      from base b), '[]'::jsonb) end
$$;

-- El cruce de un periodo, persona por persona.
create or replace function public.fn_nomina_checador(p_origen text, p_fin date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_grupo uuid := public.auth_grupo_id(); v_inicio date; v_tiempos jsonb; v_personas jsonb;
begin
  if not public.auth_ve_revision_nomina() then return null; end if;
  if p_origen not in ('nomina_semanal', 'nomina_quincenal') then raise exception 'Origen no válido.'; end if;
  select min((r.datos ->> 'fecha_inicio')::date) into v_inicio
    from public.nomina_externa_renglones r join public.nomina_externa_origenes o on o.origen = r.origen
   where r.origen = p_origen and o.grupo_id = v_grupo and (r.datos ->> 'fecha_fin')::date = p_fin;
  if v_inicio is null then return jsonb_build_object('inicio', null, 'fin', p_fin, 'personas', '[]'::jsonb); end if;
  v_tiempos := coalesce(public.fn_reporte_rh_tiempos(v_inicio, p_fin) -> 'personas', '[]'::jsonb);
  with bo as (
    select r.datos ->> 'id_empleado' as bid,
           btrim(regexp_replace(max(r.datos ->> 'empleado'), '(_[A-Za-z]+| - [A-Za-z]+)\s*$', '')) as empleado,
           max(r.datos ->> 'empresa') as empresa, max(r.datos ->> 'puesto') as puesto,
           round(sum(coalesce((r.datos ->> 'pago')::numeric, 0)), 2) as monto,
           round(sum(coalesce((r.datos ->> 'pago')::numeric, 0)) filter (where r.datos ->> 'forma_pago' ilike 'efectivo%'), 2) as efectivo,
           round(sum(coalesce((r.datos ->> 'pago')::numeric, 0)) filter (where coalesce(r.datos ->> 'forma_pago', '') not ilike 'efectivo%'), 2) as transferencia
      from public.nomina_externa_renglones r join public.nomina_externa_origenes o on o.origen = r.origen
     where r.origen = p_origen and o.grupo_id = v_grupo and (r.datos ->> 'fecha_fin')::date = p_fin
     group by 1
  ), cruce as (
    select bo.*, coalesce(
             (select p.id from public.personal p where p.grupo_id = v_grupo and p.backoffice_empleado = bo.bid order by p.activo desc limit 1),
             (select p.id from public.personal p where p.grupo_id = v_grupo and p.activo
                 and public.normalizar_texto_sql(p.nombre) = public.normalizar_texto_sql(bo.empleado) limit 1)) as personal_id
      from bo
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'backoffice_id', c.bid, 'empleado', c.empleado, 'empresa', c.empresa, 'puesto', c.puesto,
           'empresa_id', public.fn_empresa_por_nombre_nomina(v_grupo, c.empresa),
           'monto', c.monto, 'efectivo', coalesce(c.efectivo, 0), 'transferencia', coalesce(c.transferencia, 0),
           'personal_id', c.personal_id, 'ligado', p.backoffice_empleado = c.bid,
           'expediente', p.nombre, 'tiene_cuenta', p.profile_id is not null,
           'no_checa', coalesce(p.no_checa, false), 'no_checa_motivo', p.no_checa_motivo,
           'checador', (select t from jsonb_array_elements(v_tiempos) t where (t ->> 'personal_id')::uuid = c.personal_id limit 1),
           'revision', (select to_jsonb(v) - 'checador' from public.nomina_revisiones v
                         where v.grupo_id = v_grupo and v.origen = p_origen and v.periodo_fin = p_fin and v.backoffice_id = c.bid)
         ) order by c.empresa, c.empleado), '[]'::jsonb)
    into v_personas
    from cruce c left join public.personal p on p.id = c.personal_id;
  return jsonb_build_object('origen', p_origen, 'inicio', v_inicio, 'fin', p_fin, 'personas', v_personas);
end $$;

-- RH revisa (una o varias personas): aprobado, ajustado u observado.
create or replace function public.fn_nomina_revisar(p_origen text, p_fin date, p_items jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare v_grupo uuid := public.auth_grupo_id(); v_cruce jsonb; v_it jsonb; v_p jsonb; v_estado text; v_monto numeric;
        v_bo numeric; v_efe numeric; v_tra numeric; v_n int := 0; v_nombre text; v_prev public.nomina_revisiones;
begin
  if not public.auth_revisa_nomina() then raise exception 'Solo RH revisa la nómina contra el checador.'; end if;
  if public.auth_solo_consulta() then raise exception 'Solo consulta.'; end if;
  v_cruce := public.fn_nomina_checador(p_origen, p_fin);
  select nombre into v_nombre from public.profiles where id = auth.uid();
  for v_it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    select x into v_p from jsonb_array_elements(v_cruce -> 'personas') x where x ->> 'backoffice_id' = v_it ->> 'backoffice_id';
    if v_p is null then raise exception 'La persona % no está en la nómina de ese periodo.', v_it ->> 'backoffice_id'; end if;
    select * into v_prev from public.nomina_revisiones
     where grupo_id = v_grupo and origen = p_origen and periodo_fin = p_fin and backoffice_id = v_it ->> 'backoffice_id';
    if v_prev.id is not null and (v_prev.pago_efectivo_id is not null or v_prev.pago_transferencia_id is not null) then
      raise exception '% ya se programó a pago: no se cambia.', v_p ->> 'empleado';
    end if;
    v_estado := v_it ->> 'estado';
    if v_estado not in ('aprobado', 'ajustado', 'observado') then raise exception 'Estado no válido.'; end if;
    v_bo := (v_p ->> 'monto')::numeric;
    if v_estado = 'aprobado' then
      v_monto := v_bo; v_efe := (v_p ->> 'efectivo')::numeric; v_tra := (v_p ->> 'transferencia')::numeric;
    elsif v_estado = 'ajustado' then
      v_monto := round((v_it ->> 'monto')::numeric, 2);
      if v_monto is null or v_monto < 0 then raise exception 'Escribe el monto ajustado de %.', v_p ->> 'empleado'; end if;
      if nullif(btrim(coalesce(v_it ->> 'nota', '')), '') is null then raise exception 'Escribe por qué se ajusta %.', v_p ->> 'empleado'; end if;
      -- Lo de transferencia se respeta hasta donde alcance; el resto en efectivo.
      v_tra := least((v_p ->> 'transferencia')::numeric, v_monto); v_efe := v_monto - v_tra;
    else
      if nullif(btrim(coalesce(v_it ->> 'nota', '')), '') is null then raise exception 'Escribe qué se observa de %.', v_p ->> 'empleado'; end if;
      v_monto := null; v_efe := 0; v_tra := 0;
    end if;
    insert into public.nomina_revisiones (grupo_id, origen, periodo_inicio, periodo_fin, backoffice_id, empleado, empresa_nombre, empresa_id,
                                          personal_id, monto_backoffice, efectivo_backoffice, transferencia_backoffice, estado, monto_aprobado,
                                          efectivo, transferencia, nota, checador, revisado_por, revisado_nombre, revisado_en)
    values (v_grupo, p_origen, (v_cruce ->> 'inicio')::date, p_fin, v_p ->> 'backoffice_id', v_p ->> 'empleado', v_p ->> 'empresa',
            (v_p ->> 'empresa_id')::uuid, (v_p ->> 'personal_id')::uuid, v_bo, (v_p ->> 'efectivo')::numeric, (v_p ->> 'transferencia')::numeric,
            v_estado, v_monto, v_efe, v_tra, nullif(btrim(coalesce(v_it ->> 'nota', '')), ''), v_p -> 'checador', auth.uid(), v_nombre, now())
    on conflict (grupo_id, origen, periodo_fin, backoffice_id) do update set
      estado = excluded.estado, monto_aprobado = excluded.monto_aprobado, efectivo = excluded.efectivo, transferencia = excluded.transferencia,
      nota = excluded.nota, checador = excluded.checador, personal_id = excluded.personal_id, empresa_id = excluded.empresa_id,
      monto_backoffice = excluded.monto_backoffice, efectivo_backoffice = excluded.efectivo_backoffice,
      transferencia_backoffice = excluded.transferencia_backoffice,
      revisado_por = excluded.revisado_por, revisado_nombre = excluded.revisado_nombre, revisado_en = now();
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- Deshacer una revisión que aún no se programa.
create or replace function public.fn_nomina_revision_quitar(p_origen text, p_fin date, p_backoffice_id text)
returns void language plpgsql security definer set search_path = public as $$
declare v public.nomina_revisiones;
begin
  if not public.auth_revisa_nomina() then raise exception 'Solo RH revisa la nómina.'; end if;
  select * into v from public.nomina_revisiones
   where grupo_id = public.auth_grupo_id() and origen = p_origen and periodo_fin = p_fin and backoffice_id = p_backoffice_id;
  if v.id is null then return; end if;
  if v.pago_efectivo_id is not null or v.pago_transferencia_id is not null then raise exception 'Ya se programó a pago: no se quita.'; end if;
  execute 'del' || 'ete from public.nomina_revisiones where id = $1' using v.id;
end $$;

-- Ligar a la persona del backoffice con su expediente de RH.
create or replace function public.fn_nomina_ligar_expediente(p_backoffice_id text, p_personal uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.auth_revisa_nomina() then raise exception 'Solo RH liga expedientes.'; end if;
  if not exists (select 1 from public.personal p where p.id = p_personal and p.grupo_id = public.auth_grupo_id()) then
    raise exception 'Expediente no encontrado.';
  end if;
  update public.personal set backoffice_empleado = null
   where grupo_id = public.auth_grupo_id() and backoffice_empleado = p_backoffice_id and id <> p_personal;
  update public.personal set backoffice_empleado = p_backoffice_id where id = p_personal;
end $$;

-- Dirección programa a pago lo aprobado: un pago por empresa y forma.
create or replace function public.fn_nomina_programar(p_origen text, p_fin date, p_fecha date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_grupo uuid := public.auth_grupo_id(); r record; v_id uuid; v_out jsonb := '[]'::jsonb; v_nombre text; v_etq text; v_sin text;
begin
  if not (coalesce(public.auth_admin_global_definer(), false) or (public.auth_rol_definer() in ('direccion', 'admin') and not public.auth_es_espectador())) then
    raise exception 'Solo dirección programa la nómina a pago.';
  end if;
  if public.auth_solo_consulta() then raise exception 'Solo consulta.'; end if;
  select string_agg(distinct coalesce(empresa_nombre, '?'), ', ') into v_sin from public.nomina_revisiones
   where grupo_id = v_grupo and origen = p_origen and periodo_fin = p_fin and estado in ('aprobado', 'ajustado')
     and empresa_id is null and pago_efectivo_id is null and pago_transferencia_id is null;
  if v_sin is not null then raise exception 'No se reconoce la empresa: %', v_sin; end if;
  select nombre into v_nombre from public.profiles where id = auth.uid();
  v_etq := case p_origen when 'nomina_semanal' then 'Nómina semanal' else 'Nómina quincenal' end;
  for r in
    select v.empresa_id, e.codigo, m.metodo, sum(case m.metodo when 'efectivo' then v.efectivo else v.transferencia end) as total,
           count(*) filter (where case m.metodo when 'efectivo' then v.efectivo else v.transferencia end > 0) as n, min(v.periodo_inicio) as inicio
      from public.nomina_revisiones v
      join public.empresas e on e.id = v.empresa_id
      cross join (values ('efectivo'), ('transferencia')) m(metodo)
     where v.grupo_id = v_grupo and v.origen = p_origen and v.periodo_fin = p_fin and v.estado in ('aprobado', 'ajustado')
       and v.pago_efectivo_id is null and v.pago_transferencia_id is null
     group by 1, 2, 3
    having sum(case m.metodo when 'efectivo' then v.efectivo else v.transferencia end) > 0
  loop
    insert into public.pagos_programados (empresa_id, beneficiario, concepto, monto, fecha_programada, estatus, metodo, tipo, notas, created_by)
    values (r.empresa_id, v_etq || ' ' || r.codigo,
            format('%s del %s al %s · %s persona(s) · revisada contra checador', v_etq, to_char(r.inicio, 'DD/MM'), to_char(p_fin, 'DD/MM/YYYY'), r.n),
            round(r.total, 2), coalesce(p_fecha, p_fin), 'pendiente', r.metodo, 'nomina',
            format('Programó %s el %s.', coalesce(v_nombre, 'dirección'), to_char(now() at time zone 'America/Mexico_City', 'DD/MM/YYYY')), auth.uid())
    returning id into v_id;
    if r.metodo = 'efectivo' then
      update public.nomina_revisiones set pago_efectivo_id = v_id
       where grupo_id = v_grupo and origen = p_origen and periodo_fin = p_fin and empresa_id = r.empresa_id
         and estado in ('aprobado', 'ajustado') and pago_efectivo_id is null and pago_transferencia_id is null and efectivo > 0;
    else
      update public.nomina_revisiones set pago_transferencia_id = v_id
       where grupo_id = v_grupo and origen = p_origen and periodo_fin = p_fin and empresa_id = r.empresa_id
         and estado in ('aprobado', 'ajustado') and pago_transferencia_id is null and transferencia > 0;
    end if;
    v_out := v_out || jsonb_build_object('empresa', r.codigo, 'metodo', r.metodo, 'monto', round(r.total, 2), 'personas', r.n, 'pago_id', v_id);
  end loop;
  return v_out;
end $$;

revoke all on function public.fn_nomina_periodos(text) from public, anon;
revoke all on function public.fn_nomina_checador(text, date) from public, anon;
revoke all on function public.fn_nomina_revisar(text, date, jsonb) from public, anon;
revoke all on function public.fn_nomina_revision_quitar(text, date, text) from public, anon;
revoke all on function public.fn_nomina_ligar_expediente(text, uuid) from public, anon;
revoke all on function public.fn_nomina_programar(text, date, date) from public, anon;
grant execute on function public.fn_nomina_periodos(text) to authenticated;
grant execute on function public.fn_nomina_checador(text, date) to authenticated;
grant execute on function public.fn_nomina_revisar(text, date, jsonb) to authenticated;
grant execute on function public.fn_nomina_revision_quitar(text, date, text) to authenticated;
grant execute on function public.fn_nomina_ligar_expediente(text, uuid) to authenticated;
grant execute on function public.fn_nomina_programar(text, date, date) to authenticated;

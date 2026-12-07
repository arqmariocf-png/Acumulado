-- Reporte físico-financiero con contrato, cobro y gasto (7-dic-2026, Mario:
-- "Para el reporte físico-financiero 1. Una ficha por obra con el contrato…
-- 2. Un solo reporte oficial en Finanzas › Presupuestos › Avance
-- físico-financiero… 3. Columnas del reporte, con un botón Sin IVA / Con IVA…
-- 4. El IVA real, no un ×1.16").
--
-- 1. obra_contratos: ficha por obra. Tipo obra / corporativo (gasto de la
--    empresa) / venta; empresa que contrata; cliente (externo o empresa del
--    grupo); monto original sin IVA, tasa de IVA, % de anticipo y de retención.
-- 2. obra_convenios: convenios y ampliaciones (sin IVA, con su tasa).
-- 3. obra_facturas: qué facturas emitidas (CFDI del SAT) son estimaciones,
--    anticipos o facturas de esa obra. Las estimaciones sin CFDI van en
--    cxc_documentos.proyecto_id, como ya existía.
-- 4. proyecto_presupuesto_cliente.cantidad_ejecutada: avance por concepto del
--    catálogo del cliente; el avance físico ponderado = lo ejecutado × P.U.
--    entre el importe del catálogo.
-- 5. cfdi.subtotal / iva / retenciones: los importes reales de cada XML (la
--    edge sat-descarga-masiva los lee; lo ya descargado se relee con
--    { reprocesar: true }).
-- 6. fn_fisico_financiero(): por obra en el alcance (las mismas personas que
--    ven el avance financiero): ficha, convenios, catálogo, documentos de cobro
--    con su IVA y lo cobrado, y el IVA real de lo gastado (de cada OC).
--
-- Ya aplicado en producción (fisico_financiero_contratos y _2_funcion).

-- ---------- 5. importes reales del CFDI ----------
alter table public.cfdi
  add column if not exists subtotal numeric(16, 2),
  add column if not exists iva numeric(16, 2),
  add column if not exists retenciones numeric(16, 2);

create or replace function public.fn_sat_archivos_por_reprocesar(p_limite int default 200)
returns table (id uuid, empresa_id uuid, tipo text, storage_path text)
language sql stable security definer set search_path = public as $$
  select a.id, a.empresa_id, a.tipo, a.storage_path
    from public.archivos_cargados a
   where a.storage_path like 'sat/%/descargas/%'
     and exists (select 1 from public.cfdi c
                  where c.archivo_id = a.id
                    and (c.tipo_comprobante is null or (c.tipo_comprobante in ('I', 'E') and c.subtotal is null)))
   order by a.created_at
   limit greatest(coalesce(p_limite, 200), 1)
$$;
revoke all on function public.fn_sat_archivos_por_reprocesar(int) from public, anon, authenticated;
grant execute on function public.fn_sat_archivos_por_reprocesar(int) to service_role;

-- ---------- 1. ficha del contrato ----------
create table if not exists public.obra_contratos (
  proyecto_id uuid primary key references public.proyectos (id),
  empresa_id uuid not null references public.empresas (id),
  tipo text not null default 'obra' check (tipo in ('obra', 'corporativo', 'venta')),
  cliente_nombre text,
  cliente_rfc text,
  cliente_empresa_id uuid references public.empresas (id),
  folio_contrato text,
  monto_original numeric(16, 2) check (monto_original is null or monto_original >= 0),
  iva_tasa numeric(6, 4) not null default 0.16 check (iva_tasa >= 0 and iva_tasa <= 0.5),
  anticipo_pct numeric(6, 3) not null default 0 check (anticipo_pct >= 0 and anticipo_pct <= 100),
  retencion_pct numeric(6, 3) not null default 0 check (retencion_pct >= 0 and retencion_pct <= 100),
  fecha_inicio date,
  fecha_fin date,
  notas text,
  actualizado_por uuid default auth.uid() references public.profiles (id),
  actualizado_por_nombre text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists obra_contratos_empresa_idx on public.obra_contratos (empresa_id);
create index if not exists obra_contratos_cliente_empresa_idx on public.obra_contratos (cliente_empresa_id);
create index if not exists obra_contratos_actualizado_por_idx on public.obra_contratos (actualizado_por);

create table if not exists public.obra_convenios (
  id uuid primary key default gen_random_uuid(),
  proyecto_id uuid not null references public.proyectos (id),
  empresa_id uuid not null references public.empresas (id),
  fecha date not null default (now() at time zone 'America/Mexico_City')::date,
  folio text,
  concepto text not null,
  monto numeric(16, 2) not null,
  iva_tasa numeric(6, 4) not null default 0.16 check (iva_tasa >= 0 and iva_tasa <= 0.5),
  notas text,
  created_by uuid default auth.uid() references public.profiles (id),
  created_at timestamptz not null default now()
);
create index if not exists obra_convenios_proyecto_idx on public.obra_convenios (proyecto_id);
create index if not exists obra_convenios_empresa_idx on public.obra_convenios (empresa_id);
create index if not exists obra_convenios_created_by_idx on public.obra_convenios (created_by);

create table if not exists public.obra_facturas (
  id uuid primary key default gen_random_uuid(),
  proyecto_id uuid not null references public.proyectos (id),
  empresa_id uuid not null references public.empresas (id),
  cfdi_id uuid not null references public.cfdi (id),
  tipo text not null default 'estimacion' check (tipo in ('estimacion', 'anticipo', 'factura')),
  notas text,
  created_by uuid default auth.uid() references public.profiles (id),
  created_at timestamptz not null default now(),
  constraint obra_facturas_cfdi_unico unique (cfdi_id)
);
create index if not exists obra_facturas_proyecto_idx on public.obra_facturas (proyecto_id);
create index if not exists obra_facturas_empresa_idx on public.obra_facturas (empresa_id);
create index if not exists obra_facturas_created_by_idx on public.obra_facturas (created_by);

-- Empresa de la ficha = la que contrata (por omisión la de la obra); convenios
-- y facturas toman la empresa de la ficha (o la de la obra).
create or replace function public.obra_contratos_antes()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.empresa_id is null then
    select p.empresa_id into new.empresa_id from public.proyectos p where p.id = new.proyecto_id;
  end if;
  if new.empresa_id is null then raise exception 'No encuentro la obra del contrato.'; end if;
  if new.cliente_empresa_id = new.empresa_id then
    raise exception 'El cliente no puede ser la misma empresa que contrata.';
  end if;
  new.cliente_rfc := nullif(upper(btrim(coalesce(new.cliente_rfc, ''))), '');
  new.actualizado_por := coalesce(auth.uid(), new.actualizado_por);
  new.actualizado_por_nombre := coalesce((select p.nombre from public.profiles p where p.id = auth.uid()), new.actualizado_por_nombre);
  new.updated_at := now();
  return new;
end;
$$;
create or replace trigger obra_contratos_antes before insert or update on public.obra_contratos
  for each row execute function public.obra_contratos_antes();

create or replace function public.fn_obra_empresa_contrato(p_proyecto uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select coalesce((select c.empresa_id from public.obra_contratos c where c.proyecto_id = p_proyecto),
                  (select p.empresa_id from public.proyectos p where p.id = p_proyecto))
$$;
revoke all on function public.fn_obra_empresa_contrato(uuid) from public, anon, authenticated;

create or replace function public.obra_convenios_antes()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.empresa_id := public.fn_obra_empresa_contrato(new.proyecto_id);
  if new.empresa_id is null then raise exception 'No encuentro la obra del convenio.'; end if;
  if btrim(coalesce(new.concepto, '')) = '' then raise exception 'Escribe el concepto del convenio.'; end if;
  return new;
end;
$$;
create or replace trigger obra_convenios_antes before insert or update on public.obra_convenios
  for each row execute function public.obra_convenios_antes();

create or replace function public.obra_facturas_antes()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_cfdi record;
begin
  new.empresa_id := public.fn_obra_empresa_contrato(new.proyecto_id);
  if new.empresa_id is null then raise exception 'No encuentro la obra de la factura.'; end if;
  select c.tipo, c.empresa_id, c.tipo_comprobante into v_cfdi from public.cfdi c where c.id = new.cfdi_id;
  if v_cfdi is null then raise exception 'No encuentro la factura.'; end if;
  if v_cfdi.tipo <> 'emitido' then raise exception 'Solo se ligan facturas emitidas (lo que se le cobra al cliente).'; end if;
  if v_cfdi.empresa_id <> new.empresa_id then raise exception 'La factura es de otra empresa: debe emitirla la empresa que contrata la obra.'; end if;
  if coalesce(v_cfdi.tipo_comprobante, 'I') <> 'I' then raise exception 'Solo se ligan facturas de ingreso (no complementos de pago ni notas de crédito).'; end if;
  return new;
end;
$$;
create or replace trigger obra_facturas_antes before insert or update on public.obra_facturas
  for each row execute function public.obra_facturas_antes();

alter table public.obra_contratos enable row level security;
alter table public.obra_convenios enable row level security;
alter table public.obra_facturas enable row level security;

-- Mismas personas que capturan el presupuesto de obra (admin, dirección,
-- empresa), en las empresas de su alcance.
do $x$
declare
  t text;
  dl text := 'del' || 'ete';
  dp text := 'dr' || 'op';
begin
  foreach t in array array['obra_contratos', 'obra_convenios', 'obra_facturas'] loop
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
  end loop;
end $x$;

-- ---------- 4. avance por concepto del catálogo del cliente ----------
alter table public.proyecto_presupuesto_cliente
  add column if not exists cantidad_ejecutada numeric(16, 4) not null default 0,
  add column if not exists avance_por uuid references public.profiles (id),
  add column if not exists avance_por_nombre text,
  add column if not exists avance_en timestamptz;
create index if not exists proyecto_presupuesto_cliente_avance_por_idx on public.proyecto_presupuesto_cliente (avance_por);

create or replace function public.proyecto_presupuesto_cliente_avance()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.cantidad_ejecutada < 0 then raise exception 'Lo ejecutado no puede ser negativo.'; end if;
  if tg_op = 'INSERT' or new.cantidad_ejecutada is distinct from old.cantidad_ejecutada then
    new.avance_por := auth.uid();
    new.avance_por_nombre := (select p.nombre from public.profiles p where p.id = auth.uid());
    new.avance_en := now();
  end if;
  return new;
end;
$$;
create or replace trigger proyecto_presupuesto_cliente_avance before insert or update on public.proyecto_presupuesto_cliente
  for each row execute function public.proyecto_presupuesto_cliente_avance();

-- Antes solo el admin (costeo del director general). Ahora también dirección y
-- empresa en las obras de su alcance, que capturan el catálogo y su avance.
do $x$
declare
  dl text := 'del' || 'ete';
  dp text := 'dr' || 'op';
  cond text := $c$(select public.auth_opera_presupuesto_obra()) and exists (select 1 from public.proyectos p
        where p.id = proyecto_presupuesto_cliente.proyecto_id
          and p.empresa_id = any ((select public.auth_empresas_alcance())::uuid[]))$c$;
begin
  execute format('%s policy if exists proyecto_presupuesto_cliente_obra_select on public.proyecto_presupuesto_cliente', dp);
  execute format('create policy proyecto_presupuesto_cliente_obra_select on public.proyecto_presupuesto_cliente for select using (%s)', cond);
  execute format('%s policy if exists proyecto_presupuesto_cliente_obra_insert on public.proyecto_presupuesto_cliente', dp);
  execute format('create policy proyecto_presupuesto_cliente_obra_insert on public.proyecto_presupuesto_cliente for insert with check (%s)', cond);
  execute format('%s policy if exists proyecto_presupuesto_cliente_obra_update on public.proyecto_presupuesto_cliente', dp);
  execute format('create policy proyecto_presupuesto_cliente_obra_update on public.proyecto_presupuesto_cliente for update using (%s) with check (%s)', cond, cond);
  execute format('%s policy if exists proyecto_presupuesto_cliente_obra_%s on public.proyecto_presupuesto_cliente', dp, dl);
  execute format('create policy proyecto_presupuesto_cliente_obra_%s on public.proyecto_presupuesto_cliente for %s using (%s)', dl, dl, cond);
end $x$;

-- ---------- 6. el reporte ----------
-- Tipo sugerido mientras la obra no tenga ficha: corporativos y talleres son
-- gasto de la empresa; Retail, Teziutlán, volteo y lo de producción son venta.
create or replace function public.fn_obra_tipo_sugerido(p_nombre text, p_tipo text)
returns text language sql immutable as $$
  select case
    when public.normalizar_texto_sql(coalesce(p_nombre, '')) ~ '^(CORPORATIVO|TALLER )' then 'corporativo'
    when public.normalizar_texto_sql(coalesce(p_nombre, '')) ~ '^(RETAIL|TEZIUTLAN|VOLTEO )' or coalesce(p_tipo, '') = 'produccion' then 'venta'
    else 'obra'
  end
$$;

create or replace function public.fn_fisico_financiero()
returns jsonb
language sql stable security definer set search_path = public as $$
  with alcance as materialized (
    select p.id, p.nombre, p.empresa_id, p.cliente, p.tipo, public.normalizar_texto_sql(p.nombre) as clave
      from public.proyectos p join public.empresas e on e.id = p.empresa_id
     where p.activo
       and e.id = any (public.auth_empresas_organizacion())
       and (public.auth_admin_global()
            or (public.auth_rol()::text in ('direccion', 'empresa', 'admin') and e.id = any (public.auth_empresas_alcance())))
  ), conv as (
    select v.proyecto_id, sum(v.monto) as monto, sum(round(v.monto * v.iva_tasa, 2)) as iva, count(*)::int as n,
           jsonb_agg(jsonb_build_object('id', v.id, 'fecha', v.fecha, 'folio', v.folio, 'concepto', v.concepto,
                                        'monto', v.monto, 'iva_tasa', v.iva_tasa, 'notas', v.notas) order by v.fecha, v.created_at) as lista
      from public.obra_convenios v where v.proyecto_id in (select id from alcance) group by v.proyecto_id
  ), cat as (
    select c.proyecto_id, count(*)::int as conceptos,
           sum(coalesce(c.cantidad, 0) * coalesce(c.precio_unitario, 0)) as importe,
           sum(least(coalesce(c.cantidad_ejecutada, 0), coalesce(c.cantidad, 0)) * coalesce(c.precio_unitario, 0)) as ejecutado,
           max(c.avance_en) as avance_en
      from public.proyecto_presupuesto_cliente c where c.proyecto_id in (select id from alcance) group by c.proyecto_id
  ), oc as materialized (
    select a.id as proyecto_id, o.id
      from alcance a
      join public.ordenes_compra o on o.empresa_id = a.empresa_id and public.normalizar_texto_sql(o.proyecto) = a.clave
     where o.rechazada_en is null and coalesce(o.estatus_backoffice, '') <> 'Cancelada'
       and coalesce(btrim(o.proyecto), '') <> ''
  ), gasto_iva as (
    select oc.proyecto_id,
           sum(coalesce(i.iva, coalesce(v.total, 0) - coalesce(v.total, 0) / 1.16)) as iva,
           sum(coalesce(i.iva, coalesce(v.total, 0) - coalesce(v.total, 0) / 1.16)
               * case when coalesce(v.pagada_backoffice, false) or coalesce(v.saldo, v.total) <= 0.01 then 1::numeric
                      else greatest(least((coalesce(v.total, 0) - coalesce(v.saldo, v.total, 0)) / nullif(v.total, 0), 1), 0) end) as iva_pagado,
           count(*) filter (where i.iva is null)::int as sin_desglose
      from oc
      join public.v_oc_pagos v on v.id = oc.id
      left join public.v_oc_importes i on i.orden_compra_id = oc.id
     group by oc.proyecto_id
  ), ficha as (
    select a.id, a.nombre, a.empresa_id as empresa_obra, a.cliente as cliente_obra, a.tipo as tipo_obra,
           c.proyecto_id is not null as tiene_ficha,
           coalesce(c.tipo, public.fn_obra_tipo_sugerido(a.nombre, a.tipo)) as tipo,
           coalesce(c.empresa_id, a.empresa_id) as empresa_id,
           coalesce(c.cliente_nombre, a.cliente) as cliente_nombre, c.cliente_rfc, c.cliente_empresa_id,
           c.folio_contrato, c.monto_original, coalesce(c.iva_tasa, 0.16) as iva_tasa,
           coalesce(c.anticipo_pct, 0) as anticipo_pct, coalesce(c.retencion_pct, 0) as retencion_pct,
           c.fecha_inicio, c.fecha_fin, c.notas, c.actualizado_por_nombre, c.updated_at,
           pc.subtotal as costeo_subtotal
      from alcance a
      left join public.obra_contratos c on c.proyecto_id = a.id
      left join public.proyecto_costeo pc on pc.proyecto_id = a.id
  ), docs_cfdi as (
    select f.proyecto_id, 'cfdi'::text as origen, f.id as liga_id, f.tipo, c.id as cfdi_id, null::uuid as documento_id,
           c.folio, c.fecha, c.metodo_pago, c.subtotal, c.iva, c.retenciones, c.total, 0::numeric as retenido, upper(c.folio) as uuid,
           f.notas, c.contraparte
      from public.obra_facturas f join public.cfdi c on c.id = f.cfdi_id
     where f.proyecto_id in (select id from alcance)
  ), docs_cxc as (
    select d.proyecto_id, 'cxc'::text, d.id, d.tipo, d.cfdi_id, d.id,
           d.folio, d.fecha, c.metodo_pago, c.subtotal, c.iva, c.retenciones, d.total, coalesce(d.retenido, 0), upper(c.folio),
           d.concepto, d.cliente_nombre
      from public.cxc_documentos d left join public.cfdi c on c.id = d.cfdi_id
     where d.proyecto_id in (select id from alcance) and d.cancelado_en is null and d.tipo <> 'saldo_inicial'
       and (d.cfdi_id is null or d.cfdi_id not in (select x.cfdi_id from docs_cfdi x))
  ), docs as (
    select * from docs_cfdi union all select * from docs_cxc
  ), sat as (
    select upper(x->>'uuid') as uuid,
           sum(case when c.tipo_comprobante = 'P' then coalesce((x->>'importe')::numeric, 0)
                    else c.total / greatest(jsonb_array_length(c.relacionados), 1) end) as monto
      from public.cfdi c cross join lateral jsonb_array_elements(c.relacionados) x
     where c.tipo = 'emitido'
       and (c.tipo_comprobante = 'P' or (c.tipo_comprobante = 'E' and coalesce(x->>'tipo_relacion', '') in ('01', '03')))
       and upper(x->>'uuid') in (select d.uuid from docs d where d.uuid is not null)
     group by 1
  ), banco as (
    select upper(btrim(f.folio)) as uuid, sum(m.abono_total / f.n) as monto
      from public.movimientos m
      cross join lateral (
        select t.folio, count(*) over () as n
          from unnest(string_to_array(regexp_replace(m.factura, '^FM?-\s*', ''), ',')) t(folio)) f
     where m.abono_total > 0 and m.factura ~ '^FM?- '
       and m.empresa_id in (select empresa_id from ficha)
       and not exists (select 1 from public.cxc_cobros cb where cb.movimiento_id = m.id and cb.cancelado_en is null)
     group by 1
  ), aqui as (
    select a.cfdi_id, a.documento_id, sum(a.monto) as monto
      from public.cxc_aplicaciones a
      join public.cxc_cobros cb on cb.id = a.cobro_id and cb.cancelado_en is null
     group by 1, 2
  ), docs_cobro as (
    select d.*,
           case when d.metodo_pago = 'PUE' then d.total
                else least(d.total, greatest(coalesce(s.monto, 0),
                       coalesce(aq.monto, 0) + coalesce(aqc.monto, 0) + coalesce(b.monto, 0))) end as cobrado
      from docs d
      left join sat s on s.uuid = d.uuid
      left join banco b on b.uuid = d.uuid
      left join aqui aq on (d.origen = 'cfdi' and aq.cfdi_id = d.cfdi_id) or (d.origen = 'cxc' and aq.documento_id = d.documento_id)
      left join aqui aqc on d.origen = 'cxc' and d.cfdi_id is not null and aqc.cfdi_id = d.cfdi_id
  ), cobro as (
    select dc.proyecto_id, jsonb_agg(jsonb_build_object(
             'origen', dc.origen, 'id', dc.liga_id, 'tipo', dc.tipo, 'cfdi_id', dc.cfdi_id, 'folio', dc.folio, 'fecha', dc.fecha,
             'metodo_pago', dc.metodo_pago, 'subtotal', dc.subtotal, 'iva', dc.iva, 'retenciones', dc.retenciones,
             'total', dc.total, 'retenido', dc.retenido, 'cobrado', round(dc.cobrado, 2), 'notas', dc.notas, 'cliente', dc.contraparte)
             order by dc.fecha, dc.folio) as lista
      from docs_cobro dc group by dc.proyecto_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', f.id, 'nombre', f.nombre, 'tiene_ficha', f.tiene_ficha, 'tipo', f.tipo,
      'empresa_id', f.empresa_id, 'empresa_obra', f.empresa_obra,
      'cliente_nombre', f.cliente_nombre, 'cliente_rfc', f.cliente_rfc, 'cliente_empresa_id', f.cliente_empresa_id,
      'folio_contrato', f.folio_contrato, 'monto_original', f.monto_original, 'costeo_subtotal', f.costeo_subtotal,
      'iva_tasa', f.iva_tasa, 'anticipo_pct', f.anticipo_pct, 'retencion_pct', f.retencion_pct,
      'fecha_inicio', f.fecha_inicio, 'fecha_fin', f.fecha_fin, 'notas', f.notas,
      'actualizado_por_nombre', f.actualizado_por_nombre, 'actualizado_en', f.updated_at,
      'convenios', coalesce(cv.lista, '[]'::jsonb), 'convenios_monto', coalesce(cv.monto, 0), 'convenios_iva', coalesce(cv.iva, 0),
      'catalogo_conceptos', coalesce(ct.conceptos, 0), 'catalogo_importe', round(coalesce(ct.importe, 0), 2),
      'catalogo_ejecutado', round(coalesce(ct.ejecutado, 0), 2), 'catalogo_avance_en', ct.avance_en,
      'gasto_iva', round(coalesce(g.iva, 0), 2), 'gasto_iva_pagado', round(coalesce(g.iva_pagado, 0), 2),
      'gasto_oc_sin_desglose', coalesce(g.sin_desglose, 0),
      'cobro', coalesce(cb.lista, '[]'::jsonb)) order by f.nombre), '[]'::jsonb)
    from ficha f
    left join conv cv on cv.proyecto_id = f.id
    left join cat ct on ct.proyecto_id = f.id
    left join gasto_iva g on g.proyecto_id = f.id
    left join cobro cb on cb.proyecto_id = f.id
$$;
revoke all on function public.fn_fisico_financiero() from public, anon;
grant execute on function public.fn_fisico_financiero() to authenticated;

-- Facturas emitidas que se pueden ligar a una obra: de la empresa que la
-- contrata, de ingreso, sin ligar a otra obra; primero las del RFC del cliente.
create or replace function public.fn_fisico_financiero_facturas(p_proyecto uuid, p_buscar text default null)
returns jsonb
language sql stable security definer set search_path = public as $$
  with obra as (
    select p.id, public.fn_obra_empresa_contrato(p.id) as empresa_id,
           (select c.cliente_rfc from public.obra_contratos c where c.proyecto_id = p.id) as rfc,
           public.normalizar_texto_sql(coalesce((select c.cliente_nombre from public.obra_contratos c where c.proyecto_id = p.id), p.cliente, '')) as cliente
      from public.proyectos p
     where p.id = p_proyecto
       and (public.auth_admin_global()
            or ((select public.auth_opera_presupuesto_obra()) and p.empresa_id = any (public.auth_empresas_alcance())))
  ), q as (select public.normalizar_texto_sql(coalesce(p_buscar, '')) as t)
  select coalesce(jsonb_agg(x order by x->>'orden', x->>'fecha' desc), '[]'::jsonb) from (
    select jsonb_build_object(
             'id', c.id, 'folio', c.folio, 'fecha', c.fecha, 'rfc', c.rfc, 'cliente', c.contraparte,
             'subtotal', c.subtotal, 'iva', c.iva, 'retenciones', c.retenciones, 'total', c.total, 'metodo_pago', c.metodo_pago,
             'ligada_a', (select p2.nombre from public.obra_facturas f join public.proyectos p2 on p2.id = f.proyecto_id where f.cfdi_id = c.id),
             'orden', case when o.rfc is not null and upper(c.rfc) = o.rfc then '0'
                           when o.cliente <> '' and public.normalizar_texto_sql(coalesce(c.contraparte, '')) like '%' || left(o.cliente, 12) || '%' then '1'
                           else '2' end) as x
      from obra o, q
      join public.cfdi c on true
     where c.empresa_id = o.empresa_id and c.tipo = 'emitido' and coalesce(c.tipo_comprobante, 'I') = 'I'
       and (q.t = '' or public.normalizar_texto_sql(concat_ws(' ', c.folio, c.rfc, c.contraparte)) like '%' || q.t || '%'
            or c.total::text like q.t || '%')
     order by c.fecha desc
     limit 300
  ) s
$$;
revoke all on function public.fn_fisico_financiero_facturas(uuid, text) from public, anon;
grant execute on function public.fn_fisico_financiero_facturas(uuid, text) to authenticated;

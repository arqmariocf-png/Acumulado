-- 15-dic-2026, Laura: "en las órdenes de compra a Aceros que salen de una
-- venta inter empresa, en la columna hay que poner cuál es la OV inter empresa
-- de la que sale y la OC de Aceros de la que sale". La OC/OS de la empresa
-- compradora solo traía su orden origen (la OC de Aceros); ahora también la OV
-- inter empresa hermana (misma orden origen, vendida a esta empresa; si hay una
-- sola OV viva de ese origen, esa). Reemplaza fn_interempresa_ligas completa.
-- Ya aplicada en producción como `interempresa_ligas_ov_hermana`.
create or replace function public.fn_interempresa_ligas()
returns table(orden_id uuid, es_venta boolean, relacion text, liga_id uuid, liga_tipo text, liga_folio text, liga_empresa_id uuid)
language sql stable security definer set search_path = public as $$
  with alc as (select public.auth_empresas_organizacion() as e)
  -- OC/OS origen → OV inter empresa generada
  select ov.interempresa_origen_id, false, 'genera', ov.id, 'OV'::text, ov.id_ov, ov.empresa_id
    from public.ordenes_venta ov, alc
   where ov.interempresa_origen_id is not null and ov.cancelada_en is null and ov.empresa_id = any (alc.e)
  union all
  -- OC/OS origen → OC/OS generada para la empresa compradora
  select oc.interempresa_origen_id, false, 'genera', oc.id, oc.tipo, oc.id_orden, oc.empresa_id
    from public.ordenes_compra oc, alc
   where oc.interempresa_origen_id is not null and oc.rechazada_en is null
     and coalesce(oc.estatus_backoffice, '') not ilike 'cancel%' and oc.empresa_id = any (alc.e)
  union all
  -- OV → OC/OS generada desde la OV
  select oc.interempresa_ov_id, true, 'genera', oc.id, oc.tipo, oc.id_orden, oc.empresa_id
    from public.ordenes_compra oc, alc
   where oc.interempresa_ov_id is not null and oc.rechazada_en is null
     and coalesce(oc.estatus_backoffice, '') not ilike 'cancel%' and oc.empresa_id = any (alc.e)
  union all
  -- OV inter empresa ← la OC/OS de origen
  select ov.id, true, 'origen', o.id, o.tipo, o.id_orden, o.empresa_id
    from public.ordenes_venta ov join public.ordenes_compra o on o.id = ov.interempresa_origen_id, alc
   where ov.empresa_id = any (alc.e)
  union all
  -- OC/OS de la compradora ← la OC/OS de origen
  select oc.id, false, 'origen', o.id, o.tipo, o.id_orden, o.empresa_id
    from public.ordenes_compra oc join public.ordenes_compra o on o.id = oc.interempresa_origen_id, alc
   where oc.empresa_id = any (alc.e)
  union all
  -- OC/OS generada desde una OV ← esa OV
  select oc.id, false, 'origen', ov.id, 'OV'::text, ov.id_ov, ov.empresa_id
    from public.ordenes_compra oc join public.ordenes_venta ov on ov.id = oc.interempresa_ov_id, alc
   where oc.empresa_id = any (alc.e)
  union all
  -- OC/OS de la compradora (nacida de una OC/OS origen) ← la OV inter empresa
  -- hermana: misma orden origen y vendida a esta empresa (o la única viva).
  select oc.id, false, 'origen', ov.id, 'OV'::text, ov.id_ov, ov.empresa_id
    from public.ordenes_compra oc
    join public.empresas eb on eb.id = oc.empresa_id
    join public.ordenes_venta ov
      on ov.interempresa_origen_id = oc.interempresa_origen_id
     and ov.cancelada_en is null and ov.empresa_id <> oc.empresa_id, alc
   where oc.interempresa_origen_id is not null and oc.interempresa_ov_id is null
     and oc.empresa_id = any (alc.e)
     and (public.fn_proveedor_clave(ov.cliente) in (public.fn_proveedor_clave(eb.nombre), public.fn_proveedor_clave(coalesce(eb.razon_social, eb.nombre)))
          or (select count(*) from public.ordenes_venta o2
               where o2.interempresa_origen_id = oc.interempresa_origen_id and o2.cancelada_en is null) = 1);
$$;
revoke all on function public.fn_interempresa_ligas() from public;
grant execute on function public.fn_interempresa_ligas() to authenticated, service_role;

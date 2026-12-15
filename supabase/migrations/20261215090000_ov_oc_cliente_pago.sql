-- OV → OC de la empresa que compró y su estatus de pago (15-dic-2026, Laura:
-- "en las órdenes de venta necesito que me salgan OV - OC de la empresa a la que
-- se vendió, y estatus de pago, para pedirlo al sistema").
--
-- Para cada OV cuyo cliente es otra empresa del grupo, la OC/OS de esa empresa
-- que la paga, en este orden:
--   1. 'liga'      la OC nació de la OV (ordenes_compra.interempresa_ov_id);
--   2. 'hermana'   OV y OC nacieron de la misma OC original (interempresa_origen_id)
--                  y la OC es de la empresa que compra;
--   3. 'monto'     OC de la empresa compradora cuyo proveedor es la empresa que
--                  vende, mismo total (±$1) y fecha entre 30 días antes y 60
--                  después de la OV; solo si la OV y la OC son la mejor pareja
--                  la una de la otra (no se reparte una OC entre dos OV).
-- El estatus de pago sale de v_oc_pagos (lo mismo que ve Programación de pagos).
-- Solo para quien ve las órdenes (captura) o cuentas por cobrar; OV de su alcance.

create or replace function public.fn_ov_oc_cliente()
returns table (
  ov_id uuid, compra_empresa_id uuid, oc_id uuid, oc_folio text, oc_tipo text,
  oc_empresa_id uuid, como text, oc_total numeric, pagado numeric, programado numeric,
  saldo numeric, autorizacion text, pagada_backoffice boolean, estatus_backoffice text,
  proximo_pago date, ultimo_pago date, estatus_pago text
)
language sql
stable
security definer
set search_path = public
as $$
  with alc as (
    select (select public.auth_empresas_alcance())::uuid[] e, public.auth_grupo_id() g
  ),
  emp as (
    select e.id, public.fn_proveedor_clave(coalesce(e.razon_social, e.nombre)) c1,
           public.fn_proveedor_clave(e.nombre) c2
      from public.empresas e, alc where e.grupo_id = alc.g
  ),
  ov as materialized (
    select v.id, v.empresa_id vende, b.id compra, v.total, v.fecha_ov, v.interempresa_origen_id origen
      from public.ordenes_venta v, alc,
           lateral (select b.id from emp b
                     where b.id <> v.empresa_id
                       and public.fn_proveedor_clave(v.cliente) in (b.c1, b.c2) limit 1) b
     where v.empresa_id = any (alc.e) and v.cancelada_en is null
       and (public.auth_captura_ordenes() or public.auth_ve_cxc())
  ),
  oc_vivas as materialized (
    select o.id, o.empresa_id compra, a.id vende, o.total, o.fecha_creacion,
           o.interempresa_ov_id, o.interempresa_origen_id
      from public.ordenes_compra o,
           lateral (select a.id from emp a
                     where a.id <> o.empresa_id
                       and public.fn_proveedor_clave(o.proveedor) in (a.c1, a.c2) limit 1) a
     where o.empresa_id in (select distinct compra from ov)
       and o.rechazada_en is null
       and coalesce(o.estatus_backoffice, '') not ilike 'cancel%'
  ),
  liga as (
    select ov.id ov_id, o.id oc_id, 'liga'::text como
      from ov join public.ordenes_compra o on o.interempresa_ov_id = ov.id
     where o.rechazada_en is null
  ),
  hermana as (
    select distinct on (ov.id) ov.id ov_id, o.id oc_id, 'hermana'::text como
      from ov join oc_vivas o on o.interempresa_origen_id = ov.origen and o.compra = ov.compra
     where ov.origen is not null and not exists (select 1 from liga l where l.ov_id = ov.id)
     order by ov.id, abs(coalesce(o.total, 0) - coalesce(ov.total, 0)), o.fecha_creacion
  ),
  candidatos as (
    select ov.id ov_id, o.id oc_id,
           abs(o.fecha_creacion - ov.fecha_ov) dist,
           row_number() over (partition by ov.id order by abs(o.fecha_creacion - ov.fecha_ov), o.id) r_ov,
           row_number() over (partition by o.id order by abs(o.fecha_creacion - ov.fecha_ov), ov.id) r_oc
      from ov join oc_vivas o on o.compra = ov.compra and o.vende = ov.vende
     where abs(coalesce(o.total, 0) - coalesce(ov.total, 0)) <= 1
       and o.fecha_creacion between ov.fecha_ov - 30 and ov.fecha_ov + 60
       and not exists (select 1 from liga l where l.ov_id = ov.id or l.oc_id = o.id)
       and not exists (select 1 from hermana h where h.ov_id = ov.id or h.oc_id = o.id)
  ),
  monto as (
    select ov_id, oc_id, 'monto'::text como from candidatos where r_ov = 1 and r_oc = 1
  ),
  pares as (
    select * from liga union all select * from hermana union all select * from monto
  )
  select ov.id, ov.compra, p.oc_id, vp.id_orden, vp.tipo, vp.empresa_id, p.como,
         vp.total, vp.pagado, vp.programado, vp.saldo, vp.autorizacion, vp.pagada_backoffice,
         vp.estatus_backoffice, vp.proximo_pago, vp.ultimo_pago,
         case
           when p.oc_id is null then 'sin_oc'
           when vp.autorizacion = 'rechazada' then 'cancelada'
           when coalesce(vp.saldo, 0) <= 1 or coalesce(vp.pagada_backoffice, false) then 'pagada'
           when coalesce(vp.programado, 0) > 0 then 'programada'
           when coalesce(vp.pagado, 0) > 0 then 'parcial'
           when vp.autorizacion = 'autorizada' then 'autorizada'
           else 'por_autorizar'
         end
    from ov
    left join pares p on p.ov_id = ov.id
    left join public.v_oc_pagos vp on vp.id = p.oc_id;
$$;

revoke all on function public.fn_ov_oc_cliente() from public, anon;
grant execute on function public.fn_ov_oc_cliente() to authenticated;

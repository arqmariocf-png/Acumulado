-- "Vendido (OV) sin IVA" solo de la empresa y el cliente del contrato
-- (9-dic-2026, Laura: "el total de OV sin IVA debe de ser solo de la empresa y
-- cliente que se selecciona, no todas"). Antes sumaba toda OV ligada a la obra,
-- también las inter empresa (AEP y CSC vendiéndole a Ergodinova para una obra de
-- Ergodinova con Volkswagen). Ahora: OV de la empresa que contrata y, si la
-- ficha tiene cliente, solo a ese cliente (por nombre normalizado con
-- fn_proveedor_clave, o por la empresa del grupo si el cliente es una).
-- Ya aplicado en producción como fisico_financiero_ov_del_cliente.
do $x$
declare
  v_def text;
  v_nuevo text;
begin
  select pg_get_functiondef('public.fn_fisico_financiero()'::regprocedure) into v_def;
  v_nuevo := replace(v_def,
    $t$      from public.ordenes_venta v
     where v.proyecto_id in (select id from alcance) and v.cancelada_en is null
     group by v.proyecto_id$t$,
    $t$      from public.ordenes_venta v
      join ficha fv on fv.id = v.proyecto_id and v.empresa_id = fv.empresa_id
      left join public.empresas ce on ce.id = fv.cliente_empresa_id
     where v.cancelada_en is null
       and (case
              when ce.id is not null then
                public.fn_proveedor_clave(v.cliente) in (public.fn_proveedor_clave(ce.nombre),
                                                        public.fn_proveedor_clave(coalesce(ce.razon_social, ce.nombre)))
              when coalesce(btrim(fv.cliente_nombre), '') = '' then true
              when coalesce(public.fn_proveedor_clave(v.cliente), '') = '' then false
              else public.fn_proveedor_clave(v.cliente) = public.fn_proveedor_clave(fv.cliente_nombre)
                or position(public.fn_proveedor_clave(fv.cliente_nombre) in public.fn_proveedor_clave(v.cliente)) > 0
                or position(public.fn_proveedor_clave(v.cliente) in public.fn_proveedor_clave(fv.cliente_nombre)) > 0
            end)
     group by v.proyecto_id$t$);
  if v_nuevo = v_def then
    raise exception 'No se encontró el bloque de ventas en fn_fisico_financiero';
  end if;
  execute v_nuevo;
end $x$;

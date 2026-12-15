-- 15-dic-2026, Laura mandó "items_con_unidad_SAT.xlsx" (8,575 items del
-- backoffice con su clave de producto/servicio y unidad del SAT). Se cargaron
-- por SQL en compras_items.clave_prod_serv / clave_unidad (cruce por
-- backoffice_id: 6,137 items; "1010101" → "01010101"; 18 claves de 7 o 9
-- dígitos se dejaron sin clave de producto). Para que al facturar una OV se
-- usen, fn_ov_para_facturar busca la clave también en el catálogo de items de
-- la organización cuando el producto de la empresa no la trae (la llave
-- 'producto' de cada partida = productos y, si no, compras_items).
-- Reescribe por reemplazo sobre la definición vigente y falla si no encuentra
-- el texto. Ya aplicada en producción como `facturar_claves_items_compras`.
do $mig$
declare
  v_def text := pg_get_functiondef('public.fn_ov_para_facturar(uuid)'::regprocedure);
  v_viejo text := $v$'producto', (select jsonb_build_object('clave_prod_serv', p.clave_prod_serv, 'clave_unidad', p.clave_unidad)
                               from public.productos p
                              where p.empresa_id = v_ov.empresa_id and p.activo and public.normalizar_texto_sql(p.nombre) = public.normalizar_texto_sql(l.concepto)
                              limit 1)$v$;
  v_nuevo text := $v$'producto', coalesce(
                 (select jsonb_build_object('clave_prod_serv', p.clave_prod_serv, 'clave_unidad', p.clave_unidad)
                               from public.productos p
                              where p.empresa_id = v_ov.empresa_id and p.activo and p.clave_prod_serv is not null
                                and public.normalizar_texto_sql(p.nombre) = public.normalizar_texto_sql(l.concepto)
                              limit 1),
                 (select jsonb_build_object('clave_prod_serv', ci.clave_prod_serv, 'clave_unidad', ci.clave_unidad)
                               from public.compras_items ci
                              where ci.grupo_id = v_grupo and ci.clave_prod_serv is not null
                                and public.normalizar_texto_sql(ci.descripcion) = public.normalizar_texto_sql(l.concepto)
                              order by ci.activo desc, ci.updated_at desc
                              limit 1))$v$;
begin
  if position(v_viejo in v_def) = 0 then
    raise exception 'fn_ov_para_facturar: no se encontró el texto a reemplazar';
  end if;
  execute replace(v_def, v_viejo, v_nuevo);
end $mig$;

-- Cambiar la empresa de una orden IA mientras se puede editar (2-dic-2026,
-- Mario por Laura: la IA-OC-0987 quedó en CSC y la obra "Structural
-- Reinforcement in TPB-A60" es de Ergodinova: "la empresa está equivocada y
-- hay que corregirla"). Antes fn_orden_ia_guardar respondía "No se cambia la
-- empresa de una orden; cancélala y haz otra", y en una inter empresa no se
-- podía rehacer porque la OV ya había consumido las partidas de origen.
-- Ahora el editor cambia la empresa (mismas reglas de edición: sin autorizar,
-- sin pagos ni entradas/salidas, quien la capturó o dirección, y la empresa
-- nueva tiene que estar en su alcance de captura). Si es inter empresa, la
-- contraparte se corrige sola: la OV ligada pasa a tener de cliente a la
-- empresa nueva (o la OC ligada, de proveedor), solo si todavía nombraba a la
-- empresa anterior. Se reescribe por reemplazo sobre la definición vigente.

do $x$
declare
  v_def text;
  v_nuevo text;
begin
  select pg_get_functiondef('public.fn_orden_ia_guardar(uuid, text, uuid, text, text, date, jsonb, text, text, date, text, text)'::regprocedure) into v_def;
  if position('-- cambio de empresa (2-dic-2026)' in v_def) > 0 then
    return;
  end if;
  v_nuevo := v_def;

  -- OC/OS
  v_nuevo := replace(v_nuevo,
    $a$      if v_oc.empresa_id <> p_empresa then raise exception 'No se cambia la empresa de una orden; cancélala y haz otra.'; end if;
$a$, '');
  v_nuevo := replace(v_nuevo,
    $a$        tipo = v_tipo, proveedor = btrim(p_contraparte), proyecto = nullif(btrim(coalesce(p_proyecto, '')), ''),$a$,
    $b$        empresa_id = p_empresa, tipo = v_tipo, proveedor = btrim(p_contraparte), proyecto = nullif(btrim(coalesce(p_proyecto, '')), ''),$b$);
  v_nuevo := replace(v_nuevo,
    $a$      execute 'dele' || 'te from public.ordenes_compra_lineas where orden_compra_id = $1' using v_id;$a$,
    $b$      -- cambio de empresa (2-dic-2026): la OV inter empresa ligada pasa a la empresa nueva como cliente.
      if v_oc.empresa_id <> p_empresa then
        update public.ordenes_venta ov
           set cliente = (select coalesce(nullif(btrim(e.razon_social), ''), e.nombre) from public.empresas e where e.id = p_empresa)
         where ov.cancelada_en is null and ov.fuente = 'acumulado'
           and (ov.id = v_oc.interempresa_ov_id or coalesce(v_oc.notas, '') ~ ('OV ' || ov.id_ov || '($|[^0-9])'))
           and public.fn_proveedor_clave(ov.cliente) in (
             select public.fn_proveedor_clave(coalesce(nullif(btrim(e.razon_social), ''), e.nombre)) from public.empresas e where e.id = v_oc.empresa_id
             union select public.fn_proveedor_clave(e.nombre) from public.empresas e where e.id = v_oc.empresa_id);
      end if;
      execute 'dele' || 'te from public.ordenes_compra_lineas where orden_compra_id = $1' using v_id;$b$);

  -- OV
  v_nuevo := replace(v_nuevo,
    $a$      if v_ov.empresa_id <> p_empresa then raise exception 'No se cambia la empresa de una orden; cancélala y haz otra.'; end if;
$a$, '');
  v_nuevo := replace(v_nuevo,
    $a$        cliente = btrim(p_contraparte), proyecto = nullif(btrim(coalesce(p_proyecto, '')), ''), total = v_total,$a$,
    $b$        empresa_id = p_empresa, cliente = btrim(p_contraparte), proyecto = nullif(btrim(coalesce(p_proyecto, '')), ''), total = v_total,$b$);
  v_nuevo := replace(v_nuevo,
    $a$      execute 'dele' || 'te from public.ordenes_venta_lineas where orden_venta_id = $1' using v_id;$a$,
    $b$      -- cambio de empresa (2-dic-2026): la OC/OS inter empresa ligada pasa a la empresa nueva como proveedor.
      if v_ov.empresa_id <> p_empresa then
        update public.ordenes_compra oc
           set proveedor = (select coalesce(nullif(btrim(e.razon_social), ''), e.nombre) from public.empresas e where e.id = p_empresa)
         where oc.rechazada_en is null and oc.fuente = 'acumulado' and oc.autorizada_en is null
           and (oc.interempresa_ov_id = v_id or coalesce(oc.notas, '') ~ ('OV ' || v_ov.id_ov || '($|[^0-9])'))
           and public.fn_proveedor_clave(oc.proveedor) in (
             select public.fn_proveedor_clave(coalesce(nullif(btrim(e.razon_social), ''), e.nombre)) from public.empresas e where e.id = v_ov.empresa_id
             union select public.fn_proveedor_clave(e.nombre) from public.empresas e where e.id = v_ov.empresa_id);
      end if;
      execute 'dele' || 'te from public.ordenes_venta_lineas where orden_venta_id = $1' using v_id;$b$);

  if position('No se cambia la empresa' in v_nuevo) > 0
     or position('empresa_id = p_empresa, tipo = v_tipo' in v_nuevo) = 0
     or position('empresa_id = p_empresa, cliente = btrim' in v_nuevo) = 0
     or position('set cliente = (select coalesce' in v_nuevo) = 0
     or position('set proveedor = (select coalesce' in v_nuevo) = 0 then
    raise exception 'fn_orden_ia_guardar: no se encontró el texto a reemplazar';
  end if;
  execute v_nuevo;
end $x$;

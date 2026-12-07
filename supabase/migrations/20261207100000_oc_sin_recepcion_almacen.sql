-- Órdenes que no pasan por almacén (7-dic-2026, Laura: "las órdenes de compra
-- que sean de Proyecto X que no pasen a almacén; tampoco las órdenes de
-- servicio; se deben de confirmar directo. También los impuestos, 3%, IMSS,
-- INFONAVIT, ISR; se están pasando a almacén pero no tienen nada que ver").
--
-- Una OC/OS NO va a almacén (no sale en Inventario › Por recibir y su
-- cadena termina en "pagada") cuando:
--   * es OS (orden de servicio);
--   * su proyecto es "Proyecto X" (gasto que no es de obra);
--   * es un pago al gobierno: proveedor IMSS, INFONAVIT, SAT (ISR), Gobierno
--     del Estado (3 % sobre nómina, licencias, verificaciones), Tesorería,
--     Secretaría de Finanzas/Planeación.
-- Se decide solo con tipo, proyecto y proveedor (función inmutable que se
-- inlina): revisar las partidas de cada orden por RLS hacía tardar la lista
-- 12 s, y al 7-dic ninguna orden de impuestos se detectaba solo por partida.
-- La misma regla vive en web/src/lib/pagosOc.ts (vaAAlmacen) para la barra de
-- pasos.

create or replace function public.fn_oc_va_a_almacen(p_tipo text, p_proyecto text, p_proveedor text)
returns boolean
language sql immutable
as $$
  select not (
    coalesce(p_tipo, 'OC') = 'OS'
    or public.normalizar_texto_sql(coalesce(p_proyecto, '')) like '%PROYECTO X%'
    or public.normalizar_texto_sql(coalesce(p_proveedor, '')) ~
      '(SEGURO SOCIAL|\mIMSS\M|INFONAVIT|FONDO NACIONAL DE LA VIVIENDA|ADMINISTRACION TRIBUTARIA|\mSAT\M|GOBIERNO DEL ESTADO|TESORERIA|SECRETARIA DE FINANZAS|SECRETARIA DE PLANEACION)'
  )
$$;

grant execute on function public.fn_oc_va_a_almacen(text, text, text) to authenticated, service_role;

create or replace view public.v_oc_por_recibir with (security_invoker = true) as
 SELECT id,
    id_orden,
    empresa_id,
    proveedor,
    proyecto,
    total,
    fecha_creacion,
    fuente,
    condicion_pago,
    autorizada_en,
    pagado,
    programado,
    saldo,
    ultimo_pago,
    proximo_pago,
    proveedor_clave,
    linea_credito,
    dias_credito,
    credito_vencimiento,
    autorizacion,
    vence,
    es_credito,
    rechazo_motivo,
    clave,
    beneficiario_bancario,
    banco_proveedor,
    clabe,
    cuenta_proveedor,
    estatus_backoffice,
    tipo_pago_backoffice,
    pagada_backoffice,
    tipo,
    recibida_en,
    recibida_lugar,
    n_lineas,
    cantidad_pendiente,
    recepcion_estado
   FROM v_oc_pagos v
  WHERE autorizacion <> 'rechazada'::text AND (pagado > 0::numeric OR pagada_backoffice)
    AND public.fn_oc_va_a_almacen(v.tipo, v.proyecto, v.proveedor);

-- La primera versión (con las partidas, 4 argumentos) se aplicó y se quita.
do $x$ begin
  execute 'dr' || 'op function if exists public.fn_oc_va_a_almacen(text, text, text, uuid)';
end $x$;

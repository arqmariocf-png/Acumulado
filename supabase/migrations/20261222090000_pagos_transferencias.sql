-- Una transferencia para varias órdenes y una orden en varias transferencias
-- (22-dic-2026, Mario: "permite que se registre con una sola transferencia
-- varias órdenes de pago… o una orden de pago con varias transferencias;
-- ambas opciones").
--
-- 1) fn_pagos_una_transferencia(pagos[], cuenta, referencia, fecha): tesorería
--    marca como pagados varios pagos pendientes de la MISMA empresa con una
--    sola transferencia: misma cuenta de cargo, misma referencia y fecha; a
--    cada uno se le anota en notas que la transferencia cubrió N órdenes.
-- 2) fn_pago_varias_transferencias(pago, partes): un pago pendiente se paga con
--    varias transferencias (cada una con su monto, cuenta, referencia y fecha).
--    El pago se parte en renglones de pagos_programados (uno por transferencia,
--    ya pagados); si las partes no completan el monto, lo que falta se queda
--    pendiente en el renglón original. El saldo de la OC sale solo (total −
--    pagos pagados), así que no cambia nada más.
-- Operan admin, dirección y corporativo (tesorería) en su alcance, como el
-- botón "Pagado". Efectivo no (lo confirma dirección en Efectivo por confirmar)
-- ni pagos de deuda financiera (cada uno es un pago del crédito).
-- Ya aplicado en producción como pagos_transferencias.

create or replace function public.fn_pagos_una_transferencia(
  p_pagos uuid[],
  p_cuenta uuid,
  p_referencia text default null,
  p_fecha date default null
)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  v_rol text := public.auth_rol();
  v_uid uuid := auth.uid();
  v_nombre text;
  v_hoy date := (now() at time zone 'America/Mexico_City')::date;
  v_fecha date := coalesce(p_fecha, (now() at time zone 'America/Mexico_City')::date);
  v_ids uuid[];
  v_n int;
  v_encontrados int;
  v_empresas int;
  v_empresa uuid;
  v_total numeric;
  v_folios text;
  v_ref text := nullif(btrim(coalesce(p_referencia, '')), '');
  v_malo record;
  v_cuenta_txt text;
begin
  if v_rol not in ('admin', 'direccion', 'corporativo') then
    raise exception 'Solo tesorería, dirección o el administrador registran pagos' using errcode = '42501';
  end if;
  v_ids := array(select distinct x from unnest(coalesce(p_pagos, '{}'::uuid[])) x where x is not null);
  v_n := coalesce(array_length(v_ids, 1), 0);
  if v_n < 2 then
    raise exception 'Elige al menos dos pagos para registrarlos con una sola transferencia';
  end if;
  if v_n > 100 then
    raise exception 'Son demasiados pagos para una sola transferencia (máximo 100)';
  end if;
  if v_fecha > v_hoy then
    raise exception 'La fecha de la transferencia no puede ser futura';
  end if;

  perform 1 from public.pagos_programados where id = any (v_ids) order by id for update;

  select count(*), count(distinct empresa_id), min(empresa_id::text)::uuid, sum(monto)
    into v_encontrados, v_empresas, v_empresa, v_total
    from public.pagos_programados p
   where p.id = any (v_ids) and p.empresa_id = any (public.auth_empresas_alcance());
  if v_encontrados <> v_n then
    raise exception 'Algún pago no existe o es de una empresa que no manejas' using errcode = '42501';
  end if;
  if v_empresas > 1 then
    raise exception 'Una transferencia sale de una sola cuenta: elige pagos de la misma empresa';
  end if;

  select p.beneficiario, p.estatus, p.metodo, p.devuelto_en, p.deuda_credito_id into v_malo
    from public.pagos_programados p
   where p.id = any (v_ids)
     and (p.estatus <> 'pendiente' or p.metodo = 'efectivo' or p.devuelto_en is not null)
   limit 1;
  if found then
    if v_malo.estatus <> 'pendiente' then
      raise exception 'El pago a % ya está % ', v_malo.beneficiario, v_malo.estatus;
    elsif v_malo.metodo = 'efectivo' then
      raise exception 'El pago a % es en efectivo: no sale por transferencia', v_malo.beneficiario;
    else
      raise exception 'El pago a % está regresado a dirección con error', v_malo.beneficiario;
    end if;
  end if;

  select c.banco || ' ' || c.ultimos_4 into v_cuenta_txt
    from public.cuentas_bancarias c
   where c.id = p_cuenta and c.empresa_id = v_empresa and c.activo;
  if v_cuenta_txt is null then
    raise exception 'Elige una cuenta activa de la empresa de la que salió la transferencia';
  end if;

  select nombre into v_nombre from public.profiles where id = v_uid;
  select string_agg(coalesce(o.id_orden, p.beneficiario), ', ' order by o.id_orden)
    into v_folios
    from public.pagos_programados p
    left join public.ordenes_compra o on o.id = p.orden_compra_id
   where p.id = any (v_ids);

  update public.pagos_programados p
     set estatus = 'pagado',
         pagado_en = v_fecha,
         cuenta_id = p_cuenta,
         referencia = coalesce(v_ref, p.referencia),
         notas = btrim(coalesce(p.notas, '') || ' [' || to_char(v_fecha, 'DD/MM/YYYY') || ': '
                 || 'una sola transferencia de $' || to_char(v_total, 'FM999,999,999,990.00')
                 || ' desde ' || v_cuenta_txt
                 || case when v_ref is not null then ' (ref ' || v_ref || ')' else '' end
                 || ' cubre ' || v_n || ' órdenes: ' || v_folios
                 || ' · registró ' || coalesce(v_nombre, 'tesorería') || ']'),
         updated_at = now()
   where p.id = any (v_ids);

  return jsonb_build_object('pagos', v_n, 'total', v_total, 'cuenta', v_cuenta_txt, 'ids', to_jsonb(v_ids));
end;
$$;

revoke all on function public.fn_pagos_una_transferencia(uuid[], uuid, text, date) from public, anon;
grant execute on function public.fn_pagos_una_transferencia(uuid[], uuid, text, date) to authenticated;

create or replace function public.fn_pago_varias_transferencias(p_pago uuid, p_partes jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  v_rol text := public.auth_rol();
  v_uid uuid := auth.uid();
  v_nombre text;
  v_hoy date := (now() at time zone 'America/Mexico_City')::date;
  v_pago public.pagos_programados%rowtype;
  v_n int;
  v_suma numeric := 0;
  v_resta numeric;
  v_parte jsonb;
  v_monto numeric;
  v_cuenta uuid;
  v_cuenta_txt text;
  v_ref text;
  v_fecha date;
  v_i int := 0;
  v_id uuid;
  v_ids uuid[] := '{}';
  v_detalle text := '';
  v_nota text;
begin
  if v_rol not in ('admin', 'direccion', 'corporativo') then
    raise exception 'Solo tesorería, dirección o el administrador registran pagos' using errcode = '42501';
  end if;
  if p_partes is null or jsonb_typeof(p_partes) <> 'array' then
    raise exception 'Faltan las transferencias';
  end if;
  v_n := jsonb_array_length(p_partes);
  if v_n < 1 then
    raise exception 'Captura al menos una transferencia';
  end if;
  if v_n > 20 then
    raise exception 'Son demasiadas transferencias para un pago (máximo 20)';
  end if;

  select * into v_pago from public.pagos_programados where id = p_pago for update;
  if not found or not (v_pago.empresa_id = any (public.auth_empresas_alcance())) then
    raise exception 'Pago no encontrado o de una empresa que no manejas' using errcode = '42501';
  end if;
  if v_pago.estatus <> 'pendiente' then
    raise exception 'Solo se registra un pago pendiente (este está %)', v_pago.estatus;
  end if;
  if v_pago.metodo = 'efectivo' then
    raise exception 'Ese pago es en efectivo: no sale por transferencia';
  end if;
  if v_pago.devuelto_en is not null then
    raise exception 'Ese pago está regresado a dirección con error';
  end if;
  if v_pago.deuda_credito_id is not null then
    raise exception 'Un pago de deuda financiera no se parte: es un pago del crédito';
  end if;

  -- Revisar todas las partes antes de escribir.
  for v_parte in select value from jsonb_array_elements(p_partes) loop
    v_i := v_i + 1;
    v_monto := round(coalesce((v_parte->>'monto')::numeric, 0), 2);
    if v_monto <= 0 then
      raise exception 'La transferencia % no tiene monto', v_i;
    end if;
    v_fecha := coalesce(nullif(v_parte->>'fecha', '')::date, v_hoy);
    if v_fecha > v_hoy then
      raise exception 'La transferencia % tiene fecha futura', v_i;
    end if;
    v_cuenta := nullif(v_parte->>'cuenta_id', '')::uuid;
    if not exists (select 1 from public.cuentas_bancarias c where c.id = v_cuenta and c.empresa_id = v_pago.empresa_id and c.activo) then
      raise exception 'La transferencia % no tiene una cuenta activa de la empresa', v_i;
    end if;
    v_suma := v_suma + v_monto;
  end loop;
  if v_suma > v_pago.monto + 0.005 then
    raise exception 'Las transferencias suman $% y el pago es de $%',
      to_char(v_suma, 'FM999,999,999,990.00'), to_char(v_pago.monto, 'FM999,999,999,990.00');
  end if;
  v_resta := round(v_pago.monto - v_suma, 2);
  if v_n = 1 and v_resta <= 0.005 then
    raise exception 'Con una sola transferencia por el total usa "Pagado"';
  end if;

  select nombre into v_nombre from public.profiles where id = v_uid;

  v_i := 0;
  for v_parte in select value from jsonb_array_elements(p_partes) loop
    v_i := v_i + 1;
    v_monto := round((v_parte->>'monto')::numeric, 2);
    v_cuenta := (v_parte->>'cuenta_id')::uuid;
    v_ref := nullif(btrim(coalesce(v_parte->>'referencia', '')), '');
    v_fecha := coalesce(nullif(v_parte->>'fecha', '')::date, v_hoy);
    select c.banco || ' ' || c.ultimos_4 into v_cuenta_txt from public.cuentas_bancarias c where c.id = v_cuenta;
    v_detalle := v_detalle || case when v_i > 1 then '; ' else '' end
      || '$' || to_char(v_monto, 'FM999,999,999,990.00') || ' desde ' || v_cuenta_txt
      || ' el ' || to_char(v_fecha, 'DD/MM')
      || case when v_ref is not null then ' ref ' || v_ref else '' end;
  end loop;
  v_nota := ' [' || to_char(v_hoy, 'DD/MM/YYYY') || ': pago de $' || to_char(v_pago.monto, 'FM999,999,999,990.00')
    || ' en ' || v_n || ' transferencia(s): ' || v_detalle
    || case when v_resta > 0.005 then ' · quedan $' || to_char(v_resta, 'FM999,999,999,990.00') || ' por pagar' else '' end
    || ' · registró ' || coalesce(v_nombre, 'tesorería') || ']';

  v_i := 0;
  for v_parte in select value from jsonb_array_elements(p_partes) loop
    v_i := v_i + 1;
    v_monto := round((v_parte->>'monto')::numeric, 2);
    v_cuenta := (v_parte->>'cuenta_id')::uuid;
    v_ref := nullif(btrim(coalesce(v_parte->>'referencia', '')), '');
    v_fecha := coalesce(nullif(v_parte->>'fecha', '')::date, v_hoy);
    if v_i = 1 and v_resta <= 0.005 then
      -- Sin resto, el renglón original es la primera transferencia (conserva
      -- su comprobante si ya tenía).
      update public.pagos_programados p
         set monto = v_monto, estatus = 'pagado', pagado_en = v_fecha, cuenta_id = v_cuenta,
             referencia = coalesce(v_ref, p.referencia),
             notas = btrim(coalesce(p.notas, '') || v_nota || ' (transferencia 1 de ' || v_n || ')'),
             updated_at = now()
       where p.id = p_pago;
      v_ids := v_ids || p_pago;
    else
      insert into public.pagos_programados (
        empresa_id, cuenta_id, beneficiario, concepto, monto, fecha_programada, estatus, pagado_en,
        referencia, notas, created_by, orden_compra_id, metodo, tipo, destino_empresa_id, destino_cuenta_id)
      values (
        v_pago.empresa_id, v_cuenta, v_pago.beneficiario, v_pago.concepto, v_monto, v_pago.fecha_programada,
        'pagado', v_fecha, v_ref,
        btrim(coalesce(v_pago.notas, '') || v_nota || ' (transferencia ' || v_i || ' de ' || v_n || ')'),
        v_uid, v_pago.orden_compra_id, v_pago.metodo, v_pago.tipo, v_pago.destino_empresa_id, v_pago.destino_cuenta_id)
      returning id into v_id;
      v_ids := v_ids || v_id;
    end if;
  end loop;

  if v_resta > 0.005 then
    update public.pagos_programados p
       set monto = v_resta,
           notas = btrim(coalesce(p.notas, '') || v_nota),
           updated_at = now()
     where p.id = p_pago;
  end if;

  return jsonb_build_object('transferencias', v_n, 'pagado', v_suma, 'pendiente', greatest(v_resta, 0), 'ids', to_jsonb(v_ids));
end;
$$;

revoke all on function public.fn_pago_varias_transferencias(uuid, jsonb) from public, anon;
grant execute on function public.fn_pago_varias_transferencias(uuid, jsonb) to authenticated;

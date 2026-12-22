-- Préstamos programados que se clasifican solos (22-dic-2026, Mario: "permite
-- que Laura cuando programa el pago se seleccione si es préstamo entre empresas
-- para que se clasifique en automático").
--
-- Laura programa préstamos y traspasos en Programación de pagos
-- (pagos_programados tipo 'prestamo' | 'traspaso', con destino_empresa_id). En
-- la práctica usaba "Préstamo" también dentro de la misma empresa (pago de
-- tarjeta, entre sus propias cuentas) y "Traspaso" para préstamos reales entre
-- empresas (ERG → AEP $1.3 M "PRESTAMO"). Regla nueva: préstamo entre empresas =
-- tipo 'prestamo' con destino de OTRA empresa (la pantalla lo pide con una
-- casilla, prendida de fábrica cuando las empresas son distintas).
--
-- Al quedar pagado (y cada hora, para los estados de cuenta que llegan después)
-- fn_prestamos_ligar_pagos busca en el banco el cargo de la empresa que paga y el
-- abono de la que recibe (mismo monto, ±4/5 días de la fecha de pago, la cuenta
-- elegida si la hay, el más cercano) y los deja "N/A - PRESTAMO INTERCOMPAÑIA",
-- resueltos, con la empresa contraparte; los liga en
-- pagos_programados.movimiento_cargo_id / _abono_id. Nunca toca un movimiento
-- con factura ligada (F-/FM-) ni una etiqueta puesta a mano: solo lo que está sin
-- conciliar, ya es préstamo o lo clasificó el sistema por regla
-- ("Clasificado automáticamente").
-- Ya aplicado en producción como prestamos_desde_pagos.

alter table public.pagos_programados
  add column if not exists movimiento_cargo_id uuid,
  add column if not exists movimiento_abono_id uuid;

create index if not exists pagos_programados_movimiento_cargo_idx on public.pagos_programados (movimiento_cargo_id) where movimiento_cargo_id is not null;
create index if not exists pagos_programados_movimiento_abono_idx on public.pagos_programados (movimiento_abono_id) where movimiento_abono_id is not null;

-- Lo programado como "traspaso" a OTRA empresa era préstamo (concepto
-- "PRESTAMO" / "DEVOLUCION DE PRESTAMO").
update public.pagos_programados
   set tipo = 'prestamo'
 where tipo = 'traspaso'
   and destino_empresa_id is not null
   and destino_empresa_id <> empresa_id
   and estatus <> 'cancelado';

create or replace function public.fn_movimiento_clasificable_prestamo(p_factura text, p_estado text, p_observacion text)
returns boolean
language sql immutable as $$
  select p_factura is null
      or p_factura = 'N/A - PRESTAMO INTERCOMPAÑIA'
      or coalesce(p_estado, '') <> 'resuelto'
      or (p_factura like 'N/A - %' and coalesce(p_observacion, '') ilike 'Clasificado automáticamente%')
$$;

create or replace function public.fn_prestamos_ligar_pagos_interno(p_pago uuid default null)
returns integer
language plpgsql volatile security definer set search_path = public as $$
declare
  r record;
  v_fecha date;
  v_mov uuid;
  v_n integer := 0;
begin
  for r in
    select pp.*
      from public.pagos_programados pp
     where pp.tipo = 'prestamo'
       and pp.estatus = 'pagado'
       and pp.destino_empresa_id is not null
       and pp.destino_empresa_id <> pp.empresa_id
       and (pp.movimiento_cargo_id is null or pp.movimiento_abono_id is null)
       and (p_pago is null or pp.id = p_pago)
     order by coalesce(pp.pagado_en, pp.fecha_programada)
  loop
    v_fecha := coalesce(r.pagado_en, r.fecha_programada);

    if r.movimiento_cargo_id is null then
      select m.id into v_mov
        from public.movimientos m
       where m.empresa_id = r.empresa_id
         and (r.cuenta_id is null or m.cuenta_id = r.cuenta_id)
         and m.cargo_total = r.monto
         and m.fecha_pago between v_fecha - 4 and v_fecha + 5
         and public.fn_movimiento_clasificable_prestamo(m.factura, m.estado_clasificacion, m.observacion)
         and (m.empresa_contraparte_id is null or m.empresa_contraparte_id = r.destino_empresa_id)
         and not exists (select 1 from public.pagos_programados o where o.movimiento_cargo_id = m.id)
       order by (upper(coalesce(m.nombre_razon_social, '')) ~ '(PRESTAMO|PRÉSTAMO|DEVOLUCI|TRASPASO|SPEI|TRANSFER|TERCERO)') desc,
                abs(m.fecha_pago - v_fecha), m.created_at
       limit 1;
      if v_mov is not null then
        update public.movimientos
           set factura = 'N/A - PRESTAMO INTERCOMPAÑIA',
               estado_clasificacion = 'resuelto',
               empresa_contraparte_id = r.destino_empresa_id,
               observacion = 'Préstamo programado en pagos: ' || coalesce(r.beneficiario, '')
         where id = v_mov;
        update public.pagos_programados set movimiento_cargo_id = v_mov where id = r.id;
        v_n := v_n + 1;
      end if;
    end if;

    if r.movimiento_abono_id is null then
      v_mov := null;
      select m.id into v_mov
        from public.movimientos m
       where m.empresa_id = r.destino_empresa_id
         and (r.destino_cuenta_id is null or m.cuenta_id = r.destino_cuenta_id)
         and m.abono_total = r.monto
         and m.fecha_pago between v_fecha - 4 and v_fecha + 5
         and public.fn_movimiento_clasificable_prestamo(m.factura, m.estado_clasificacion, m.observacion)
         and (m.empresa_contraparte_id is null or m.empresa_contraparte_id = r.empresa_id)
         and not exists (select 1 from public.pagos_programados o where o.movimiento_abono_id = m.id)
       order by (upper(coalesce(m.nombre_razon_social, '')) ~ '(PRESTAMO|PRÉSTAMO|DEVOLUCI|TRASPASO|SPEI|TRANSFER|TERCERO)') desc,
                abs(m.fecha_pago - v_fecha), m.created_at
       limit 1;
      if v_mov is not null then
        update public.movimientos
           set factura = 'N/A - PRESTAMO INTERCOMPAÑIA',
               estado_clasificacion = 'resuelto',
               empresa_contraparte_id = r.empresa_id,
               observacion = 'Préstamo programado en pagos: ' || coalesce(r.beneficiario, '')
         where id = v_mov;
        update public.pagos_programados set movimiento_abono_id = v_mov where id = r.id;
        v_n := v_n + 1;
      end if;
    end if;
    v_mov := null;
  end loop;
  return v_n;
end;
$$;

revoke all on function public.fn_prestamos_ligar_pagos_interno(uuid) from public, anon, authenticated;

-- Al quedar pagado (o al marcarse como préstamo ya pagado) se busca de una vez.
create or replace function public.tg_pagos_programados_prestamo_ligar()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.tipo = 'prestamo' and new.estatus = 'pagado' and new.destino_empresa_id is not null and new.destino_empresa_id <> new.empresa_id then
    perform public.fn_prestamos_ligar_pagos_interno(new.id);
  end if;
  return null;
end;
$$;

drop trigger if exists pagos_programados_prestamo_ligar on public.pagos_programados;
create trigger pagos_programados_prestamo_ligar
  after insert or update of estatus, tipo, pagado_en, monto, cuenta_id, destino_cuenta_id on public.pagos_programados
  for each row execute function public.tg_pagos_programados_prestamo_ligar();

-- La corrida de cada hora y el botón de la pantalla: primero lo programado
-- (prueba más fuerte) y luego lo que dice el banco.
create or replace function public.fn_prestamos_aplicar_sugeridas()
returns integer
language plpgsql volatile security definer set search_path = public as $$
declare
  v_n integer;
  v_p integer;
begin
  if auth.uid() is not null and public.auth_rol() not in ('admin', 'direccion', 'corporativo') then
    raise exception 'Solo dirección, tesorería o el administrador clasifican préstamos' using errcode = '42501';
  end if;
  v_p := public.fn_prestamos_ligar_pagos_interno(null);
  update public.movimientos m
     set empresa_contraparte_id = s.empresa_sugerida_id,
         comentarios = btrim(coalesce(m.comentarios, '') || ' | Contraparte detectada por ' || s.motivo)
    from public.fn_prestamos_sugerencias() s
   where m.id = s.movimiento_id
     and m.empresa_contraparte_id is null
     and s.empresa_sugerida_id is not null;
  get diagnostics v_n = row_count;
  return v_n + v_p;
end;
$$;

revoke all on function public.fn_prestamos_aplicar_sugeridas() from public, anon;
grant execute on function public.fn_prestamos_aplicar_sugeridas() to authenticated;

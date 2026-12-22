-- Préstamos entre empresas para Laura (22-dic-2026, Mario: "permite a Laura ver
-- los préstamos entre empresas"). Laura (dirección) ya entraba a la pantalla y
-- veía los 398 movimientos con etiqueta "N/A - PRESTAMO INTERCOMPAÑIA", pero solo
-- 1 tenía empresa contraparte: el saldo entre empresas salía vacío, y la
-- contraparte solo se podía poner en Reportes especiales con update directo a
-- movimientos (dirección no lo tiene).
--
-- 1) fn_prestamos_sugerencias(): la contraparte que dice el propio banco, en
--    orden: el RFC de otra empresa del grupo en el concepto, su nombre
--    (ERGODINOVA, CONSTRUCTORA SUPERVI…, CLAVICON…) o el movimiento espejo en
--    la cuenta de otra empresa del grupo (mismo monto, dirección contraria,
--    ±3 días). Solo cuando apunta a UNA empresa.
-- 2) fn_prestamos_aplicar_sugeridas(): la aplica a lo que no tiene contraparte
--    (pg_cron cada hora al minuto 55 y botón en la pantalla).
-- 3) fn_movimiento_contraparte(mov, empresa): la pone o corrige a mano
--    admin, dirección o corporativo en su alcance.
-- 4) v_prestamos_intercompania trae el concepto del banco y la cuenta.
-- Ya aplicado en producción como prestamos_contraparte.

create or replace function public.fn_prestamo_patron_empresa(p_codigo text)
returns text
language sql immutable as $$
  select case p_codigo
    when 'AEP' then 'ACEROS Y ENVASADOS|ACEROS Y ENV|ACEROS'
    when 'CSC' then 'CONSTRUCTORA SUPERVI|CONSTRUCTORA, SUPERVI|CONSTRUCTORA SUP|CSC LOMA'
    when 'ERG' then 'ERGODINOVA'
    when 'LRT' then 'LOMA RACING'
    when 'MCC' then 'CLAVICON|MALLAS Y CLAVOS'
    when 'MCF' then 'MARIO CONTRERAS|CONTRERAS FARFAN'
    when 'QX' then 'QX SOLUCIONES|QX SOL'
    when 'VBB' then 'BALKEN|VIGUETA BOVEDILLA'
    else null end
$$;

create or replace function public.fn_prestamos_sugerencias()
returns table (movimiento_id uuid, empresa_sugerida_id uuid, motivo text)
language sql stable security definer set search_path = public as $$
  with permitido as (
    select auth.uid() is null or public.auth_rol() in ('admin', 'direccion', 'corporativo') as ok
  ),
  p as materialized (
    select m.id, m.empresa_id, m.fecha_pago, m.cargo_total, coalesce(m.cargo_total, m.abono_total) as monto,
           upper(coalesce(m.nombre_razon_social, '') || ' ' || coalesce(m.referencia_numero, '') || ' ' || coalesce(m.observacion, '')) as txt,
           e.grupo_id
      from public.movimientos m
      join public.empresas e on e.id = m.empresa_id
     where m.factura = 'N/A - PRESTAMO INTERCOMPAÑIA'
       and m.empresa_contraparte_id is null
       and (select ok from permitido)
       and (auth.uid() is null or m.empresa_id = any (public.auth_empresas_alcance()))
  ),
  emp as (
    select e.id, e.grupo_id, upper(e.rfc) as rfc, public.fn_prestamo_patron_empresa(e.codigo) as patron
      from public.empresas e
     where e.activo
  ),
  por_rfc as (
    select p.id, array_agg(distinct e.id) as ids
      from p join emp e on e.grupo_id = p.grupo_id and e.id <> p.empresa_id and e.rfc is not null and length(e.rfc) >= 12 and position(e.rfc in p.txt) > 0
     group by p.id
  ),
  por_nombre as (
    select p.id, array_agg(distinct e.id) as ids
      from p join emp e on e.grupo_id = p.grupo_id and e.id <> p.empresa_id and e.patron is not null and p.txt ~ ('(' || e.patron || ')')
     group by p.id
  ),
  por_espejo as (
    select p.id, array_agg(distinct b.empresa_id) as ids
      from p
      join public.movimientos b on b.empresa_id <> p.empresa_id
       and coalesce(b.cargo_total, b.abono_total) = p.monto
       and b.fecha_pago between p.fecha_pago - 3 and p.fecha_pago + 3
       and ((p.cargo_total is not null) <> (b.cargo_total is not null))
      join emp e on e.id = b.empresa_id and e.grupo_id = p.grupo_id
     group by p.id
  )
  select p.id,
         coalesce(case when array_length(r.ids, 1) = 1 then r.ids[1] end,
                  case when array_length(n.ids, 1) = 1 then n.ids[1] end,
                  case when array_length(s.ids, 1) = 1 then s.ids[1] end),
         case when array_length(r.ids, 1) = 1 then 'el RFC en el concepto del banco'
              when array_length(n.ids, 1) = 1 then 'el nombre en el concepto del banco'
              else 'el movimiento espejo en la cuenta de la otra empresa' end
    from p
    left join por_rfc r on r.id = p.id
    left join por_nombre n on n.id = p.id
    left join por_espejo s on s.id = p.id
   where array_length(r.ids, 1) = 1 or array_length(n.ids, 1) = 1 or array_length(s.ids, 1) = 1
$$;

revoke all on function public.fn_prestamos_sugerencias() from public, anon;
grant execute on function public.fn_prestamos_sugerencias() to authenticated;

create or replace function public.fn_prestamos_aplicar_sugeridas()
returns integer
language plpgsql volatile security definer set search_path = public as $$
declare
  v_n integer;
begin
  if auth.uid() is not null and public.auth_rol() not in ('admin', 'direccion', 'corporativo') then
    raise exception 'Solo dirección, tesorería o el administrador clasifican préstamos' using errcode = '42501';
  end if;
  update public.movimientos m
     set empresa_contraparte_id = s.empresa_sugerida_id,
         comentarios = btrim(coalesce(m.comentarios, '') || ' | Contraparte detectada por ' || s.motivo)
    from public.fn_prestamos_sugerencias() s
   where m.id = s.movimiento_id
     and m.empresa_contraparte_id is null
     and s.empresa_sugerida_id is not null;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke all on function public.fn_prestamos_aplicar_sugeridas() from public, anon;
grant execute on function public.fn_prestamos_aplicar_sugeridas() to authenticated;

create or replace function public.fn_movimiento_contraparte(p_movimiento uuid, p_empresa uuid)
returns void
language plpgsql volatile security definer set search_path = public as $$
declare
  v_mov public.movimientos%rowtype;
  v_grupo uuid;
begin
  if public.auth_rol() not in ('admin', 'direccion', 'corporativo') then
    raise exception 'Solo dirección, tesorería o el administrador clasifican préstamos' using errcode = '42501';
  end if;
  select * into v_mov from public.movimientos where id = p_movimiento for update;
  if not found or not (v_mov.empresa_id = any (public.auth_empresas_alcance())) then
    raise exception 'Movimiento no encontrado o de una empresa que no manejas' using errcode = '42501';
  end if;
  if v_mov.factura is distinct from 'N/A - PRESTAMO INTERCOMPAÑIA' then
    raise exception 'Ese movimiento no está clasificado como préstamo entre empresas';
  end if;
  if p_empresa is not null then
    select grupo_id into v_grupo from public.empresas where id = v_mov.empresa_id;
    if p_empresa = v_mov.empresa_id or not exists (select 1 from public.empresas e where e.id = p_empresa and e.grupo_id = v_grupo) then
      raise exception 'La contraparte debe ser otra empresa del grupo';
    end if;
  end if;
  update public.movimientos set empresa_contraparte_id = p_empresa where id = p_movimiento;
end;
$$;

revoke all on function public.fn_movimiento_contraparte(uuid, uuid) from public, anon;
grant execute on function public.fn_movimiento_contraparte(uuid, uuid) to authenticated;

create or replace view public.v_prestamos_intercompania with (security_invoker = true) as
 select m.id,
    m.empresa_id,
    e1.nombre as empresa_nombre,
    m.empresa_contraparte_id,
    e2.nombre as empresa_contraparte_nombre,
    m.fecha_pago,
    m.cargo_total,
    m.abono_total,
    coalesce(m.cargo_total, m.abono_total) as monto,
        case
            when m.empresa_contraparte_id is null then null::uuid
            when m.cargo_total is not null then m.empresa_id
            else m.empresa_contraparte_id
        end as acreedor_id,
        case
            when m.empresa_contraparte_id is null then null::uuid
            when m.cargo_total is not null then m.empresa_contraparte_id
            else m.empresa_id
        end as deudor_id,
    m.nombre_razon_social as concepto,
    m.cuenta_id
   from movimientos m
     join empresas e1 on e1.id = m.empresa_id
     left join empresas e2 on e2.id = m.empresa_contraparte_id
  where m.factura = 'N/A - PRESTAMO INTERCOMPAÑIA';

grant select on public.v_prestamos_intercompania to authenticated;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('prestamos-contraparte-horario', '55 * * * *', 'select public.fn_prestamos_aplicar_sugeridas()');
  end if;
end $$;

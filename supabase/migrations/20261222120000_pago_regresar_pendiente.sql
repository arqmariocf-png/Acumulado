-- Regresar un pago marcado como pagado por error a pendiente (22-dic-2026,
-- Mario: "quitar el comprobante a la 1445 y dejarla como pendiente de pago;
-- dale la habilidad a Lau de poderlas eliminar en caso de equivocarse").
-- Quita el comprobante y la confirmación (el archivo se queda en Storage),
-- deja el pago pendiente sin fecha de pago y anota el motivo. Admin,
-- dirección o corporativo en su alcance. El pago de un crédito de deuda
-- financiera se deshace allá (el trigger de deuda lo impide aquí).
create or replace function public.fn_pago_regresar_pendiente(p_pago uuid, p_motivo text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_rol text := public.auth_rol();
  v_nombre text;
  v_pago public.pagos_programados%rowtype;
begin
  if v_rol not in ('admin', 'direccion', 'corporativo') then
    raise exception 'Solo tesorería, dirección o el administrador regresan un pago a pendiente' using errcode = '42501';
  end if;
  if btrim(coalesce(p_motivo, '')) = '' then
    raise exception 'Escribe por qué se regresa a pendiente';
  end if;
  select * into v_pago from public.pagos_programados where id = p_pago for update;
  if not found or not (v_pago.empresa_id = any (public.auth_empresas_alcance())) then
    raise exception 'Pago no encontrado o de una empresa que no manejas' using errcode = '42501';
  end if;
  if v_pago.estatus <> 'pagado' then
    raise exception 'Ese pago no está marcado como pagado';
  end if;

  select nombre into v_nombre from public.profiles where id = auth.uid();
  update public.pagos_programados p
     set estatus = 'pendiente',
         pagado_en = null,
         comprobante_path = null, comprobante_nombre = null, comprobante_en = null, comprobante_por = null,
         confirmado_en = null, confirmado_por = null,
         notas = btrim(coalesce(p.notas, '') || ' [' || to_char(now() at time zone 'America/Mexico_City', 'DD/MM/YYYY')
                 || ': ' || coalesce(v_nombre, 'usuario') || ' regresó el pago a pendiente'
                 || case when v_pago.comprobante_nombre is not null then ' y quitó el comprobante "' || v_pago.comprobante_nombre || '"' else '' end
                 || ': ' || btrim(p_motivo) || ']'),
         updated_at = now()
   where p.id = p_pago;

  return jsonb_build_object('ok', true, 'quito_comprobante', v_pago.comprobante_path is not null);
end;
$$;

revoke all on function public.fn_pago_regresar_pendiente(uuid, text) from public, anon;
grant execute on function public.fn_pago_regresar_pendiente(uuid, text) to authenticated;

-- OV facturada por fuera (29-dic-2026, Mario: "agrega una opción para marcar
-- que una OV ya está facturada porque hay algunas excepciones que se facturan
-- por fuera y se duplican al facturarlas en nuestro sistema").
--
-- La marca vive en la OV; mientras esté puesta no se abre el timbrado
-- (fn_ov_para_facturar la rechaza) y la lista de órdenes muestra
-- "Facturada por fuera" en lugar del botón Facturar. Marcan y quitan los
-- mismos que facturan (auth_opera_facturacion). Cada cambio queda anotado en
-- las notas de la OV.

alter table public.ordenes_venta
  add column if not exists facturada_fuera_en timestamptz,
  add column if not exists facturada_fuera_por uuid references public.profiles (id),
  add column if not exists facturada_fuera_por_nombre text,
  add column if not exists facturada_fuera_folio text,
  add column if not exists facturada_fuera_nota text;

create or replace function public.fn_ov_marcar_facturada_fuera(p_ov uuid, p_folio text, p_nota text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ov record;
  v_nombre text;
  v_folio text := nullif(btrim(coalesce(p_folio, '')), '');
  v_nota text := nullif(btrim(coalesce(p_nota, '')), '');
begin
  if not public.auth_opera_facturacion() then
    raise exception 'Sin permiso para marcar facturas' using errcode = '42501';
  end if;
  select o.id, o.id_ov, o.empresa_id, o.cancelada_en, o.facturada_fuera_en into v_ov
    from public.ordenes_venta o where o.id = p_ov;
  if v_ov.id is null or not public.empresa_en_alcance(v_ov.empresa_id) then
    raise exception 'La orden de venta no existe o no tienes acceso';
  end if;
  if v_ov.cancelada_en is not null then raise exception 'La orden de venta está cancelada'; end if;
  if v_ov.facturada_fuera_en is not null then raise exception 'La orden de venta ya está marcada como facturada por fuera'; end if;
  if exists (select 1 from public.facturas_emitidas f where f.orden_venta_id = p_ov and f.estado = 'timbrada') then
    raise exception 'La orden de venta ya tiene una factura timbrada en el sistema';
  end if;
  if v_folio is null and v_nota is null then
    raise exception 'Escribe el folio o UUID de la factura, o una nota de dónde se facturó';
  end if;
  select nombre into v_nombre from public.profiles where id = auth.uid();
  update public.ordenes_venta
     set facturada_fuera_en = now(),
         facturada_fuera_por = auth.uid(),
         facturada_fuera_por_nombre = v_nombre,
         facturada_fuera_folio = v_folio,
         facturada_fuera_nota = v_nota,
         notas = concat_ws(E'\n', nullif(notas, ''),
           format('[%s: %s la marcó facturada por fuera%s%s]', to_char(now() at time zone 'America/Mexico_City', 'DD/MM/YYYY'),
                  coalesce(v_nombre, 'alguien'), case when v_folio is not null then ' · factura ' || v_folio else '' end,
                  case when v_nota is not null then ' · ' || v_nota else '' end))
   where id = p_ov;
end;
$$;

create or replace function public.fn_ov_quitar_facturada_fuera(p_ov uuid, p_motivo text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ov record;
  v_nombre text;
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
begin
  if not public.auth_opera_facturacion() then
    raise exception 'Sin permiso para marcar facturas' using errcode = '42501';
  end if;
  select o.id, o.empresa_id, o.facturada_fuera_en into v_ov from public.ordenes_venta o where o.id = p_ov;
  if v_ov.id is null or not public.empresa_en_alcance(v_ov.empresa_id) then
    raise exception 'La orden de venta no existe o no tienes acceso';
  end if;
  if v_ov.facturada_fuera_en is null then raise exception 'La orden de venta no está marcada como facturada por fuera'; end if;
  if v_motivo is null then raise exception 'Escribe por qué se quita la marca'; end if;
  select nombre into v_nombre from public.profiles where id = auth.uid();
  update public.ordenes_venta
     set facturada_fuera_en = null, facturada_fuera_por = null, facturada_fuera_por_nombre = null,
         facturada_fuera_folio = null, facturada_fuera_nota = null,
         notas = concat_ws(E'\n', nullif(notas, ''),
           format('[%s: %s quitó la marca de facturada por fuera · %s]', to_char(now() at time zone 'America/Mexico_City', 'DD/MM/YYYY'),
                  coalesce(v_nombre, 'alguien'), v_motivo))
   where id = p_ov;
end;
$$;

revoke all on function public.fn_ov_marcar_facturada_fuera(uuid, text, text) from public, anon;
revoke all on function public.fn_ov_quitar_facturada_fuera(uuid, text) from public, anon;
grant execute on function public.fn_ov_marcar_facturada_fuera(uuid, text, text) to authenticated;
grant execute on function public.fn_ov_quitar_facturada_fuera(uuid, text) to authenticated;

-- Con la marca puesta no se abre el timbrado (reemplazo sobre la definición vigente).
do $$
declare
  v_def text := pg_get_functiondef('public.fn_ov_para_facturar(uuid)'::regprocedure);
  v_ancla text := 'if v_ov.id is null then raise exception ''La orden de venta no existe o no tienes acceso''; end if;';
begin
  if position('facturada_fuera_en' in v_def) > 0 then return; end if;
  if position(v_ancla in v_def) = 0 then
    raise exception 'fn_ov_para_facturar: no se encontró el texto a reemplazar';
  end if;
  v_def := replace(v_def, v_ancla, v_ancla || E'\n  if exists (select 1 from public.ordenes_venta x where x.id = v_ov.id and x.facturada_fuera_en is not null) then\n    raise exception ''Esta orden de venta ya está marcada como facturada por fuera; quita la marca si de verdad hay que timbrarla aquí'';\n  end if;');
  execute v_def;
end $$;

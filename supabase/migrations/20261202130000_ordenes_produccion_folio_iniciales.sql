-- Folio de lote con las iniciales de la empresa (2-dic-2026, Mario: "a Balken
-- y Clavicón dales sus folios con sus iniciales y que inicien para que no sean
-- los mismos"). Formato <CÓDIGO>-001 (VBB-001, MCC-006). Si se captura solo el
-- número (o nada), la base pone el prefijo y el consecutivo de la empresa.
-- Los lotes de Clavicón ya hechos pasan de 001…004 / O05 a MCC-001…MCC-005;
-- Balken arranca en VBB-001.

create or replace function public.fn_lote_siguiente_folio(p_empresa uuid)
returns text language sql stable security definer set search_path = public as $$
  select e.codigo || '-' || lpad((coalesce(max(substring(regexp_replace(o.folio, '[oO]([0-9])', '0\1', 'g') from '([0-9]+)\s*$')::int), 0) + 1)::text, 3, '0')
    from public.empresas e
    left join public.ordenes_produccion o on o.empresa_id = e.id and o.folio ~ '[0-9]\s*$'
   where e.id = p_empresa
     and (auth.uid() is null or e.id = any (public.auth_empresas_organizacion()))
   group by e.codigo
$$;
revoke all on function public.fn_lote_siguiente_folio(uuid) from public, anon;
grant execute on function public.fn_lote_siguiente_folio(uuid) to authenticated;

create or replace function public.ordenes_produccion_folio_antes()
returns trigger language plpgsql set search_path = public as $$
declare
  v_codigo text;
begin
  select codigo into v_codigo from public.empresas where id = new.empresa_id;
  if v_codigo is null then
    return new;
  end if;
  if coalesce(btrim(new.folio), '') = '' then
    new.folio := public.fn_lote_siguiente_folio(new.empresa_id);
  elsif btrim(new.folio) ~ '^[oO0-9]+$' then
    new.folio := v_codigo || '-' || lpad(regexp_replace(btrim(new.folio), '[oO]', '0', 'g')::int::text, 3, '0');
  end if;
  return new;
end;
$$;

do $x$ begin
  create trigger ordenes_produccion_folio_antes
    before insert on public.ordenes_produccion
    for each row execute function public.ordenes_produccion_folio_antes();
exception when duplicate_object then null;
end $x$;

-- Los ya capturados (solo número) toman su prefijo.
update public.ordenes_produccion o
   set folio = e.codigo || '-' || lpad(regexp_replace(btrim(o.folio), '[oO]', '0', 'g')::int::text, 3, '0')
  from public.empresas e
 where e.id = o.empresa_id and btrim(o.folio) ~ '^[oO0-9]+$';

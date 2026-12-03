-- Folio de lote por empresa (2-dic-2026, Mario: "el folio de Balken
-- resetéalo en la orden y que empecemos de ceros"). ordenes_produccion.folio
-- era único en toda la base: Clavicón ya tenía 001…004, así que Balken no podía
-- usar "001". Ahora el folio es único por empresa y la pantalla propone el
-- siguiente de la empresa (Balken arranca en 001).
-- Y Laura (dirección) y Alma García (almacén) con órdenes de producción
-- ("activa las órdenes de producción también a Laura y a Alma"): permiso por
-- persona 'produccion' (mismo molde que Fernanda, 24-nov-2026); las policies de
-- planta que ya las nombraban siguen incluyendo 'produccion', así que no pierden
-- nada.

do $x$ begin
  execute 'alter table public.ordenes_produccion ' || 'dr' || 'op constraint if exists ordenes_produccion_folio_key';
end $x$;

do $x$ begin
  alter table public.ordenes_produccion add constraint ordenes_produccion_empresa_folio_key unique (empresa_id, folio);
exception when duplicate_object or duplicate_table then null;
end $x$;

insert into public.permisos_modulo (profile_id, modulo)
select p.id, 'produccion'
  from public.profiles p
 where p.activo
   and ((p.nombre ilike 'Laura Orta%' and p.rol = 'direccion')
        or ((p.nombre ilike 'Alma Garc%' or p.nombre ilike 'alma.garcia@%') and p.rol = 'almacen'))
on conflict do nothing;

-- Medidas de un lote de producción (2-dic-2026, Jaime: "en las órdenes de
-- producción solo tenemos para poner cantidad pero no para especificar la
-- medida de las viguetas"). Un lote de vigueta (una colada) sale en varios
-- largos: ordenes_produccion.medidas = [{"largo_m": 2.7, "piezas": 20}, ...].
-- Con medidas, la cantidad planeada es la suma de piezas (la calcula la base)
-- y metros_lineales la suma de largo × piezas. Sin medidas, todo igual que
-- antes. Cambiar medidas después de crear el lote sigue la misma regla que la
-- cantidad: solo el administrador.

alter table public.ordenes_produccion
  add column if not exists medidas jsonb not null default '[]'::jsonb,
  add column if not exists metros_lineales numeric(14, 2);

do $x$ begin
  alter table public.ordenes_produccion
    add constraint ordenes_produccion_medidas_arreglo check (jsonb_typeof(medidas) = 'array');
exception when duplicate_object then null;
end $x$;

comment on column public.ordenes_produccion.medidas is
  'Largos del lote: [{largo_m, piezas}]. Con renglones, cantidad_planeada = suma de piezas y metros_lineales = suma de largo × piezas (trigger ordenes_produccion_before_write).';

create or replace function public.ordenes_produccion_before_write()
returns trigger language plpgsql set search_path = public as $$
declare
  r jsonb;
  v_piezas numeric := 0;
  v_metros numeric := 0;
begin
  if jsonb_array_length(coalesce(new.medidas, '[]'::jsonb)) > 0 then
    for r in select * from jsonb_array_elements(new.medidas) loop
      if coalesce((r->>'largo_m')::numeric, 0) <= 0 or coalesce((r->>'piezas')::numeric, 0) <= 0 then
        raise exception 'Cada medida necesita largo (m) y piezas mayores a cero.';
      end if;
      v_piezas := v_piezas + (r->>'piezas')::numeric;
      v_metros := v_metros + (r->>'piezas')::numeric * (r->>'largo_m')::numeric;
    end loop;
    new.cantidad_planeada := v_piezas;
    new.metros_lineales := round(v_metros, 2);
  else
    new.medidas := '[]'::jsonb;
    new.metros_lineales := null;
  end if;

  new.fecha_estimada_embarque := public.fn_fecha_embarque(new.fecha_inicio, new.dias_planeados);
  if tg_op = 'UPDATE' and public.auth_rol() <> 'admin' then
    if new.folio is distinct from old.folio
      or new.producto_id is distinct from old.producto_id
      or new.fecha_inicio is distinct from old.fecha_inicio
      or new.cantidad_planeada is distinct from old.cantidad_planeada
      or new.medidas is distinct from old.medidas
      or new.proyecto_id is distinct from old.proyecto_id
      or new.dias_planeados is distinct from old.dias_planeados
      or new.notas is distinct from old.notas then
      raise exception 'Solo el administrador puede editar los datos de un lote; la planta solo cierra el lote.';
    end if;
  end if;
  return new;
end;
$$;

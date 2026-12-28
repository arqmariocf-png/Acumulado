-- Actividades recurrentes con corresponsables (28-dic-2026, Mario: "agrega a
-- Belén en las tarjetas también", minuta de altas y bajas). Una recurrente
-- solo admitía un supervisor; ahora lleva también `corresponsables` y cada
-- tarjeta generada los hereda (ven la tarjeta, comentan y les llega el aviso).
-- Ya aplicado en producción como `recurrentes_corresponsables`.

alter table public.actividades_recurrentes
  add column if not exists corresponsables uuid[] not null default '{}';

create or replace function public.fn_generar_actividades_recurrentes(p_fecha date default null)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_hoy date := coalesce(p_fecha, (now() at time zone 'America/Mexico_City')::date);
  v_ultimo int := extract(day from (date_trunc('month', v_hoy) + interval '1 month - 1 day'))::int;
  v_a public.actividades_recurrentes%rowtype;
  v_columna uuid;
  v_tarjeta uuid;
  v_n int := 0;
begin
  for v_a in
    select * from public.actividades_recurrentes a
    where a.activa
      and case a.frecuencia
            when 'semanal' then extract(isodow from v_hoy)::int = any (a.dias_semana)
            when 'mensual' then extract(day from v_hoy)::int = least(a.dia_mes, v_ultimo)
            when 'unica' then a.fecha_unica = v_hoy
            else false
          end
      and not exists (select 1 from public.actividades_recurrentes_generadas g where g.actividad_id = a.id and g.fecha = v_hoy)
  loop
    select c.id into v_columna from public.tablero_columnas c where c.tablero_id = v_a.tablero_id order by c.orden limit 1;
    if v_columna is null then continue; end if;
    insert into public.tarjetas (tablero_id, columna_id, titulo, descripcion, asignado_a, supervisor_id,
                                 corresponsables, creado_por, fecha_limite)
    values (v_a.tablero_id, v_columna,
            case when v_a.frecuencia = 'unica' then v_a.titulo else v_a.titulo || ' · ' || to_char(v_hoy, 'DD/MM') end,
            v_a.descripcion, v_a.asignado_a, v_a.supervisor_id,
            coalesce(v_a.corresponsables, '{}'::uuid[]),
            coalesce(v_a.creado_por, v_a.asignado_a), v_hoy)
    returning id into v_tarjeta;
    insert into public.actividades_recurrentes_generadas (actividad_id, fecha, tarjeta_id) values (v_a.id, v_hoy, v_tarjeta);
    if v_a.frecuencia = 'unica' then
      update public.actividades_recurrentes set activa = false where id = v_a.id;
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke all on function public.fn_generar_actividades_recurrentes(date) from public, anon, authenticated;

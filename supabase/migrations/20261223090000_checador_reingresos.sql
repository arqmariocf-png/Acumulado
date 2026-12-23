-- Segundo ingreso del día en Tiempos y checador (23-dic-2026, Eréndira: "no
-- se ve en su reporte el segundo ingreso a trabajar"). Quien marca salida y
-- vuelve a marcar entrada el mismo día (Eric: 09:36 → 15:38, 16:41 → 18:27)
-- salía solo con la primera entrada y la última salida, y el rato fuera se
-- contaba como trabajado. fn_reporte_rh_tiempos: cada salida seguida de una
-- entrada (≥ 2 min; menos es doble clic) va en `detalle.reingresos`
-- ("15:38 → 16:41") y ese tiempo (`fuera_min`) se resta de las horas cuando
-- quedó antes de la última salida. Reemplazo de texto sobre la definición
-- vigente: falla si no encuentra lo que cambia. Ya aplicado en producción.
do $migracion$
declare
  v_def text := pg_get_functiondef('public.fn_reporte_rh_tiempos(date,date)'::regprocedure);
  v_nueva text;
begin
  if position('fuera_min' in v_def) > 0 then
    return;
  end if;
  v_nueva := replace(v_def,
$a$  dia as (
    select m.profile_id, m.d,$a$,
$b$  m_ord as (
    select m.profile_id, m.d, m.tipo, m.t,
           lag(m.tipo) over w as tipo_ant, lag(m.t) over w as t_ant,
           max(m.t) filter (where m.tipo = 'salida') over (partition by m.profile_id, m.d) as ultima_salida
    from m
    where not m.anulada and m.tipo in ('entrada', 'salida')
    window w as (partition by m.profile_id, m.d order by m.t)
  ),
  fuera as (
    select o.profile_id, o.d,
           coalesce(round(sum(extract(epoch from (o.t - o.t_ant)) / 60) filter (where o.t < o.ultima_salida)), 0)::int as fuera_min,
           string_agg(to_char(o.t_ant, 'HH24:MI') || ' → ' || to_char(o.t, 'HH24:MI'), ', ' order by o.t) as reingresos
    from m_ord o
    where o.tipo = 'entrada' and o.tipo_ant = 'salida' and o.t - o.t_ant >= interval '2 minutes'
    group by o.profile_id, o.d
  ),
  dia as (
    select m.profile_id, m.d,$b$);
  if v_nueva = v_def then raise exception 'No encontré el CTE dia'; end if;
  v_def := v_nueva;

  v_nueva := replace(v_def,
$a$                            then extract(epoch from (d.comida_fin - d.comida_inicio)) / 60 else 0 end)::int
                else null end as minutos,$a$,
$b$                            then extract(epoch from (d.comida_fin - d.comida_inicio)) / 60 else 0 end
                     - coalesce(f.fuera_min, 0))::int
                else null end as minutos,
           coalesce(f.fuera_min, 0) as fuera_min, f.reingresos,$b$);
  if v_nueva = v_def then raise exception 'No encontré el cálculo de minutos'; end if;
  v_def := v_nueva;

  v_nueva := replace(v_def,
$a$    from dia d join pers2 p on p.profile_id = d.profile_id
  ),$a$,
$b$    from dia d join pers2 p on p.profile_id = d.profile_id
    left join fuera f on f.profile_id = d.profile_id and f.d = d.d
  ),$b$);
  if v_nueva = v_def then raise exception 'No encontré el join de dia_c'; end if;
  v_def := v_nueva;

  v_nueva := replace(v_def,
$a$        'minutos', x.minutos, 'comida_min', x.comida_min, 'retardo_min', x.retardo_min,$a$,
$b$        'minutos', x.minutos, 'comida_min', x.comida_min, 'retardo_min', x.retardo_min,
        'reingresos', x.reingresos, 'fuera_min', x.fuera_min,$b$);
  if v_nueva = v_def then raise exception 'No encontré el detalle'; end if;

  execute v_nueva;
end
$migracion$;

-- Segunda parte (aplicada como checador_reingresos_2_despues_de_entrar): solo
-- cuenta como reingreso una salida que va después de la primera entrada del
-- día (una salida de madrugada del turno anterior daba horas negativas).
do $migracion$
declare
  v_def text := pg_get_functiondef('public.fn_reporte_rh_tiempos(date,date)'::regprocedure);
  v_nueva text;
begin
  if position('primera_entrada' in v_def) > 0 then return; end if;
  v_nueva := replace(v_def,
$a$           max(m.t) filter (where m.tipo = 'salida') over (partition by m.profile_id, m.d) as ultima_salida$a$,
$b$           max(m.t) filter (where m.tipo = 'salida') over (partition by m.profile_id, m.d) as ultima_salida,
           min(m.t) filter (where m.tipo = 'entrada') over (partition by m.profile_id, m.d) as primera_entrada$b$);
  if v_nueva = v_def then raise exception 'No encontré m_ord'; end if;
  v_def := v_nueva;
  v_nueva := replace(v_def,
$a$    where o.tipo = 'entrada' and o.tipo_ant = 'salida' and o.t - o.t_ant >= interval '2 minutes'$a$,
$b$    where o.tipo = 'entrada' and o.tipo_ant = 'salida' and o.t - o.t_ant >= interval '2 minutes'
      and o.t_ant > o.primera_entrada$b$);
  if v_nueva = v_def then raise exception 'No encontré fuera'; end if;
  execute v_nueva;
end
$migracion$;

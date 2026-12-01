-- RH (1-dic-2026, Mario con RH):
-- 1. "Cuando realizan el contrato por tiempo indefinido se les activa una
--    ventana de duración en días, cosas que no necesita": duracion_dias es
--    opcional para 'laboral_indeterminado' (obligatoria en los demás) y su
--    fecha_fin (generada) queda en null. Las vistas y funciones que comparan
--    contra fecha_fin la toman como sin fin.
-- 2. "Eréndira sería la única que pueda editar sueldos erróneos capturados por
--    Raúl": permiso por persona 'rh_sueldos' (permisos_modulo). Cambiar los
--    salarios o la frecuencia de un contrato ya capturado solo lo hacen quien
--    tiene ese permiso, el admin y el director general; queda quién y cuándo.
-- 3. "En los trabajadores pon su talla": personal.talla_camisa,
--    talla_pantalon, talla_calzado.
-- 4. La proyección de nómina semanal y el prorrateo de costo por obra usan el
--    salario real (fiscal + no fiscal).
-- (Ya aplicado en producción como contratos_indefinidos_sueldos_tallas.)

-- 1. Duración opcional en indeterminado -------------------------------------
alter table public.contrataciones alter column duracion_dias drop not null;
alter table public.contrataciones
  add constraint contrataciones_duracion_segun_tipo
    check (tipo_contrato = 'laboral_indeterminado' or duracion_dias is not null);
update public.contrataciones set duracion_dias = null where tipo_contrato = 'laboral_indeterminado';

do $$
declare
  v text;
  f record;
  def text;
begin
  -- Vistas: c.fecha_fin -> sin fin cuando es null.
  foreach v in array array['v_prorrateo_semanal_personal', 'v_asistencia_semanal_personal'] loop
    def := pg_get_viewdef(('public.' || v)::regclass);
    def := replace(def, 'c.fecha_fin', 'COALESCE(c.fecha_fin, ''infinity''::date)');
    -- El prorrateo de costo por obra va con el salario real.
    if v = 'v_prorrateo_semanal_personal' then
      def := replace(def, 'round(((c.sueldo_semanal / (7)::numeric)', 'round(((c.sueldo_total_semanal / (7)::numeric)');
      def := replace(def, ', c.sueldo_semanal;', ', c.sueldo_total_semanal;');
    end if;
    if def not like '%infinity%' then
      raise exception '%: no se encontró el texto a reemplazar', v;
    end if;
    execute format('create or replace view public.%I as %s', v, def);
    execute format('alter view public.%I set (security_invoker = true)', v);
  end loop;

  def := pg_get_viewdef('public.v_proyeccion_nomina_semanal'::regclass);
  def := replace(def, '(c.fecha_fin)::timestamp with time zone', '(COALESCE(c.fecha_fin, ''infinity''::date))::timestamp with time zone');
  def := replace(def, 'sum(c.sueldo_semanal)', 'sum(c.sueldo_total_semanal)');
  if def not like '%infinity%' or def not like '%sueldo_total_semanal%' then
    raise exception 'v_proyeccion_nomina_semanal: no se encontró el texto a reemplazar';
  end if;
  execute 'create or replace view public.v_proyeccion_nomina_semanal as ' || def;
  execute 'alter view public.v_proyeccion_nomina_semanal set (security_invoker = true)';

  -- Función: semana de nómina contra checador.
  select pg_get_functiondef('public.fn_nomina_semanal_checador'::regproc) into def;
  if def not like '%c.fecha_fin >= p_semana%' then
    raise exception 'fn_nomina_semanal_checador: no se encontró el texto a reemplazar';
  end if;
  execute replace(def, 'c.fecha_fin >= p_semana', 'coalesce(c.fecha_fin, ''infinity''::date) >= p_semana');
end $$;

-- 2. Corrección de sueldos solo con permiso 'rh_sueldos' ----------------------
alter table public.permisos_modulo drop constraint if exists permisos_modulo_modulo_check;
alter table public.permisos_modulo add constraint permisos_modulo_modulo_check
  check (modulo = any (array['inventario', 'produccion', 'precios', 'requisiciones', 'tareas', 'proyectos', 'bbva',
    'comedor', 'legal', 'checador', 'contabilidad', 'tesoreria', 'punto_venta', 'compras', 'cotizador', 'herramienta',
    'cumplimiento', 'caja', 'logistica', 'rh', 'seguridad', 'monitoreo', 'pu_autoriza', 'rh_sueldos']));

alter table public.contrataciones
  add column if not exists sueldo_corregido_en timestamptz,
  add column if not exists sueldo_corregido_por_nombre text;

create or replace function public.auth_corrige_sueldos()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles pr
    where pr.id = auth.uid() and not pr.espectador
      and (pr.rol = 'admin' or exists (select 1 from public.permisos_modulo pm where pm.profile_id = pr.id and pm.modulo = 'rh_sueldos'))
  );
$$;

revoke all on function public.auth_corrige_sueldos() from public, anon;
grant execute on function public.auth_corrige_sueldos() to authenticated;

create or replace function public.contrataciones_guarda_sueldos()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (new.sueldo_periodo, new.sueldo_no_fiscal_periodo, new.sueldo_semanal, new.frecuencia_pago)
     is distinct from (old.sueldo_periodo, old.sueldo_no_fiscal_periodo, old.sueldo_semanal, old.frecuencia_pago) then
    if auth.uid() is not null and not public.auth_corrige_sueldos() then
      raise exception 'Solo quien tiene permiso para corregir sueldos puede cambiar los salarios de un contrato ya capturado.';
    end if;
    new.sueldo_corregido_en := now();
    new.sueldo_corregido_por_nombre := (select nombre from public.profiles where id = auth.uid());
  end if;
  return new;
end;
$$;

revoke all on function public.contrataciones_guarda_sueldos() from public, anon, authenticated;

create trigger contrataciones_guarda_sueldos
  before update on public.contrataciones
  for each row execute function public.contrataciones_guarda_sueldos();

insert into public.permisos_modulo (profile_id, modulo)
select id, 'rh_sueldos' from public.profiles
where nombre = 'Eréndira Solis Tecuatl' and rol = 'rh'
on conflict do nothing;

-- 3. Tallas ------------------------------------------------------------------
alter table public.personal
  add column if not exists talla_camisa text,
  add column if not exists talla_pantalon text,
  add column if not exists talla_calzado text;

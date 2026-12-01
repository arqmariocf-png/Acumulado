-- Contrataciones: salario fiscal opcional, salario real (suma) y baja del
-- contrato por RH (1-dic-2026, Mario con RH: "el salario fiscal debe poder
-- ser no obligatorio y ponle una casilla que no se modifique donde al
-- capturar ambos salarios los sume"; "al área de recursos humanos déjalos dar
-- la baja del contrato del personal").
--
-- 1. sueldo_periodo (fiscal) ya era opcional en la tabla; sueldo_semanal (el
--    semanal del fiscal, lo usan contrato impreso, finiquito y reportes) deja
--    de ser obligatorio. Al menos uno de los dos salarios tiene que ir.
-- 2. sueldo_total_periodo / sueldo_total_semanal = fiscal + no fiscal,
--    calculadas por la base (nadie las captura).
-- 3. Baja del contrato: estatus 'rescindido' con fecha, motivo y quién. Las
--    policies de update ya dejaban a RH (rol rh o permiso rh) y admin; el
--    trigger guarda quién y cuándo, y regresar a 'vigente' limpia la baja.
-- (Ya aplicado en producción como contrataciones_salario_real_y_baja.)

alter table public.contrataciones alter column sueldo_semanal drop not null;

alter table public.contrataciones
  add column if not exists sueldo_total_periodo numeric
    generated always as (coalesce(sueldo_periodo, 0) + coalesce(sueldo_no_fiscal_periodo, 0)) stored,
  add column if not exists sueldo_total_semanal numeric
    generated always as (
      case when frecuencia_pago = 'quincenal'
        then round((coalesce(sueldo_periodo, 0) + coalesce(sueldo_no_fiscal_periodo, 0)) * 24 / 52, 2)
        else coalesce(sueldo_periodo, 0) + coalesce(sueldo_no_fiscal_periodo, 0)
      end) stored,
  add column if not exists baja_fecha date,
  add column if not exists baja_motivo text,
  add column if not exists baja_por uuid references auth.users(id),
  add column if not exists baja_por_nombre text,
  add column if not exists baja_en timestamptz;

alter table public.contrataciones
  add constraint contrataciones_algun_salario
    check (coalesce(sueldo_periodo, 0) + coalesce(sueldo_no_fiscal_periodo, 0) > 0),
  add constraint contrataciones_no_fiscal_positivo
    check (sueldo_no_fiscal_periodo is null or sueldo_no_fiscal_periodo >= 0),
  add constraint contrataciones_baja_completa
    check (estatus <> 'rescindido' or (baja_fecha is not null and nullif(trim(baja_motivo), '') is not null));

create index if not exists contrataciones_baja_por_idx on public.contrataciones (baja_por);

create or replace function public.contrataciones_baja_antes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.estatus = 'rescindido' and (tg_op = 'INSERT' or old.estatus is distinct from 'rescindido') then
    new.baja_en := now();
    new.baja_por := auth.uid();
    new.baja_por_nombre := (select nombre from public.profiles where id = auth.uid());
  elsif new.estatus <> 'rescindido' and tg_op = 'UPDATE' and old.estatus = 'rescindido' then
    new.baja_fecha := null;
    new.baja_motivo := null;
    new.baja_en := null;
    new.baja_por := null;
    new.baja_por_nombre := null;
  end if;
  return new;
end;
$$;

revoke all on function public.contrataciones_baja_antes() from public, anon, authenticated;

create trigger contrataciones_baja_antes
  before insert or update of estatus on public.contrataciones
  for each row execute function public.contrataciones_baja_antes();

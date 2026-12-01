-- Herramienta asignada a una persona (1-dic-2026, Mario: "la herramienta se
-- asigna a una persona en específico; debo poder elegir a quién y cuál
-- herramienta de las que están en inventario se asignan").
-- 1. fn_herramienta_asignar: la obra deja de ser obligatoria (sin solicitud
--    de por medio). La pieza queda a cargo de la persona; con obra, también en
--    la obra.
-- 2. fn_herramienta_personas(): a quién se le puede asignar = personal activo
--    de la organización (tenga o no cuenta) + cuentas activas sin expediente,
--    con lo que ya tiene a su cargo. Solo para quien opera herramienta.
-- (Ya aplicado en producción como herramienta_asignar_persona.)

do $$
declare
  def text;
begin
  select pg_get_functiondef('public.fn_herramienta_asignar'::regproc) into def;
  if def not like '%if v_proy.id is null then raise exception ''Elige la obra.''; end if;%'
     or def not like '%if not (v_proy.empresa_id = any (public.auth_empresas_organizacion())) then%' then
    raise exception 'fn_herramienta_asignar: no se encontró el texto a reemplazar';
  end if;
  def := replace(def,
    'if v_proy.id is null then raise exception ''Elige la obra.''; end if;',
    'if p_proyecto is not null and v_proy.id is null then raise exception ''La obra no existe.''; end if;');
  def := replace(def,
    'if not (v_proy.empresa_id = any (public.auth_empresas_organizacion())) then',
    'if v_proy.id is not null and not (v_proy.empresa_id = any (public.auth_empresas_organizacion())) then');
  execute def;
end $$;

create or replace function public.fn_herramienta_personas()
returns table (
  personal_id uuid,
  profile_id uuid,
  nombre text,
  puesto text,
  empresa text,
  piezas_a_cargo integer
)
language sql
stable
security definer
set search_path = public
as $$
  with org as (
    select pr.grupo_id from public.profiles pr where pr.id = auth.uid()
  ),
  gente as (
    select pe.id as personal_id, pe.profile_id, pe.nombre, pe.puesto,
           (select e.codigo from public.contrataciones c join public.empresas e on e.id = c.empresa_id
             where c.personal_id = pe.id order by c.fecha_inicio desc limit 1) as empresa
      from public.personal pe
     where pe.activo and pe.grupo_id = (select grupo_id from org)
    union all
    select null::uuid, pr.id, pr.nombre, null::text, e.codigo
      from public.profiles pr
      left join public.empresas e on e.id = pr.empresa_id
     where pr.activo and pr.rol <> 'pendiente' and not pr.espectador
       and pr.grupo_id = (select grupo_id from org)
       and nullif(btrim(pr.nombre), '') is not null and pr.nombre not like '%@%'
       and not exists (select 1 from public.personal pe where pe.profile_id = pr.id and pe.activo)
  )
  select g.personal_id, g.profile_id, g.nombre, g.puesto, g.empresa,
         (select count(*)::int from public.herramientas h
           where h.estado = 'asignada'
             and ((g.profile_id is not null and h.responsable_id = g.profile_id)
                  or (h.responsable_id is null and public.normalizar_texto_sql(h.responsable_nombre) = public.normalizar_texto_sql(g.nombre))))
    from gente g
   where public.auth_opera_herramienta()
   order by g.nombre;
$$;

revoke all on function public.fn_herramienta_personas() from public, anon;
grant execute on function public.fn_herramienta_personas() to authenticated;

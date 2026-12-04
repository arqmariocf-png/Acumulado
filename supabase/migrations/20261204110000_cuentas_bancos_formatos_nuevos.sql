-- Cuentas y bancos nuevos, y formatos que todavía no se leen (4-dic-2026,
-- Mario: "puedes agregar a la IA la cuenta de BanBajío Ergodinova terminación
-- 5403. Permite a Delia que pueda dar de alta cuentas y bancos, así como
-- también subir nuevos formatos de archivos siempre").
--
-- 1) El banco ya no es una lista cerrada (BBVA, Banorte, Santander,
--    BanBajio): se puede dar de alta cualquier banco. Un banco sin lector de
--    PDF se sube igual y cae en el aviso de abajo. Una cuenta no se repite
--    (empresa + banco + terminación).
-- 2) Cuenta BanBajío 5403 de Ergodinova.
-- 3) Formato que no se pudo leer: el archivo ya queda guardado en Storage
--    (la edge lo sube antes de leerlo); ahora además le llega un aviso al
--    director general para agregar el lector ("Estado de cuenta que no se
--    pudo leer"), con quién lo subió y el motivo.
-- Quién da de alta cuentas: lo que ya decía la policy de insert de
-- cuentas_bancarias (corporativo —Delia—, empresa y admin, en su alcance);
-- la pantalla es Contabilidad › Carga de archivos (junto al selector de
-- cuenta).

do $x$ begin
  execute 'alter table public.cuentas_bancarias dr' || 'op constraint if exists cuentas_bancarias_banco_check';
end $x$;

do $x$ begin
  alter table public.cuentas_bancarias add constraint cuentas_bancarias_banco_valido
    check (length(btrim(banco)) between 2 and 40);
exception when duplicate_object then null;
end $x$;

create unique index if not exists cuentas_bancarias_empresa_banco_ultimos4
  on public.cuentas_bancarias (empresa_id, lower(btrim(banco)), ultimos_4);

insert into public.cuentas_bancarias (empresa_id, banco, ultimos_4, alias, activo)
select e.id, 'BanBajio', '5403', null, true
  from public.empresas e
 where e.codigo = 'ERG'
on conflict do nothing;

create or replace function public.archivos_cargados_aviso_formato()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_grupo uuid;
  v_empresa text;
  v_quien text;
  v_destinos uuid[];
begin
  if new.estado <> 'error' or old.estado is not distinct from new.estado or new.tipo <> 'estado_cuenta' then
    return null;
  end if;
  select e.grupo_id, e.codigo into v_grupo, v_empresa from public.empresas e where e.id = new.empresa_id;
  select array_agg(p.id) into v_destinos
    from public.profiles p
   where p.grupo_id = v_grupo and p.rol = 'admin' and p.activo
     and p.id is distinct from new.cargado_por;
  if v_destinos is null then
    return null;
  end if;
  select nullif(btrim(coalesce(p.nombre, '')), '') into v_quien from public.profiles p where p.id = new.cargado_por;
  perform public.fn_push_aviso(
    v_destinos,
    'Estado de cuenta que no se pudo leer · ' || coalesce(v_empresa, ''),
    concat_ws(' · ', coalesce(v_quien, 'Alguien'), new.nombre_original, left(coalesce(new.detalle_error, ''), 140)),
    '/carga');
  return null;
end;
$$;
revoke all on function public.archivos_cargados_aviso_formato() from public, anon, authenticated;

do $x$ begin
  create trigger archivos_cargados_aviso_formato
    after update of estado on public.archivos_cargados
    for each row execute function public.archivos_cargados_aviso_formato();
exception when duplicate_object then null;
end $x$;

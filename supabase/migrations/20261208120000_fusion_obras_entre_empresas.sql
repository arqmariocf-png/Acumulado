-- Fusionar obras de distinta empresa del grupo (8-dic-2026, Laura: "no me
-- deja fusionar las últimas dos y son lo mismo": "Refuerzo estructural AUDI"
-- de MCF y "Structural Reinforcement in TPB-A60" de ERG).
-- fn_proyectos_fusionar solo aceptaba obras de la misma empresa. Ahora basta
-- con que la vieja sea de la misma organización. Lo que se mueve conserva su
-- empresa (una requisición de MCF sigue siendo de MCF), y el gasto de la obra
-- sigue contando solo las OC/OS de la empresa que contrata (la de la obra que
-- se conserva), como se decidió el 4-nov.
do $x$
declare
  v_def text;
  v_nuevo text;
begin
  select pg_get_functiondef('public.fn_proyectos_fusionar(uuid, uuid[], text)'::regprocedure) into v_def;
  v_nuevo := replace(v_def,
    $t$    if o.empresa_id <> d.empresa_id then
      raise exception 'La obra "%" es de otra empresa; solo se fusionan obras de la misma empresa', o.nombre;
    end if;$t$,
    $t$    if not (o.empresa_id = any (public.auth_empresas_organizacion())) then
      raise exception 'La obra "%" no es de tu organización', o.nombre using errcode = '42501';
    end if;$t$);
  if v_nuevo = v_def then
    raise exception 'No se encontró la regla de misma empresa en fn_proyectos_fusionar';
  end if;
  execute v_nuevo;
end $x$;

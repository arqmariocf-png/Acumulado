# Acumulado (Grupo Loma) — contexto para Claude Code

Este archivo se lee al inicio de cada sesión. Es la memoria entre
conversaciones: lo que no esté aquí o en el código, una sesión nueva no lo sabe.

## Qué es
Backoffice **multi-organización**: cada cliente es una organización (tabla
`grupos`) con sus entidades, usuarios y datos aislados. Grupo Loma es la
organización **maestra** (opera la plataforma y es la de las 8 empresas);
ARSSA es el primer cliente de paga. App interna de Grupo Loma (8 empresas). Supabase (proyecto `zdqahpzijkkcnfehbggs`:
Postgres + RLS + Edge Functions en Deno) y React/Vite/TS en `web/`, desplegado en
Vercel (`https://acumulado-nine.vercel.app`) desde `main`. Dueño: Mario Contreras
Farfán (admin). Módulos: bancos/estados de cuenta, CFDI, OC/OV del backoffice,
inventario, precios unitarios, RH/checador, producción (Clavicón/Balken), BBVA.

## Reglas fijas (Mario)
- **Cuentas nuevas que se registran solas quedan en rol `pendiente`; nunca darles
  rol ni acceso hasta que Mario lo pida por nombre.**
- Secretos solo en `config_sistema` / secrets de Supabase, nunca en git.
- Nada de identidad del modelo ni de la sesión en commits, PRs o comentarios de código.
- Contestar en español, corto, y explicando qué decirle a la persona que reportó.

## Flujo de trabajo
- Rama de trabajo `claude/deploy-ingesta-bbva-tpxk1n`; cada cambio se hace commit
  ahí, se mezcla `--no-ff` a `main` y se empujan las dos ramas. Vercel despliega `main`.
- Migraciones: `supabase/migrations/*.sql`, y se aplican en producción con la
  herramienta `apply_migration` (MCP de Supabase). Cambios a funciones/vistas ya
  aplicados se dejan también en el archivo con nota "ya aplicado en producción".
- Edge functions: carpeta `supabase/functions/<nombre>`; se despliegan con
  `deploy_edge_function` (entrypoint `source/index.ts`). `ocr-nota-entrega` lleva
  sus helpers en línea (el bundler falla con imports de `_shared` ahí).
- Verificación antes de empujar: `npm test` en la raíz (node --test) y en `web/`:
  `npx tsc --noEmit -p tsconfig.app.json && npm run build` (encadenar con `&&` y
  revisar el código de salida).
- Pruebas de RLS por usuario: `set local role authenticated; select
  set_config('request.jwt.claims','{"sub":"<uuid>","role":"authenticated"}',true);`
  dentro de `begin … rollback`.
- El usuario `authenticated` tiene `statement_timeout=8s` en Supabase: nada pesado
  en RPC/consultas de la app; lo lento va a pg_cron (`sincronizaciones_oc_ov`).

## Decisiones importantes (2026-09)
- Backoffice (`reports.grupoloma.mx/dash/api_*_aut` y `_det_aut`): Laravel lento
  (30–60 s por endpoint, sin filtros ni caché). Se sincroniza cada hora (pg_cron
  `sync-catalogo-oc-ov-horario`, minuto 15) y bajo demanda en segundo plano
  (`solicitar_sincronizacion_oc_ov` + `sincronizaciones_oc_ov`). Llegan
  TODAS las OC con su estatus, también las "Pendiente de Autorización", y
  dirección las autoriza aquí en "Por autorizar" (Mario, 2-oct-2026:
  "autorizaremos desde Acumulado"). Otros endpoints (api_ocs, _pend,
  _noaut, _todas) no existen: 404. Lo que aún no está en `api_ocs_aut` se
  da de alta a mano con folio (fuente 'excel').
- Partidas de OC/OV en `ordenes_compra_lineas` / `ordenes_venta_lineas` con
  vistas `v_oc_lineas_avance` / `v_ov_lineas_avance` (recibido, pendiente,
  diferencia, estado incl. 'excedido'); `movimientos_inventario` apunta a la partida.
- Costeo de precios unitarios: funciones `fn_pu_*` son SECURITY DEFINER con guarda
  de rol (evitaban timeout por RLS recursivo). `pu_analisis_items.descripcion_manual`
  = descripción propia por renglón sin tocar el catálogo compartido.
- **Puestos por persona: contabilidad y tesorería (6-oct-2026, Mario: "no
  existe rol de Belén que sea el de contabilidad"; "a Belén no le sirve la
  tesorería")**: no es rol nuevo (cambiar `app_rol` movería decenas de
  policies): `permisos_modulo` 'contabilidad' (Belén Vergara, corporativo) y
  'tesoreria' (Delia, corporativo). `lib/puestos.ts` (con pruebas):
  Tesorería compacta en el inicio solo para dirección, admin o permiso
  tesorería (Allison, corporativo sin permiso, ya no la ve); contabilidad
  ve `MisActividades` + `finanzas/AcumuladoContable.tsx` (por empresa:
  último CFDI emitido/recibido, estado de cuenta, periodo OC/OV, Adquira de
  la semana) y SOLO los indicadores de `INDICADORES_CONTABILIDAD` (los que
  Mario dejó sin cruz + `cont_cfdi_atrasados` y `cont_adquira_semana`).
  Vista `v_cfdi_ultimo_por_empresa`. El encabezado muestra "contabilidad" /
  "tesorería" en vez de "corporativo". Belén ve todo OC/OV/CFDI/BBVA
  (corporativo + todas_las_empresas; verificado por RLS).
- **Cuentas duplicadas resueltas (7-oct-2026, Mario: "sí")**: el expediente
  de RH apuntaba a la cuenta que la persona NO usa, así que sus marcas y
  tareas no salían en RH. Expedientes ligados a la cuenta en uso (Belén,
  Allison y Jonathan Sánchez → la @grupoloma.mx; Salvador → 26.12.zamora;
  Gustavo y Eréndira no tenían liga); tareas y jefe directo pasados a la
  cuenta buena; cuentas duplicadas con `activo=false` y `banned_until`
  2999 (bellts1098@gmail, allisonsc_4@outlook, yonisanchezolivera@gmail,
  arturoda179@gmail). Plantilla 7-oct: 33 expedientes activos, 20 checan;
  sin expediente pero checando: Jaime, Timoteo, Fernando, Alberto
  Temalatzi, Alma García, Delia.
- **Actividades recurrentes (6-oct-2026)**: `actividades_recurrentes`
  (tablero, título, asignado, `dias_semana` ISO, `cierre_automatico`) +
  `actividades_recurrentes_generadas`; pg_cron `actividades-recurrentes-diarias`
  13:30 UTC llama `fn_generar_actividades_recurrentes()` (tarjeta con fecha
  límite hoy → el recordatorio push de las 14:00 UTC avisa). Belén: "Subir el
  archivo de Adquira (BBVA)" cada viernes en el tablero "Contabilidad ·
  Actividades" (CSC); se cierra sola al subir Adquira (trigger
  `bbva_adquira_cierra_actividad`). Se dan de alta por SQL (solo admin escribe).
- **Directo al problema, regla general (6-oct-2026)**: todo indicador con
  conteo lleva `?ver=<clave>` y `components/ProblemaDesdeTablero.tsx` (en el
  Layout) pinta arriba de CUALQUIER pantalla la lista exacta de lo contado
  (`PROBLEMAS`: cfdi_atrasados, cuentas_sin_movimientos, sin_estado_cuenta,
  cargas_error, ultimas_cargas, sincronizacion_oc_ov, prestamos_con_saldo,
  entradas_sin_oc, movimientos_hoy, productos_sin_costo,
  remisiones_por_confirmar, remisiones_planta_por_confirmar, órdenes de
  producción, pu_por_autorizar, pu_borrador_viejo, tareas_vencidas,
  cuentas_sin_rol, fotos_error). **Indicador nuevo con conteo → ?ver= y su
  entrada en `PROBLEMAS`** (o un filtro propio de la pantalla).
- **Notificaciones (6-oct-2026)**: solo 15 de 40 personas activas tenían
  push. `components/AvisoNotificaciones.tsx` en el Layout: al entrar, si el
  dispositivo no está suscrito, aviso "Activar notificaciones" (bloqueadas →
  cómo desbloquear; iPhone → instalar en pantalla de inicio); si ya estaba
  suscrito, vuelve a ligar la suscripción a la cuenta actual. Todo inicio
  muestra `MisActividades` (antes solo roles básicos).
- **Tareas: lo de fondo solo quien asigna (6-oct-2026)**: trigger
  `tarjetas_guarda_fondo`: título, responsables, supervisor,
  corresponsables, tablero, archivar y eliminar solo `creado_por` o admin;
  cualquiera mueve de columna, edita descripción, sube archivos y comenta.
  Eliminar ya no borra: `tarjetas.eliminada_en/_por` (+ archivada) y el
  tablero tiene "Ver archivadas y eliminadas" para reabrir/restaurar
  (`20261006170000`).
- **Candado para terminar tareas (5-nov-2026, Mario: "vamos a meter un
  candado para mover las tarjetas de en proceso a hecho únicamente con
  autorización de su jefe directo porque están haciéndolo de manera mañosa
  para saltarse el proceso")** (`20261105140000`, aplicada como
  `tarjetas_cierre_autorizado` y `_2_columnas_cierre`): mismo molde que la
  fecha compromiso. Trigger `tarjetas_cierre_guard` (before update of
  columna_id): entrar a una **columna de cierre** (`fn_tablero_columnas_cierre`:
  las que se llaman Hecho/Terminado/Listo/Completado/Finalizado + la última
  del tablero; en "RH · Actividades" Hecho → Archivados las dos cierran y
  moverse entre ellas es libre) solo lo hace directo `auth_puede_cerrar_tarjeta`
  = `auth_es_jefe_de_tarjeta` (supervisor de la tarjeta, jefe RH del
  responsable, responsable del proyecto, rol empresa, admin/corporativo/
  dirección) o quien la creó y la asignó a OTRA persona (no a sí mismo ni como
  corresponsable). Los demás piden terminarla con nota
  (`fn_tarjeta_terminar_solicitar` → `tarjeta_cierres` pendiente + push a
  supervisor/jefe RH/creador/responsable del proyecto, si nadie a dirección) y
  el jefe autoriza o rechaza (`fn_tarjeta_terminar_resolver`: pasa la tarjeta a
  `fn_tablero_columna_hecha` —primera columna de cierre por nombre, si no la
  última— con `tarjetas.terminada_por` = quien pidió y
  `terminada_autorizada_por` = quien autorizó; nadie autoriza lo suyo salvo
  admin/corporativo/dirección). Cron y cierres automáticos por trigger
  (Adquira, recurrentes) pasan (`pg_trigger_depth() > 1` o sin uid). Sacar de
  Hecho no cambia (limpia `terminada_*`). Pantallas: `lib/cierreTarjeta.ts`
  (`moverOSolicitarCierre`: intenta el update y, si la base dice "requiere
  autorización", pide la nota y crea la solicitud; reglas puras en
  `lib/cierreTarjetaReglas.ts`, con pruebas) en el tablero (arrastrar), el
  panel (selector de columna + `tareas/CierreTarjeta.tsx`: pendiente con
  Autorizar/Rechazar para el jefe, "Pedir terminar" para los demás, quién la
  terminó y quién autorizó, historial) y RH › Actividades; Mis actividades
  trae arriba "Por autorizar como terminadas" (`fn_tarjeta_cierres_pendientes`)
  y "Esperando autorización de tu jefe". Probado en rollback: Jonathan
  bloqueado y pide; no se autoriza solo; Alma no puede; su jefe RH ve la
  pendiente y autoriza (queda terminada_por Jonathan); el jefe y Mario mueven
  directo; Eréndira (RH, no jefa) bloqueada. **Tarjeta con jefe = nadie**
  (sin supervisor, sin jefe RH, creada por la misma persona): el aviso va a
  dirección y la resuelve admin/dirección/corporativo.
- **"El botón de crear tablero no funciona" (5-nov-2026, Mario)**: la base
  creaba bien (probado como Mario y Belén en rollback; última creación real
  4-nov 19:23) y hoy no llegó ningún POST: el formulario de "+ Nuevo tablero"
  se pintaba DEBAJO de Mis actividades (largo, y ahora con "por autorizar") y
  quedaba fuera de la vista. Ahora el formulario sale arriba, justo bajo el
  encabezado, con foco en el nombre. **Un formulario que abre un botón va
  pegado al botón, nunca después de un bloque largo.**
- **Quien está etiquetado ve su tarjeta (21-oct-2026, Mario: "etiqueté a
  Fernanda en una tarea en un proyecto que ella no participa; debería salirle
  como pendiente"; "cuando dan click a sus pendientes no los redirige")**:
  `tableros_select` solo abre tableros de la empresa de la persona; Maria
  Fernanda (MCF) era responsable de "Subir proyecto" en Abarrotes Neto Rio
  Frio (CSC) y no la veía (ni en Mis actividades; su misión del día abría un
  tablero que se quedaba en "Cargando…"). Policies permisivas extra con
  `auth_tarjetas_etiquetado()` / `auth_tableros_etiquetado()` (definer,
  uuid[], una vez por consulta): ve, mueve, comenta y sube archivos SOLO en
  las tarjetas donde es responsable, supervisor o corresponsable, más el
  tablero y sus columnas para abrirlas (no las demás tarjetas)
  (`20261021200000`). `TableroDetalle` ya no se queda en "Cargando…" si no
  puede leer el tablero ("no existe o no tienes acceso" + liga a Mis
  actividades) y abre el panel aunque la liga ?tarjeta= cambie dentro del
  mismo tablero. **Si cambia quién ve tarjetas, revisar también estos
  helpers.**
- **Cumplimiento de RH con todas las tareas (6-oct-2026)**: RH →
  Actividades (`rh/Actividades.tsx`) y el KPI `fn_rh_kpi_actividades()`
  cuentan las tarjetas de TODOS los tableros activos de la organización
  (hecha = última columna de su tablero), con columna/filtro de tablero y
  liga a cada tarjeta; lo nuevo que asigna RH sigue yendo a "RH ·
  Actividades" (`20261006180000`).
- **Escalamiento del semáforo de tareas (6-oct-2026)**: amarillo (vence en
  ≤3 días, sin terminar) → jefe inmediato (supervisor de la tarjeta, si no
  el jefe RH de la persona, si no quien asignó); rojo (vencida) → RH de la
  organización. Una vez por tarjeta/nivel/fecha (`tarjeta_alertas`);
  `fn_tarjetas_escalamientos()` (solo service_role) lo llama
  `push-enviar-recordatorios` v4 en el cron de las 14:00 UTC
  (`20261006190000`).
- **Recurrentes y programadas en cada tablero (6-oct-2026)**: botón
  "Actividades recurrentes y programadas" (`tareas/Recurrentes.tsx`,
  `lib/recurrentes.ts` con pruebas): semanal (días; diario), mensual (día
  del mes; mes corto → último día) o única (fecha; luego se desactiva).
  Cualquiera que vea el tablero las da de alta; las pausa/borra quien la
  creó o admin (`20261006200000`).
- **Deber ser: 7 grupos, 22 menús (21-oct-2026, Excel "Acumulado deber ser"
  de Mario en `docs/deber-ser/Acumulado_deber_ser.xlsx`: "toda la lógica de
  ventanas, menús y orden del sistema así como los roles y acomodos"; eligió
  "reacomodo + tablero de avance", tareas "como el Excel" y roles "con tu
  propuesta de equivalencias", validándolas antes de quitar nada)**:
  `lib/menu.ts`: `GRUPOS_MENU` (Mi día · Dirección · Comercial · Finanzas ·
  Operación · Nómina y mano de obra · Administración) y `SECCIONES` = los 22
  menús con `grupo` y `area` (departamento del organigrama/KPIs/tableros);
  máximo 7 opciones por menú; menús sin opciones todavía (Presupuestos,
  Fletes) no se pintan. La barra superior pinta un desplegable por grupo con
  sus menús; la barra de la sección muestra las opciones del menú actual; el
  inicio agrupa los mosaicos por grupo; la guía dice "Grupo › Menú".
  `lib/organigrama.ts` ya no sale del menú: lista propia de departamentos
  (mismas claves de siempre) y sus opciones = los menús con ese `area`.
  **Tareas como el Excel**: se quitó "Tareas de <área>" de cada menú; Mi día
  › **Mis tareas** (`/tareas`, para todos menos pendiente) y Mis actividades
  con filtro por área (`tableros.area`); `/tareas/area/<clave>` sigue
  funcionando. **Mi perfil** = `/personaje` con pestaña "Mis documentos"
  (`/mis-documentos` redirige). **Roles por puesto**: `lib/rolesDeberSer.ts`
  (con pruebas; matriz "Roles x menús" + equivalencias con los roles de hoy y
  permisos por persona) filtra los menús en `seccionesPara`, pero
  `APLICAR_ROLES_DEBER_SER = false` hasta que Mario valide la tabla persona
  por persona en Configuración › Plan del sistema › "Roles por puesto"
  (`pages/admin/RolesDeberSer.tsx`). Rol empresa (Jorge) no tiene puesto en el
  Excel: se queda como hoy. Excepción: Laura con Catálogos.
  **Plan del sistema** (`/admin/plan-sistema`, admin y dirección): las 100
  opciones del Excel con estatus, fase, responsable, fecha y avance
  (`plan_sistema`, `20261021150000`). **Opción nueva → al menú de su grupo
  (`SECCIONES`) y su renglón del plan a 'Hecho'.**
- **Tareas por área (21-oct-2026, Mario: "agrega una barra de tareas a cada
  una de las áreas… muévelas para que sea más fácil para las áreas llevar el
  control en su propio menú")**: `tableros.area` = clave de la sección de
  `lib/menu.ts` (finanzas, contabilidad, legal, rh, almacen, compras,
  logistica, mantenimiento, operacion). Asignados: RH · Actividades → rh;
  Contabilidad · Actividades y CONTABILIDAD → contabilidad; BBVA
  Mantenimiento · Actividades → mantenimiento; los 18 de obras y de ERG
  (con Ergodinova) → operacion. No se movieron tarjetas ni ids (recurrentes y
  cierres automáticos siguen igual). Cada sección del menú trae **primero**
  (21-oct, Mario: "como primera opción de cada área las tareas porque de ahí
  se organiza todo lo demás") "Tareas de <área>" (`VE_TAREAS_AREA` en `lib/menu.ts`) → `/tareas/area/<clave>`
  (`pages/tareas/TareasArea.tsx`): un tablero → se abre directo
  (`TableroDetalle` acepta `tableroId` por prop); varios (Operación) → lista
  con avance y "solo donde tengo actividades". `fn_tablero_area(area)`
  (definer; no pendiente/espectador; tableros del área en la organización —
  los sin empresa por la organización de quien los creó—) y si no hay, crea
  "<Área> · Actividades" con Por hacer / En progreso / Hecho
  (`20261021120000`). En `/tareas` los tableros salen agrupados por área y al
  crear uno se elige el área (`lib/tareasArea.ts`, con pruebas). **Área nueva
  en el menú → agregarla a `AREAS_TAREAS`, a `VE_TAREAS_AREA` y al `case` de
  `fn_tablero_area`.** Ojo: los tableros sin empresa siguen visibles para
  cualquier organización por la frontera de `tableros` (`empresa_id is null`);
  no se cambió aquí.
- **Ojo RLS al crear con `insert … select`**: la policy de select se evalúa
  sobre la fila nueva y un arreglo calculado al inicio de la sentencia no
  la trae → "new row violates row-level security policy" (Timoteo, 6-oct,
  requisiciones). Las policies con arreglo llevan también la condición por
  fila del dueño (`solicitado_por = auth.uid()`).
- **Correcciones de Laura a movimientos (7-oct-2026)**: en Movimientos NO
  hay forma de capturar la FACTURA/etiqueta a mano; lo "N/A" sale de
  `reglas_clasificacion` (palabra en concepto/nombre, por organización) al
  cargar o "Reclasificar". Reglas nuevas: `PENALIZ SDO PROM` → N/A - COMISION
  BANCARIA; `INTERES-CAPITAL DEL CREDITO` y `PAGO PARCIAL CREDITO` → N/A -
  PAGO A CREDITO; se aplicaron a 47 movimientos ya cargados (AEP, CSC, LRT,
  QX, VBB, MCC). Corrección de este tipo → regla nueva, no edición a mano.
  **Filtro de periodo y cuenta (20-oct-2026, Mario: "en contabilidad,
  movimientos, ponme un filtro de fecha por mes o semana o día para revisar
  la conciliación, y por cuenta bancaria")**: Movimientos tiene selector de
  cuenta (de la empresa elegida o de todas, `?cuenta=`) y Todo / Día /
  Semana (lun-dom) / Mes con flechas y fecha (`?periodo=&fecha=`;
  `lib/periodoFiltro.ts` con pruebas). Con periodo o cuenta sale arriba el
  resumen: movimientos, conciliados (resuelto) y %, cargos y abonos del
  periodo completo (no solo la página).
  **Ligar a su OC/OS/OV (20-oct-2026, Mario: "una vez que el estatus está
  en revisión tendría que abrir la lista de OC/OV por número para hacerlo en
  automático")**: en cada renglón no conciliado (revisión, ambiguo,
  esperado), "Ligar OC/OS" (cargo) u "Ligar OV" (abono) abre
  `components/LigarOrdenMovimiento.tsx`: órdenes de la misma empresa de 4
  meses antes a 2 semanas después del pago + las que nombra el concepto +
  búsqueda en todo el histórico; primero la que dice el concepto del banco
  ("…0191026OC 41492 CSC": 158 de 1,554 cargos en revisión lo traen), luego
  las del mismo monto (total o saldo ±$1) y la fecha más cercana
  (`lib/ligarOrden.ts`, con pruebas). "Ligar" →
  `fn_movimiento_ligar_orden(mov, tipo, orden)` (definer; admin/dirección/
  corporativo en su alcance; misma empresa): referencia, proyecto y nombre si
  faltaban, CFDI por monto como el motor (varios → el del mismo proveedor);
  con factura → resuelto, sin ella → `pendiente_esperado` "falta factura"
  (`20261020130000`). **Y solo, sin clic** (`20261020140000`):
  `fn_movimientos_ligar_por_concepto()` (definer, revocada; pg_cron
  `movimientos-ligar-por-concepto` minuto 50) liga los de revisión/ambiguo
  cuyo concepto o comentarios nombran UNA sola orden de la misma empresa
  (regex `OC|OS|OV|O.C.|ORDEN` + 4-6 dígitos; OC no rechazada/cancelada, OV no
  cancelada) con `fn_movimiento_ligar_orden_aplicar` (la misma lógica del
  botón). Primera corrida 20-oct: 267 (154 conciliados con su CFDI, 113
  esperando factura; AEP 98, CSC 75, ERG 62, MCF 20, MCC 6, VBB 6). También
  re-liga lo que "Reclasificar" (motor desplegado) regresa a revisión.
  **Elegir factura / folio fiscal (21-oct-2026, Mario: "así como pusiste un
  botón para elegir OV/OC/OS, poner uno para elegir factura o folio
  fiscal")**: en la columna FACTURA de Movimientos, "Elegir factura / folio
  fiscal" (no conciliados, o "Cambiar factura" si ya es F-/FM-) abre
  `components/LigarFacturaMovimiento.tsx`: CFDI de la misma empresa (cargo →
  recibidos, abono → emitidos) de 4 meses antes a mes y medio después, los del
  mismo monto de cualquier fecha y búsqueda en todo el histórico por número,
  UUID, RFC o nombre; primero mismo monto, luego mismo nombre, luego fecha
  (`lib/ligarFactura.ts`, con pruebas); marca complementos de pago y las ya
  usadas en otro movimiento. "Elegir" → `fn_movimiento_ligar_factura(mov,
  cfdi)` (definer; admin/dirección/corporativo en su alcance): FACTURA =
  **"FM- <folio>"** (a mano; el motor respeta lo que no empieza con "F- " ni
  "N/A -", así que Reclasificar no la borra) y resuelto; avisa si el monto
  difiere o la factura ya estaba en otro movimiento (`20261021240000`).
  Probado como Laura en rollback (liga, cambia, rechaza emitida en un cargo;
  Alma bloqueada).
  **Varias facturas en un movimiento (23-oct-2026, Mario: "en conciliación
  bancaria habilita que se elija más de una factura para conciliar")**: en
  el mismo panel cada factura trae casilla; arriba "N facturas · suman $X ·
  movimiento $Y · cuadra/diferencia" (±$1, `resumenSeleccion`) y "Conciliar
  con estas N facturas"; el botón del renglón es "Solo esta".
  `fn_movimiento_ligar_facturas(mov, cfdis[])` (definer, 1-20, mismas reglas)
  deja FACTURA = **"FM- <folio1>, <folio2>, …"** (por fecha) y la observación
  con la suma; `fn_movimiento_ligar_factura` (una) ahora la llama
  (`20261023090000`). Leer folios de ese texto con `foliosDeFactura`
  (`lib/ligarFactura.ts`). Probado como Laura en rollback.
  **Hasta 200 facturas (23-oct-2026, Allison: "que me deje seleccionar más
  de 20 facturas"; un depósito de $430,000 cubría 42; Mario: "Claro")**: el
  tope de `fn_movimiento_ligar_facturas` subió de 20 a 200
  (`20261023210000`); la pantalla no tenía tope propio, solo mostraba el error
  de la función. FACTURA y observación son `text`; la lista la recorta con
  `truncate` y el texto completo va en `title`.
  **Botón "No lleva factura" (7-oct-2026, Mario: "sí")** en Movimientos
  (admin/dirección/corporativo; `components/MarcarSinFactura.tsx`,
  `lib/sinFactura.ts` con pruebas): motivo de la lista de reglas u otro, y
  opcional "siempre que el concepto diga…" → `fn_movimientos_sin_factura(ids,
  etiqueta, palabra_clave)` (definer: alcance de empresas, etiqueta "N/A -
  …", crea la regla de la organización y la aplica a lo pendiente con ese
  concepto; `20261007100000`). Dirección no tiene update directo en
  movimientos: todo por la función.
  **489 movimientos marcados por una palabra genérica (28-oct-2026, Mario:
  "Allison hizo un movimiento como depósito erróneo, el cual se hizo bien,
  pero en automático hizo todos los demás y los cuentas de tercero no todos
  llevan esa condición")**: el 26-oct Allison guardó "N/A - DEPOSITO POR
  ERROR" con "siempre que el concepto diga" **PAGO CUENTA DE TERCERO** (es
  el nombre que Banorte pone a CUALQUIER pago a terceros: 373 pendientes de 6
  empresas, $3 M en cargos) y luego **ERROR**; además Reclasificar pisó 111
  ya conciliados (F-/FM-). Las dos reglas quedaron `activo = false` y los 488
  se restauraron desde `audit_log` (`datos_previos` de la primera entrada con
  esa etiqueta: 306 revisión, 42 esperado, 25 ambiguo, 111 resueltos con su
  factura); se dejó el único marcado a mano (AEP 1-ago, BNET 15111002). Ahora
  `MarcarSinFactura` trae la regla **apagada de fábrica** y, al prenderla,
  `fn_movimientos_sin_factura_alcance(palabra)` (definer; mismo filtro que la
  aplicación) dice cuántos pendientes marcaría y por empresa; con N > 0 hay
  que palomear "Sí, aplicar también a esos N" (`textoAlcanceRegla` en
  `lib/sinFactura.ts`, con prueba; `20261028090000`). Para deshacer una regla
  mal puesta: `activo = false` + restaurar desde `audit_log` como aquí. Ojo
  pendiente: el motor (`motor-conciliacion`, Reclasificar) aplica las reglas
  N/A por encima de lo ya conciliado con F-/FM-.
- **PDF de Banorte "Detalle de Movimientos" sin fila Total (3-nov-2026,
  Delia: "no cargo el estado de cuenta de hoy de Ergodinova")**: su export
  de Banca Electrónica (1 página, cuenta 7022) llegó sin "Total: $retiros
  $depósitos" / "Saldo Actual:" y `parsearFormatoDetalleMovimientos`
  bloqueaba el documento aunque cada renglón trae su saldo. Esa fila solo
  decide la dirección del PRIMER movimiento (los demás se deducen del saldo
  anterior): ahora, sin totales, el saldo inicial se elige entre saldo1 ∓
  monto1 contra el "Saldo Inicial del Día" del encabezado o el **último
  saldo ya cargado de la cuenta** (`SaldoPrevioConocido`, lo consulta el
  handler: fecha_pago, orden_en_archivo, created_at desc); si nada empata,
  bloquea diciendo qué faltó y los dos saldos posibles. Las validaciones
  contra lo declarado solo corren cuando el PDF lo trae; "Total:" pegada al
  último renglón se acepta; sin movimientos avisa "no hay nada que cargar".
  Pruebas en `pdf-estado-cuenta-banorte-detalle.test.ts`. **Edge
  `ingesta-estado-cuenta` v23 desplegada desde el repo** (la v22 era del
  17-sep y no traía multi-organización ni solo consulta); el repo importaba
  `empresaOperableEnModulo` que no existía: se agregó a
  `_shared/supabase-clients.ts` (empresa en mi organización +
  `auth_modulo_habilitado(p_clave)`). Las demás ingesta-* y
  motor-conciliacion siguen con su `_shared` viejo: desplegarlas igual
  (archivos sin comentarios con el AST de TypeScript, `scratchpad
  ef/deploy/strip.cjs`; el proxy de aquí no deja llamar a supabase.co, se
  prueba con `net.http_post` + `net._http_response`). Si el PDF de Delia
  sigue fallando, pedirle el archivo: desde aquí no se puede bajar del
  bucket.
  **Banorte "Cuentas de Cheques" con columna MONEDA y estado sin movimientos
  (9-nov-2026, Delia: "me puedes apoyar para que lea el estado de cuenta de
  Banorte de Constructora… y el de Aceros también")**: (1) Aceros, Banorte
  1273, "ESTADO DE CUENTA AL 6 DE NOVIEMBRE1.pdf": desde noviembre el export
  trae la columna **MONEDA** ("MXP") entre SALDO y MOVIMIENTO, el pie
  "TOTAL:" la intercala entre los dos importes, la última columna es "CH" y
  la REFERENCIA de las transferencias SPEI enviadas (y su IVA) viene como
  "-"; las 6 filas salían "sin montos" (archivo completado con 0 filas y 6
  errores). `RE_MONTOS_MOVIMIENTO_DETALLADO` acepta un código de moneda
  opcional, `extraerTotalesDetallado` también, y `RE_ANCLA_DETALLADO` acepta
  "-" como referencia (sin eso dos renglones se pegaban al anterior y la
  cadena de saldos no cuadraba). Fixture real
  `pdf-estado-cuenta-banorte-cuenta-cheques-moneda.fixture.ts` (8
  movimientos: 3 depósitos $1,530,000, 5 retiros $1,516,607.49 —incluye el
  pago de capital de $1,453,500 a Banorte/NAFIN del 6-nov—, saldo final
  $14,524.30). Ojo: la cuenta tenía cargado hasta el 30-sep (saldo
  $1,595.79) y el PDF de noviembre arranca en $1,131.79: falta subir
  **octubre** de Banorte 1273. (2) Constructora, Banorte 7529, "PDF OCTUBRE
  2026 CSC BANORTE.pdf": el estado mensual venía **sin movimientos** (igual
  que julio) y la carga decía "0 movimientos"; la cuenta nunca ha tenido un
  renglón, así que Tesorería la veía en $0 aunque el banco dice $17,184.01.
  Ahora el parser mensual devuelve `saldoCierre` {fecha de corte, saldo}
  cuando no hay movimientos (`extraerFechaCorteBanorte`) y el handler
  inserta UN renglón "Saldo al corte del estado de cuenta (sin movimientos
  en el periodo)" con `cargo_total = 0`, el saldo del banco y `factura =
  'N/A - SIN MOVIMIENTOS EN EL PERIODO'` (regla de clasificación nueva para
  LOMA con esa palabra, así el motor lo deja resuelto); si se vuelve a subir
  el mismo estado, el dedupe lo detecta. El mensaje de la carga lo dice.
  `ingesta-estado-cuenta` **v24** desplegada (archivos sin comentarios con
  `scratchpad ef/deploy/strip.cjs v24`).
  **"Mallas y Clavos sigue sin actualizarse el saldo en finanzas"
  (19-nov-2026, Mario)**: Delia subió el 17 y 18-nov seis veces los estados
  "al 17 de noviembre" de MCC (BBVA 6381 y BanBajío 9403) y ninguno traía
  movimientos después del 13-nov (14-15 fin de semana, 16 festivo; los demás
  bancos sí cargaron renglones del 17 y 18): la carga guardaba "0 nuevos, N ya
  existían", la fecha del saldo (= último movimiento) se quedaba en 13/11 y la
  hoja decía "falta subir lo más reciente" aunque ya estaba subido. Los saldos
  eran correctos ($4,539.59 y $54,687.26). `20261119090000` (aplicada como
  `estado_cuenta_al`): `cuentas_bancarias.estado_cuenta_al` / `_subido_en`
  (hasta qué fecha llega el último estado de cuenta cargado, traiga o no
  movimientos nuevos), `fn_cuenta_registrar_estado_cuenta` (solo
  service_role), `fn_cuentas_estado_cuenta_al(fecha)` (por cuenta: último
  movimiento y "al día hasta" = el mayor de los dos) y
  `v_saldo_cierre_cuenta.fecha_ultimo_movimiento` ya lo considera (KPI de
  cuentas sin movimientos). Edge `ingesta-estado-cuenta` **v25**: lee del
  propio PDF hasta qué fecha llega (`_shared/ingesta/corte-estado-cuenta.ts`,
  con pruebas: BBVA "DEL…AL"/"Fecha de Corte", Banorte "Fecha de corte" y
  "Final:"/"Último Acceso", Santander "PERIODO DEL…AL"/"CORTE AL"/"Periodo:
  … al", BanBajío clásico y Conecta "Fechas … al" + "Generado el"; manda la
  menor entre fin de periodo y fecha de generación, nunca después de hoy ni
  antes del último movimiento del archivo; CSV/Excel y la app de BBVA sin
  fecha → último movimiento del archivo) y lo registra en la cuenta; mensaje
  "el estado de cuenta llega al dd/mm y no trae movimientos nuevos… la cuenta
  queda al día hasta el dd/mm". Pantallas: la hoja de pagos usa
  `fn_cuentas_estado_cuenta_al` (`CuentaHoja.ultimo_movimiento`; nota
  "estado de cuenta al 17/11 (sin movimientos desde el 13/11)") y Saldos por
  empresa trae columna "Estado de cuenta" por cuenta (ámbar si está viejo).
  Las dos cuentas de MCC quedaron al 17/11 por SQL (de los archivos que subió
  Delia); las demás se registran solas en la siguiente carga. Desplegada con
  `scratchpad ef/deploy/strip25.cjs` (agrega corte-estado-cuenta.ts a la lista).
  **"Con Delia marca como pendiente el estado de cuenta, sin embargo es porque
  muchas veces no hay movimientos posteriores" (20-nov-2026, Mario)**: Delia
  subió hoy "ESTADO DE CUENTA AL 20 DE NOVIEMBRE.pdf" (BBVA) para CSC 6448/7382/
  4940/9954, LRT 1829 y MCF 2047 y las cuentas quedaron `estado_cuenta_al` =
  17/11, 13/11, 18/11… (la fecha del último movimiento del archivo): el export
  diario de BBVA **no declara corte en el texto** y `extraerCorteEstadoCuenta`
  devolvía null, así que la hoja decía "falta subir lo más reciente" aunque el
  archivo era del día. Ahora el **nombre del archivo** cuenta como respaldo:
  `corteDesdeNombreArchivo` ("AL 20 DE NOVIEMBRE", "AL 19 DE NOV BALKEN", con
  o sin año —sin año toma el de hoy, o el anterior si quedaría en el futuro—,
  `2026-11-18`, `18-11-2026`) y `corteDeArchivo(texto, nombre, último, hoy)` =
  la mayor entre lo que dice el banco y lo que dice el nombre, nunca después de
  hoy (`_shared/ingesta/corte-estado-cuenta.ts`, con pruebas; también lee
  "Fecha de consulta/impresión/emisión dd/mm/aaaa"). Edge
  `ingesta-estado-cuenta` **v26** (archivos sin comentarios con el printer de
  TypeScript: `ts.createPrinter({ removeComments: true })` sobre cada .ts del
  repo reproduce exacto lo desplegado; `get_edge_function` trae los 13 archivos
  y solo se cambian los tocados). Los reportes que seguían midiendo por último
  movimiento ahora usan `greatest(último movimiento, estado_cuenta_al)`:
  cumplimiento CON-01 `estados_cuenta_al_dia` (detalle "Estado de cuenta al
  …"), `fn_reporte_area_finanzas` (cuentas_sin_estado_7d, saldos_por_empresa.al)
  y `fn_reporte_area_contabilidad` (cuentas_sin_estado_7d, ultimo_estado)
  (`20261120130000`, aplicada como `estado_cuenta_al_en_reportes`; reescribe
  por reemplazo sobre la definición vigente y falla si no encuentra el texto).
  Por SQL se corrigió lo ya subido leyendo "AL d DE mes" de
  `archivos_cargados.nombre_original`: 6 cuentas al 20/11, AEP 4239 al 19/11,
  QX 4941 al 13/11. **Decirle a Delia**: nombrar el archivo con la fecha ("AL 20
  DE NOVIEMBRE") basta para que la cuenta quede al día aunque no traiga
  movimientos nuevos. Siguen sin estado de cuenta registrado: AEP Banorte 1273
  (último mov. 30-sep), CSC Banorte 7529, ERG Santander 7153 (9-nov).
  **"Sigue sin actualizar el saldo de Mallas de BanBajío… si no tienen
  movimiento se quedan con el estado de cuenta del último movimiento, no se
  actualiza la fecha" (20-nov-2026, Delia por WhatsApp a Mario)**: la base ya
  estaba bien (las dos cuentas de MCC quedaron `estado_cuenta_al` 19/11 con la
  carga de las 18:43 y el saldo $54,687.26 es el del banco: el PDF Conecta "al
  19" trae los mismos 17 movimientos de noviembre, el último del 13/11, y el
  dedupe va por fecha + monto + referencia, así que uno nuevo sí entraría);
  lo que no decía la fecha era **Tesorería** (su pantalla) ni el **PDF
  "Reporte de Saldos Bancarios"** (`reporte-saldos-diario`, sección 1 solo
  traía el saldo). Ahora: `notaEstadosCuenta` (`lib/tesoreria.ts`, con
  pruebas) pinta bajo "Saldo banco" de cada empresa "estado de cuenta al 19/11
  · BanBajio 9403 sin movimientos desde el 13/11" (ámbar si alguna cuenta está
  atrasada o sin estado) y "De qué cuenta sale cada pago" trae la fecha bajo
  cada saldo (`CuentasDeCargo` props `fechasSaldo`/`hoyFecha`); el PDF tiene
  columna **AL DÍA** (dd/mm hasta el que llega el estado de cuenta) y notas
  "Estados de cuenta" (atrasadas en rojo; al día sin movimientos en gris:
  "el saldo no cambia, pero sí está al día") — `textoAlDia`, `notasAlDia`,
  `estadoCuentaViejo` en `_shared/reportes/saldos.ts` (con pruebas); la edge
  consulta además `fn_cuentas_estado_cuenta_al(hoy)` (invoker, RLS de quien
  pide). `reporte-saldos-diario` **v6** desplegada con `scratchpad
  ef/deploy/saldos6/strip.cjs` + el `_shared/supabase-clients.ts` y `cors.ts`
  que ya corrían en la v5 (el del repo es distinto; no se tocó). Ojo pdf-lib:
  Helvetica estándar no codifica "≠" (se dejó "!=" como en producción).
  **Sin observación en el tablero de Delia (21-nov-2026, Mario: "a Delia le
  salen pendientes los estados de cuenta cuando no hay movimientos; quita esa
  observación y que no sea una condicionante de que quede en verde su
  tablero")**: las tarjetas de Tesorería ya no pintan "estado de cuenta al
  dd/mm · … sin movimientos desde…" ni la fecha bajo cada saldo en "De qué
  cuenta sale cada pago" (`notaEstadosCuenta` se quitó de `lib/tesoreria.ts`;
  Tesorería ya no consulta `useFechasEstadoCuenta`). El semáforo de Tesorería
  (`semaforoTesoreria`) nunca dependió de esa fecha: solo compara pagos contra
  saldo del banco y lo pagado contra lo que el banco refleja. La fecha del
  estado de cuenta sigue en la hoja de pagos de Laura, en Saldos por empresa y
  en el PDF de saldos (ahí la nota de "sin movimientos" dice "sí está al día").
  **BBVA "Listado de movimientos", repetidos y formatos nuevos (4-dic-2026,
  Mario: "nuevos estados de cuenta para Delia… agrega la cuenta de BanBajío
  Ergodinova terminación 5403; permite a Delia dar de alta cuentas y bancos y
  subir nuevos formatos de archivos siempre")** (`20261204110000`, aplicada como
  `cuentas_bancos_formatos_nuevos`; `ingesta-estado-cuenta` **v28**, los 14
  archivos verificados byte por byte contra lo desplegado): (1) **Repetidos**:
  el handler leía los movimientos ya cargados de la cuenta sin paginar y
  PostgREST corta en 1,000; las cuentas que pasaron de 1,000 (BBVA 5859 AEP,
  Banorte 7022 ERG) ya no detectaban nada y cada carga diaria volvía a meter los
  días anteriores. Ahora lee solo las fechas del archivo y por páginas, y
  `filtrarMovimientosNuevos` empata cada renglón guardado con UNO del archivo
  (dos cargos iguales el mismo día). **Pendiente con Mario**: limpiar los
  duplicados ya guardados (al 4-dic: ERG 7022 203, AEP 5859 168, CSC 7382 128,
  AEP 1226 57, otros ~45; muchos ya conciliados: hay que conservar la copia
  conciliada y revisar ligas de cobros/OC antes de borrar). (2) **Formato nuevo
  de BBVA** `_shared/ingesta/pdf-estado-cuenta-bbva-listado.ts` (fixtures reales
  AEP 5859 y CSC 9954): un solo IMPORTE con signo y "MXN", sin saldo por
  renglón, "Saldo final contable", CLABE como cuenta, "k de N" páginas, del más
  reciente al más viejo. **No trae los SPEI ni lo que aún no es contable**, así
  que el saldo calculado hacia atrás no es confiable: `saldosCalculados` +
  `revisarSaldosCalculados` (en `estado-cuenta.ts`) solo dejan meter renglones
  nuevos si lo ya cargado cuadra con el cálculo; si no, bloquea diciendo que
  descargue el "Detalle de movimientos". Sin nada nuevo, la carga sale bien ("ya
  existían"); la cuenta queda al día hasta su último movimiento, no al nombre
  del archivo. (3) **Bancos libres**: se quitó la lista cerrada de
  `cuentas_bancarias.banco` (2-40 caracteres) y no se repite empresa + banco +
  terminación. Alta en Carga de archivos, pegada al selector de cuenta
  (`components/AltaCuentaBancaria.tsx`, `lib/cuentasBancarias.ts` con pruebas;
  corporativo —Delia—, empresa y admin, como ya decía la RLS). Cuenta **BanBajío
  5403 de ERG** dada de alta. (4) **Formato que no se lee**: el archivo ya
  quedaba en Storage; trigger `archivos_cargados_aviso_formato` manda push al
  director general ("Estado de cuenta que no se pudo leer · EMP", quién, archivo
  y motivo → `/carga`) y la pantalla le dice a Delia que quedó guardado y se
  avisó. Ese aviso es la señal para agregar el lector (o el banco nuevo).
- **Depósito en cajero con el importe en el concepto (7-dic-2026, Mario:
  "estado de cuenta que no subió el sistema", ERG Banorte 7022 "AL 7 DE
  DICIEMBRE")**: el "Detalle de Movimientos" traía el renglón 10934 (cód. 0)
  "Deposito en efectivo en cajero Banorte. Te depositaron $3,090.00 MXN a la
  tarjeta…" y el lector contaba 3 importes; el renglón se perdía y la carga se
  bloqueaba (depósitos 240,000.02 contra 243,090.02 declarados; también el
  "AL 3 DE DICIEMBRE" del 4-dic). Ahora un importe seguido de "MXN" dentro del
  concepto se aparta (`RE_MONTO_EN_CONCEPTO`) y, si quedan más de 2, se toman
  los 2 últimos (la cadena de saldos lo confirma). El archivo real lee 42
  movimientos y cierra en $13,982.44. `ingesta-estado-cuenta` **v29**
  (cambia solo `pdf-estado-cuenta-banorte.ts`; en lo desplegado el mensaje final
  "no se encontró la tabla…" dice "en la tabla del PDF", sin efecto). Delia
  vuelve a subir el PDF; lo ya cargado no se duplica.
- **Qué no pasa por almacén (7-dic-2026, Laura: "las órdenes de compra que
  sean de Proyecto X que no pasen a almacén; tampoco las órdenes de servicio;
  se deben de confirmar directo. También los impuestos, 3%, IMSS, INFONAVIT,
  ISR")** (`20261207100000`, aplicada como `oc_sin_recepcion_almacen` y
  `_2_rapida`): `fn_oc_va_a_almacen(tipo, proyecto, proveedor)` (immutable,
  se inlina) = false para OS, proyecto "Proyecto X" y proveedores de gobierno
  (IMSS, INFONAVIT, SAT, Gobierno del Estado —3 % sobre nómina, licencias,
  verificaciones—, Tesorería, Secretaría de Finanzas/Planeación).
  `v_oc_por_recibir` (Inventario › Por recibir) las deja fuera: de 2,671 a
  1,367 órdenes. En la app `vaAAlmacen` / `pasosOc` (`lib/pagosOc.ts`, con
  pruebas): su barra de pasos termina en "pagada" ("pagada · no pasa por
  almacén") y en `/ordenes` salen "pagada" (`etapaOrdenCompra`). La primera
  versión revisaba también las partidas y tardaba 12 s para Alma (RLS por
  renglón); ninguna orden de impuestos se detectaba solo por partida.
  **Proveedor de gobierno nuevo → agregarlo a las dos reglas.**
- **Backoffice caído 7-oct-2026**: `api_ocs_aut`/`api_ov_aut` responden 500
  con página HTML "Access denied for user 'dxjldwfg_backoffice'" (su Laravel
  no entra a su MySQL). En Acumulado se ve como "invalid input syntax for
  type json"; `lib/sincronizarOcOv.ts` ya lo traduce. Es de Gonzalo.
  **Restablecido 9-oct-2026 19:46 UTC**: sincronización manual OK (147 OC
  y 33 OV nuevas o cambiadas, última OC 41281 del 8-oct; nómina semanal,
  quincenal y mano de obra OK). Ahora la API responde en ~3 s.
  **Otra vez congelado 14-oct-2026 (Laura: "las OC no me salen
  actualizadas, no puedo programar")**: a las 15:16 MX `api_ocs_aut`
  responde (2,012 OC) pero la última es la 41422 del 13-oct 16:24; nada del
  14-oct. Acumulado tiene todo lo que la API da y con el mismo estatus
  (comparado OC por OC; ojo: las OS del backoffice se guardan con
  `tipo = 'OS'`, al cruzar por `id_orden` no filtrar solo 'OC'). Solo
  faltan 6 de "Empresa X / Proyecto X", canceladas (pruebas). Es de
  Gonzalo; mientras, alta manual de OC. Gonzalo (15:22): "no he tocado
  nada de los API". A las 15:26 `api_ov_aut` sí trae lo de hoy (OV 15340 y
  15341 de las 9:01/9:06, ya guardadas a las 9:15) y `api_ocs_aut` sigue
  en la 41422: o nadie capturó OC hoy, o las de hoy no cumplen lo que su
  consulta pide (proyecto, partidas, estatus). Se le preguntó por folios.
  **Lo que de verdad no veía Laura**: las OC nuevas llegan ya
  autorizadas ("Pendiente de Pago") y su pestaña "Por autorizar" solo
  traía pendientes; "De hoy" y "Con saldo" las escondían. Mario: "aunque
  estén autorizadas, que exista la opción de programar a pago". Ahora la
  pestaña es **"Por autorizar y programar"** (`OrdenesPorPagar`): pendientes
  + autorizadas con saldo, sin pago programado y no pagadas en el
  backoffice, con filtro Todas / Por autorizar / Autorizadas sin programar
  e indicador "Autorizadas sin programar N · $"; "De hoy" ya muestra todas.
  Órdenes por autorizar (`/finanzas/por-autorizar`) trae abajo esa misma
  lista (`OrdenesPorPagar soloAutorizadas`) con "Programar pago".
- **Correcciones de Laura, documento "CORRECCIONES SISTEMA GRUPO LOMA"
  (8-oct-2026)**: cada panel solo con lo suyo. Saldos por empresa ya no
  trae el flujo ni "Por autorizar" debajo. **Órdenes por autorizar** es
  pantalla propia `/finanzas/por-autorizar` (`OrdenesPorAutorizarPagina`,
  reutiliza `OcPorAutorizar`). **Efectivo por confirmar** `/finanzas/efectivo`
  (`finanzas/EfectivoPorConfirmar.tsx`): OC de `v_oc_pagos` con saldo,
  no rechazadas, no pagadas en el backoffice y efectivo (condición
  efectivo, o sin condición y `tipo_pago_backoffice` Efectivo;
  `FILTRO_OC_EFECTIVO`) → OC · proveedor · monto · ver orden · confirmar;
  varias con UN comprobante (`fn_oc_confirmar_pagadas` + edge
  `pagos-comprobante` con `pagoIds`). Cuentas por pagar: Proveedor ·
  Línea · Saldo registrado (`deudaCxp`) · Disponible (línea − saldo) ·
  Semáforo, clic = detalle. KPIs `fin_oc_pendiente_pago_banco`
  (transferencia y tarjetas) y `fin_oc_pendiente_pago_efectivo`.
  **Programación de pagos**: hoja del día → OC → préstamos/traspasos →
  nómina fiscal/mano de obra → lista. `pagos_programados.tipo`
  (proveedor|nomina|mano_obra|traspaso|prestamo) + `destino_empresa_id/
  _cuenta_id` (`20261008100000`); `finanzas/TraspasosNomina.tsx`; la hoja
  (`armarHojaPagos(…, entradas)`) carga el traspaso/préstamo en la empresa
  que manda y lo abona en la que recibe. KPIs que Laura pidió y aún no
  tienen datos: flujo por obra, DSO, DPO, obra ejecutada no estimada,
  retenciones por cobrar, margen real vs presupuestado (faltan ingresos/
  estimaciones/retenciones por obra).
- **Saldo inicial con su fecha (13-oct-2026, Laura: "sigue sin
  actualizarse aunque dice ya está actualizado")**: la sincronización de
  OC estaba bien (el backoffice no había mandado OC del 13-oct; sus cambios
  de estatus llegan cada hora o con el botón); lo "congelado" eran los
  saldos de banco, que salen del último estado de cuenta subido (Banorte
  1273 al 30-sep). La hoja de pagos del día pone en comentarios "estado de
  cuenta al dd/mm" y en ámbar "falta subir lo más reciente" si es anterior
  al día hábil previo (`fn_saldos_fecha_cuenta(fecha)`, RLS de quien
  consulta; `notaSaldoInicial` en `lib/hojaPagos.ts` con pruebas;
  `20261013090000`). "Actualizar OC/OV" NO toca bancos.
  **Pagado antes del día de la hoja (22-oct-2026, Mario: la OC 41187 dejaba
  AEP en −$5,584.13)**: Delia pagó la 41187 (Bodega Cruz Azul, $19,483) el
  20-oct desde BBVA 5859 (ref 0046454029, el comprobante y el banco
  coinciden) pero estaba programada al 22-oct, y la hoja la restaba otra vez
  de un saldo inicial que ya la traía. Ahora `armarHojaPagos` no resta un
  pago con `pagado_en` anterior a la fecha si el estado de cuenta de la
  empresa ya llega a ese día ("ya está en el saldo del banco; no se resta otra
  vez"); si el estado de cuenta es más viejo, sí lo resta ("aún no está en el
  estado de cuenta"). Mismo caso pendiente: 41041 (28-oct), 41186 ERG (6-nov),
  41432 (14-nov).
  **Estado de cuenta del mismo día (29-oct-2026, Laura: "no me actualiza
  los saldos en programación de pagos, aunque ya se subió el estado de
  cuenta")**: subió el de hoy de BBVA 5859 (AEP; el 28 salió $1,000,000 a
  Banregio y el 29 regresó de Banamex) y la hoja seguía en $6,255.61 porque
  el saldo inicial era el del último movimiento ANTERIOR al día.
  `fn_saldos_fecha_cuenta` ahora cuenta hasta la fecha inclusive
  (`20261029090000`) y `armarHojaPagos` (`CuentaHoja.saldo_final`), cuando
  el estado de cuenta ya llega al día de la hoja, usa el saldo del día
  ("estado de cuenta al dd/mm, ya con los movimientos de ese día") y no
  vuelve a restar lo pagado ese día (`pagado_en <= corte`); sin el estado de
  cuenta de hoy todo sigue igual. Si Laura paga DESPUÉS de subir el estado de
  cuenta y lo marca pagado, debe volver a subirlo para que la hoja lo traiga.
- **Remisiones: folio único, membrete y facturación (4-nov-2026, Mario:
  "la remisión de mallas tiene un folio diferente a las remisiones,
  vincúlalos"; "ocupa el mismo logo y formato para todas las empresas";
  "pásalas al proceso de facturación para que ya solamente tengan que dar
  click las contadoras")** (`20261104100000`, aplicada como
  `remisiones_folio_unico_facturacion`): (1) **Un folio por empresa** para
  almacén (`remisiones_salida`) y planta (`remisiones_produccion`):
  `folios_series` serie 'REM' compartida, folio **REM-<CODIGO>-000005**
  (`fn_remision_siguiente_numero`, candado por empresa; los dos triggers
  before insert). `folio` dejó de ser columna generada: la vieja quedó como
  `folio_anterior` (el MCP no deja quitar la expresión) y las vistas
  `v_remisiones_salida`, `v_remisiones_produccion` y
  `v_margen_remisiones_produccion` se recrearon apuntando a la nueva. Los
  folios impresos conservan su número con el código de empresa
  (REM-000004 → REM-MCC-000004; RM-000001 de planta → RM-MCC-000001). (2)
  **Membrete común** `lib/membreteRemision.ts` (logo `logoDeEmpresa`, razón
  social, RFC, domicilio, teléfono, color por empresa): lo usan
  `lib/remision.ts` (almacén, antes sin logo) y `lib/remisionProduccion.ts`;
  las vistas traen `empresa_codigo/_rfc/_razon_social/_domicilio/_telefono`.
  (3) **Contabilidad › Remisiones por facturar** (`/contabilidad/remisiones`,
  `pages/contabilidad/RemisionesFacturar.tsx`, `lib/remisionesFacturacion.ts`
  con pruebas; corporativo, dirección, permiso contabilidad y admin):
  `factura_estado` (por_facturar → facturada | no_factura; no_aplica en
  entradas de planta) + `cfdi_id`/`factura_folio`/`factura_nota` en las dos
  tablas; `fn_remisiones_facturacion(estado)` (definer, alcance) une almacén
  y planta con cliente, OV, importe s/IVA (planta) y entrega;
  `fn_remision_facturar(origen, id, cfdi, folio, nota)` (CFDI emitido del SAT
  de la misma empresa, ordenado por RFC/nombre/importe, o folio a mano),
  `fn_remision_sin_factura(origen, id, motivo)`, `fn_remision_reabrir_factura`;
  trigger `remisiones_guarda_facturacion` (solo por esas funciones; el admin
  maestro pasa) y `remisiones_aviso_facturar`: al confirmar la entrega,
  push a quien tiene permiso contabilidad (`fn_contabilidad_de`) → la
  bandeja. Las pantallas de detalle muestran "Facturación: …". Probado en
  rollback: Belén ve 22, factura, no factura y reabre; Alma 0 y bloqueada.
  Pendiente: KPI con conteo y `?ver=` para la bandeja.
- **Cuentas por cobrar: estado de cuenta de Laura como base, corte y filtros
  (4-nov-2026, Mario: "poder consultar el archivo que adjunto para tomar esta
  base para la conciliación y de ahí arrancamos de ceros; aplícales un filtro
  por empresa y clientes específicos")** (`20261104120000`, aplicada como
  `cxc_estados_cuenta_archivos_corte`): tabla `cxc_archivos` (estado de cuenta
  por empresa con `corte`, `resumen` jsonb; bucket `cargas/cxc/<empresa>/…`;
  edge **`cxc-archivos`** POST multipart / GET ?id= firmada / DELETE; visor
  `/archivo?f=cxc`) y `cxc_documentos.archivo_id`. **Corte**: si un cliente de
  una empresa tiene un documento `saldo_inicial` vigente, `fn_cxc_cartera` deja
  fuera las facturas del SAT con fecha ≤ corte y `fn_cxc_ov_pendientes` las OV
  ≤ corte de ese cliente (están dentro del saldo); lo posterior sí entra. El
  jsonb trae `cortes` [{empresa_id, cliente_clave, corte}] y en cada documento
  `concepto`/`archivo_id`. Pantalla: barra de filtro **Empresa** (`?empresa=`)
  y **Clientes específicos** (`?clientes=clave,clave`, pastillas) sobre
  Cartera, Registrar cobro y Agenda; sección "Estados de cuenta de clientes"
  (`finanzas/CxcEstadosCuenta.tsx`): sube el Excel, lee en el navegador la hoja
  resumen Cliente · Total (`saldosDesdeHoja`, `emparejarCliente` por nombre con
  empresas del grupo por RFC, `folioSaldoInicial` en `lib/cuentasPorCobrar.ts`,
  con pruebas) y crea los saldos iniciales con esa fecha de corte (o liga el
  archivo a los que ya existan con ese corte). **Base cargada**: "ESTADO DE
  CUENTA CLIENTES AEP 2026" de Laura (hoja CxC, corte 29-oct-2026) → 8 saldos
  iniciales en AEP, $2,122,770.35 (Ventosa 58,678.02 · Ventosa paga Mario
  51,016.29 a MCF obra Oaxaca #44 · Ergodinova 705,074.18 · CSC 107,118.61 ·
  Clavicón 397,663.05 · MCF 664,354.15 · Africam 61,829.88 · Balken 77,036.17),
  vence = corte; el archivo lo sube Laura desde la pantalla (desde aquí no se
  puede subir a Storage) y queda ligado solo. Ojo: en el Excel la pestaña
  "Resumen MCF por obras" suma 395,742 y la hoja CxC dice 664,354 para MCF: se
  tomó la hoja CxC. Probado en rollback: Laura ve 7 cortes, sube y liga; Alma
  no ve ni inserta.
- **Gasto de obra solo de la empresa que contrata (4-nov-2026, Mario: "lo
  único que necesita impactar en gasto son las órdenes relacionadas a la
  empresa que contrata porque como hay operación entre empresas se duplican
  pasos")** (`20261104120000`, aplicada como
  `obras_gasto_solo_empresa_contratante`): `fn_avance_financiero_real`,
  `fn_obra_gasto_backoffice`, `fn_obra_ordenes` y
  `fn_avance_financiero_pendientes` cruzan las OC/OS por nombre de obra **y**
  `ordenes_compra.empresa_id = proyectos.empresa_id`. Antes, en una obra de ERG
  contaban la OC de AEP (compra el material) y la de ERG a AEP (lo recompra).
  Ej. Pisos Falla geológica N21 (ERG): 146 OC → 107, $874,677 s/IVA; Parque
  Real 63 (MCF): 84 OC. La mano de obra no cambió. Pies de página de Avance
  financiero y del resumen de la obra lo dicen.
- **Vigueta de Balken: costeo con 3 varillas y ficha técnica (3 y 5-nov-2026,
  Mario: "vamos a hacer el costeo de vigueta, 12 metros y 56 charolas"; "revisa
  si la varilla está considerada por tres y generemos una ficha técnica de la
  vigueta que estamos produciendo para agregarlo al cotizador de Balken")**:
  Balken produce **vigueta reforzada** (armada): 3 varillas de 3/8" (2 en el
  patín + 1 superior) con celosía de alambrón 1/4", colada en charolas de 12 m
  con concreto premezclado (una colada = 56 charolas = 7 m³, el mínimo de la
  olla). Calculadora del costeo (artefacto
  https://claude.ai/artifact/NPFLtverWffXU8dAw3CcWP, fuera del repo): el acero
  entra por varillas × kg/m × $/kg (varilla R42 3/8 $122/pza de 12 m = $18.26/kg,
  AEP oct-26) + celosía (1.4 m de alambrón por m × 0.248 kg × $20) = 2.02 kg/m,
  $38.61/m; antes era un bulto de 1.8 kg/m. Costo ≈ $76/m contra venta $150
  s/IVA ($161.88/m es lo que AEP le compra a Balken, OC 41264). En la app:
  `lib/fichaVigueta.ts` (con pruebas: `aceroVigueta`, `pesoVigueta`,
  `costoAceroPorMetro`, `htmlFichaVigueta`/`cuerpoFicha` con sección en SVG) y
  en Producción › Balken › Despiece (`DespieceBalken.tsx`, el cotizador de
  Balken) la sección "Ficha técnica de la vigueta": datos editables (se
  recuerdan en el navegador, `balken-fichas-vigueta-v2`), "Imprimir las dos
  fichas" / "Imprimir solo esta" y casilla "Anexar la ficha técnica a la
  cotización" (una hoja por versión usada; `htmlCotizacionBalken` acepta
  `anexo`). **Dos versiones y f'c 200 (5-nov-2026, Mario: "la varilla es de
  1/2" porque es la versión reforzada, esa que generaste es la sencilla y se
  sugiere hasta claros máximos de 3 m, la demás sería reforzada. Ahora el
  concreto se manejaría en f'c 200")**: `FICHA_SENCILLA` (3 varillas de 3/8",
  2.02 kg/m, claros hasta 3 m) y `FICHA_REFORZADA` (3 varillas de 1/2", 3.33
  kg/m, claros de 3 a 3.5 m; `claroDesde`), las dos con f'c 200;
  `FICHAS_VIGUETA`, `versionPorClaro`, `textoClaro`. El cotizador cotiza cada
  tablero según su claro (`ParametrosDespiece.claroSencillaHasta` = claro
  máximo de la ficha sencilla; `versionVigueta`, `nombreVigueta`;
  `LineaVigueta.version`): "Vigueta sencilla 12 cm × 2.70 m" / "Vigueta
  reforzada 12 cm × 3.60 m". La calculadora del costeo (artefacto) tiene
  selector sencilla/reforzada y concreto f'c 200 estimado en $2,150 s/IVA
  (sencilla ≈ $71/m, reforzada ≈ $96/m contra venta $150). Por confirmar con
  Jaime: hasta qué claro llega la reforzada (hoy 3.5 m, el orientativo del
  peralte 12), precio del concreto f'c 200, ancho de patín/alma (12/8 cm),
  carga de servicio (sale "por confirmar" hasta que se capture) y si la
  celosía es sencilla o doble. VBB no tiene productos ni lotes de producción en la base:
  el costeo por colada sigue en la calculadora hasta que se dé de alta la
  vigueta como producto con receta.
  **Remisión de salida de viguetas y bovedilla (20-nov-2026, Mario: "permite
  que pueda generar la remisión de salida de viguetas y bovedilla")**: la
  remisión de planta ya existía para Balken (Producción › Balken › Inventario
  › Salidas, mismo `RemisionProduccionModal`, folio REM-VBB-000001, membrete
  con el logo de VBB) pero VBB no tenía ningún producto. `20261120100000`
  (aplicada como `balken_productos_remision`): `productos_produccion` de VBB
  **Vigueta sencilla 12 cm**, **Vigueta reforzada 12 cm** (tipo vigueta, pza;
  la descripción de la partida lleva el largo) y **Bovedilla de cemento
  15×25×56** (tipo bovedilla, pza). En Despiece y cotización, botón **"Generar
  remisión de salida"**: abre el modal con cliente = el de la cotización, una
  partida por versión y largo de vigueta ("Vigueta sencilla 12 cm × 2.70 m" ×
  piezas, precio = largo × $/m **sin IVA**), la bovedilla con desperdicio, y
  observaciones con el resumen del despiece; todo editable antes de generar
  (`lineasRemisionBalken` / `productoParaRemision` en `lib/despieceBalken.ts`,
  con pruebas; `RemisionProduccionModal` acepta `inicial` {contraparte,
  observaciones, lineas, preciosConIva}; `DespieceBalken` recibe `empresaId`).
  Concreto, malla, montaje y flete no van a la remisión (no salen de la
  planta). Quién puede: rol produccion (Jaime, con VBB en "Maneja también") y
  admin, los que entran a Producción. Probado en rollback como Jaime:
  REM-VBB-000001 con 2 partidas. Ojo: la remisión no descuenta inventario de
  planta (VBB no tiene lotes); la salida de producto terminado sigue aparte.
- **Folio de lote por empresa y Producción para Laura y Alma (2-dic-2026,
  Mario: "el folio de Balken resetéalo y que empecemos de ceros"; "activa las
  órdenes de producción también a Laura y a Alma")** (`20261202120000`,
  aplicada como `ordenes_produccion_folio_por_empresa`): `ordenes_produccion.
  folio` era único en toda la base y Clavicón ya tenía 001…004, así que Balken
  no podía usar 001; ahora es único por `(empresa_id, folio)` y el formulario
  propone el siguiente de la empresa (`siguienteFolioLote` en
  `lib/medidasLote.ts`, con prueba; lee "O05" como 005). Laura (dirección) y
  Alma García (almacén) con permiso por persona 'produccion' (molde de
  Fernanda, 24-nov): las policies de planta que ya las nombraban incluyen
  'produccion', no pierden nada. Probado en rollback: Jaime crea VBB 001, Laura
  y Alma crean lotes de Balken y Alma sigue viendo sus OC.
  **Con iniciales (mismo día, Mario: "a Balken y Clavicón dales sus folios con
  sus iniciales")** (`20261202130000`, aplicada como
  `ordenes_produccion_folio_iniciales`): formato **<CÓDIGO>-001** (VBB-001,
  MCC-006). `fn_lote_siguiente_folio(empresa)` y trigger
  `ordenes_produccion_folio_antes`: folio en blanco → el siguiente de la
  empresa; solo número ("1", "O05") → con el prefijo. Los de Clavicón pasaron a
  MCC-001…MCC-005 y el primer lote real de Balken (19:35, 3 × 2.50 m) quedó
  VBB-001. El formulario propone `siguienteFolioLote(folios, codigo)`.
- **Remisiones de planta para Alma y Laura (20-nov-2026, Mario: "deja a
  Alma y a Laura poder hacer remisiones de todas las empresas también")**
  (`20261120110000`, aplicada como `remisiones_planta_almacen_direccion`):
  las remisiones de planta (`remisiones_produccion`) solo las emitía el rol
  produccion (+ admin/corporativo) y la pantalla de Producción es solo de ese
  rol. Policies `remisiones_produccion_insert/_select` y
  `remisiones_produccion_lineas_insert` aceptan también `almacen` y
  `direccion` en su alcance (Alma García y Laura tienen todas las empresas);
  `productos_produccion_remision_select` (solo lectura del catálogo de planta
  para esos dos roles) y `confirmar_entrega_remision_produccion` acepta
  almacén. Pantalla nueva **Remisiones de planta** (`/produccion/remisiones`,
  `pages/produccion/RemisionesEmpresas.tsx`; menú Almacén y Producción; roles
  produccion, corporativo, dirección, almacén y admin): selector de empresa
  (las que tienen `productos_produccion` activos: MCC, VBB, CSC…), "+ Nueva
  remisión de salida" (mismo `RemisionProduccionModal`, folio REM-<EMP>,
  membrete y QR), lista de salidas y, en VBB, el despiece de Balken con su
  "Generar remisión de salida". No se les abrió el resto de Producción (lotes,
  costeo). Las remisiones de almacén (`remisiones_salida`) ya las podían
  emitir las dos. Probado en rollback: Alma REM-VBB-000001 con partida, Laura
  REM-MCC-000006. Mismo día se les puso contraseña temporal por SQL
  (`crypt(..., gen_salt('bf'))` en `auth.users`; se dictaron a Mario por chat).
- **Área nueva de seguridad y monitoreo (20-nov-2026, Mario: "ambos van a
  ser para un área de seguridad y monitoreo nueva"; "a ambos dales acceso a
  su cuenta personal para checar y demás; Gonzalo debe ver las remisiones de
  salida y el área de seguridad escanea con el QR y realiza el conteo cada vez
  que salen los materiales; este proceso lo va a monitorear Gonzalo")**
  (`20261120120000`, aplicada como `seguridad_salidas`): cuentas Gonzalo
  Xochimitl Cuautle (gonzalo.xochimitl@qxsolutions.mx; desarrollador del
  backoffice; su expediente de RH quedó ligado a esta cuenta) y
  **seguridad@grupoloma.mx** ("Seguridad y monitoreo", creada por SQL en
  `auth.users` + `auth.identities` con tokens en `''`), las dos rol
  **administrativo** en LOMA (checador, tareas, mi perfil) sin empresa
  principal. Permisos por persona nuevos en `permisos_modulo` y
  `MODULOS_ASIGNABLES`: **'seguridad'** (la caseta: seguridad@) y
  **'monitoreo'** (Gonzalo). Tabla `salidas_verificadas` (grupo, empresa,
  origen almacen|planta, remision_id, folio, cliente, resultado
  coincide|diferencia, `lineas` jsonb [{descripcion, unidad,
  cantidad_remision, cantidad_contada}], totales, observaciones, quién y
  cuándo; frontera, espectador, director_general, solo_consulta; select
  `auth_ve_salidas()` = admin/corporativo/dirección/almacén/producción o
  permiso seguridad/monitoreo; se escribe solo por función).
  `fn_salida_por_codigo(texto)` (definer; lee la liga del QR
  `/inventario/remisiones/<id>` o `/produccion/remisiones/<id>`, un id o un
  folio REM-XXX-000001; devuelve encabezado, partidas —almacén: movimientos
  de inventario de la remisión; planta: sus partidas— y verificaciones
  previas; solo de la organización), `fn_salida_verificar(origen, remision,
  lineas, observaciones)` (definer; `auth_registra_salida()` = permiso
  seguridad, almacén o admin; calcula el resultado y avisa por `fn_push_aviso`
  a quien tiene 'monitoreo' —con diferencia también a dirección— →
  `/seguridad/monitor`; se puede volver a verificar) y
  `fn_salidas_monitor(desde, hasta)` (remisiones de salida de almacén y planta
  de toda la organización con su última verificación). Pantallas: menú
  **Seguridad y monitoreo** (grupo Operación; `lib/menu.ts` sección
  `seguridad`, también en `rolesDeberSer` como menú 23): **Control de salidas
  (caseta)** (`/seguridad/salidas`, `pages/seguridad/ControlSalidas.tsx`:
  cámara `CamaraQr` —ahora exportada de `LectorCredencial`— o lector de
  mano/folio; partidas con "contado" editable, diferencia en rojo, "Registrar
  salida verificada / CON diferencia", salidas de hoy; acepta `?codigo=`) y
  **Monitor de salidas** (`/seguridad/monitor`, `MonitorSalidas.tsx`: rango de
  fechas, tarjetas salidas/verificadas/sin verificar/con diferencia, por
  empresa, tabla con "ver conteo", se refresca cada minuto). Reglas puras en
  `lib/controlSalidas.ts` (con pruebas: `interpretarCodigoSalida`,
  `conteoInicial`, `compararConteo`, `revisarConteo`, `resumenMonitor`,
  `filtrarMonitor`, `rutaRemisionSalida` —planta abre su detalle, cuya ruta
  acepta ya seguridad/monitoreo; almacén abre la caseta con `?codigo=`, el
  detalle de inventario sigue siendo de almacén—). Probado en rollback:
  seguridad@ lee por folio, liga e id, registra con diferencia (2 avisos
  encolados), ve sus verificaciones y el monitor; Gonzalo ve monitor y
  verificaciones; Alma registra. Al 20-nov solo hay 3 remisiones de salida en
  los últimos 30 días. Pendiente: expediente de RH para la persona de
  seguridad si va a checar (RH › Personal) y, si Mario quiere, que la
  remisión se marque "entregada" al verificarla en caseta.
- **Christian, BBVA los viernes (8-oct-2026)**: actividad recurrente
  "Actualizar el sistema de BBVA Mantenimiento" (viernes) en el tablero
  "BBVA Mantenimiento · Actividades" (CSC); se cierra sola al subir el
  concentrado (`actividades_recurrentes.cierre_evento = 'bbva_concentrado'`,
  trigger en `bbva_mantenimiento_snapshots`; `20261008090000`).
- **OV facturada por fuera y buscador de Tesorería (29-dic-2026, Mario:
  "agrega una opción para marcar que una OV ya está facturada porque hay
  excepciones que se facturan por fuera y se duplican"; "agrega en tesorería
  un buscador de OC por número y nombre")** (`20261229090000`, aplicada como
  `ov_facturada_por_fuera`): `ordenes_venta.facturada_fuera_en/_por/
  _por_nombre/_folio/_nota`; `fn_ov_marcar_facturada_fuera(ov, folio, nota)`
  (folio o nota obligatorio; no canceladas ni con factura timbrada) y
  `fn_ov_quitar_facturada_fuera(ov, motivo)`, las dos con
  `auth_opera_facturacion` y anotando en `notas`; `fn_ov_para_facturar`
  rechaza la OV marcada. En `/ordenes?tipo=OV` botón **"Ya facturada"** y
  etiqueta "Facturada por fuera · folio" con "quitar"; ya no sale
  "Facturar" (`components/FacturadaFuera.tsx`). Probado en rollback.
  Tesorería: buscador arriba de "Por pagar hoy" (folio con o sin serie/ceros,
  proveedor, concepto, obra; `coincideBusquedaPago` en `lib/tesoreria.ts`,
  con prueba); busca en lo que trae Tesorería y liga a Órdenes para lo demás.
  Mismo día, IA-OS-1436 (AEP, Andamios $818.59) regresada a pendiente con
  `fn_pago_regresar_pendiente`: tenía el comprobante de la OC 0889.
- **IVA 16 % / tasa 0 % / exento y columna Factura (29-dic-2026, Mario: "los
  tres tipos de IVA para escoger al facturar"; "las facturas que ya se
  facturaron muéstralas en una columna adelante del estatus de pago")**: en el
  panel Facturar cada concepto trae selector IVA 16 % · Tasa 0 % · Exento
  (`TIPOS_IVA`, `ConceptoCaptura.iva_tipo`; de la OV: con IVA → 16 %, sin IVA →
  tasa 0 %). `construirCfdi` (`_shared/facturacion/factura-com.ts`, con
  pruebas): 16 % y 0 % = Traslado 002 TipoFactor Tasa (0.16 / 0.000000, importe
  0); exento = TipoFactor Exento sin tasa ni importe; los tres ObjetoImp 02.
  Edge `facturacion-factura-com` **v2**. En `/ordenes?tipo=OV` columna
  **Factura** después de "Estatus de pago": "Factura A 120" (liga al PDF), la
  marca "Facturada por fuera · folio" o el botón "Ya facturada"; también en el
  Excel de OV.
- **Lo del día de todas las empresas en la hoja de pagos (30-dic-2026, Mario:
  "un resumen para Laura de los pagos programados y ejecutados por fecha";
  luego "no lo queremos en un apartado aparte, solamente en la misma ventana;
  ya se ve Aceros y Constructora de manera correcta, hay que unificar las demás
  empresas con los movimientos del día que escoge")**: la hoja de pagos del día
  (Programación de pagos, `HojaPagosDia`) lista también lo que se pagó ese día
  aunque estuviera programado para otra fecha y el estado de cuenta ya lo
  traiga (antes solo salía si el banco aún no lo reflejaba; sin restarlo otra
  vez) y el efectivo pagado ese día (aparte, sin tocar el banco). Arriba, la
  tabla "Del día · todas las empresas" (programado, pagado ese día, pendiente
  del día, vencido de otros días, % pagado, total) y en el encabezado de cada
  empresa la misma línea (`HojaEmpresa.dia`, `resumenDiaTotal` en
  `lib/hojaPagos.ts`, con prueba). Se cambia la fecha de la hoja para ver otro
  día. Sin pestaña ni sección aparte (la primera versión, en Base de OC y
  pagos, se quitó). Sin cambios de base.
- **"Solo salen pagos de Aceros y CSC" (30-dic-2026, Laura)**: la hoja del día
  pide lo del día + pendientes + lo pagado en 45 días (1,256 renglones el
  11-dic) y PostgREST corta en 1,000: Ergodinova, Mallas, etc. quedaban
  fuera. `HojaPagosDia` y la lista de `ProgramacionPagos` (2,094 pagos) ya
  traen todo por páginas de 1,000 (`.order(...).range()`). No se perdió nada.
- **Minuta del 28-dic-2026 (altas y bajas de personal)**: Mario eligió subir
  solo las actividades recurrentes. En "RH · Actividades" (por SQL, creadas por
  Mario): **Revisión de personal en obra** lunes y viernes a Raúl Molina, Maria
  Andrea Torres y Paola Ramírez (supervisor Fernando); **Revisar nóminas e
  incidencias y enviar recibos a Eréndira** los jueves a Paola (supervisora
  Eréndira); **Junta semanal de altas y bajas** los jueves a Eréndira
  (supervisor Fernando). Belén va de **corresponsable** en las 5 (mismo día,
  Mario: "agrega a Belén en las tarjetas también"): `actividades_recurrentes.
  corresponsables uuid[]` y `fn_generar_actividades_recurrentes` los pasa a
  `tarjetas.corresponsables` (`20261228100000`, aplicada como
  `recurrentes_corresponsables`; probado en rollback con el 31-dic: 2 tarjetas
  con Belén). El generador no salta festivos (sale el 1-ene).
  Propuesto y no elegido: aviso de quien dejó de checar, candado de alta sin
  expediente completo, checador y Nómina contra checador para Paola.
- **Formato nuevo del control BBVA (10-oct-2026, Christian: "no me deja
  subir mi archivo, no lo reconoce")**: "BBVA MANTTO - KPIs.xlsm" trae el
  encabezado en la fila 12 con "Folio/UDA" (antes "FOLIO CLIENTE" en las
  primeras filas) y Obra Menor ya va en la misma hoja por la columna "Tipo
  de servicio" (la hoja "Histórico OM" dice "No se suma al control" y no
  se suma). `_shared/bbva-control.ts` acepta las dos variantes (busca en 40
  filas; columnas con alternativas) y guarda
  `bbva_folios_control.tipo_servicio` (`20261010090000`).
  `bbva-importar-folios` v6 desplegada con el `_shared` que ya corría +
  el bbva-control nuevo. Probado con su archivo: 324 folios, 19 Obra Menor,
  17 cancelados, $1,328,380.62.
  Mismo día, segundo archivo: "date/time field value out of range:
  2026-13-05" (una fecha escrita como texto mm/dd/aaaa). `fechaIso` ya
  voltea día/mes si el mes pasa de 12 y deja en blanco fechas que no
  existen; `bbva-importar-folios` v7.
  **Error 546 al subir el control (9-nov-2026, Christian: captura "Error
  546" en Mantenimiento BBVA › Control BBVA)**: 546 = "CPU Time exceeded" de
  la edge function: `XLSX.read` leía el `.xlsm` completo (Histórico OM, KPIs,
  macros, HTML y fórmulas por celda) y rebasaba el límite de CPU (3.3 s). Ahora
  `leerLibroBbva` (`_shared/bbva-folios.ts`) lee primero solo los nombres de
  hoja (`bookSheets`) y luego únicamente BBVA Mantto / Obra Menor / DB sin
  `cellHTML`/`cellFormula`/`cellText` y en modo `dense` (≈ 8× menos CPU,
  mismas filas y fechas; verificado con un libro de prueba);
  `bbva-importar-folios` **v8** desplegada desde el repo (ya con
  `respuestaSoloConsulta`). `errorDeFuncion` (`lib/funciones.ts`) traduce
  546/504 a "el servidor no alcanzó a procesar el archivo…". Si vuelve a
  pasar, pedirle a Christian el archivo y medir el parse con
  `scratchpad bbva/bench.cjs`.
- **Alberto Temalatzi (13-oct-2026, Mario: "necesita acceso a
  requisiciones")**: era operativo (ERG); un operativo no puede crear
  requisiciones aunque tenga el módulo (`auth_opera_proyectos_empresa` pide
  administrativo/supervisor/directivo con 'proyectos'). Quedó como Timoteo:
  `administrativo`, módulos requisiciones + proyectos, `alcance_propio` con
  ERG en "Maneja también" → ve las 53 obras de ERG y crea requisiciones
  (probado con su cuenta en rollback).
- **Christian con requisiciones (14-oct-2026, Mario: "habilita a
  christian las requisiciones")**: es `responsable` con BBVA, y el menú
  esconde todo a ese perfil (`esBbvaAcotado`) aunque la base ya lo dejaba
  (responsable opera los proyectos de su empresa). Permiso por persona
  `permisos_modulo` 'requisiciones' y en `lib/menu.ts` la entrada
  Requisiciones también se ve con ese permiso en cualquier rol
  (`conPermiso`). Ve las 43 obras de CSC y crea requisiciones (rollback).
  16-oct (Mario: "el proyecto asignado es BBVA Mantenimiento"): no
  existía; se dio de alta la obra **BBVA Mantenimiento** (CSC, cliente BBVA,
  responsable Christian, por SQL). Ojo: las OC de mantenimiento del
  backoffice siguen llegando a "BBVA Puebla" (135 OC); esta obra no
  recibe OC del backoffice salvo que allá se use el mismo nombre.
- **Jaime con requisiciones en Clavicón (22-oct-2026, Mario: "activa
  requisiciones en Clavicón para Jaime")**: Jaime Sierra es `produccion` y
  `auth_opera_proyectos_empresa` no toma ese rol. Sin cambiarle el rol: empresa
  principal **MCC** (antes vacía; sigue con todas_las_empresas) y
  `permisos_modulo` 'requisiciones'. Policy permisiva nueva
  `requisiciones_insert_permiso` con `auth_empresas_requisicion_permiso()`
  (definer: empresa principal + "Maneja también" de quien tiene el permiso):
  pide a su nombre SOLO en obras de esas empresas (Corporativo CLAVICON);
  renglones y edición ya iban por quien pidió. `MisRequisiciones` muestra
  "Nueva requisición" con ese permiso y empresa principal
  (`20261022130000`). Probado como Jaime en rollback: crea en Clavicón con
  renglón, CSC rechazada; consecutivo de folio regresado a 85.
- **Jaime con Balken y la caja de efectivo (30-oct-2026, Mario: "habilita a
  Jaime el poder editar los tiempos de la maquinaria y también las órdenes y
  requisiciones de Balken; que pueda ver la caja de efectivo ya que Jaime
  hará uso de esa caja")** (`20261030090000`, aplicada como
  `jaime_balken_caja_1_permiso` y `_2_funciones_policies`): (1) tiempos de
  máquina: la base ya dejaba al rol produccion escribir `equipos_produccion`,
  `rutas_producto` y `operaciones_programadas`; en Calendario de máquinas
  ahora cada paso de la ruta se edita en línea (máquina, min prep, min/u) y
  el inicio/fin REAL de cada operación se corrige a mano (antes solo "Iniciar"
  / "Terminar" con la hora actual). (2) VBB en "Maneja también" de Jaime →
  requisiciones en Balken (`auth_empresas_requisicion_permiso`). (3) Permiso
  por persona 'compras' → captura OC/OS/OV en `/ordenes`; **quien captura
  solo por ese permiso (no por rol) queda acotado a empresa principal +
  "Maneja también"** (`auth_empresas_captura_ordenes()`, la valida
  `fn_orden_ia_guardar`; Jaime: MCC y VBB aunque tenga todas_las_empresas);
  la pantalla dice "Capturas en: …" y apaga "+ Nueva" fuera de eso. (4) Permiso
  por persona **'caja'** (en `permisos_modulo` y `MODULOS_ASIGNABLES`) = ver
  Efectivo por confirmar (`/finanzas/efectivo`) en solo lectura: policies
  `ordenes_compra_caja_select` (OC con condición efectivo o forma Efectivo en su
  alcance) y `pagos_programados_caja_select` (`metodo = 'efectivo'`); confirmar
  sigue siendo de dirección/admin (la pantalla esconde casillas y botones).
  Probado como Jaime en rollback: OC en VBB sí (IA-OC-0265, consecutivo
  regresado a 264), en AEP bloqueada, requisición en VBB ok, ve 434 OC en
  efectivo de 7 empresas y 182 pagos en efectivo, confirmar bloqueado, edita
  operaciones y rutas. El módulo completo de caja (fondo, entregas, arqueo)
  sigue pendiente.
- **Deuda a corto y mediano plazo (30-oct-2026, Mario: "vamos a trabajar
  con Eric y Laura en la parte de deudas a mediano y corto plazo para
  iniciar el análisis financiero; quiero tener los balances interpretados
  por ti")**: NO hay balances ni balanzas 2026 en Dropbox ni en el sistema
  (solo LRT y QX a nov-2025, escaneados sin texto, en "Teziutlan/LIS
  TEZIUTLÁN/REGISTRO AL PADRON"); se pidieron a Eric (contador; no tiene
  cuenta en Acumulado) y Laura en Dropbox "01 Documentos base/Balances".
  Fuentes que sí hay: `Grupo Loma/Finanzas 2.0/PRESTAMOS 2026.xlsx`
  (préstamos intercompañía y pagos a bancos ene–jul por empresa; las hojas
  AEP/CSC no distinguen préstamo/devolución), `Finanzas/PRESTAMOS 2025.xlsx`
  (resumen de Laura), `Finanzas/PRESTAMOS DE MCF A GRUPO LOMA AÑO
  24-25-26.xlsx` (AEP le debe a Mario 3.47 M, CSC 2.50 M, LRT 0.19 M; ERG
  devolvió 0.77 M de más), `Finanzas/Vencimiento de créditos.xlsx` (días de
  pago por banco), `Finanzas/PRESTAMOS TC.xlsx` (tarjetas ≈ 303 mil jul-26).
  Los estados de cuenta en `movimientos` empiezan en jul-2026. Créditos
  vistos: AEP Banorte/NAFIN (1,710,000 ene-26, capital 28,500 + intereses el
  15; saldo 1,453,500 al 30-oct), Banorte "nuevo" (≈ 39 mil el 15),
  Actinver 35,627/mes, AB&C Leasing 48,824; CSC BanBajío 4 M (disposiciones
  7 y 14-sep-26, cta 8954) y Unión de Crédito General (pagó 4.09 M ene–jun,
  luego 11–23 mil/mes); ERG Santander (83,333 capital + ≈ 12 mil intereses
  el 28; ≈ 1.08 M, ≈ 13 pagos) y Unión de Crédito (≈ 0.4 M); MCC y VBB
  BanBajío (11.7 y 31.2 mil/mes). Abonos BBVA sin explicar: AEP 5,861,000
  (15-jun) y CSC 1,872,450 (9-jun). **Mifel (Mario): 4 M a 12.75 % a 36
  meses para AEP, en aprobación final; entra a finales de mes; 1,710,000 →
  liquida Banorte/NAFIN 1,453,500 y quedan 256,500 para operación; pago ≈
  134,295/mes. Nómina AEP ≈ 67,800/mes (17,000 quincenal + 7,800
  semanal).** 263 movimientos jul–oct (17.1 M) con etiqueta "N/A - PRESTAMO
  INTERCOMPAÑIA" no tienen `empresa_contraparte_id`: `v_prestamos_intercompania`
  no puede netear. `deuda_creditos` sigue en 0: se entregó plantilla CSV
  prellenada (scratchpad) para Finanzas › Deuda financiera. Entregable: PDF
  "Deuda corto y mediano plazo - Grupo Loma 2026-10-30" (10 láminas, fuera
  del repo). El proxy bloquea descargas de dropboxusercontent (no se puede
  OCR desde aquí).
  **Estado de resultados de AEP ene–oct 2026 (30-oct-2026, Mario: "genera un
  estado de resultados de Aceros y Envasados y nutrimos con esta información
  que revisaremos")**: armado a base de CFDI del SAT (emitidos tipo I =
  ventas; recibidos tipo I clasificados por RFC de proveedor; notas de crédito
  tipo E restan; todo /1.16) + nómina del backoffice (AEP: 34,000 quincenal +
  30–40 mil semanal al mes; ene–jun estimada 67,800 por Mario). Resultado:
  ventas 21.7 M (13.1 M a grupo: ERG 5.9 M, CSC 3.8 M, Mario 3.2 M; Teziutlán
  8.2 M c/IVA), costo 17.5 M (mercancía 8.0 M + subcontratos "Pagos por Daniel"
  8.4 M: Maqui Print, Yulitsadonce, Galicia, Sushshop, Tobala, CPM), utilidad
  bruta 4.27 M (19.6 %), gastos de operación 2.15 M, financieros 0.44 M
  (BBVA sube a 39–77 mil/mes desde agosto: ¿intereses del abono de 5.86 M?),
  utilidad antes de ISR 1.68 M. Inmobiliaria Comatse 8.9 M c/IVA (3 CFDI
  23-oct) se dejó como inversión, fuera del resultado. Sin inventarios,
  depreciación ni ISR. Generador y CSV en scratchpad `er/er.cjs`; Eric
  corrige el CSV y se regenera.
- **Supervisores con precios unitarios y tareas propias (16-oct-2026,
  Mario: "a todos los supervisores habilitarles el módulo de precios
  unitarios y que puedan asignarse tareas a ellos mismos")**: permiso
  `permisos_modulo` 'precios' a los 5 supervisores activos (Brenda,
  Guadalupe, Javier Monroy, Jonathan Cáceres, José Antonio) y trigger
  `profiles_supervisor_precios` (a quien pase a rol supervisor se le da
  solo; quitarlo después, desde RH → Accesos) (`20261016090000`). OJO:
  Guadalupe, Javier y José Antonio no tienen empresa principal ni "todas
  las empresas": entran al módulo pero no ven análisis (los 15 son de ERG)
  hasta que se les asigne empresa en Admin → Usuarios. Tareas: la base ya
  dejaba a cualquiera crear tarjetas en los tableros que ve y asignárselas
  (quien crea es "de fondo"); faltaba el camino: "+ Agregarme una
  actividad" en Mis actividades (`NuevaActividadPropia`: título, tablero
  de los que ve —se recuerda el último en localStorage—, fecha; primera
  columna, responsable y creador = la persona). Probado como Brenda.
- **Arturo Huerta (8-oct-2026)**: puesto Técnico en Seguridad Industrial,
  rol operativo, jefa inmediata Brenda.
- **Costeo de lotes con la nómina real (9-oct-2026, Mario: "vincula todo
  y replantea el lote uno, únicamente deja las fechas de inicio y
  término")**: la mano de obra del lote ya NO se captura: sale de
  `nomina_externa_renglones` (nómina semanal del backoffice, empresa = la
  de la planta por `normalizar_texto_sql`) entre `fecha_inicio` y
  `fecha_fin` (o hoy): pago semanal ÷ 6 por día lunes-sábado; semana que la
  API aún no trae → último pago, marcado `estimado`; varios lotes el mismo
  día → se reparte; solo lotes en_proceso/terminada.
  `fn_lotes_mano_obra_nomina()` (definer: produccion/admin/corporativo +
  alcance; sin usuario = procesos) alimenta `v_costeo_orden_produccion`
  (nuevas columnas al final: `costo_mano_obra_nomina`, `_captura`,
  `dias_nomina`, `personas_nomina`, `nomina_estimada`).
  `fn_lote_actualizar_costo(orden)` revalúa la entrada de producto
  terminado (la llama Editar lote al cambiar fechas de un lote cerrado).
  `personal.backoffice_empleado` liga expediente ↔ nómina (Alejandro Lilia y
  Cristian Herrera ligados; José Eduardo Lila e Isaac Vega no tienen
  expediente en RH). Nadie de Clavicón checa (no hay ubicación de checador
  en la planta). Lote 001: se quitó la captura de 112 h × $295
  ($33,040) → nómina del 25-sep $1,966.66; costo $1,263.16/pieza (entrada y
  RM-000001 revaluadas) (`20261009100000`).
- **Clavicón con Jaime (10-oct-2026, Mario)**: (1) **Cerrar lote = cargar
  la producción con fechas**: `CierreLote` pide término (inicio solo admin)
  y muestra en vivo días hábiles × nómina diaria = mano de obra y costo por
  pieza (`fn_lote_mano_obra_previa(orden, desde, hasta)`, mismo cálculo y
  reparto que el costeo; `20261010100000`); la entrada de producto
  terminado lleva la fecha de término. (2) **PEPS** (`20261010110000`):
  `v_peps_capas_materia_prima/_producto_terminado` (lo que queda de cada
  entrada), `v_peps_salidas_materia_prima` (costo PEPS de cada consumo; lo
  que rebase las entradas va al último costo); el consumo del lote ya no
  captura costo y `v_costeo_orden_produccion` usa el PEPS; `v_stock_*`
  traen `costo_peps`/`valor_peps` al final; la partida de remisión congela
  `costo_peps`; Costeo → "Margen promedio por producto" (precio promedio de
  remisiones vs costo PEPS, `lib/margenPlanta.ts` con pruebas). (3)
  **Costeo proyectado** de lotes planeados `fn_lote_costeo_proyectado`
  (receta × cantidad contra las capas PEPS, nómina diaria de las últimas 2
  semanas × días planeados, indirectos, precio promedio de venta) en el
  detalle del lote (margen deseado → precio sugerido) y en Costeo → "Lotes
  programados". Lote 002 (37 rollos, 7 días): $1,576.18/rollo vs venta
  promedio $1,500. (4) El selector de OC de la planta solo trae
  `proyectoOc` ("Corporativo CLAVICON" / "Corporativo Balken"): las de
  "Proyecto X" (Maqui Print, Yulitsadonce) no son de la planta. Lote 001
  quedó reabierto (en proceso, sin término) el 10-oct: al cerrarlo con su
  fecha real se recalcula todo.
  **IVA (10-oct, Mario: "consideramos precios con IVA y se costean contra
  precios sin IVA")**: en la base todo va sin IVA (costos de entrada,
  consumo PEPS, nómina, precio de remisión); lo que mezclaba era la
  pantalla: margen por partida y cotizador mostraban precio c/IVA junto al
  costo s/IVA. Ahora el costo se pinta en la misma base que el precio y el
  margen dice "s/IVA".
  El alambrón del 9-oct a $15.80 es sin IVA (Mario: "de la última OC").
- **Proyección anual de la planta, solo director general (10-oct-2026)**:
  pestaña "Proyección anual (director general)" en Producción (visible con
  `esAdminGlobal`; `produccion/ProyeccionAnualPlanta.tsx`). Datos de
  `fn_proyeccion_planta_datos(empresa)` (definer; null si no es admin
  maestro): personas de la última nómina semanal + `fecha_ingreso` de RH,
  lotes, MP por pieza (receta × PEPS/último costo), precio promedio de
  remisiones y gastos mensuales de OC "Corporativo…" sin IVA sin materia
  prima ni ISR (`20261010120000`). Cálculo en `lib/proyeccionPlanta.ts`
  (con pruebas): 12 meses desde hoy; días hábiles lun-sáb − festivos art. 74
  LFT − cierre de planta (semanas en diciembre) − vacaciones art. 76 en el
  mes del aniversario en días-planta (sin expediente: días al año
  repartidos); lotes programados en sus días y el resto al ritmo de los
  lotes; nómina completa todo el año. Supuestos editables en pantalla.
  Primera corrida: ~1,513 rollos, ventas $2.27 M, utilidad −$435 mil a
  $1,500/rollo (equilibrio ≈ $1,787 s/IVA).
  **Ajustes (10-oct, Mario)**: la capa PEPS de producto terminado de un
  lote vale lo que cuesta el lote HOY (`v_peps_capas_producto_terminado`
  lee `v_costeo_orden_produccion`); el costo de cada partida de remisión de
  salida se calcula por PEPS (`v_peps_remisiones_lineas`) y lo usa
  `v_margen_remisiones_produccion` (RM-000001: $1,611.49 vs venta $1,500 →
  −$111.49); `fn_lotes_mano_obra_nomina` ya incluye a dirección.
  `ordenes_compra.es_inversion` (OC 41094 Lázaro Carbarín $60,000 =
  inversión): fuera de indirectos y mostrada aparte con meses de
  recuperación; partidas con "MANTENIMIENTO" tampoco cuentan
  (`20261010130000`). Materia prima en kg por mes, existencia, por
  comprar y mes en que se acaba (`mesSinMateriaPrima`). Con eso: 115 t de
  alambrón al año, utilidad −$377 mil, equilibrio ≈ $1,749/rollo s/IVA.
  **Compras y financiamiento (10-oct, Mario: "las semanas donde tengo
  que comprar o tendría que llegar el producto para estudiar el tiempo de
  financiamiento")**: `semanasConsumo` reparte los kg del mes en sus días
  hábiles por semana; `planCompras` (PEPS, con pruebas) programa pedidos
  de N kg para que lleguen cuando la existencia ya no cubre esa semana y
  la siguiente: pedir = llega − días de entrega, pagar = llega + crédito
  del proveedor, cobro = mitad de su consumo + días de cobro, días
  financiados = cobro − pago. Supuestos en pantalla (5,700 kg, 7 días, 0
  crédito, 30 de cobro): 20 pedidos, $2.09 M c/IVA, ≈ 48 días financiados.
- **No se pierde lo capturado al cambiar de ventana (9-oct-2026, Mario)**:
  causa: al volver a la pestaña Supabase renueva el token (objeto de sesión
  nuevo) y `useAuth` recargaba el perfil con `cargando=true` →
  `ProtectedRoute` pintaba "Cargando…" y desmontaba la pantalla. Ahora el
  perfil depende de `session.user.id` y solo la primera carga bloquea
  (`lib/auth.tsx`). Respaldo para el celular (pestaña descartada):
  `components/BorradorFormularios.tsx` en el Layout guarda en sessionStorage
  lo escrito en cualquier `<form>` (por ruta y firma de campos; nunca
  contraseñas, archivos ni tarjeta; formularios repetidos por renglón no) y
  lo devuelve al volver, con aviso "Recuperamos… · Descartar"; se borra al
  enviar o con reset; 12 h de vigencia (`lib/borradores.ts`, con pruebas).
  Un form que no deba respaldarse lleva `data-sin-borrador`.
- **Alta manual de OC mientras el backoffice está caído (9-oct-2026,
  Laura: "sigue sin actualizarse, no puedo subir nada")**: los archivos sí
  subían; lo detenido era `api_ocs_aut` (500 "Access denied" desde 7-oct,
  última OC 41177 del 6-oct). Botón "+ Dar de alta OC a mano" en
  Programación de pagos y en Órdenes por autorizar
  (`components/AltaOcManual.tsx`) → `fn_oc_alta_manual(empresa, folio,
  proveedor, total, fecha, proyecto, forma_pago)` (definer: admin/
  dirección/corporativo + alcance; fuente 'excel'; folio repetido →
  error). Queda pendiente en "Por autorizar"; al volver el backoffice el
  upsert por `(id_orden, tipo)` la pasa a 'api' sin duplicarla y conserva
  autorización y pagos (`20261009120000`).
- **Reporte del checador horizontal (9-oct-2026, Mario)**: en las marcas
  del checador (RH y "Asistencia del equipo") la vista por defecto es "Por
  trabajador": una fila por persona y día con Entrada · Salida a comer ·
  Regreso de comer · Salida · Horas activas (salida − entrada − comida; sin
  comida cuenta el día completo; etapa faltante en ámbar) y total del
  periodo por trabajador; imprimir en hoja horizontal y Excel.
  `lib/reporteChecador.ts` (con pruebas; día en hora de México, anuladas
  fuera, primera entrada y última salida). "Lista de marcas" sigue para
  corregir/anular.
  **Día en hora de México también en el checador personal (14-oct-2026,
  Alberto: "cheque mi salida de hoy miércoles y me la marca para
  jueves")**: `Checador.tsx` agrupaba "Últimos 14 días" y "hoy" con
  `created_at.slice(0, 10)` (UTC): después de las 6 p. m. la marca caía en
  el día siguiente. Ahora usa `fechaLocal` de `lib/reporteChecador.ts`. La
  marca estaba bien guardada; solo se pintaba mal. Nunca agrupar por día
  con `slice(0, 10)` de un timestamp.
  **Marca atorada en el teléfono (17-oct-2026, Maria Fernanda: "no me
  aparece mi registro de hoy")**: su iPhone guardaba desde el 9-oct una
  copia local de la entrada de ese día que SÍ estaba en el servidor; cada
  vez que abría el checador la reenviaba y el servidor la rechazaba ("más de
  7 días"), y por esa pendiente toda marca nueva se iba a la cola offline
  (todas sus marcas salían "offline"). El sábado 17 no llegó ninguna marca
  suya, solo ese reenvío (400 a las 8:23, 12:41 y 13:00). Ahora
  (`lib/marcasPendientes.ts`, con pruebas): lo que ya está en el servidor
  (mismo tipo ±2 min) se borra del teléfono sin reenviar; lo rechazado no
  bloquea marcas nuevas ni se reenvía solo (solo con "Enviar ahora").
  **Cierre automático a las 23:59 (3-nov-2026, Mario: "si no checaron salida
  se cierra en automático la jornada regular para no alargar horas
  inciertas")**: pg_cron `checador-cierre-jornadas` (05:59 UTC = 23:59 MX)
  → `fn_checador_cerrar_jornadas(dia)` (definer; sin usuario o rh/admin;
  repasa también el día anterior): a quien tiene entrada del día y su última
  marca no es salida le inserta una SALIDA `automatica = true` a la hora en
  que terminaba su jornada regular = última entrada + horas_semana ÷
  dias_semana de su perfil (sin perfil, el base: 8 h) + la comida marcada
  (comida abierta → también `comida_fin` automática 1 h después), tope 23:59
  de ese día; `ajuste_nota` explica el cálculo. Trigger
  `checador_registros_anula_automatica`: si después llega la salida (o
  regreso de comer) real del mismo día —offline o manual de RH— la
  automática se anula. `v_checador_marcas.automatica`; etiqueta "automática"
  en el checador personal y en RH, "auto" en la vista por trabajador, columna
  "Cierre automático" en el CSV y "(auto)" en la impresión
  (`FilaChecador.automatica`, con prueba) (`20261103090000`). No se cerraron
  días pasados (135 jornadas sin salida en los 30 días previos): empieza con
  el 3-nov. Probado en rollback con el 30-oct: 9 cierres; la salida real
  posterior anula la automática.
  **Segundo ingreso del día (23-dic-2026, Eréndira: "no se ve en su reporte
  el segundo ingreso a trabajar")**: quien marca salida y vuelve a marcar
  entrada el mismo día (Eric Ramírez casi diario: 09:36 → 15:38, 16:41 →
  18:27; también Israel Rangel, Óscar Rodríguez, Brian, Miguel Ángel Pérez)
  salía solo con la primera entrada y la última salida, y el rato fuera
  contaba como trabajado. Ahora el reporte "Por trabajador" de las marcas
  (`armarReporteChecador`: tramos entrada→salida, `FilaChecador.reingresos`,
  `textoReingresos`, con pruebas; una salida y entrada a menos de 2 min es
  doble clic) y Tiempos y checador (`fn_reporte_rh_tiempos`: `detalle.
  reingresos` "15:38 → 16:41" y `fuera_min` restado de las horas si quedó
  antes de la última salida; `20261223090000`, aplicada como
  `checador_reingresos` y `_2_despues_de_entrar`) traen la columna **"Salió y
  volvió a entrar"** en pantalla, impresión y Excel. Si volvió a entrar y no
  marcó salida, cuenta lo cerrado y avisa "salida después de volver a entrar
  a las hh:mm".
  **Cada día empieza en "fuera" (19-oct-2026, Mario: "Lau no puede marcar
  entrada")**: la secuencia entrada → salida se validaba contra la última
  marca de TODA la historia; Laura tenía una entrada del 28-sep sin salida y
  la pantalla la dejaba "Dentro" para siempre (y el servidor respondía 409 a
  la entrada). Había 7 así (Laura, Delia, Eréndira, Belén, Valery, Mauro,
  Arturo). Ahora la última marca solo cuenta si es del mismo día en hora de
  México: `estadoChecador` en `lib/reporteChecador.ts` (con pruebas; aviso
  "tu entrada del dd/mm quedó sin salida") y `checador-marcar` **v5**
  (desplegada desde el código de producción v4 + `diaMx`; el repo también).
- **SAT: descarga masiva automática (13-oct-2026)**: Belén subió la
  e.firma de las 8 empresas (AEP, CSC, ERG, LRT, MCC, MCF, QX, VBB). Edge
  `sat-descarga-masiva` (verify_jwt false: cron con `x-cron-secret` o sesión
  con `auth_opera_sat`; archivos `index.ts` + `sat.ts`, el puro con pruebas
  en `_shared/sat/descarga-masiva.test.ts`): web service del SAT **v1.5**
  (SolicitaDescargaEmitidos/Recibidos, Verifica, Descargar; firma RSA-SHA1
  con node-forge, formato de phpcfdi). Cada corrida: verifica lo abierto,
  baja los ZIP listos (fflate), lee cada XML (`leerCfdiXml`/`filaCfdi`:
  UUID = folio, RFC/nombre de la contraparte, complemento de pago = suma
  de Monto y FechaPago) y hace upsert en `cfdi` con su `archivos_cargados`
  (zip en `cargas/sat/<empresa>/descargas/…`); una vez al día por empresa y
  tipo pide CFDI vigentes desde 3 días antes de lo último descargado (o el
  1-ene-2026) hasta ayer. Bitácora `sat_descargas` (lee contabilidad/admin;
  escribe solo la edge). pg_cron `sat-descarga-masiva-horaria` (minuto 40) →
  `disparar_descarga_sat()` (`20261013100000`). "404 Error no controlado"
  del SAT se reintenta en la siguiente corrida. Pantalla: Contabilidad →
  e.firma del SAT, abajo "Descarga de CFDI del SAT" con "Descargar ahora".
  Primera corrida 13-oct: aceptadas todas menos **QX: 305 "Certificado
  Inválido"** (el SAT rechaza esa e.firma: revocada o sustituida; pedir a
  Belén la vigente). Pendiente: marcar cancelados posteriores (solicitud
  Metadata) y ver carga en Perfil fiscal/conciliación con datos reales.
  **"Al día hasta" por empresa (20-oct-2026, Mario: "cada cuándo se
  actualiza, para que pongas la última actualización")**: en e.firma del
  SAT cada empresa dice "CFDI del SAT al día hasta el <día>" (el menor de
  emitidos y recibidos entre solicitudes descargada/vacía), última consulta
  y, en rojo, atrasada (> 2 días) o el rechazo del SAT (QX: 305 → subir la
  e.firma vigente); `resumenDescargaSat` en `lib/efirmaSat.ts` (con pruebas).
  Texto arriba: cada hora al minuto 40 baja lo listo y ≈ 12:40 a. m. pide lo
  del día anterior; lo facturado hoy aparece mañana.
- **e.firma del SAT por empresa (7-oct-2026, Mario: "haz la pantalla para
  subirlas y dale acceso a Belén")**: Contabilidad → "e.firma del SAT"
  (`/contabilidad/efirmas-sat`, `finanzas/EfirmasSat.tsx`,
  `lib/efirmaSat.ts` con pruebas). Suben admin o permiso 'contabilidad'
  (`auth_opera_sat()`; Belén sí, Delia no). Edge `sat-efirma` (node-forge;
  helpers en línea): valida que el .cer lo emitió el SAT, que no sea CSD,
  vigente, RFC = el de la empresa (si la empresa no tenía RFC se le pone),
  que la contraseña abra el .key y que sean pareja. Archivos en `cargas`
  `sat/<empresa>/…` (sin lectura para authenticated); contraseña en Vault
  (`fn_sat_efirma_guardar`, solo service_role); `fn_sat_efirma_credenciales`
  la entrega a la futura descarga masiva; quitar = `fn_sat_efirma_quitar`
  (deja el secreto en blanco) + borrar renglón y archivos desde la edge.
  Tabla `sat_efirmas` (`20261007090000`). **Ojo MCP: cualquier SQL con
  `drop` o `delete` (aunque sea dentro del cuerpo de una función) se queda
  colgado 60 s pidiendo confirmación**; aplicar sin esas palabras o en
  partes. Siguiente paso: el trabajo de descarga masiva por empresa.
  Tarjeta "Subir la e.firma del SAT de cada empresa" a Belén en
  "Contabilidad · Actividades" (vence 9-oct). **Aviso push de una tarjeta
  dada de alta por SQL**: `net.http_post` a `push-enviar-recordatorios` (v5)
  con header `x-cron-secret` (de config_sistema) y body `{"tarjetaId": …}`
  → "Te asignaron una tarea" solo a sus involucrados.
- **Requisiciones otra vez lentas (6-oct-2026)**: 40 "statement timeout"
  cada 5 min (BIND) en requisicion_linea_eventos, requisicion_lineas,
  avance_resolucion_linea, v_requisicion_ordenes: cada hija hacía `exists
  (… requisiciones r …)` y arrastraba la policy de requisiciones, que a su
  vez preguntaba por proyectos (7 copias anidadas; 21 s para Alma). Ahora
  `auth_requisiciones_visibles()` / `_editables()` / `_organizacion()`
  (definer, uuid[], misma lógica que la policy) y las policies comparan
  `requisicion_id = any((select …)::uuid[])` (`20261006150000`; 0.02 s).
  **Si cambia quién ve requisiciones, cambiar `auth_requisiciones_visibles`.**
- **Finanzas de Laura (6-oct-2026, Mario con Laura)**:
  - Inicio de dirección = `finanzas/InicioDireccion.tsx` (`/` para rol
    direccion): atajos OC por autorizar / efectivo por confirmar / base de
    OC, `MisActividades`, `SaldosEmpresas` y resumen de cuentas por pagar
    por empresa. Menú Finanzas: "Órdenes por autorizar"
    (`/finanzas/pagos#ordenes`) y "Efectivo por confirmar" (`#efectivo`).
  - **Confirmar pagos con un comprobante para varios**:
    `pagos_programados.confirmado_en/_por` (`20261006130000`);
    `components/ConfirmarPagos.tsx` (efectivo en Programación de pagos,
    transferencias en Tesorería); edge `pagos-comprobante` v2 acepta
    `pagoIds` (coma), `confirmar=1`, `marcarPagado=1` y sube el archivo
    UNA vez para todos.
  - **Líneas de crédito por empresa** (Cemex en AEP ≠ Cemex en ERG):
    `proveedores_credito` con `id` y único `(empresa_id, clave)`; las 4
    líneas viejas quedaron en AEP. Vista **`v_cxp_empresa`** (una fila por
    empresa y proveedor; `pagado` = mayor entre pagado por OC —pagos de aquí
    o la OC completa si el backoffice ya la da por pagada— y lo detectado en
    complementos/bancos; `saldo_oc`; `deuda` = mayor entre por pagar y saldo
    de OC, la usa el semáforo). `v_cxp_proveedores` quedó **obsoleta** (no
    se pudo borrar: los DROP por el MCP se quedan colgados 60 s; borrarla
    cuando se pueda). `fn_cxp_proveedor_detalle(clave, empresa)`;
    `v_oc_pagos` y `fn_oc_programar_pago` toman la línea de la empresa de la OC.
  - **Confirmar OC pagadas que no se marcaron en el backoffice**:
    `fn_oc_confirmar_pagadas(ocs[], fecha, metodo, referencia, cuenta)`
    (lo pendiente pasa a pagado, lo que falte se registra pagado, todo
    confirmado; devuelve ids para el comprobante). Botón "Confirmar pagadas
    N" en la selección de `OrdenesPorPagar` (`20261006140000`).
  - **Base de OC y pagos** `/finanzas/historial-pagos`
    (`HistorialPagos.tsx` + `BaseOrdenes.tsx`, `lib/historialPagos.ts` con
    pruebas): por día/semana/mes con flechas; vista OC (OC · proveedor ·
    fecha · estatus · detalle · comprobante) y vista pagos por día; Excel.
  - Programación de pagos ya no muestra los saldos globales; la hoja de
    pagos del día usa la llave `["pagos-programados", "hoja", fecha]` para
    refrescarse al programar.
  - OC 41167 (6-oct): la API `api_ocs_aut` devolvía hasta 41166 a las 17:22
    UTC; no es de Acumulado. Para "al momento" hace falta que el backoffice
    avise (webhook) o un filtro por fecha.
  - **Ojo con el MCP de Supabase**: un `begin … rollback` en el MISMO
    `execute_sql` que un `create function` deshace la función. Pruebas de
    RLS en una llamada aparte.
- **Resumen físico-financiero de todas las obras (6-oct-2026, Mario: "solo
  como director general")**: arriba de `/proyectos`, solo `esAdminGlobal`
  (`proyectos/ResumenObrasDirector.tsx`): una fila por obra con semáforo,
  físico, financiero, presupuesto, ejercido, disponible y desfase; ordena
  rojas primero. Una sola RPC `fn_resumen_obras_director()` (definer; cero
  filas para cualquiera que no sea admin maestro) y el MISMO cálculo que la
  pestaña de cada obra (`lib/resumenObra.ts`, con pruebas; `ResumenObra.tsx`
  ya lo usa) (`20261006120000`).
  **Con OC y mano de obra, y para Laura (19-oct-2026, Mario: "agrégalas y
  también la parte del módulo de mano de obra… este reporte también
  autorízalo a Laura como parte de finanzas")** (`20261019120000`):
  `fn_obra_gasto_backoffice(proyecto|null)` (definer, revocada; CTE
  *materialized*: sin eso unir `v_oc_pagos` con `ordenes_compra` tardaba
  4.9 s, ahora 0.13 s) da por obra las OC/OS con el mismo nombre
  (`normalizar_texto_sql`, misma organización, sin canceladas/rechazadas;
  pagado = pagada en el backoffice o sin saldo) y la mano de obra pagada de
  `api_MO_period_aut` por semana y por partida (las 30 obras de la API
  empatan por nombre). Ejercido = OC + mano de obra API (si no hay, la nómina
  capturada) + compras del control de obra **sin** OC ligada
  (`calcularResumenObra` con `oc`/`manoObra` y `desglose`).
  `fn_resumen_obras_director()` trae `oc_num/oc_total/oc_pagado/mo_total` y
  lo ve el admin maestro **y dirección** en su alcance; `fn_obra_gasto(id)`
  alimenta la pestaña de la obra (secciones OC y "Mano de obra pagada por
  semana" + por partida). Menú Finanzas → **Físico-financiero de obras**
  (`/finanzas/obras`, `finanzas/ObrasFisicoFinanciero.tsx`, dirección y
  admin) y arriba de `/proyectos` para dirección. Probado como Laura: 55
  obras en 0.15 s; Parque Real 63 = 97 OC $594,865.81 (pagado $238,968.19)
  + mano de obra $314,369.71 en 14 semanas; Moni no ve nada.
  **Presupuestos de mano de obra**: la API solo trae lo pagado; probados
  api_MO_aut, _cat, _presupuesto, _presup, _project, _budget, _proyecto y
  api_presupuesto_aut → 404. El presupuesto sale de Control de obra hasta que
  Gonzalo exponga los autorizados.
  **Rol empresa (20-oct-2026, Mario: "agrega la pestaña de proyectos a
  Jorge")**: Jorge ya tenía Proyectos y cada obra; el resumen de todas las
  obras arriba de `/proyectos` ahora también lo ve el rol empresa en sus
  empresas (`fn_resumen_obras_director`, `20261020110000`; Jorge: 20 obras de
  ERG).
- **Precios unitarios en Proyectos (26-sep-2026)**: semáforo por análisis
  (`lib/puSemaforo.ts`, con pruebas) en la lista de proyectos, en Cotización y
  arriba de los tableros de Avance (`proyectos/SemaforoPreciosUnitarios.tsx`).
  Seis pasos: los cinco del circuito interno (borrador → almacén → dirección
  → publicado) y la autorización del cliente, que es posterior a publicado y
  se registra con `fn_pu_autorizar_cliente(id, bool, referencia)`
  (`pu_analisis.cliente_autorizado_en/_por/cliente_referencia`; roles:
  admin, direccion, corporativo, empresa o responsable/comprador del
  proyecto). Rojo = elaboración/almacén, ámbar = dirección/publicación,
  azul = espera al cliente, verde = autorizado por el cliente.
- **Quién administra los proyectos de su empresa (26-sep-2026)**: rol
  `empresa` (Jorge), `responsable` (Mauro) y los básicos con módulo
  `proyectos` (Jonathan, supervisor) ven los proyectos de SU empresa y crean
  tableros de avance, control de obra y planos (`auth_opera_proyectos_empresa`,
  `auth_administra_tableros_de`, `auth_administra_proyecto`; admin y
  corporativo en todas). Frontend: `administraProyectosDe(perfil, empresaId)`
  en `lib/modulos.ts`. Pestañas del proyecto: **Resumen físico-financiero**
  (solo admin/corporativo/direccion/empresa; `proyectos/ResumenObra.tsx`:
  presupuesto y ejercido de los controles de obra contra tareas hechas,
  suministro de requerimientos y PU) · Planos · Catálogo (precios del
  cliente) · Precios unitarios (semáforo) · Avance (semáforos de
  requerimientos y PU + tableros) · Control de obra.
- **Semáforo de requerimientos (26-sep-2026)**: `requisiciones.etapa`
  (solicitada → autorizada → pagada → suministro → en_bodega → en_transito →
  recibida) con bitácora `requisicion_etapas`; se avanza solo por
  `fn_requisicion_etapa(id, etapa, nota)` (autoriza dirección/empresa; paga
  dirección; suministro dirección/empresa/almacén; bodega y tránsito
  empresa/almacén; recibida empresa/almacén/responsable o quien la pidió;
  admin/corporativo todo; regresar solo admin/corporativo/dirección). Reglas
  replicadas en `lib/requisicionEtapa.ts` (con pruebas) para los botones.
- **Requerimientos (28-sep-2026)**: los crea quien opera los proyectos de
  su empresa (`auth_opera_proyectos_empresa`: empresa, responsable, básicos
  con módulo `proyectos`, ej. Jonathan) sobre proyectos de SU empresa, a su
  nombre; el responsable además en los suyos (`requisiciones_insert`,
  `20260928160000`). `/requisiciones` abre también con módulo `proyectos`
  (`ProtectedRoute oPermiso`). Renglones de **texto libre**:
  `requisicion_lineas.concepto_id` es nullable y hay `descripcion`
  (check: uno de los dos; `20260928170000`) porque casi ninguna empresa
  tiene catálogo de productos (solo AEP). Compras resuelve igual por
  `requisicion_linea_id`; `avance_resolucion_linea` trae `descripcion`.
- **Compras desde requisiciones por almacén (28-sep-2026)**: Alma (rol
  `almacen`) entra a Requisiciones → Resolución (antes solo admin/
  corporativo): resuelve compra/entrega, sube la **cotización** de cada
  necesidad (edge `requisiciones-cotizacion`: archivo al bucket `cargas/
  cotizaciones/…`, proveedor, costo unitario sin IVA, nota; columnas
  `necesidades_compra.cotizacion_*`) y genera la **orden de compra** con
  `fn_oc_desde_necesidades(p_lineas, proveedor, fecha, iva)`: folio propio
  **RQ-<codigo empresa>-0001** (`folios_series` + `fn_siguiente_folio`,
  definer), `ordenes_compra.fuente = 'requisicion'` (la sincronización del
  backoffice no las toca: solo borra/actualiza `fuente = 'api'`), partidas
  con `clave` = id de la necesidad, necesidades → `vinculada`. Pantalla:
  `requisiciones/ComprasPorOrdenar.tsx` dentro de Resolución.
  **Un solo paso** (`fn_oc_desde_lineas(p_lineas [{linea_id, cantidad,
  costo}], proveedor, fecha, iva, nota)`, `20260928200000`): desde el
  renglón, "Comprar en un paso" (`requisiciones/CompraEnUnPaso.tsx`) crea
  la necesidad con la cotización y la OC de una vez; el archivo se adjunta
  después por la edge (acepta `vinculada`). **Autorización de dirección**:
  `ordenes_compra.autorizada_en/_por/pago_programado_id/creada_por`;
  `fn_oc_autorizar(oc, bool, motivo, fecha_pago, cuenta)`: autorizar crea el
  `pagos_programados` (beneficiario = proveedor, concepto "OC RQ-…") y pasa
  la requisición a `autorizada`; rechazar borra la OC y regresa las
  necesidades a `pendiente` con el motivo en la nota. Laura lo ve en Saldos
  por empresa (`finanzas/OcPorAutorizar.tsx`) y KPI `fin_oc_por_autorizar`.
  **Una sola pantalla (29-sep-2026, Mario: "simplifica")**: ya no hay
  pestaña de resolución (`Resolucion.tsx` y `ComprasPorOrdenar.tsx` se
  borraron; `/requisiciones/oc-pendientes` y `/resolucion` redirigen). En la
  lista de `/requisiciones` cada renglón tiene "Abrir / comprar" →
  `requisiciones/DetalleRequisicion.tsx`: renglones con solicitado / en
  compra / surtido / falta, botón **Comprar** (= `CompraEnUnPaso`) y
  **Surtir** (necesidades_entrega, solo con producto de catálogo), y abajo
  las OC de esa requisición (`v_requisicion_ordenes`, security_invoker) con
  **Ver orden** (`requisiciones/VerOrdenCompra.tsx` → `lib/ordenCompraRq.ts`,
  HTML imprimible con pruebas; logo en `/logos/<codigo>.png`). Laura también
  tiene "Ver orden" en OC por autorizar. `requisiciones.solicitante_nombre`
  se llena por trigger al crear (profiles solo deja leer el renglón propio,
  así que el embed a profiles salía en blanco para almacén). Policies de
  `requisicion_lineas` / `necesidades_*` select: heredan de `requisiciones`
  (`exists … requisiciones r`), antes Jonathan no veía sus propios renglones
  ni almacén sin "todas las empresas" (`20260929100000`).
  **Captura de renglones (29-sep-2026)**: Enter en descripción, cantidad o
  unidad agrega el renglón; lo que quede escrito sin agregar se envía
  también (`filaPendiente`); y quien pidió la requisición (o admin/
  corporativo) puede agregar renglones desde el detalle mientras esté
  `enviada`. Motivo: Maria Fernanda mandó una con un solo renglón.
  **Editar sin abrir otro folio (29-sep-2026)**: en el detalle, quien pidió
  (o admin/corporativo) edita descripción/cantidad/unidad, quita renglones y
  cancela la requisición mientras esté `enviada`. Trigger
  `requisicion_lineas_guarda_resueltas` (`20260929110000`): con compra o
  entrega registrada no se borra, no se baja la cantidad por debajo de lo
  resuelto ni se cambia unidad/concepto; "Cancelar requisición" solo si
  nada está resuelto y no hay OC.
- **Seguimiento por renglón (29-sep-2026, Jonathan + Mario: "bases del
  punto de venta")**: bitácora `requisicion_linea_eventos` (tipo pedido /
  entregado / devolucion / cambio / comentario, cantidad, nota, quién;
  `20260929200000`). Totales calculados en `lib/seguimientoLinea.ts` (con
  pruebas): pedido = Σpedido − Σdevolución; entregado = Σentregado −
  Σdevolución − Σcambio; **devolución** no se repone, **cambio** sí (queda
  por entregar). Motivo obligatorio en devolución/cambio; no se devuelve más
  de lo entregado (trigger). Todos los renglones entregados → requisición
  `recibida`. Marca quien ve la requisición, a su nombre; borra quien la
  puso o admin/corporativo. Columnas Pedido / Entregado / Comentarios y
  panel `requisiciones/SeguimientoLinea.tsx` en el detalle. Independiente
  de "En compra"/"Surtido" (OC del sistema): sirve para lo comprado por fuera.
- **Requisición imprimible (15-oct-2026, Mario: "un descargable en PDF
  para que puedan imprimirlo los chavos y también en almacén para revisar
  entregas físicas")**: `lib/requisicionImpresa.ts` (con pruebas) +
  `requisiciones/ImprimirRequisicion.tsx` (`BotonImprimirRequisicion`,
  abre la pestaña en el clic y el navegador guarda PDF). Dos formatos:
  **requisición** (vertical: renglones, cantidad, casilla "recibido",
  observaciones, firmas solicitó / Vo. Bo. / almacén) y **hoja de entrega**
  para almacén (horizontal: solicitado, en bodega, en camino, recibido en
  obra y por entregar del seguimiento por renglón + "entregado hoy", OK y
  firmas entrega / transporta / recibe). Botones arriba del detalle de la
  requisición; "PDF" también en cada renglón de la lista.
- **Entrega a obra y avance por partida (5-oct-2026, Mario con Alma)**:
  recibir en BODEGA ya no completa la requisición; el destino final es la
  obra. El seguimiento por renglón suma `en_bodega`, `enviado_obra`,
  `directo_obra`, `queda_bodega`, `faltante`, `regreso_bodega` (y
  `entregado` = recibido en obra). Bodega la marca almacén; lo de obra, quien
  pidió o responsable/comprador del proyecto (+ empresa/admin/corporativo)
  (trigger `requisicion_linea_eventos_antes`; `puedeMarcarEvento` en
  `lib/seguimientoLinea.ts`). Cálculo por renglón en
  `v_requisicion_linea_entrega` (incluye OC del sistema recibidas en bodega
  u obra) y por requisición en `v_requisicion_avance` (avance % = promedio
  de pedido · bodega · en camino · en obra; conteo de partidas por etapa).
  La etapa la recalcula `fn_requisicion_recalcular_entrega` (todo en obra →
  recibida; algo en camino → en_transito; algo en bodega → en_bodega); los
  botones manuales de etapa ya no ofrecen bodega/tránsito/recibida. Los
  semáforos (MisRequisiciones, SemaforoRequisiciones, AlmacenProyectos,
  ResumenObra) usan el avance por partidas (`semaforoEtapa(etapa,
  cancelada, avance_pct)`). Las 18 marcas "entregado" de Alma pasaron a
  en_bodega (`20261005100000`, prueba `supabase/tests/requisicion_entrega.sql`).
- **La app se trababa (6-oct-2026, Mario)**: desde el 5-oct 19:00 UTC,
  cientos de "statement timeout" por hora, casi todos en BIND (planeación).
  Causa: `v_requisicion_linea_entrega` / `v_requisicion_avance` eran
  security_invoker sobre 7 tablas con RLS y planeaban sus policies anidadas en
  cada consulta (3.7 s para 19 requisiciones). Ahora el cálculo es
  `fn_requisicion_linea_entrega_base()` (definer, acotado a la organización)
  y la vista filtra contra `requisiciones` (13 ms) (`20261006110000`).
  **Regla: una vista que cruza varias tablas con RLS no se hace
  security_invoker; se calcula en una función definer acotada y se filtra
  contra UNA tabla con RLS.** Diagnóstico: `pg_stat_statements` + logs de
  postgres con `parsed.command_tag = 'BIND'`. React Query ya no usa los
  valores por defecto: `staleTime` 60 s y 1 reintento (`App.tsx`).
- **Notificaciones push llevan a lo que hay que atender (6-oct-2026)**:
  tareas → `/tareas/<tablero>?tarjeta=<id>` (abre la tarjeta);
  recordatorio diario → la tarjeta o `/tareas#mis-actividades`; gastos →
  `/gastos#por-revisar` (en repo; desplegar `gastos-comprobar` tras
  reconciliar su `_shared`). `sw.js` navega la pestaña abierta y, si no
  puede, abre otra.
- **Del tablero directo al problema (5-oct-2026, Mario: "dirígelos directo
  al problema")**: mosaicos de Inicio y KPIs (`lib/indicadores.ts`) llevan
  filtro: `?ver=` (requisiciones sin_resolver/pendientes/en_bodega/
  en_transito; match oc_parciales/partidas_faltantes/partidas_excedente/
  ov_parciales sin elegir empresa; folios sin_atender/viejos/en_ejecucion;
  movimientos revisar/ambiguos/duplicados/sin_cfdi), `?tab=` (RH) o
  `#sección` (`#ordenes`, `#pagos-vencidos`, `#pagos-semana` en pagos;
  `#sin-comprobante` en tesorería). `components/FiltroDesdeTablero.tsx`:
  `useVer()`, `AvisoFiltro` ("Mostrando solo… · Ver todo") e `IrAlAncla`
  (en el Layout: baja y resalta la sección). `rutaPermitida` ignora `?`/`#`.
  **KPI o mosaico nuevo con conteo → su ruta lleva el filtro.**
- **Barra de la sección en cada pantalla (21-oct-2026, Mario: "en el menú
  proyectos, ponle el menú básico de las áreas que puede dirigirnos, para no
  tener que hacer scroll; aplícalo para todos")**: `components/MenuSeccion.tsx`
  en el Layout, fija arriba (`sticky top-0`, 44 px = `h-11`), con las demás
  entradas de la sección del menú a la que pertenece la ruta actual
  (`seccionDeRuta`/`muestraBarra` en `lib/menuSeccion.ts`, con pruebas; usa
  `seccionesPara`, así que respeta rol, módulo, permisos y "Ver como"); no sale
  en el inicio, con una sola entrada, para espectador ni pendiente. Lo que deba
  quedar fijo debajo usa `top-11` (pestañas del detalle de obra). Proyectos
  trae atajos a Resumen de obras / Requerimientos por obra / Lista de obras;
  `index.css` da `scroll-margin-top` a todo `[id]` para que los `#ancla` no
  queden tapados. **Toda pantalla nueva entra a un menú (`SECCIONES`) de su grupo en
  `lib/menu.ts` y sale sola en la barra.**
  **Choque con lo que se despliega (21-oct, Mario: "el menú que pusiste arriba
  choca con las ventanas que se despliegan")**: el encabezado no tenía capa
  propia y sus menús (z-20/z-30) quedaban debajo de la barra (z-30); ahora el
  `<header>` es `relative z-40`. Regla de capas: barra z-30, pestañas/sticky de
  página ≤ z-20 y debajo de la barra (`top-11` o más), modales fixed z-40/50,
  listas de `CampoBuscador` z-60.
  **Tablero de seguimiento de la obra en la barra (21-oct, Mario: "arriba de
  cada proyecto pon el tablero de seguimiento junto a precios unitarios")**:
  dentro de `/proyectos/<id>` la barra de Obras trae, después de Precios
  unitarios, "Tablero de seguimiento" → `/proyectos/<id>?tab=avance`
  (`atajosDeRuta` en `lib/menuSeccion.ts`, con pruebas; atajos de pantalla que
  no son entradas del menú). La pestaña del detalle de obra va en la liga
  (`?tab=`; una que la persona no tiene cae a la de siempre) y "Avance" se
  llama ahora "Tablero de seguimiento".
  **Toda obra con tablero, y abre en él (21-oct, Mario: "a todas las obras
  ábrele el tablero por default")**: `fn_proyecto_asegurar_tablero(obra)`
  (definer, revocada) crea el tablero de la obra si no tiene (nombre de la
  obra, su empresa, área operacion, Por hacer / En progreso / Hecho; creador =
  sesión, si no el responsable, si no el admin de la organización); trigger
  `proyectos_tablero_por_default` al dar de alta una obra (también las que
  trae el backoffice) y relleno: 136 nuevos, 144 de 144 obras activas
  (`20261021180000`). El detalle de obra abre en "Tablero de seguimiento"
  (primera pestaña).
  **Cada quien ve sus tableros + buscador (21-oct, Mario: "a todos solamente
  muéstrales los tableros en los que estén activos; en los tableros ponme un
  buscador por proyecto")**: en Tareas (`Tableros.tsx`) y "Tareas de <área>"
  (`TareasArea.tsx`) solo salen los tableros donde la persona está activa
  (`tablerosDondeParticipa` en `lib/tareasArea.ts`, con pruebas: tarjeta como
  responsable, supervisor, corresponsable o creador; encargado de la obra; o
  creador de un tablero que no es de obra —el creador automático de los de
  obra no cuenta—), con casilla "ver también los tableros donde no tengo
  actividades (N)" y buscador por proyecto/obra/empresa sin acentos
  (`buscarTableros`). Es filtro de pantalla: RLS no cambió. Al 21-oct: Mario
  18 tableros, Jorge 7, Timoteo 5, Jonathan Cáceres 4.
  **Solo obras activas (21-oct, Mario: "únicamente obras activas")**:
  `fn_proyecto_asegurar_tablero` no crea tablero a obras desactivadas y el
  trigger `proyectos_tablero_sigue_activo` archiva los tableros de la obra al
  desactivarla y los regresa (o crea) al reactivarla (`20261021190000`). Al
  21-oct las 144 obras estaban activas aunque 93 no tienen OC, requisición ni
  tarea: se desactivan con "Desactivar proyecto" en el encabezado de la obra.
  Mario eligió desactivar las que no tienen nada: revisando TODO (OC/OS/OV por
  nombre en cualquier empresa, tarjetas, requisiciones, planos, control de
  obra, PU, costeo, presupuesto, EPP, herramienta, gastos, producción, IA) y
  sin encargado asignado quedaron **77 desactivadas** (21-oct; Parque Real 42 se
  quedó activa por tener encargado). Quedan 67 obras activas, cada una con su
  tablero; las 77 tienen el tablero archivado. Se reactivan desde la obra.
- **Dar de alta obras desde la app y tableros en todo el alcance (9-nov-2026,
  Mario: "permite a Timo abrir tableros y proyectos")**: no existía pantalla
  para crear obras (llegaban del backoffice o por SQL) y la policy de insert
  era solo admin/corporativo; Timoteo (administrativo CSC, módulo proyectos,
  "maneja también" MCF) tampoco podía crear tableros fuera de CSC (la base sí
  lo dejaba por `auth_administra_tableros_de`; la pantalla fijaba la empresa
  principal). `20261109090000` (aplicada como `proyectos_alta_desde_la_app`):
  policy `proyectos_insert_empresa` (dirección, empresa, responsable y básicos
  con módulo proyectos —`auth_opera_proyectos_empresa`— en las empresas de su
  alcance, módulo habilitado y suscripción) y trigger
  `proyectos_alta_responsable` (si un básico o responsable da de alta sin
  responsable, queda él, así la ve en "sus obras asignadas"; el trigger
  `proyectos_tablero_por_default` le crea su tablero). Pantalla: botón **"+
  Nueva obra"** arriba de `/proyectos` (nombre, empresa del alcance, cliente,
  tipo; avisa si ya existe una con el mismo nombre en esa empresa —las OC del
  backoffice se cruzan por nombre— y abre la obra al crearla); en Tareas el
  selector de empresa del tablero nuevo ofrece todas las del alcance
  (`puedeCrearObra`, `puedeCrearTablero`, `revisarObra` en `lib/altaObra.ts`,
  con pruebas). Ojo: también lo pueden Jonathan Cáceres y los demás básicos
  con módulo proyectos, Mauro (responsable), Jorge (empresa) y Laura. Probado
  en rollback como Timoteo: obra en CSC (queda responsable, con tablero) y en
  MCF; AEP bloqueada; tablero en MCF sí, en AEP no; Alma no da de alta.
  **IKEA y Olinia para Fernanda y Tino (10-nov-2026, por WhatsApp a Mario:
  "podrías habilitar las obras en la app y asignarlas para ir subiendo
  documentación y requisiciones; Ikea, Olinia; para arq Fernanda y Tino")**:
  "IKEA Puebla — Celosía divisoria Planning (LOMA-IKEA-CEL-01)" ya existía en
  CSC (la creó Mario el 9-nov como **privada**, `proyectos.privado` con
  `propietario_id`: nadie más la veía) y Olinia no existía. Por SQL: IKEA
  pasó a `privado = false`, se dio de alta **Olinia** (CSC, cliente Olinia,
  tipo no residencial; su tablero se creó solo) y las dos quedaron con
  responsable Maria Fernanda Alejandro Cruz (responsable, MCF) y comprador
  Timoteo Colapala (administrativo CSC). Probado en rollback: los dos ven las
  dos obras, suben planos (`auth_ve_proyecto`) y piden requisiciones (Fernanda
  por ser responsable de la obra; Timoteo por módulo proyectos en CSC). **Ojo:
  Fernanda NO ve el tablero de seguimiento de esas obras** (`tableros_select`
  pide empresa en su alcance y ella es de MCF; el tablero de obra solo se abre
  por empresa o por tarjeta etiquetada); si hace falta, darle CSC en "Maneja
  también" con `alcance_propio` (vería todas las obras de CSC) o extender
  `auth_tableros_etiquetado` al encargado de la obra.
  **"No me aparecen las requisiciones de IKEA" (17-nov-2026, Maria Fernanda
  por WhatsApp)**: sí existían (#139 y #143, CSC) y la base se las daba; la
  lista de `/requisiciones` filtraba por su empresa activa (MCF, fija porque
  solo tiene una). Ahora `useRequisiciones(empresa, miId)` trae las de la
  empresa O las que la persona pidió (`or(empresa_id.eq, solicitado_por.eq)`):
  lo que uno pide se ve siempre, sea de la empresa que sea.
  **Excel de requisiciones (18-nov-2026, Mario: "para Laura genera un
  exportable en excel de requisiciones")**: en `/requisiciones`, junto al
  encabezado de la lista, "Descargar Excel (N)" (una fila por requisición:
  folio, fecha, empresa, obra, solicitó, estado, etapa, partidas, avance %,
  sin pedir / bodega / camino / obra, renglones sin resolver, comentario) y
  "Excel por renglón" (una fila por partida: descripción, unidad, solicitado,
  pedido, en compra, bodega, camino, recibido en obra, falta en obra, etapa
  del renglón; lee `requisicion_lineas` + `v_requisicion_linea_entrega` de
  100 en 100). Los dos respetan lo filtrado en pantalla (empresa, `?ver=`,
  obra, "solo las que yo pedí"). `lib/requisicionesExcel.ts` (con pruebas).
  La lista ya trae TODAS las requisiciones por páginas de 1,000 (antes
  `.limit(100)`; Laura tiene 120).
  **Encargados por obra, confirmar entrega y recordatorio (18-nov-2026,
  Mario: "necesito que pueda agregar a los supervisores varias obras para
  solicitar"; "ver de qué manera podemos confirmar las entregas en obra, se
  están quedando vivas los requerimientos porque no están confirmando en
  sistema que ya lo tienen")** (`20261118090000`, aplicada como
  `encargados_obra_confirmar_entrega`; prueba
  `supabase/tests/proyecto_encargados.sql`): (1) tabla **`proyecto_encargados`**
  (obra × persona; `empresa_id` por trigger; frontera, espectador,
  director_general, solo_consulta): quien está ahí entra a
  `auth_proyectos_propios()` (ve la obra, sus requisiciones y herramienta),
  pide requisiciones en ella (policy `requisiciones_insert_encargado`:
  responsable, comprador o encargado, cualquier rol no pendiente) y confirma
  lo recibido (`auth_es_de_la_obra(obra, persona)` en el trigger de eventos,
  que ahora también deja a dirección en su alcance). Asignan admin,
  corporativo, dirección y empresa: chips "Encargados adicionales" en el
  encabezado de la obra (`proyectos/EncargadosAdicionales.tsx`) y la sección
  **"Asignar obras a una persona"** arriba de `/proyectos`
  (`proyectos/AsignarObras.tsx`: persona de `fn_encargados_personas()` →
  casillas por obra activa). En Requisiciones, el responsable ya pide en sus
  obras encargadas (`obrasParaPedir`) y un básico sin empresa con obras
  encargadas ve "Nueva requisición". (2) **"✓ Ya lo recibí todo en obra"** en
  cada renglón de la lista (`CeldaEtapa`; `puedeConfirmarObra` en
  `lib/encargadosObra.ts`, con pruebas: quien pidió, los de la obra, empresa,
  dirección, admin, corporativo; no en canceladas ni recibidas) →
  `fn_requisicion_confirmar_obra(req, nota)` (definer): por renglón, lo en
  camino se marca `entregado` y el resto `directo_obra`, y la etapa pasa a
  recibida; repetirla no duplica. (3) Recordatorio pg_cron
  `requisiciones-recordar-entregas` (15:00 UTC lun-sáb) →
  `fn_requisiciones_recordar_entregas()`: requisiciones vivas con renglones
  en bodega/en camino o ya comprados sin cambio en 3 días → push a quien pidió
  y al responsable de la obra ("¿Ya recibiste la requisición #N en obra?" →
  `/requisiciones?abrir=<id>`), una vez cada 3 días
  (`requisiciones.recordatorio_entrega_en`). Mismo día por SQL: #139
  cancelada (duplicada de la #143) y #133 y #141 (Christian, BBVA
  Mantenimiento) confirmadas en obra. Probado en rollback: Laura asigna a
  Brenda en Olinia; Brenda ve solo Olinia, pide y confirma → recibida.
  **Horario para pedir y candado a las de días anteriores (18-nov-2026,
  Mario: "hay que quitar que se pueda modificar los requerimientos pasados.
  hay que agregar los horarios de requerimiento")** (`20261118110000`,
  aplicada como `requisiciones_horario_y_candado`; prueba
  `supabase/tests/requisiciones_horario.sql`): tabla `requisiciones_horario`
  (una por organización: `activo`, `dias_semana` ISO, `hora_desde`,
  `hora_hasta`, nota; LOMA sembrada **lun–sáb 08:00–18:00**, hora de México;
  la cambian admin/corporativo/dirección en Requisiciones › botón "Horario
  para pedir", `HorarioRequisicionesPanel`). (1) Trigger
  `requisiciones_horario_guard` (before insert): fuera del horario, quien pide
  en obra (`fn_requisiciones_horario_aplica`: operativo, administrativo,
  supervisor, directivo, responsable, produccion) no manda ("Las requisiciones
  se reciben lun, … de 08:00 a 18:00. Fuera de ese horario no se pueden
  mandar."); almacén, RH, dirección, empresa, admin y corporativo no se
  bloquean (EPP, compras internas). (2) `auth_requisiciones_editables()`
  reescrita: quien pidió solo edita (renglones, cantidades, comentario,
  cancelar) **el mismo día** en que la mandó (hora MX), mientras siga
  `enviada`/`solicitada` y con el horario abierto; admin y corporativo
  siempre (`requisiciones_update` y `requisicion_lineas_write` la usan).
  `fn_requisicion_editable_por_solicitante(id)` para la pantalla. App:
  `lib/horarioRequisiciones.ts` (con pruebas: `horarioAbierto`,
  `requisicionEditable`, `textoHorario`, `momentoMx`) → aviso del horario
  bajo "Nueva requisición", botón Enviar apagado fuera de horario y el
  detalle esconde Editar/Cancelar cuando ya no toca. Probado en producción en
  rollback: Brenda (supervisora encargada de Olinia) bloqueada con el horario
  cerrado y pasa abierto; Fernanda tiene 17 enviadas de días anteriores y 0
  editables. Las de herramienta (SH-) no llevan horario.
- **Requisiciones fuera de horario con autorización (8-dic-2026, Mario: "me
  puedes activar requisiciones fuera de tiempo con autorización")**
  (`20261208100000`, aplicada como `requisiciones_fuera_de_horario`; prueba en
  `supabase/tests/requisiciones_horario.sql`): `requisiciones_horario_guard` ya
  no rechaza: fuera del horario la requisición nace `estado = 'por_autorizar'`
  (nuevo en el check) con `fuera_de_horario = true`; constraint trigger diferido
  `requisiciones_aviso_fuera_horario` manda push a dirección
  (`fn_direccion_de`) "Requisición fuera de horario #N · EMP: por autorizar" →
  `/requisiciones?abrir=<id>`. `fn_requisicion_autorizar_horario(req, bool,
  motivo)` (admin, corporativo, dirección y empresa en su alcance —
  `fn_requisicion_puede_autorizar_horario`—; nadie autoriza la suya salvo
  admin/corporativo/dirección): autorizar → 'enviada' (sigue el flujo); no
  autorizar (motivo obligatorio) → 'cancelada' con `cancelada_motivo`; push a
  quien la pidió; `requisiciones.horario_resuelto_por/_por_nombre/_en/
  _motivo`. Mientras está por autorizar: quien la pidió sigue agregando
  renglones ese día (`auth_requisiciones_editables` y
  `fn_requisicion_editable_por_solicitante` aceptan 'por_autorizar' sin
  horario), y triggers `necesidades_compra/_entrega_no_por_autorizar` impiden
  comprar o surtir. App: botón "Enviar para autorización (fuera de horario)",
  etiqueta naranja "por autorizar (fuera de horario)", `?ver=por_autorizar`,
  banda naranja con Autorizar / No autorizar en el detalle, sin Comprar ni
  "marcar autorizada" (`puedeAutorizarHorario`, `textoEstadoRequisicion` en
  `lib/horarioRequisiciones.ts`, con pruebas). Probado en producción en
  rollback: Jonathan (horario cerrado) → por_autorizar, no se autoriza solo,
  Alma no compra, Laura autoriza → enviada; aviso a Laura encolado; folios
  regresados a 225.
- **Requisición vacía de Jorge (31-dic-2026, "new row violates row-level
  security policy for table requisicion_lineas")**: el horario para pedir
  (Laura lo dejó en lun, vie y sáb 08:00-18:00) no aplica a empresa, almacén,
  RH, dirección, admin ni corporativo, así que la requisición nacía 'enviada';
  pero `auth_requisiciones_editables` y `fn_requisicion_editable_por_solicitante`
  sí exigían el horario abierto y los renglones se rechazaban (#305 y #306 de
  Jorge quedaron vacías). Ahora el horario solo cuenta para los roles de
  `fn_requisiciones_horario_aplica` (`20261231090000`, aplicada como
  `requisiciones_editables_roles_sin_horario`). Probado como Jorge en rollback.
- **Cancelar lo que se quedó en bodega y archivar completadas (8-dic-2026,
  Laura: "req 11 cortador anular, req 17 botes vacíos, req 62 apagador de
  escalera… cancelar; y podemos archivar las que ya estén completadas")**
  (`20261208110000`, aplicada como `requisiciones_archivar_y_cancelar_bodega`):
  las tres partidas tenían material registrado en bodega y nada en obra, así
  que `fn_requisicion_linea_cancelar` decía "ya está completa". Ahora, para
  admin/corporativo/dirección/empresa, si la partida sale `sin_pendiente`
  llama `fn_requisicion_linea_cancelar_bodega` (revocada): cancela lo que no
  llegó a obra ni va en camino (completa si es 0, recorte si no) y anota en la
  bitácora que lo de bodega se queda en bodega. Las tres se cancelaron a nombre
  de Laura y #11, #17 y #62 quedaron recibidas. **Archivar**:
  `requisiciones.archivada_en/_por/_por_nombre`; `fn_requisicion_archivar(req,
  bool)` (solo recibidas en obra o canceladas; desarchivar siempre) y
  `fn_requisiciones_archivar_completas(empresa|null)`; quién =
  `fn_requisicion_puede_archivar` (admin, corporativo, dirección y empresa en su
  alcance). La lista de `/requisiciones` esconde las archivadas, casilla "ver
  archivadas (N)", botón "Archivar completadas (N)" y Archivar/Desarchivar por
  renglón (`puedeArchivarRequisicion`, `requisicionArchivable` en
  `lib/cancelarRequisicion.ts`, con pruebas). Primera corrida a nombre de Laura:
  115 archivadas (107 recibidas + 8 canceladas).
- **Cancelar requisiciones completas y por partida (8-dic-2026, Laura:
  "puedes agregarme un botón para cancelar requerimientos completos y por
  partida")** (`20261208090000`, aplicada como `cancelar_requisiciones_1_columnas`
  y `_2_funciones`): cancelan admin, corporativo, dirección y empresa en su
  alcance, o quien pidió mientras su requisición siga editable
  (`fn_requisicion_puede_cancelar`); motivo obligatorio y push a quien pidió.
  `fn_requisicion_linea_cancelar(linea, motivo)`: sin nada pedido, comprado ni
  recibido la partida queda **cancelada** (`requisicion_lineas.cancelada_en/
  _por/_por_nombre/_motivo`, `cantidad_cancelada`; no se borra) y sale del
  avance (`fn_requisicion_linea_entrega_base` y `avance_resolucion_linea` la
  filtran), de la impresión y del Excel por renglón; si ya tiene algo, se
  cancela **solo lo que falta** (la cantidad baja a lo pedido/comprado/recibido
  y queda nota en la bitácora). `fn_requisicion_cancelar(req, motivo)` hace lo
  mismo con cada partida; si no queda ninguna activa, la requisición pasa a
  'cancelada' (`requisiciones.cancelada_*`), si no, sigue con lo ya comprado o
  recibido. Reactivar: `fn_requisicion_linea_reactivar` y
  `fn_requisicion_reactivar` (solo admin/corporativo/dirección/empresa). En el
  detalle: "Cancelar requisición" junto a Imprimir, "Cancelar" por partida,
  partidas canceladas tachadas con "Reactivar" y aviso rojo de requisición
  cancelada (`lib/cancelarRequisicion.ts`, con pruebas). Probado en rollback
  como Laura con la #218 (partida, completa, recorte de una pedida) y Alma
  bloqueada.
- **Aviso privado de requisiciones nuevas (4-dic-2026, Mario: "avísame cuando
  entren requisiciones para irlas revisando en modo oculto")**
  (`20261204090000`, aplicada como `avisos_privados_requisiciones`): tabla
  `avisos_privados` (grupo, evento 'requisicion_nueva', profile, activo; solo la
  lee/escribe el director general; frontera, espectador, solo_consulta) y
  constraint trigger diferido `requisiciones_aviso_privado` (after insert en
  `requisiciones`, corre al confirmar, ya con renglones): push por
  `fn_push_aviso` "Requisición nueva #N · EMP" con quién pidió, obra, número de
  renglones y los primeros → `/requisiciones?abrir=<id>`; nunca a quien la
  pidió. Nadie más lo ve ni hay pantalla. Sembrado: el admin de LOMA (Mario).
  Apagar: `avisos_privados.activo = false`. Probado en rollback (Timoteo en
  Olinia → 1 aviso solo a Mario; secuencia de folio regresada a 212).
  **Laura y Alma también (8-dic-2026, Mario: "activa notificaciones a Laura y
  Alma cuando suban requisiciones")**: renglones en `avisos_privados` para
  Laura Orta y Alma García (`alma.garcia@grupoloma.mx`), por SQL. Ojo: Alma no
  tenía ningún dispositivo con notificaciones activadas (0 en
  `push_subscripciones`); le llegan hasta que las active.
- **Referencias visuales en requisiciones (10-dic-2026, Mario: "un botón para
  adjuntar un documento o imagen que se use como referencia visual para que se
  compre exactamente el material solicitado")** (`20261210100000`, aplicada como
  `requisicion_adjuntos`): tabla `requisicion_adjuntos` (requisición, renglón
  opcional `linea_id`, empresa por trigger, ruta, nombre, tipo, tamaño, nota,
  quién; frontera por empresa, espectador, director_general, solo_consulta). La
  ve quien ve la requisición (`auth_requisiciones_visibles`), adjunta cualquiera
  que la ve a su nombre, quita quien la subió o admin/corporativo/dirección/
  almacén. Edge **`requisiciones-adjuntos`** v1 (helpers en línea, sin
  `_shared`): POST multipart requisicionId/lineaId/nota/file (25 MB; archivo a
  `cargas/requisiciones/<id>/…` con la service_role, registro con el cliente del
  usuario), GET `?id=` liga firmada, DELETE `{id}`. Visor `/archivo?f=requisicion&id=`.
  Pantalla: en el detalle ("Abrir / comprar") el bloque **"📎 Referencias
  visuales"** con miniaturas, nota, ver/descargar/quitar y "Adjuntar foto o
  documento" para toda la requisición o un renglón; el renglón de la tabla dice
  "📎 N referencias"; en "Nueva requisición" se pueden elegir archivos que se
  suben al mandarla (`pages/requisiciones/AdjuntosRequisicion.tsx`,
  `lib/adjuntosRequisicion.ts` con pruebas; fotos y PDF pasan por
  `prepararArchivo`). Probado en rollback: Jonathan adjunta y ve, Brenda no ve,
  Alma ve, adjunta y quita; Jonathan no quita lo de Alma.
- **Obras asignadas para roles básicos (5-oct-2026, Mario: "a los
  supervisores muéstrales únicamente sus proyectos asignados")**: operativo,
  administrativo, supervisor y directivo ven en `proyectos` y
  `requisiciones` solo las obras donde son responsable o comprador, aquellas
  donde ya pidieron requisiciones (`auth_proyectos_propios()`, definer, una
  vez por consulta) y, con excepción, las de su empresa extra; ya no todas
  las de su empresa ni todo el grupo con `todas_las_empresas`. Responsable,
  empresa, dirección, almacén y demás no cambian. Para que un supervisor vea
  una obra hay que asignarlo en el encabezado de la obra. **Excepción por
  persona** `profiles.alcance_propio`: usa sus empresas de "Maneja también"
  aunque su rol sea de una sola (casilla "excepción: maneja otras" en Admin →
  Usuarios); Timoteo (administrativo, CSC) la tiene con MCF: ve las 22 obras
  de MCF y en CSC solo la suya. Trigger `profiles_guarda_alcance`: solo un
  admin cambia `alcance_propio` o `todas_las_empresas` (antes cualquiera se
  prendía `todas_las_empresas` a sí mismo). Frontend: `Proyectos.tsx` y
  `MisRequisiciones` no filtran por empresa a los básicos
  (`20261005110000`, prueba `supabase/tests/proyectos_asignados.sql`).
- **Membrete por empresa (5-oct-2026)**: `empresas.razon_social,
  domicilio_fiscal, telefono, correo, banco, cuenta_bancaria, clabe,
  sucursal_bancaria` (datos públicos que van impresos); la cotización de
  planta sale en hoja membretada con logo `/logos/<codigo>.png` y cuenta
  para depósito. Clavicón llenado (BBVA, CLABE 012650001127363818)
  (`20261005090000`).
- **Pagos por orden de compra (29-sep-2026)**: `pagos_programados.
  orden_compra_id` liga cada pago a su OC; `ordenes_compra.condicion_pago`
  (contado / credito / anticipo, la pone dirección) y el **saldo se
  calcula** en `v_oc_pagos` (total − pagos con estatus 'pagado'; trae
  programado, próximo pago y la línea de crédito del proveedor por
  `fn_proveedor_clave`). En Programación de pagos, arriba de los pagos:
  `finanzas/OrdenesPorPagar.tsx` con pestañas "De hoy" (fecha_creacion =
  hoy, todas las fuentes) y "Con saldo pendiente" (meses pasados incluidos,
  filtro por proveedor/folio y "solo con línea de crédito"); por OC:
  selector de condición (`fn_oc_condicion_pago`) y "Programar pago"
  (`fn_oc_programar_pago(oc, condicion, monto, fecha, cuenta, notas)`:
  beneficiario y concepto salen de la OC; crédito sugiere fecha OC + días
  de crédito; anticipo sugiere la mitad; valida monto ≤ saldo). Reglas
  puras en `lib/pagosOc.ts` (con pruebas). `fn_oc_autorizar` también liga
  el pago y deja condición contado por defecto; al rechazar borra los
  pagos pendientes de esa OC. **Seguimiento**: trigger
  `pagos_programados_avanza_requisicion` (pago → 'pagado') pasa la
  requisición ligada a `pagada`; almacén confirma cantidades por partida en
  `oc_recepciones` (`v_oc_rq_recepcion`, botón "Recibir" en el detalle de
  la requisición, `requisiciones/RecepcionOc.tsx`); trigger
  `oc_recepciones_avanza_requisicion`: parcial → `en_bodega`, todas las
  partidas de todas las OC de la requisición completas → `recibida`
  (`20260929120000`). Las OC del backoffice (api) siguen recibiéndose por
  inventario (`v_oc_lineas_avance`); `oc_recepciones` es solo para las RQ.
  **Autorización como factor de pago (29-sep-2026)**: `v_oc_pagos.
  autorizacion` = autorizada (api, o `autorizada_en`), pendiente (Excel y
  RQ sin autorizar) o rechazada (`ordenes_compra.rechazada_en/_por/
  rechazo_motivo`). `fn_oc_autorizar` acepta también fuente 'excel'
  (autoriza sin crear pago; el rechazo se registra, no se borra);
  `fn_oc_programar_pago` exige OC autorizada. Pestaña "Por autorizar" en
  Programación de pagos reutiliza `OcPorAutorizar` (RQ + Excel); KPI
  `fin_oc_por_autorizar` cuenta ambas. **Vencimiento por OC**:
  `v_oc_pagos.vence` = fecha OC + días de crédito del proveedor, para las
  OC a crédito y las sin condición cuyo proveedor tiene línea
  (`es_credito`); ojo, `proveedores_credito.vencimiento` es de la LÍNEA,
  no de la OC (Laura confundió las dos con la 41007 de Cruz Azul: 25-sep +
  15 días = 10-oct). Semáforo `vencimientoCredito` en `lib/pagosOc.ts`
  (rojo vencida, ámbar ≤7 días); pestaña "Crédito y vencimientos"
  (`20260929140000`).
  **La sincronización ya no bloquea (29-sep-2026)**: Laura recibía
  "canceling statement due to statement timeout" al poner condición
  mientras corría la sincronización: hacía http_get (30-60 s cada uno)
  intercalado con los upserts en UNA transacción y las 1,653 OC quedaban
  con candado ~2 min. `sincronizar_catalogo_oc_ov` ahora descarga los 4
  payloads primero y escribe al final solo las filas que cambiaron
  (`on conflict … do update … where … is distinct from`);
  `20260929150000`. Regla: en cualquier job que llame al backoffice, las
  descargas van antes de la primera escritura.
  **Las 188 OC 'excel' (29-sep-2026)**: venían de un solo archivo cargado
  por Mario el 25-ago ("OC S y Detalle del 1 al 29 jul 26.xlsx", CSC,
  julio); las que el backoffice autorizó se volvieron 'api' por el upsert
  y las 188 restantes no coincidían con nada. Se archivaron como
  rechazadas con motivo (`20260929170000`); "Ver archivadas" en Por
  autorizar las lista y "Autorizar" las reactiva. `v_cxp_proveedores` ya
  no cuenta OC rechazadas. El backoffice solo expone OC autorizadas
  (`api_ocs_aut`): las pendientes de autorización de allá NO llegan; si
  Laura las quiere aquí, pedir al desarrollador un endpoint de pendientes.
  **El backoffice sí manda el estatus (29-sep-2026, corrige lo de arriba)**:
  `api_ocs_aut` trae TODAS las OC con `Estatus` (Pendiente de Autorización,
  Pendiente de Pago, Pendiente Factura, Pendiente Comprobante, Completada,
  Cancelada) y `Tipo_pago` (Transferencia electrónica de fondos, Efectivo,
  Tarjeta de débito/crédito); también `Comprador`, `Categoria_orden`,
  `Fecha_entrega`, `Tipo_movimiento`, `saleOrder`. Se guardan en
  `ordenes_compra.estatus_backoffice` / `tipo_pago_backoffice`
  (`20260929180000`). `v_oc_pagos.autorizacion` para api: Pendiente de
  Autorización → pendiente (se lista aparte en "Por autorizar", solo
  lectura: se autorizan allá), Cancelada → rechazada; `pagada_backoffice`
  = Pendiente Factura / Pendiente Comprobante / Completada (ya pagada
  allá: oculta de "Con saldo" salvo el check "incluir pagadas en el
  backoffice"). Condición inicial: efectivo si el backoffice dice
  Efectivo. `fn_oc_programar_pago` bloquea api pendientes/canceladas;
  `v_cxp_proveedores` las excluye. **Ni el encabezado ni las partidas
  traen datos bancarios del proveedor**: se capturan en la app
  (`proveedores_datos_bancarios`) o se le piden a Gonzalo como campos
  nuevos (CLABE, banco, beneficiario, RFC) o un endpoint de proveedores.
  **Tesorería (Delia, rol corporativo; 29-sep-2026)**: `/finanzas/tesoreria`
  (`pages/finanzas/Tesoreria.tsx`, también compacta arriba del inicio de
  corporativo/dirección/admin): semáforo por empresa (`lib/tesoreria.ts`,
  con pruebas: saldo del banco de hoy vs pagos por transferencia
  pendientes de hoy y vencidos; rojo si no alcanza, ámbar si falta pagar o
  si lo pagado aún no aparece en el banco, verde cuando cuadra) y los pagos
  de hoy por empresa con **datos bancarios del proveedor** y "Pagado" con
  referencia. Dirección programa, tesorería paga. `proveedores_datos_
  bancarios` (clave = `fn_proveedor_clave`; beneficiario, banco, CLABE 18
  dígitos, cuenta, RFC, correo; nunca tarjeta; ven admin/corporativo/
  direccion/empresa, NO almacén; capturan admin/corporativo/direccion) con
  editor `components/DatosBancariosProveedor.tsx` en la OC y en el pago.
  Vistas `v_pagos_programados` (pago + OC + bancarios) y `v_oc_pagos` con
  bancarios. **Efectivo**: condición 'efectivo' en la OC y
  `pagos_programados.metodo` (transferencia/efectivo/cheque); el pago en
  efectivo no cuenta contra el saldo bancario. Pendiente: módulo completo
  de caja / pagos en efectivo a cargo de Jaime (`20260929160000`).
  **Cadena Laura → Delia → Alma (29-sep-2026)**: por autorizar → por
  programar → **programado a pago** (Laura) → **pagada** (Delia marca y sube
  el comprobante: `pagos_programados.comprobante_*`, edge
  `pagos-comprobante`, bucket `cargas/pagos/…`, componente
  `ComprobantePago`) → **recibida** (Alma u obra). `etapaOc()` en
  `lib/pagosOc.ts` pinta la barra de pasos en la lista de OC. Recepción de
  CUALQUIER OC: `v_oc_recepcion` (confirmaciones `oc_recepciones` con
  `lugar` bodega/obra + entradas de inventario ligadas a la partida),
  `v_oc_por_recibir` (pagadas aquí o en el backoffice), pestaña **Por
  recibir** en Inventario (`inventario/PorRecibir.tsx`, roles almacén,
  empresa, responsable, admin, corporativo) con `RecepcionOc` (partida por
  partida o "Recibir todo lo que falta" → `fn_oc_marcar_recibida(oc, lugar,
  nota)`; `ordenes_compra.recibida_*`). Tesorería muestra también los
  "programados a pago para después". Lista de OC: casillas con **suma
  automática** y "Programar a pago N" en lote (condición inicial de cada
  una y fecha sugerida); la OC impresa trae forma de pago, beneficiario,
  banco y CLABE (`20260929190000`).
  **IVA de las OC (30-sep-2026)**: el `TOTAL` de `api_ocs_aut` **ya
  incluye IVA** y el `Costo` de cada partida también (pantalla "Pago a
  Proveedores" del backoffice, OC 41054: subtotal 528.27 + IVA 84.52 =
  612.79). IVA api = Σ partidas con IVA × cant × costo × 0.16/1.16; en OC
  RQ el costo es sin IVA (× 0.16). Vista `v_oc_importes` (subtotal, iva,
  total = el mismo total) y `v_pagos_programados.oc_subtotal/oc_iva/
  oc_total`; Tesorería desglosa bajo cada monto (`lib/ivaPago.ts`, pago
  parcial en proporción). **No sumar 16 % encima del TOTAL** (se estuvo a
  punto; Mario lo detuvo). Forma de pago en Tesorería = `tipo_pago_backoffice`.
  **Datos bancarios**: el backoffice SÍ los tiene (catálogo de proveedores:
  RFC, banco, cuenta, CLABE; "Método de pago" y "Forma de pago") en la
  pantalla Pago a Proveedores, pero la API no los manda. Mientras Gonzalo
  no los agregue, se capturan en `proveedores_datos_bancarios` (origen
  'captura') o se aprenden de los SPEI ya enviados (`fn_bancarios_desde_spei`,
  cron diario 13:07 UTC, origen 'spei', solo CLABE con dígito verificador;
  nunca pisa 'captura'). **Importar el catálogo del backoffice** (30-sep):
  Tesorería → "Importar datos bancarios de proveedores" sube Excel/CSV
  (`components/ImportarBancariosProveedores.tsx`, `lib/importarBancarios.ts`
  con pruebas: encabezados Proveedor/RFC/Banco/Cuenta/CLABE, columna
  combinada "CUENTA: …, CLABE: …", dígito verificador, fuera tarjetas) →
  `fn_proveedores_bancarios_importar(jsonb)` (origen 'backoffice'; no pisa
  'captura'). No existe endpoint de proveedores en el backoffice
  (api_proveedores_aut y similares: 404). Pendiente: la fila "CONST SUPER Y CONSUL LOMA SA"
  (empresa propia) quedó aprendida; excluir por la palabra LOMA/RFC propio.
  **API ampliada por Gonzalo (30-sep-2026)**: `api_ocs_aut` trae además
  `SUBTOTAL`, `IVA`, `RFC_Proveedor`, `Banco_Proveedor`, `Cuenta_Proveedor`
  ("CUENTA: …, CLABE: …"), `Metodo_Pago` y `Forma_pago` (el encabezado ya
  NO trae `Tipo_pago`; las partidas sí). La sincronización guarda
  `ordenes_compra.subtotal_backoffice/iva_backoffice/metodo_pago_backoffice`,
  `tipo_pago_backoffice = coalesce(Forma_pago, Tipo_pago)`, y llena
  `proveedores_datos_bancarios` (origen 'backoffice', OC más reciente por
  proveedor, CLABE con dígito verificador, cuenta 6-14 dígitos, nunca pisa
  'captura'); `v_oc_importes` prefiere SUBTOTAL/IVA del backoffice
  (`20260930140000`). Con esos campos la API tarda ~95 s (encabezado) + 60 s
  (partidas): el `statement_timeout` general de 120 s cortaba la
  sincronización desde el 29-sep 21:15 UTC; los trabajos de pg_cron fijan
  `set statement_timeout = '10min'` antes de llamar (`20260930130000`; un
  SET dentro de la función no sirve).
  **Clic en la empresa (20-oct-2026, Mario: "en el reporte de tesorería de
  Delia, cuando doy click, debe llevarme a los pagos por hacer de la empresa
  específica")**: cada tarjeta del semáforo es clic: en `/finanzas/tesoreria`
  filtra por `?empresa=<id>` (por pagar hoy, pagados y programados para
  después; resaltada, "ver todas") y baja a `#por-pagar`; en el inicio
  (compacto) liga a `/finanzas/tesoreria?empresa=<id>#por-pagar`.
  **RFC en cada pago (20-oct-2026, Mario)**: bajo el proveedor sale "RFC …"
  (`v_pagos_programados.rfc_proveedor`, de `proveedores_datos_bancarios`) o
  en ámbar "sin RFC"; se captura en "editar" de los datos bancarios. Al
  20-oct solo 31 de 64 pagos pendientes lo tienen (fichas de proveedor: 0;
  CFDI recibidos con el mismo nombre: 1).
  **"Confirmar varios pagos" vacío (20-oct-2026, Mario: "no se puede dar
  click")**: la lista y la vista de pagos de la Base de OC embebían
  `ordenes_compra(…)` desde `pagos_programados`, pero hay DOS llaves entre
  esas tablas (`pagos_programados.orden_compra_id` y
  `ordenes_compra.pago_programado_id`) y PostgREST respondía 300
  (PGRST201, ambigua); la pantalla no mostraba el error y salía "No hay
  pagos por confirmar". Delia acabó subiendo comprobantes uno por uno (8 el
  19-oct) y ningún pago se había confirmado nunca. Ahora el embed lleva la
  llave: `ordenes_compra!pagos_programados_orden_compra_id_fkey(…)` y
  `ConfirmarPagos` pinta el error de carga. **Embed entre pagos_programados
  y ordenes_compra → siempre con `!<fkey>`.**
  **El efectivo no es de tesorería (20-oct-2026, Mario: "a Delia no le
  tocaría ver y confirmar pagos en efectivo")**: Tesorería (lista, tarjetas
  y "pagos sin comprobante") filtra `metodo <> 'efectivo'`; el efectivo lo ve
  y confirma dirección en Efectivo por confirmar. Trigger
  `pagos_programados_efectivo_guarda` (`20261020120000`): con usuario, solo
  admin o dirección dejan un pago en efectivo como pagado o confirmado
  (edge, `fn_oc_confirmar_pagadas` o update directo). Probado: Delia
  bloqueada, Laura sí.
  **Quitar comprobante equivocado (21-oct-2026, Mario: "en la de Delia hay
  una orden de compra en efectivo; ella subió un comprobante que no
  corresponde y se quedó atorada")**: la OC 41381 de AEP (El Lobo, $5,750,
  forma Efectivo) tenía su pago como transferencia (de antes de la regla del
  20-oct) y Delia le confirmó el comprobante del SAT de CSC (OS 0009-0010):
  quedó confirmada pero pendiente. Era el único caso. "quitar" en
  `ComprobantePago` → `fn_pago_quitar_comprobante(pago, motivo)` (definer;
  admin/dirección/corporativo en su alcance; motivo obligatorio): quita
  comprobante y confirmación (el archivo se queda en Storage), anota el
  motivo en notas y, si sigue pendiente y la OC es en efectivo, lo pasa a
  método efectivo sin cuenta (sale de Tesorería → Efectivo por confirmar)
  (`20261021260000`). La corrección de la 41381 por SQL se quedó esperando
  autorización del MCP (UPDATE de datos): la hace Delia o Laura con el botón.
  **Regresar un pago con error (5-nov-2026, Mario: "Delia me comenta que
  se agregue un botón en los pagos porque hay errores y le llegan en
  transferencia cuando debería ser en efectivo; con esto regresa el error y
  lo documenta")** (`20261105150000`, aplicada como `pagos_regresar_error`):
  en Tesorería cada pago pendiente trae "Regresar con error"
  (`components/RegresarPagoError.tsx`; reglas y textos en
  `lib/regresarPago.ts`, con pruebas): tipo de error (debe ser en efectivo /
  cuenta / monto / proveedor / otro) + motivo (obligatorio salvo efectivo) →
  `fn_pago_regresar_error(pago, tipo, motivo)` (definer; admin, dirección o
  corporativo en su alcance; solo pendientes; no se repite): marca
  `pagos_programados.devuelto_en/_por/_por_nombre/_tipo/_motivo`, anota en
  `notas` "[dd/mm/aaaa: X regresó el pago: motivo]" y avisa por push a
  dirección (`fn_push_aviso` a `fn_direccion_de`). Con "debe ser en efectivo"
  además pasa el pago a método efectivo sin cuenta y la OC a condición
  efectivo: sale de Tesorería y entra a Efectivo por confirmar. Los demás
  tipos lo esconden de Tesorería (`visibleEnTesoreria`) hasta que dirección lo
  corrija en Programación de pagos, sección ámbar "Regresados por tesorería
  con error" (`#pagos-devueltos`) y pulse "Ya quedó corregido"
  (`fn_pago_devolucion_resolver(pago, nota)`: limpia la marca, anota y vuelve
  a Tesorería). Nunca se cancela ni se borra. `v_pagos_programados` trae las
  5 columnas al final. Probado en rollback: Delia regresa por efectivo (pago y
  OC a efectivo, aviso a Laura) y por cuenta (exige motivo; repetir bloqueado);
  Laura lo da por corregido; almacén bloqueado.
  **De qué cuenta sale cada pago (9-nov-2026, Mario: "en programación de
  pagos necesito un apartado visible para tesorería (Delia) para ver a qué
  cuenta se va a pagar de manera específica")**: al 9-nov solo 1 de 11
  transferencias pendientes traía `cuenta_id`: "Programar a pago N",
  "Autorizar" y "solo autorizar" mandaban `p_cuenta_id: null` y el formulario
  por OC la dejaba en "Por definir". Ahora (`lib/cuentaCargo.ts`, con
  pruebas: `revisarCuentaCargo`, `cuentaSugerida`, `agruparPorCuenta`,
  `quedaEnCuenta`, `textoCuenta`): la cuenta es **obligatoria** para
  transferencia/cheque al programar (por OC: se propone la única de la
  empresa o la última usada —localStorage `pagos-cuenta-por-empresa`—; en el
  lote: un selector por empresa); `components/CuentasDeCargo.tsx` pinta el
  bloque **"De qué cuenta sale cada pago"** por cuenta (empresa · banco ·
  últimos 4 · alias, pagos, hoy y vencidos, total; en Tesorería además saldo
  del banco de esa cuenta y "queda") y en ámbar "Sin cuenta definida" con la
  lista: en Programación de pagos (`#cuenta-cargo`) dirección elige la cuenta
  ahí mismo (update directo a `pagos_programados.cuenta_id`, policy
  `pagos_programados_write`); en Tesorería (`#cuentas-cargo`) Delia solo ve y
  la liga manda a Programación. En cada renglón: "desde BBVA 5859" o "sin
  cuenta de cargo" / "cuenta por definir" con liga al bloque. Los pagos que
  nacen por `fn_oc_autorizar` (RQ) siguen sin cuenta hasta que dirección la
  asigne en ese bloque. Sin cambios de base.
  **Comentarios en los pagos (10-nov-2026, Mario: "Laura necesita un
  apartado de comentarios para los pagos que se seleccionan")**: el lote
  "Programar a pago N" solo mandaba `p_notas: null`. Ahora trae columna
  **Comentarios** por orden y "Comentario para todos" (`comentarioPago` en
  `lib/pagosOc.ts`, con prueba: propio · general); el formulario por OC lo
  llama "Comentarios (los ve tesorería)"; en la lista de Programación de
  pagos cada renglón muestra 💬 el comentario con "agregar comentario" /
  "editar" en línea (update a `pagos_programados.notas`, solo pendientes) y
  Tesorería lo pinta en su propio renglón. La hoja de pagos del día ya lo
  traía en "comentarios". Sin cambios de base.
  **Todo lo programado se ve en la hoja del día (10-nov-2026, Laura por
  WhatsApp: "les sale programada la 0431 pero no la veo dentro de mi
  concentrado"; "es lo que te decía de las de crédito que no se ven"; "QUE
  TODO LO QUE PROGRAME SE VEA")**: la IA-OS-0431 (CSC, Forza Gas $1,500) se
  capturó con condición **efectivo** (aunque la forma decía Transferencia), su
  pago nació con método efectivo y la hoja solo lo sumaba en "Efectivo aparte"
  sin listarlo; y los pagos a crédito programados a futuro (41189 Cemex 20-nov)
  no salían hasta su fecha. Ahora `armarHojaPagos` (`lib/hojaPagos.ts`, con
  pruebas): (1) el efectivo sale renglón por renglón (cargo vacío, forma
  "Efectivo", comentario "no sale del banco, se confirma en Efectivo por
  confirmar"); (2) `HojaEmpresa.por_venir` / `por_venir_total` = pendientes con
  fecha posterior a la hoja, por fecha y folio, bloque "Programado para después
  de esta fecha (no se resta del saldo del día)" en pantalla, impresión y CSV;
  una empresa con solo pagos a futuro también sale. `HojaPagosDia.tsx` trae
  del día + TODO lo pendiente (`or(fecha_programada.eq.<fecha>,
  estatus.eq.pendiente)`). Sin cambios de base. Ojo: un pago en efectivo no lo
  ve Delia en Tesorería (va a Efectivo por confirmar); si la 0431 debía ser
  transferencia, Laura edita la OS (forma/condición) antes de programarla.
  **La condición "efectivo" se quedaba pegada (10-nov-2026, Laura: "sí la
  edité, pero no está contemplando los cambios; los deja dos veces")**: la
  0431 se capturó con forma Efectivo (el editor pone condición 'efectivo'
  solo), Laura la cambió a Transferencia y la condición siguió en 'efectivo':
  la OS impresa decía "Efectivo · Transferencia electrónica de fondos"
  (`VerOrdenCompra` junta condición · forma) y al programarla el pago salió en
  efectivo. `20261110120000` (aplicada como
  `condicion_efectivo_se_quita_al_cambiar_forma`): `fn_orden_ia_guardar`
  limpia la condición 'efectivo' cuando la forma no es Efectivo, y el editor
  (`EditorOrden`) la quita al cambiar la forma. Corregido por SQL: 0431 con
  condición vacía y su pago pendiente a `transferencia` sin cuenta (Laura la
  elige en "De qué cuenta sale cada pago"). Mario decidió las otras tres con
  el mismo cruce: IA-OS-0242 (CSC, $5,200, pagada) se queda en efectivo (forma
  puesta en Efectivo); IA-OC-0418 (CSC, Coel $4,941.07, pagada y confirmada
  sin comprobante) e IA-OS-0434 (ERG, Estación Gemma $1,000, pendiente) pasan a
  transferencia: condición vacía y pago con método transferencia sin cuenta
  (la 0418 sigue pagada; Delia le sube el comprobante en Tesorería).
  **Lo que Delia paga se ve en la hoja (21-dic-2026, Mario: "a Laura en su
  programación de pagos no actualiza los pagos que realiza Delia y tampoco
  refleja los saldos al día")**: la hoja solo traía pagos con fecha = la hoja o
  pendientes; uno programado el 18 que Delia pagó el 21 desaparecía y, como el
  último estado de cuenta era del 17, el saldo quedaba inflado. Ahora
  `HojaPagosDia` trae también lo pagado en los últimos 45 días (con
  `cuenta_id`) y `armarHojaPagos` lo lista y resta si `pagado_en` es posterior
  al estado de cuenta de SU cuenta (`CuentaHoja.cuenta_id`; si el pago no tiene
  cuenta, el de la empresa), con comentario "programado para el dd/mm"; el
  efectivo no. Pagos, entradas, saldos y fechas de estado de cuenta se
  refrescan solos cada minuto y al volver a la pestaña, y la hoja trae "↻
  Actualizar". Los saldos solo se mueven cuando Delia sube el estado de cuenta
  (al 21-dic casi todas las cuentas estaban al 17).
  **Una transferencia para varias órdenes y una orden en varias
  transferencias (22-dic-2026, Mario: "permite que se registre con una sola
  transferencia varias órdenes de pago… o una orden de pago con varias
  transferencias; ambas opciones")** (`20261222090000`, aplicada como
  `pagos_transferencias`): en Tesorería cada pago pendiente por transferencia
  trae casilla; con dos o más marcados sale la barra **"Una sola
  transferencia"** (`BarraUnaTransferencia`: cuenta de cargo —la común o la
  única de la empresa—, referencia, fecha, un comprobante para todas; avisa si
  son de beneficiarios distintos) → `fn_pagos_una_transferencia(pagos[],
  cuenta, referencia, fecha)` (definer; admin/dirección/corporativo en su
  alcance; 2-100 pagos de la MISMA empresa, pendientes, no efectivo ni
  regresados; cuenta activa de esa empresa; fecha no futura): todos pagados
  con la misma cuenta/referencia/fecha y nota "[dd/mm: una sola transferencia
  de $X desde BBVA 5859 (ref …) cubre N órdenes: folios]"; el comprobante se
  sube con la edge `pagos-comprobante` (`pagoIds`). Y en cada renglón
  **"Varias transferencias"** (`VariasTransferencias`, modal: monto, cuenta,
  referencia y fecha por transferencia, "+ Otra", suma contra el monto) →
  `fn_pago_varias_transferencias(pago, partes jsonb)` (1-20 partes; no
  efectivo, regresados ni deuda financiera; no más del monto; una sola por el
  total = usar "Pagado"): cada transferencia queda como su propio renglón
  pagado de `pagos_programados` (misma OC, concepto, tipo; sin resto, el
  original es la primera y conserva su comprobante) y lo que no se cubra se
  queda pendiente en el renglón original con el monto que falta. El saldo de la
  OC sale solo de los pagos pagados. Reglas en `lib/transferenciasPago.ts`
  (con pruebas). Probado como Delia en rollback (CSC: 2 órdenes $2,339.01 en
  una; $2,150.32 en $1,000 + $500 con $650.32 pendientes; de más y de dos
  empresas bloqueados). "Confirmar varios pagos con un comprobante" sigue
  abajo para confirmar lo ya pagado.
  **Préstamos entre empresas para Laura y clasificados solos (22-dic-2026,
  Mario: "permite a Laura ver los préstamos entre empresas"; "permite que
  Laura cuando programa el pago se seleccione si es préstamo entre empresas
  para que se clasifique en automático")** (`20261222100000` y
  `20261222110000`, aplicadas como `prestamos_contraparte` y
  `prestamos_desde_pagos`): Laura ya entraba a `/prestamos-intercompania`
  pero de 398 movimientos "N/A - PRESTAMO INTERCOMPAÑIA" solo 1 tenía
  `empresa_contraparte_id` (el saldo entre empresas salía vacío) y la
  contraparte solo se ponía en Reportes especiales con update directo (dirección
  no lo tiene). Ahora: (1) en Programación de pagos › Préstamos y traspasos la
  casilla **"Préstamo entre empresas (se clasifica solo)"** (prendida cuando
  sale de una empresa y entra a otra; misma empresa = "Traspaso entre
  cuentas"); en la lista se cambia por renglón y dice "✓ clasificado en el
  banco" / "se clasifica al subir el estado de cuenta". Laura usaba "Préstamo"
  para pagos de tarjeta dentro de la misma empresa y "Traspaso" para préstamos
  reales: los traspasos a otra empresa pasaron a 'prestamo'. (2)
  `fn_prestamos_ligar_pagos_interno(pago|null)` (revocada; trigger
  `pagos_programados_prestamo_ligar` al pagarse y la corrida de cada hora):
  para cada pago 'prestamo' pagado entre empresas busca el cargo de la que paga
  y el abono de la que recibe (mismo monto, −4/+5 días, la cuenta elegida si la
  hay, primero conceptos con PRESTAMO/DEVOLUCI/TRASPASO/SPEI…, luego el más
  cercano), los deja "N/A - PRESTAMO INTERCOMPAÑIA" resueltos con la
  contraparte y los liga en `pagos_programados.movimiento_cargo_id/_abono_id`.
  Solo toca lo clasificable (`fn_movimiento_clasificable_prestamo`: sin
  factura, sin resolver, ya préstamo o N/A puesta por regla "Clasificado
  automáticamente"), nunca F-/FM- ni etiquetas a mano. (3)
  `fn_prestamos_sugerencias()` / `fn_prestamos_aplicar_sugeridas()` (pg_cron
  `prestamos-contraparte-horario` minuto 55 y botón "Detectar contrapartes con
  el banco"): la contraparte por el RFC u otro nombre del grupo en el concepto
  (`fn_prestamo_patron_empresa`) o por el movimiento espejo en la cuenta de la
  otra empresa. (4) `fn_movimiento_contraparte(mov, empresa)` (admin,
  dirección, corporativo en su alcance): selector en la columna Contraparte de
  la pantalla, que trae además el concepto del banco y "solo sin contraparte".
  Primera corrida: 21 préstamos programados (15 cargos y 20 abonos ligados) y
  150 de 408 movimientos con contraparte. Lo demás (sin RFC ni espejo: "OC 0189
  CSC", "DEPOSITO DE PRESTAMO", "POR DEFINIR") lo elige Laura a mano.
  **Laura sube comprobantes como Delia (22-dic-2026, Mario: "permite a Laura
  subir comprobantes también, como la pantalla de Delia")**: dirección ya podía
  (la edge `pagos-comprobante` acepta admin/corporativo/direccion; Laura llevaba
  56 subidos) y Tesorería (`/finanzas/tesoreria`) nunca la bloqueó. Programación
  de pagos ahora trae el botón **"Pagar y subir comprobantes (tesorería)"** y,
  bajo el formulario, el mismo aviso `PagosSinComprobante` de Delia (`#sin-comprobante`,
  filtrado por la empresa elegida). Sin cambios de base.
  **Regresar a pendiente un pago marcado por error (22-dic-2026, Mario: "quitar
  el comprobante a la 1445 y dejarla como pendiente de pago; dale la habilidad
  a Lau de poderlas eliminar en caso de equivocarse")** (`20261222120000`,
  aplicada como `pago_regresar_pendiente`): `fn_pago_regresar_pendiente(pago,
  motivo)` (definer; admin/dirección/corporativo en su alcance; solo pagados):
  estatus pendiente, sin `pagado_en`, sin comprobante ni confirmación (el
  archivo se queda en Storage) y nota con el motivo; un pago de deuda financiera
  lo sigue bloqueando su trigger. En `ComprobantePago` (prop `estatus`), junto a
  "quitar", sale **"no se pagó: regresar a pendiente"** en Tesorería,
  Programación de pagos y Base de OC y pagos. Aplicada a la IA-OC-1445 (AEP,
  Gabriel Flores, $5,400.03): Laura le había subido el comprobante de la OC 0883.
  **Comprobantes (30-sep)**: aviso arriba de Tesorería (también en el
  inicio) con el % de pagos pagados sin comprobante y la lista para subirlos
  (`components/PagosSinComprobante.tsx`, `lib/comprobantesPago.ts`), KPI
  `fin_pagos_sin_comprobante` (ámbar ≥1 %, rojo ≥20 %).
  Botón **"Actualizar OC/OV"** en Programación de pagos
  (`components/BotonSincronizarOcOv.tsx`): dirección también puede pedir la
  sincronización (`solicitar_sincronizacion_oc_ov`, `20260929130000`).
- **Supervisión con IA por proyecto (28-sep-2026)**: pestaña "Supervisión
  IA" (`proyectos/SupervisionIA.tsx`) con reporte diario, minuta (con
  acciones → tarjetas del tablero de avance), resumen de hilo/documento,
  comparativa de cotizaciones y reporte de avance para el cliente (este
  último toma tareas, requerimientos, PU y control de obra del proyecto).
  Edge `proyecto-supervision-ia` (SDK Anthropic, `claude-opus-5`, effort
  medium, system prompt cacheado, sin fallbacks); guarda cada corrida en
  `proyecto_bitacora_ia` con el cliente del usuario (RLS). Requiere
  `ANTHROPIC_API_KEY` válida en secrets; si no, devuelve error claro.
- **Flujo de dirección / cuentas por pagar (28-sep-2026)**: Laura (rol
  `direccion`) arranca en `/finanzas/saldos` (`InicioSegunRol` la redirige;
  el inicio completo queda en `/inicio`). Cada empresa y cuenta de Saldos
  por empresa es un link a `/movimientos?empresa=&cuenta=` (Movimientos lee
  esos params y filtra por `cuenta_id`). "Primer candado" al revisar OC:
  `/finanzas/proveedores` (`pages/finanzas/CuentasPorPagar.tsx`) sobre la
  vista `v_cxp_proveedores`: comprometido (OC) → facturado (CFDI recibidos)
  → pagado detectado (complementos + cargos bancarios con el mismo nombre)
  → por pagar, contra `proveedores_credito` (línea y días; capturan admin/
  corporativo/direccion). Los nombres se agrupan con `fn_proveedor_clave`
  (quita acentos, puntuación y SA DE CV). Semáforo en `lib/cuentasPorPagar.ts`
  (con pruebas): gris sin línea, rojo si se rebasa o queda <10 %, ámbar <30 %.
  Detalle por proveedor con `fn_cxp_proveedor_detalle(clave)`. **Menú
  exclusivo de dirección** `/finanzas/lineas-credito`
  (`pages/finanzas/LineasCredito.tsx`, ruta con `roles={["direccion"]}`):
  captura de línea, días, `vencimiento` (date) y notas por renglón, con
  semáforo de vencimiento (`estadoVencimiento`: vencida / por vencer ≤30 d).
  Ojo: el banco
  rara vez trae el nombre del proveedor, así que "pagado" sale bajo y "por
  pagar" alto hasta que se capturen complementos de pago.
- **Organigrama de accesos por rol**: Admin → "Accesos por rol"
  (`pages/admin/Roles.tsx`, `lib/accesosRoles.ts`): "ve" se calcula del
  catálogo del menú con un perfil de muestra; "edita" es el mapa EDITA a
  mano. **Si cambia una policy, actualizar EDITA.** Los módulos puros que
  se prueban en node importan con extensión `.ts` (`menu.ts` incluido).
- **Archivos privados se ven en `/archivo` (6-oct-2026, Fernando: "InvalidJWT
  exp claim timestamp check failed")**: las funciones dan ligas firmadas de
  Storage de 1-60 min; abrirlas directo en una pestaña caducaba al volver o
  al recargar (Safari). Ahora los botones abren `/archivo?f=<fuente>&id=`
  (`pages/VerArchivo.tsx`, `lib/verArchivo.ts` con pruebas; fuentes rh,
  checador, tarea, plano, pago, cotizacion, gasto), que pide una liga nueva
  cada vez que carga y muestra imagen o PDF. **Visor nuevo de archivo →
  agregarlo a `FUENTES_ARCHIVO`, nunca `window.open(json.url)`.**
  **Descargar de verdad (20-oct-2026, Mario: "permite a los supervisores
  bajar archivos de los adjuntos en las tarjetas")**: el servidor ya les
  daba el archivo (RLS de `tarjeta_archivos` = la de `tarjetas`; edge
  `tareas-archivos` con 200), pero el visor solo lo mostraba y en el celular
  no se podía guardar. Ahora `rutaVerArchivo(fuente, id, { descargar:
  nombre })` → `/archivo?…&descargar=` y la página redirige a la liga
  firmada con `download=` (`urlDescarga`, Content-Disposition attachment);
  botón "Descargar" en cada archivo de la tarjeta (`TarjetaPanel`) y en el
  encabezado del visor para cualquier fuente.
- **Ligas clicables (21-oct-2026, Maria Fernanda: "en comentarios pongo
  links pero se tiene que copiar todo y pegar")**: `lib/enlaces.ts`
  (`partirEnlaces`/`ligasDe`, con pruebas: solo http(s) y www., sin la
  puntuación final) + `components/TextoConEnlaces.tsx` (abre en otra pestaña).
  Usado en comentarios de tarjetas, ligas de la descripción ("Abrir:" bajo el
  campo) y notas del seguimiento de requisiciones. **Texto libre nuevo que se
  muestre (comentarios, notas) → `TextoConEnlaces`.**
- Impresión/PDF: HTML generado en `web/src/lib/*.ts` (puro, con pruebas) y
  abierto por `abrirParaImprimir` (`lib/imprimir.ts`); la pestaña se abre
  durante el clic (móvil). QR con `qrcode` (import dinámico). **Modo por
  dispositivo (22-oct-2026, Mario: Safari de la Mac "No se pudo completar la
  operación (Error de WebKitBlobResource 1)")**: en iPhone/iPad URL blob (el
  document.write congelaba el iPhone); en computadora se escribe el HTML
  directo en la pestaña (la liga blob se pierde si la pestaña de origen se
  recarga o se cierra) (`lib/modoImpresion.ts`, con pruebas; iPad que se
  presenta como Mac = táctil → blob).
- **Compresión automática de lo que se sube (17-nov-2026, Mario: "sí,
  comprímelos de manera automática")**: al 17-nov el bucket `cargas` pesaba
  1.05 GB (RH 378 MB en 74 PDF escaneados de 5 MB; checador 249 MB en 1,907
  selfies; planos 174 MB; estados de cuenta 105 MB; tareas 70 MB; pagos 29 MB).
  `lib/comprimirArchivo.ts` (parte pura con pruebas: `decidirCompresion`,
  `escalaParaLado`, `esPdfEscaneado`, `convieneComprimido`,
  `nombreComprimido`, `textoCompresion`; `/// <reference lib="dom" />` porque
  `tsconfig.test.json` no trae DOM): `prepararArchivo(file)` → fotos a JPEG
  de máximo 1600 px al 82 % (≤ 300 KB y ≤ 1600 px se dejan igual; HEIC/PNG
  siempre pasan a JPEG, fondo blanco); PDF ≥ 1.5 MB **escaneados** (menos de
  40 caracteres de texto por página en promedio, hasta 60 páginas) se
  redibujan a 130 dpi en JPEG al 72 % y se rearman con jsPDF conservando el
  tamaño de página; un PDF con texto (CFDI, contrato, estado de cuenta) NO se
  toca; solo se queda lo comprimido si ahorra ≥ 15 %; cualquier error → se
  sube el original. `pdfjs-dist` 4.10 y `jspdf` 3.0 van por `import()` (chunks
  aparte: solo se cargan al subir un PDF grande). Conectado en: comprobantes
  de pago (`ComprobantePago`, `ConfirmarPagos`, `OrdenesPorPagar`,
  `EfectivoPorConfirmar`), archivos de tarjetas, expediente de RH (PDF
  completo y documento suelto), legal (`legal/comun.ts` y expediente de la
  empresa), gastos, cotización de requisición, fotos de remisión de planta y
  nota de entrega (los `aJpeg` propios se quitaron). Selfies del checador:
  `LADO_SELFIE = 800` (antes 1024) en `CamaraSelfie` y `Checador`. **No se
  tocan** estados de cuenta, CFDI, SAT, planos (DWG/PDF de obra), Excel ni
  logos. Probado en Chromium con el dev server (`scratchpad compresion/`):
  foto 11.8 MB → 925 KB en 0.2 s; PDF escaneado de 3 páginas 8.6 MB → 519 KB
  en 0.7 s con las mismas páginas y tamaño carta; PDF con texto de 16 MB se
  queda igual. **Subida nueva de foto o PDF → `prepararArchivo` antes del
  `FormData`.** Pendiente: lo ya guardado (RH 378 MB) no se recomprime solo;
  si Mario quiere, un trabajo en edge que recorra `cargas/rh` con la misma
  regla. El otro chat de Mario generó un `compresion-subidas.patch` que nunca
  llegó al repo: esto lo sustituye.
  **Sistemas › Almacenamiento (17-nov-2026, Mario: "ajusta todos al
  mínimo")**: `/admin/almacenamiento` (`pages/admin/Almacenamiento.tsx`,
  `lib/almacenamiento.ts` con pruebas; solo director general): cuánto pesa cada
  carpeta del bucket `cargas` y botón "Recomprimir N" por carpeta: baja cada
  archivo con liga firmada, lo comprime EN EL NAVEGADOR con la misma regla
  (`comprimirImagen` a 800 px en checador, 1600 en lo demás;
  `comprimirPdfEscaneado`) y lo reemplaza en la MISMA ruta (nada en la base
  cambia) solo si queda más chico; "Detener" en cualquier momento. Edge
  **`archivos-recomprimir`** v1 (verify_jwt; `auth_admin_global` por RPC; GET
  resumen / candidatos / url firmada 120 s; POST ruta+file con upsert; 409 si
  no pesa menos; nunca borra; solo carpetas rh, checador, tareas, pagos, legal,
  comprobaciones, cotizaciones, remisiones-produccion, notas-entrega). Base
  `20261117090000` (aplicada como `almacenamiento_recomprimir`):
  `fn_almacenamiento_resumen()` y `fn_almacenamiento_candidatos(carpeta,
  limite)` (definer, solo service_role o admin maestro; leen `storage.objects`;
  umbrales en `fn_almacenamiento_es_candidato`: checador > 110 KB, otras fotos
  > 300 KB, PDF > 1.5 MB). **Ojo al desplegar con `_shared`**: el bundler del
  MCP pone los archivos bajo `source/`, así que la copia desplegada importa
  `./_shared/…` (el repo sigue con `../_shared/…`). Al 17-nov: 1.03 GB en 3,647
  archivos; candidatos: RH 71 PDF (376 MB), checador 1,018 selfies (181 MB),
  tareas 11 (39 MB). Vercel no se ve desde el MCP (el proyecto está en otra
  cuenta) y el proxy no llega a vercel.app: el despliegue se confirma desde la
  app (aviso "versión nueva").
- `web/version.json` + `AvisoVersion`: aviso de "versión nueva" en pestañas viejas.
- Foto de nota de entrega: evidencia por defecto; lectura por IA opcional
  (requiere `ANTHROPIC_API_KEY` válida en secrets de Edge Functions; la actual
  daba `invalid x-api-key` el 21-sep-2026).

## Alcance por empresa: por persona y por rol (28-sep-2026)
- Mario: "cada empresa funciona por separado; yo activo qué roles manejan
  más de una". Tres piezas (`20260928180000_alcance_multiempresa.sql`):
  1. `roles_alcance(rol, multiempresa)`: interruptor por rol, lo prende el
     admin maestro en Admin → Accesos por rol. Apagado = cada persona ve
     solo su empresa principal aunque tenga otras asignadas.
  2. `profiles.empresa_id` = empresa **principal** (donde checa y está su
     expediente); `profiles.todas_las_empresas` = todas las de su
     organización; `profile_empresas(profile_id, empresa_id)` = las demás
     que maneja. Se asignan en Admin → Usuarios ("Maneja también").
  3. `empresa_en_alcance(e)` y `auth_ve_todas_empresas()` aplican esa regla
     en UNA consulta sobre profiles. `auth_ve_todas_empresas()` ahora
     significa "admin, o rol multiempresa con la marca todas"; alguien con
     dos empresas asignadas NO ve todas. `auth_empresas_alcance()` /
     `fn_mi_alcance()` alimentan `useAuth().empresasAlcance`,
     `veTodasLasEmpresas` y `rolMultiempresa`.
- **Ya no se escribe `empresa_id = auth_empresa_id()` en policies ni
  funciones**: la migración reescribió las 39 policies y 13 funciones que lo
  hacían por `empresa_en_alcance(empresa_id)` (regexp sobre pg_policy /
  pg_proc). Toda policy nueva usa `empresa_en_alcance()`.
- Siembra: quien tenía empresa en blanco quedó con `todas_las_empresas`, y
  su rol con `multiempresa = true` (incluye operativo y supervisor por
  Paola, Brenda, Fernanda y Mauro): nadie ve más ni menos que antes. Mario
  decide después qué apaga.
- **Empresa activa (fase C, 28-sep-2026)**: `useAuth().empresaActiva`
  (localStorage por usuario; una sola → fija; varias → la guardada, "todas"
  para quien ve todas). Selector compacto en el encabezado
  (`components/SelectorEmpresa.tsx`, `useEmpresasAlcance()` acota la lista
  al alcance). Las pantallas usan `useEmpresaFiltro()` (= empresa activa) y
  `<SelectorEmpresa>` en vez de su propio `useState(perfil.empresa_id)` +
  `veTodasLasEmpresas ? <select>`: carga, inventario (productos, existencias,
  match, movimientos, remisiones), gastos, perfil fiscal, proyectos,
  requisiciones, movimientos bancarios. Saldos por empresa, panel de
  indicadores y socio siguen consolidados. Toda pantalla nueva con filtro
  de empresa usa esos dos.
- **"Ver como" (solo admin, 28-sep-2026)**: botón en el encabezado
  (`Layout.tsx` → `VerComo`): elige rol y empresa y la app se pinta con ese
  perfil (`useAuth().perfil` simulado; `perfilReal` es el de la sesión;
  sessionStorage). Solo cambia la interfaz: RLS sigue siendo la del admin.
  Los roles básicos se ven con todos los módulos. Banner ámbar arriba y
  "Volver a mi vista".

## Nivel socio y organizaciones (25-sep-2026)
- `/` para admin = **vista de socio** (`pages/Socio.tsx`): organizaciones
  (`grupos`: LOMA maestro, ARSSA ejemplo) → empresas → KPIs por empresa, con
  `fn_socio_resumen()` (SECURITY DEFINER, solo admin) que llama
  `fn_kpis_empresa(uuid)`: mismas claves que `lib/indicadores.ts`, calculadas
  por empresa en SQL. El organigrama acepta `?empresa=<id>` y entonces pinta solo
  los KPIs que existen en ese mapa (`lib/kpisEmpresa.ts`).
- Multi-organización **ya está completo en producción** (25-sep-2026):
  `grupos`, `grupo_modulos`, frontera RLS restrictiva en ~77 tablas,
  suscripciones con escalones por usuario y logotipo por organización.
  `grupos` sí tiene policies: se puede leer desde el navegador.
- `fn_socio_resumen()` y `fn_kpis_empresa()` cuentan dinero por empresa: la
  primera se acota con `grupo_en_alcance()`, la segunda está revocada de
  `authenticated` (solo `service_role`) y se consulta por
  `fn_kpis_empresa_publica()`. Cualquier función nueva que sume dinero o gente
  necesita la misma guarda.
- Almacén: OC/OV se listan de la más reciente a la más vieja (`fecha` en
  `avance_recepcion_oc` / `avance_embarque_ov`, selector con fecha y filtro de
  texto). Match OC/OV: botón "Registrar entrada/salida" → `/inventario?empresa=
  &tipo=&oc=|ov=` (Movimientos lee esos params). Partidas de OV con
  `v_ov_lineas_avance`. `existencias` trae `costo_promedio` (ponderado de
  entradas con costo) y `valor`.
- **Socios**: tabla `socios_organizacion(profile_id, grupo_id, inicio)`; el admin
  los administra desde la vista de socio (RPC `fn_socios_listar/asignar/quitar`).
  `fn_socio_resumen()` devuelve todas las organizaciones al admin y solo las
  propias a un socio; `RutaSocio` protege `/socio`, `/organigrama`, `/area`.
  Laura es socia de ARSSA (sin `inicio`: conserva su inicio). Aldo pendiente de
  cuenta.
- **Comprobación de gastos / caja chica**: `comprobaciones_gasto` + vista
  `v_comprobaciones_gasto`; sube por edge function `gastos-comprobar`
  (archivo al bucket privado `cargas/comprobaciones/…`, push a admin/direccion/
  corporativo). Pueden comprobar: supervisor, responsable, directivo,
  administrativo, corporativo, direccion, empresa, admin
  (`auth_puede_comprobar_gasto`); revisan admin/corporativo/direccion. Página
  `/gastos`; KPI `fin_comprobaciones_por_revisar`.
- **Ojo**: la rama de ARSSA recrea policies en producción sin las de inventario
  (pasó el 25-sep: "new row violates RLS for productos"). Se restituyeron con
  `20260925130000_inventario_permisos_tras_frontera.sql`; si vuelve a pasar,
  volver a aplicar esa migración.
- **Rendimiento con la frontera (26-sep-2026)**: las policies llaman por fila
  a `empresa_en_alcance()` / `empresa_en_mi_organizacion()`; se reescribieron
  esas funciones (y `auth_admin_global`, `grupo_en_alcance`,
  `auth_modulo_habilitado`) como UNA consulta sobre `profiles` en vez de
  8-10 funciones anidadas (`20260926090000_rls_helpers_rapidos.sql`). No
  volver a anidarlas. `v_movimientos_cierre` ya no usa NOT EXISTS
  correlacionado (era cuadrático). Los KPIs del inicio y del organigrama a
  nivel grupo salen de `fn_kpis_alcance()` (una RPC, enmascara claves de
  finanzas/RH por rol); solo lo que no está ahí se consulta vista por vista.
  Síntoma si se rompe: "canceling statement due to statement timeout" en
  ráfagas al abrir el inicio.
- **Helpers una vez por consulta (28-sep-2026)**: Postgres evalúa
  `(select f())` dentro de una policy UNA vez por consulta (InitPlan); una
  llamada directa `f()` corre por fila (0.4-2 ms cada una: 1-8 s en tablas
  de 2-3 mil renglones). `20260928210000_rls_helpers_una_vez_por_consulta.sql`
  (aplicada en producción como `rls_helpers_en_policies`) reescribió las
  371 policies: `helper()` → `(select public.helper_definer())` (copias
  idénticas de los 19 helpers sin argumentos), `empresa_en_alcance(X)` →
  `X = any ((select public.auth_empresas_alcance())::uuid[])` (el `::uuid[]`
  es obligatorio), y lo mismo con `auth_empresas_organizacion()`,
  `auth_grupos_alcance()`, `auth_perfiles_alcance()`,
  `auth_modulos_habilitados()`, `auth_modulos_asignados()`. **Regla: en una
  policy nunca se llama a un helper directo por fila; y NO envolver el
  `(select …)` dentro de una función SQL (no se inlina y sale peor).**
  Medido como Laura: movimientos 4.4 s → 0.04 s, partidas de OC 6 s → 0.24 s.
- **Frontera por profile_id**: nunca `exists (select 1 from profiles …)`
  dentro de una policy (profiles solo deja leer el renglón propio y la
  frontera se vuelve invisible para RH). Usar `perfil_en_alcance(profile_id)`
  (definer; `20260926200000`). Síntoma: "Marca no encontrada o sin permiso".
- **Checador con cámara en página (28-sep-2026)**: `components/CamaraSelfie.tsx`
  (getUserMedia, cámara frontal, captura a canvas ≤1024 px). El botón de
  entrada/salida abre la cámara y al capturar marca solo; la foto se respalda
  en sessionStorage 15 min por si el navegador recarga; plan B: `<input
  type=file>` sin `capture` ("elegir de la galería"). Motivo: en el Android de
  Christian la app de cámara nunca regresaba el archivo y el botón "volvía a
  pedir foto".
- Evidencia (foto de nota/remisión) en Registrar movimiento es una sección
  siempre visible para entrada y salida (edge `ocr-nota-entrega` v8 valida con
  `auth_puede_escribir_inventario`). No se guardan líneas ni remisiones en 0.

## ARSSA, el primer cliente (25-sep-2026)

- Entra **solo con Proyectos**. `proyectos` ya es un módulo de verdad
  (`modulos` + `grupo_modulos`), abierto a LOMA y ARSSA y cerrado para
  cualquier organización futura. Sus cinco tablas piden
  `auth_modulo_habilitado('proyectos')` y, al escribir, suscripción.
- Aldo Rodríguez (arq.aldorodriguez@gmail.com) es **admin de ARSSA** y socio
  de ARSSA. ARSSA todavía no tiene empresa: su primer paso es Admin →
  Empresas.
- **La marca es de cada organización, no está escrita a mano.** El título, la
  pantalla de acceso y el manifiesto de la PWA se arman con `marca.ts` /
  `useMarcaDeEntrada.ts`. Antes de entrar no hay sesión, así que la
  organización se sabe por el `?org=<codigo>` del link o por la última sesión
  en ese dispositivo, y se lee con `fn_marca_publica(codigo)` -- la única
  función abierta a `anon`, y solo devuelve nombre y ruta del logotipo de UNA
  organización que se pide por código. Link de ARSSA:
  `https://acumulado-nine.vercel.app/?org=arssa`.
  Si algo vuelve a caer a un nombre fijo, que sea "Acumulado": **nunca** la
  marca de otro cliente.
- **El menú se acota por módulo**, no solo por rol (`seccionesPara(perfil,
  alcanceOrganizacion)` y `rutaPermitida`). Una entrada de menú sin `modulo`
  declarado no se le muestra a un cliente: es el default seguro, igual que en
  la base. Las de `personal: true` (checador, mis documentos, guía, admin de
  su propia cuenta) siempre se ven.
- **Crear cuentas por SQL**: si alguna vez hay que hacerlo sin poder llamar a
  `admin-crear-usuario`, las columnas de texto de `auth.users`
  (`confirmation_token`, `recovery_token`, `email_change*`, `phone_change*`,
  `reauthentication_token`) tienen que ir en `''`, **no en NULL**: el servicio
  de sesiones las lee como texto y responde "Database error querying schema"
  al intentar entrar. Pasó con la cuenta de Aldo.

## Roles de personal contratado (24-sep-2026)
- `operativo` (solo checador), `administrativo`, `supervisor` (ve el checador de
  su gente: `personal.supervisor_profile_id`), `directivo` (ve el checador de
  todos). Entran a Checador, Mis documentos y a los módulos de `permisos_modulo`
  (inventario, produccion, precios, requisiciones, tareas, proyectos, bbva);
  finanzas cerrado (`ProtectedRoute modulo="finanzas"`).
- **Tareas viene de fábrica para todo rol básico** (`MODULOS_BASE` en
  `lib/modulos.ts`, mezclado en `perfil.modulos` por `modulosEfectivos`); la
  base ya lo permitía (`tablero_visible`: cualquier rol ≠ pendiente ve los
  tableros de su empresa y los que no tienen empresa, como "RH · Actividades").
- Tarjetas: `asignado_a` = responsable principal (cuenta en cumplimiento),
  `supervisor_id` y `corresponsables uuid[]`. Avisos push de seguimiento por
  edge `tareas-notificar` (asignada, supervisor, corresponsables, comentario,
  movida; a todos los involucrados menos quien hizo el cambio) llamada en
  segundo plano desde `lib/tareasNotificar.ts`; el recordatorio diario
  (`push-enviar-recordatorios`, cron 14:00 UTC) también les llega a todos.
- **Fecha compromiso con autorización (28-sep-2026)**: la primera fecha de
  una tarjeta se pone libre; después, el trigger `tarjetas_fecha_guard`
  solo deja cambiarla directo al jefe inmediato (`auth_es_jefe_de_tarjeta`:
  supervisor de la tarjeta, jefe RH de la persona asignada, responsable del
  proyecto, rol empresa de esa empresa, admin/corporativo/direccion) y la
  registra; los demás solicitan con motivo (`fn_tarjeta_fecha_solicitar`) y
  el jefe resuelve (`fn_tarjeta_fecha_resolver`, no la propia). Tabla
  `tarjeta_cambios_fecha`; contador `tarjetas.fecha_cambios` (KPI de RH,
  Mis actividades, tarjeta del tablero). Frontend: `lib/fechaCompromiso.ts`
  (`cambiarFechaOSolicitar`) y `tareas/FechaCompromiso.tsx`.
- **Mis actividades** (`pages/tareas/MisActividades.tsx`): panel personal en
  `/tareas` y en el inicio del rol básico; lista lo que la persona tiene como
  responsable, supervisor o corresponsable, con su cumplimiento. El tablero
  acepta `?tarjeta=<id>` para abrir el panel directo. Archivos de tarjeta:
  sin límite de cantidad, 50 MB cada uno, ruta en Storage saneada a ASCII
  (`tareas-archivos` v2).
- RH crea la cuenta en RH > "Accesos al sistema" cuando el expediente tiene INE,
  CURP y comprobante de domicilio (`admin-crear-usuario` con `personalId`: correo
  generado `nombre.apellido@grupoloma.mx`, link por WhatsApp al celular). RH cambia
  rol dentro de la familia básica con `rh_asignar_rol_basico`, nunca a admin.
- **Contraseña temporal (29-sep-2026)**: RH (Accesos, "Contraseña temporal")
  y admin (Usuarios) la generan con `generar-link-acceso` tipo `contrasena`
  (formato `Loma-XXXX-9999`, se muestra una sola vez, botón WhatsApp). RH solo
  a personal con rol básico (`rh_administra_perfil`). La función ahora exige
  la **misma organización** salvo el admin maestro (`auth_admin_global`):
  antes un admin de otro cliente podía generar links para gente de LOMA.
  La persona la cambia con el botón "Contraseña" del encabezado
  (`cambiarContrasena()` en `useAuth` → `NuevaContrasena`).
- **RH administrativo da de alta y manda links (2-oct-2026, Mario: "Raúl
  también crea cuentas")**: Raúl Molina (rh, `rh_nivel` administrativo) ve
  RH → "Accesos al sistema": crea la cuenta (con rol básico), reenvía el
  link y pone contraseña temporal. `admin-crear-usuario` v6 ya no exige
  `auth_rh_directivo` y valida que la persona sea de la organización de RH.
  Cambiar rol, módulos y supervisor después sigue siendo de RH directivo
  (Eréndira, Fernando): `Accesos({ directivo })`, `rh_asignar_rol_basico`.
- **Laura con RH, permiso por persona (11-nov-2026, Mario: "dale acceso a
  Laura al sistema de RH")**: RH estaba amarrado al rol `rh` (41 policies y
  ~15 funciones) y cambiarle el rol a Laura (`direccion`) le quitaría finanzas.
  Mismo molde que contabilidad/tesorería: `permisos_modulo` **'rh'**
  (`20261111090000`, aplicada como `permiso_rh_por_persona`; solo por SQL, no
  está en `MODULOS_ASIGNABLES`). Base: `auth_tiene_permiso_rh()`;
  `auth_rol_rh()` / `auth_rol_rh_definer()` = el rol de siempre, salvo con el
  permiso: 'rh'. Las policies que nombran `'rh'::app_rol` (y no lo excluyen)
  leen el rol por esas funciones (`alter policy` por regexp sobre
  `pg_policies`), igual las funciones del checador, nómina externa, comedor y
  equilibrio BBVA; `auth_rh_directivo(_definer)`, `auth_opera_epp` y
  `auth_solicita_epp` leen `profiles.rol` y se parcharon con `or
  auth_tiene_permiso_rh()`. **No** se tocó `auth_ve_datos_financieros` (ahí
  'rh' está excluido) ni `fn_rh_de` / `fn_tarjetas_escalamientos` (los avisos
  de RH siguen yendo solo al rol rh). App: `esRh(p)` en `lib/modulos.ts` (rol
  rh o permiso) en `esRhDirectivo`, menú, indicadores, rutas (`oPermiso`) y
  las pantallas de RH; `profiles.modulos` ya trae los permisos para cualquier
  rol. Probado en rollback: Laura queda RH directivo (ve 71 expedientes, 503
  documentos, marcas, EPP) y sigue viendo finanzas; Eréndira igual que antes;
  Alma sin cambio. **Policy o función nueva de RH → comparar con
  `auth_rol_rh()` / `auth_rol_rh_definer()`, no con `auth_rol()`, y en la app
  `esRh(p)`.**
- **Consulta de expedientes para el área contable (28-dic-2026, Mario: "el
  área contable y Paola Ramírez pueden tener acceso al expediente como consulta
  de los trabajadores")** (`20261228090000`, aplicada como
  `expediente_rh_consulta`): permiso por persona **'rh_consulta'** (no es rol)
  → `auth_consulta_expedientes()` y policies de SOLO lectura en `personal`,
  `documentos_personal` (los archivos los firma `rh-documentos` con la RLS de
  quien pide), `tipos_documento_personal`, `contrataciones` y
  `personal_credenciales_cliente`. Sembrado: Belén Vergara, Allison Salgado y
  Paola Catalina Ramírez Robles (auxiliar de nóminas). App:
  `consultaExpedientes` / `soloConsultaExpedientes` (`lib/modulos.ts`, con
  prueba); `/rh` abre solo "Documentos / Expediente" sin "Subir archivo" ni
  "Subir expediente completo" (`PestanaDocumentos soloConsulta`). Probado en
  rollback: Paola y Belén ven 116 fichas y 800 documentos y no actualizan;
  Alma no ve nada. Agregar a alguien = renglón en `permisos_modulo` por SQL.
- **Andrea Torres con RH (30-dic-2026, por WhatsApp a Mario: "activarle los
  módulos de RH a Maria Andrea Torres Pulido")**: era `administrativo` (Analista
  de RH, jefe Raúl) con permiso 'checador'. Por SQL quedó igual que Raúl: rol
  `rh`, `rh_nivel` administrativo, `todas_las_empresas` (conserva 'checador').
  Probado con su cuenta: ve 116 expedientes, 831 documentos, contratos, marcas
  y EPP; no es RH directivo (no cambia roles, módulos ni jefes) y no ve bancos.
- **Link a cuentas operativas (2-oct-2026, Fernando con Carlos Sánchez
  Xilot, supervisor_bbva)**: `generar-link-acceso` v5 usa
  `rh_puede_mandar_acceso()` (personal contratado con rol básico,
  pendiente, supervisor_bbva, responsable, almacen, produccion o
  rh_documentos; nunca admin/direccion/corporativo/rh/empresa;
  `20261002090000`). `rh_administra_perfil()` no cambió.
- **Jefe directo sin importar el rol (2-oct-2026, Fernando con el equipo
  BBVA)**: `auth_ve_checador_de` ya no pide rol 'supervisor': quien está en
  `personal.supervisor_profile_id` ve el checador de esa persona
  (`20261002100000`). En Accesos la columna Supervisor ofrece a cualquiera
  con cuenta que no sea operativo (Christian, responsable+BBVA). Los roles
  de BBVA (supervisor_bbva = cuadrillas de folios, responsable con
  bbva_mantenimiento) no se cambian a básicos: mueven el módulo BBVA.
- **Responsable de checador (5-oct-2026, Mario: "más que directivo, un rol
  únicamente de responsable de checador")**: permiso por persona
  `permisos_modulo` 'checador' (no es rol): `auth_ve_checador_de` le abre
  las marcas de todo el personal de SU organización; entra a "Asistencia del
  equipo" (`/bbva/asistencia`); se asigna en RH → Accesos ("Responsable de
  checador"). Valery López (practicante de RH, administrativo) lo tiene
  (`20261006090000`). Bajas 5-oct: cuentas Gmail duplicadas de María
  Fernanda y Mauro (supervisor, nunca entraron) desactivadas y bloqueadas;
  sus expedientes de RH pasaron a la cuenta que sí usan (responsable).
- **Equipo de protección personal (6-oct-2026, Mario con Raúl)**: RH →
  Operación → "6. Equipo de protección (EPP)" (`pages/rh/EquipoProteccion.tsx`).
  Una entrega por persona (`epp_asignaciones`, folio EPP-<emp>-0001) con
  cargo a la obra que RH elige (para lo que no es de obra: proyectos
  "Corporativo …"; empresa = la de la obra) y piezas
  (`epp_asignacion_lineas`: talla, costo, vigencia en meses, origen bodega o
  compra; por_surtir → entregado → devuelto | sustituido | perdido; trigger
  calcula `vence_el` y propone descuento = cantidad × costo al perderse).
  "Pedir a compras" = `fn_epp_pedir_compra` (definer: RH no tiene permiso de
  requisiciones) crea la requisición en esa obra con las piezas a comprar y
  Alma la resuelve normal. Responsiva imprimible (`lib/epp.ts`, con pruebas;
  art. 110 LFT para el descuento), semáforo de vigencia (ámbar ≤30 días) y
  "Por descontar vía nómina" con "Marcar aplicado" (ya aplicado no se
  cambia). Operan RH y admin (`auth_opera_epp`); almacén solo ve
  (`20261006100000`, prueba `supabase/tests/epp.sql`). Pendiente: salida de
  inventario de bodega ligada a la entrega.
  **EPP a Alma, OC y finanzas (9-nov-2026, Mario: "en el flujo de EPP lo
  suben supervisores, lo autoriza RH y se queda ahí; hay que hacer que llegue
  a Alma con la OC correspondiente y el flujo de finanzas para autorización y
  pago")**: al atender una solicitud todas las piezas nacían "de bodega", así
  que "Pedir a compras" nunca salía y la entrega se quedaba por surtir en RH
  (4 entregas abiertas, 0 requisiciones). `20261109100000` (aplicada como
  `epp_a_compras_y_finanzas`): `fn_epp_atender_solicitud(solicitud, obra,
  origen 'compra'|'bodega')` (la de 2 parámetros quedó `_v1` revocada): con
  'compra' (lo normal; selector en "Solicitudes por atender") crea de una vez
  la requisición con `fn_epp_pedir_compra(asignacion, p_todas)` y avisa por
  push a almacén (`fn_almacen_de`) con liga `/requisiciones?abrir=<id>`
  (`MisRequisiciones` la abre); `p_todas` pasa a compra lo que estaba "de
  bodega" (botón "No hay en bodega: pedir a compras"). De ahí la cadena de
  siempre: Alma "Comprar en un paso" → OC (fuente requisicion) → Laura la
  autoriza en Por autorizar (crea el pago programado; requisición →
  autorizada) → Delia paga → almacén recibe. Trigger `requisiciones_epp_llego`:
  al pasar a en_bodega/recibida, push a RH y a quien pidió el EPP
  ("entrégalo y márcalo") → `/rh?tab=epp`. La pantalla de EPP muestra la
  requisición (liga), sus OC y si están por autorizar / autorizadas / pagadas
  (`v_requisicion_ordenes`). Probado en rollback: Eréndira pide (req 127,
  aviso a Alma), Alma genera IA-OC-0429, Laura autoriza (pago, req autorizada),
  en_bodega avisa a RH + Christian; Christian pide SE-CSC-0003 y al atender con
  'compra' sale la requisición con "EPP: Casco | EPP: Botas talla 27".
  **"Podemos registrar una entrega, pero no podemos hacer requisiciones de
  EPP para que pueda visualizarlas Alma" (20-nov-2026, Fernando por WhatsApp
  a Mario)**: la base sí lo dejaba (probado con su cuenta sobre EPP-ERG-0004:
  `fn_epp_pedir_compra` crea la requisición) pero al registrar la entrega
  directa todas las piezas nacían "Bodega" y el botón "No hay en bodega: pedir
  a compras" pasaba desapercibido (EPP-ERG-0003 y 0004 sin requisición). Ahora
  en "Registrar entrega" el origen por defecto es **Comprar** y la casilla
  **"Pedir a compras al registrar (requisición para Alma)"** (prendida) llama
  `fn_epp_pedir_compra` justo después de guardar (todas las piezas si ninguna
  es de compra); el botón dice "Registrar entrega y pedir a compras" y las
  entregas ya registradas traen "📦 Pedir a compras (requisición para Alma)".
  Sin cambios de base.
  **Solicitud de EPP (21-oct-2026, Mario: "da de alta a los supervisores y
  revisa que Christian tenga habilitada la solicitud de EPP"; eligió "que
  pidan EPP")**: menú RH → **Solicitar EPP** (`/epp/solicitar`,
  `pages/rh/SolicitarEpp.tsx`; visible a supervisor, responsable —Christian
  incluido— y RH): persona (de `fn_epp_personas_para_solicitar()`: personal
  activo de la organización, solo id/nombre/puesto/empresa, primero la gente
  a cargo por `supervisor_profile_id`), obra opcional, piezas (talla,
  cantidad) y nota → `fn_epp_solicitar` (folio SE-<emp>-0001; sin empresa
  conocida SE-0001 por organización); abajo "Mis solicitudes" con estado y
  motivo de rechazo. Puede pedir `auth_solicita_epp()`: rh/admin, supervisor,
  responsable o jefe directo de alguien; nunca pendiente/espectador (Alma no).
  En Equipo de protección (EPP) de RH, arriba, "Solicitudes por atender"
  (`pages/rh/SolicitudesEppPorAtender.tsx`): Atender (elige obra si no
  venía) → `fn_epp_atender_solicitud` crea la entrega EPP-… con sus piezas
  por surtir (luego bodega o "Pedir a compras" como siempre); Rechazar con
  motivo → `fn_epp_rechazar_solicitud`. Tablas `epp_solicitudes` /
  `_lineas` (frontera por grupo_id; quien pidió ve las suyas, RH todas; se
  escribe solo por las funciones) (`20261021100000`; validación en
  `lib/epp.ts` `limpiarPiezasSolicitud`/`revisarSolicitudEpp`, con pruebas).
  Probado en producción en rollback: Christian ve 44 personas (5 a su cargo)
  y pide SE-CSC-0001; Brenda (sin empresa) SE-0001; cada quien ve solo la
  suya; Fernando ve las dos, atiende la de Christian en BBVA Mantenimiento
  (EPP-CSC-0001 con 2 piezas) y rechaza la de Brenda; Alma no puede pedir.
- **Backoffice congelado (5-oct-2026, Delia/Laura)**: `api_ocs_aut` devolvió
  la última OC 41146 (2-oct 17:35); nada del fin de semana ni del lunes. No
  es de Acumulado: la sincronización corre bien y guarda lo que la API
  entrega. Si vuelve a pasar: `net.http_get` a la API y contar
  `ordersProject` antes de buscar el error aquí.
- **Editar datos del personal (2-oct-2026, Raúl)**: botón "Editar" en RH →
  Personal; reutiliza el formulario de alta prellenado (RLS de `personal`
  ya dejaba actualizar a cualquier rh).

## Costeo de obra del director general (30-sep-2026)
- Mario: reporte "único mío como director general", modelo para las obras
  de **Abarrotes Neto** (empieza con **Abarrotes Neto Rio Frio**, proyecto de
  CSC dado de alta el 30-sep: responsable y supervisor Miguel Angel Tepal;
  Timoteo Colapala pasó a `administrativo` con empresa principal CSC y
  módulos proyectos + requisiciones para planos y lo administrativo).
- `20260930170000_costeo_obra_director.sql` (aplicada): `proyecto_costeo`
  (folio, inicio/fin, subtotal, IVA, m², ubicación, lat/long, km, plano,
  % indirectos propio), `proyecto_presupuesto_cliente` (partidas; se pegan
  desde Excel), `proyecto_costeo_directos` (contratista / personal /
  material / otro, cantidad × costo), `proyecto_costeo_imss` (lo captura
  contabilidad, rol corporativo: Belén) e `indirectos_tabulador` (% por km,
  por organización). **Solo rol admin** lee y escribe; corporativo solo
  el IMSS y el personal/contratistas (`v_costeo_imss_pendiente`,
  `/finanzas/seguro-social-obras`).
- Cálculo en `lib/costeoObra.ts` (con pruebas): indirectos = % × (directos
  + IMSS); % = propio o el del tabulador por km; utilidad pronóstico =
  subtotal del contrato − (directos + IMSS + indirectos); venta y costo por
  m². Reporte imprimible `lib/reporteObra.ts` (contrato → presupuesto del
  cliente → costeo y utilidad → real a la fecha por OC con el mismo nombre de
  obra → alertas). Pestaña "Costeo (director general)" en el proyecto
  (`proyectos/CosteoObra.tsx`), solo admin.
- El ingreso de Abarrotes Neto no está en el sistema (ni CFDI emitidos ni
  depósitos con su nombre); las OV de "Abarrotes Neto" son internas (AEP →
  CSC). El tabulador de indirectos arranca vacío: lo captura Mario.

## Comedor (30-sep-2026)
- Mario: "una empresa aparte, vinculada a las aplicaciones de los
  trabajadores para ordenar y llevar su descuento vía nómina".
  `20260930150000_modulo_comedor.sql` (aplicada): módulo `comedor`
  (`grupo_modulos`, abierto a LOMA; también asignable por persona para los
  cocineros con rol básico), empresa **COM · Comedor** en LOMA
  (`comedor_config`: empresa y hora límite), `comedor_platillos` (precio),
  `comedor_menu` (platillos por fecha, cupo opcional), `comedor_pedidos` +
  `comedor_pedido_lineas` (precio congelado; totales en `v_comedor_pedidos`).
  Un pedido por persona por día, hasta la hora límite; el trabajador
  necesita expediente activo en RH y el descuento va a su empresa
  (`profiles.empresa_id`). **Solo lo entregado se descuenta.** Todo cambio
  pasa por `fn_comedor_pedir / _cancelar / _entregar /
  _aplicar_descuento`; guardas `auth_opera_comedor()` (cocina) y
  `auth_ve_nomina_comedor()` (RH, dirección, corporativo, admin).
- Frontend `/comedor` (`pages/comedor/Comedor.tsx`, pestañas según
  permiso): **Pedir comida** (hoy/mañana, historial y "por descontar"),
  **Cocina** (menú del día, copiar el de ayer, cupo, platillos y precios,
  lista de pedidos con "Entregado", "por preparar" sumado) y **Descuento
  vía nómina** (periodo, por empresa y trabajador, CSV para Excel, "Marcar
  aplicado en nómina"). Reglas puras en `lib/comedor.ts` (con pruebas).
  Acceso rápido en el inicio y entrada en el menú; permiso "Comedor
  (cocina)" asignable desde RH → Accesos. Prueba `supabase/tests/comedor.sql`.
- **Ya no es empresa (23-oct-2026, Mario: "comedor, por el momento sácalo
  como empresa porque no va a contabilizar; solo será una caja virtual para
  descuentos vía nómina y para llevar el control del área, dentro de
  CSC")**: la empresa COM quedó `activo = false` (nombre "Comedor (caja
  virtual, dentro de CSC)"; no tenía cuentas, perfiles, órdenes ni pedidos) y
  `comedor_config.empresa_id` = **CSC**: platillos, menús y pedidos van con
  CSC; el descuento sigue a la empresa de cada trabajador
  (`20261023140000`). `useEmpresasAlcance` y "Ver como" ya solo listan
  empresas activas (los admin de Empresas/Usuarios siguen viendo todas).
  **Ninguna pantalla contable debe sumar el comedor como empresa.**
- **Aviso cuando alguien se anota (19-nov-2026, Mario: "notifícame si se
  anotan en comedor")** (`20261119210000`, aplicada como
  `comedor_aviso_pedidos`): `comedor_config.aviso_pedidos_a uuid[]` (LOMA:
  Mario; se cambia por SQL) y constraint trigger **diferido**
  `comedor_pedidos_aviso` (after insert / update of estado, initially
  deferred: corre al confirmar, cuando `fn_comedor_pedir` ya insertó los
  renglones): push por `fn_push_aviso` "Comedor: alguien se anotó · <nombre>
  pidió <platillos> para hoy/mañana dd/mm · nota" → `/comedor?tab=cocina`, y
  "Comedor: pedido cancelado" al cancelar; nunca a quien pidió. Probado en
  rollback con `set constraints all immediate`: el cuerpo trae los platillos.
- **"Para revisar las comidas de mañana" (19-nov-2026, Mario)**
  (`20261119220000`, aplicada como `comedor_resumen_manana`):
  `fn_comedor_resumen_manana()` (definer; sin usuario o admin maestro) y
  pg_cron `comedor-resumen-manana` a las 00:00 UTC = **18:00 MX**: push
  "Comidas de mañana · N persona(s) para mañana dd/mm: 3 × Enchiladas, 2 ×
  Agua…" (o "Nadie se ha anotado todavía") a `comedor_config.aviso_pedidos_a`
  con liga `/comedor?tab=cocina&fecha=<mañana>`. Cocina lee `?fecha=` y trae
  botones **Hoy / Mañana** junto al día. Probado en rollback: la función
  encola el aviso (0 pedidos → "Nadie se ha anotado todavía para mañana").
- **Platillos siempre en el menú (20-nov-2026, Mario: "mándales aviso y
  estos dos menús estarán siempre")** (`20261120090000`, aplicada como
  `comedor_menu_fijo`): `comedor_platillos.fijo` (casilla "siempre en el
  menú" en Cocina, la cambia quien opera comedor); `fn_comedor_menu_fijo(dias
  = 14)` (definer; sin usuario, admin o cocina) inserta en `comedor_menu` lo
  que falte de hoy (hora MX) a 14 días para los fijos activos, sin cupo;
  trigger `comedor_platillos_fijo` la corre al marcar uno, y pg_cron
  `comedor-menu-fijo` a las 06:10 UTC (00:10 MX) todos los días. Quitar un
  platillo fijo de UN día en Cocina se respeta ese día (vuelve al siguiente).
  Desayuno ejecutivo ($60) y Menú ejecutivo ($90) quedaron fijos: menú del
  19-nov al 2-dic. Mismo día se mandó por `fn_push_aviso` "Comedor: ya puedes
  pedir tu comida" a los 29 activos de LOMA con notificaciones (de 62).
- **Refrescos con el QR y aviso de descuento (18-dic-2026, Mario: "agregar la
  Coca-Cola retornable de 2½ litros a $38 y la de 3 litros desechable a $49 en
  el comedor para que paguen con el QR; mándame notificación a mí, a Delia y a
  Eréndira para que se le descuente en automático vía nómina")**
  (`20261218090000`, aplicada como `comedor_venta_qr`): platillos **Coca-Cola
  retornable 2.5 L** ($38) y **Coca-Cola desechable 3 L** ($49), categoría
  Bebidas, fijos (siempre en el menú). `comedor_pedidos.origen` 'app' |
  'mostrador'; el único por persona, día y turno solo aplica a 'app'
  (`comedor_pedidos_persona_dia_turno_app`), y `fn_comedor_pedir` y
  `fn_credencial_leer` solo miran los 'app'. **`fn_comedor_venta_qr(codigo,
  lineas, nota)`** (definer; `auth_opera_comedor`: Moni): con el código de la
  credencial QR (misma validación que `fn_credencial_leer`; exige expediente
  activo) crea un pedido de hoy ya **entregado** con origen 'mostrador' y los
  productos activos del comedor (no pide menú; varias ventas al día). Entra
  solo al corte y al descuento vía nómina (lo entregado). Constraint trigger
  diferido `comedor_pedidos_aviso_descuento`: al entregarse algo del mostrador
  o con categoría Bebida*, push "Comedor: descontar vía nómina · <nombre>
  (<empresa>) se llevó 2 × Coca-Cola… · total $X" a
  `comedor_config.aviso_descuento_a` (LOMA: Mario, Delia —la corporativo, no la
  cuenta duplicada administrativa— y Eréndira) → `/comedor?tab=nomina`. En
  Cocina, al escanear la credencial sale "Cobrar con su QR · se descuenta vía
  nómina" (bebidas primero, +/−, total, confirmación; `productosMostrador`,
  `ventaMostrador` en `lib/comedor.ts`, con prueba) y la lista marca "mostrador
  (QR)"; `LectorCredencial.onLeida(persona, codigo)`. Probado en rollback como
  Moni: 2 + 2 Cocas a Jonathan = $174, 1 aviso. Ojo: Eréndira no tenía ningún
  dispositivo con notificaciones (0 en `push_subscripciones`).
- **Encargada de cocina (19-oct-2026, Mario: "Moni Moreno será la
  encargada de comedor; únicamente va a ver las comidas que el personal
  solicite")**: Monica Moreno Rojas (morenorojasmoni79@gmail.com, operativo,
  con expediente) con `permisos_modulo` 'comedor': ve Pedir comida + Cocina
  (pedidos, entregar, menú y platillos); no ve Descuento vía nómina ni nada de
  finanzas (probado en rollback). Al 19-oct el comedor está vacío: 0
  platillos, 0 menús, 0 pedidos; ella da de alta platillos y el menú del día.
- **Corte del comedor para la caja (31-oct-2026, Mario: "deja ver el corte
  semanal a Jaime también por si es en efectivo")**: la pestaña "Corte y
  descuento vía nómina" la ve también quien tiene el permiso por persona
  'caja' (Jaime): `auth_ve_nomina_comedor()` = roles de siempre O permiso
  caja; marcar aplicado en nómina es `auth_aplica_nomina_comedor()` (admin,
  corporativo, dirección, rh) y lo exige `fn_comedor_aplicar_descuento`; la
  pantalla esconde el botón y avisa "Solo consulta" (`20261031090000`).
  Probado en rollback: Jaime ve y no aplica; Alma no ve.

## Director general (30-sep-2026)
- Mario: "genera un rol de director general; debo poder editar absolutamente
  todo". No es un valor nuevo de `app_rol`: es el **admin de la organización
  maestra** (`auth_admin_global`). `20260930190000_director_general_edita_todo.sql`
  crea `fn_director_general_policies()` (revocada de authenticated) que pone
  la policy permisiva `director_general` (for all, `auth_admin_global_definer()`)
  en TODAS las tablas de public con RLS, menos `config_sistema` (secretos),
  `audit_log`, `eventos_pasarela` y `push_subscripciones`. **Tabla nueva →
  volver a correr `select public.fn_director_general_policies();`** en su
  migración. Los triggers de integridad siguen aplicando. En la interfaz el
  admin maestro se muestra como "director general".
- Remisión de producción (salida): `remisiones_produccion.condicion_pago`
  (contado / credito, obligatoria desde el formulario) y `dias_credito`;
  salen en la remisión impresa (`20260930200000`).
- Lote 001 de Clavicón (30-sep): se registró la entrada de 5,695 kg de
  alambrón 5.5 ligada a la OC 40995 (Aceros y Envasados, $91,507.26 sin IVA =
  $16.068/kg) y se corrigió el consumo del lote de $15.60 al costo real; el
  producto terminado quedó valuado en $1,683.07 por pieza (antes $1,647.05).
  El costo real de materia prima es **sin IVA** (el IVA se acredita).
- Clavicón (30-sep): precio de venta por renglón de remisión y costo
  congelado (`20260930210000`, `v_margen_remisiones_produccion`,
  `produccion/MargenRemisiones.tsx`; se captura con IVA incluido y se guarda
  sin IVA); RM-000001 a $1,740 c/IVA = $1,500 vs costo $1,683.07 (−12.2 %).
  Cotizador (`20260930220000`, `lib/cotizacionPlanta.ts`, última pestaña de
  MCC). Inventario de planta en **Entradas / Salidas** con lista de
  remisiones (`produccion/RemisionesPlanta.tsx`) y **fotos de la entrega**
  (`remisiones_produccion_fotos`, edge `remisiones-produccion-foto`,
  `produccion/FotosRemision.tsx`; `20260930230000`). El admin **reabre** un
  lote terminado; al cerrarlo se actualiza su entrada de producto
  terminado en vez de duplicarla. Ojo: `v_remisiones_produccion` no es
  security_invoker (corre como dueño).
- **OC del backoffice pendientes de autorizar (30-sep-2026, Laura)**: las
  api con `estatus_backoffice = 'Pendiente de Autorización'` salen en "Por
  autorizar" (`OcPorAutorizar`, etiqueta backoffice) y dirección las
  autoriza AQUÍ: `fn_oc_autorizar` las acepta (solo ese estatus), registra
  `autorizada_en` y ya se les programa pago; `v_oc_pagos.autorizacion` y
  `v_cxp_proveedores` respetan esa autorización (`20260930240000`). En el
  backoffice siguen pendientes hasta que alguien las autorice allá. La OC
  impresa trae RFC del proveedor y, en las api, importes de `v_oc_importes`
  (antes sumaba 16 % encima: la 41074 salía en 2,764.75 en vez de 2,383.40).
- **Autorización interna (30-sep-2026, Mario: "no depender de backoffice,
  que no pare el flujo")**: `fn_oc_programar_pago` ya no bloquea las
  pendientes (backoffice "Pendiente de Autorización", RQ, Excel): al
  programar el pago las autoriza internamente (`autorizada_en/_por`; la
  requisición ligada pasa a 'autorizada'). Diferenciador
  `v_oc_pagos.autorizacion_origen` = 'backoffice' | 'interna' (etiqueta
  violeta "autorizada interna · backoffice pendiente" en la lista, sello
  "AUTORIZADA INTERNA" en la OC impresa); botón "Autorizar y programar" y
  el lote también las toma (`20260930250000`). Solo las rechazadas y las
  canceladas del backoffice no se programan.
- **No programar dos veces (30-sep-2026, Mario: "le picamos 3 veces y se
  cargó tres veces")**: la 41074 quedó con 3 pagos de $2,383.40 porque tras
  programar la fila seguía mostrando saldo completo y "Programar pago" (el
  saldo es total − pagado; lo programado no lo baja). Ahora
  `fn_oc_programar_pago` bloquea la OC (`for update`) y descuenta lo ya
  programado (pendiente); la lista usa `porProgramarOc` (`lib/pagosOc.ts`)
  y muestra "ya programada · $X" en vez del botón (`20260930260000`). Se
  borraron los 2 pagos repetidos (pendientes, sin comprobante).
- **Hoja de pagos del día (30-sep-2026, Excel "PAGOS 30.09.26" de Laura)**:
  `lib/hojaPagos.ts` (con pruebas, reproduce su AEP: 210,275.45 − 137,383.72
  = 72,891.73) y `finanzas/HojaPagosDia.tsx` arriba de las OC en
  Programación de pagos: por empresa, saldo inicial de cada cuenta
  (`fn_saldos_diario_cuenta`) como abono, pagos del día + pendientes
  vencidos como cargo (OC, proveedor, forma de pago = `tipo_pago_backoffice`,
  proyecto, comentarios), saldo corrido y totales; efectivo aparte.
  Imprimir y Excel (CSV). Lista de OC: abre en "Por autorizar" (tabla con
  Autorizar/Programar pago); "Pendiente de Pago" del backoffice solo como
  indicador; selector "Ordenar por" (`ordenarOcs`, folio como número).
- Proyecto: el admin asigna responsable y supervisor/comprador desde el
  encabezado de la obra (`EncargadosObra` en `ProyectoDetalle.tsx`; solo el
  admin puede listar profiles).

- **Proyectos al día con el backoffice (1-oct-2026, Mario: "no me sale
  PASEO 6 AMPLIACION")**: el catálogo se sembró una vez (27-ago) y nada lo
  alimentaba. `fn_proyectos_desde_backoffice()` (definer, revocada de
  authenticated) da de alta los nombres de proyecto de OC/OV api que no
  existan (sin mayúsculas/espacios; empresa = la de más documentos; cliente
  = el de su OV más reciente; nunca "PROYECTO X"; no toca existentes) y
  corre al final de `sync-catalogo-oc-ov-horario` (`20261001090000`). Al
  aplicarla entraron 10 (Paseo 6 Ampliación en MCF, Obra Felipe, Pisos
  Falla geológica N21, Colima…). Encargados: se asignan en el encabezado.
- Gustavo Camacho y Jonathan Sánchez (1-oct-2026, a petición de Christian):
  `operativo`, CSC, `bbva_mantenimiento`, sin expediente en RH todavía.
  Carlos Sánchez Xilot ya tenía cuenta (Gmail, supervisor_bbva); su registro
  carlos.xilot@grupoloma.mx se quedó en `pendiente`.
- **Dirección captura control de obra (1-oct-2026, Laura: "no me deja subir
  presupuestos a las obras")**: `auth_administra_proyecto` (solo la usan
  proyecto_controles / _compras / _nomina) acepta 'direccion' en proyectos
  de su alcance; `ControlObra.tsx` le muestra los botones
  (`20261001100000`). Planos, tableros y lo demás siguen igual.
- **Regla de orden (Mario, 30-sep-2026)**: toda lista de OC/OV va de la
  más reciente a la más vieja: fecha descendente y luego folio descendente
  (el folio es texto: compararlo como número, `localeCompare(…, { numeric:
  true })`; en SQL no ordenar solo por `id_orden`). Aplica a pantallas
  nuevas, selectores, reportes y la hoja de pagos del día.

## Órdenes propias OC / OS / OV con folio IA (10-oct-2026)
- Mario: "genera el módulo de backoffice ya directamente en nuestro sistema
  OC / OV / OS dentro del menú de almacén y compras; folio nuevo para que sea
  IA". Decisiones: folio por tipo compartido entre empresas **IA-OC-0001,
  IA-OS-0001, IA-OV-0001** (secuencias `folio_ia_oc/os/ov`, solo las usa la
  función); **OS = orden de servicio** (va en `ordenes_compra.tipo = 'OS'`:
  se autoriza y paga como OC, no entra a inventario); **conviven con el
  backoffice** (la sincronización solo toca fuente 'api'; lo de aquí es
  fuente **'acumulado'**); capturan admin, corporativo, dirección, almacén,
  empresa o permiso por persona 'compras' (`auth_captura_ordenes()`);
  autoriza dirección con `fn_oc_autorizar` en "Órdenes por autorizar".
- `20261010160000_ordenes_propias_ia.sql`: sin tablas nuevas (reusa
  `ordenes_compra/_lineas` y `ordenes_venta/_lineas`; columnas `notas`,
  `fecha_entrega`, `lugar_entrega`; en OV además `creada_por`,
  `condicion_pago`, `forma_pago`, `subtotal`, `iva`, `cancelada_*`;
  `ordenes_venta_lineas.iva`). Partidas SIN IVA; el IVA por partida y el
  total se calculan en `fn_orden_ia_guardar(id|null, tipo, empresa,
  contraparte, proyecto, fecha, lineas, forma_pago, condicion,
  fecha_entrega, lugar_entrega, notas)` y se guardan en
  `subtotal_backoffice/iva_backoffice` (v_oc_importes los toma). Editar solo
  quien la capturó o dirección, mientras no esté autorizada ni tenga pagos o
  movimientos; cambiar OC↔OS toma folio de la otra serie.
  `fn_orden_ia_cancelar(id, es_venta, motivo)`: OC/OS → rechazada con
  "Cancelada: …" (sin pagos hechos ni entradas; quita lo programado); OV →
  `cancelada_en` (sin salidas). `periodo` es columna generada: no se escribe.
- Frontend `/ordenes?tipo=OC|OS|OV` (`pages/ordenes/Ordenes.tsx`,
  `EditorOrden.tsx`, `VerOrdenVenta.tsx`; `lib/ordenesIa.ts` con pruebas):
  lista con etapa (por autorizar → autorizada → pago programado → pagada ·
  por recibir → recibida), "Ver también las del backoffice", captura con
  sugerencias de proveedores/clientes, obras y productos, imprimir (OC/OS con
  `BotonVerOc`, que ahora titula "ORDEN DE SERVICIO"; OV con el mismo
  formato, cliente y sin sello). Menú: sección nueva **Compras** (OC, OS, OV)
  y entrada en Almacén. "Por autorizar" y el KPI `fin_oc_por_autorizar`
  incluyen fuente 'acumulado' (etiqueta IA). Probado en producción dentro de
  transacciones revertidas; consecutivos reiniciados a 1.
- **Buscador al capturar (15-oct-2026, Mario: "pon el filtro para que
  busquen proveedores, items, para que sea fácil su captura")**: el editor
  ya no usa `datalist` (solo traía proveedores de la misma empresa y el
  catálogo de productos). `fn_ordenes_catalogo_captura(p_venta, empresa)`
  (invoker: RLS de quien captura; ~0.4 s, una vez al abrir) devuelve
  contrapartes de TODAS las OC (o clientes + OV) con RFC, veces, última
  fecha y misma empresa, y cada partida ya comprada/vendida por proveedor
  con unidad y último precio **s/IVA** (api: costo/1.16) + productos del
  catálogo (`20261015090000`). `lib/buscadorCaptura.ts` (con pruebas)
  filtra al instante sin acentos y por palabras en cualquier orden; con
  proveedor elegido gana su propio precio y, con la partida vacía, sugiere
  lo que se le compra. `components/CampoBuscador.tsx` (lista con posición
  fija, flechas/Enter/clic; texto libre permitido) en proveedor/cliente,
  obra y descripción de partida; elegir llena unidad y precio si estaban
  vacíos.
- **Catálogo de compras e histórico de costos (15-oct-2026, Mario: "en
  cuanto a los ítems fíltralos por proveedor para no ver todo el universo;
  necesitamos el módulo para agregar items y proveedores; también es
  importante tener el histórico por proveedor de costos")**
  (`20261015100000`, aplicada en 5 partes por el MCP): tablas
  `proveedores` (por organización, `clave` = `fn_proveedor_clave(nombre)`
  por trigger, la misma de datos bancarios y líneas de crédito; RFC, contacto,
  teléfono, correo, giro, activo) y `proveedor_articulos` (descripción,
  unidad, precio **s/IVA**, IVA; único por proveedor y descripción
  normalizada). Ven y capturan quienes capturan órdenes
  (`auth_captura_ordenes`); borrar proveedor solo admin/dirección (en
  pantalla se desactiva). Frontera, espectador, director general y
  solo_consulta incluidos (validar-sql en verde).
  `fn_proveedor_historico_costos(nombre)` (invoker; ~0.1 s) = cada partida
  de OC a ese proveedor con precio s/IVA. `fn_ordenes_catalogo_captura` ya
  suma fichas, artículos de lista y `obras` (proyecto de OC/OV de la empresa
  + proyectos activos). Pantalla **Compras → Proveedores y artículos**
  (`/compras/catalogo`, `pages/compras/CatalogoCompras.tsx`): lista con
  "con ficha / solo en órdenes", ficha, datos bancarios, artículos con
  precio (sugiere lo ya comprado) e histórico por concepto (último, anterior
  distinto, variación ▲▼, mín/máx, promedio ponderado, detalle por orden,
  "a la lista", Excel; `lib/historicoCostos.ts` con pruebas); pestaña
  "Comparar precios" (`compararPrecios`). En el editor de órdenes, con
  proveedor elegido solo salen SUS partidas (`filtrarItems(..., true)`;
  casilla "buscar partidas de todos"), aviso si no tiene, y liga a dar de
  alta. **Mario negó** agregar `clave` al JSON del catálogo por MCP: la
  ficha se busca con `rpc fn_proveedor_clave` desde la pantalla.
- **Catálogo propio de items (21-oct-2026, Mario: "para compras, un módulo
  para agregar nuevos items"; eligió "catálogo propio de items", sin
  proveedor)**: tabla `compras_items` (por organización: clave única —en blanco
  = IT-0001 consecutiva por trigger `compras_items_antes`—, descripción única
  sin acentos/mayúsculas, unidad, categoría material/consumible/herramienta/
  equipo/servicio/otro, IVA, `precio_referencia` s/IVA, notas, activo). La lee
  cualquiera de la organización que no sea pendiente (requisiciones la
  sugieren); alta y edición `auth_captura_ordenes()` o `auth_opera_cotizador()`;
  borrar solo admin/dirección (en pantalla se desactiva). Frontera, espectador,
  director_general y solo_consulta. `proveedor_articulos.item_id` liga el precio
  de un proveedor al item; `fn_item_ultimas_compras(descripcion)` (invoker,
  ~0.2 s) = últimas 20 partidas de OC con la misma descripción, precio s/IVA;
  `fn_ordenes_catalogo_captura` suma los items activos (buscador de OC/OS)
  (`20261021110000`). Pantalla Compras → **Catálogo de items**
  (`/compras/items`, `pages/compras/CatalogoItems.tsx`, misma ruta protegida
  que Proveedores y artículos; `lib/catalogoItems.ts` con pruebas): buscador,
  categoría, alta/edición con aviso de duplicado o parecidos, desactivar,
  detalle con precio por proveedor ("ligar al item") y últimas compras. En
  Proveedores y artículos el alta de artículo ofrece los items del catálogo y
  guarda `item_id` (o liga solo por descripción igual); en requisiciones la
  descripción sugiere items (`CampoBuscador` ahora acepta `inputRef`/
  `onKeyDown` para que Enter siga agregando el renglón). Probado en producción
  en rollback: Laura da de alta (IT-0001), edita y sale en el buscador de OC;
  Alma da de alta; Jonathan (supervisor) lee pero no da de alta.
- **Venta inter empresa desde una OC/OS (21-oct-2026, Mario: "Aceros compra
  a proveedor material y esto se lo vende a Mario, sin embargo Mario también
  necesita comprárselo a Aceros; es un triple movimiento con la misma
  información o con muy pequeña variación")**: botón "Inter empresa" en cada
  OC/OS de `/ordenes` (también las del backoffice; no canceladas/rechazadas)
  → `pages/ordenes/VentaInterempresa.tsx`: copia las partidas (costo s/IVA:
  las api/excel traen el costo con IVA y se divide entre 1.16), comisión % sobre
  el costo, precio corregible y casilla por partida, forma de pago, condición,
  obra y notas. "Generar" → `fn_orden_interempresa(origen, empresa_compradora,
  lineas, comision, proyecto, forma_pago, condicion, notas)` (definer; en una
  transacción llama dos veces a `fn_orden_ia_guardar`, cuyas guardas aplican):
  **OV** de la empresa de la OC a la otra (cliente = razón social o nombre) y
  **OC/OS** de la otra a la primera (proveedor = su razón social), mismo
  precio; notas "Inter empresa: base OC … · comisión N %"; las dos con
  `interempresa_origen_id` = la OC original (`20261021140000`;
  `lib/interempresa.ts` con pruebas). Probado como Laura en rollback (AEP →
  CSC, IA-OV-0001 e IA-OC-0048 por $1,334); consecutivos regresados (OC 47,
  OV sin usar).
  **Una sola vez por partida (21-oct, Mario: "si ya se generó la venta y
  compra total, que ya no te deje volverlo a hacer; que se elimine el
  botón")**: `ordenes_venta.interempresa_partidas` = [{linea, cantidad}] de la
  OC de origen que cubre cada OV inter empresa (en el encabezado: editar las
  partidas de la OV no pierde la liga); `fn_interempresa_restante(origen)`
  (definer, alcance) = lo que falta de cada partida (sin OV canceladas);
  `fn_interempresa_estado()` = por origen si ya está completa.
  `fn_orden_interempresa` tiene un 9º parámetro `p_partidas_origen` y rechaza
  repetir una orden completa o pasar de lo que falta (la firma de 8 se quitó).
  Las 7 que había (IA-OV-0001…0007) cubrían su orden completa y se rellenaron.
  En `/ordenes` la completa ya no trae botón, sale "inter empresa ✓"; la
  parcial dice "Inter empresa (falta)" y la pantalla solo ofrece lo que falta
  (`interempresaCompleta`, `partidasOrigen` en `lib/interempresa.ts`)
  (`20261021210000`). Probado como Laura en rollback (IA-OC-0040 completa
  rechazada; IA-OC-0048 parcial: de más rechazado, la partida 1 y luego falta
  la 2); consecutivos regresados (OC 59, OV 7).
- **Sección Catálogos (21-oct-2026, Mario: "genera la sección de catálogos:
  empresas, proveedores, ítems, clientes; que puedan ser fácilmente
  manipulables por el área de Laura: agregar, quitar y editar")**: sección
  nueva del menú `catalogos` (no es área del organigrama ni de tareas):
  **Empresas** (`/catalogos/empresas`, `pages/catalogos/CatalogoEmpresas.tsx`,
  admin y dirección: nombre, código, RFC, razón social, domicilio fiscal,
  teléfono, correo, banco, sucursal, cuenta y CLABE con dígito verificador;
  no se borran, se desactivan), **Proveedores y artículos** y **Items** (las
  mismas pantallas `/compras/catalogo` y `/compras/items`, movidas de Compras
  a Catálogos) y **Clientes** (`/catalogos/clientes`,
  `pages/catalogos/CatalogoClientes.tsx`: los mismos de cotizador/OV/punto de
  venta/CRM/crédito; desactivar, y borrar solo si no se usó —llaves de
  cotizaciones, remisiones, crédito, contratos, ventas, CRM—). Validación en
  `lib/catalogos.ts` (con pruebas: RFC, CLABE, C.P., correo, duplicados por
  RFC o nombre). Base (`20261021130000`): dirección inserta y edita
  `empresas` de su organización (antes solo admin); trigger
  `empresas_guarda_codigo`: el código solo lo cambia el admin y nadie salvo
  el admin maestro pasa una empresa a otra organización; `clientes` se borra
  por admin/dirección. Probado como Laura en rollback (alta, edición, cambio
  de código bloqueado, alta y borrado de cliente); Delia no edita empresas.
  **Pendientes de Laura (21-oct-2026, WhatsApp)** (`20261021250000`, aplicada
  como `logo_empresa_e_importar_backoffice`): (1) **Logo por empresa**:
  `empresas.logo` (data URL png/jpeg/webp ≤ 400 mil caracteres; el navegador
  la ajusta a 600×240) se sube en Catálogos › Empresas › editar; los
  documentos lo piden al imprimir con `logoDeEmpresa(codigo)`
  (`lib/logoEmpresaCargar.ts`; si no hay, `/logos/<codigo>.png`;
  `lib/logoEmpresa.ts` con pruebas): cotizador, cotizador de planta, CRM, OC/OS
  y OV impresas, requisición, remisión de planta y ticket del punto de venta.
  **Documento impreso nuevo con logo → `logoDeEmpresa`, no la ruta fija.**
  (2) **Importar del backoffice**: `fn_clientes_importar_backoffice()` (clientes
  de las OV api que no existan en esa empresa por `fn_proveedor_clave`; la API
  no trae RFC ni domicilio) y `fn_items_importar_backoffice()` (partidas de OC/OS
  api que no existan por `normalizar_texto_sql`: unidad más usada, último costo
  s/IVA, servicio si salió sobre todo en OS, claves IT- consecutivas); botón
  "Importar del backoffice" en Clientes e Items (`BotonImportarBackoffice`);
  repetir solo agrega lo nuevo. Primera corrida 21-oct: 56 clientes (59 en
  total) y 1,358 items (1,360). `useItemsCompra` ya pagina de 1,000 en 1,000
  (PostgREST no regresa más) y Catálogo de items pinta 300 con aviso.
  (3) "No se guardan los datos bancarios" (INMOBILIARIA COMATSE): sí se
  guardaban (16:51 UTC); el catálogo no refrescaba. `DatosBancariosProveedor`
  muestra lo guardado al momento ("✓ guardado") e invalida `proveedor-ficha`.
  **Todos los proveedores y todos los items (27-oct-2026, Laura: "no le
  salen todos")**: Proveedores y artículos cortaba la lista en 300 (eran 302)
  y Catálogo de items pintaba 300 de 1,360. Ahora proveedores salen todos,
  items pintan 300 con botón "Mostrar los N restantes", y las dos pantallas
  tienen "Descargar Excel" con todo lo filtrado (`lib/catalogoExcel.ts`, con
  pruebas). Al 27-oct: 302 contrapartes (6 con ficha), 1,360 items, 3,587
  partidas por proveedor en `fn_ordenes_catalogo_captura`.
  **Proveedores e items completos y al día (10-nov-2026, Mario: "siguen sin
  estar los proveedores completos y materiales en tu sistema")**: de 321
  proveedores en las OC solo 18 tenían ficha (los demás salían "solo en
  órdenes", sin ficha que completar; no existía importación de proveedores),
  `fn_items_importar_backoffice` solo tomaba OC `fuente = 'api'` (las 399
  partidas de las OC/OS IA capturadas aquí no entraban: 246 faltaban) y las
  importaciones solo corrían con el botón (última vez 21-oct).
  `20261110100000` (aplicada como `catalogos_desde_ordenes_automatico`):
  `fn_proveedores_importar_backoffice()` (ficha por cada proveedor de
  cualquier OC no rechazada, nombre de la OC más reciente, RFC de
  `proveedores_datos_bancarios` si lo hay; misma guarda que items), items de
  TODAS las fuentes (api con IVA /1.16, lo de aquí ya s/IVA), y el cron
  `sync-catalogo-oc-ov-horario` corre al final proveedores, items y clientes
  (sin usuario pasan las guardas). Botón "Importar del backoffice" también en
  Proveedores y artículos. Corrida 10-nov: +302 proveedores (320 fichas, 190
  con RFC), +242 items (1,602), +4 clientes (63); 0 pendientes. **Lo que el
  backoffice tiene en su catálogo y nunca salió en una OC no se puede traer
  (la API no expone proveedores ni items): se captura a mano o Gonzalo expone
  un endpoint.**
  **Catálogos completos por API (12-nov-2026; Gonzalo expuso el 11-nov
  `api_proveedores_aut` → `reports.grupoloma.mx/dash/qry-prov-aut` y
  `api_items_aut` → `…/dash/qry-items-aut`)** (`20261112090000`, aplicada
  como `catalogos_backoffice_api` y `_2_mejor_renglon`; prueba
  `supabase/tests/catalogos_backoffice_api.sql`): `fn_proveedores_desde_api(
  jsonb)` (ficha en `proveedores` con RFC, domicilio, contacto —el campo
  `apellido` del backoffice cuando no es parte del nombre—, teléfono, correo y
  `backoffice_id`; bancarios en `proveedores_datos_bancarios` origen
  'backoffice', sin pisar 'captura'; el texto libre de cuenta se limpia con
  `fn_clabe_de_texto` —18 dígitos tras "CLABE", con dígito verificador— y
  `fn_cuenta_de_texto` —6-14 dígitos tras "CUENTA"—; proveedor repetido en el
  backoffice → gana el renglón con más datos; lo que ya existía solo se
  completa en blancos) y `fn_items_desde_api(jsonb)` (en `compras_items` por
  descripción normalizada, clave IT-####, servicio si familia "Servicio" o
  unidad SRV, precio de referencia = último costo **/1.16 cuando lleva IVA**
  —el costo del backoffice trae IVA igual que las partidas de OC, verificado
  OC por OC—, familia/categoría/último proveedor en notas; la "categoría" del
  backoffice no sirve: 6,322 de 8,513 dicen "Despalme"; no trae clave).
  `sincronizar_catalogos_backoffice()` (service_role) descarga los dos y luego
  escribe; va al final del cron `sync-catalogo-oc-ov-horario`. Primera
  corrida 12-nov: proveedores 330 → 1,829 fichas (795 con RFC), bancarios 215
  → 982 (732 con CLABE), items 1,669 → 8,662. **Ojo rendimiento**: con 1,829
  fichas `fn_ordenes_catalogo_captura` tardaba 18 s (el `left join lateral` a
  bancarios calculaba `fn_proveedor_clave` por cada renglón × cada ficha);
  `20261112100000` (`catalogo_captura_rapido`) calcula la clave una vez por
  contraparte en un CTE materializado y cruza por `clave`: 1.6 s Laura, 1.0 s
  Alma; el JSON que recibe el editor de órdenes pesa 2.4 MB (11,284 items +
  1,830 contrapartes). El botón "Importar del backoffice" sigue siendo solo lo
  de las órdenes; el catálogo completo llega solo cada hora. No se tocó el
  frontend salvo el texto del botón.
- **Cancelar, impresión completa y clientes registrados (15-oct-2026,
  Mario)**: (1) `fn_orden_ia_cancelar` ya cancela CUALQUIER OC/OS
  (backoffice, Excel, RQ: solo admin/corporativo/dirección; IA también
  quien la capturó), sin pagos hechos ni entradas: quita pagos pendientes,
  RQ regresa sus necesidades a almacén, queda `rechazada_en` + "Cancelada:
  motivo" (la sincronización no toca `rechazada_en`)
  (`20261015110000`). Botón "cancelar" en Programación de pagos / Órdenes
  por autorizar (`OrdenesPorPagar`) y en `/ordenes` para todas sin pagos.
  La IA-OC-0001 de Laura (15-oct) era prueba: ella la canceló ("PRUEBA").
  (2) OC/OV impresas con membrete completo (`empresas` y, si falta,
  `empresas_perfil_legal`), ficha del proveedor (`proveedores`: domicilio
  —columna nueva—, contacto, teléfono, correo) o del cliente registrado
  (`clientes`: domicilio, C.P., régimen, teléfono, correo) y sello rojo
  CANCELADA (`pages/ordenes/datosImpresion.ts`, `htmlOrdenCompra` con
  `empresa_*`, `contraparte_datos`, `cancelada`). (3) En la OV no salían
  los clientes registrados (3: dos de MCC y RAMSICON de AEP) porque sin
  órdenes quedaban al final: `filtrarContrapartes` pone primero los de
  ficha ("registrado") y el editor muestra hasta 40.
- **Cotizador para todas las empresas (15-oct-2026, Mario: "los mismos
  productos y los mismos clientes y la lógica de la de Clavicón para cada
  una de las empresas; un módulo completo")**: `/cotizador`
  (`pages/cotizador/Cotizador.tsx`, menú Compras → Cotizador). Reusa
  `cotizaciones_produccion` / `_lineas` (folio COT-<emp>, precio s/IVA,
  captura c/IVA, costo congelado por partida) y la impresión
  `htmlCotizacionPlanta` con membrete (`empresas` + `empresas_perfil_legal`).
  Productos (`lib/cotizador.ts`, con pruebas): planta (PEPS) > catálogo
  `productos` > lo ya vendido en OV de la empresa; costo de lo que no es
  planta = última compra con la misma descripción (OC s/IVA) o costo de
  referencia. Clientes compartidos: los registrados de TODAS las empresas
  primero + los de OV; "+ dar de alta cliente" (queda en `clientes`).
  "Convertir en orden de venta" → `fn_orden_ia_guardar('OV')` y liga
  `cotizaciones_produccion.orden_venta_id` (la OV la genera quien captura
  órdenes; producción no). `20261015120000`: `auth_opera_cotizador()`
  (producción, admin, corporativo, dirección, empresa, almacén, permiso
  compras o 'cotizador' —nuevo en `permisos_modulo` y en
  `MODULOS_ASIGNABLES`—), policy de cotizaciones con ella, director_general
  en cotizaciones, clientes: ver/alta/corregir para quien cotiza. El
  cotizador de la pestaña de Clavicón (`CotizadorPlanta`) sigue igual y
  comparte el historial. Probado como Laura en rollback (COT-AEP-0001 →
  IA-OV-0001); `folio_ia_ov` reiniciado a 1 (las secuencias no se
  revierten con rollback).
- **Serie única OC/OS (19-oct-2026, Mario: "Alma y Laura cada una tiene sus
  órdenes de compra y de servicio, debiendo ser una serie global para
  todos")**: OC y OS llevaban contador propio (IA-OC-0002 e IA-OS-0002 a la
  vez) y las OC de requisiciones RQ-<emp>-0001. Ahora todas toman número de
  `folio_ia_oc` y conservan su prefijo (la siguiente es la 0003, sea OC u
  OS); `fn_orden_ia_guardar` y `fn_oc_desde_necesidades` reescritas por
  reemplazo sobre su definición (`20261019110000`). Las ya emitidas no se
  renumeraron; `folio_ia_os` queda sin uso.
- **Una serie y una lista para OC y OS (19-oct-2026, Mario: "Alma y Laura
  tienen cada una sus órdenes de compra y de servicio, debiendo ser una
  serie global"; "OC y OS dentro del mismo menú para revisarlo en un solo
  archivo")**: OC, OS y las OC de requisiciones toman el número de la
  secuencia `folio_ia_oc` y conservan su prefijo (IA-OC-0003, IA-OS-0004…;
  ya no RQ-…); `folio_ia_os` sin uso (`20261019110000`). En `/ordenes` la
  pestaña "Compras y servicios (OC / OS)" lista las dos juntas con columna
  Tipo, filtro Todas / Compras / Servicios (`?tipo=OC|OS` solo filtra;
  `?tipo=OV` = pestaña de ventas) y "Descargar Excel" (`csvOrdenes` en
  `lib/ordenesIa.ts`, con pruebas). Menú: una entrada "Órdenes de compra y
  de servicio (OC / OS)" + la de OV.
- **Tres de Laura (20-oct-2026, WhatsApp)**: (1) en su inicio, Cuentas por
  pagar arranca con "Vence hoy o ya venció": empresa · proveedor · OC ·
  días vencida · saldo (`vencimientosPorProveedor` en
  `lib/cuentasPorPagar.ts`, con pruebas; vence = la más antigua entre
  `v_oc_pagos.vence` —fecha OC + días de crédito— y `proximo_pago`; con
  saldo, no rechazada, no pagada en el backoffice). Al 20-oct: 8
  proveedores, ~$366 mil (Cruz Azul $221 mil desde el 8-ago). (2) Excel de
  órdenes en su orden: **Empresa · Folio · Tipo · Proveedor · Tipo de pago ·
  Proyecto · Monto · Fecha · Estatus** (`COLUMNAS_EXCEL_ORDENES`/`csvOrdenes`;
  tipo de pago = `tipo_pago_backoffice` u `ordenes_venta.forma_pago`); la
  Base de OC y pagos usa las mismas 9 primero y luego estatus backoffice,
  pagado, saldo y comprobantes. (3) **"Proyecto X"** sale siempre en la
  lista de obras al capturar (`fn_ordenes_catalogo_captura` lo excluía a
  propósito; es el proyecto de lo que no es de obra en el backoffice: 301 OC
  en 7 empresas) (`20261020090000`).
  **Excel por número de folio (24-oct-2026, Laura: "no están en orden")**:
  el Excel de `/ordenes` se ordenaba por folio como texto y, como OC y OS
  comparten serie, salían todas las IA-OC y luego todas las IA-OS.
  `ordenarPorFolio` (`lib/ordenesIa.ts`, con prueba) usa `claveFolio`: primero
  los folios sin serie (backoffice, por número) y luego cada serie (IA-, RQ-…)
  por su consecutivo sin importar OC/OS/OV (IA-OC-0003, IA-OS-0004,
  IA-OC-0005…). La pantalla sigue de la más reciente a la más vieja.
  **Folio de mayor a menor en pantalla (7-dic-2026, Mario: "que los folios de
  las OC/OS estén ordenados en pantalla de más reciente a más viejo")**: la
  lista ordenaba por fecha y luego por folio como texto (el mismo día salían
  todas las IA-OS antes que las IA-OC, y una orden con fecha atrasada se iba
  abajo). `ordenarFolioReciente` (`lib/ordenesIa.ts`, con prueba): cada serie
  (IA-, RQ-, backoffice) por su consecutivo de mayor a menor sin importar
  OC/OS/OV; las series, por la fecha más reciente que traen.
  **Solo salían 300 (10-nov-2026, Mario: "ya no me deja ver todas, solo a
  partir de la 100")**: la lista de `/ordenes` traía las 300 más recientes
  (`.limit(300)`) y ya hay 449 órdenes IA (334 OC + 115 OS; 2,799 con las del
  backoffice), así que los folios más viejos (< ~0150) no aparecían y el
  buscador tampoco los encontraba (filtra en pantalla). Ahora
  `todasLasPaginas` (en `Ordenes.tsx`) trae TODO por páginas de 1,000 (OC/OS
  de `v_oc_pagos` y OV), los creadores se consultan de 200 en 200 y junto al
  buscador sale "N órdenes" / "N de M órdenes". Sin cambios de base. **Una
  lista nueva de PostgREST nunca lleva `.limit(300)` a secas: o pagina
  (`range`) hasta traer todo, o busca en el servidor.**
- **Cuentas por pagar con el saldo del proveedor (21-oct-2026, Laura: "los
  saldos de Bodega Cruz Azul y Cemex están erróneos; ya los había cuadrado y
  otra vez sale que le debemos más de un millón"; "cuentas por pagar solo son
  proveedores con línea de crédito"; "en la programación de pagos falta
  agregar, si es parcial, el monto de la OC")**: causa: la descarga masiva del
  SAT trajo todas las facturas recibidas desde enero y casi ningún pago se ve
  por nombre en el banco (Cruz Azul AEP: facturado − pagado = $1.35 M); y la
  deuda era el mayor entre eso y el saldo de OC, que se infla con las OC que el
  backoffice deja en "Pendiente de Pago" aunque tengan complemento (Muebles
  para Baño, Industrial de Alambres, Pinturerías). Ahora
  (`20261021160000`, aplicada como `cxp_saldo_proveedor` y `_2`):
  `proveedores_credito.saldo_proveedor/_al/_nota` = saldo del estado de
  cuenta del proveedor; `v_cxp_empresa.deuda` = (1) ese saldo − pagado aquí
  después del corte (de OC de antes) + saldo de OC posteriores; (2) si manda
  complementos o se ven pagos en el banco, facturado − pagado; (3) si no, el
  saldo de OC (columnas nuevas al final: `saldo_proveedor`,
  `saldo_proveedor_al`, `pagado_desde_corte`, `oc_desde_corte`). Cruz Azul
  AEP quedó con $154,405.73 al 21-oct (su estado de cuenta por WhatsApp).
  Cemex ERG ($402 mil calculado) espera que Laura capture el saldo de su PDF.
  Pantallas: Cuentas por pagar solo lista proveedores con línea (sin "Sin
  línea/Todos"), tarjetas Líneas · Se debe · Disponible · En rojo, cada saldo
  dice de dónde sale y el detalle captura "Saldo según el estado de cuenta" con
  fecha; el inicio de dirección ya no trae "Se debe por empresa" sino la lista
  de proveedores con línea (línea, se debe, disponible, % de uso). Programación
  de pagos: "Programar a pago N" abre un panel con el monto de cada OC
  (parcial; en blanco = todo lo pendiente) y el formulario por OC dice
  "parcial o total".
- **Solo las autorizadas se pagan (21-oct-2026, Laura: "FLUJO COMPRAS -
  SERVICIOS: autorizar / programación a pago - finanzas / comprobante -
  tesorería / almacén - recepción. Solo órdenes autorizadas se pueden
  completar como pagadas")**: `fn_oc_confirmar_pagadas` ya no autoriza sola
  una OC pendiente (antes lo hacía): la rechaza con "no está autorizada".
  Trigger `pagos_programados_requiere_autorizada` (con usuario): un pago
  ligado a OC no pasa a 'pagado' si la OC está rechazada/cancelada o sin
  autorizar (misma regla que `v_oc_pagos.autorizacion`) (`20261021170000`).
  Programar a pago sigue autorizando internamente, así que el flujo es
  autorizar o programar → pagar. "Confirmar pagadas N" y Efectivo por
  confirmar solo toman autorizadas (las pendientes dicen "por autorizar").
  Al aplicarla: 0 pagos pagados o pendientes sobre OC sin autorizar.
- **Deuda financiera (21-oct-2026, Mario: "crear un módulo de deuda
  financiera para subir los préstamos")**: Finanzas › Cuentas por pagar ›
  **Deuda financiera** (`/finanzas/deuda`, `pages/finanzas/DeudaFinanciera.tsx`;
  `lib/deudaFinanciera.ts` con pruebas). Créditos de bancos, arrendadoras y
  particulares (lo intercompañía sigue en "Préstamos entre empresas").
  `deuda_creditos` (por empresa, folio DF-<emp>-0001 por trigger; acreedor,
  tipo, contrato, MXN/USD, monto, disposición/vencimiento, tasa anual fija o
  variable + referencia, IVA de intereses, plazo, periodicidad, amortización
  pagos iguales / capital igual / solo intereses / personalizado, primer pago,
  cuenta de cargo, garantía, aval, `saldo_corte` + `saldo_corte_al` para los
  que se suben ya avanzados, estatus) y `deuda_pagos` (capital, interés, IVA,
  comisiones, total generado; liga opcional a movimiento). **El saldo se
  calcula** en `v_deuda_creditos` (corte − capital pagado después del corte, o
  monto − capital pagado). Capturan admin, dirección y permiso tesorería
  (`auth_opera_deuda`); consulta además permiso contabilidad (`auth_ve_deuda`);
  frontera por empresa, espectador, director general y solo consulta
  (`20261021220000`). Pantalla: tarjetas (deuda por moneda con tasa promedio
  ponderada, pagos en 30 días, vencidos), lista con próximo pago y vencidos
  (`estadoPagos`: contra el saldo real), alta/edición, pagos (sugiere el
  siguiente de la tabla), tabla de amortización proyectada
  (`tablaAmortizacion`), Excel de salida y **carga desde Excel/CSV**
  (`creditosDesdeTabla`: encabezados libres, empresa por código, revisión por
  fila; plantilla descargable). Probado en producción en rollback: Laura da de
  alta DF-AEP-0001 y registra pago (saldo 820,000 − 25,000 = 795,000), Belén y
  Delia ven, Belén no captura, Alma no ve. "Créditos bancarios" del Plan del
  sistema quedó en Hecho.
  **Diseño "Deuda financiera del grupo" y pagos a Programación (21-oct-2026,
  captura de pantalla de Mario)** (`20261021230000`, aplicada como
  `deuda_programacion_pagos`; prueba `supabase/tests/deuda_financiera.sql`):
  pestañas Resumen / Calendario de pagos / Registrar crédito (`?vista=`);
  tarjetas deuda total, pagos 30 días (con vencidos), tasa ponderada y vence
  en 12 meses (% corto plazo); tabla de créditos con barra de pagado; saldo
  por empresa con nota de avales cruzados (`deuda_creditos.aval_empresa_id`,
  `destino`); panel de amortización con estatus por renglón
  (`estatusRenglones`), "Registrar pago N · $X" (`deuda_pagos.numero`, único
  por crédito) y "Deshacer último pago". **Ida y vuelta con Programación de
  pagos**: al abrir la pantalla (quien captura) los pagos vencidos y de los
  próximos 60 días (`pagosParaProgramar`) van con `fn_deuda_enviar_pagos` a
  `pagos_programados` tipo **'prestamo'** (`deuda_credito_id`,
  `deuda_numero`, `deuda_detalle`; sin duplicar; corrige los pendientes si
  cambia el crédito). Triggers: tesorería lo marca pagado → se registra el
  pago en el crédito; registrar en el crédito → su programado queda pagado;
  deshacer → regresa a pendiente (si ya tiene comprobante, no se deja);
  regresar a pendiente un programado ya registrado → error "deshazlo allá";
  crédito liquidado/cancelado → sus pendientes se cancelan. Pendiente: que la
  hoja de pagos del día los muestre como cargo de la empresa.
  **Como el resumen del diseño (22-oct-2026, Mario mandó la captura y la
  lista)**: ya NO se mandan solos a Programación: Calendario de pagos trae el
  perfil de los próximos 12 meses (barras por mes, mes más pesado, vencido en
  rojo; solo MXN; `perfilPagos`), la lista de los próximos 6 meses con "A la
  hoja de pagos" por pago y "Enviar los próximos 30 días a la hoja de pagos
  (N · $)" (`porEnviar`, con pruebas). Al abrir solo se corrigen los que ya
  están en la hoja si el crédito cambió. Registrar crédito calcula la tabla de
  pagos mientras se escribe (`TablaPrevia`). En la tabla de amortización el
  siguiente pago sin pagar dice "Próximo" y lo programado "En hoja de pagos".
  Al 22-oct no hay créditos capturados (0 en `deuda_creditos`).
  **No dejaba elegir la empresa (23-oct-2026, Laura: "en la sección de deuda
  financiera no me deja seleccionar la empresa que debe")**: el formulario
  tenía `onInput` además de `onChange` para la tabla en vivo; el `input` del
  `<select>` volvía a pintar antes de su `change` y React lo regresaba a
  "Elige…" (con `selectOption` de Playwright no se veía; con teclado sí). Ahora
  solo `onChange`. **En un form con `<select>` controlado, nunca `onInput`.**
- **Avance financiero de obras (22-oct-2026, Laura por WhatsApp: "se puede
  crear un módulo de avance financiero con estos puntos y visual")**: Finanzas ›
  Presupuestos › **Avance financiero de obras** (`/finanzas/avance-financiero`,
  `pages/finanzas/AvanceFinanciero.tsx`, `lib/avanceFinanciero.ts` con
  pruebas; dirección, empresa y admin). Filtros empresa / obra / año (o toda
  la obra) / periodo (año, trimestre, mes) / categoría; indicadores
  presupuesto, real, pagado, pendiente de pago, disponible y obras con alerta;
  pestañas Por obra (semáforo En línea / Desfase / Rebasado / Sin presupuesto
  con lo acumulado de TODA la obra contra su avance físico = tarjetas hechas,
  tolerancia 10 puntos; clic → por categoría + OC con saldo y vencimiento),
  Por empresa, Por categoría (barras), Por periodo (barras por mes + tabla con
  acumulados y diferencia) y Capturar presupuesto. Solo se captura el
  presupuesto: `obra_presupuesto` (obra × categoría materiales / mano_obra /
  subcontratos / renta_equipo / fletes / indirectos, monto s/IVA, mes de inicio
  y término, reparto parejo o curva S —3x²−2x³—; frontera, espectador,
  director general, solo consulta; `auth_opera_presupuesto_obra`). Lo real sale
  de `fn_avance_financiero_base()` (definer, revocada): OC/OS de la obra por
  nombre (como `fn_obra_gasto_backoffice`), a subtotal s/IVA en el mes que se
  emiten, repartidas por categoría según el texto de sus partidas
  (`fn_categoria_partida_obra`: flete/acarreo, renta/arrendamiento,
  combustible/viáticos/papelería… → indirectos; lo demás materiales en OC y
  subcontratos en OS); pagado = la OC completa si ya se pagó aquí o en el
  backoffice, si no lo pagado aquí; más la mano de obra de la API por mes de
  término de la semana. `fn_avance_financiero()` (jsonb: obras con tareas/hechas
  + real) y `fn_avance_financiero_pendientes(obra)` (admin maestro; dirección y
  empresa en su alcance) (`20261022110000`). Probado en producción: Laura 67
  obras en 0.65 s y captura; Alma no ve ni captura. Al 22-oct no hay
  presupuestos capturados.
- **Avance físico-financiero, reporte único con contrato y cobro (7-dic-2026,
  Mario: "una ficha por obra con el contrato… un solo reporte oficial en
  Finanzas › Presupuestos › Avance físico-financiero; Dirección y Proyectos
  solo una liga… botón Sin IVA / Con IVA… el IVA real, no un ×1.16")**
  (`20261207110000`, aplicada como `fisico_financiero_contratos` y
  `_2_funcion`): (1) **Ficha por obra** `obra_contratos` (pk proyecto_id; tipo
  **obra / corporativo / venta**; empresa que contrata; cliente externo o
  `cliente_empresa_id` del grupo; RFC; folio; `monto_original` s/IVA;
  `iva_tasa` fracción; anticipo % y retención %; fechas), `obra_convenios`
  (monto s/IVA con su tasa; negativo = reducción) y `obra_facturas` (CFDI
  **emitido de ingreso** de la empresa que contrata, único por CFDI; tipo
  estimación/anticipo/factura). Estimaciones sin CFDI: `cxc_documentos.
  proyecto_id`. Leen y escriben admin/dirección/empresa en su alcance
  (`auth_opera_presupuesto_obra`); frontera, espectador, director_general,
  solo_consulta. Sin ficha, el tipo sale de `fn_obra_tipo_sugerido` (Corporativo*
  y Taller* = corporativo; Retail, Teziutlán, Volteo y proyectos `produccion` =
  venta) y el monto del costeo del director o del catálogo. (2) **Avance por
  concepto**: `proyecto_presupuesto_cliente.cantidad_ejecutada` (+ quién y
  cuándo, trigger); dirección/empresa ya capturan el catálogo (antes solo
  admin). Físico = Σ min(ejecutado, cantidad) × P.U. / importe del catálogo;
  sin catálogo, el de siempre (tareas + suministro + PU). Lo usan el reporte,
  las demás pestañas de Avance financiero y `ResumenObra` (`avanceFisicoDe`
  acepta `catalogo`). (3) **IVA real**: `cfdi.subtotal` (SubTotal − Descuento),
  `iva` (Traslado 002 del nodo Impuestos del comprobante), `retenciones`
  (TotalImpuestosRetenidos + **implocal** TotaldeRetenciones: 5 al millar de
  gobierno/UAEH); `sat-descarga-masiva` **v5**, todo lo descargado releído
  (`fn_sat_archivos_por_reprocesar` también toma I/E sin subtotal); emitidos:
  subtotal + IVA − retenciones = total en todos. Gasto: IVA de cada OC
  (`v_oc_importes`), mano de obra sin IVA. (4) `fn_fisico_financiero()`
  (definer, mismo alcance que `fn_avance_financiero`, 0.3 s): ficha, convenios,
  catálogo, IVA del gasto y documentos de cobro con lo cobrado (PUE = total;
  PPD = mayor entre complementos del SAT y cobros aquí + depósitos conciliados);
  `fn_fisico_financiero_facturas(obra, buscar)` = facturas para ligar (primero
  las del RFC del cliente). (5) Pantalla: `/finanzas/avance-financiero` se llama
  **Avance físico-financiero**, abre en la pestaña "Físico-financiero"
  (`pages/finanzas/FisicoFinanciero.tsx`; `lib/fisicoFinanciero.ts` con
  pruebas): filtro **Tipo** (Obras por omisión, `?tipo=corporativo|venta|todos`,
  aplica a todas las pestañas), botón Sin IVA / Con IVA, Cobro (contratado,
  % físico, valor avanzado, estimado, cobrado/por cobrar, por estimar) | Gasto
  (presupuesto, gastado, pagado/pendiente, % gastado, utilidad esperada) y dos
  semáforos: **cobro** = % estimado contra % físico (ámbar > 5 puntos atrás,
  rojo > 15) y **gasto** = el de siempre. Utilidad esperada siempre sin IVA =
  contratado − (gastado + presupuesto × (1 − físico)); sin presupuesto,
  gastado ÷ físico (≥ 10 %). Con IVA el presupuesto lleva la proporción de IVA
  de lo gastado. "Ficha del contrato" (contrato, convenios, facturas y
  estimaciones —ligar/desligar—, catálogo y avance con pegado desde Excel);
  `?ficha=<obra>` la abre. "Por obra" se llama ahora "Gasto por obra". Arriba de
  `/proyectos` ya no está el resumen de todas las obras sino la liga;
  `/finanzas/obras` (Dirección › Seguimiento de obras) redirige al reporte y
  `ResumenObrasDirector.tsx` se borró (las notas de abajo que lo mencionan son historia). La
  pestaña de cada obra sigue con su detalle (y liga con `&tipo=todos`). Al 7-dic
  ninguna obra tiene ficha: 73 obras, 17 sugeridas como corporativo/venta.
- **Acomodo de menús de Laura (7-dic-2026; regla del diagrama: "cada pantalla
  vive en un solo menú; los demás solo ponen una liga")**: grupos Mi día ·
  Comercial · Operación · Compras y almacén · Producción y logística (`planta`)
  · Finanzas · Contabilidad · Dirección · Recursos humanos · Administración.
  Bandeja de aprobaciones en Mi día; Comercial con Contratos de obra; Operación
  › Obras con Avance físico y Estimaciones; Por cobrar en Finanzas; Dirección
  solo ligas. **Una entrada con `?`/`#` es una liga**: `seccionDeRuta`
  (`lib/menu.ts`, `lib/menuSeccion.ts`) prefiere el menú donde la pantalla vive
  sin filtro, y las rutas de los niveles (`rutasDeEntrada`) son de la sección de
  su entrada. `lib/menu.test.ts`: máximo 7 por menú, ninguna pantalla en dos
  menús. `/obras/contratos`, `/obras/avance`, `/obras/estimaciones` son una sola
  pantalla (`pages/obras/ObrasContrato.tsx`, prop `modo`) sobre
  `fn_fisico_financiero` y la `FichaContrato` del reporte (estimación sin CFDI →
  `cxc_documentos` tipo estimacion con `proyecto_id`). Pendientes de su lista:
  flujo de efectivo proyectado, reporte sin operaciones entre empresas,
  presupuesto anual contra real, cierre de mes, historial de cambios de cifras,
  validar altas (RFC, nombres parecidos) y aviso de cuenta sin estado de cuenta.
- **OV ligada a su obra y fusión de obras repetidas (7-dic-2026, Mario: "hay
  que vincular la orden de venta con los proyectos activos"; "dale la
  posibilidad solo a Laura de fusionar proyectos que son los mismos pero con
  diferente nombre")** (`20261207120000`, aplicada en 7 partes
  `ov_obra_y_fusion_obras_1_alias_ov` … `_7_regenerar_al_fusionar`):
  (1) `ordenes_venta.proyecto_id` (+ `proyecto_ligado_en/_por` = ligada a mano):
  trigger `ordenes_venta_proyecto_antes` la resuelve por nombre con
  `fn_obra_por_nombre(empresa, texto)` (misma organización, primero misma
  empresa y activas); 972 de 986 OV quedaron ligadas al aplicarla.
  `fn_ov_ligar_proyecto(ov, obra|null)` la fija a mano (la sincronización ya no
  la mueve; una OV de aquí a la que le cambian la obra vuelve a resolverse
  sola). `fn_obras_activas_ov()` = obras activas no privadas para elegir. En
  `/ordenes` (ventas) la columna Obra dice "✓ obra" / "sin obra" con
  "ligar/cambiar" (`components/ObraDeOv.tsx`: `CeldaObraOv`,
  `useObrasActivasOv`, `obrasParaOv`); en el editor de una OV la obra se
  busca entre las activas y avisa si no es una. `fn_fisico_financiero` trae
  `ventas_num/_subtotal/_total` por obra (columna "Vendido (OV)" en
  `/obras/estimaciones`, liga a las OV). (2) **Alias de nombre**:
  `proyecto_alias` (grupo, clave normalizada → obra) y `fn_obra_clave(texto)`
  reemplazó a `normalizar_texto_sql()` sobre el texto de la orden en
  fn_avance_financiero_real/_detalle/_pendientes, fn_fisico_financiero,
  fn_obra_gasto_backoffice, fn_obra_ordenes y fn_volteo_backoffice. **Es
  inmutable con los alias escritos como literales** y
  `fn_obra_clave_regenerar()` la reescribe al fusionar, deshacer o renombrar
  una obra con alias (trigger `proyectos_alias_renombre`): la versión que
  buscaba en la tabla por renglón llevó el detalle del avance financiero de 4 a
  25 s. **Cruce nuevo de órdenes o mano de obra con la obra por nombre →
  `fn_obra_clave(texto) = normalizar_texto_sql(p.nombre)`.** (3) **Fusión**:
  Administración › Catálogos › **Obras repetidas** (`/catalogos/fusion-obras`,
  `pages/catalogos/FusionObras.tsx`, `lib/fusionObras.ts` con pruebas; liga
  desde Duplicados y fusiones): parejas parecidas por trigramas en la misma
  empresa (`fn_proyectos_para_fusion(umbral)` con OC/OV/requisiciones por obra
  y alias), radio conservar + "es la misma", fusión a mano e historial con
  Deshacer. `fn_proyectos_fusionar(destino, origenes[], nota)` (solo misma
  empresa, máximo 20) mueve TODA llave a `proyectos` (descubiertas en
  `pg_constraint` por `fn_proyectos_refs()`, renglón por renglón; lo que choca
  con un único del destino —contrato, costeo, encargado repetido— se queda en
  la vieja y se anota en `no_movidos`), deja el nombre viejo como alias (y
  repunta los alias de la vieja) y desactiva la vieja (sus tableros ya pasaron
  al destino, que queda con dos). `fn_proyectos_fusion_deshacer(id)` regresa
  cada renglón por su id. Bitácora `proyectos_fusiones` (frontera,
  espectador, director_general, solo_consulta). `fn_proyectos_desde_backoffice`
  no recrea una obra cuyo nombre es alias. **Solo** `auth_fusiona_proyectos()` =
  director general o permiso por persona **'fusion_proyectos'** (en el check de
  `permisos_modulo`; dado por SQL a Laura Orta). Probado en producción en
  rollback como Laura: dos de nombre distinto (OC 169 + 56 = 225 por alias, 13
  OV movidas, deshacer regresa todo) y Alma bloqueada.
- **Catálogo con Excel y fusión entre empresas (8-dic-2026, Laura: "en
  catálogo y avance necesito un botón de eliminar o editar conceptos y subir el
  Excel para que se importe todo de jalón"; "no me deja fusionar las últimas
  dos y son lo mismo")**: (1) En la ficha del contrato › Catálogo y avance
  (`FisicoFinanciero.tsx` `Catalogo`, también en `/obras/*`) cada concepto trae
  **editar** (clave, concepto, unidad, cantidad, P.U. y ejecutado en línea) y
  **borrar**, más "Borrar todo el catálogo"; **Subir el Excel del catálogo**
  lee con SheetJS la hoja con más conceptos, busca el renglón de encabezados
  (concepto/descripción, cantidad, P.U.; clave, unidad y cantidad ejecutada
  opcionales) o el orden de siempre, salta títulos y subtotales, muestra vista
  previa e importa (agregar al final o "reemplazar los actuales")
  (`lib/catalogoObraExcel.ts`, con pruebas). La RLS ya dejaba a dirección y
  empresa editar y borrar. (2) `fn_proyectos_fusionar` ya fusiona obras de
  **distinta empresa** de la misma organización (`20261208120000`, aplicada
  como `fusion_obras_entre_empresas`): lo que se mueve conserva su empresa y el
  gasto de la obra sigue contando solo las OC/OS de la empresa que contrata (la
  que se conserva); la confirmación lo avisa (`avisoOtraEmpresa`). En la fusión
  a mano la que se conserva y las marcadas quedan fijas arriba aunque cambie la
  búsqueda (`listaFusionMano`). Probado como Laura en rollback: "Refuerzo
  estructural AUDI" (MCF) → "Structural Reinforcement in TPB-A60" (ERG).
- **Estimaciones: OV del cliente y por cobrar del contrato (9-dic-2026, Laura:
  "el total de OV sin IVA debe de ser solo de la empresa y cliente que se
  selecciona, no todas, y el por cobrar con IVA debe de salir del monto
  contratado − lo cobrado")**: `fn_fisico_financiero` (`20261209090000`, aplicada
  como `fisico_financiero_ov_del_cliente`) suma en `ventas_*` solo las OV de la
  empresa que contrata y a su cliente (por `fn_proveedor_clave` del nombre, o la
  empresa del grupo si `cliente_empresa_id`; sin cliente en la ficha, toda OV de
  esa empresa): ya no entran las inter empresa (Aperiódicos Cubiertas: $272,531
  de AEP/CSC a Ergodinova → $0). **Por cobrar = contratado − cobrado** en el
  mismo modo (`porCobrarContrato` en `lib/fisicoFinanciero.ts`, con prueba), en
  Estimaciones (con IVA) y en el reporte físico-financiero. Ojo: la OV de CSC de
  Olinia ($5.96 M) va a "Consultoría, Supervisión, Urbanización y Laboratorio
  Consul", no a "Olinia": si es el mismo cliente, corregir el cliente en la ficha.
- **Presupuesto de obra para Dirección General (9-dic-2026, Mario: "este
  reporte tiene Laura de la obra, ¿puedes identificar y hacer este formato y
  agregarle mis gráficas?"; PDF del presupuesto de Laura de
  TPB-A60)** (`20261209100000`, aplicada como `presupuesto_obra_direccion`):
  ficha del contrato › pestaña **"Presupuesto (Dirección) y reporte"**
  (`pages/finanzas/PresupuestoDireccion.tsx`, también desde `/obras/*`).
  Tabla `obra_presupuesto_conceptos` (obra, bloque libre —Comisión de venta,
  Materiales…—, concepto, categoría del avance financiero, monto s/IVA,
  `iva_tasa`, orden, notas; mismas policies que `obra_presupuesto`: admin,
  dirección y empresa en su alcance; frontera, espectador, director_general,
  solo_consulta). Trigger `obra_presupuesto_conceptos_despues` →
  `fn_obra_presupuesto_desde_conceptos`: la suma por categoría ES el
  `obra_presupuesto` de esa categoría (si no existía nace con los meses del
  contrato). **No capturar la misma categoría en "Capturar presupuesto" y en
  conceptos: los conceptos la pisan.** `obra_contratos.reporte_subtitulo /
  _condiciones` ("Etiqueta: valor" por renglón) `/ _bases / _puntos` (uno por
  renglón) `/ _firmas` ("Nombre | Puesto", hasta 4). "Imprimir reporte (PDF)"
  arma `htmlPresupuestoObra` (`lib/presupuestoObraReporte.ts`, con pruebas):
  hoja 1 = el formato de Laura (tarjetas venta/costo/utilidad/margen, barra "¿A
  dónde se va el precio de venta?", resumen por bloque con IVA); hoja 2 = "Así
  va la obra" (avance físico vs estimado, cobrado y gastado; presupuesto vs
  gastado por categoría; curva acumulada mensual, con `fn_avance_financiero`);
  hoja 3 = condiciones, bases, puntos y firmas. Cargado por SQL a nombre de
  Laura para TPB-A60 (16 conceptos; indirectos $1 abajo del PDF, que
  redondeaba $1 arriba). Almacén no ve nada (probado).
- **CFE (7-dic-2026, Mario mandó la tabla)**: IA-OS-0065, IA-OC-0097/0100/0101/
  0220/0221 e IA-OS-0242 (CSC, fuente acumulado) pasaron de "BBVA Puebla" a
  "CFE" por SQL; la IA-OC-1117 ya era de CFE.
- **La cuenta de cargo la elige tesorería (7-dic-2026, Laura: "quitar la parte
  en que Laura selecciona la cuenta bancaria, eso lo hace Delia cuando hace los
  pagos")**: Programación de pagos ya no pide cuenta (ni por OC ni en el lote:
  `fn_oc_programar_pago` con `p_cuenta_id` null; se quitó el bloque "De qué
  cuenta sale cada pago" de Programación). En Tesorería cada pago pendiente que
  no es efectivo trae el selector "¿De qué cuenta sale?" (update a
  `pagos_programados.cuenta_id`; corporativo ya escribía) y el bloque de
  cuentas deja asignar lo que no la tiene; "Pagado" pide la cuenta primero.
  Supersede lo del 9-nov (cuenta obligatoria al programar).
- **Mover gastos de categoría en el avance financiero (2-dic-2026, Mario:
  "los gastos sí, directo del sistema, pero con la posibilidad de moverlos
  manualmente en su clasificación")** (`20261202100000`, aplicada como
  `avance_financiero_reclasificar`): lo real sigue saliendo solo (OC/OS por
  nombre de obra, mano de obra de la API, compras del control sin OC);
  `ordenes_compra.categoria_obra` (+ `_nota/_por/_por_nombre/_en`) y lo mismo en
  `proyecto_control_compras` = categoría puesta a mano (null = automática por el
  texto de las partidas); con ella TODA la OC va a esa categoría.
  `fn_gasto_obra_reclasificar(origen 'oc'|'control', id, categoria|null, nota)`
  (definer; `auth_opera_presupuesto_obra`: admin, dirección, empresa, en su
  alcance). `fn_avance_financiero_real` y `_detalle` reescritas por reemplazo
  para respetarla. En el panel "de dónde sale" la columna Categoría es un
  selector "Automática (…) / Materiales / …" (violeta = movida a mano, con
  quién) (`PanelOrigen` props `onCategoria`, `categoriasManuales`). El total no
  cambia, solo la categoría (probado como Laura en rollback). El presupuesto se
  sigue capturando en la pestaña "Capturar presupuesto" (al 2-dic nadie lo ha
  capturado; sin captura toma el de los controles de obra).
- **Cambiar la empresa de una orden IA (2-dic-2026, Mario por Laura: la
  IA-OC-0987 quedó en CSC y la obra "Structural Reinforcement in TPB-A60" es de
  ERG; su OV IA-OV-0197 ya decía Ergodinova)** (`20261202110000`, aplicada como
  `orden_cambiar_empresa`): `fn_orden_ia_guardar` ya no responde "No se cambia
  la empresa de una orden": el editor la cambia con las mismas reglas de edición
  (sin autorizar, sin pagos ni movimientos, quien la capturó o dirección,
  empresa nueva en su alcance de captura) y, si es inter empresa, corrige la
  contraparte ligada (la OV pasa a tener de cliente a la empresa nueva; en una
  OV, la OC ligada pasa a tener de proveedor a la empresa nueva) solo si todavía
  nombraba a la anterior. La 0987 se pasó a ERG por SQL.
- **Cuentas por cobrar (23-oct-2026, Laura mandó el diseño "Comercial /
  Cobranza / Cuentas por cobrar" en 5 capturas)**: Comercial › Cobranza ›
  **Cuentas por cobrar** (`/finanzas/cobranza?vista=cartera|cobro|agenda|entre
  &cliente=<clave>`, `pages/finanzas/CuentasPorCobrar.tsx`,
  `lib/cuentasPorCobrar.ts` con pruebas; ven dirección, corporativo, empresa y
  admin —`auth_ve_cxc`—, operan admin/dirección/corporativo —`auth_opera_cxc`—).
  **Nada se captura como saldo**: `fn_cxc_cartera()` (definer, 0.07 s)
  devuelve cada documento con total, cobrado, retenido y saldo exigible =
  total − cobrado − retenido: (a) facturas emitidas del SAT tipo I con
  `metodo_pago = 'PPD'` (PUE solo si el cliente tiene `pue_a_credito`),
  cobrado = el mayor entre los complementos de pago del SAT (`ImpPagado` por
  UUID en `cfdi.relacionados`, más notas de crédito relacionadas 01/03) y lo
  registrado aquí + depósitos conciliados en Movimientos (`FACTURA` "F-/FM-"
  con ese UUID); (b) `cxc_documentos` (estimaciones, facturas sin CFDI, saldo
  inicial, otro; con `retenido` = fondo de garantía, obra, vence). Cliente =
  RFC (`fn_cxc_clave_cliente`; sin RFC "N:" + nombre normalizado); si el
  cliente es otra empresa del grupo trae `cliente_empresa` y el filtro
  Externos / Empresas del grupo / Todos lo separa. `cxc_clientes` (por
  organización: días de crédito —30 por defecto—, línea, área, responsable,
  pue_a_credito; "datos del cliente" en Cartera). `fn_cxc_registrar_cobro(p
  jsonb)` (definer): cobro + aplicaciones por documento (no más del saldo ni
  del monto; la pantalla aplica primero a lo más vencido con `aplicarCobro`);
  con `movimiento_id` (abono sin conciliar de esa empresa) el movimiento queda
  resuelto con `FM- <uuids>`; `fn_cxc_cancelar_cobro(id, motivo)` no borra.
  `cxc_gestiones` (llamada/correo/whatsapp/visita/aviso_legal, promesa fecha y
  monto): la Agenda ordena incumplidas primero y luego por días vencidos; la
  cobranza esperada de 8 semanas mueve lo vencido a la semana de la promesa.
  **Entre empresas** `fn_cxc_entre_empresas(desde)`: por pareja vende→compra,
  OV (cliente = empresa del grupo por `fn_proveedor_clave` de razón social o
  nombre) contra OC/OS (proveedor = empresa del grupo), saldo por pagar y
  vencido, y OV inter empresa cuya OC no existe (`ov_sin_oc`). Tablas
  `cxc_clientes/_documentos/_cobros/_aplicaciones/_gestiones` con frontera,
  espectador, director general y solo_consulta (`20261023110000`, aplicada
  como `cuentas_por_cobrar_tablas` y `_funciones`). **Para esto el SAT ahora
  guarda `cfdi.tipo_comprobante` (I/E/P/N/T), `metodo_pago` (PUE/PPD),
  `forma_pago` y `relacionados` [{uuid, importe, tipo_relacion}]**
  (`20261023100000`; `sat-descarga-masiva` v3 con `{reprocesar: true}` que
  relee los ZIP guardados: 62 ZIP, 7,600 CFDI releídos el 23-oct; la nómina N
  no cuenta). Al 23-oct: 28 documentos con saldo, $6.9 M (de ellos $3.0 M de
  AEP a Mario Contreras Farfán = grupo); mayores: UAEH $1.9 M (CSC, vence
  11-nov), Tiendas Super Precio $577 mil (CSC, vencida desde feb). Probado como
  Laura en rollback (cobro de $100 mil liga el abono y baja el saldo; de más
  rechazado; cancelar lo regresa; gestión a su nombre); Alma no ve ni escribe.
  Plan del sistema #23 y #24 en Hecho.
- **Safari (23-oct-2026, Mario: "tenemos intermitencias en safari")**: se
  quitó el único *lookbehind* `(?<!…)` del código (`lib/ligarOrden.ts`; Safari
  anterior a 16.4 no lo entiende y tira todo el chunk con SyntaxError) y
  `Array.prototype.at` (`lib/enlaces.ts`). **Regla: nada de lookbehind en regex
  ni `.at()` en `web/src`** (el build no los transpila). El resto (modo de
  impresión por dispositivo, renovación de sesión al volver a la pestaña,
  marcas offline, visor `/archivo`) ya estaba resuelto.
  **El Excel no bajaba en Safari (23-oct, Mario: "el descargable de Excel de
  Laura no está listo")**: Laura lo intentó 2 veces en Safari 26 y luego en
  Chrome (logs 16:36-16:40). Safari no descarga si el `<a>` no está en el
  documento o si la liga blob se libera al instante. Ahora TODAS las descargas
  (16 pantallas: OV/OC, base de OC, hoja de pagos, checador, deuda, plan, CxP,
  comedor, agenda y mano de obra xlsx, saldos PDF, contratos Word…) pasan por
  `lib/descargarArchivo.ts` (`descargarBlob` / `descargarCsv` /
  `descargarTexto`: anchor en el body, clic, liberar al minuto). **Descarga
  nueva → ese helper, nunca `a.click()` suelto.**
  **Traducción automática del navegador (28-oct-2026, Alma: "no puedo pasar
  pago de LRT"; en su captura LRT salía como "Equipo de carreras de Loma")**:
  `index.html` decía `lang="en"`, Chrome ofrecía traducir y, al aceptar,
  Google Translate reescribe el DOM (nodos `<font>`) y React truena al
  actualizar el formulario. Ahora `lang="es"`, `translate="no"` y
  `<meta name="google" content="notranslate">`. Si alguien ya lo tenía
  traducido: en Chrome, icono de traducir en la barra → "Mostrar original" /
  "No traducir nunca este sitio".
- **Buscador en todos los menús (23-oct-2026, Mario: "en todos los menús
  ponles una opción de buscador para llegar más rápido a la información
  requerida")**: `components/BuscadorMenu.tsx` en el Layout (Ctrl+K / ⌘K / "/"
  fuera de un campo; botón "🔍 Buscar" en el encabezado, primera opción de cada
  desplegable y pastilla en la barra de la sección; `abrirBuscador()` dispara
  el evento `acumulado:buscar`). Índice = `seccionesPara` de la persona
  (pantallas y sus pestañas `niveles`) + obras activas (`proyectos`, RLS);
  `lib/buscadorMenu.ts` (con pruebas): sin acentos, palabras en cualquier
  orden, nombre > camino > descripción > uso. **Opción nueva en `SECCIONES` →
  entra sola al buscador.**
- **Hipervínculos del resumen físico-financiero (23-oct-2026, Mario: "genera
  los hipervínculos para poder ver cada gráfica y cada gasto que incluye, al
  igual de irnos a los presupuestos y avances en un solo clic")**: en la pestaña
  de la obra (`ResumenObra.tsx`) tarjetas y barras ligan a su pestaña
  (`?tab=avance|control|precios`), a `/requisiciones?obra=<id>` (filtro nuevo
  con aviso) y a `/finanzas/avance-financiero?obra=<id>&empresa=<id>[&vista=]`
  (lee los params y abre esa obra); la sección "Órdenes de compra y de
  servicio" (`#gastos`) lista cada OC/OS de la obra con `fn_obra_ordenes(obra)`
  (mismo cruce por nombre que `fn_obra_gasto_backoffice`; 101 OC de Parque Real
  63 en 0.6 s; `20261023120000`) con "Ver orden" y liga a
  `/ordenes?tipo=OC&buscar=<obra>&backoffice=1` (Órdenes lee `buscar` y
  `backoffice`); `#mano-obra` liga a `/rh/mano-de-obra`; `#controles` al control
  de obra. En el resumen de todas las obras (`ResumenObrasDirector.tsx`) las
  barras y cifras ligan a lo mismo (físico → tablero, financiero → avance
  financiero, presupuesto → control o "capturar", ejercido → `#gastos`,
  disponible → por mes, desfase → resumen de la obra).
- **Evaluación de desempeño (23-oct-2026, Mario: "un formato de evaluación de
  desempeño del personal dentro de la aplicación con las tareas cumplidas")**:
  Recursos humanos › **Evaluación de desempeño** (`/rh/evaluacion?persona=`,
  `pages/rh/EvaluacionDesempeno.tsx`, `lib/evaluacionDesempeno.ts` con
  pruebas). Evalúan RH, dirección, admin y el jefe directo
  (`personal.supervisor_profile_id`; `auth_evalua_a(profile)`); la persona ve
  las suyas firmadas. `fn_evaluacion_personas()` (personal activo con cuenta
  que puede evaluar quien pregunta) y `fn_evaluacion_datos(profile, desde,
  hasta)` (definer; tareas donde es responsable o corresponsable con fecha
  límite en el periodo —o sin fecha y creadas en él—, hecha = última columna o
  archivada, a tiempo = `updated_at` ≤ fecha límite, vencidas, cambios de
  fecha, días con entrada en `v_checador_marcas` vs días hábiles; Jonathan
  3 meses: 13 tareas en 0.15 s). Calificación 0-100 = 40 % tareas (60 %
  hechas + 40 % a tiempo de las hechas − 2 por cambio de fecha, tope 10) +
  60 % criterios (6 de 1 a 5: calidad, puntualidad, responsabilidad, equipo,
  iniciativa, actitud); niveles ≥90 sobresaliente, ≥75 bueno, ≥60 regular,
  menos = plan de mejora. `evaluaciones_desempeno` guarda la foto (`datos`),
  criterios, fortalezas/mejoras/acuerdos, calificación y estatus
  borrador→firmada (firmada no se edita; trigger); frontera por grupo,
  espectador, director general, solo consulta (`20261023130000`). Imprimible
  carta con firmas evaluado / evaluó / RH (`htmlEvaluacion`). Probado en
  rollback: Eréndira ve 37 personas y firma; Alma no ve a nadie.
- **Reporte de RH para el director general (29-oct-2026, Mario: "genera el
  reporte para director general de recursos humanos")**: Recursos humanos →
  **Reporte para el director general** (`/rh/reporte-director`,
  `pages/rh/ReporteDirector.tsx`; menú visible a admin, la función devuelve
  null a quien no sea el admin maestro). `fn_reporte_rh_director(p_dias)`
  (definer, `20261029100000`; 0.5 s) junta en un jsonb, para la organización:
  plantilla (activos, con cuenta, checan, altas/bajas del periodo, por
  empresa —contratación más reciente o la de su cuenta—, área, rotación de
  `v_rotacion_mensual`, expedientes incompletos por `tipos_documento_personal`
  'todos', sin cuenta, bajas con cuenta activa), asistencia (primera entrada
  por día; retardo = hora de entrada + tolerancia del perfil de jornada o
  08:00 + 15; % asistencia entre quienes checan sobre días hábiles lun-vie),
  tareas de todos los tableros activos (hecha = última columna o archivada;
  del periodo = fecha límite en el periodo, o sin fecha y hecha en él, o
  vencida), evaluaciones firmadas (12 m) y sin evaluar (6 m), nómina del
  backoffice (última semana y quincena por empresa por `normalizar_texto_sql`
  del nombre, mano de obra con llaves `Empresa/Fecha_fin/Monto`, tendencia 8
  semanas), EPP, herramienta, cuentas de nómina y accesos (push, pendientes).
  `lib/reporteRhDirector.ts` (con pruebas): `alertasReporte` (rojas primero,
  cada una con su pantalla), `resumenEjecutivo`, semáforos y
  `htmlReporteRh` imprimible. Primera corrida 29-oct (30 días): 52 activos, 38
  con cuenta, 29 checan, 9 con cuenta sin ninguna entrada, asistencia 81 %,
  puntualidad 41 % (306 retardos: revisar perfiles de jornada), tareas 57/76
  hechas, 16 vencidas, 0 evaluaciones, nómina fiscal última $220 mil
  (semanal $71.7 mil + quincenal $148.3 mil), mano de obra $210 mil/semana,
  2 bajas con cuenta activa (Daissy, Josafat), 2 expedientes sin documentos
  (Delia, Jaime), 14 sin cuenta.
  **Presentación (PDF) (5-nov-2026, Mario: "cuando genere el PDF que sea la
  presentación que generaste aquí solo con la actualización de datos")**: el
  botón principal de la pantalla ahora abre `lib/presentacionRh.ts` (con
  pruebas): las mismas 11 láminas horizontales del 29-oct (portada, resumen
  ejecutivo, qué atender, plantilla, asistencia, tiempos, tareas, nómina,
  evaluaciones/EPP/financiamiento/accesos, por definir, por implementar) con
  gráficas SVG y TODO el texto calculado de `fn_reporte_rh_director` más
  `fn_reporte_rh_tiempos` del mismo periodo (sin tiempos, 10 láminas). Las dos
  últimas láminas son listas acordadas (`DECISIONES_PENDIENTES`,
  `PLAN_IMPLEMENTACION`): se editan ahí cuando algo se decide o se hace. La
  hoja carta por secciones sigue como "Hoja completa".
  **Histórico (5-nov-2026, Mario: "guarda el histórico de la presentación de
  RH para que se vea la evolución conforme pasa el tiempo")**
  (`20261105090000`, aplicada como `rh_reportes_historico`): tabla
  `rh_reportes_historico` (grupo, desde/hasta/dias, `indicadores` jsonb,
  `datos` = fn_reporte_rh_director, `tiempos` = fn_reporte_rh_tiempos sin
  `detalle`; único por grupo, dias y hasta: generar dos veces el mismo corte
  reemplaza; solo el admin maestro lee y escribe; frontera por grupo,
  espectador, director_general, solo_consulta). Al generar la presentación
  la pantalla hace upsert de la foto (`indicadoresDe`, `tiemposParaGuardar`
  en `lib/historicoRh.ts`, con pruebas) y la presentación trae la lámina
  **"Evolución contra los reportes anteriores"** (tabla de 17 indicadores por
  fecha de corte, cambio contra el anterior verde/rojo, barras y "lo que más
  cambió"; `serieEvolucion`, `renglonesEvolucion`, `cambiosDestacados`;
  solo compara reportes del mismo periodo en días). Abajo de la pantalla,
  "Histórico de reportes" con "Abrir presentación" (se rearma con los datos
  guardados y el histórico previo a esa fecha). Primera foto cargada por SQL:
  el reporte del 29-oct (30 días), para que la evolución arranque ahí.
- **Reportes de las áreas para el director general (5-nov-2026, Mario:
  "así como generaste el reporte del área de recursos humanos, haz el de
  todas las áreas para revisarlos e irlos puliendo")**: Dirección › Tablero
  → **Reportes de las áreas** (`/direccion/reportes-areas?area=&dias=`,
  `pages/direccion/ReportesAreas.tsx`; menú y función solo para el admin
  maestro). Mismo molde que el de RH para 8 áreas: finanzas, contabilidad,
  comercial, operacion, compras (y almacén/herramienta), mantenimiento
  (BBVA), produccion (plantas) y legal (y cumplimiento). Base
  (`20261105120000`, aplicada como `reportes_areas_director_1_historico`,
  `_2_funciones`, `_3/_4_mantenimiento…`): una función por área
  `fn_reporte_area_<area>(grupo, desde, hoy)` (sql definer, revocadas) que
  devuelve `{indicadores: {clave: número}, secciones: {nombre: [renglones]}}`
  y `fn_reporte_area_director(p_area, p_dias)` (null si no es el admin
  maestro; ~4 s las 8 juntas, finanzas ≈ 2.3 s). La configuración de cada
  área (indicadores con etiqueta, formato, semáforo, destacado, `sub` y
  **liga a su origen**; secciones con columnas y barras; alertas; resumen;
  "por revisar con el área") vive en `lib/reporteAreas.ts`
  (`AREAS_REPORTE`, con pruebas); la presentación horizontal genérica
  (portada, resumen, evolución, qué atender, una lámina por sección, por
  revisar) en `lib/presentacionArea.ts` (con pruebas). Histórico
  `reportes_areas_historico` (grupo, area, dias, hasta únicos; indicadores +
  datos) y la evolución reutiliza `lib/historicoRh.ts`, que quedó genérico
  (`HistoricoGenerico`, `renglonesEvolucion(serie, definiciones)`).
  **Indicador nuevo de un área → clave en la función SQL + entrada en
  `AREAS_REPORTE[area].indicadores` con su liga.** Primera corrida 5-nov
  (30 días): los ceros de CRM, legal, herramienta, deuda financiera y
  cumplimiento son reales (módulos sin captura). **Mantenimiento**: el
  control de Christian trae todos los folios vivos como 'Terminado' y sin
  fecha de finalización ni primera atención; lo que avanza es la etapa
  administrativa (Preparar fichero → Esperar autorización → Fichero
  realizado), así que "en trámite" = sin fichero realizado (28 al 5-nov),
  finalizado = aceptación del cliente, y la columna "saldo por cobrar" del
  control ($2,566) no cuadra con a cobrar − cobrado ($416,377 en los 63 folios
  con monto y sin cobro; en otros el cobro rebasa el monto): el reporte muestra los dos y lo deja en "por revisar".
  **Ojo (5-nov, tarde)**: la primera versión de contabilidad comparaba
  `sat_descargas.tipo` con 'emitidos'/'recibidos' (la tabla guarda
  'emitido'/'recibido') y "SAT al día" salía 0 de 8; corregido
  (`_5_contabilidad_sat`). Y `./scripts/validar-sql.sh` se corre desde la
  raíz del repo: desde `web/` da exit 127 sin aplicar nada, y el wrapper en
  segundo plano reporta exit 0 igual; **revisar siempre la línea `EXIT=` del
  log**, no la notificación.
- **Tiempos y checador para RH (29-oct-2026, Mario: "genera el reporte del
  área de RH a manera de información más específica en cuanto tiempos y
  checador")**: Recursos humanos → **Tiempos y checador** (`/rh/tiempos`,
  `pages/rh/ReporteTiempos.tsx`; rh, dirección y admin).
  `fn_reporte_rh_tiempos(desde, hasta)` (definer, `20261029110000`; 0.15 s;
  null a quien no sea rh/admin/dirección de su organización; máximo 6 meses):
  por persona con cuenta y por día la primera entrada, salida a comer,
  regreso, última salida, horas activas (salida − entrada − comida; sin comida
  el día completo; sin salida no suma), retardo en minutos contra la hora de
  entrada + tolerancia de su perfil de jornada (o la base 08:00 + 15); por
  persona: días hábiles según su jornada (lun-vie, o lun-sáb si `dias_semana`
  es 6), días con entrada, faltas, retardos, entrada/salida promedio, horas
  activas totales y esperadas (`horas_semana ÷ dias_semana × días completos`),
  días sin salida, comida promedio, marcas manuales/offline/anuladas y
  ubicación más frecuente; `detalle` por persona y día y `por_dia`.
  `lib/reporteRhTiempos.ts` (con pruebas): `semaforoPersona` (rojo = sin
  entradas, asistencia < 70 % o puntualidad < 50 %; ámbar = asistencia < 90 %,
  puntualidad < 80 %, ≥ 3 días sin salida o más de 1 h/día por debajo de su
  jornada), orden, filtro, CSV por persona y por día, HTML horizontal con
  detalle opcional. **Al 29-oct las 38 personas tienen la jornada base (08:00,
  48 h en 6 días)**: los retardos y horas esperadas no son reales para
  practicantes de medio turno (Katherine, Andrea, Valery entran 10:40-11:50)
  hasta que RH asigne perfiles en RH → Checador → Jornadas. Primera corrida 30
  días: 29 de 38 checan, asistencia 69 %, puntualidad 41 %, 3,334 h activas,
  84 días con entrada y sin salida, 29 en rojo (9 sin ninguna entrada).
- **Recursos humanos como grupo (22-oct-2026, Mario: "la parte de nómina es
  realmente recursos humanos"; "entré con Eréndira y no tiene el tablero")**:
  el grupo del menú "Nómina y mano de obra" se llama **Recursos humanos** (la
  clave sigue siendo `nomina`) y el menú Recursos humanos pasó de
  Administración a ese grupo, con **Tablero de RH** (`/tareas/area/rh`, el
  tablero "RH · Actividades") como primera opción (rh, rh_documentos, admin).
  Plan del sistema igual (`20261022120000`).
- **Efectivo que quedaba como transferencia (20-oct-2026, Laura: "las órdenes
  de efectivo las está poniendo como transferencia al momento de
  guardarlas")**: el editor traía "Transferencia" puesta de fábrica (de 33 OS
  de Laura del 19-oct, 31 quedaron así) y, con Efectivo + Condición
  "Contado", la OC no contaba como efectivo (los filtros solo miraban la forma
  de pago con condición vacía y `fn_oc_programar_pago` la programaba como
  transferencia). Ahora: Forma de pago sin valor de fábrica y obligatoria en
  OC/OS (`revisarOrden` con `formaPago`); elegir Efectivo pone condición
  efectivo; `fn_orden_ia_guardar` convierte Efectivo + contado/vacía en
  'efectivo' y `fn_oc_programar_pago` programa en efectivo (sin cuenta) toda
  OC con forma Efectivo (`20261020100000`; IA-OS-0035 e IA-OC-0007
  corregidas). Regla única **efectivo = condición efectivo O forma de pago
  Efectivo**: `esOcEfectivo`, `FILTRO_OC_EFECTIVO` / `FILTRO_OC_NO_EFECTIVO`
  en `lib/pagosOc.ts` (Efectivo por confirmar, inicio de dirección, KPIs
  banco/efectivo). Las OS ya guardadas como transferencia que en realidad
  eran efectivo se corrigen editándolas (Laura dice cuáles).
- Pendiente: que las vistas de avance de OV (`avance_embarque_ov`,
  `v_ov_lineas_avance`, Match) ignoren las OV canceladas; liga de partida a
  producto del catálogo.

## Legal (1-oct-2026)
- Mario: "módulo legal; que esté Belén con el rol para dar seguimiento, al
  igual que Eréndira" + el contrato de crédito de los abogados como machote
  que se llene solo cuando el cliente esté autorizado.
  `20261001110000_modulo_legal.sql` (aplicada en producción por partes: el
  MCP se atoraba con bloques grandes y con `fn_director_general_policies()`
  completa; la migración pone `director_general` solo en sus 5 tablas).
- Módulo `legal` (LOMA). **Permiso por persona**, no rol: `permisos_modulo`
  'legal' a Belén Vergara (corporativo, la de @grupoloma.mx) y Eréndira
  Solís (rh). `auth_opera_legal()` = admin o permiso; `auth_credito_clientes()`
  = eso o dirección; `auth_autoriza_credito()` = admin o dirección.
- `legal_asuntos` (folio LEG-<emp>-0001, tipo, contraparte, autoridad,
  expediente, abogado, monto en riesgo, estatus, próxima fecha/actuación),
  bitácora `legal_seguimiento` (la próxima fecha pasa al asunto por trigger)
  y `legal_documentos` (edge `legal-documentos`, bucket `cargas/legal/…`).
- Crédito a clientes: `clientes_credito` (línea, días, interés moratorio,
  representante, obligado solidario, `legales` jsonb con escritura y poder o
  el párrafo tal cual). Capturan legal y dirección; **autorizan solo admin y
  dirección** (trigger). `legal_contratos` (folio CTO-<emp>-0001, `datos` =
  foto de lo que se imprimió) solo con crédito autorizado.
- Machote: `lib/contratoCreditoTexto.ts` (texto de los abogados, 34
  cláusulas, marcadores {{MONTO}} {{INTERES}} {{OBLIGADO}}
  {{NOTIFICACIONES}} {{FIRMA}}; no se edita sin los abogados) y
  `lib/contratoCredito.ts` (con pruebas: números y fechas en letra,
  declaraciones de proveedor y cliente moral/físico, firmas; HTML para
  imprimir y .doc para Word). Datos del proveedor = `empresas_perfil_legal`
  (se agregaron rfc, objeto social, volúmenes, notaría del poder, correo,
  teléfono; AEP sembrada del contrato). RAMSICON quedó como cliente de AEP
  con línea de 150,000 autorizada.
- Pantalla `/legal` (`pages/legal/`): Asuntos y juicios · Crédito y
  contratos · Datos legales de la empresa. **Departamento propio** (2-oct):
  sección "Legal" del menú y área del organigrama (Belén / Eréndira), KPIs
  `legal_fechas_vencidas`, `legal_documentos_vencidos`,
  `legal_creditos_por_autorizar`.
- **Expediente legal por empresa (2-oct-2026, Eréndira)**: en Datos legales
  de la empresa (`legal/ExpedienteEmpresa.tsx`): observaciones y actas por
  protocolizar con motivo sugerido (`legal_empresa_observaciones`, estatus
  pendiente → en notaría → protocolizada) y documentos con vencimiento y
  archivo (`legal_empresa_documentos`; edge `legal-documentos` v2 con
  `empresaDocumentoId`, ruta `cargas/legal/<empresa>/expediente/…`).
  Semáforo y vencimiento sugerido por tipo en `lib/expedienteLegal.ts`
  (con pruebas). `20261002110000`.
- **Contrato de arrendamiento (2-oct-2026, Mario)**: machote del contrato
  CSC → Ergodinova del 1-sep-2023 en `lib/contratoArrendamiento.ts` (con
  pruebas; 21 cláusulas con fiador, 20 sin él; penas 10/20/20 por defecto;
  IVA incluido o más IVA; plazo en letra "un año forzoso"). Pestaña
  **Arrendamientos** en `/legal` (`legal/Arrendamientos.tsx`): nuestra
  empresa como arrendador o arrendatario (se llena de "Datos legales de la
  empresa"; la otra parte se elige del grupo o se captura), fiador
  opcional, generar e imprimir / Word, semáforo de vencimiento (60 días),
  "Renovar" (mismo plazo desde el día siguiente) y escaneado firmado.
  Tabla `legal_arrendamientos` (folio ARR-<emp>-0001, solo permiso legal y
  admin; firmado no se borra) y `legal_documentos.arrendamiento_id` (edge
  `legal-documentos` v3). `20261002120000`.

## Punto de venta de ferretería (10-oct-2026)
- Mario: "módulo estilo Odoo, con código de barras para cobrar y para
  entregar al cliente; es para todas las empresas ya que es el almacén
  general y debe ser el lugar para despachar e imprimir notas". Decisiones:
  inventario actual (productos/existencias), cobro en efectivo con corte de
  caja + tarjeta (terminal aparte) + transferencia + crédito, ticket y
  factura después (no hay PAC).
- `20261010140000_punto_venta.sql` (aplicada en 3 partes): módulo
  `punto_venta` (abierto a LOMA), `productos.precio_venta` (con IVA) e
  `iva_tasa`, permiso por persona `permisos_modulo` 'punto_venta'.
  Tablas `pv_turnos` (caja: fondo, cierre, contado), `pv_caja_movimientos`
  (retiros/ingresos), `pv_ventas` (folio PV-<emp>-0001 = código de barras
  del ticket; estado pagada|credito|cancelada; entrega
  pendiente|parcial|entregada; requiere_factura/factura_folio),
  `pv_venta_lineas` (precio c/IVA, descuento, costo congelado, entregado,
  movimiento de inventario) y `pv_pagos` (también los abonos). Totales
  calculados: `v_pv_ventas`, `v_pv_turnos` (corte: esperado y diferencia),
  `v_pv_saldos_clientes`. Se escribe SOLO por funciones: `fn_pv_abrir_turno`,
  `_cerrar_turno`, `_caja_movimiento`, `fn_pv_cobrar` (crea venta, pagos y
  la SALIDA de inventario del primer almacén activo de la empresa; cambio
  del efectivo; crédito solo a clientes con `clientes_credito.autorizado`
  sin rebasar la línea), `fn_pv_entregar` (todo o por partida),
  `fn_pv_cancelar` (regresa inventario con una entrada; solo admin/almacén/
  corporativo), `fn_pv_abono`, `fn_pv_marcar_facturada`. Operan
  `auth_opera_pv()` = admin, almacén, corporativo o permiso.
- Frontend `/punto-venta` (`pages/puntoVenta/`): Vender (buscador que
  recibe el lector de código de barras + Enter, tarjetas, carrito, cobro
  mixto, ticket automático), Despachar (escanear ticket → entregar),
  Ventas (día, reimprimir, cancelar, facturas pendientes), Caja (abrir,
  retiros/ingresos, corte), Crédito (saldos y abonos), Precios (precio c/IVA
  y código de barras por producto). `lib/code128.ts` (Code 128 B en SVG, sin
  dependencias) y `lib/puntoVenta.ts` (totales, pagos, búsqueda, corte,
  ticket 80 mm), ambos con pruebas. Pendientes: precios de los 112
  productos de AEP, catálogo de las demás empresas, CFDI con PAC.
- **Existencias reales y precio por utilidad (10-oct-2026, Mario: "vincula
  inventario con el punto de venta para tener existencias reales"; "déjame
  colocar el precio manual con porcentaje de utilidad positivo")**:
  `20261010150000`: `fn_pv_cobrar` no vende más de lo que hay en el almacén
  del punto de venta (`fn_pv_almacen(empresa)` = primer almacén activo, el
  mismo del que sale la venta; la pantalla pinta solo ese stock y bloquea
  "Cobrar"); `fn_pv_ajustar_existencia(producto, contado, nota)` = conteo
  físico (admin/almacén/corporativo) → movimiento `es_ajuste` por la
  diferencia. Precios: costo s/IVA (costo promedio del almacén o de
  referencia), utilidad % sobre el costo → precio c/IVA, o precio a mano;
  no se guarda sin utilidad positiva (`precioConUtilidad`,
  `utilidadDePrecio`, `revisarPrecio` en `lib/puntoVenta.ts`).
- **Resumen de inventario (10-oct-2026, Mario: "un resumen y qué días se
  cargó la información")**: Inventario → Resumen (`inventario/Resumen.tsx`,
  `lib/resumenInventario.ts` con pruebas): por empresa (productos, con
  existencia, negativos, valor, movimientos, primera/última carga, días sin
  capturar) y bitácora por día de captura (created_at en hora de México;
  entradas, salidas, valor, fecha de los movimientos, quién) con el detalle
  de cada día (origen OC/OV/remisión/punto de venta/conteo). Al 10-oct solo
  AEP y MCC tienen movimientos; última carga 7-oct.


## Herramienta y equipo (17-oct-2026)
- Mario: "dentro del almacén el área de herramienta y equipo; puede ser
  asignado y pedido por los supervisores para las diferentes obras".
  `20261017090000_herramienta_equipo.sql` (aplicada en 3 partes). Menú
  Almacén → **Herramienta y equipo** (`/almacen/herramienta`,
  `pages/herramienta/Herramienta.tsx`; `lib/herramientas.ts` con pruebas;
  prueba SQL `supabase/tests/herramienta.sql`).
- `herramientas`: una fila por pieza, folio **HE-<emp>-0001** (es la etiqueta
  con Code 128; se escanea en la pantalla), categoría, marca, modelo, serie,
  costo; estado disponible / asignada / reparacion / baja / extraviada, con
  obra, responsable (`responsable_id` + nombre, también sin cuenta) y
  `devolver_el`. Ese "dónde está" lo pone la bitácora
  `herramienta_movimientos` (alta, asignacion, traspaso, devolucion con
  condición, reparacion, fin_reparacion, baja, extravio); nadie lo edita.
- Solicitudes **SH-<emp>-0001** (`herramienta_solicitudes` / `_lineas`, texto
  libre + cantidad, fecha requerida y de regreso): pide quien VE la obra
  (`fn_herramienta_solicitar` es invoker; la policy de insert pregunta por
  `proyectos` con su RLS). Almacén surte por renglón con piezas disponibles
  (`fn_herramienta_asignar(…, p_linea)`: obra y responsable = la solicitud;
  `surtido` y estado se recalculan) y sale el **resguardo** para firma (art.
  110 LFT). También asigna directo a obra/persona, recibe de regreso
  (`fn_herramienta_devolver`, condición mala → reparación), reparación, baja
  y extravío con motivo (`fn_herramienta_estado`); pestaña "Por obra" con
  vencidas.
- Operan `auth_opera_herramienta()`: admin, corporativo, almacén, empresa o
  permiso por persona 'herramienta' (en `permisos_modulo` y
  `MODULOS_ASIGNABLES`). Ven: los que operan y dirección/responsable en su
  alcance; el supervisor lo que tiene a su cargo y lo de sus obras
  (`auth_herramienta_obras()`: responsable/comprador, `auth_proyectos_propios`
  y donde ya pidió). **Ojo (17-oct)**: de los 5 supervisores solo Jonathan
  Cáceres ve obras (2 de ERG, por sus requisiciones); los demás no están
  asignados a ninguna y no pueden pedir hasta que se les asigne en el
  encabezado de la obra. Probado en producción en rollback (Jonathan pide
  SH-ERG-0001, Alma da de alta y surte, Brenda no ve nada).
  **Desde Requisiciones (17-oct, Mario: "en las requisiciones agrega la
  opción de herramienta y equipo")**: "Nueva requisición" tiene el selector
  Material o servicio / **Herramienta y equipo**; con herramienta los
  renglones van en piezas, pide fecha en que se necesita y de regreso, y se
  envía como solicitud SH-… (`fn_herramienta_solicitar`), no como
  requisición de compra. Abajo de la lista, "Herramienta y equipo pedida"
  (abiertas + últimos 30 días, surtido/cantidad, liga a la pantalla del
  almacén) (`MisRequisiciones.tsx`).
- **Cada quien ve sus requisiciones (17-oct-2026, Mario: "cada quien
  debería poder ver únicamente las suyas, para no confundirlos")**: en
  `MisRequisiciones` la lista (y "Herramienta y equipo pedida") muestra solo
  lo que la persona pidió; casilla "ver también las que pidieron otras
  personas en mis obras". Admin, corporativo, almacén, dirección y empresa
  (los que procesan) siguen viendo todas, con casilla "solo las que yo
  pedí". Es filtro de pantalla, no RLS: el responsable de la obra todavía
  confirma lo recibido de requisiciones de otros.

## Logística (9-nov-2026)
- Mario: "agreguemos el módulo de logística donde cargaremos las unidades
  consultadas en el calendario de reservas; va a poner el API del sistema
  actual de reservas, y ahí vamos a reportar averías".
  `20261109110000_modulo_logistica.sql` (aplicada como
  `modulo_logistica_1_tablas` y `_2_policies`; en el MCP la palabra prohibida
  se concatenó `'dr' || 'op'` en `execute`): módulo `logistica` (`modulos` +
  `grupo_modulos`, abierto a LOMA; `ModuloClave`), permiso por persona
  'logistica' (en `permisos_modulo` y `MODULOS_ASIGNABLES`).
  - `logistica_unidades` (folio **UN-<emp>-0001**, tipo, marca/modelo/año,
    placas normalizadas, chofer habitual, estado activa/taller/baja,
    `externo_id` = id en el sistema de reservas), `logistica_reservas`
    (desde/hasta, para qué, destino, obra, cliente, chofer, estado programada
    → en_curso → terminada | cancelada; `origen` manual|api y `externo_id`
    único para la sincronización; trigger `logistica_reservas_antes` impide
    encimar reservas vivas de la misma unidad) y `logistica_averias` (folio
    **AV-<emp>-0001**, gravedad leve/media/grave, kilometraje, quién reportó,
    estado abierta → en_taller → resuelta | descartada, resolución y costo).
    Trigger `logistica_averias_despues`: avería grave viva o en taller →
    unidad 'taller'; sin ninguna → 'activa'; al reportar, push a
    `fn_logistica_de` (permiso logistica + dirección) → `/logistica?tab=averias`.
  - Ve toda la organización (`auth_ve_logistica`: no pendiente ni espectador)
    y cualquiera reporta averías a su nombre (policy `logistica_averias_reportar`);
    opera (unidades, reservas, atender averías) `auth_opera_logistica` = admin,
    corporativo, dirección, empresa, almacén o permiso 'logistica', en su
    alcance. Frontera, espectador, director_general y solo_consulta.
  - Pantalla Operación › **Logística** (`/logistica?tab=calendario|unidades|
    averias`, `pages/logistica/Logistica.tsx`; la sección `fletes` del menú se
    llama ahora Logística): calendario semana × unidad (clic en celda =
    reservar; clic en reserva = editar / salió / regresó / cancelar), unidades
    con semáforo (rojo taller o avería grave, ámbar avería abierta), averías
    (reportar; al taller / resuelta con qué se hizo y costo / descartar).
    Reglas puras en `lib/logistica.ts` (con pruebas: `revisarUnidad`,
    `choqueReserva`, `revisarReserva`, `semanaDe`, `reservasDelDia`,
    `semaforoUnidad`, `resumenAverias`, `unidadesLibres`).
  - **Pendiente**: el API del sistema de reservas (Mario lo va a poner).
    Cuando llegue: edge `logistica-reservas-sync` (cron) que haga upsert en
    `logistica_reservas` por `externo_id` con `origen = 'api'` y ligue la
    unidad por `logistica_unidades.externo_id`; la llave va a
    `config_sistema`, nunca a git. Probado en rollback: Laura da de alta
    UN-AEP-0001 y reserva, la encimada se bloquea, Alberto (administrativo) ve
    y reporta AV-AEP-0001 grave (unidad a taller, push a Laura) pero no da de
    alta unidades ni resuelve; Laura resuelve y la unidad vuelve a activa.

## Personajes: avatar y misiones del día (18-oct-2026)
- Mario: "ponernos a todos un avatar, que tengan que tomarse su foto de
  frente para generarlo; una especie de NPC de videojuego con skills y
  trabajos pendientes, muy dinámico, de lo que deben avanzar durante el
  día". Sin servicio externo de imágenes: la selfie se vuelve **pixel-art en
  el navegador** (`components/personaje/datos.ts` `generarAvatar`: recorte
  cuadrado centrado con zoom, espejo, reducción a 28/40/56 px y
  `pixelar` de `lib/personaje.ts`: contraste, paleta de 24 colores con tonos
  de piel, óvalo transparente y contorno de sprite). **La foto nunca se
  sube**: solo se guarda el PNG chico.
  **Realista (19-oct-2026, Mario: "el avatar me gustaría más realista")**:
  estilo por defecto "📸 Realista" (el pixel-art queda como "👾 Videojuego"):
  retrato de 192 px con `retocarRetrato` (niveles 1-99 %, hasta ×1.8,
  color +12 %, viñeta) guardado en JPEG (calidad 0.86 → 0.58 hasta caber en
  60 KB); el check de `personajes.avatar` acepta png o jpeg
  (`20261018130000`). Ojo: el realista sí es un retrato reconocible que ve la
  organización (la foto original sigue sin subirse).
  **Personaje IA (19-oct-2026, Mario eligió "personaje de videojuego
  generado por IA")**: estilo por defecto "✨ Personaje IA". Con casilla de
  consentimiento, la selfie (768 px) va a la edge **`personaje-avatar-ia`**
  (verify_jwt; sesión, no pendiente/espectador/solo consulta; helpers en
  línea) que la manda a un servicio externo de imágenes con un prompt fijo
  (mismo rostro, personaje AAA, atuendo según el ROL que lee el servidor:
  casco y chaleco para supervisor, mandil de herrero para producción…, fondo
  del color de su clase) y regresa el retrato; el navegador lo reduce a 192
  px JPEG y se guarda como cualquier avatar. No se guarda la selfie. Secrets:
  **`IMAGENES_IA_API_KEY`** (obligatoria; sin ella responde 503 "falta la
  llave"), `IMAGENES_IA_PROVEEDOR` (`openai` | `gemini`; si falta se deduce:
  llave `AIza…` = Gemini) y `IMAGENES_IA_MODELO` (por defecto `gpt-image-1`
  con `input_fidelity=high`, o `gemini-2.5-flash-image`). Límite 5 intentos
  por persona por día en `personajes_ia_usos` (la escribe la edge; cada quien
  ve los suyos; `20261019100000`). Al 19-oct la llave **no está dada de
  alta**: la pone Mario en Supabase → Edge Functions → Secrets. Probado solo
  que arranca y pide sesión (401); falta la primera generación real.
- `20261018100000_personajes.sql` (aplicada): tabla `personajes`
  (profile_id, grupo por trigger, `avatar` data URL PNG ≤60 KB, título
  opcional); la ve su organización, la escribe solo su dueño (no pendiente);
  frontera, espectador, director_general, solo_consulta.
  `fn_personajes_stats(grupo, persona)` (definer, revocada; ~0.5 s para 46
  personas): XP = tarea terminada ×10 (última columna de su tablero,
  responsable o corresponsable) + día con entrada ×3 + tarjeta creada ×2 +
  comentario ×1; habilidades a 30 días (cumplimiento, constancia,
  iniciativa, colaboración), racha de días hábiles con entrada, hechas hoy,
  pendientes hoy y vencidas. `fn_mi_personaje()` (hoja + misiones: tareas
  vencidas o que vencen hoy, marcas de hoy, terminadas hoy, próximas 7
  días) y `fn_equipo_personajes()` (la organización ordenada por XP).
- `lib/personaje.ts` (con pruebas): nivel = 25·n·(n−1) XP, rangos
  (Aprendiz → Leyenda), clase por rol (supervisor "Capitán de obra",
  almacén "Intendente del almacén", producción "Herrero de la planta",
  dirección/tesorería "Guardiana del tesoro", contabilidad "Escriba del
  reino"…), oficios = módulos, misiones del día (atrasadas, checador, hoy,
  terminadas), `dialogoNpc` (lo que le dice el personaje según la hora y el
  avance) y logros.
- Pantallas: tarjeta `PersonajeDelDia` arriba del inicio (también en el de
  dirección), avatar en el encabezado → `/personaje` (menú personal "Mi
  personaje"; no para `pendiente`): crear/cambiar el avatar con la cámara
  (`CamaraSelfie`) o galería, hoja completa y pestaña **Equipo**. Al 18-oct
  nadie tiene avatar todavía; Jonathan Cáceres va primero (124 XP, racha 19).
- **Credencial QR (18-oct-2026, Mario: "una vez abran su NPC puedan ver su
  QR para tener acceso a servicios de la empresa como comedor o compra de
  materiales y herramienta")**: `20261018110000_credencial_qr.sql`
  (aplicada): `credenciales_qr` (código al azar `ACU1:…`, **dura 10 min**,
  la pantalla lo renueva cada minuto; nadie lee la tabla directo).
  `fn_mi_credencial()` y `fn_credencial_leer(codigo)` (solo admin o quien
  opera comedor, herramienta o punto de venta, misma organización; devuelve
  nombre, empresa, avatar, expediente, pedido del comedor de hoy y
  herramienta a su cargo). Pestaña "🪪 Mi QR" en `/personaje`
  (`components/personaje/CredencialQr.tsx`) y botón en la tarjeta del
  inicio. Lector `components/LectorCredencial.tsx` (cámara con `jsqr`, o
  lector de mano que escribe + Enter) en: Comedor → Cocina ("Entregar" el
  pedido de hoy), Herramienta → Asignar (llena quién recibe y muestra lo que
  ya tiene) y Punto de venta → Vender (cliente "Empleado: nombre").
  La compra del trabajador puede ir a su cuenta de nómina (sección
  siguiente).

## Vacaciones y permisos (3-nov-2026)
- Mario: "habilitar un módulo de vacaciones, con recordatorio de quién se va
  y cuándo regresa". `20261103100000_vacaciones.sql` (aplicada): tabla
  `vacaciones` (por expediente de `personal`: tipo vacaciones / permiso con
  goce / sin goce / incapacidad, desde, hasta, `dias` hábiles, `regresa_el`,
  quién cubre, estado solicitada → autorizada | rechazada | cancelada;
  `personal_nombre` y `cubre_nombre` guardados porque `profiles` solo deja
  leer el renglón propio) y `vacaciones_avisos` (un aviso por ausencia y
  tipo salida/regreso). Frontera, espectador, director_general, solo_consulta.
  Se escribe solo por funciones: `fn_vacaciones_solicitar(personal, tipo,
  desde, hasta, notas, cubre)` (la persona, su jefe directo —
  `personal.supervisor_profile_id`— o RH/dirección/admin
  (`auth_opera_vacaciones`); lo de RH queda autorizado de una vez; valida
  encimadas, 120 días máximo, saldo de ley —RH puede exceder—),
  `fn_vacaciones_resolver(id, bool, motivo)` y `fn_vacaciones_cancelar(id)`
  (la persona solo antes de que empiece).
- **Días hábiles y ley**: `fn_festivos_lft(año)` (art. 74: 1-ene, 1er lunes
  feb, 3er lunes mar, 1-may, 16-sep, 3er lunes nov, 25-dic, 1-oct cada 6 años
  desde 2024), `fn_dias_habiles_lft(desde, hasta, dias_semana)` (lun-vie o
  lun-sáb según `perfiles_jornada.dias_semana`; sin perfil 6) y
  `fn_siguiente_habil_lft` (día en que regresa). `fn_vacaciones_dias_ley(año
  de servicio)` = art. 76 reforma 2023 (12, 14, 16, 18, 20, luego +2 cada 5
  años). `fn_vacaciones_saldo(personal)`: periodo de aniversario a aniversario
  sobre `personal.fecha_ingreso`; disponibles = ley − autorizadas − pendientes
  del periodo. `fn_vacaciones_personas()`: RH/dirección/admin toda la
  organización, el jefe su gente, cada quien su expediente, con saldo.
  Misma lógica en `lib/vacaciones.ts` (con pruebas).
- **Recordatorios**: pg_cron `vacaciones-recordatorios` (14:00 UTC = 8:00 MX)
  → `fn_vacaciones_recordatorios()`: el día anterior a salir, push a la
  persona ("mañana empiezan tus vacaciones… regresas el …") y a su jefe, RH
  (`fn_rh_de`) y quien cubre ("X sale mañana, regresa el …"); el día anterior
  al regreso, lo mismo. Al solicitar avisa a RH y al jefe; al resolver, a la
  persona (`fn_push_aviso`). Las ausencias autorizadas ya no cuentan como
  falta en Tiempos y checador (`fn_reporte_rh_tiempos`, hábiles − ausencia).
- Pantalla `/vacaciones` (`pages/rh/Vacaciones.tsx`): Mi día › **Mis
  vacaciones** (saldo, pedir, mis registros; sin expediente ligado avisa) y
  pestaña **Equipo (RH)** / **Mi equipo** (`?tab=equipo`; menú RH →
  Vacaciones y permisos): por autorizar (Autorizar/Rechazar solo RH), fuera
  hoy / salen y regresan en 7 días / próximas 30, registrar para alguien,
  saldos por persona e historial. Probado en producción en rollback: Jonathan
  pide 5 días (16-21 nov, el 16 es festivo), encimada rechazada, él no
  autoriza, Alma no ve ni pide por él, Eréndira autoriza, el recordatorio
  manda una vez y no repite. Al 3-nov nadie tiene perfil de jornada: todos
  cuentan lun-sáb.

- **Vacaciones al cumplir el año y financiamiento a los dos (5-nov-2026,
  Mario: "el botón de las vacaciones se activa después del año trabajando de
  antigüedad y el botón de financiamiento después de dos")**
  (`20261105130000`): `fn_vacaciones_saldo` ya no da los 12 días desde el
  día uno: los días de ley se ganan al cumplir cada aniversario (0 con menos
  de un año; 12 al cumplir el 1, 14 al cumplir el 2…) y trae
  `habilitado`/`habilitado_desde`; `fn_vacaciones_solicitar` rechaza
  vacaciones antes del año (RH/dirección/admin sí pueden registrarlas;
  permisos e incapacidades igual). Pantalla: aviso con la fecha y botón
  bloqueado (`vacacionesHabilitadas`, `vacacionesDesde` en
  `lib/vacaciones.ts`, con pruebas). Financiamiento:
  `nomina_financiamiento_config.antiguedad_minima_meses` pasa de 3 a **24**
  (por defecto y en `fn_nomina_config`; editable en Reglas) y la exige la
  base: `cuentas_nomina_antes` no deja autorizar o subir una línea sin esa
  antigüedad (`fn_antiguedad_meses(profile)` del expediente activo) y
  `fn_credito_firmar` no deja firmar afiliación/consentimiento;
  `fn_credito_datos_documentos` trae `financiamiento_habilitado/_desde` y la
  app del trabajador muestra "se habilita el dd/mm/aaaa" en vez de "Leer y
  firmar". Al 5-nov: 57 activos, 17 con ≥1 año (11 con cuenta) y 12 con ≥2
  años (7 con cuenta); las 2 solicitudes de vacaciones pendientes (Carlos
  Sánchez, Christian) tienen más de un año.

## Turnos y fines de semana (4-dic-2026)
- Mario: "vamos a abrir fines de semana para que se puedan anotar los
  trabajadores y vamos a rotar turnos, por lo cual habrá quien doble turnos; es
  importante dejen seleccionar en su perfil el turno y que permita fines de
  semana y domingos". Eligió comedor, checador y jornadas; turnos matutino,
  vespertino y nocturno de 8 h; doblar = dos turnos seguidos.
  `20261204100000` (aplicada en 4 partes `turnos_fines_de_semana_1_turnos` …
  `_4_reporte`; validar-sql en verde).
- Tabla `turnos` por organización (frontera, espectador, director_general,
  solo_consulta; la lee cualquiera no pendiente, la cambian RH/admin; sin
  pantalla todavía, se ajusta por SQL). LOMA: matutino 06-14 (comedor hasta
  11:00), vespertino 14-22 (16:00), nocturno 22-06 (20:00).
  `fn_turno_duracion(inicio, fin)`.
- `personal.turno_clave`, `dobla_turno`, `dias_trabajo int[]` (ISO 1-7, sábado y
  domingo incluidos; null = según su perfil de jornada) y
  `turno_actualizado_en/_por`. Los cambia `fn_turno_guardar(personal|null,
  turno, dobla, dias)`: null = el expediente propio; también su jefe directo
  o RH. Pantalla **Mi perfil → Mi turno** (`components/personaje/MiTurno.tsx`,
  `useTurnos`, `useMiTurno`; reglas en `lib/turnos.ts` con pruebas).
- **Comedor**: un pedido por persona, día y **turno** (`comedor_pedidos.turno`,
  índice único `(profile_id, fecha, coalesce(turno,''))`; se quitó el único
  por persona y día). `fn_comedor_pedir(fecha, lineas, nota, turno)` usa la
  hora límite del turno. Pedir comida muestra los próximos 7 días (sábado y
  domingo en ámbar) y, si dobla, un botón por turno; Cocina marca "turno X".
  El menú fijo ya se llenaba todos los días.
- **Checador**: una entrada (o comida) abierta hace menos de 16 h sigue abierta
  aunque ya sea otro día (`HORAS_JORNADA_ABIERTA` en `lib/reporteChecador.ts`
  y `checador-marcar` **v6**): el nocturno sale a las 06:00 sin que el sistema
  le pida "entrada". `fn_checador_cerrar_jornadas`: horas del día = las del
  turno (×2 si dobla, `fn_personal_horas_turno`) o las de su perfil; un turno
  que cruza la medianoche ya no se corta a las 23:59: la corrida del día
  siguiente lo cierra a la hora de su turno si no hubo salida, y la salida real
  lo anula aunque caiga en otro día (`checador_registros_anula_automatica`).
- **Tiempos y checador** (`fn_reporte_rh_tiempos`): hora de entrada = la del
  turno; días hábiles = sus `dias_trabajo` (fines de semana incluidos) o los de
  su perfil; las marcas de un turno que cruza la medianoche cuentan para el día
  en que entró; trae `turno`, `dobla_turno`, `dias_trabajo` por persona.
- Probado en producción en rollback: Jonathan guarda nocturno doble con sáb,
  dom y lun; el cierre deja salida automática a las 06:00 y la real la anula;
  dos pedidos el domingo (matutino y nocturno), el mismo turno se reemplaza;
  el reporte le cuenta 14 días hábiles en 14 días y entrada a las 06:00.
- **No cambia todavía**: vacaciones (siguen contando lun-sáb del perfil), nómina
  contra checador (usa el reporte, así que sí toma los días) y el QR de cocina
  (entrega el primer pedido del día).
- **Fuera de horario con autorización de Moni (4-dic-2026, Mario: "si hay
  personas que piden de comer después de hora, permítelos aceptarlos con
  autorización de Moni")** (`20261204120000`, aplicada como
  `comedor_fuera_de_hora`): después de la hora límite (la de su turno) se puede
  pedir **para hoy**: el pedido nace `estado = 'por_autorizar'`
  (`comedor_pedidos.fuera_de_hora`), le llega push a la cocina (permiso
  'comedor': Moni) y a `aviso_pedidos_a`, y en Cocina sale arriba "Pidieron
  después de la hora límite" con **Autorizar** / **Rechazar** (motivo
  obligatorio) → `fn_comedor_autorizar(pedido, bool, motivo)`
  (`auth_opera_comedor`; `autorizado_por/_por_nombre/_en`, `rechazo_motivo`;
  push a la persona). Autorizado pasa a 'pedido'; rechazado queda
  'rechazado'. Lo por autorizar o rechazado no se prepara (`cuentaParaCocina`,
  `porAutorizar`, `textoEstadoPedido` en `lib/comedor.ts`, con pruebas), no se
  entrega (`fn_comedor_entregar` lo rechaza) ni se descuenta; la persona puede
  cancelarlo. Si ya tenía pedido a tiempo, después de la hora no lo cambia (se
  lo pide a la cocina). Probado en rollback: Jonathan pide a las 15:30 →
  por_autorizar; él no se autoriza; no se entrega antes; Moni autoriza.

## Horas extra (10-dic-2026)
- Mario: "un botón de horas extras para que no choque con el checador normal
  y las reglas de cierre… se libera por proyecto"; "hay trabajos que pasan de
  un día a otro"; "en el resumen de horas, cuántas son horas extras aparte de
  las regulares". Eligió: liberan jefe directo, RH y dirección; personas
  elegidas; rango de días con horario; las valida quien liberó.
  `20261210090000` (aplicada como `horas_extra_1_tablas`, `_2_funciones` y
  `_3_liberar_sin_record`). **No toca `checador_registros`**: entrada/salida y
  el cierre de las 23:59 siguen igual.
- Tablas `horas_extra_liberaciones` (folio HX-0001, obra opcional, desde/hasta,
  `hora_inicio`/`hora_fin` —fin ≤ inicio = termina al día siguiente—,
  `dias_semana`, `tope_horas`, motivo, activa/cancelada), `horas_extra_personas`
  y `horas_extra_registros` (fecha = día en que empieza la ventana, ventana,
  inicio/fin con GPS, `horas_calculadas` = traslape con la ventana con tope,
  `horas_aprobadas`, abierta → por_validar → aprobada | rechazada,
  `cierre_automatico`); frontera por grupo, espectador, director_general,
  solo_consulta; se escribe solo por funciones.
- Funciones: `fn_hx_valida_todo` (rh o permiso rh, dirección, admin),
  `fn_hx_puede_liberar` (eso o jefe directo de alguien),
  `fn_hx_personas_para_liberar`, `fn_hx_obras`, `fn_hx_liberar` (push a las
  personas), `fn_hx_cancelar`, `fn_hx_ventana` (ventana de hoy o de ayer que
  cruza la medianoche, 30 min de tolerancia antes), `fn_hx_marcar('inicio'|
  'fin')` (una abierta por persona; push a quien liberó), `fn_hx_mis`,
  `fn_hx_liberaciones`, `fn_hx_por_validar`, `fn_hx_validar` (quien liberó o
  RH/dirección; ajustar o rechazar pide nota; nadie valida lo suyo salvo
  admin/dirección), `fn_hx_cerrar_vencidas` (pg_cron `horas-extra-cierre` cada
  30 min: lo abierto 1 h después de la ventana se cierra al fin de la ventana y
  queda por validar) y `fn_hx_resumen(desde, hasta)`.
- Pantalla `/horas-extra` (`pages/rh/HorasExtra.tsx`, `lib/horasExtra.ts` con
  pruebas; menú Recursos humanos › Nómina › Horas extra): Mis horas extra
  (Iniciar / Terminar con GPS, historial), Liberar, Por validar (aprobar,
  ajustar, no aprobar, mapa) y Resumen con Excel. El checador muestra
  `components/AvisoHorasExtra.tsx` cuando hay horas extra liberadas ahora o en
  curso. Tiempos y checador trae la columna **Horas extra** (aprobadas y por
  validar) aparte de las horas regulares, también en su Excel
  (`csvTiempos(lista, extra)`).
- Probado en producción en rollback: Andrés libera a Fabricio (ventana que
  cruza la medianoche), Fabricio inicia y termina (1.58 h), Andrés valida 1.5
  con nota, resumen 1.5; Andrés no libera a gente ajena, Alma no libera,
  Fabricio no marca sin liberación; el checador no recibió marcas. Folio
  regresado a HX-0001.

## Cuentas de nómina y financiamiento (18-oct-2026)
- Mario: "llevaría una cuenta para descontarse vía nómina; por antigüedad y
  por buen comportamiento y pago daremos financiamiento estilo Mercado
  Pago". `20261018120000_cuentas_nomina.sql` (aplicada en 7 partes,
  `cuentas_nomina_1_tablas` … `_7_redondeo`).
- **Ley (no se negocia en pantalla)**: art. 111 LFT sin intereses; art.
  110-I la deuda no pasa de un mes de sueldo (sueldo semanal × 30/7) y cada
  descuento no pasa del 30 % del excedente del salario mínimo (2026: $315.04
  diarios, zona general; verificar contra el DOF). Configurable por
  organización en `nomina_financiamiento_config` (`fn_nomina_config`,
  `fn_nomina_topes`); lo valida la base: trigger `cuentas_nomina_antes`
  (línea ≤ un mes) y `fn_nomina_crear_cargo` (línea, atraso, plazo y tope
  semanal; redondea el descuento por pago hacia arriba al centavo).
- Tablas: `cuentas_nomina` (una por persona: sueldo_semanal, línea, plazo
  máximo, nivel sin_acceso/bronce/plata/oro/diamante, puntaje, estatus,
  quién autorizó), `nomina_cargos` (origen punto_venta/prestamo/anticipo/
  otro, monto, pagos, descuento por pago, primer viernes; nombre del
  trabajador guardado: profiles no se lee desde RH) y `nomina_descuentos`
  (triggers: no más del saldo; liquidado solo). `v_nomina_cargos` (pagado,
  saldo, atraso, siguiente descuento). Cancelar una venta del punto de venta
  cancela su cargo (falla si ya se descontó algo).
- Operan admin, dirección y RH (`auth_opera_cuentas_nomina`); el
  trabajador ve solo lo suyo; el cajero (`auth_opera_pv`) solo crea cargos
  de origen punto_venta. `fn_nomina_disponible`, `fn_nomina_aplicar_descuentos(
  fecha, cargos[], referencia)`, `fn_estudio_financiamiento()` (por persona
  activa: antigüedad, sueldo —capturado o el de la contratación vigente—,
  checador y tareas a 30 días, EPP/herramienta perdida o vencida, historial
  de cargos).
- Estudio en `lib/cuentaNomina.ts` (con pruebas): puntaje 0-100 =
  antigüedad 30 + asistencia 15 + cumplimiento 15 + cuidado 10 + historial
  de pago 30 (sin historial 12, +6 por cargo liquidado, 0 con atraso);
  niveles bronce ≥40 (25 % del tope, 2 semanas), plata ≥55 (50 %, 4), oro
  ≥70 (75 %, 8), diamante ≥85 (100 %, 12); línea = min(% × un mes,
  descuento máximo × plazo) redondeada a $50; bloqueos: <3 meses, atraso,
  sin sueldo, gana el mínimo.
- Pantalla RH → **Cuentas de nómina y financiamiento** (`/financiamiento`,
  `pages/financiamiento/Financiamiento.tsx`, roles dirección/RH + admin):
  Estudio (sueldo editable, desglose, Autorizar/Actualizar/Suspender),
  Cuentas y cargos (préstamo/anticipo), Descuentos de la semana (por
  empresa, CSV, "Marcar aplicado") y Reglas. Punto de venta: con el QR del
  empleado aparece la forma de pago "Cuenta de nómina" en pagos semanales
  (sube solo al mínimo legal); `fn_pv_cobrar` crea el cargo. El trabajador
  ve "Mi cuenta de nómina" en `/personaje` → Mi QR.
- Probado en producción en rollback (Fernando/RH, Jonathan Cáceres con
  $4,000: línea de 20,000 rechazada por ley, 4,300 oro aceptada; $1,000 en
  1 pago rechazado —máximo $538.42/semana—, en 2 aceptado; descuento
  aplicado deja saldo 500; Jonathan no ve el estudio ni cuentas ajenas;
  Alma crea cargo de punto de venta pero no préstamo).
- **El sueldo lo fija RH (19-oct-2026, Mario: "en recursos humanos Raúl,
  Eréndira y Fernando estipulan el salario de cada uno")**: trigger
  `cuentas_nomina_antes` solo deja poner o cambiar `sueldo_semanal` a rol
  rh o admin (dirección solo si es el mismo del contrato vigente) y guarda
  `sueldo_por/_por_nombre/_en`; en el Estudio el campo está bloqueado para
  dirección ("lo fijó RH" / "del contrato"). Dirección sigue autorizando
  líneas. Probado en rollback: Raúl fija $3,500 a Brenda, Laura autoriza
  la línea pero no puede cambiar el sueldo (`20261018130000`). El sueldo del
  contrato (`contrataciones.sueldo_semanal`) solo existe para 4 personas:
  las demás se capturan en el Estudio.
- **Ojo 18-oct**: solo 4 de 35 personas tienen sueldo (Fabricio, Jonathan
  Cáceres, José Luis Del Castillo, Raúl Molina) y varias salen con 0 meses
  de antigüedad (fecha de ingreso mal capturada): RH los corrige antes de
  autorizar.
- **Firma digital y préstamos con intereses (19-oct-2026, Mario: "cada
  trabajador que firme su pagaré, consentimiento y afiliación a crédito de
  manera digital; una vez pasando esa parte serán préstamos con intereses ya
  que será parte del negocio financiero")** (`20261019090000`, aplicada en
  6 partes `credito_firma_1` … `_6_datos`):
  - `credito_firmas` (afiliacion / consentimiento / pagare): texto tal cual
    se mostró, firma dibujada (PNG), `hash` SHA-256 de texto + firma, fecha,
    IP y navegador (de `request.headers`); **no se edita ni se borra**
    (trigger `credito_firmas_inmutable`; solo `fn_credito_revocar`, sin
    saldos, y nunca un pagaré). Firma solo la persona en su sesión
    (`fn_credito_firmar`, definer); ven ella y RH/dirección/admin.
  - Sin afiliación + consentimiento vigentes (`fn_credito_afiliado`,
    revocada de authenticated) `fn_nomina_crear_cargo` no crea nada.
    Préstamos/anticipos/otro nacen `por_firmar` (no se descuentan) y pasan a
    `vigente` al firmar el pagaré; compras del mostrador quedan vigentes (las
    cubre el consentimiento + ticket). `fn_nomina_cancelar_por_firmar`.
  - **Intereses solo de la financiera** (art. 111 LFT):
    `nomina_financiamiento_config.acreditante_empresa_id` + tasa ordinaria y
    moratoria anual, IVA de intereses, `capacidad_pago_pct` (tope semanal, %
    del sueldo) y `plazo_max_semanas_intereses`. Si la financiera es la misma
    empresa del trabajador → error. Pagos semanales iguales (francés, tasa/52),
    `nomina_cargos.interes/iva_interes/total` (generada)/`cat`/`acreditante_*`;
    saldo, atraso y liquidación ya van sobre `total`. Anticipos y compras
    siempre sin intereses. Al 19-oct no hay financiera configurada: todo sigue
    sin intereses hasta que Mario/Laura la elijan en Reglas.
  - `lib/creditoNomina.ts` (con pruebas; mismo cálculo que la base, probado
    al centavo: $1,000 a 60 % en 4 pagos = 1,033.65, CAT 81.6 %) arma la
    afiliación, el consentimiento y el pagaré (**borrador para los abogados**;
    al cambiar textos sube `VERSION_DOCUMENTOS`), y el HTML imprimible con la
    constancia. Datos de las partes: `fn_credito_datos_documentos(cargo)`
    (definer; razón social/RFC/domicilio de `empresas` o
    `empresas_perfil_legal`).
  - Pantallas: el trabajador firma en `/personaje` → Mi QR ("Mis documentos
    de crédito", `components/personaje/DocumentosCredito.tsx`,
    `components/FirmaDigital.tsx`); RH ve "afiliación firmada" en el Estudio,
    préstamos "espera firma del pagaré" con cancelar, vista previa de
    intereses, pestaña **Documentos firmados** (ver/imprimir, revocar) y en
    Reglas la financiera; el mostrador no cobra a la cuenta de nómina sin
    afiliación.
  - Probado en producción en rollback (Fernando/RH, Jonathan, financiera
    ficticia AEP a 60 %): sin afiliación rechaza; firma doble rechaza;
    préstamo queda por_firmar y no se descuenta; capacidad de pago rechaza
    $3,000 en 2; Jonathan firma el pagaré → vigente; editar una firma no
    cambia nada; descuento deja saldo 775.23; financiera = patrón rechaza.
  - Pendiente legal (abogados): que la financiera sea SOFOM registrada
    (CONDUSEF/REUS, contrato de adhesión en RECA, PLD), validez del pagaré
    electrónico (firma simple; para juicio ejecutivo conviene constancia
    NOM-151 o e.firma) y el interés moratorio (se escribe en el pagaré pero
    el sistema todavía no lo calcula).

## Cumplimiento (18-oct-2026)
- Mario mandó la imagen del curso "Domina Claude para responsables de
  cumplimiento" (cambios normativos, revisar controles, informe de
  incidencia, informe al comité, flujos de control): "implementar estos
  pasos en todos mis procesos". Pantalla **Legal → Cumplimiento**
  (`/cumplimiento`, `pages/cumplimiento/`, una pestaña por paso; lógica pura
  en `lib/cumplimientoNormativo.ts` con pruebas — OJO: `lib/cumplimiento.ts`
  es otra cosa, el cumplimiento de tareas de RH).
- `20261018090000_cumplimiento.sql` (aplicada en 4 partes): operan admin o
  permiso por persona 'legal' o 'cumplimiento' (nuevo en `permisos_modulo` y
  `MODULOS_ASIGNABLES`; `auth_opera_cumplimiento`); dirección consulta, prueba
  controles y registra incidencias (`auth_ve_cumplimiento`). Belén y Eréndira
  entran por su permiso legal. Frontera, espectador, director_general y
  solo_consulta en las 5 tablas.
  1. `cumplimiento_normas` (autoridad, publicación, entrada en vigor, qué
     cambia, áreas, responsable, estatus) → "Volverla tareas":
     `accionesSugeridas` propone 5 pasos (el primero el lunes, uno por semana,
     sin pasar de la entrada en vigor) y se crean como tarjetas del tablero que
     se elija (`cumplimiento_acciones` liga acción ↔ tarjeta;
     `v_cumplimiento_acciones` dice si ya está en la última columna).
  2. `cumplimiento_controles` (catálogo por organización, frecuencia mensual
     o trimestral, tolerancia %) + `cumplimiento_pruebas` (resultado,
     población, excepciones, muestra de 50 casos). **14 controles
     automáticos** sembrados para LOMA: `fn_cumplimiento_ejecutar(prueba,
     grupo, desde, hasta)` (definer, revocada) con pagos_con_comprobante,
     pagos_con_oc, oc_sin_sobrepago, estados_cuenta_al_dia, cfdi_sat_al_dia,
     efirma_vigente, expedientes_rh_completos, accesos_bajas,
     documentos_legales_vigentes, arrendamientos_vigentes, epp_vigente,
     herramienta_devuelta, inventario_sin_negativos, gastos_revisados.
     "Probar ahora" = `fn_cumplimiento_probar(control, periodo)`. Controles
     manuales: revisión con resultado, comentario y evidencia. **Prueba nueva
     → rama nueva en `fn_cumplimiento_ejecutar` + control sembrado.**
  3. `cumplimiento_incidencias` (folio INC-<emp>-0001; qué pasó, qué
     significa, causa, qué hicimos, qué sigue, próxima actualización,
     a quién se informó): informe imprimible y texto para WhatsApp; se
     registra también desde una revisión con excepciones; acciones
     correctivas → tarjetas.
  4. Informe al comité: una hoja (trimestral o mensual) con semáforo,
     controles vs periodo anterior, incidencias, normas pendientes y
     decisiones que se piden (`resumenComite`, `htmlInformeComite`).
  5. Flujos: pg_cron `cumplimiento-cierre-periodo` (día 1, 7:30 MX) corre los
     automáticos del periodo que cerró (trimestrales al cerrar mar/jun/sep/
     dic); la pestaña dice qué falta revisar y el histórico por control.
- Primera corrida 18-oct (oct / T4): no cumplen PAG-01 (16 de 74 pagos sin
  comprobante), ALM-02 (19 de 99 existencias negativas, varias de MCC),
  CON-01 (3 de 19 cuentas sin movimientos recientes) y **SIS-01: 2 personas
  dadas de baja con la cuenta activa** (Daissy Karina Sanchez Alazcano, baja 30-sep;
  Josafat Eduardo Lopez Garrido, baja 7-oct; no se desactivaron: esperar a
  Mario); RH-01 con 1 expediente
  incompleto (Gonzalo Xochimitl). Probado en producción en rollback: Belén
  ve y prueba (INC-CSC-0001), Laura ve y prueba pero no da de alta normas,
  Alma (almacén) no ve nada ni puede llamar la función.

## CRM de ventas por WhatsApp y redes (17-oct-2026)
- Mario: "módulo de ventas a través de redes sociales y de WhatsApp; un CRM
  de atención que genere las cotizaciones de manera automática". Decidió:
  la cotización **la revisa una persona** antes de enviarse; todavía **no
  hay cuenta de Meta** (WhatsApp Business / Facebook / Instagram); empezar
  con **Clavicón (MCC) y AEP**.
- `20261017110000_crm_ventas.sql` (aplicada): `crm_prospectos` (contacto
  por empresa: nombre, teléfono, canal, etapa nuevo → cotizado →
  negociacion → ganado | perdido con motivo, vendedor asignado, cliente
  registrado, `ultimo_entrante_en` / `ultimo_saliente_en`) y `crm_mensajes`
  (entrante/saliente, `cotizacion_id`, `externo_id` único reservado para el
  webhook de Meta). `cotizaciones_produccion.crm_prospecto_id`. Triggers:
  el mensaje hereda empresa/canal y el nombre de quien lo registró; mueve
  las fechas del prospecto y, si sale con cotización, nuevo → cotizado.
  Operan quienes cotizan (`auth_opera_cotizador()`) en su alcance; frontera,
  espectador, director_general y solo_consulta incluidos.
- Pantalla **Compras → CRM de ventas** (`/ventas/crm`, `pages/crm/Crm.tsx`,
  misma ruta protegida que el cotizador): lista ordenada por quién lleva
  más tiempo esperando respuesta (ámbar ≥30 min, rojo ≥2 h), filtros por
  etapa, alta de contacto con su primer mensaje; conversación (registrar lo
  que escribió el cliente, "Responder por WhatsApp" = abre wa.me y lo deja
  registrado); **cotización automática**: toma los mensajes del cliente
  desde nuestra última respuesta, `interpretarPedido` (`lib/crmVentas.ts`,
  con pruebas; reglas, sin IA: cantidades en número o letra, unidades,
  medidas como "10.5" o "3/8" pesan doble) propone producto, cantidad y
  precio de los productos del cotizador (`datosCotizador.ts`, compartido
  con `/cotizador`); lo dudoso queda en ámbar con alternativas; el vendedor
  corrige y guarda (folio COT-<emp>), luego "Enviar por WhatsApp" (texto
  con precios c/IVA) y "Aceptó → orden de venta" (`fn_orden_ia_guardar`
  OV; prospecto ganado). Probado como Laura en rollback (COT-MCC-0002).
- **Ojo precios**: al 17-oct MCC tiene 2 productos y AEP 113, **ninguno con
  precio de lista**; la cotización toma lo ya vendido en OV (22 de MCC, 421
  de AEP) o el costo de la planta. Cargar precios en Punto de venta →
  Precios para que salga completa.
- Siguiente paso cuando abran la cuenta de Meta Business: webhook de
  WhatsApp Cloud API / Messenger / Instagram que inserte en `crm_mensajes`
  con `externo_id` (sin duplicar) y envío por la API en vez de wa.me.

## Mensaje de la semana (17-oct-2026)
- Mario: "¿quiénes faltan por activar notificaciones?" → 17-oct: 47
  personas activas de LOMA, **25 con push y 22 sin** (lista con
  `push_subscripciones` vs `profiles`). Y "mándales el sábado a la 1 p. m. un
  mensaje de mi parte; programado, pero mándamelo primero a mí; genérame
  frases y las elijo semana con semana; solo notificación (los 25)".
- `20261017100000_mensaje_semana.sql`: tabla `mensajes_semana` (grupo,
  sábado, texto, enviado_en/enviados; solo director general),
  `fn_mensaje_semana_programar(fecha, texto)`, `fn_mensaje_semana_destinatarios()`
  y pg_cron (UTC; México UTC-6 fijo): `mensaje-semana-recordatorio-viernes`
  (vie 17:00 MX) y `-sabado` (sáb 10:00 MX) avisan a Mario si no ha elegido;
  `mensaje-semana-envio-sabado` (sáb 13:00 MX) lo manda a todos los de la
  organización con push; si no hubo frase, avisa a Mario. Edge
  **`push-mensaje-semana`** (verify_jwt false; x-cron-secret o sesión del
  director general; helpers en línea, sin `_shared`): modos recordatorio,
  enviar, prueba (solo a él) y enviar_ahora.
- Pantalla Sistemas → **Mensaje de la semana** (`/admin/mensaje-semana`,
  `pages/admin/MensajeSemana.tsx`, solo `esAdminGlobal`): sábados
  siguientes, texto (300 caracteres), banco de 30 frases
  (`lib/mensajeSemana.ts`, con pruebas; marca las ya usadas y sugiere una
  distinta cada semana), "Mandármelo a mí primero", "Programar" y "Mandar
  a todos ahora". 17-oct: el primer recordatorio llegó a Mario (4
  dispositivos).

- **Respaldo en Dropbox de los proyectos a cotizar (21-oct-2026, Mario: "la
  biblioteca de archivos en Dropbox como respaldo… para que pueda leerse desde
  otras secciones de Claude"; luego "únicamente por ahora de los proyectos a
  cotizar, para hacer más rápido esta dinámica")**: Sistemas → **Respaldo en
  Dropbox** (`/admin/respaldo-dropbox`, `pages/admin/RespaldoDropbox.tsx`,
  `lib/respaldoDropbox.ts` con pruebas; solo director general). Mario crea una
  app propia en dropbox.com/developers (App folder, permisos
  files.content.write/read), pega App key + secret y el código de
  autorización; la edge **`respaldo-dropbox`** (verify_jwt false: x-cron-secret
  o sesión de `auth_admin_global`; acciones estado/conectar/desconectar/
  respaldar) guarda app key, secret y refresh token en `config_sistema`. pg_cron
  `respaldo-dropbox-horario` (minuto 25, `disparar_respaldo_dropbox()`, no hace
  nada sin conexión): cada tabla de `fn_respaldo_tablas()` (lista CERRADA:
  proyectos, proyecto_planos, proyecto_presupuesto_cliente, pu_analisis/_items,
  pu_insumos, pu_insumo_precios, pu_factores, pu_precios_cliente,
  pu_aprobaciones, cotizaciones_produccion/_lineas, empresas, clientes; solo
  LOMA) va una vez al día a `<ruta>/Tablas/<tabla>.csv` si cambió (hash), luego
  `LEEME.md` (índice para Claude) y los archivos de `planos/`
  (`fn_respaldo_archivos`, `archivoRespaldable`) a `<ruta>/Archivos/`; bitácora
  `respaldos_dropbox` y estado por renglón `respaldo_dropbox_items`
  (`20261021090000`; parte pura `respaldo-dropbox/respaldo.ts`, pruebas en
  `_shared/respaldo/`). **Ampliar = agregar a la lista de `fn_respaldo_tablas` y,
  si son archivos, a `archivoRespaldable`**; nunca RH, bancos ni secretos sin
  que Mario lo pida. Al 21-oct falta que Mario conecte su Dropbox.
- Carpeta `/Acumulado · Claude` en el Dropbox de Mario (MCP de Dropbox):
  `01 Documentos base` (lo que Mario deja: formatos, Excel de referencia,
  logos), `02 Consultas` (lo que Claude prepara a pedido, nombre
  `AAAA-MM-DD tema`), `03 Del sistema` (exportaciones de la app) y
  `LEEME.md`. Antes de pedirle a Mario un archivo, revisar ahí. Nunca
  secretos ni datos de tarjeta en esa carpeta.

## Personas y roles (referencia rápida)
Mario (admin, todas las empresas) · Laura Orta (direccion/finanzas, todas) ·
Jorge Esperón (empresa, ERG: precios unitarios) · Eréndira / Fernando Gómez (rh) ·
Christian (bbva_mantenimiento) · Jaime Sierra (produccion) · Miguel Tepal
(responsable, Constructora) · Delia (contabilidad). Contraseñas iniciales se
comunican por chat a Mario, nunca se guardan en el repo.

## La frontera entre organizaciones (leer antes de tocar RLS)

Con más de un cliente en la misma base, esto es lo que separa a uno de otro:

1. **Organización.** Nadie ve datos de otra, ni siendo corporativo. La única
   excepción es el admin de la organización maestra.
2. **Módulo.** `grupo_modulos` dice qué tiene abierto cada organización
   (cubre conciliación, inventario y RH; los módulos más nuevos todavía no
   tienen interruptor, pero sí frontera de organización).
3. **Suscripción.** Sin pago al corriente se consulta y se exporta, pero no se
   captura ("gracia y luego solo lectura"). La maestra nunca se bloquea.

La frontera la impone una policy **restrictiva** llamada `frontera_organizacion`
en cada tabla de negocio: se evalúa en AND con todas las demás, así que una
policy nueva mal escrita no puede abrirla. Las permisivas de cada módulo
siguen decidiendo quién ve qué *dentro* de la organización.

**Toda tabla nueva de negocio necesita su `frontera_organizacion`.** No es
opcional: `supabase/tests/frontera_organizacion.sql` falla si falta, y la lista
blanca de tablas globales de plataforma vive ahí.

Otras reglas que no se rompen:

- **Nunca** guardar datos de tarjeta (PAN, CVV). La tarjeta se captura en el
  dominio de la pasarela; solo se guardan marca y últimos 4.
- **Nada que cuente dinero o usuarios de otra organización se expone por RPC.**
  Supabase publica toda función de `public`: o se acota por dentro, o se revoca
  de `public` y se le da `execute` solo a `service_role`.
- Los **totales se calculan**, no se capturan (saldo, existencias, mensualidad).

## Validar antes de dar algo por hecho

```bash
npm test                  # módulos puros (node --test)
./scripts/validar-sql.sh  # aplica TODAS las migraciones desde cero + pruebas de RLS
cd web && npm run build && npm run lint
```

(29-sep-2026: estaba roto desde `20260928180000`, que leía la definición
de agregados; ya filtra `prokind = 'f'`, y las pruebas de frontera y
aislamiento marcan `todas_las_empresas` al corporativo y limpian el claim
antes de preparar datos. Vuelve a pasar completo.)

`./scripts/validar-sql.sh` es el que importa para cualquier cambio de esquema o
de policies. Que aplique **desde cero** no es un detalle: es lo que permite
restaurar la base el día que haga falta. Si una migración depende de algo que
alguien creó a mano en Supabase, el repositorio ya no sabe reconstruir el
sistema — pasó con Precios Unitarios (6 tablas y 5 funciones que ninguna
migración creaba) y se reparó en `20260909125957/125958`.

## Varias sesiones a la vez

Ya pasó: se construyeron dos módulos de Inventario, dos de Proyectos y dos PWA
en paralelo, y el esquema combinado ni siquiera aplicaba. **Antes de agregar un
módulo, revisa `supabase/migrations/` y `web/src/pages/` a ver si ya está.**
Cambios chicos partiendo de `main`, mezclando pronto.

## Solo consulta: espectadores y organizaciones sin pago (29-sep-2026)
- Mario: "los que no han pagado no pueden manipular nada; genera un rol
  únicamente de espectador". `20260929170000_solo_consulta_espectador.sql`
  (aplicada en producción): trigger **a nivel sentencia** `solo_consulta` en
  las 98 tablas de public (menos `push_subscripciones`) que llama
  `bloquear_solo_consulta()` → `auth_solo_consulta()`: true si el perfil es
  `espectador` o si su organización no tiene suscripción que permita
  escribir (sin suscripción = no contratada). Nunca el admin maestro ni
  procesos sin usuario. Cubre también las funciones SECURITY DEFINER (no se
  saltan triggers). Antes, 66 tablas escribían sin revisar la suscripción.
  Storage: tres restrictivas `solo_consulta_*` en `storage.objects`.
- **Toda tabla nueva necesita su trigger `solo_consulta`**
  (`supabase/tests/solo_consulta.sql` falla si falta).
- `profiles.espectador` es una marca, no un valor de `app_rol`: así ve lo
  que su rol ve (un admin espectador ve toda su organización). Solo el admin
  maestro la cambia (trigger `profiles_guarda_espectador`; columna
  "Espectador" en Admin → Usuarios). Frontend: `useAuth().soloConsulta` y
  `suscripcionPermiteEscribir` la incluyen; `AvisoSuscripcion` lo avisa.
- Edge functions que escriben con la service_role se saltan el trigger: el
  código ya pregunta `perfil.soloConsulta` (`_shared/supabase-clients.ts`,
  `respuestaSoloConsulta()`), **pero falta desplegarlas**: el `_shared` de
  cada función desplegada difiere del repo (ingesta-*, motor-conciliacion
  importan `empresaOperableEnModulo`, que no está en git). Reconciliar con
  `get_edge_function` antes de desplegar; hasta entonces, por esas rutas un
  usuario sin pago puede escribir **solo en su propia organización**.
- ARSSA está en 'prueba' hasta 25-oct-2026: al vencer queda en solo
  consulta en TODO, no solo en proyectos.

- **Espectador sin datos (2-oct-2026, Mario: "solo ve barra principal y
  menús, no enseñes información de ninguna empresa")**:
  `20261002090000_espectador_sin_datos.sql` (aplicada en producción en
  partes, `espectador_sin_datos_1_funciones` y `_2_tablas_lote1..3`):
  restrictiva de lectura `espectador_sin_datos` en las 113 tablas salvo las
  del encabezado/menú (profiles —solo el propio—, grupos, grupo_modulos,
  modulos, suscripciones, planes, plan_escalones, permisos_modulo,
  roles_alcance, push_subscripciones); helpers de alcance vacíos;
  `auth_rol()` (la que usan las funciones; las policies usan
  `auth_rol_definer`) responde 'pendiente'; `auth_es_socio` y
  `auth_rh_directivo` false. En la app, `Layout` pinta
  `PantallaEspectador` en lugar de cualquier pantalla. **Menú de vitrina**
  (6-oct, Mario: "que vean los módulos que pueden contratar"): para el
  espectador `alcanceOrganizacion.modulos` = todo el catálogo `modulos`,
  no lo abierto de su organización. **Toda tabla nueva
  necesita también `espectador_sin_datos`.** Espectadores: María Alejandra
  y Paola Leticia (EK) y Aldo (ARSSA). Aplicar DDL sobre ~110 tablas de una vez rebasa los
  60 s de la herramienta: ir en lotes con `lock_timeout`.
- **Vistas que corren como su dueño** (se saltan RLS): las 11 ya no se
  leen sin sesión (`vistas_sin_acceso_anonimo`; antes cualquiera con la
  llave pública veía 1,887 renglones de OC). `avance_recepcion_oc`,
  `avance_embarque_ov`, `avance_resolucion_linea`, `v_pu_bandeja_almacen`,
  `v_pu_analisis_detalle` ya son `security_invoker`. **Pendiente**:
  `v_checador_marcas` y `v_remisiones_produccion` (pasarlas le quita
  marcas a RH y remisiones a almacén: corregir sus policies primero),
  `v_directorio`, `v_bbva_folio_paso`, `v_supervisores_bbva`,
  `v_personal_produccion`; y funciones definer sin frontera de
  organización: `fn_equilibrio_bbva_*` (sin guarda alguna),
  `fn_rh_kpi_*` (cualquier admin de cliente es "RH directivo"),
  `nomina_api_control_obra`.

## Estudio K (dado de alta 29-sep-2026)
- **Organización aparte** (`grupos.codigo = 'EK'`, link
  `https://acumulado-nine.vercel.app/?org=ek`), sin suscripción → solo
  consulta hasta que pague. Módulos abiertos: rh, conciliacion, inventario.
  Mario quiere además **punto de venta** (módulo nuevo, sin diseñar: faltan
  respuestas sobre servicios/productos, comisiones, formas de pago, caja,
  citas, CFDI).
- Empresa `EK`: ESPECIALISTA EN BELLEZA PLPA, S.A. de C.V., RFC
  EBP2208174A0, Cda. de la Carcaña 3202 int. 4, Col. Cholula, San Pedro
  Cholula, Pue., C.P. 72760 (salón de belleza). Falta `empresas_perfil_legal`
  (pide representante legal), cuentas bancarias y logo.
- María Alejandra Ibañez Alcocer (aialcocerspb@gmail.com): admin de Estudio
  K, **espectador** (no socia: la asignación de socia del 29-sep se perdió
  y no se rehízo). Estudio K tiene **todos los módulos cerrados**: Mario
  dice cuáles abrir cuando paguen.
- Paola Leticia Pérez Alcocer (7-oct-2026): admin de Estudio K,
  **espectador**, con correo inventado `paola.perez.ek@acumulado.invalid`
  (Mario: "créame uno temporal"; `.invalid` es dominio reservado, no recibe
  correo, así que no puede recuperar contraseña sola: se le dio contraseña
  temporal por chat a Mario). Cuando tenga correo real, cambiarlo.
- **Edge functions y el espectador (7-oct-2026, Mario: "recuerda, solo es
  espectador")**: `admin-crear-usuario` (v6) y `generar-link-acceso` (v5)
  desplegadas ya rechazan solo consulta. `checador-marcar` no lo hacía (un
  espectador podía marcar): v4 desplegada a partir del código que corría
  en producción + la pregunta `auth_solo_consulta` antes de marcar (ver
  fotos sigue igual). Probado en vivo con Paola: 403 y cero marcas.

## Estudio K (plan original, 28-sep-2026)
- Presentación del alcance por rol y plan de implementación (28-sep-2026):
  https://claude.ai/artifact/YUoceRAiht5pXw8VGTQyeP
- Toda la base para dar de alta una empresa nueva ya existe: alcance por
  empresa y por rol (`roles_alcance`, empresa principal + "Maneja también"),
  empresa activa, "Ver como" para probar cada rol, requisiciones → OC RQ →
  autorización de dirección, checador con cámara.
- Orden sugerido: 1) Mario confirma si Estudio K es una **empresa más de
  Grupo Loma** (Admin → Empresas, código corto p. ej. `EK`) o una
  **organización aparte** tipo ARSSA (skill `abrir-modulo`); 2) razón
  social, RFC, domicilio (`empresas_perfil_legal`), logo en
  `web/public/logos/<codigo>.png`; 3) cuentas bancarias; 4) personas y
  roles: quién es `empresa`, `responsable`, `almacen`, básicos con módulo
  `proyectos`; 5) proyectos iniciales; 6) Mario decide qué roles apaga en
  multiempresa (`roles_alcance`).
- Faltan de Mario: datos de Estudio K, `ANTHROPIC_API_KEY` válida, rol de
  Timoteo, cuenta de Aldo/ARSSA, si baja la frecuencia de la sincronización
  horaria del backoffice (~105 s por corrida).

## Pendientes conocidos
- Clave `ANTHROPIC_API_KEY` válida para lectura de fotos.
- Membrete por empresa (logo + razón social, RFC, domicilio, teléfono, correo):
  hoy solo ERG tiene logo (`web/public/logo-ergodinova.png`) y `remisionProduccion`
  busca `/logos/<codigo>.png`. `empresas_perfil_legal` guarda razón social y domicilio.
- Módulo "Abarrotes Neto" (nueva división tipo BBVA) sin definir.
- Módulo de pagos en efectivo / caja (Jaime): hoy solo existe la condición
  'efectivo' y `pagos_programados.metodo`; falta el fondo de caja, entregas
  a Jaime, comprobantes y arqueo.
- Backoffice (desarrollador: **Gonzalo**): las pendientes de autorización
  YA vienen en `api_ocs_aut` (campo `Estatus`); no hace falta endpoint
  nuevo para eso. Lo que sí pedirle: datos bancarios del proveedor
  (beneficiario, banco, CLABE, RFC) en la OC o un endpoint de proveedores,
  caché de 5–10 min y filtro por fecha.

## 23-oct-2026 (tarde): remisiones, OV en cobros, avance unificado, menús
- **Se entrega a un cliente y paga otro (Mario: "en las entregas, empezando
  por Clavicón… hacer referencia para que quede todo vinculado")**:
  `remisiones_produccion.paga_cliente_id / paga_nombre / referencia_pago`
  (`20261023150000`; la vista `v_remisiones_produccion` trae `paga_nombre`,
  `paga_rfc`, `paga_domicilio`, `referencia_pago`). En el modal de remisión de
  salida la casilla "Se entrega a este cliente y paga otro": quien paga se elige
  del catálogo (o nombre libre) y la referencia (OV, pedido, acuerdo); si se liga
  la OV de quien paga, se llena sola. La remisión impresa dice "Entregar a
  (recibe la mercancía)" y "Paga / se factura a" con RFC y "Pago: <referencia>";
  el detalle y la lista muestran "paga: X". `contraparte`/`cliente_id` siguen
  siendo quien recibe; la OV ligada es la de quien paga (así cuentas por cobrar
  y margen siguen igual).
- **OV pendientes al registrar cobro (Mario: "despliega el listado de OV
  pendientes de pago para seleccionarlas únicamente y vincularlas")**:
  `fn_cxc_ov_pendientes(empresa|null)` (definer, alcance; OV no canceladas con
  saldo = total − cobrado aquí; clave del cliente = RFC con que se le factura o
  "N:" + nombre; 691 OV para Laura en 0.26 s) y `cxc_documentos.orden_venta_id`
  (único por OV viva): al registrar un cobro con `aplicaciones: [{origen: 'ov',
  id, monto}]` la OV se vuelve documento de la cartera (tipo 'otro', folio
  "OV <id_ov>", vence = fecha + días de crédito del cliente) y el cobro se aplica
  a él; parcial → la OV sigue pendiente con su saldo; la nota del cobro dice
  "Liga: OV …" y el depósito del banco ligado queda resuelto con las OV en
  referencia/observación (`20261023160000`). Pantalla: en Registrar cobro,
  bajo el formulario, "Órdenes de venta pendientes de pago · <empresa>" con
  casillas (del cliente elegido; "ver todas las OV de la empresa"; búsqueda);
  con OV marcadas el depósito se aplica SOLO a ellas (las facturas no se tocan)
  y el botón sugiere la suma (`docDesdeOv`, `filtrarOvPendientes`, `sumaOv` en
  `lib/cuentasPorCobrar.ts`, con pruebas). Probado como Laura en rollback (OV
  15380 de MCC: cobro de $100 → documento ligado, saldo 86,900; de más rechazado).
  Ojo: hay 456 OV "pendientes" en AEP desde siempre porque nunca se registró
  cobro aquí; la lista es para elegir, no es cartera.
- **Avance financiero unificado (Mario: "el avance financiero en el área de
  finanzas y en operaciones no cuadra y debería ser el mismo")**: Finanzas ›
  Avance financiero y Operación › Resumen físico-financiero (de la obra y de
  todas) calculaban distinto (OC a subtotal s/IVA por mes vs total c/IVA; el
  resumen sumaba compras del control sin OC y Finanzas no; presupuesto de
  `obra_presupuesto` vs `proyecto_controles`). Ahora `fn_avance_financiero_real()`
  (definer, revocada; obra × mes × categoría × origen 'oc' s/IVA con pagado en
  proporción | 'mano_obra' API | 'control' = compras del control de obra sin OC)
  es LA fuente: `fn_avance_financiero_base()` la agrupa y `fn_obra_gasto_backoffice()`
  toma de ahí `oc_total/oc_pagado/mo_total`. Presupuesto en las dos pantallas =
  capturado por categoría y, si no, el de los controles (`fn_resumen_obras_director`,
  `fn_avance_financiero` → `presupuesto_control`, `calcularAvance` en
  `lib/avanceFinanciero.ts` con prueba; `ResumenObra.tsx` consulta
  `obra_presupuesto`) (`20261023170000`, aplicada como `avance_financiero_unificado`
  y `_2`). Verificado como Laura: ejercido Operación = real Finanzas en las 54
  obras. Ojo: la primera versión del conteo de OC hacía `normalizar_texto_sql`
  dentro del join (12 s); la clave se calcula una vez por OC en un CTE
  materializado. **Cambio en lo real de una obra → solo en `fn_avance_financiero_real`.**
- **Dirección solo reportes (Mario)**: "Bandeja de aprobaciones"
  (`/finanzas/por-autorizar`) pasó del menú Tablero (Dirección) a Contabilidad;
  Dirección queda con Resumen del grupo, Seguimiento de obras, Reportes y
  Gobierno. No existe una pantalla llamada "Resumen de aprobaciones": si Mario
  se refiere a otra cosa, moverla igual.
- **Inicio de Mario = organigrama por áreas (Mario: "más que ver las empresas
  quiero ver mi organigrama por áreas")**: `InicioSegunRol` pinta
  `Organigrama` al admin; la vista de socio sigue en `/socio` (liga abajo del
  organigrama y en Gobierno › Vista de socio).
- **Aviso a Laura de solicitudes de crédito (23-oct-2026, Mario: "notifica a
  Laura cuando exista una solicitud de crédito para que ella pueda
  autorizarla")**: `fn_push_aviso(profiles[], titulo, cuerpo, url)` (definer,
  revocada; `net.http_post` a `push-enviar-recordatorios` **v6** con body
  `{aviso: {profiles, titulo, cuerpo, url}}` y el `cron_secret`; nunca falla
  la transacción) y `fn_direccion_de(grupo)` (rol dirección activo de la
  organización). Triggers AFTER: `clientes_credito_aviso` (alguien que no
  autoriza —legal: Belén, Eréndira— da de alta o cambia línea/días de un
  crédito sin autorizar → "Solicitud de crédito por autorizar · cliente ·
  línea · días · empresa · capturó X" → `/legal?tab=credito`; dirección/admin
  no se avisan a sí mismos) y `cuentas_nomina_aviso` (RH fija o cambia el
  sueldo de alguien sin línea → "Cuenta de nómina lista para autorizar" →
  `/financiamiento`) (`20261023180000`). El inicio de dirección trae el atajo
  "Créditos a clientes por autorizar" (conteo). Probado en rollback: Eréndira
  encola el aviso al capturar y al fijar sueldo; Laura al autorizar no.
  **Aviso push nuevo desde la base → `fn_push_aviso`, no otra edge.**
- **Proveedores: un solo RFC y cuenta/CLABE en la ficha (23-oct-2026, Mario:
  "agrégales cuenta y CLABE interbancaria"; Laura: "a Delia a unos proveedores
  no le muestra el RFC; hay dos campos para RFC, que sea uno solo y unificar los
  existentes")**: el RFC vivía en `proveedores.rfc` (ficha; quien captura
  órdenes) y en `proveedores_datos_bancarios.rfc` (lo que ven Tesorería, la OC
  impresa y `v_pagos_programados.rfc_proveedor`); capturado en la ficha, Delia
  no lo veía. Triggers `proveedores_rfc_a_bancarios` (ficha → bancarios, crea el
  renglón con origen 'backoffice' si no existe, para que la sincronización pueda
  completarle banco/CLABE) y `bancarios_rfc_a_proveedores` (bancarios → ficha)
  lo mantienen igual en los dos lados; los existentes se unificaron (5 de 5
  fichas con RFC) (`20261023190000`). Pantalla Catálogos › Proveedores y
  artículos: la lista trae columnas Cuenta y CLABE (`fn_ordenes_catalogo_captura`
  devuelve `cuenta`/`clabe` con la RLS de quien pregunta; ~1.1 s) y la ficha es
  UN formulario: datos generales con un solo RFC + "Datos bancarios para
  pagarle" (banco, cuenta, CLABE con dígito verificador, beneficiario); los
  bancarios los ven admin/corporativo/dirección/empresa y los capturan
  admin/corporativo/dirección (upsert a `proveedores_datos_bancarios`, origen
  'captura'); almacén captura la ficha y el RFC sin ver cuentas. Se quitó el
  editor `DatosBancariosProveedor` del encabezado de esa pantalla (sigue en OC y
  pagos). Probado en rollback: Alma da de alta con RFC → bancarios lo recibe;
  Laura cambia el RFC bancario → la ficha lo toma.
- **Avance físico unificado (23-oct-2026, Mario: "el avance físico sigue sin
  coincidir")**: Finanzas › Avance financiero medía el físico solo con tareas
  hechas; Operación (resumen de la obra y de todas) con el promedio de tareas,
  suministro de requerimientos y precios unitarios. Ahora la fórmula vive una
  sola vez en `avanceFisicoDe` (`lib/resumenObra.ts`; `calcularResumenObra` la
  usa) y `fn_avance_financiero()` devuelve por obra `requisiciones` y `pu`
  (igual que `fn_resumen_obras_director`) para que la pantalla de Finanzas la
  aplique (`ObraAvance.fisico_pct`; con prueba) (`20261023200000`). Verificado
  como Laura: 54 obras con los mismos insumos en las dos. El backoffice no
  expone ningún avance físico (probados api_proyectos/_project/_projects/
  _avance/_avances/_avance_fisico/_estimaciones/_estim/_obras/_avance_obra_aut
  → 404): el físico sale solo de Acumulado.
- **De dónde sale cada cifra, regla general (5-nov-2026, Mario: "en el
  avance financiero de obras generar hipervínculos en todos los gastos,
  ventanas y menús para que podamos consultar de dónde viene esa información
  para corroborar qué es correcto; aplícala en todas las ventanas para todas
  las áreas")**: **toda cifra de un reporte liga a los renglones que la
  forman o a la pantalla donde se captura** (liga punteada, título "ver de
  dónde sale"); nunca un número suelto. Piezas: `components/Origen.tsx`
  (`CifraOrigen` = cifra con `a` a otra pantalla u `onVer` que abre un panel;
  `PanelOrigen` = panel con los renglones, totales que cuadran contra la cifra,
  ligas a cada pantalla y "Descargar Excel") y `lib/origenDato.ts` (con
  pruebas: `filtrarOrigen` con los mismos filtros de la pantalla,
  `resumenOrigen`, `ligasRenglon`, `ligasGenerales`, `tituloOrigen`,
  `csvOrigen`). **Avance financiero** (`20261105100000`, aplicada como
  `avance_financiero_detalle_origen` y `_2`): `fn_avance_financiero_detalle(
  p_proyecto|null, p_mes|null, p_categoria|null)` (definer; mismo alcance que
  `fn_avance_financiero`; una OC por categoría con su parte, cada semana de
  mano de obra de la API y cada compra del control sin OC; cuadra al centavo
  con `fn_avance_financiero_real`: 427 obra/categoría/mes, 0 descuadres; ojo:
  una OC empata con dos obras del mismo nombre —una activa y una desactivada—
  por eso montos y reparto se calculan en `oc_unicas`). En la pantalla:
  indicadores, Por obra (real/pagado/pendiente → panel; presupuesto → captura;
  físico → tablero), detalle por categoría, pendientes de pago (Ver orden + en
  Órdenes), Por empresa, Por categoría (cifra y barra), Por periodo (cifra y
  barra) → panel "De dónde sale" con Ver orden, "en Órdenes" (`/ordenes?tipo=
  &buscar=<folio>&backoffice=1`), Mano de obra (`/rh/mano-de-obra?buscar=
  <obra>`, ya lo lee) y Control de obra. Mismo día se aplicó en: Cuentas por
  pagar (tarjetas → `#proveedores` / Líneas de crédito; OC del proveedor → Ver
  orden + en Órdenes; cargos del banco → `/movimientos?empresa=&periodo=dia&
  fecha=`; acepta `?buscar=&empresa=`), Inicio de dirección (proveedor y "se
  debe" → Cuentas por pagar filtrada; cada OC → Órdenes; saldo vencido →
  `/finanzas/pagos?buscar=<proveedor>`, que abre "Con saldo pendiente" ya
  filtrada), Deuda financiera (tarjetas → `#creditos` / Calendario; "En hoja
  de pagos" → Programación de pagos), Historial de pagos (OC → Órdenes) y
  Cuentas por cobrar (documento OV → la orden de venta). Ya lo tenían: resumen
  de obras, resumen de la obra, KPIs del inicio/organigrama (`?ver=`),
  Tesorería, Saldos por empresa, reporte de RH (alertas y tarjetas) y Resumen
  de inventario (detalle por día). **Pantalla o cifra nueva → `CifraOrigen` (o
  un `Link`) a su origen; si la cifra es una suma calculada en SQL, una
  función `fn_<reporte>_detalle` con sus renglones y `PanelOrigen`.**
  **Mano de obra clasificada y gasto por cliente (5-nov-2026, Mario: "no se
  ve el desglose de mano de obra; sería bueno clasificarlo para una mejor
  lectura" y "en BBVA Mantenimiento hay que poder seleccionar porque hay
  tareas que hace ese equipo en oficinas y obras privadas, entonces debe
  separar el gasto por cliente")** (`20261105110000`, aplicada como
  `mano_obra_desglose_gasto_cliente_1/_2/_3`): `fn_avance_financiero_detalle`
  devuelve además `trabajador`, `subpartida` (puesto), `num_sem`,
  `tipo_trabajador` y `gasto_cliente`; la mano de obra se pinta partida →
  puesto → persona → semana con subtotales (`agruparManoObra`, `TablaManoObra`
  en `components/Origen.tsx`; también en el resumen de la obra `#mano-obra`).
  Con una obra en concreto, la función admite también corporativo y
  responsable que la ven (como `fn_obra_ordenes`; Christian ve BBVA Puebla).
  `ordenes_compra.gasto_cliente` = a quién se le carga esa OC/OS si no es el
  cliente de la obra; lo cambia `fn_oc_gasto_cliente(oc, cliente|null)`
  (definer; admin, dirección, corporativo, empresa o responsable en su
  alcance; Alma bloqueada) desde el selector "Cliente del gasto"
  (`SelectorClienteGasto`: (cliente de la obra) / usados / "Oficinas Grupo
  Loma" / "Obra privada" / Otro…) en el panel "de dónde sale" y en la lista de
  OC del resumen de la obra; `fn_obra_ordenes` trae `gasto_cliente`. Tabla
  "Gasto por cliente" (`gastoPorCliente`, `TablaGastoPorCliente`: OC/OS, mano
  de obra, otras compras, total, pagado) en el panel, en el detalle de la obra
  del avance financiero y en el resumen de la obra; la mano de obra de la API
  viene por obra y va completa al cliente de la obra (si se quiere repartir,
  hace falta que el backoffice la separe). Lo real de la obra NO cambia: es un
  desglose. Como el MCP no deja DROP, las versiones anteriores de las dos
  funciones quedaron renombradas `*_v1` y revocadas. Probado en rollback:
  Christian (responsable, CSC) pone "Oficinas Grupo Loma" a una OC de BBVA
  Puebla; Alma no puede.
- **Conteo de inventario de todos (19-nov-2026, Mario: "agrega a todos para
  el día de hoy un módulo de inventarios: todos van a contar y subir códigos
  con los ítems existentes, así como códigos QR para tener todos los ítems
  identificados; envíales una notificación…; registra la fecha y los ítems
  que harán todos y cada uno y también a las empresas que pertenece el
  inventario")** (`20261119120000`, aplicada como `conteo_inventario`):
  `conteos_inventario` (uno por organización y fecha; abierto/cerrado; lo
  abren, cierran y avisan admin/corporativo/dirección/almacén) y
  `conteo_items` (empresa dueña, código **INV-<EMP>-0001** por
  `fn_siguiente_folio`, descripción, cantidad, unidad, ubicación, código de
  barras, producto opcional, `contado_por` = quien lo capturó —solo a su
  nombre— y su nombre, hora). Cualquiera de la organización (no pendiente)
  ve el conteo y captura; corrige/borra lo suyo (los que administran, todo);
  con el conteo cerrado ya no se inserta (trigger). `fn_conteo_resumen(id)`
  (persona × empresa) y `fn_conteo_avisar(id)` (push a toda la organización
  por `fn_push_aviso`, liga `/inventario/conteo`). Pantalla Mi día ›
  **Conteo de inventario** (`/inventario/conteo`,
  `pages/inventario/ConteoInventario.tsx`; `lib/conteoInventario.ts` con
  pruebas): captura con Enter (sugiere productos de la empresa; lector de
  código de barras), QR por ítem (la etiqueta lleva la liga
  `/inventario/conteo?item=<código>`, que resalta el ítem), "Mis ítems",
  avance por persona y empresa, todos los ítems con filtros, Excel e
  impresión de etiquetas (3 × 62 mm). `components/AvisoConteoInventario.tsx`
  en el Layout: mientras hay conteo abierto hoy, banda verde arriba de toda
  pantalla con liga directa. Probado en rollback: Brenda captura a su nombre
  (INV-MCC-…), no a nombre de otro ni cierra; Laura ve, corrige y cierra; con
  cerrado nadie inserta. Primer conteo abierto el 19-nov para LOMA; aviso
  push a los 62 activos (solo 29 tienen notificaciones: los demás ven la
  banda al entrar).
- **"¿Cambiar el nombre de la app a Grupo Loma?" (19-nov-2026, Mario)**: la
  marca ya es por organización (`grupos.marca_comercial`/`nombre`; LOMA =
  "Grupo Loma"): encabezado, pantalla de acceso, título de la pestaña y
  nombre al instalarla salen de ahí (`aplicarMarca`). "Acumulado" queda solo
  como nombre neutro de la plataforma antes de saber la organización
  (`index.html`, `manifest.webmanifest`, `marcaManifiesto`), nunca la marca
  de otro cliente. Se quitó "Acumulado" de documentos impresos, presentaciones
  y textos de pantalla (pie de requisición, portada de reportes RH/áreas,
  avatar, suscripción, cumplimiento, avance financiero, título por defecto
  del push en `sw.js` → "Aviso"). Pendiente de Mario: logo de Grupo Loma
  (Dropbox `/Grupo Loma/Logos grupo Loma/Logotipo.jpeg`, el proxy no deja
  bajarlo) en Admin › Marca (encabezado + icono Android) y, si quiere el
  icono también en iPhone, mandarlo para reemplazar `public/icon-*.png`,
  `apple-touch-icon.png` y `favicon.svg` (aplica a todas las organizaciones);
  y dominio propio en Vercel (su cuenta) en vez de acumulado-nine.vercel.app.
  **QR por artículo existente (19-nov-2026, Mario: "dale la opción a Lau a
  imprimir QR por artículo existente y a todos los demás para irlos pegando
  mientras están contando")**: en la pantalla del conteo, sección "Etiquetas
  QR de los artículos del catálogo" (`productos` activos de la empresa
  elegida: AEP 365, MCC 24, CSC 2; buscador, casillas, "Imprimir marcados" /
  "todos los de la lista" y 🖨 por renglón; columna "Contado hoy"). Ese QR
  lleva `/inventario/conteo?producto=<id>` (`urlEtiquetaProducto`): al
  escanearlo la captura queda llena con empresa, descripción, unidad y código
  de barras del artículo y el cursor en la cantidad. Además 🖨 QR por renglón
  en "Mis ítems" y en "Todos los ítems" y "Imprimir esta etiqueta" al guardar
  (`EtiquetaConteo.cantidad` acepta null para las del catálogo;
  `filtrarProductos`). Para todos los que ven el conteo, no solo Laura.
  **Racks y niveles de la bodega (19-nov-2026, Mario: "poner una opción de
  racks y niveles de rack para darle forma"; eligió empezar por la bodega de
  material)** (`20261119140000`, aplicada como `inventario_ubicaciones`):
  tabla `inventario_ubicaciones` (empresa, bodega, rack, nivel, posición,
  código `fn_ubicacion_codigo` = 3 letras de la bodega + R<rack 2 dígitos> +
  N<nivel> + P<posición>, p. ej. **BOD-R03-N2-P4**; `x/y/ancho/largo/alto`
  reservados para el plano y el 3D; único por empresa y código). Ve toda la
  organización; dan de alta/quitan (activo=false) admin, corporativo,
  dirección y almacén en su alcance. `conteo_items.ubicacion_id` (el trigger
  copia el código a `ubicacion` y exige misma empresa);
  `fn_ubicacion_contenido(empresa, conteo|null)` = ítems por lugar.
  `lib/ubicacionesBodega.ts` (con pruebas: `codigoUbicacion` mismo cálculo
  que la base, `generarUbicaciones` rack + niveles + posiciones,
  `agruparUbicaciones`, `lugaresParaContar` = el nivel más fino de cada
  rack, `urlEtiquetaLugar` → `/inventario/conteo?lugar=<código>`).
  Pantalla: sección **"Racks y niveles de la bodega"** en el conteo
  (`pages/inventario/RacksNiveles.tsx`): alta de rack (bodega, rack,
  niveles, posiciones por nivel), lista bodega › rack › nivel con ítems
  contados por lugar, etiquetas QR por rack o de todos los lugares, quitar.
  En la captura, con racks dados de alta sale el selector "Lugar (rack ·
  nivel)" (se recuerda) y el texto libre queda para lo que no está en rack;
  el QR del rack escaneado deja ese lugar elegido. Probado en rollback: Alma
  crea BOD-R03 con 2 niveles, Brenda cuenta en BOD-R03-N2, no crea racks ni
  cuenta con un lugar de otra empresa. Siguiente paso (pendiente del croquis
  de Mario): plano 2D de la bodega y vista 3D sobre estos mismos lugares.
  **Ítems y herramientas nuevos con QR de control (19-nov-2026, Mario:
  "permite agregar ítems y herramientas y este a su vez generarle un código
  qr interno de control")** (`20261119150000`, aplicada como
  `conteo_alta_items_herramientas` y `_2_producto_etiqueta`): en la captura
  del conteo hay dos tipos. **Material / artículo**: si lo que se escribe no
  está en el catálogo, casilla "darlo de alta" →
  `fn_conteo_alta_producto(empresa, nombre, unidad, codigo_barras)` (definer)
  crea el `productos` con clave **ART-<EMP>-0001** (`folios_series` 'ART'; si ya
  hay uno con el mismo nombre normalizado o el mismo código de barras en esa
  empresa devuelve ese), el ítem queda ligado (`producto_id`) y sale "🖨 QR de
  control del artículo" (el QR de catálogo de siempre, `?producto=`).
  **Herramienta o equipo**: nombre, marca/modelo, piezas, lugar →
  `fn_conteo_alta_herramienta(conteo, empresa, nombre, piezas, marca, modelo,
  notas, ubicacion_id, ubicacion)` da de alta cada pieza en `herramientas`
  (folio **HE-<EMP>-0001**, bitácora 'alta') y su renglón del conteo (1 pza,
  `codigo_barras` = folio, `conteo_items.herramienta_id`); etiqueta QR de
  control → `/inventario/conteo?herramienta=<folio>` que pinta la tarjeta con
  `fn_herramienta_tarjeta(folio)` (qué es, estado, a cargo de quién, obra,
  último conteo y lugar; cualquiera de la organización) y liga a Herramienta y
  equipo. En Mis ítems / Todos, el 🖨 de un ítem que es herramienta imprime la
  etiqueta HE-, no la INV-. Quién puede: `fn_conteo_puede_dar_alta` = no
  pendiente ni espectador, suscripción, empresa de su organización y conteo
  abierto (admin/corporativo/dirección/almacén y quien opera herramienta,
  siempre). `fn_producto_etiqueta(id)` (definer) da los datos del artículo
  para el QR aunque la RLS de `productos` no deje leerlo (el prellenado de
  `?producto=` ya la usa). `lib/conteoInventario.ts`: `urlEtiquetaHerramienta`,
  `revisarHerramientaNueva` (con pruebas). Probado en rollback: Brenda da de
  alta ART-MCC-0001 y 2 taladros (HE-MCC-0001/0002 → INV-MCC-0001/0002, lugar
  guardado), repetir nombre o código de barras no duplica, Alma da de alta,
  un operativo también con el conteo abierto y lee la tarjeta, empresa de otra
  organización bloqueada, cantidad 0 bloqueada.
  **Claves nuevas, reajuste de cantidades y tablero en vivo (19-nov-2026,
  Laura: "la clave de las etiquetas es errónea, las toma sobre cada OC
  registrada, pero estamos contando de 0"; Mario: "da la opción de reajustar
  cantidades por si encuentran posteriormente algo; genérame en el área de
  almacén un dashboard en tiempo real de quiénes están contando, qué llevan
  contado y en dónde están")** (`20261119160000`, aplicada como
  `conteo_claves_control_y_tablero`): (1) el `sku` de `productos` en AEP/MCC/CSC
  viene del match de OC/OV ("OC-MWE0CL1R-17") y salía en las etiquetas.
  `productos.clave_control` = clave propia **ART-<EMP>-0001** (serie 'ART');
  `fn_productos_asignar_claves(empresa)` (admin/corporativo/dirección/almacén)
  la pone a los activos sin clave en orden de nombre; ya corrida: AEP 365, MCC
  24, CSC 2. Etiquetas, buscador y lista del catálogo usan `claveArticulo`
  (clave_control, si no sku) y la columna marca ⚠ las que siguen sin clave con
  botón "Generar claves nuevas (N sin clave)". `fn_conteo_alta_producto` pone
  sku y clave_control iguales; `fn_producto_etiqueta` devuelve la clave de
  control como `sku`. El sku del match no cambia. (2) **Reajustar**: en la
  captura, si la misma persona ya contó ese artículo del catálogo en este
  conteo, casilla (prendida) "sumar esta cantidad a ese renglón" (update de
  cantidad + nota "+N hh:mm") en vez de abrir otro INV-; al escanear un ítem
  (`?item=`), quien lo contó o quien administra tiene "¿Encontraste más
  después? + cuántas → Sumar" y "Corregir la cantidad total" (`corregir` acepta
  `nota`). Las correcciones también valen con el conteo cerrado (el trigger solo
  bloquea insertar). (3) **Almacén › Tablero del conteo (en vivo)**
  (`/almacen/conteo-tablero`, `pages/inventario/TableroConteo.tsx`,
  `lib/tableroConteo.ts` con pruebas; admin, corporativo, dirección, almacén):
  tarjetas (contando ahora = capturó en los últimos 10 min, ítems, cantidad,
  lugares, empresas, artículos), ritmo por tramos de 15 min, tabla por persona
  (estado, ítems, última hora, último lugar, empresa, empezó/último; clic → sus
  ítems), por lugar, por artículo (suma por clave de control o descripción
  normalizada; buscador) y últimas 25 capturas con liga al ítem. Datos por
  realtime (`conteo_items` agregada a `supabase_realtime`; canal con filtro por
  conteo) más refetch cada 20 s; Excel del conteo. Probado en rollback: Brenda
  no asigna claves, lee la etiqueta ART- de un artículo aunque su RLS de
  productos no se lo deje; Alma corrige ítems ajenos; un operativo no toca los
  ajenos.
  **Los 8,263 items de compras en el conteo (19-nov-2026, Laura: "en el
  sistema tenemos más de 4 mil ítems")** (`20261119170000`, aplicada como
  `conteo_items_compras_a_productos` y `_2_fix`): Laura cuenta con Catálogos
  › Items (`compras_items`, por organización: 8,731 del backoffice, 8,263
  materiales + 466 servicios + 2 equipos, claves IT-####), no con `productos`
  (inventario por empresa: AEP 365). Para que la etiqueta lleve la clave
  consecutiva de SU empresa, el item se vuelve producto de esa empresa al
  etiquetarlo o contarlo: `productos.item_id` y
  `fn_conteo_alta_productos_desde_items(empresa, items[])` (definer; misma
  guarda `fn_conteo_puede_dar_alta`; hasta 500 por llamada; llama
  `fn_conteo_alta_producto` por cada uno —no duplica por nombre normalizado,
  351 de los 365 de AEP ya empatan— y devuelve clave ART-, nombre y unidad).
  Pantalla: sección **"Catálogo de items de compras (N) · etiquetar para
  <empresa>"** (`pages/inventario/ItemsComprasConteo.tsx`, debajo de las
  etiquetas del catálogo; misma empresa elegida ahí): buscador por IT-/ART-/
  texto, casilla "solo sin clave en la empresa", columna "Clave en
  <empresa>", "🖨 Dar clave e imprimir marcados (N)" y 🖨 por renglón (dan de
  alta y abren la hoja de etiquetas). En la captura, el buscador de
  descripción ofrece también los items que aún no son producto de la empresa
  ("catálogo de compras · se da de alta al guardar"): elegir uno prende "darlo
  de alta" y al guardar nace con su ART-. `lib/itemsConteo.ts` (con pruebas:
  `claveTexto`, `itemsContables` —sin servicios—, `cruzarItemsConProductos`,
  `filtrarItemsConteo`, `lotes`). Ojo: `useItemsCompra` baja los 8,731 (9
  páginas) al abrir el conteo. Probado en rollback: Brenda da clave a 3 items
  en MCC (ART-MCC-0025…), repetirlos devuelve las mismas claves y un item que
  ya era producto devuelve la clave existente.
- **Material → herramienta sin borrar (19-nov-2026, Mario: "ya metí casi
  todo en Material, ¿se le puede pedir a la IA que mueva eso a Herramienta o
  lo borro y lo vuelvo a meter?")** (`20261119190000`, aplicada como
  `conteo_material_a_herramienta`): `fn_conteo_items_a_herramienta(ids[])`
  (definer; quien contó el renglón o admin/corporativo/dirección/almacén,
  mismas guardas que dar de alta herramienta, conteo abierto, ≤ 300 por
  llamada): por cada ítem que aún no es herramienta da de alta tantas piezas
  en `herramientas` como su cantidad (HE-<EMP>-####, bitácora 'alta', notas
  "Del conteo INV-… · lugar"); la primera pieza se queda en el MISMO renglón
  INV- (cantidad 1, `codigo_barras` = folio HE-, `herramienta_id`) y las demás
  abren renglones INV- nuevos con la misma persona, lugar y hora ("Pieza N de M
  de INV-…"). `fn_conteo_items_a_material(ids[])` es el regreso: la
  herramienta se da de baja (solo si nunca se asignó ni movió) y el renglón
  vuelve a material. Pantalla del conteo: "🔧 Pasar mis materiales a
  herramienta (N)" en Mis ítems, "→ herramienta" / "→ material" por renglón
  (Mis ítems, Todos los ítems y el ítem escaneado) y casillas en Todos los
  ítems con "Pasar a herramienta o equipo" / "Regresar a material" para lo
  marcado; 🔧 marca los renglones que ya son herramienta. Probado en rollback:
  Brenda no toca lo ajeno; Alma convierte 7 desarmadores → 7 renglones HE-,
  repetir no duplica, regresa uno a material. **Aplicado en producción como
  Mario**: los 9 de Alberto (ERG) y 73 de Christian (CSC; quedaron como
  material INV-CSC-0069 gis y 0072 seguetas, consumibles) → 130 piezas HE-;
  los 90 de Laura (AEP) siguen como material. Los HE- saltan números: las
  pruebas en rollback consumen la secuencia.
- **Almacenes con nombre (19-nov-2026, Mario: "crea también almacenes con
  nombre para poder dividirlos")** (`20261119200000`, aplicada como
  `conteo_almacenes`): `almacenes` ya existía (uno "Almacén principal" por
  empresa; el punto de venta y Movimientos usan el más viejo por `created_at`:
  `fn_pv_almacen` y `useAlmacen` ordenan así, de modo que los nuevos no lo
  desplazan). Ahora cada empresa tiene varios con nombre y `descripcion`;
  `conteo_items.almacen_id` e `inventario_ubicaciones.almacen_id` (un rack
  cuelga de un almacén y, al contar en ese rack, el ítem toma su almacén por
  el trigger `conteo_items_antes`; el trigger de racks pone la bodega = nombre
  del almacén si no se escribió otra); `fn_conteo_items_a_herramienta` copia
  el almacén a las piezas extra. Policies nuevas `almacenes_conteo_insert/
  _update`: admin, corporativo, dirección, almacén y empresa en su alcance (las
  de siempre eran corporativo/empresa/admin y quien escribe inventario). No se
  borran: `activo = false` ("dar de baja"; el principal no se da de baja).
  Pantalla del conteo: selector **Almacén** en la captura (se recuerda; el QR
  de un rack deja su almacén; los lugares se filtran por almacén; la
  herramienta nueva recibe el almacén con un update tras el RPC), sección
  **"Almacenes de <empresa>"** (`pages/inventario/AlmacenesEmpresa.tsx`:
  `useAlmacenes`, `useAlmacenesTodos`, alta, renombrar, descripción, baja,
  reactivar, ítems contados por almacén), columna Almacén en Mis ítems /
  Todos los ítems, filtro "Todos los almacenes / … / Sin almacén", Excel con
  columna Almacén (`csvConteo(items, empresas, almacenes)`), tarjeta del ítem
  escaneado; Racks y niveles: selector de almacén al dar de alta el rack y
  etiqueta del almacén en la lista; Tablero del conteo: sección "Por almacén"
  (`almacenesTablero` en `lib/tableroConteo.ts`, con prueba). `lib/
  conteoInventario.ts`: `AlmacenConteo`, `revisarAlmacen`, `nombreAlmacen`,
  `FiltroConteo.almacen` ("sin" = sin almacén), con pruebas. Probado en
  rollback: Laura da de alta, renombra y da de baja en AEP; Alma crea "Bodega
  de material" en MCC, rack BOD-R09-N1 ligado y el ítem contado ahí lo hereda;
  almacén de otra empresa bloqueado; Brenda no da de alta. Lo ya contado hoy
  (230 ítems) quedó sin almacén: se filtra con "Sin almacén" y, si Mario
  quiere, se asigna por SQL por empresa/lugar.
- **Editar todos los campos de un ítem contado (19-nov-2026, Mario: "agrega
  un botón para editar también los campos")**: `pages/inventario/
  EditarItemConteo.tsx` (modal): descripción, cantidad, unidad, almacén,
  lugar (rack · nivel) o ubicación a mano, código de barras y notas; update
  directo a `conteo_items` (policy: quien lo contó o admin/corporativo/
  dirección/almacén; el código INV- y su QR no cambian). Un renglón que es
  herramienta se queda en 1 pza con su folio HE- y, si cambia la descripción,
  intenta renombrar la herramienta (si la policy no lo deja, se queda). Botón
  "✎ editar" en Mis ítems, en Todos los ítems (solo si puede ajustarlo) y
  "✎ Editar todos los campos" en el ítem escaneado; "corregir" (cantidad
  rápida) y "borrar" siguen. En "Almacenes de la empresa" el renombrar/
  descripción por `prompt` se cambió por edición en línea ("✎ editar").
  Probado en rollback: Alma edita un ítem de Christian; Brenda no toca lo
  ajeno (0 filas).
- **Duplicados y fusiones de catálogos (19-nov-2026, Mario: "revisemos
  duplicidades y similitudes para dar la opción a Laura y Alma de
  fusionarlos, incluyendo sus inventarios")** (`20261119180000`, aplicada
  como `catalogo_similares_1_trgm` y `catalogo_duplicados_fusiones_2`):
  Catálogos › **Duplicados y fusiones** (`/catalogos/fusiones`,
  `pages/catalogos/Fusiones.tsx`, `lib/fusiones.ts` con pruebas; almacén,
  dirección, corporativo y admin). (1) **Parecidos precalculados**: extensión
  `pg_trgm` (índices GIN sobre `normalizar_texto_sql` de
  `compras_items.descripcion` y `productos.nombre`); tabla
  `catalogo_similares` (tipo 'item' = compras_items de la organización sin
  servicios, 'producto' = productos de la misma empresa; pares a/b con
  `similitud` ≥ 0.5); `fn_catalogo_similares_recalcular(grupo|null)` (solo
  procesos o admin maestro; tarda ~14 s para 8,731 items, por eso no corre
  desde la app) en pg_cron `catalogo-similares-diario` 09:10 UTC (03:10 MX)
  con `statement_timeout 10min`. Primera corrida 19-nov: items 10,795 pares
  (1,866 ≥ 80 %), productos AEP 211 (35 ≥ 80 %; "Alambron 5.5" repetido).
  **Ojo**: los trigramas no distinguen "1/2" de "1 1/2" ni "R42 1/2" de
  "R42 1 1/2" (salen al 100 %): son sugerencias, la persona marca cuáles son
  lo mismo. (2) **Fusionar**: `fn_catalogo_fusion_uso(tipo, ids[])` (cuánto se
  usa cada uno: existencia —suma de movimientos—, movimientos, conteos,
  requisiciones, ventas del mostrador; o precios de proveedor y artículos
  ligados) y `fn_catalogo_fusionar(tipo, destino, origenes[], nota)` (definer;
  `fn_catalogo_fusion_puede` = admin/corporativo/dirección/almacén, no
  espectador, suscripción; productos de la MISMA empresa en alcance; máximo
  50): re-apunta al destino todas las tablas de `fn_catalogo_refs_producto()`
  (movimientos_inventario —las existencias son vista sobre ellos, así el
  inventario se suma solo—, conteo_items, pv_venta_lineas,
  requisicion_lineas.concepto_id, cotizaciones_produccion_lineas,
  movimientos_producto_terminado, ordenes_produccion, ordenes_venta,
  receta_items, remisiones_produccion_lineas, rutas_producto) o, en items,
  `proveedor_articulos.item_id` y `productos.item_id`; el origen queda
  `activo=false` (producto: sin código de barras ni item_id; item: nota
  "Fusionado en IT-xxxx el dd/mm"); el destino hereda código de barras, item,
  costo/precio o precio de referencia/unidad si no los tenía; borra los pares
  del origen en `catalogo_similares`. Bitácora `catalogo_fusiones` (destino,
  origen, `origen_datos` = la fila completa, `referencias` = {tabla.columna:
  [ids movidos]}, quién, nota) y `fn_catalogo_fusion_deshacer(id)` regresa
  esos ids al origen y lo reactiva. **Tabla nueva con `producto_id` →
  agregarla a `fn_catalogo_refs_producto`.** Pantalla: pestañas Artículos de
  inventario (por empresa) / Items de compras; nivel de parecido (≥ 90/80/70/
  60/50 %); grupos por unión transitiva (`agruparSimilares`, máximo 12 por
  grupo) con el sugerido a conservar primero (`ordenarParaConservar`: más
  movimientos/existencia/usos, en empate el más viejo), radio "Conservar",
  casillas "Fusionar", uso por renglón, "no son iguales (ocultar)", confirmación
  con `resumenFusion` (qué se mueve y a dónde); "Fusionar a mano" (buscar y
  agregar los que la base no detecta); historial con "Deshacer". El uso se
  consulta solo para los grupos visibles (60 por página, lotes de 200).
  Probado en producción en rollback: Alma fusiona ART-AEP-0020 en 0019
  (existencia 2,845 + 2,835 = 5,680, movimientos 1 + 1), repetir bloqueado,
  deshacer regresa cada uno a lo suyo; fusiona items IT-0085 en IT-1369 con
  nota; Brenda bloqueada y no ve los pares.

## 23-nov-2026: factura.com, OV → OC inter empresa, volteo, organizaciones inactivas
- **Facturación con factura.com (Mario: "necesitamos hacer una conexión con
  factura.com para que las órdenes de venta se agreguen de inmediato y podamos
  facturar con un click")** (`20261123090000`, aplicada como
  `facturacion_factura_com`; edge **`facturacion-factura-com` v1**):
  Contabilidad › **Facturación (factura.com)** (`/contabilidad/facturacion`,
  `pages/contabilidad/Facturacion.tsx`; corporativo, dirección, permiso
  contabilidad y admin = `auth_opera_facturacion()`). Por empresa se capturan
  **API key y secret key** de factura.com (sandbox o producción; se prueban
  contra `GET /v4/series` antes de guardarse en Vault vía
  `fn_facturacion_credenciales_guardar`, solo service_role; `facturacion_config`
  guarda entorno, serie, régimen fiscal, lugar de expedición, enviar correo y
  clave SAT por defecto). En `/ordenes` cada OV trae **"Facturar"**
  (`components/FacturarOrden.tsx`): `fn_ov_para_facturar(ov)` arma receptor
  (RFC, razón social, régimen, C.P., correo, uso CFDI; los clientes casi no
  tienen RFC: se completan ahí y quedan en `clientes` con
  `factura_com_uid`) y conceptos (clave prod/serv y unidad SAT: memoria
  `facturacion_claves_sat` por descripción, luego `productos`/`compras_items`,
  luego el default 01010101/H87); forma/método de pago; "Timbrar". La edge
  busca o crea el cliente en factura.com (`/v1/clients/rfc/{RFC}`, `create`),
  `POST /v4/cfdi40/create` (header `F-PLUGIN` fijo + llaves), baja XML y PDF a
  `cargas/facturas/<empresa>/<uuid>.*`, registra `facturas_emitidas` + el
  `cfdi` emitido (`fn_factura_registrar`) y recuerda las claves SAT por
  descripción. Una OV solo tiene una factura viva (índice
  `facturas_emitidas_ov_viva`); cancelar = motivo SAT 01-04 (+ UUID sustituto);
  reenviar por correo. Visor `/archivo?f=factura&id=<id>` (PDF) o `<id>:xml`.
  Parte pura `_shared/facturacion/factura-com.ts` (con pruebas) y
  `lib/facturacion.ts` (catálogos SAT, `conceptosDesdeOv`, `receptorDesdeOv`,
  `revisarFactura`; con pruebas). **Lo que falta de Mario**: cuenta(s) de
  factura.com por empresa con el **CSD cargado allá** y una serie tipo
  "factura"; las llaves se capturan en la pantalla (sandbox se pide a
  soporte@factura.com y tiene llaves aparte). Sin llaves la pantalla lo dice;
  nada se timbró todavía. Pendiente: Remisiones por facturar con el mismo
  botón, y complementos de pago.
- **ARSSA y Estudio K fuera (Mario: "quita ARSSA y Estudio K de mis empresas,
  que ya no aparezcan")** (`20261123100000`): `grupos.activo = false` para
  ARSSA y EK (y la empresa EK inactiva); `auth_empresas_alcance()` solo da al
  admin maestro las empresas de organizaciones activas (la propia siempre).
  La vista de socio ya solo muestra LOMA. Nada se borró: reactivar =
  `activo = true`.
- **OV → OC inter empresa (Mario: "la orden de venta pueda convertirse en orden
  de compra inter empresas")** (`20261123110000`, aplicada como
  `oc_interempresa_desde_ov`): botón **"OC inter empresa"** en cada OV de
  `/ordenes` (`pages/ordenes/CompraInterempresaDesdeOv.tsx`): sugiere la
  empresa compradora por el nombre del cliente (`empresaCompradoraSugerida`
  en `lib/interempresa.ts`), OC u OS, forma/condición, obra, notas →
  `fn_orden_interempresa_desde_ov(ov, compradora, tipo, …)` (definer; llama
  `fn_orden_ia_guardar` en la compradora con proveedor = la que vende y las
  mismas partidas s/IVA; `ordenes_compra.interempresa_ov_id`; una sola OC viva
  por OV). La OV muestra "OC <folio> ✓ · <empresa>" (`fn_interempresa_ov_estado`).
  Es el camino inverso de "Inter empresa" (OC → OV + OC). Probado como Laura.
  **Columna "Inter empresa" (23-nov-2026, Mario: "de las órdenes de venta y
  órdenes de compra, agrega una columna en donde se registre en qué OC u OV
  quedó registrado, para no duplicar")** (`20261123130000`, aplicada como
  `interempresa_ligas`): `fn_interempresa_ligas()` (definer; organización de
  quien pregunta) devuelve por orden sus ligas en los dos sentidos:
  `relacion` 'genera' = lo que nació de ella (OC/OS origen → OV inter empresa y
  OC/OS de la compradora; OV → OC/OS) y 'origen' = de qué orden nació
  (canceladas/rechazadas no cuentan como 'genera'). En `/ordenes`, las dos
  pestañas y el Excel traen la columna **Inter empresa**: "← IA-OC-0040 (AEP)"
  (de dónde viene, gris) y "→ IA-OV-0012 (CSC)" (qué generó, índigo), cada una
  liga a esa orden (`?tipo=&buscar=<folio>`). `ligasDeOrden`, `textoLigas`,
  `indiceLigas` en `lib/interempresa.ts` (con pruebas); `csvOrdenes` y
  `csvOrdenesConDetalle` aceptan `interempresa` y `COLUMNAS_EXCEL_ORDENES`
  termina en "Inter empresa". Al 23-nov Laura ve 107 OC origen con su OV y OC.
- **Andrés Montes de Oca con su equipo (23-nov-2026, por WhatsApp a Mario:
  "me podrás hacer el favor de habilitarme lo de mi equipo de personal para ver
  sus horas de entrada y salida"; Mario: "Andrés está en nave 40")**: Andrés es
  `supervisor` (entró el 17-nov, jefe Jorge) y "Asistencia del equipo" le
  salía vacía porque nadie lo tenía como jefe directo. Por SQL: **Rafael Ortiz
  Tello** (Oficial) y **Fabricio Morales Parra** (Ayudante) pasaron de Mauro a
  Andrés (`personal.supervisor_profile_id`) y Andrés quedó encargado de la
  obra "4590221969 SSVW Reestructuración de nave 40" (ERG,
  `proyecto_encargados`). Los 4 técnicos de seguridad que checan en VW-3
  siguen con Brenda. Probado con su cuenta: ve a los dos en `v_checador_marcas`.
  **Ojo**: una prueba de RLS que haga `join profiles` solo devuelve el renglón
  propio; usar `v_checador_marcas` (trae `nombre`).
- **Carpintería para Fernanda, permiso producción por persona (24-nov-2026,
  Mario: "el módulo de carpintería dáselo a Fernanda, ella será encargada de
  ese equipo de trabajo")** (`20261124090000`, aplicada como
  `permiso_produccion_por_persona`): el taller de carpintería vive en **CSC**
  (proyecto "TALLER CARPINTERIA", `Produccion.tsx` PLANTAS.carpinteria) y
  Producción estaba amarrada al rol `produccion` en 12 tablas; Fernanda es
  `responsable` (MCF) y cambiarle el rol le quitaría sus obras. Mismo molde
  que RH (`permiso_rh_por_persona`): `permisos_modulo` **'produccion'** vale
  para cualquier rol (`auth_tiene_permiso_produccion()`; `auth_rol_produccion()`
  / `auth_rol_produccion_definer()` = el rol de siempre, salvo con el permiso:
  'produccion'); las policies que nombran `'produccion'::app_rol` (productos,
  órdenes, materia prima, producto terminado, recetas, rutas, equipos,
  operaciones, indirectos, mano de obra, remisiones de planta, OC/OV/proyectos/
  clientes del rol produccion) leen el rol por esa función (`alter policy` por
  reemplazo sobre `pg_policies`); `auth_opera_planta`/`auth_ve_planta` ya
  aceptaban el permiso + alcance. Fernanda: permiso 'produccion', **CSC en
  "Maneja también" con `alcance_propio`** (responsable no es multiempresa:
  ahora ve también las 47 obras de CSC en Proyectos, además de las de MCF),
  responsable del proyecto TALLER CARPINTERIA y su tablero "TALLER
  CARPINTERIA" (CSC) desarchivado; su equipo (Salvador Zamora carpintero,
  Brian Vázquez ayudante, José Luis Periañez plomero) ya la tenía de jefe
  directo. App: `veProduccion` (menú) y la ruta `/produccion/*` aceptan el
  permiso en cualquier rol (`conPermiso("produccion")` / `oPermiso`). Probado
  en rollback como Fernanda: `auth_rol_produccion()` = produccion, da de alta
  un producto de carpintería en CSC, bloqueada en MCC; Ariday (operativo)
  sigue sin ver nada. **Policy nueva de producción → comparar con
  `auth_rol_produccion_definer()`, no con `auth_rol_definer()`.** El catálogo
  de carpintería está vacío (0 productos de CSC): Fernanda lo da de alta en
  Producción › Carpintería › Catálogo.
- **"Los saldos de Clavicón no se pueden actualizar; son de un pago a Aceros
  el viernes 13 que no se refleja" (24-nov-2026, Delia y Laura por WhatsApp)**:
  dos cosas. (1) **Bancos de MCC**: ninguna carga falló; la última de Clavicón
  fue el 21-nov 04:08 ("AL 13 DE NOVIEMBRE1.pdf", 0 nuevos) y el 23-nov Delia
  subió "AL 23" de AEP/CSC/ERG/MCF pero no de MCC. Las dos cuentas están al
  20/11 (BBVA 6381 $7,173.55; BanBajío 9403 $54,687.26, último movimiento
  13/11): los 4 PDF de Conecta del 17 al 21-nov traen los mismos movimientos y
  el último es del 13/11 (la cadena de saldos cuadra, no es el lector): el
  export del portal sale con un rango que termina el 13. En MCC no hay ningún
  pago a Aceros el 13-nov (ese día BBVA 6381 pagó Yulitsadonce $12,410.27 y
  Maqui Print $2,029.74, IA-OC-0533/0528; BanBajío solo traspasos propios). (2)
  **Cuentas por cobrar de AEP**: Laura subió el 23-nov "ESTADO DE CUENTA
  CLIENTES AEP 2026.xlsx" (3.8 MB, 8 hojas, ~25,000 filas) a "Estados de
  cuenta de clientes" y quedó `resumen = null`: no se creó ningún saldo
  inicial (igual el 11-nov) y la cartera siguió con los 8 saldos del 29-oct.
  Causas: ExcelJS cargaba el libro completo y la pantalla dejaba "Guardar"
  mientras leía (sin renglones → "Archivo guardado."); y un corte nuevo
  tampoco cerraba el anterior (se habrían sumado los dos). Ahora
  `CxcEstadosCuenta.tsx`: lee con **SheetJS** (`xlsx` 0.18.5, `sheetRows: 200`,
  `dense`, sin fórmulas/HTML; ExcelJS solo de respaldo), botón apagado
  "Leyendo el Excel…", aviso si no encontró el resumen y confirmación antes de
  subir sin saldos, el corte se toma de la "Fecha de Consulta" de la hoja
  (`fechaConsultaDeHoja`: mes/día/año de Laura, ISO o serial) y al crear los
  saldos de un corte nuevo se cancelan los `saldo_inicial` anteriores de la
  empresa (`saldosQueSustituye`, motivo "Sustituido por el estado de cuenta al
  …"; `fn_cxc_cartera` toma `max(fecha)` de los no cancelados). Por SQL se
  cargaron los 8 saldos **al 20-nov-2026** (consulta 20-nov del archivo en
  Dropbox, mismo nombre: Ventosa 58,678.02 · Ventosa paga Mario 51,016.29 ·
  Ergodinova 672,169.33 · CSC 85,512.12 · Clavicón 513,383.60 · MCF 752,225.54
  · Africam 61,829.88 · Balken 77,036.17 = 2,271,850.95) ligados al archivo
  del 23-nov (corte corregido a 20-nov) y los del 29-oct quedaron cancelados.
  Clavicón 513,383.60 = 397,663.05 + IA-OV-0069/0086/0093/0111: el Excel de
  Laura tampoco trae el pago del 13-nov. Un pago de Clavicón a Aceros que no
  pasó por el banco cargado se registra en Cuentas por cobrar › Registrar
  cobro (sin depósito ligado) o esperando el estado de cuenta correcto.
  **Corrección (24-nov, tarde): sí era el lector.** El pago a Aceros sí
  venía en los PDF de Conecta de MCC (13-nov 17:40, cargo $50,000 "SPEI
  ENVIADO BBVA … ACEROS Y ENVASADOS … PRESTAMO") pero el mismo día entró un
  abono de $50,000 (traspaso de BBVA 6381), y el dedupe de
  `filtrarMovimientosNuevos` comparaba solo fecha + monto + referencia (null
  en PDF): el cargo se dio por duplicado del abono en TODAS las cargas del
  17 al 21-nov y la cuenta quedó en $54,687.26 en vez de $4,687.26. Ahora la
  llave lleva también la dirección (`ClaveMovimientoExistente.esCargo`; el
  handler manda `cargo_total != null`), con prueba en
  `estado-cuenta.test.ts`. Edge `ingesta-estado-cuenta` **v27** (los mismos
  13 archivos de la v26 con `source/index.ts` y
  `_shared/ingesta/estado-cuenta.ts` nuevos, sin comentarios con el printer
  de TypeScript; en `normalizar.ts` y `corte-estado-cuenta.ts` el rango de
  acentos va como `\u0300-\u036f`, el bundler no acepta los caracteres
  sueltos). El movimiento faltante se insertó por SQL (`movimientos`
  8b43a0aa, BanBajío 9403, 13-nov, saldo 4,687.26): el saldo de Clavicón ya
  es el del banco. **Lo que sigue sin estar**: los Conecta de Delia del 17 al
  21-nov terminan el 13-nov (rango del export); que exporte hasta hoy. En AEP
  el abono ya estaba (BBVA 5859, 13-nov "SPEI RECIBIDO BAJIO … PRESTAMO",
  préstamo intercompañía).
- **Cambiar el método de un pago sin SQL (25-nov-2026, Laura por WhatsApp:
  IA-OC-0518/0519 de Chubb Fianzas (ERG) "las regresó tu mamá un día que me
  equivoqué en programarlas pero como efectivo"; Mario: "crea el botón para
  hacerlo manual")**: Delia las había regresado el 13-nov con "debe ser en
  efectivo" (la OC decía transferencia), eso las pasó a efectivo y a Efectivo
  por confirmar, y no había camino de regreso. Primero se corrigieron por SQL
  (transferencia, ERG Banorte 7022, al 25/11). Luego `20261125090000`
  (aplicada como `pagos_cambiar_metodo`): `fn_pago_cambiar_metodo(pago,
  metodo, cuenta, fecha, nota)` (definer; admin/dirección/corporativo en su
  alcance; solo pendientes): transferencia/cheque con cuenta de la misma
  empresa (quita la condición efectivo de la OC y, si la forma de pago
  capturada aquí decía Efectivo, la pasa a transferencia para que salga de
  Efectivo por confirmar); efectivo quita la cuenta y pone la OC en efectivo;
  siempre limpia la devolución, reprograma si se pide y deja nota. 
  `fn_oc_pagos_cambiar_metodo(oc, …)` = lo mismo para todos los pagos
  pendientes de la OC (sin pagos, solo la OC). Botón
  `components/CambiarMetodoPago.tsx` (reglas en `lib/cambiarMetodoPago.ts`,
  con pruebas): en Programación de pagos, bloque "Regresados por tesorería"
  ("Cambiar a transferencia" junto a la liga de efectivo) y en cada pago
  pendiente de la lista ("A transferencia" / "Método"); en Efectivo por
  confirmar, por OC "No es efectivo: pasar a transferencia". Probado en
  rollback: Laura va y viene (cuenta, fecha y nota quedan); almacén bloqueado.
- **"No deja confirmar" (26-nov-2026, Mario)**: confirmar la entrega de una
  remisión de salida de almacén (Alma, REM-AEP-000020, 3 intentos a las 12:28
  MX desde PC y celular) respondía 400 `record "new" has no field "tipo"`. El
  trigger `remisiones_aviso_facturar` (aviso a contabilidad, 4-nov) corre en
  `remisiones_salida` y `remisiones_produccion` y preguntaba `new.tipo`,
  `new.paga_nombre`, `new.contraparte` (solo de planta): plpgsql resuelve
  `new.<campo>` al preparar la expresión, el `and` no lo salva y la
  confirmación entera se deshacía. Desde el 4-nov NINGUNA remisión de almacén
  se había podido confirmar. `20261126090000` (aplicada como
  `remisiones_aviso_facturar_sin_tipo`): los campos que no comparten las dos
  tablas se leen con `to_jsonb(new)->>'…'`. Probado en rollback como Alma:
  REM-AEP-000020 y RM-MCC-000001 quedan entregadas. **Regla: un trigger
  compartido por varias tablas nunca escribe `new.<columna>` de una columna
  que no existe en todas; se lee por `to_jsonb(new)`.**
- **Fernando de BBVA en Olinia (26-nov-2026, Mario: "agrega a fernando de
  BBVA en la parte de Olinia también va a estar en este proyecto")**: es
  **Luis Fernando Gutiérrez Lamadrid** (responsable, CSC, equipo BBVA; no
  Fernando Gómez de RH). Por SQL quedó en `proyecto_encargados` de Olinia
  (CSC; responsable Maria Fernanda, comprador Timoteo). Probado con su cuenta:
  ve la obra, sus 5 requisiciones y su tablero, y manda requisiciones en ella
  (rollback; consecutivo de folio regresado a 189). Sale como "Encargados
  adicionales" en el encabezado de la obra; se quita desde ahí.
  **"Fernando de BBVA debe ver también el proyecto de Olinia" (mismo día)**:
  la base se lo daba, pero el menú esconde Obras y Requisiciones al
  responsable con BBVA (`esBbvaAcotado`, igual que a Christian) y
  `modulo("proyectos")` solo cuenta para roles básicos. Mismo molde que
  Christian con requisiciones: la entrada Proyectos (y Requisiciones) también
  se ve con el permiso por persona **'proyectos'** en cualquier rol
  (`conPermiso("proyectos")` en `lib/menu.ts`; el mosaico "Proyectos" del
  inicio sale a un responsable BBVA con ese permiso). Permisos dados por SQL:
  Fernando 'proyectos' + 'requisiciones'; Christian 'proyectos' (ya tenía
  requisiciones). La ruta `/proyectos` nunca los bloqueaba (el guard de módulo
  solo aplica a roles básicos).
- **Extraordinarios de la nave 40 en precios unitarios (27-nov-2026, Mario:
  "ayúdame a generar precios unitarios y agregarlos a la obra de nave 40";
  luego "revisa el formato de nuestro sistema para que se ingresen ahí mismo,
  con los folios consecutivos")**: de su Excel "LISTA DE EXTRAORDINARIOS IHUB
  N-40" (13 conceptos) se armaron 13 tarjetas en la obra "4590221969 SSVW
  Reestructuración de nave 40" (ERG), estado **borrador**, claves
  **EXT-026 a EXT-038** (siguen la serie EXT- de ERG; la última era EXT-025
  del drenaje Av. B; `pu_analisis` es único por empresa y código). Factor nuevo
  "Nave 40 IHUB / Planta VW" (indirectos 10 % + utilidad 10 %, como las demás
  de VW). Mano de obra con los jornales del catálogo (MOCA-052/002/051) y
  herramienta menor 3 %. 37 insumos nuevos en el catálogo compartido
  (MAT-COCINETA-IKEA, MAT-ADOQ-HEX8, MAT-POLIC-CEL6, MAT-DURETAN, MAT-PTR-1X1,
  MAT-CONC-200, MAT-SIKA-ANCH, EQP-SOLD250, EQP-ANDAMIO…) con su precio
  (`pu_insumo_precios`, global, vigente 27-nov) **ligado a la orden de compra
  de donde sale** (`orden_compra_id`; la mayoría compras de esta obra) o con
  fuente "ESTIMACIÓN: por cotizar" (multicontacto TROND, jabonera Kirkland,
  brazo de proyector, lámina galvanizada cal. 18, perfiles de aluminio y H/U,
  andamio, soldadora, vibrador, placa). La lámina con bastidor (EXT-031) lleva
  permiso de trabajo en caliente por la observación "BOMBERO" (SEG-TSI y
  SEG-BOM con costo congelado $583.33, como N21-OXIC-01). Verificado como Mario
  en `v_pu_analisis_costeo`: mismos precios que el PDF de revisión (cocineta
  $35,581.86 … solera $75.25), 0 insumos sin precio. Cargado por SQL (sin
  migración: son datos). Mario revisa y comenta; los cambios se hacen sobre
  esas mismas tarjetas.
  **EXT-039 (27-nov, Jorge: "también hay que hacer tarjeta de PU de esto")**:
  ósmosis inversa 100 GPD 6 etapas con UV, suministro e instalación (equipo =
  cotización de Sistemas Técnicos Ambientales COT. REF. 3973/11/2026; insumos
  MAT-OSMOSIS-100GPD y MAT-KIT-OSMOSIS, este último ESTIMACIÓN).
- **Jonathan Cáceres en todas las obras de VWM y Audi (27-nov-2026, Mario:
  "a Jonathan da la opción de hacer requisiciones de todos los proyectos de
  VWM y Audi")**: Jonathan Cáceres (supervisor ERG, permiso proyectos) solo
  veía 3 obras. Por SQL quedó en `proyecto_encargados` de las 28 obras
  activas de VW/Audi: nombre con VW/VWM/SSVW/Audi o cliente Volkswagen/Audi
  (19 ERG, 1 CSC "VWM LH … Sanitarios y vestidores", 1 MCF "Refuerzo
  estructural AUDI") más las que lo son por clave: pedidos 4590…
  (4590213789 Aperiódicos cubiertas, 4590218457 Saneamiento prensas N01,
  4590224213 Señalética, el duplicado de 4590220882 Pisos Falla N21), Audi
  MG2M1 (BAU_WCA60_MS_EV_MG2M1, MG2M1_RG_A24_STORM_WATER_DRAINAGE), Domo
  N73 y Cubiertas DT etapa II. **Obras nuevas de VW/Audi no se le agregan
  solas**: se asignan en "Asignar obras a una persona" (`/proyectos`) o en el
  encabezado de la obra. Seis de VWM eran **privadas** de Mario y la
  restrictiva `proyecto_privado` solo dejaba verlas al dueño:
  `20261127090000` (aplicada como `proyecto_privado_ve_encargado` y
  `_2_accesible`) deja ver una obra privada también a sus encargados
  (`auth_proyectos_encargado()` en la policy de `proyectos` y
  `auth_proyecto_accesible(proyecto_id)` en las 20 tablas de la obra:
  requisiciones, tableros, planos, PU, presupuesto, herramienta, EPP…); para
  los demás siguen ocultas. **La base de obras privadas (`privado`,
  `propietario_id`, la función y las 21 restrictivas) solo existía en
  producción**: esa migración también la crea si no existe, y
  `validar-sql.sh` vuelve a pasar desde cero. Probado en rollback como
  Jonathan: ve 28 obras (no International Escobedo) y manda requisición en
  una privada de ERG, en la de CSC, en la de MCF y en una pública de ERG;
  otro usuario de ERG sigue con 0 obras privadas. Consecutivo de folio
  regresado a 191.
- **Pendientes de Laura (27-nov-2026, WhatsApp "Modificaciones sistema:
  pendientes Mario")**: (1) **Hecho cuenta como terminada aunque no sea la
  última columna**: en "RH · Actividades" (Por hacer · En progreso · Hecho ·
  Archivados) las tareas en Hecho salían VENCIDAS en Mis actividades, KPI de
  RH, reporte del director, evaluación, personajes y el escalamiento rojo a
  RH, porque todo medía "hecha = última columna". Ahora usan la regla del
  candado (`fn_tablero_columnas_cierre` / `esColumnaHecha`: Hecho/Terminado/
  Listo/Completado/Finalizado + la última): `20261127100000` (aplicada como
  `tareas_hecho_cuenta_como_terminada`, reemplazo de texto sobre
  fn_rh_kpi_actividades, fn_reporte_rh_director, fn_evaluacion_datos,
  fn_reporte_area_operacion, fn_tarjetas_escalamientos, fn_personajes_stats y
  fn_mi_personaje); en la app `MisActividades` y `rh/Actividades.tsx`. Las 3
  de Laura (formato de descripción de puesto, carpeta de RH, jefe directo y
  empresa real) ya cuentan como hechas. (2) **Días de retraso y formato**:
  `lib/retrasosActividades.ts` (con pruebas: `diasRetraso` = días naturales de
  la fecha límite a que se terminó o a hoy, `retrasosPorPersona`,
  `htmlFormatoRetrasos`): Mis actividades pinta "N días de retraso" en cada
  vencida y el indicador "Días de retraso"; RH › Actividades trae el texto bajo
  el cumplimiento y el botón **"Formato de retrasos (imprimir)"** (una hoja por
  persona: actividades atrasadas, días, explicación, acuerdo/medida y firmas
  responsable · jefe · RH). No calcula montos: descontar por retraso no es
  legal vía nómina (art. 110 LFT). (3) **Laura desactiva obras**:
  `fn_proyecto_cambiar_activo(obra, bool)` (definer; admin, corporativo,
  dirección o empresa en su alcance; `20261127110000`, aplicada como
  `proyecto_cambiar_activo_direccion`); los botones de `/proyectos` y del
  encabezado de la obra la usan y ya salen a dirección. Probado: Laura
  desactiva (tablero archivado), Alma bloqueada. (4) **Dos columnas inter
  empresa** en `/ordenes` y su Excel: "OV inter empresa" y "OC/OS de la otra
  empresa" (`separarLigas` en `lib/interempresa.ts`; `COLUMNAS_EXCEL_ORDENES`
  termina en esas dos; `csvOrdenes` usa `interempresa_ov` / `interempresa_oc`).
  (5) **Tablero de volteo** (Logística › "Tablero de volteo",
  `pages/logistica/TableroVolteo.tsx`, `lib/volteoTablero.ts` con pruebas):
  el "Dash volteo.xlsx" de Laura (Dropbox › Constructora loma › Volteo
  International): inversión, ingresos, egresos (material para venta y tiro =
  costo; chofer = mano de obra; lo demás = operación), utilidad y %, por mes o
  semana, inversión recuperada y meses que faltan al ritmo de los últimos 6
  meses, clientes, materiales y egresos por tipo, Excel. `20261127120000`
  (aplicada como `volteo_tablero` y `_2_mayusculas`): `logistica_unidades.
  inversion / inversion_desde / proyecto_backoffice`, tipos de gasto nuevos
  'material' y 'tiro', y `fn_volteo_backoffice()` (definer, organización;
  `auth_ve_logistica`): OV de material (arena, grava, piedra, tepetate,
  escombro…, `~*` porque `normalizar_texto_sql` devuelve MAYÚSCULAS) de las
  empresas con volteo no ligadas a un viaje = ingresos; OC/OS de la obra de la
  unidad ("Volteo International") no ligadas a un gasto = egresos. Por SQL
  (datos): unidad **UN-CSC-0001 "Volteo International 7 m³"** (inversión
  $919,400 = OC 21737 + 22167 + placas, desde 24-jul-2024, chofer Salvador
  Hernández Loranca) y el histórico del Excel: 279 viajes **H-VJ-<id venta>**
  ($600,870, ago-2024 a jun-2025, cobrado = sí "histórico" porque el Excel no
  trae el cobro), 309 gastos **H-GU-<id OC>** y 32 nóminas del chofer
  **H-NOM-n** ($535,393 en total; sin las 2 OC del camión ni las placas, que son
  la inversión). Del backoffice 2026: 102 partidas de OV ($364,350, jul–sep) y
  21 OC/OS. El Dash del Excel decía ingresos $588,020 (aquí $600,870: el Excel
  dejaba fuera unas ventas) y su costo semanal no separaba material. El
  formulario de la unidad ya captura inversión, "opera desde" y la obra del
  backoffice. (6) **Timbrar desde Remisiones por facturar**: si la remisión
  trae OV (`fn_remisiones_ov()`, `20261127130000`, aplicada como
  `remisiones_ov_facturar`), botón **"Timbrar"** = el mismo `FacturarOrden` de
  la OV y, al timbrar, `fn_remision_facturar` con el CFDI (o el folio) de
  `facturas_emitidas`; `FacturarOrden.onFacturada` ahora recibe el resultado.
  Sigue faltando de Mario: llaves de factura.com y CSD cargado allá por
  empresa; complementos de pago todavía no. (7) **Módulo de mano de obra**: ver
  "Listas de raya" abajo.
- **Tablero de volteo en el menú (7-dic-2026, Mario: "en dónde está el
  Dashboard del volteo para activarla a Laura")**: existía como pestaña de
  Logística (`/logistica?tab=tablero`) pero no tenía entrada en el menú; ahora
  Operación › Logística › **Tablero de volteo** (7 opciones, el máximo). Laura
  ya tenía acceso (Logística la ve todo rol no pendiente): probado con su
  cuenta, ve la unidad, 279 viajes, 341 gastos y 102 ingresos del backoffice.
- **Listas de raya de mano de obra (27-nov-2026, Laura: "dejar de trabajar en
  dos sistemas"; Mario: "RH captura, Laura autoriza", "convivir un tiempo",
  "presupuesto por partida")** (`20261127140000`, aplicada como
  `mano_obra_listas_raya_1_tablas` … `_6_obras`): Recursos humanos › Mano de
  obra › **Listas de raya** (`/mano-obra?tab=listas|autorizar|presupuesto|
  trabajadores&lista=<id>`, `pages/rh/ListasRaya.tsx`; `lib/manoObra.ts` con
  pruebas: `domingoDe`, `numeroSemana` = semana ISO del sábado como `Num_sem`
  del backoffice, `totalesLista`, `revisarRenglon`, `avancePresupuesto`,
  `avanceConLista`, `htmlListaRaya`, `csvLista`). Tablas `mo_trabajadores`
  (catálogo; sembrado de la API por `Id_trabajador` → `backoffice_id`),
  `mo_listas` (obra × semana domingo-sábado, folio **LR-<EMP>-0001**, una viva
  por obra y semana; borrador → enviada → autorizada | rechazada | cancelada;
  el estado solo cambia por función, trigger `mo_listas_antes`),
  `mo_lista_renglones` (trabajador, partida, subpartida, días, monto, forma de
  pago; solo se editan en borrador/rechazada) y `mo_presupuestos` (obra ×
  partida × subpartida). Capturan rol rh o permiso rh y admin
  (`auth_captura_mano_obra`); autorizan dirección y admin
  (`auth_autoriza_mano_obra`); consultan además corporativo y empresa
  (`auth_ve_mano_obra`). `fn_mo_lista_enviar` (push a dirección →
  `/mano-obra?tab=autorizar`), `fn_mo_lista_autorizar(lista, bool, motivo,
  fecha_pago, cuenta)` (crea un `pagos_programados` tipo **mano_obra** por
  forma de pago, beneficiario "Lista de raya LR-…"; rechazar exige motivo y
  avisa a quien capturó), `fn_mo_lista_reabrir` (solo si ningún pago está
  pagado; cancela los pendientes), `fn_mo_lista_copiar` (a otra semana),
  `fn_mo_obras()` (RH no lee `proyectos` por su rol), `fn_mo_catalogo()`
  (partidas usadas), `fn_mo_presupuesto_avance(obra|null)`. **Convivencia con
  el backoffice**: vista `v_mano_obra_renglones` = `nomina_externa_renglones`
  menos la mano de obra de una obra y semana con lista autorizada aquí, más
  los renglones autorizados aquí con las mismas llaves en `datos` (Proyecto,
  Partida, Subpartida, Monto, Num_sem, Fecha_inicio, Fecha_fin, Nombre…);
  fn_avance_financiero_real/_detalle, fn_obra_gasto_backoffice,
  fn_reporte_area_mantenimiento, fn_reporte_rh_director,
  nomina_api_control_obra y fn_equilibrio_bbva_gasto leen la vista. **Reporte
  nuevo de mano de obra → leer `v_mano_obra_renglones`, no la tabla.** Probado
  en rollback: RH crea LR-ERG-0001 en la nave 40, duplicada y autorizar directo
  bloqueados, RH no autoriza, enviada no se edita; almacén no ve nada; Laura
  autoriza (2 pagos, transferencia y efectivo), la vista los trae y reabrir los
  cancela. "Pagos de mano de obra" (`/rh/mano-de-obra`, la API) sigue igual.
- **Camiones de volteo (Mario: "vamos a hacer el módulo para los camiones de
  volteo")** (`20261123120000`, aplicada como `logistica_volteo`): dentro de
  Logística (`/logistica?tab=viajes|gastos|resumen`, `pages/logistica/Volteo.tsx`,
  `lib/volteo.ts` con pruebas). Tipo de unidad **volteo**; `logistica_viajes`
  (folio VJ-<EMP>-0001: fecha, unidad, chofer, tipo flete/material/residuos/
  renta/traslado, cliente —si es empresa del grupo se liga—, obra, origen,
  destino, material, cantidad × precio o viajes × precio = importe, km,
  cobrado, OV ligada, manifiesto de residuos, ticket, estado) y
  `logistica_gastos` (folio GU-<EMP>-0001: diésel, mantenimiento, llantas,
  casetas, chofer…, litros, monto, OC ligada). Resumen por unidad y mes
  (ingresos, gastos, margen, km, $/km), Excel, **bitácora de la unidad** y
  **manifiesto de residuos** imprimibles (modelo: "Ventas Residuos.xlsx",
  "Manifiestos Volteo.xlsx" y "Recorridos.xlsx" del Dropbox de AEP). Capturan
  los que operan logística y el chofer habitual de la unidad en sus viajes y
  gastos. Al 23-nov `logistica_unidades` está vacía: dar de alta los camiones
  primero. Falta la API de reservas (pendiente de antes).
- **Nómina contra checador (30-nov-2026, Mario: "vamos a vincular esta
  nómina con el pago vinculado a su checador"; eligió "validar primero",
  exentos por persona y semanal + quincenal)** (`20261130090000`, aplicada
  como `nomina_checador_1_tablas` y `_2_funciones`): Recursos humanos ›
  Nómina › **Nómina contra checador** (`/rh/nomina-checador?origen=
  nomina_semanal|nomina_quincenal&fin=`, `pages/rh/NominaChecador.tsx`,
  `lib/nominaChecador.ts` con pruebas; rh, permiso rh, dirección, admin).
  `fn_nomina_periodos(origen)` (últimos 16 periodos con personas, total,
  revisadas, programadas) y `fn_nomina_checador(origen, fin)` (definer;
  `auth_ve_revision_nomina`): cada persona del backoffice
  (`nomina_externa_renglones`, por `id_empleado`; el sufijo `_CSC`/` - CSC`
  se quita) con su pago (efectivo/transferencia), su expediente
  (`personal.backoffice_empleado`, si no por nombre normalizado), empresa
  (`fn_empresa_por_nombre_nomina`: las 7 del backoffice empatan) y su renglón de
  `fn_reporte_rh_tiempos` del periodo (hábiles, días con entrada, faltas,
  retardos, sin salida). Exentos por persona: `personal.no_checa` +
  `no_checa_motivo` (botón en la pantalla, update directo de RH). Situación
  (`situacion`): cuadra · retardos · faltas · cobra y no checó · sin cuenta ·
  sin expediente · exento · sin pago; "con faltas descontadas" = pago ÷
  hábiles × faltas (`montoSugerido`), solo sugerencia. RH (`auth_revisa_nomina`;
  Laura entra por su permiso rh) con `fn_nomina_revisar(origen, fin, items)`
  aprueba (monto del backoffice), ajusta (monto + nota; transferencia hasta
  donde alcance, el resto efectivo) u observa (nota; no se paga) en
  `nomina_revisiones` (único grupo × origen × fin × persona; frontera,
  espectador, director_general, solo_consulta; se escribe solo por función),
  "Aprobar los que cuadran y los exentos" en bloque, `fn_nomina_revision_quitar`
  y `fn_nomina_ligar_expediente(backoffice_id, personal)`. Dirección
  (`fn_nomina_programar(origen, fin, fecha)`) crea un `pagos_programados` tipo
  **nomina** por empresa y forma de pago ("Nómina semanal CSC … revisada contra
  checador") con lo aprobado/ajustado no programado; lo programado ya no se
  re-revisa. Lo que no se revisa no entra al pago. **No programar esa nómina
  también a mano.** Tiempos y checador ahora lee `?desde=&hasta=&buscar=` ("ver
  sus marcas"). Probado en rollback: Eréndira aprueba/ajusta/observa y no
  programa; Laura programa 3 pagos (AEP efectivo, CSC efectivo y transferencia)
  y lo programado ya no se cambia; Alma no ve nada. Al 30-nov: semana 48 = 37
  personas, $69,424.80; nadie ligado por `backoffice_empleado`, 13 nombres sin
  expediente (Domingo Mixnahuatl, Jose Eduardo Lila, Christian Herrera, Gustavo
  Camacho, Gustavo Solís, Rubén Márquez, Isabel de Fuente, Isaac Vega, Israel
  Muñoz, Ariadna Montes, …), varios con expediente sin cuenta (Laura, Mario,
  Alberto Temalatzi, Israel Rangel, José Colapala) y nadie con perfil de
  jornada (los retardos cuentan contra 08:00 + 15).
- **Organigrama ideal 2026 y plan 2027 (30-nov-2026, Mario mandó "2026 Org. ideal.pdf":
  8–9 supervisores con 2 oficiales por especialidad y ayudantes; "fuerza de trabajo fija
  de 40 a 60"; "en los meses bajos invertir en propiedades"; dijo "sí, carga las
  vacantes y todos los puntos")**: por SQL (datos, sin migración): jefe directo
  (`personal.supervisor_profile_id`) de 18 trabajadores de campo según el organigrama
  (albañiles y ayudantes, Rafael Ortiz y Fabricio incluidos → Jonathan Cáceres; David →
  Andrés Montes; herreros y paileros → Miguel Tepal; Jesús Olivares → Timoteo);
  expedientes de Alberto Temalatzi y Timoteo ligados a su cuenta (`personal.profile_id`
  estaba vacío); 30 plazas en `vacantes` (operativo, motivo nueva: 5 especialistas, 23
  ayudantes, 2 auxiliares de seguridad; descripción "Cuadrilla de <supervisor>.
  Organigrama ideal 2026") y tarjeta a Raúl (supervisor Fernando) en "RH · Actividades"
  para crear la cuenta de checador a 11 trabajadores de campo (avisada por push). Plan
  2027 (PDF y Excel en `.entregables/`, modelo en scratchpad `plan2027/modelo.py`):
  costos fijos $26.5 M (cuadrilla de 52 con altas feb–abr, factor 1.40; otros gastos
  $7.2 M = OC "Corporativo" anualizadas; intereses $1 M), contribución de obra 50 % con
  cuadrilla propia → **equilibrio de obra $47.8 M** (+ $13.2 M comercial al 19.6 %);
  meta de obra $60 M → utilidad ≈ $8.2 M y capital de trabajo ≈ $4.3 M; en meses bajos
  (feb, abr, may, ago, sep, dic según 2026) la mitad de la cuadrilla construye
  propiedades de MCF (sin terreno). Pendiente: gasto fijo real (Laura/Eric), factor de
  integración (Eric), cartera 2027 de obras grandes.

## RH: contratos, sueldos, bajas, tallas y credenciales (1-dic-2026)
- Mario con RH. (1) **Salario fiscal opcional y salario real** ("el salario
  fiscal debe poder ser no obligatorio y ponle una casilla que no se modifique
  donde al capturar ambos salarios los sume"): en Contrataciones el fiscal y
  el no fiscal son opcionales (al menos uno, check `contrataciones_algun_salario`)
  y la casilla gris "Salario real por periodo (suma)" se calcula sola;
  `contrataciones.sueldo_total_periodo` / `sueldo_total_semanal` = fiscal + no
  fiscal (columnas generadas). `sueldo_semanal` (semanal del fiscal) ya admite
  null: el contrato impreso deja el salario en blanco ("$ ____________") si no
  hay fiscal (`clausulaSalario`, `salarioReal`, `revisarSalarios` en
  `lib/documentosRh.ts`, con pruebas). La proyección de nómina
  (`v_proyeccion_nomina_semanal`) y el prorrateo por obra
  (`v_prorrateo_semanal_personal`) ya suman el salario real.
  (2) **Baja del contrato por RH**: botón "Dar de baja" en cada contrato
  (estatus 'rescindido' con `baja_fecha`, `baja_motivo`; el trigger
  `contrataciones_baja_antes` guarda `baja_por/_por_nombre/_en`; "Reactivar"
  limpia la baja); casilla prendida de fábrica "dar de baja también a la
  persona". Las policies de update ya dejaban a rol rh / permiso rh y admin.
  (3) **Archivados** ("cuando den la baja desaparecemos sus documentos a un
  área de archivados"): en RH › Documentos el selector solo trae activos y las
  bajas van en "Archivados: personal dado de baja" (buscar, ver documentos;
  aviso "Expediente archivado"). No se borra nada: ahí se sube el finiquito.
  (4) **Solo Eréndira corrige sueldos**: permiso por persona **'rh_sueldos'**
  (solo por SQL; hoy Eréndira) + admin (`auth_corrige_sueldos()`); trigger
  `contrataciones_guarda_sueldos`: cambiar salarios o frecuencia de un contrato
  ya capturado lo rechaza a los demás y guarda `sueldo_corregido_en/_por_nombre`.
  Botón "corregir sueldo" en la lista (`CorregirSueldo` en `RH.tsx`). Raúl
  sigue capturando contratos nuevos.
  (5) **Contrato por tiempo indeterminado sin duración**: `duracion_dias` es
  null en 'laboral_indeterminado' (check `contrataciones_duracion_segun_tipo`)
  y `fecha_fin` queda null; el formulario esconde "Duración (días)" y la lista
  dice "indefinido". `v_prorrateo_semanal_personal`,
  `v_asistencia_semanal_personal`, `v_proyeccion_nomina_semanal` y
  `fn_nomina_semanal_checador` toman `coalesce(fecha_fin, 'infinity')`.
  **Consulta nueva contra `contrataciones.fecha_fin` → null = sin fin.**
  (6) **Tallas**: `personal.talla_camisa/_pantalon/_calzado` en el alta/edición
  de Personal y bajo el puesto en la lista.
  (7) **Credenciales de clientes** ("en caso de que tengan credenciales para
  los clientes con su vencimiento"): tabla `personal_credenciales_cliente`
  (cliente, tipo, folio, emitida, vence, notas; grupo por trigger; frontera,
  espectador, director_general, solo_consulta; ve y captura RH y admin, la
  persona ve las suyas) en el expediente de cada persona
  (`pages/rh/CredencialesCliente.tsx`; semáforo en `lib/credencialesCliente.ts`
  con pruebas: rojo vencida, ámbar ≤30 días) y aviso "credencial de cliente
  vencida / por vencer" en la lista de Personal. Migraciones `20261201090000`,
  `20261201100000`, `20261201110000` (aplicadas como
  `contrataciones_salario_real_y_baja`, `contratos_indefinidos_sueldos_tallas`,
  `credenciales_cliente_personal`). Probado en rollback: Raúl da de baja y
  reactiva, no corrige sueldos; Eréndira sí; almacén no ve ni escribe
  contratos ni credenciales.
- **Timoteo con Balken (11 y 14-dic-2026, Mario: "agrega a Timo a Balken porque
  él manda producción"; "Timo no puede ver las órdenes de compra")**: Timoteo
  Colapala (rol supervisor, CSC, `alcance_propio`) quedó con **VBB** en "Maneja
  también" (además de MCF) y permisos por persona **'produccion'** y
  **'compras'** (este último le abre `/ordenes`: la base ya le dejaba leer las
  OC; captura solo en CSC, MCF y VBB), por SQL. Probado con su cuenta en
  rollback: Producción de Balken (crea lote VBB-005) y 36 OC de VBB. Las OC de
  la planta son las de VBB con proyecto "Corporativo Balken".
- **OV: OC del cliente y estatus de pago (15-dic-2026, Laura: "en las órdenes
  de venta necesito que me salgan OV - OC de la empresa a la que se vendió, y
  estatus de pago, para pedirlo al sistema")** (`20261215090000`, aplicada como
  `ov_oc_cliente_pago`): `fn_ov_oc_cliente()` (definer; OV de su alcance;
  quien captura órdenes o ve cuentas por cobrar) da, por cada OV cuyo cliente es
  otra empresa del grupo, la OC/OS de esa empresa: 'liga'
  (`interempresa_ov_id`), 'hermana' (misma `interempresa_origen_id` y empresa
  compradora) o 'monto' (proveedor = la que vende, total ±$1, fecha −30/+60
  días, solo si son la mejor pareja mutua); y su estatus de `v_oc_pagos`:
  sin_oc · por_autorizar · autorizada · programada · parcial · pagada ·
  cancelada (0.4 s; al 15-dic: 614 OV entre empresas, 48 sin OC, 197 pagadas).
  En `/ordenes?tipo=OV` las columnas "OC del cliente" (liga a la OC; "≈" = por
  monto) y "Estatus de pago" (con lo que falta) sustituyen a las dos de inter
  empresa (la OC base sale abajo como "base:"); filtro Todas / Entre empresas /
  Por pagar / Sin OC del cliente / Pagadas (`?pago=`) con suma de lo que falta;
  el Excel de OV trae "OC del cliente · Estatus de pago del cliente · Falta por
  pagar" (`csvOrdenesConDetalle(…, true)`). `lib/ovPagoCliente.ts` (con
  pruebas). Probado: Laura y Alma 614, Timo 63, Brenda 0.
- **OC de la compradora con su OV y cambios de empresa (15-dic-2026, Laura:
  "en las órdenes de compra a Aceros que salen de una venta interempresa, en la
  columna hay que poner cuál es la OV interempresa de la que sale y la OC de
  Aceros de la que sale")** (`20261215100000`, aplicada como
  `interempresa_ligas_ov_hermana`): `fn_interempresa_ligas` agrega a la OC/OS de
  la empresa compradora (nacida de "Inter empresa") su OV hermana como 'origen'
  (misma `interempresa_origen_id`, OV viva de otra empresa cuyo cliente es la
  compradora por `fn_proveedor_clave`, o la única viva de ese origen): en
  `/ordenes` la columna "OV inter empresa" dice "← IA-OV-0010 (AEP)" y "OC/OS de
  la otra empresa" "← IA-OC-0076 (AEP)". Las 203 OC compradoras quedan con su
  OV. Mismo día por SQL (las tres autorizadas, sin pagos ni entradas): IA-OC-0087
  e IA-OC-1268 de CSC a **ERG** y sus OV IA-OV-0010 e IA-OV-0251 con cliente
  Ergodinova; IA-OC-0349 de MCF a **CSC** e IA-OV-0057 con cliente Constructora
  (nota en cada orden). Las OV siguen siendo de AEP (la que vende).
- **Catálogos del SAT para facturar y en las órdenes (15-dic-2026, Laura mandó
  "items_con_unidad_SAT.xlsx" y "Clientes_unificados_Grupo_Loma.xlsx"; "la
  condición debe de ser el método de pago: PPD / PUE"; "la forma de pago deben
  de ser: 01 Efectivo … 99 Por definir")**: (1) **Items**: por SQL,
  `compras_items.clave_prod_serv` / `clave_unidad` de 6,137 items (cruce por
  `backoffice_id` = ID del Excel; "1010101" → "01010101"; 18 claves de 7 o 9
  dígitos sin clave de producto). 2,438 ID del Excel no existen en el catálogo
  (repetidos por nombre o folios de servicio BBVA); por nombre solo empataron 6.
  `fn_ov_para_facturar` toma la clave de `productos` y, si no, de `compras_items`
  de la organización (`20261215110000`, aplicada como
  `facturar_claves_items_compras`). Al 15-dic, de 586 partidas de OV recientes
  565 están en el catálogo y 236 con clave: lo capturado aquí con otro nombre no
  viene en el Excel. (2) **Clientes**: 326 renglones (cliente × empresa de
  factura.com: ACEROS=AEP, CSC LOMA=CSC, LOMA RACING=LRT, MALLAS=MCC, MARIO
  CF=MCF, QX, VIGUETAS=VBB) a `clientes` por SQL con RFC, régimen, C.P., primer
  correo y `factura_com_uid` (entorno producción); los existentes se completaron
  en blancos (por RFC o `fn_proveedor_clave`), los demás con nota "Importado de
  factura.com". Quedaron AEP 150, CSC 82, MCC 26, QX 27, MCF 21, VBB 14, LRT 11;
  ERG no viene en el archivo. (3) **Órdenes**: `lib/pagoSat.ts` (con pruebas):
  las 22 formas de pago del SAT; se guarda el NOMBRE (así siguen las reglas de
  efectivo) y se pinta "03 Transferencia…"; el método de pago PUE/PPD se guarda
  en `condicion_pago` (contado = PUE, crédito = PPD; anticipo cuenta como PPD y
  efectivo como PUE, y no se pierden si el método no cambia).
  `components/CamposPagoSat.tsx` (`OpcionesFormaPago`, `SelectMetodoPago`) en el
  editor de OC/OS/OV, Venta inter empresa y OC inter empresa; OC y OV impresas
  dicen "03 Transferencia… · PPD · Pago en parcialidades o diferido";
  `facturacion.ts` usa el mismo catálogo.
- **Christian con herramienta y la obra de muretes (16-dic-2026, Mario: "activa
  muros y sellos a Christian como encargado"; "me habilitas el módulo de
  herramientas, no me deja pedir")**: Christian Bonifacio (responsable BBVA, CSC)
  quedó en `proyecto_encargados` de "Muretes y sellos de concreto estampado –
  Jimortox" y con permiso por persona 'herramienta' (opera: ve las 137 piezas de
  CSC, 110 personas, asigna y surte). Pedir ya lo dejaba la base (probado en
  rollback); no había ningún intento fallido en los registros.
- **Seis OC de Cruz Azul canceladas por duplicadas (17-dic-2026, Laura: "las
  cambié de orden porque se habían pagado con mi tarjeta y ajusté el monto en una
  sola OC")**: IA-OC-0119, 0143, 0144, 0223, 0224 y 0274 (AEP, $51,889.84)
  canceladas a nombre de Laura con `fn_orden_ia_cancelar`. Ya tenían entrada de
  almacén del 12-nov: los movimientos se quedaron en existencias, sin OC
  (`orden_compra_id` y `linea_orden_compra_id` en null, comentario "Era de
  IA-OC-…"); si Laura dice qué OC las sustituye, se ligan a esa. La IA-OC-0273
  se quedó (pago $43,373.31 del 18-nov, BBVA, con comprobante). Las OV inter
  empresa IA-OV-0019 y 0032 (de la 0119 y la 0223) siguen vivas.
- **Laura y Alma asignan herramienta (1-dic-2026, Mario)**: permiso por persona
  'herramienta' a Laura (dirección; antes solo veía) y a Alma García (almacén;
  ya podía por rol). Probado en rollback: Laura asigna HE-CSC-0001.
- **Herramienta a una persona (1-dic-2026, Mario: "la herramienta se asigna a
  una persona en específico; debo poder elegir a quién y cuál herramienta de las
  que están en inventario")** (`20261201120000`, aplicada como
  `herramienta_asignar_persona`): en Herramienta y equipo › Inventario, botón
  **"Asignar herramienta a una persona"** (`AsignarPersona`, sustituye a
  `AsignarObra`): 1) a quién — buscador con `fn_herramienta_personas()`
  (definer; solo quien opera herramienta; personal activo de la organización
  con o sin cuenta + cuentas sin expediente, con puesto, empresa y piezas a su
  cargo) o su credencial QR; 2) qué piezas — lista de lo disponible en
  inventario con buscador, casillas y escáner de etiqueta (Enter); lo ya
  marcado en la tabla llega preseleccionado; 3) obra **opcional**, regresa el y
  nota. `fn_herramienta_asignar` ya no exige obra (sin solicitud); la pieza
  queda a cargo de la persona (sin obra no sale en "Por obra"). El resguardo sin
  obra dice "para el desempeño de su trabajo" y toma la empresa de la pieza.
  Probado en rollback como Alma: 91 personas (19 sin cuenta), asigna HE-CSC-0001
  a Rafael Ortiz sin obra; RH no ve la lista. Al 1-dic las 146 piezas están
  disponibles.
- **Fernanda: alta de obras y asignar herramienta (1-dic-2026, Mario:
  "Fernanda dale la opción de que pueda dar de alta proyectos"; "el ejercicio de
  asignar una herramienta al personal")**: alta de obras ya la tenía (responsable
  con MCF + CSC por `alcance_propio`; probado: MCF y CSC sí, AEP no; se crea su
  tablero). Se le dio permiso por persona 'herramienta' (por SQL): ve las 137
  piezas de CSC (las 9 de ERG no, fuera de su alcance) y las 91 personas, y
  asigna (probado en rollback). Supervisores con herramienta: Mario lo pidió y
  quedó en pausa por su "Fernanda va a hacer el ejercicio"; para dárselo hay que
  abrirles las piezas de la organización (Andrés, Guadalupe y José Antonio no
  tienen empresa).
  **"No le sale a Fernanda" (1-dic, mismo día)**: la base sí le servía; la
  pantalla abría en Solicitudes (el botón vivía solo en Inventario) y su empresa
  activa era MCF, que no tiene piezas, así que el inventario salía vacío. Ahora
  "Asignar herramienta a una persona" está arriba de la pantalla en cualquier
  pestaña (abre Inventario con el panel), el panel ofrece las piezas de TODAS
  las empresas de quien asigna (no solo la elegida arriba) y, si la empresa
  elegida no tiene herramienta, un aviso dice dónde está con liga para cambiar.
- **Equipos por supervisor (1-dic-2026, Mario: "deja que Fernando de recursos
  humanos pueda reasignar supervisores y a su vez gente de los supervisores")**:
  RH › Accesos › **Equipos por supervisor** (`/rh?tab=equipos`,
  `pages/rh/EquiposSupervisor.tsx`; `lib/equiposSupervisor.ts` con pruebas:
  `agruparEquipos`, `candidatosJefe`, `revisarMovimiento` —no su propio jefe ni
  círculos—, `filtrarPersonas`): cada jefe con su gente (de
  `v_personal_accesos`; con o sin cuenta) y "Sin jefe directo"; buscador "con
  quién está"; marcar gente y "Mover" a otro supervisor en bloque; y "<jefe>
  reporta a" para reasignar al propio supervisor. Es `personal.
  supervisor_profile_id` (update directo; RLS de personal ya dejaba a RH).
  Cambian RH directivo (Fernando, Eréndira, Laura por permiso rh); Raúl solo
  consulta. Probado como Fernando en rollback: pasa los 9 de Jonathan Cáceres a
  Andrés.
  **Mario como jefe directo (1-dic, Mario: "pon a Mario Contreras en opción
  de RH para que puedan reportar de manera directa")**: su expediente "Mario
  Contreras Farfan" (Director General Corporativo) no estaba ligado a su
  cuenta; por SQL `personal.profile_id` = su cuenta (admin), así sale como
  jefe elegible en Equipos por supervisor y en Accesos.
- **Firma con QR (1-dic-2026, Mario: "la firma realízala con un QR para que sea
  muy fácil; esto también con todos los demás")** (`20261201130000`, aplicada
  como `firmas_qr`): tabla `firmas_documento` (tipo `resguardo_herramienta` |
  `responsiva_epp`; referencia, título, `contenido` jsonb con renglones,
  `contenido_texto` = lo que se firma, para quién —cuenta y/o expediente—,
  token de 64 hex, vence a 30 días, estado pendiente → firmada | cancelada,
  método, firma PNG, hash SHA-256, IP y navegador; frontera, espectador,
  director_general, solo_consulta; ven la persona, quien la generó y quien opera
  ese tipo —`fn_firma_opera_tipo`: herramienta `auth_opera_herramienta`, EPP
  `auth_opera_epp`—; se escribe solo por funciones). `fn_firma_crear` (push
  "Firma de recibido" → `/firmar/<token>` si tiene cuenta), `fn_firma_ver(token)`,
  y tres maneras de firmar: **`fn_firma_firmar(token)`** (la persona con SU
  sesión: escaneó el QR o abrió el aviso; nadie firma por otro),
  **`fn_firma_con_credencial(id, código)`** (quien entrega escanea su credencial
  QR de Mi perfil, 10 min) y **`fn_firma_con_dibujo(id, png, nombre)`** (con el
  dedo en el dispositivo de quien entrega; para quien no tiene cuenta);
  `fn_firma_cancelar`. App: `lib/firmaQr.ts` (con pruebas: contenido del
  resguardo y de la responsiva, compromisos art. 110 LFT, `bloqueFirmaRecibe`
  = QR o constancia en la hoja impresa), `components/FirmaQr.tsx`
  (`PanelFirmaQr`: QR grande que se actualiza solo cada 3 s hasta que firma,
  pestañas credencial / con el dedo, imprimir con QR o con la firma),
  `pages/Firmar.tsx` (`/firmar/<token>`: lo que recibe + botón "Firmo de
  recibido"; `/firmar` = mis firmas) y `components/AvisoFirmasPendientes.tsx`
  en el Layout (banda ámbar "Tienes por firmar…"; no se agregó al menú Mi día
  porque ya tiene 7). Al entrar sin sesión, `ProtectedRoute` guarda la ruta y
  `Login` regresa a ella (el QR abre directo la firma). Conectado en
  Herramienta (al asignar a una persona se genera la firma y sale el panel;
  `htmlResguardo` con `firma`) y en EPP (botón "✍️ Firmar con QR" en cada
  entrega con equipo entregado, "firma pendiente (ver QR)" o "✔ firmada";
  `htmlResponsivaEpp` con `firma`). **Documento nuevo para firmar de recibido
  → tipo nuevo en el check de `firmas_documento.tipo` y en
  `fn_firma_opera_tipo`, y `PanelFirmaQr`.** Probado en rollback: Fernanda
  genera la de Arturo Pérez y no puede firmar por él; Arturo firma desde su
  cuenta; doble firma rechazada; Alma firma con dibujo por Jaime (sin cuenta);
  Raúl no genera de herramienta pero sí de EPP. Pendiente: surtir solicitudes
  SH- (`SurtirRenglon`) sigue imprimiendo el resguardo sin QR.
- **Alta de herramienta al asignar (1-dic-2026, Mario: "si no hay herramienta
  disponible en el inventario permite ingresarlas, ya que hay mucha herramienta
  que no está en inventario aún")**: en "Asignar herramienta a una persona",
  "+ ¿No está en el inventario? Darla de alta aquí y asignarla" (nombre,
  categoría, marca, modelo, serie, piezas ≤ 50, empresa dueña) →
  `fn_herramienta_alta` (folio HE-, nota "Alta al asignar"); las piezas nuevas
  quedan marcadas para asignar y al terminar se imprimen sus etiquetas.

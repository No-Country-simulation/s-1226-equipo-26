---
estado: pendiente
version: 1.1
fecha: 2026-12-23
---

# TASKS — ACCESOS

> **Estado por incrementos:** las secciones 1–10 documentan la base implementada de ED-115, cuya issue y PR siguen abiertos; la sección 11 contiene las tasks ED-116 pendientes. Para ED-116 rigen la spec re-aprobada y el plan v0.10 aprobado; las exclusiones y asignaciones QA anteriores son histórico de ED-115.

> **Qué es:** el desglose ejecutable de `plan.md` (v0.10, aprobado el 2026-12-23; §11 = ED-116 y §1–10 = historial ED-115). La v0.3 quedó aprobada el 2026-12-21; las v0.4/v0.5/v0.6 solo precisan los contratos de T-11/T-12/T-13 con decisiones explícitas de Kevin del 2026-12-22; la v0.7 registra el cierre y la evidencia de T-14/T-15; la v0.8 el de T-20/T-33 (Fase 4), la v0.9 el de T-32 (Fase 5) y la v1.0 el de la Fase 6 (T-40 a T-43), sin ampliar alcance en ninguna. Se versiona en el PR de implementación, aparte del PR #43 (spec + plan): permite a otra persona retomar la feature sin preguntar por dónde iba.
> **Orden:** las tareas se ejecutan de arriba abajo; una fase no empieza hasta que la anterior está cerrada. Una tarea a la vez.
> **Regla:** una tarea que no se puede verificar sola está mal cortada. Una tarea sin historia detrás es trabajo inventado.
> **Test primero:** si la tarea cambia comportamiento, primero el test rojo por la razón correcta, después el diff mínimo que lo pone verde (P-04 · ATDD/TDD).

## 1. Resumen de ED-115 (base implementada)

| Campo | Valor |
| :--- | :--- |
| Feature | ED-115 · pase QR firmado, vigencia, reconsulta y un solo uso (issue #25) |
| Spec de referencia | `docs/04-specs/access/spec.md` · vigente en la rama (hash se completa al pushear) |
| Plan de referencia | `docs/04-specs/access/plan.md` · v0.9 · aprobado el 2026-12-22 (hash se completa al pushear) |
| Decisiones | frentes de issue #25 por vencimiento de plazo + decisiones de trabajo del área (detalle en spec §7 y plan §9) |
| Estado | Fase 1 implementada y aplicada en la base local principal; Fase 2 implementada, migrada y verificada en la base local principal (T-10 a T-15); Fases 3, 4 y 5 con T-30/T-31, T-20/T-33 y T-32 implementadas y verificadas en base desechable; Fase 6 cerrada el 2026-12-22 (C-6): migraciones aplicadas en la base local principal, `db:drift` limpio, instalación limpia con la API arriba, spec §6/§8 al día, checks y escaneo de secretos en verde, comentarios publicados en #25/#26. La feature queda pendiente de aprobación del PR y del humo `TC-QR-01` a `06` con ED-116 y QA |
| Estrategia | una fase por historia (spec §5), con fundaciones primero |
| Fuera de esta entrega | check-in/out y endpoint público de consumo (ED-116), panel y precache (ED-110/ED-117), emisión adicional, revocación individual, rate limit (ED-406), rotación de `QR_SECRET` |

## 2. Fases

### Fase 1 · Fundaciones (sin esto, ninguna historia arranca)

| ID | Tarea | Requisito | Qué cambia | Cómo se comprueba | Depende de | Estado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `T-01` | `QR_SECRET` requerida | R-ACC-06, R-ACC-07 · P-05 | `backend/src/config/env.ts` y `backend/.env.example`: variable requerida ≥ 32 chars, sin default, nunca en logs ni errores | unit de `loadEnv`: sin la variable la API no levanta y el error la lista; con valor corto la rechaza | — | implementada |
| `T-02` | Migración fundacional de día local (plan §5.5) | R-ACC-05 | Nueva migración SQL: helpers `ediflow_private.local_timezone()` / `local_today(p_at)` / `local_day_range(p_at)` (`America/Argentina/Buenos_Aires`) + reemplazo de los 12 usos UTC listados en plan §5.5 + `EXECUTE` solo a `ediflow_app` y `ediflow_rls_reader` | integración dividida: **(a)** helpers con `p_at` fijo en `2026-12-20 23:59 ART` y `2026-12-21 00:00 ART`; **(b)** membresías y filtros de portería sembrados con fechas relativas a `local_today()` (ayer, hoy, mañana) para comprobar que las políticas usan el helper. No se afirma que `p_at` modifica `now()`; corre con rol `ediflow_app`; `db:drift` limpio | — | implementada |
| `T-03` | Emisor operativo de auditoría (plan §5.4) | R-ACC-09 | Función SQL controlada con dueño dedicado `ediflow_operational_audit_writer` (`NOLOGIN`, `NOINHERIT`, `NOBYPASSRLS`), sin membresía de `ediflow_app` y con `GRANT`/políticas propios (`emit_admin_event` y `ediflow_audit_writer` no se reutilizan) + extensión de `audit.service.ts` y `audit-event.model.ts`: catálogo `visit`/`qr_pass` con `created`, `cancelled`, `used`, `revoked`, `rejected` y tipos excluyentes para que el camino operativo prometa solo `{id}`. El camino operativo devuelve el ID del emisor **sin `findUniqueOrThrow` ni lectura posterior de `events`** | integración emitiendo como residente (`visit`/`qr_pass: created`) y portería (`used`/`rejected`) mientras el actor no tiene `SELECT` sobre `events`: devuelve ID y persiste el evento sin relectura; evento en la misma tx (si falla, se revierte el hecho); append-only; `rejected` entre edificios persiste con turno en el edificio declarado; pase de otra org = irreconocible, sin fuga; `EXECUTE` e `INSERT` directo probados | — | implementada |
| `T-04` | Índice único histórico del código manual (plan §5.2) | R-ACC-07 | `schema.prisma` + migración: único `(org_id, manual_code_hash)` sobre todas las filas, con comprobación previa de duplicados (se detiene para remediación manual; no borra historial) | migración corre sobre base sembrada sin duplicados; con un duplicado sembrado a propósito se detiene con mensaje claro | — | implementada |
| `T-05` | Rol, permisos y guardas de las funciones QR (plan §5.4) | R-ACC-03, R-ACC-06, R-ACC-07 · P-01, P-05 | Migración con rol dedicado `ediflow_qr_pass_writer` (`NOLOGIN`, `NOINHERIT`, `NOBYPASSRLS`), sin membresía de `ediflow_app` y con `GRANT`/políticas base mínimos sobre `visits`/`qr_passes` y lecturas de identidad/ámbito base; staff/turnos solo cuando la función controlada correspondiente los invoque (T-31). Guards default deny **sin excepción para postgres/seed**: `lock_visit_for_qr_issue` y `enforce_visit_app_update` `SECURITY INVOKER` con allowlist; `revoke_cancelled_visit_passes` `SECURITY DEFINER` owned by el writer, `search_path` fijo y sin depender de `current_user`. Bloqueo de visita mediante `pg_advisory_xact_lock` por `(org_id, visit_id)`, misma clave/orden para emisión/cancelación/consumo. Por decisión de Kevin (2026-12-21), se conservan temporalmente los `GRANT` directos QR de ED-113 hasta T-11/T-20/T-31 y `INSERT`/`UPDATE` de `visits` para la app; T-05 no crea emisión/recuperación/consumo ni `used_by_staff_id`. Actualizar `docs/02-dominio/05-rls-permisos.md` con el rol, sus políticas, los guards y esa secuencia | integración con ambos roles: la app no lee `nonce`/hashes ni actualiza `used_at` directamente; el writer no puede loguear ni bypasear RLS; roles no declarados rechazados y guards validados bajo app/writer; cascada solo revoca `emitido`; actor/org desde `current_account()`; revisión de dueño/`GRANT`/políticas y `db:drift` en base desechable | — | implementada |

> **Coordinación externa:** T-02 la reutilizan ED-110/ED-117 (mismo helper SQL; no repetir la zona en TypeScript). T-03 toca el emisor de ED-113. T-05 fija el contrato de guards y el advisory lock compartido; T-11/T-20/T-31 deben usar esa misma clave/orden y cerrar los `GRANT` directos QR transitorios en su respectiva migración. ED-116 deberá agregar en su propia migración las transiciones `programada → en_curso/finalizada` que hoy rechaza `enforce_visit_app_update`/`app_visits_update`. Avisar en issue #25 al cerrar T-02, T-03 y T-05.

### Fase 2 · P1-1 · Autorizar la visita y emitir su pase (R-ACC-01, R-ACC-02, R-ACC-10)

| ID | Tarea | Requisito | Qué cambia | Cómo se comprueba | Depende de | Estado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `T-10` | DTOs de entrada con `oneOf` | R-ACC-01, R-ACC-10 | `backend/src/models/visit.dto.ts` (nuevo): visita simple (ventana + `passWindow` opcional) / recurrente (`occurrences[]` min 1 máx 31, cada una con ventana y `passWindow` opcional); validaciones de frontera | unit (Vitest) con reloj inyectable: `validTo > validFrom`, `validFrom > now()` (instante igual o pasado → `400`), `passWindow` dentro de la visita o heredada, máx 31 → `400` con la ruta del campo (`recurrence.occurrences[i].validTo`, `passWindow.validFrom`, etc.) | T-01 | implementada |
| `T-11` | Emisión del pase (`QrPassService.emitir`) | R-ACC-06, R-ACC-07 | `backend/src/services/qr-passes.service.ts` (nuevo) + migración con `ediflow_private.issue_qr_pass`, `SECURITY DEFINER` owned by `ediflow_qr_pass_writer`, `search_path` fijo y `EXECUTE` solo para `ediflow_app`: nonce de 16 bytes base64url, payload `v1.<passId>.<nonce>`, firma HMAC-SHA256, hashes de lookup en hex minúsculo y código manual de 6 dígitos (uint32 big-endian módulo 1.000.000); `INSERT ... ON CONFLICT DO NOTHING RETURNING` + `MAX_EMIT_ATTEMPTS = 5` dentro de la misma tx; al agotarse, `QrPassEmissionConflictException` HTTP `409` con código `QR_PASS_EMISSION_EXHAUSTED` y rollback exterior. La función deriva org/ámbito con `current_account()` y la visita padre; la migración revoca el `INSERT` directo de la app a nivel tabla y columnas y elimina `app_qr_passes_insert` | unit: token/código/hashes deterministas dado `passId`+nonce y contrato del error; integración en base desechable: colisión forzada en el primer intento → el reintento inserta; cinco colisiones → `409` con el código y rollback completo de la tx exterior; `INSERT` directo de la app rechazado; dueño/`SECURITY DEFINER`/`search_path`/`EXECUTE`/políticas y `db:drift` verificados | T-01, T-03, T-04, T-05 | implementada |
| `T-12` | Creación de visitas + `POST /visits` | R-ACC-01, R-ACC-10 | `backend/src/services/visits.service.ts` y `backend/src/controllers/visits.controller.ts` (nuevos): membresía vigente, creación atómica de N visitas `programada` + N pases (uno por ocurrencia), eventos `visit: created` / `qr_pass: created` en la misma tx; en recurrencia, `visits.recurrence` guarda el objeto canónico camelCase `{validFrom, validTo, passWindow:{validFrom, validTo}}`, con passWindow efectivo siempre presente y fechas `Date.toISOString()` (UTC/milisegundos/Z); visita simple `NULL`. Respuesta `201 VisitCreated.items: [{visit: Visit, presentation:{pass: Pass, qrToken, manualCode}}]`; `@Roles(resident)`; controller usa `new Date()` y `visit:created` payload `{}`. Precheck de unidad/membresía dentro de la misma tx: inexistente/invisible/sin membresía → resultado tipado mapeado fuera de `run` a `403` genérico sin escrituras; todo error de creación propaga y revierte todas las ocurrencias. Actualizar `docs/02-dominio/02-entidades.md` y `03-modelo-datos.md` con el formato canónico | integración HTTP real con solo `SUPABASE_CLIENT` simulado y AuthGuard/RolesGuard/servicio/RLS/DB reales: N ocurrencias → N visitas + N pases + N eventos y `items` anidado por ocurrencia; si falla una ocurrencia no queda ninguna escritura; `recurrence` persistido igual al literal canónico y no `NULL` en recurrente; `403` genérico sin membresía/unidad invisible y sin escrituras; `400` con ruta de campo; rol no residente rechazado; respuesta sin nonce/hashes | T-02, T-03, T-10, T-11 | implementada |
| `T-13` | Titularidad de lecturas (solo creador) | R-ACC-02 | Migración RLS: rama residente de `app_visits_select` y `app_qr_passes_select` exige membresía vigente AND creador (`current_account().person_id` = `authorized_by_person_id` de la visita, con EXISTS residente-only sobre el padre en pases), sin helpers/grants nuevos ni recursión; predicado repetido en servicio con identidad de la tx. Endpoints `@Roles(resident)` `GET /visits`, `GET /visits/{id}`, `GET /visits/{id}/passes` solo metadata. Listado siempre `200` solo con filas propias; detalle/pases de padre inexistente/ajeno `404` genérico; passes propio `PassPage`. `unitId` no UUID `400` e inaccesible `200` vacío. `page=1`, `pageSize=20`, máx `100` con `400` sin clamp; orden `valid_from ASC,id ASC`; `total` solo filas propias filtradas. Admin/porter conservan ramas RLS y se verifican solo SQL, sin ampliar roles HTTP. Actualizar matriz `docs/02-dominio/05-rls-permisos.md` | integración HTTP+SQL con dos residentes de la MISMA unidad: creador lista/lee solo lo propio; otro residente recibe listado `200` vacío y detalle/pases `404`; creador que pierde membresía pierde lectura; paginación/default/máximo/orden/filtros y `total` verificados; admin y porter conservan sus ámbitos SQL; responses sin `qrToken`/`manualCode`/`nonce`/hashes; regresiones T-11/T-12 y `db:drift` en base desechable | T-12 | implementada |
| `T-14` | Reconsulta del material + endpoint de pase | R-ACC-02 | Función SQL controlada con el dueño/permisos de T-05 que verifica **primero creador y ámbito** y devuelve un resultado tipado: `no_visible` (sin datos), `no_vigente` (motivo, sin nonce) o `vigente` (nonce solo al backend). Endpoint `GET /visits/{id}/passes/{passId}`: el servicio mapea `no_visible` → `404` y `no_vigente` → `409`; si está vigente reconstruye token y código. El nonce nunca aparece como campo separado en DTO, log, error o evento; solo viaja dentro del token firmado del titular | integración: reconsulta sin escrituras devuelve material idéntico al emitido; pase propio usado, revocado, vencido o aún no vigente → `409`; pase ajeno, aunque no esté vigente → `404` sin revelar existencia; escaneo de campos/atributos de DTOs/logs/errores/eventos sin nonce separado (no se busca el substring dentro de `qrToken`) | T-11, T-13 | implementada |
| `T-15` | Alineación del contrato OpenAPI | R-ACC-01, R-ACC-02, R-ACC-10 | `backend/src/config/sprint1.openapi.ts`: `VisitCreate.oneOf`, `passWindow` en ambas variantes, `maxItems: 31`, `VisitCreated.items`, `Visit.recurrence` canónico, reconsulta de T-14 y nota de `/porteria/visits/today` con día local; ningún campo público separado para nonce o hashes | contraste del OpenAPI contra los DTOs, servicios y rutas de T-10/T-12/T-14; escaneo de schemas sin `nonce`/`tokenHash`/`manualCodeHash` como campos separados; el token solo aparece como `qrToken` firmado para el titular | T-02, T-10, T-12, T-14 | implementada |

### Fase 3 · P1-2 + P1-3 + P1-4 · Validación y consumo (R-ACC-03 a R-ACC-07)

> Fusión justificada: `validate`/`consume` son un único servicio que verifica las tres historias (un solo uso, ventana/lugar, equivalencia QR-manual); separarlas en fases duplicaría el mismo código y sus tests. Cada tarea cita las historias que verifica.

| ID | Tarea | Requisito | Qué cambia | Cómo se comprueba | Depende de | Estado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `T-30` | `QrPassService.validate(tx)` | R-ACC-04, R-ACC-05, R-ACC-06 (base de P1-2 y P2-6) | `qr-passes.service.ts`: formato estricto, firma válida con comparación de tiempo constante, fila real obtenida por hash (el payload nunca autoriza por sí solo); contraste de `declaredScope` (edificio/unidad declarados) con el pase y el turno ED-113; rechazos como **resultado tipado con motivo y `requestId` recibido del llamador**, no excepción | unit por motivo: vencido, antes de ventana, usado, revocado, manipulado (firma rota), código inexistente, discrepancia de edificio/unidad; integración: turno vigente exigido (RN-16) | T-03, T-11 | implementada |
| `T-31` | `consume(tx)` y persistencia del validador | R-ACC-03, R-ACC-07 (P1-2 y P1-4) | `schema.prisma` + migración: `used_by_staff_id` nullable con relación a `Staff`; actualizar `docs/02-dominio/02-entidades.md` y `03-modelo-datos.md` con la columna y la relación; backfill de pases usados desde `access_events` cuando existe fuente y detención para remediación si no se puede determinar el actor (no se inventa). Función SQL controlada con el dueño/permisos de T-05 + `qr-passes.service.ts`: bloqueo de la visita padre, revalidación bajo bloqueo y `UPDATE` condicional `WHERE status='emitido' AND used_at IS NULL`, seteando `used_at`/`used_by_staff_id`; evento `qr_pass: used` en la misma tx; QR y código manual convergen. Devuelve resultado tipado de éxito o rechazo con `requestId` y, solo con ámbito autorizado, `usedAt`/`validatedByStaffId`; **no lanza excepción por rechazo de dominio**: el llamador mapea el error fuera de `RlsContextService.run` y confirma la tx; los errores inesperados sí se propagan y revierten | integración concurrente: dos presentaciones simultáneas (QR vs QR, QR vs manual) → exactamente un `used_at`/`used_by_staff_id` y un evento `used`; el segundo rechazo indica quién y cuándo usó primero sin filtrar datos entre ámbitos; migración con y sin fuente histórica; medición de rechazo < 1 s con datos sembrados (RNF-03) | T-05, T-30 | implementada |

### Fase 4 · P1-5 · Cancelar la visita y revocar sus pases (R-ACC-08)

| ID | Tarea | Requisito | Qué cambia | Cómo se comprueba | Depende de | Estado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `T-20` | `VisitsService.cancel` + `POST /visits/{id}/cancel` | R-ACC-08 | `visits.service.ts` + controller + migración RLS/trigger según la matriz de T-05: la revocación solo es válida con la visita `cancelada` (reemplaza la política que también admite `programada`); restricción que rechaza cancelar si existe pase usado; la cascada solo revoca `emitido`; eventos `visit: cancelled` y `qr_pass: revoked` en la misma tx; rol residente creador o admin. **`POST /visits/{id}/cancel` es el endpoint de revocación por parte del residente que pide issue #25:** revoca en cascada los pases de la visita y cumple el criterio de aceptación «Un pase revocado no valida aunque esté dentro de su ventana»; no hay revocación individual (RN-31/spec §7-7) | integración: creador y admin cancelan; otro residente de la misma unidad → rechazado sin cambios; cancelar con pase usado → `409`; estado terminal no admite nueva transición; la cascada revoca solo `emitido`, cada uno con su evento; un pase revocado no valida aunque esté dentro de su ventana; las escrituras directas no saltean los guards | T-03, T-05, T-12 | implementada (`20261222050000_visit_cancel_cascade`, `test/visits-cancel.e2e-spec.ts`) |
| `T-33` | Carrera cancelación vs consumo | R-ACC-08, R-ACC-03 | Mismo orden de bloqueos (visita padre primero) en `cancel` y `consume`, con revalidación bajo bloqueo | integración concurrente en ambos órdenes: nunca quedan ambas aplicadas; la perdedora falla con su motivo | T-20, T-31 | implementada (`VisitsService.cancel` bajo `lock_qr_visit` + revalidación; `test/visits-cancel.e2e-spec.ts`) |

### Fase 5 · P2-6 · El rechazo identificable queda en la bitácora (R-ACC-09)

| ID | Tarea | Requisito | Qué cambia | Cómo se comprueba | Depende de | Estado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `T-32` | Rechazos auditables vs irreconocibles | R-ACC-09 | `qr-passes.service.ts` + `audit.service.ts`: identificables (vencido, **aún no vigente**, usado, revocado, otro edificio/unidad) → evento `qr_pass: rejected` con el emisor operativo (turno en el edificio declarado; columnas `org_id`/`building_id`/`unit_id` = las reales del pase; motivo y ámbito declarado en payload). Cubre `validate` y `consume`, incluido el perdedor de una carrera. Irreconocibles (manipulado, código inexistente, otra org) → solo log técnico con el `requestId` recibido del llamador y categoría, nunca token/código/nonce/hashes/PII | integración: rechazo entre edificios persiste el evento con turno en el edificio declarado (`TC-QR-04`); rechazo antes de ventana persiste el suyo (`TC-QR-06`); el perdedor de dos consumos simultáneos deja su rechazo auditado y el llamador confirma la tx al mapear `409` fuera de `RlsContextService.run`; pase de otra org no genera evento ni fuga; escaneo de logs limitado a `requestId` + categoría y sin secretos (RNF-25) | T-03, T-30, T-31 | implementada (`rejectIdentified`/`rejectIrreconocible` en `qr-passes.service.ts`; `audit.service.ts` no requirió cambios porque el emisor operativo ya admitía `rejected` con ámbito declarado; `test/qr-pass-rejection-audit.e2e-spec.ts`) |

### Fase 6 · Cierre

| ID | Tarea | Requisito | Qué cambia | Cómo se comprueba | Depende de | Estado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `T-40` | `db:drift` + instalación limpia | P-02 | Verificación de todas las migraciones de la feature | `npm run db:drift` en verde; install desde cero y la API levanta | T-02, T-03, T-04, T-05, T-11, T-13, T-14, T-20, T-31 (todas las que crean SQL o migraciones) | implementada (2026-12-22): base vacía + `prisma migrate deploy` + `nest build` + API arriba con `GET /health` → `{"status":"ok","database":"up"}`; `db:drift` sin diferencias en la base limpia y en la base local principal ya migrada con las 3 pendientes |
| `T-41` | Spec al día al cerrar la feature | cierre | `spec.md` §6: `Estado` de cada `R-ACC-*` → implementado; §8 historial append | spec coherente con el código implementado | Fases 1–5 y T-40 | implementada: los diez `R-ACC-*` en `implementado` (R-ACC-03 anotado como servicio interno hasta ED-116) y fila nueva en §8 con los commits de las cinco fases |
| `T-42` | Checks del repo + escaneo de secretos | P-05 | Comando único de checks del proyecto + revisión del diff | checks en verde; sin `QR_SECRET`, tokens ni códigos en el diff | Fases 1–5 y T-40 | implementada: `oxlint` 0 errores, 165 unitarios y 177 e2e en verde, `tsc` limpio, `nest build` correcto; escaneo de `git diff origin/dev...HEAD` con 0 credenciales reales (solo plantillas vacías, símbolos y fixtures `test-only`); los 7 archivos e2e en rojo son preexistentes por variables de entorno ausentes |
| `T-43` | Cierre, comentarios y handoff de QA | cierre · issues #25/#26 | **Solo comentarios, sin editar el cuerpo de ninguna issue.** En #25: comentar lo entregado citando sus criterios — el «Endpoint de revocación por parte del residente» es `POST /visits/{id}/cancel` (T-20), que revoca en cascada los pases y cumple «Un pase revocado no valida aunque esté dentro de su ventana»; los `TC-QR-01` a `06` del DoD se cierran con ED-116 (#26), asignada a Kevin y que arranca al terminar ED-115, así que #25 permanece abierta hasta que QA los apruebe. En #26: comentar el contrato de resultado/commit/`requestId` y la guarda `programada → en_curso/finalizada`. Informar commit a QA/compose solo cuando corresponda. PR #43 contiene solo spec + plan; `tasks.md` y la implementación van en un PR aparte | comentario en #25 con los criterios citados y la dependencia de ED-116 para TC-QR; #25 no se marca Done hasta que QA cierre TC-QR-01 a 06 con ED-116; #26 recibe el contrato y la guarda; evidencias en `output/` (no versionadas) | T-41, T-42 | implementada: comentarios publicados en [#25](https://github.com/No-Country-simulation/s-1226-equipo-26/issues/25#issuecomment-7974555335) y [#26](https://github.com/No-Country-simulation/s-1226-equipo-26/issues/26#issuecomment-7974555997) sin editar ningún cuerpo; #25 queda abierta hasta ED-116 + QA |

## 3. Checkpoints

Se revisa antes de seguir; si uno falla, se corrige y se vuelve a pasar.

| Checkpoint | Al cerrar | Qué debe ser cierto |
| :--- | :--- | :--- |
| `C-1` | Fase 1 | `QR_SECRET` requerida; helpers de día local verdes en las fronteras ART y políticas probadas con fechas relativas; emisor operativo sin relectura para residente/portería; índice único histórico migrado; rol/permisos/guardas de funciones QR verificados |
| `C-2` | Fase 2 | `POST /visits` crea N visitas + N pases atómicamente con `recurrence` canónica; solo el creador lista/lee metadatos con paginación y filtros; reconsulta distingue `404`/`409` y devuelve el mismo material sin escrituras; OpenAPI alineado |
| `C-3` | Fase 3 | `validate` clasifica todos los motivos con resultado tipado y `requestId`; `consume(tx)` con exactamente un ganador bajo concurrencia (QR vs QR y QR vs manual) y validador/hora del primer uso persistidos |
| `C-4` | Fase 4 | Cancelación solo creador/admin; cascada solo `emitido`; carrera cancelación/consumo nunca aplica ambas; guards no salteados por rol |
| `C-5` | Fase 5 | Rechazos identificables auditados —incluido aún no vigente y el perdedor de una carrera— con commit del llamador; irreconocibles solo en log con `requestId` + categoría y sin PII |
| `C-6` | Feature | Checks en verde, `db:drift` limpio, spec §6/§8 al día, sin secretos en el diff, comentario de cierre en #25 citando sus criterios y #25 abierta hasta que ED-116 cierre TC-QR-01 a 06 |

## 4. Casos manuales y límite de esta entrega

| Caso | Cubre | Cuándo se cierra |
| :--- | :--- | :--- |
| `TC-ACC-01`, `TC-ACC-02` | P1-1 (emitir; recurrencia por ocurrencia) | los cierran ED-108/ED-104 (listado en la PWA); ED-115 aporta la API probada con tests de integración |
| `TC-QR-01` a `TC-QR-08` | humo de portería (escaneo real) | **no en ED-115**: se cierran al componer ED-116 sobre el servicio de consumo (frontera confirmada, spec §4); ED-115 los cubre con tests de integración por comportamiento e ID del CSV |
| Concurrencia y latencia < 1 s | RNF-03 / RNF-04 | tests automatizados en T-31 (no van al CSV manual) |

Los ocho criterios de aceptación originales de #25 quedan cubiertos por T-20/T-30/T-31/T-32 y su mapeo a `TC-QR-01`..`08` en spec §5. El «Endpoint de revocación por parte del residente» de #25 es `POST /visits/{id}/cancel` (T-20), que revoca en cascada los pases y cumple el criterio «Un pase revocado no valida aunque esté dentro de su ventana»; no hay revocación individual (RN-31/spec §7-7). El DoD «TC-QR-01 a 06 aprobados por QA» se cierra con ED-116 (#26), asignada a Kevin y que arranca al terminar ED-115: ED-115 los cubre con tests de integración, y #25 permanece abierta hasta que QA los valide con #26. T-43 solo comenta en #25 y #26; no edita el cuerpo de ninguna issue.

## 5. Ejecución

- **Una tarea, un cambio.** Si al implementar aparece trabajo no previsto, se añade aquí como tarea — no se cuela en el mismo diff.
- **Si la tarea cambia comportamiento:** test primero, rojo por la razón correcta, después el diff mínimo que lo pone verde.
- **Si el test congelado resulta inimplementable:** no se reescribe en silencio; se anota el motivo en la tarea y se devuelve a quien aprobó la spec.
- **Si el plan no alcanza:** se corrige `plan.md` y se explica; no se improvisa arquitectura dentro del código.
- **Rechazos de dominio:** se devuelven como resultado tipado dentro de `RlsContextService.run`; el mapeo a error HTTP se hace fuera para que Prisma confirme la tx y no borre el evento de rechazo. Los errores inesperados sí se propagan.
- Al cerrar cada tarea se cambia su `Estado`. Al cerrar la feature se actualiza `spec.md` (§6 y §8) — T-41.
- **Dependencias externas:** T-02 la reutilizan ED-110/ED-117; T-03 toca el emisor de ED-113; T-05 fija owners/permisos/guards y ED-116 debe ajustar las transiciones de visita en su propia migración; la interfaz de consumo y `requestId` para ED-116 está definida en plan §4. T-43 concentra los comentarios y avisos externos; no edita el cuerpo de issues.

## 6. Evidencia T-13 · 2026-12-22

Rojo ejecutado antes de tocar producción con `npm --prefix backend run test:e2e -- test/visits-read.e2e-spec.ts`; el seam se reprodujo con el mismo comando agregado `-t 'seam'`. `git status --short` mostró solamente ` M backend/test/visits-read.e2e-spec.ts`. Logs en `output/t13-red-causal.log`, `output/t13-red-seam.log` y `output/t13-red-status.txt` (no versionados).

| Test | Hipótesis causal que cubre | Salida roja (resumen) | Archivo |
| :--- | :--- | :--- | :--- |
| Casos HTTP de listado, detalle, pases y paginación | Faltaban las rutas y las queries públicas de lectura | `404` frente a `200`/`400` esperados; 27 fallos y 5 pases en toda la suite | `backend/test/visits-read.e2e-spec.ts` |
| RLS: otro residente no lee visita/pase del creador | La policy exigía membresía, pero no titularidad | Devolvía la fila ajena frente a `[]` esperado | `backend/test/visits-read.e2e-spec.ts` |
| Seam: el servicio repite creador con RLS permisiva | La autorización dependía solo de RLS | `404` frente a `200` con listado vacío esperado | `backend/test/visits-read.e2e-spec.ts` |
| `lectura de visitas · query y UUID` | Faltaba la validación pura de paginación, offset y UUID | 11 fallos contra HEAD en la reproducción independiente ETAPA=D | `backend/src/models/visit.dto.spec.ts` |

Verde y contraste:

- Aceptación T-13: **32/32**; regresiones T-02/T-03/T-05/T-11/T-12/T-13: **119/119**; unitarias: **137/137**.
- `npm --prefix backend run build`: correcto. `db:drift` en base desechable: **No difference detected** (`output/t13-drift.log`).
- `npm --prefix backend run lint`: cero errores; una advertencia `no-unsafe-finally` en la restauración del seam de `visits-read.e2e-spec.ts`.
- Revisión independiente ETAPA=D: **PASS, sin bloqueos**; reprodujo rojo, verde, unidades y regresiones.
- El full E2E no queda certificado como suite completa: 131 pasaron, 9 fallaron y 24 se omitieron por `SEED_AUTH_*` ausente y el fixture FK de `porter-scope` sobre la base principal sin seed. Esos fallos no se usaron como evidencia verde ni se modificaron fixtures ajenos.
- La migración `20261222010000_qr_pass_read_ownership` se verificó en bases desechables antes de su aplicación a la base local principal (ver §8).

## 7. Evidencia T-14/T-15 y cierre de Fase 2 · 2026-12-22

- T-14: rojo causal de 13 fallos y un control de regresión que ya pasaba; el rojo SQL fue por ausencia de `reconsult_qr_pass`. Verde en `visits-read.e2e-spec.ts`: **46/46** (T-13+T-14). Revisión independiente ETAPA=D: **PASS, sin bloqueos**. Evidencias en `output/t14-red-causal.log`, `output/t14-red-sql.log` y `output/t14-green-2.log`.
- T-15: rojo causal **6 fallos/1 pase** por el contrato OpenAPI anterior (`output/t15-red.log`); verde **7/7**. Revisión independiente ETAPA=D/C: **PASS, sin bloqueos**, con contraste contra DTOs, controlador, servicio y referencias OpenAPI.
- Verificación integral de Fase 2: **133/133** en las seis suites HTTP+SQL de emisión, creación, lectura/reconsulta, RLS, día local y auditoría (`output/phase2-e2e-final.log`); **144/144** unitarias (`output/phase2-unit-final.log`); build correcto (`output/phase2-build-final.log`).
- `db:drift` con las 25 migraciones en base desechable: **No difference detected** (`output/phase2-drift.log`). Lint: cero errores y la advertencia conocida `no-unsafe-finally` en `visits-read.e2e-spec.ts` (`output/phase2-lint-final.log`).
- La regresión T-05 detectó la expectativa anterior de permisos del writer. Se actualizó solo para incluir el `SELECT(nonce)` que T-14 otorga intencionalmente a `ediflow_qr_pass_writer`, como el propio test preveía; no se quitó ninguna restricción y `ediflow_app` sigue sin lectura directa de nonce/hashes.
- El full E2E global sigue sin certificar: el último intento previo registró 131 pases, 9 fallos y 24 omisiones por `SEED_AUTH_*` ausente y el fixture FK de `porter-scope` sobre la base principal sin seed. No se modificaron fixtures ajenos para ocultar esos fallos ni se usaron como evidencia verde.
- Las migraciones `20261222000000_qr_pass_emission`, `20261222010000_qr_pass_read_ownership` y `20261222020000_qr_pass_reconsult` están verificadas en bases desechables; su aplicación a la base local principal se registra aparte.

## 8. Aplicación en base local principal · 2026-12-22

- `prisma migrate deploy` aplicó correctamente `20261222000000_qr_pass_emission`, `20261222010000_qr_pass_read_ownership` y `20261222020000_qr_pass_reconsult`; quedan **25/25** migraciones aplicadas (`output/phase2-migrate-deploy.log`).
- `prisma migrate status`: **Database schema is up to date**. `db:drift` contra la base principal: **No difference detected** (`output/phase2-migrate-status-final.log`, `output/phase2-main-drift.log`).
- Smoke SQL real con el rol `ediflow_app` y rollback, sin cambios persistidos: `reconsult_qr_pass` tiene dueño `ediflow_qr_pass_writer`, es `STABLE`/`SECURITY DEFINER`, fija `search_path=pg_catalog, pg_temp`, permite `EXECUTE` a la app y no a PUBLIC; las políticas de visitas/pases conservan creador, membresía y ámbito; la app no tiene `SELECT` directo de nonce/hashes y el writer solo recibe nonce. Un pase inexistente devuelve `no_visible`, motivo y nonce `NULL` (`output/phase2-main-smoke-final.log`).
- El comportamiento completo de emisión/creación/lectura/reconsulta se verificó en bases desechables con las **133/133** pruebas de §7; no se ejecutó el full E2E global contra la base principal.

## 9. Evidencia T-30 · 2026-12-22

Rojo ejecutado con los comandos `npm --prefix backend run test:e2e -- test/qr-pass-validation.e2e-spec.ts` y `npm --prefix backend test -- src/services/qr-passes.service.spec.ts`. Para una API nueva se usó el precedente T-12: placeholder tipado que permite ejecutar la aserción; `git status --short` mostraba tests + placeholder/modelo, todavía sin la lógica de clasificación. Los rojos son incrementales, no una suite completa revertida. Los logs están en `output/t30-red-*.log` (no versionados).

| Test | Hipótesis causal que cubre | Salida roja (resumen) | Archivo |
| :--- | :--- | :--- | :--- |
| QR alterado | Falta verificación HMAC | `not_found` frente a `tampered` | `backend/test/qr-pass-validation.e2e-spec.ts` · `backend/src/services/qr-passes.service.spec.ts` |
| QR válido | La firma no obtiene por sí sola la fila real | `not_found` frente a `valid` con passId/visita/ámbito | los mismos |
| Vencido / antes de ventana | Falta clasificar `[validFrom, validTo)` | `valid` frente a `expired` / `not_yet_valid` | los mismos |
| Usado / revocado | Faltan estados terminales y `usedAt` | `valid` frente a `used` / `revoked` | los mismos |
| Edificio / unidad | Falta contrastar el ámbito declarado sin filtrar el primer uso | `valid` frente a `building_mismatch` / `unit_mismatch` | los mismos |
| Manual malformado / válido / inexistente | Falta frontera de seis dígitos y lookup manual común | `not_found` frente a `malformed` / `valid`; mutante `tampered` frente a `not_found` | los mismos |
| Turno / canonicalidad / fronteras exactas | Guardas SQL y base64url, inicio inclusivo y fin exclusivo | Mutantes: `valid` frente a `no_active_shift`; `tampered` frente a `malformed`; errores en `valid_from`/`valid_to` exactos | los mismos |

La corrida incremental de `used` también detectó una regresión temporal de `tampered` a `malformed`; se corrigió antes de continuar y la suite final quedó verde. Revisión independiente ETAPA=D: **PASS** en reevaluación; reprodujo **21/21** unitarias y **67/67** de integración, y confirmó que los extras señalados en la primera pasada fueron retirados o cubiertos. La aceptación T-30 terminó **13/13** en su checkpoint anterior a T-31, incluido dueño/`STABLE`/`SECURITY DEFINER`/`search_path`/`EXECUTE` de la firma inicial de `inspect_qr_pass` (`output/t30-validation-final.log`); T-31 sustituyó después esa firma por la versión actual de 5 argumentos/`VOLATILE`.

Verde final: **21/21** unitarias + wiring (`output/t30-unit-final.log`), **67/67** en validación + writer RLS + emisión (`output/t30-e2e-final.log`), build correcto (`output/t30-build.log`) y lint sin errores; solo permanece la advertencia conocida `no-unsafe-finally` de `visits-read.e2e-spec.ts` (`output/t30-lint.log`). `db:drift` con todas las migraciones en base desechable: **No difference detected** (`output/t30-drift.log`). La migración `20261222030000_qr_pass_validation` no se aplicó a la base local principal en esta tarea.

## 10. Evidencia T-31 · 2026-12-22

- Rojo causal inicial QR vs manual: `[rejected, rejected]` frente a `[consumed, rejected]` (`output/t31-red-race-qr-manual.log`). Los otros siete tests de aceptación, el mapeo unitario del staff y los dos grants añadidos tienen **diez rojos por mutación auditable**, no rojos iniciales: `output/t31-audited-mutations.mjs` registra cada reemplazo exacto, comando, salida y hash de restauración; resumen en `output/t31-red-audited-summary.log` y detalle en `output/t31-red-audited-*.log`.
- Verde final sobre el estado actual: **24/24** unitarias + wiring (`output/t31-unit-final.log`) y **76/76** en validación + writer RLS + emisión + consumo + migración (`output/t31-e2e-final.log`). Consumo cubre carreras QR/QR y QR/manual con un solo ganador y evento, segundo uso y aislamiento de ámbito, rechazo < 1 s, rollback al fallar auditoría y bloqueo de escritura directa de la app; migración cubre backfill con fuente y aborto/reversión sin fuente.
- Build Prisma + Nest correcto (`output/t31-build-final.log`); lint sin errores y solo la advertencia conocida `no-unsafe-finally` en `test/visits-read.e2e-spec.ts:1141` (`output/t31-lint-final.log`); `git diff --check` limpio (`output/t31-diff-check-final.log`). `db:drift` con todas las migraciones en base desechable: **No difference detected** (`output/t31-drift.log`).
- Revisión independiente ETAPA=D: primera pasada **PARTIAL** por evidencia ATDD y cobertura; se exigió `22023`, se cubrieron los grants de `staff`/`can_access_building`, se retiró la aserción redundante de `rowCount` y se generaron los rojos auditables. Segunda instancia: **PASS**; reprodujo **24/24** unitarias y **76/76** E2E (`output/t31-review-2/unit-verify.log`, `output/t31-review-2/e2e-verify.log`), certificó el rojo inicial + siete mutaciones de aceptación, las unidades, lock/RLS/backfill y verificó además backfill con staff inactivo en base desechable (`output/t31-review-2/check-inactive-backfill.log`).
- Las migraciones T-30/T-31 no se aplicaron a la base local principal. El full E2E global no queda certificado: conserva los fallos previos por `SEED_AUTH_*` ausente y fixtures de `porter-scope`; no se alteraron fixtures ajenos para ocultarlos.

## 11. Incremento ED-116 · tasks pendientes

> **Estado:** pendiente. Spec delta re-aprobada y plan §11 v0.10 aprobado el 2026-12-23. No hay código ni evidencia de ejecución ED-116 todavía.
> **Rama y base:** `feature/ED-116-access-events`, creada desde `acd076c` (HEAD actual de PR #66). El commit documental no se integra en PR #66; el código se implementa aquí solo después de incluir PR #66 mergeado o de refrescar el contraste del plan antes de T-44.

### 11.1 Resumen y trazabilidad

| Campo | Valor |
| :--- | :--- |
| Feature | ED-116 · registro de accesos y emisión de eventos (issue #26) |
| Spec | `docs/04-specs/access/spec.md` · delta re-aprobado · `R-ACC-11`, `R-ACC-12`, historia P1-7 y decisiones §7-8/9 |
| Plan | `docs/04-specs/access/plan.md` · v0.10 · §11 aprobado |
| Estrategia | fundaciones SQL y auditoría, check-in, check-out y cierre; una tarea a la vez |
| Fuera de alcance | panel/suscriptores ED-110, pantalla ED-109, escaneo de pase para egreso, `access: rejected`, job `programada → vencida`, nueva recurrencia, rate limit |

| Requisito | Tasks que lo cubren | Escenarios de spec cubiertos |
| :--- | :--- | :--- |
| `R-ACC-11` | T-44, T-45, T-46, T-48 | Ingreso válido QR/manual, doble ingreso, scope/actor/unidad, evento y atomicidad |
| `R-ACC-12` | T-44, T-45, T-47, T-48 | Egreso por ID, salida sin ingreso/ya cerrada, doble egreso, cierre tardío, staff actual y atomicidad |
| P1-7 · recurrencia | T-47 | Finalizar una ocurrencia no modifica las demás |

### 11.2 Fases y tasks

| ID | Tarea | Requisito | Qué cambia | Cómo se comprueba | Depende de | Estado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `T-44` | Writer controlado de accesos y transiciones | R-ACC-11, R-ACC-12 · P-01/02/03 | Migración SQL con rol `ediflow_access_writer`, GRANT/RLS mínimos, `register_access_entry`/`close_access_entry` —este último solo con `direction = 'in' AND closed_at IS NULL`—, lock compartido y trigger por rol. `GRANT UPDATE(closed_at)` solo por columna; app sin escritura directa nueva. Preserva `details_changed`, edición con pases y guard T-20. Policies del writer permiten día vigente y solo `en_curso` para cierre tardío | **Rojo:** rol/funciones ausentes y trigger rechaza writer. **Verde en base desechable:** entrada/cierre/out y transiciones; ID de fila `out` sin mutaciones ni violaciones CHECK/UNIQUE; doble cierre concurrente; cierre después de `valid_to`/día local con turno; rechazo sin turno; app intentando `en_curso`/`finalizada`, writer fuera de allowlist y postgres/seed → `42501`; regresión de guards ED-115; UPDATE de otras columnas rechazado; dueño/`SECURITY DEFINER`/`search_path`/`EXECUTE` y `db:drift` | Base ED-116 con PR #66 mergeado y contraste refrescado | pendiente |
| `T-45` | Auditoría operativa `access` | R-ACC-11, R-ACC-12 · P-01/05 | Extiende tipo operativo TS, rama de `AuditService`, allowlists SQL de entidad/acción/rol, policy `audit_writer_operational_events_insert` y SELECT mínimos para derivar scope/payload. Solo `checked_in`/`checked_out`, receipt `{id}` sin relectura; no `access: rejected` | **Rojo:** `access` rechazado por tipo, función o policy. **Verde:** emisión portería de ambos eventos con entityId/payload/ámbito/actor correctos; payload derivado con app vacía; rollback si falla INSERT; mutación sin policy rechaza; app sin INSERT directo; tests de tipos y servicio | T-44 | pendiente |
| `T-46` | Endpoint de check-in | R-ACC-11 · P-04/06 | Controller/servicio/modelo y wiring: parsea entrada, genera `requestId`, compone `consume → register_access_entry → access: checked_in` en una `tx`; mapea HTTP fuera de `run`; todo fallo posterior a `consumed` propaga | **Rojo:** ruta inexistente y consumo sin acceso ante fallo forzado. **Verde HTTP+DB:** QR/manual, campos y visita/unidad; rechazos y auditoría dentro de la única `tx`; doble check-in concurrente; rollback en registro/transición/auditoría; errores 400/403/404/409 sin fuga ni secretos | T-44, T-45 | pendiente |
| `T-47` | Endpoint de check-out por ID | R-ACC-12 · P-01/04/06 | Agrega `POST /access-events/{id}/check-out` sin body; `close_access_entry` filtra `id + direction = 'in' + closed_at IS NULL` en lectura y UPDATE; compone `close_access_entry → access: checked_out`; cualquier ID que no sea una entrada abierta —inexistente, ajeno, `out` o cerrado— y el perdedor de la carrera reciben el mismo `409` genérico; devuelve `{entry, exit}` con staff actual y sin `access: rejected` | **Rojo:** ruta inexistente y ID de salida sin rechazo tipado. **Verde HTTP+DB:** cierre+out+visita+evento; ID inexistente/ajeno/`out`/cerrado y perdedor de carrera → mismo `409` genérico, sin `500`, `23514`, `23505`, escrituras ni eventos; doble egreso concurrente; cierre tardío con ID sembrado y membresía residente vencida —no certifica la lista ED-110—; rechazo sin turno; staff distinto; recurrencia independiente; rollback de auditoría | T-46 | pendiente |
| `T-48` | Contrato, regresión y handoff | R-ACC-11, R-ACC-12 · cierre | Precisa OpenAPI y elimina «propuesto» del ID; actualiza `docs/02-dominio/05-rls-permisos.md`; ejecuta regresión completa y documenta como dependencia bloqueante la lectura ED-110 de ingresos `en_curso` fuera de día para armar la lista y obtener el ID | **Rojo:** contrato/documentación desalineados. **Verde:** unitarios, integración, build/lint, `db:drift`, diff y secretos; publicación Realtime con `integrity.sql`; spec §6/§8 al día solo con evidencia real. TC-ACC-03/04 quedan para QA conjunta ED-109/116; TC-QR según CSV; suscriptores Realtime y el aislamiento para ED-110. El TC-ACC-04 tardío E2E no se declara aprobado hasta que ED-110 entregue esa lectura; un ID sembrado no la certifica | T-46, T-47 | pendiente |

### 11.3 Checkpoints

| Checkpoint | Al cerrar | Qué debe ser cierto |
| :--- | :--- | :--- |
| `C-7` | T-44 | Writer y transiciones verdes; guards ED-115 preservados; cierre tardío y default deny probados |
| `C-8` | T-45 | `access: checked_in/out` emite sin relectura; policy, grants, payload y rollback verificados |
| `C-9` | T-46/T-47 | Escenarios API de P1-7 verdes, incluida concurrencia, atomicidad, recurrencia, cierre tardío con ID sembrado y rechazo genérico de un ID `out` |
| `C-10` | T-48 | Checks y drift en verde, documentación alineada, límites QA explícitos y spec actualizada solo con evidencia; dependencia ED-110 registrada y E2E tardío no certificado sin la lista acotada |

### 11.4 Analyze y ejecución

- Cada escenario P1-7 tiene task y prueba: ingreso/doble ingreso/atomicidad en T-46; egreso/sin ingreso/doble egreso/cierre tardío en T-47; ID de fila `out` en T-44/T-47; recurrencia en T-47; RLS y auditoría en T-44/T-45.
- La lista de personas dentro fuera de día es dependencia bloqueante de ED-110. T-47 con ID sembrado verifica solo la API; C-10 no declara completo el E2E tardío hasta que ED-110 entregue la lectura acotada.
- `P-01` a `P-06` se verifican según plan §11.4; no hay requisito de spec sin task ni task sin historia.
- Se conservan las reglas de §5: test rojo causal antes de producción, una tarea a la vez y evidencia en `output/` no versionado. No se marca una task cerrada sin comando y salida real.
- No se crea `access: rejected`, no se implementa `programada → vencida`, no se agregan grants para `authenticated`/`anon` y no se construye panel. El aislamiento de suscriptores queda para ED-110.
- QA no se declara aprobada por este documento. Cualquier comentario en issues, commit, push o despliegue requiere autorización explícita de Kevin.

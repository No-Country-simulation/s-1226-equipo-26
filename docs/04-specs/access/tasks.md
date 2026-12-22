---
estado: pendiente
version: 0.3
fecha: 2026-12-21
---

# TASKS — ED-115 · accesos · pase QR firmado

> **Qué es:** el desglose ejecutable de `plan.md` (v0.6, aprobado el 2026-12-21). Se versiona en el PR de implementación, aparte del PR #43 (spec + plan): permite a otra persona retomar la feature sin preguntar por dónde iba.
> **Orden:** las tareas se ejecutan de arriba abajo; una fase no empieza hasta que la anterior está cerrada. Una tarea a la vez.
> **Regla:** una tarea que no se puede verificar sola está mal cortada. Una tarea sin historia detrás es trabajo inventado.
> **Test primero:** si la tarea cambia comportamiento, primero el test rojo por la razón correcta, después el diff mínimo que lo pone verde (P-04 · ATDD/TDD).

## 1. Resumen

| Campo | Valor |
| :--- | :--- |
| Feature | ED-115 · pase QR firmado, vigencia, reconsulta y un solo uso (issue #25) |
| Spec de referencia | `docs/04-specs/access/spec.md` · vigente en la rama (hash se completa al pushear) |
| Plan de referencia | `docs/04-specs/access/plan.md` · v0.6 · aprobado el 2026-12-21 (hash se completa al pushear) |
| Decisiones | frentes de issue #25 por vencimiento de plazo + decisiones de trabajo del área (detalle en spec §7 y plan §9) |
| Estado | Fase 1 implementada y aplicada en la base local principal; Fase 2 pendiente (comienza en T-10) |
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
| `T-10` | DTOs de entrada con `oneOf` | R-ACC-01, R-ACC-10 | `backend/src/models/visit.dto.ts` (nuevo): visita simple (ventana + `passWindow` opcional) / recurrente (`occurrences[]` min 1 máx 31, cada una con ventana y `passWindow` opcional); validaciones de frontera | unit (Vitest) con reloj inyectable: `validTo > validFrom`, `validFrom > now()` (instante igual o pasado → `400`), `passWindow` dentro de la visita o heredada, máx 31 → `400` con la ruta del campo (`recurrence.occurrences[i].validTo`, `passWindow.validFrom`, etc.) | T-01 | pendiente |
| `T-11` | Emisión del pase (`QrPassService.emitir`) | R-ACC-06, R-ACC-07 | `backend/src/services/qr-passes.service.ts` (nuevo) + función SQL de emisión con el dueño/permisos de T-05: nonce ≥ 128 bits, payload `v1.<passId>.<nonce>`, firma HMAC-SHA256, `token_hash`/`manual_code_hash` por HMAC de lookup, código manual de 6 dígitos; `INSERT ... ON CONFLICT DO NOTHING RETURNING` + reintento acotado dentro de la misma tx; `409` identificado al agotar reintentos | unit: token/código deterministas dado el nonce; integración: colisión forzada en el primer intento → el reintento inserta; reintentos agotados → `409` y rollback completo de la tx exterior; la app no puede ejecutar el `INSERT` sensible fuera de la función controlada | T-01, T-03, T-04, T-05 | pendiente |
| `T-12` | Creación de visitas + `POST /visits` | R-ACC-01, R-ACC-10 | `backend/src/services/visits.service.ts` y `backend/src/controllers/visits.controller.ts` (nuevos): membresía vigente, creación atómica de N visitas `programada` + N pases (uno por ocurrencia), eventos `visit: created` / `qr_pass: created` en la misma tx; en recurrencia, `visits.recurrence` guarda el objeto canónico de la ocurrencia (`validFrom`/`validTo`/`passWindow` efectivo), no una serie con estado; actualizar `docs/02-dominio/02-entidades.md` y `03-modelo-datos.md` con el formato canónico; respuesta `VisitCreated.items`; `@Roles(resident)` | integración: N ocurrencias → N visitas + N pases + N eventos, todo o nada (si falla una ocurrencia no queda ninguna); `recurrence` persistido es igual a la ocurrencia canónica y no es `NULL`; `403` sin membresía vigente; `items` con un elemento por ocurrencia | T-02, T-03, T-10, T-11 | pendiente |
| `T-13` | Titularidad de lecturas (solo creador) | R-ACC-02 | Migración RLS: predicado de creador en `app_visits_select` y `app_qr_passes_select`, repetido en el servicio; endpoints de metadatos `GET /visits`, `GET /visits/{id}`, `GET /visits/{id}/passes` (sin material) | integración: el creador lista y lee sus propias visitas/pases; `page`/`pageSize`/`unitId` paginan y filtran `GET /visits`; otro residente de la misma unidad no lee metadatos (`404`); admin y portería conservan sus ámbitos; `GET /visits/{id}/passes` no expone `qrToken`, `manualCode`, `nonce`, `tokenHash`, `manualCodeHash` ni hashes; la matriz `docs/02-dominio/05-rls-permisos.md` queda coherente | T-12 | pendiente |
| `T-14` | Reconsulta del material + endpoint de pase | R-ACC-02 | Función SQL controlada con el dueño/permisos de T-05 que verifica **primero creador y ámbito** y devuelve un resultado tipado: `no_visible` (sin datos), `no_vigente` (motivo, sin nonce) o `vigente` (nonce solo al backend). Endpoint `GET /visits/{id}/passes/{passId}`: el servicio mapea `no_visible` → `404` y `no_vigente` → `409`; si está vigente reconstruye token y código. El nonce nunca aparece como campo separado en DTO, log, error o evento; solo viaja dentro del token firmado del titular | integración: reconsulta sin escrituras devuelve material idéntico al emitido; pase propio usado, revocado, vencido o aún no vigente → `409`; pase ajeno, aunque no esté vigente → `404` sin revelar existencia; escaneo de campos/atributos de DTOs/logs/errores/eventos sin nonce separado (no se busca el substring dentro de `qrToken`) | T-11, T-13 | pendiente |
| `T-15` | Alineación del contrato OpenAPI | R-ACC-01, R-ACC-02, R-ACC-10 | `backend/src/config/sprint1.openapi.ts`: `VisitCreate.oneOf`, `passWindow` en ambas variantes, `maxItems: 31`, `VisitCreated.items`, `Visit.recurrence` canónico, reconsulta de T-14 y nota de `/porteria/visits/today` con día local; ningún campo público separado para nonce o hashes | contraste del OpenAPI contra los DTOs, servicios y rutas de T-10/T-12/T-14; escaneo de schemas sin `nonce`/`tokenHash`/`manualCodeHash` como campos separados; el token solo aparece como `qrToken` firmado para el titular | T-02, T-10, T-12, T-14 | pendiente |

### Fase 3 · P1-2 + P1-3 + P1-4 · Validación y consumo (R-ACC-03 a R-ACC-07)

> Fusión justificada: `validate`/`consume` son un único servicio que verifica las tres historias (un solo uso, ventana/lugar, equivalencia QR-manual); separarlas en fases duplicaría el mismo código y sus tests. Cada tarea cita las historias que verifica.

| ID | Tarea | Requisito | Qué cambia | Cómo se comprueba | Depende de | Estado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `T-30` | `QrPassService.validate(tx)` | R-ACC-04, R-ACC-05, R-ACC-06 (base de P1-2 y P2-6) | `qr-passes.service.ts`: formato estricto, firma válida con comparación de tiempo constante, fila real obtenida por hash (el payload nunca autoriza por sí solo); contraste de `declaredScope` (edificio/unidad declarados) con el pase y el turno ED-113; rechazos como **resultado tipado con motivo y `requestId` recibido del llamador**, no excepción | unit por motivo: vencido, antes de ventana, usado, revocado, manipulado (firma rota), código inexistente, discrepancia de edificio/unidad; integración: turno vigente exigido (RN-16) | T-03, T-11 | pendiente |
| `T-31` | `consume(tx)` y persistencia del validador | R-ACC-03, R-ACC-07 (P1-2 y P1-4) | `schema.prisma` + migración: `used_by_staff_id` nullable con relación a `Staff`; actualizar `docs/02-dominio/02-entidades.md` y `03-modelo-datos.md` con la columna y la relación; backfill de pases usados desde `access_events` cuando existe fuente y detención para remediación si no se puede determinar el actor (no se inventa). Función SQL controlada con el dueño/permisos de T-05 + `qr-passes.service.ts`: bloqueo de la visita padre, revalidación bajo bloqueo y `UPDATE` condicional `WHERE status='emitido' AND used_at IS NULL`, seteando `used_at`/`used_by_staff_id`; evento `qr_pass: used` en la misma tx; QR y código manual convergen. Devuelve resultado tipado de éxito o rechazo con `requestId` y, solo con ámbito autorizado, `usedAt`/`validatedByStaffId`; **no lanza excepción por rechazo de dominio**: el llamador mapea el error fuera de `RlsContextService.run` y confirma la tx; los errores inesperados sí se propagan y revierten | integración concurrente: dos presentaciones simultáneas (QR vs QR, QR vs manual) → exactamente un `used_at`/`used_by_staff_id` y un evento `used`; el segundo rechazo indica quién y cuándo usó primero sin filtrar datos entre ámbitos; migración con y sin fuente histórica; medición de rechazo < 1 s con datos sembrados (RNF-03) | T-05, T-30 | pendiente |

### Fase 4 · P1-5 · Cancelar la visita y revocar sus pases (R-ACC-08)

| ID | Tarea | Requisito | Qué cambia | Cómo se comprueba | Depende de | Estado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `T-20` | `VisitsService.cancel` + `POST /visits/{id}/cancel` | R-ACC-08 | `visits.service.ts` + controller + migración RLS/trigger según la matriz de T-05: la revocación solo es válida con la visita `cancelada` (reemplaza la política que también admite `programada`); restricción que rechaza cancelar si existe pase usado; la cascada solo revoca `emitido`; eventos `visit: cancelled` y `qr_pass: revoked` en la misma tx; rol residente creador o admin. **`POST /visits/{id}/cancel` es el endpoint de revocación por parte del residente que pide issue #25:** revoca en cascada los pases de la visita y cumple el criterio de aceptación «Un pase revocado no valida aunque esté dentro de su ventana»; no hay revocación individual (RN-31/spec §7-7) | integración: creador y admin cancelan; otro residente de la misma unidad → rechazado sin cambios; cancelar con pase usado → `409`; estado terminal no admite nueva transición; la cascada revoca solo `emitido`, cada uno con su evento; un pase revocado no valida aunque esté dentro de su ventana; las escrituras directas no saltean los guards | T-03, T-05, T-12 | pendiente |
| `T-33` | Carrera cancelación vs consumo | R-ACC-08, R-ACC-03 | Mismo orden de bloqueos (visita padre primero) en `cancel` y `consume`, con revalidación bajo bloqueo | integración concurrente en ambos órdenes: nunca quedan ambas aplicadas; la perdedora falla con su motivo | T-20, T-31 | pendiente |

### Fase 5 · P2-6 · El rechazo identificable queda en la bitácora (R-ACC-09)

| ID | Tarea | Requisito | Qué cambia | Cómo se comprueba | Depende de | Estado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `T-32` | Rechazos auditables vs irreconocibles | R-ACC-09 | `qr-passes.service.ts` + `audit.service.ts`: identificables (vencido, **aún no vigente**, usado, revocado, otro edificio/unidad) → evento `qr_pass: rejected` con el emisor operativo (turno en el edificio declarado; columnas `org_id`/`building_id`/`unit_id` = las reales del pase; motivo y ámbito declarado en payload). Cubre `validate` y `consume`, incluido el perdedor de una carrera. Irreconocibles (manipulado, código inexistente, otra org) → solo log técnico con el `requestId` recibido del llamador y categoría, nunca token/código/nonce/hashes/PII | integración: rechazo entre edificios persiste el evento con turno en el edificio declarado (`TC-QR-04`); rechazo antes de ventana persiste el suyo (`TC-QR-06`); el perdedor de dos consumos simultáneos deja su rechazo auditado y el llamador confirma la tx al mapear `409` fuera de `RlsContextService.run`; pase de otra org no genera evento ni fuga; escaneo de logs limitado a `requestId` + categoría y sin secretos (RNF-25) | T-03, T-30, T-31 | pendiente |

### Fase 6 · Cierre

| ID | Tarea | Requisito | Qué cambia | Cómo se comprueba | Depende de | Estado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `T-40` | `db:drift` + instalación limpia | P-02 | Verificación de todas las migraciones de la feature | `npm run db:drift` en verde; install desde cero y la API levanta | T-02, T-03, T-04, T-05, T-11, T-13, T-14, T-20, T-31 (todas las que crean SQL o migraciones) | pendiente |
| `T-41` | Spec al día al cerrar la feature | cierre | `spec.md` §6: `Estado` de cada `R-ACC-*` → implementado; §8 historial append | spec coherente con el código implementado | Fases 1–5 y T-40 | pendiente |
| `T-42` | Checks del repo + escaneo de secretos | P-05 | Comando único de checks del proyecto + revisión del diff | checks en verde; sin `QR_SECRET`, tokens ni códigos en el diff | Fases 1–5 y T-40 | pendiente |
| `T-43` | Cierre, comentarios y handoff de QA | cierre · issues #25/#26 | **Solo comentarios, sin editar el cuerpo de ninguna issue.** En #25: comentar lo entregado citando sus criterios — el «Endpoint de revocación por parte del residente» es `POST /visits/{id}/cancel` (T-20), que revoca en cascada los pases y cumple «Un pase revocado no valida aunque esté dentro de su ventana»; los `TC-QR-01` a `06` del DoD se cierran con ED-116 (#26), asignada a Kevin y que arranca al terminar ED-115, así que #25 permanece abierta hasta que QA los apruebe. En #26: comentar el contrato de resultado/commit/`requestId` y la guarda `programada → en_curso/finalizada`. Informar commit a QA/compose solo cuando corresponda. PR #43 contiene solo spec + plan; `tasks.md` y la implementación van en un PR aparte | comentario en #25 con los criterios citados y la dependencia de ED-116 para TC-QR; #25 no se marca Done hasta que QA cierre TC-QR-01 a 06 con ED-116; #26 recibe el contrato y la guarda; evidencias en `output/` (no versionadas) | T-41, T-42 | pendiente |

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

---
estado: aprobado
version: 1.1
fecha: 2026-12-31
---

# TASKS — TICKETS

> **Orden:** ejecutar de arriba abajo; una tarea a la vez. `T-00` dejó alineadas las fuentes y la revisión final quedó aprobada el 2026-12-31 para iniciar desde `T-01`.
> **Regla:** test primero (`P-04`) en toda tarea que cambia comportamiento. Los cambios en BD se verifican en base desechable antes de tocar la base local principal.
> **Regla anti-mocks superficiales:** en los E2E (`T-02`, `T-03`, `T-05`, `T-06`, `T-07`) **solo se simula `SUPABASE_CLIENT`**. Prohibido mockear `PrismaService`, `RlsContextService`, `AuditService`, `AuthGuard` o `RolesGuard`, y prohibido usar datos hardcodeados que sustituyan consultas reales. Todo E2E corre contra PostgreSQL desechable con toda la cadena de migraciones y conectando como `ediflow_app` (sin `BYPASSRLS`).

## 1. Resumen

| Campo | Valor |
| :--- | :--- |
| Feature | ED-212 · Tickets unificado (issue #56), ED-217 (#91), eventos ED-213 |
| Spec de referencia | `docs/04-specs/tickets/spec.md` (v1.0, aprobado) |
| Plan de referencia | `docs/04-specs/tickets/plan.md` (v1.1, aprobado) |
| Excepción G2 | **Adjuntos fuera de esta entrega** (follow-up con dueño y fecha a registrar en issue #56) |
| Estado | `implementado (pendiente QA ED-215 y firma G2 adjuntos)` — 10 de 10 tareas cerradas (`T-00` a `T-09`) |

## 2. Fases

### Fase 0 · Alineación documental previa

| ID | Tarea | Requisito | Qué cambia | Cómo se comprueba | Depende de | Estado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `T-00` | Alinear fuentes de requisitos y dominio | R-TIC-01 a R-TIC-10 | Editar `docs/01-requerimientos/04-rf.md` (`RF-18`, `RF-22`), `06-reglas-negocio.md` (`RN-03`, `RN-16`, `RN-18`, `RN-27..29`), `07-casos-uso.md` (`UC-16`) y `docs/02-dominio/02-entidades.md`, `03-modelo-datos.md`, `04-estados.md`, `05-rls-permisos.md` para que coincidan con `spec.md` (3 estados, sin `closed_at`, `unit_id` nullable, Portería solo crea, SLA 24/72/120 h derivado, membresía vencida conserva propios, `commented`, `authorPersonId`) | Búsqueda estática sin contradicciones (`nuevo`/`asignado`/`en_progreso`/`cerrado`/`closed_at`/`vista de aging`/`propuesta` en secciones de tickets) | — | cerrada |

### Fase 1 · Fundaciones (esquema, RLS y auditoría operativa)

| ID | Tarea | Requisito | Qué cambia | Cómo se comprueba | Depende de | Estado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `T-01` | Migración 1 (parte A): esquema de tickets y comentarios | R-TIC-01, R-TIC-02 · P-02, P-03 | `backend/prisma/schema.prisma` + migración 1: precheck de tabla vacía + enum `ticket_status` (`abierto`, `en_curso`, `resuelto`, default `abierto`), drop `closed_at`, `unit_id` nullable en `tickets` y `ticket_comments`, **FK directa `tickets(org_id, building_id) → buildings(org_id, id)`**, nuevo `UNIQUE (org_id, building_id, id)` en `tickets` (**manteniendo** el `UNIQUE` de 4 columnas para no tocar `attachments`), FK de `ticket_comments` a 3 columnas + trigger de coherencia de `unit_id` con el padre | Crear una base temporal `ediflow_verify_tickets` en el Postgres de Supabase CLI (`127.0.0.1:54322`, mismo motor de `.github/workflows/ci.yml` — **sin tocar la base `postgres` principal**); correr `DIRECT_URL=postgresql://postgres:postgres@127.0.0.1:54322/ediflow_verify_tickets npm run db:deploy` y `npm run db:drift` con esa misma `DIRECT_URL`, y al final `DROP DATABASE`. Probar ticket y comentario de área común válidos; edificio/ticket inexistente o unidad distinta (fallan); y `attachments` intacta: attachment válido conserva su ruta y ticket inexistente sigue rechazado | T-00 | cerrada |
| `T-02` | Migración 1 (parte B): grants, RLS y trigger de tickets/comentarios | R-TIC-02, R-TIC-03, R-TIC-04, R-TIC-05, R-TIC-06, R-TIC-08 · P-01, P-02 | En la misma migración 1: grants de `INSERT` (**incluyendo `created_at` y `updated_at`**) y `UPDATE` por columna a `ediflow_app`; `app_tickets_select`/`insert`/`update`; `app_ticket_comments_select`/`insert`; trigger `tickets_app_update_guard` (**default-deny** para roles `<> 'ediflow_app'`, transiciones válidas, `resolved_at` consistente siempre, **desasignación a `NULL` prohibida**, `staff.is_active` y `people.is_active` del mismo edificio solo cuando cambia `assigned_to_person_id`) | E2E SQL con `ediflow_app`: `porter` inserta en su edificio con turno pero no lee ni comenta; `resident` lee propios (incl. membresía vencida) + unidades vigentes y no otra unidad; `admin` asigna/reasigna A→B solo con staff y persona activos; `resident`/`porter` no actualizan: `42501` o `rowCount=0`, siempre con la fila intacta; desasignar a `NULL` rechazado; cambio de estado en ticket cuyo staff se desactivó después sí pasa; transición inválida, cambio de `type` y `UPDATE`/`DELETE` de comentario rechazados | T-01 | cerrada |
| `T-03` | Migración 2 + TypeScript: auditoría operativa de `ticket` | R-TIC-09 · P-01, P-02 | `backend/src/models/audit-event.model.ts` (agregar `'commented'` y mover `ticket` a `OperationalAuditEventKind`), `backend/src/services/audit.service.ts` (rutear `'ticket'` a `emit_operational_event`), y migración 2 extendiendo `ediflow_operational_audit_writer`, `audit_writer_operational_events_insert` y `emit_operational_event` según la matriz exacta rol × acción × `unit_id` (`plan.md` §4.3) | unit de `AuditService` y de tipos (`ticket` operativo, fuera del administrativo) + E2E en base desechable: las 4 acciones persisten y devuelven `{ id }` sin `findUniqueOrThrow` para `admin`, `resident` (`created` unidad/área común, `commented`) y `porter` (`created` unidad/área común con turno); `porter` rechazado en `commented`/`assigned`/`status_changed` y sin turno; `resident` rechazado en `assigned`/`status_changed`; comentario inexistente/ajeno rechazado; UUID mal formado → `42501`, nunca `22P02`, y UUID válido en mayúsculas derivando su forma canónica; `en_curso→abierto` y `resuelto→abierto` sin evento; regresión de `visit`/`qr_pass`/`access`; rollback forzado en cada una de las 4 acciones | T-02 | cerrada |

### Fase 2 · P1 · Dominio puro, creación y lectura (R-TIC-01 a R-TIC-07, R-TIC-10)

| ID | Tarea | Requisito | Qué cambia | Cómo se comprueba | Depende de | Estado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `T-04` | Modelos, parsers y reglas puras (transiciones + SLA) | R-TIC-01, R-TIC-06, R-TIC-07, R-TIC-10 · RNF-21 · P-04, P-06 | `backend/src/models/ticket.model.ts`: parsers estrictos (creación, filtros, asignación, transición, comentario), `assertTicketTransition(from, to)` para la matriz completa (3×3), `computeSlaDueAt(priority, from)` (`24/72/120 h`) y `deriveSlaState(...)` (`now > slaDueAt` es `vencido`) | unit (Vitest) probando **todas** las 9 transiciones (4 válidas, 5 inválidas incl. mismo estado), los 3 SLA, `slaState` detenido al resolver/reiniciado al reabrir, borde exacto `now == slaDueAt` (`en_plazo`), y distinción `400` (campo/catálogo inválido) vs `409` (transición prohibida) | — | cerrada |
| `T-05` | Servicio y controller: crear (`POST /tickets`) y consultar (`GET /tickets`, `GET /tickets/:id`) | R-TIC-01, R-TIC-02, R-TIC-03, R-TIC-04, R-TIC-07, R-TIC-09, R-TIC-10 · P-01, P-04 | `backend/src/services/tickets.service.ts`, `backend/src/controllers/tickets.controller.ts` y registro en `app.module.ts`. Creación con `created_at`/`updated_at`/`sla_due_at` desde el servicio vía `$executeRaw` **sin `RETURNING`** + evento `created` en la misma tx. Listado con `buildingId` opcional y filtros (`type`, `status`, `priority`, `unitId`, `assignedToPersonId`) | E2E HTTP real (solo `SUPABASE_CLIENT` simulado): 3 tipos y filtro `type`; área común por `admin`/`resident`/`porter` con evento `created` (`unit_id = NULL`); edificio inexistente/otra org → rechazado; `resident` sin membresía en unidad → `403`; `resident` con membresía vencida conserva lectura de sus tickets propios; `porter` crea `201` con turno y recibe `403` fuera de turno y en `GET /tickets` y `GET /tickets/:id`; `admin` ve org y filtra `buildingId`; rechazo no emite evento | T-03, T-04 | cerrada |
| `T-06` | Asignación (`PATCH /tickets/:id/assign`) y transiciones (`PATCH /tickets/:id/status`) | R-TIC-05, R-TIC-06, R-TIC-07, R-TIC-09 · P-01, P-04 | Endpoints y métodos de servicio exclusivos de `admin` (`updated_at` explícito); validación previa de `staff.is_active` y `people.is_active` del mismo edificio (`400`, sin exigir turno vigente); sin desasignación (`400`); validación de estado mal formado (`400`) vs transición prohibida (`409`); actualización atómica de `resolvedAt`/`slaDueAt` + eventos `assigned` / `status_changed` en la misma tx | E2E HTTP: `resident` y `porter` reciben `403`; asignar persona no-staff, inactiva, de otro edificio o `null` → `400` sin evento; asignar staff válido no cambia estado y emite `assigned`; `status` fuera de catálogo → `400`; salto `abierto → resuelto` atómico; `resuelto → en_curso` limpia `resolvedAt`, recalcula SLA y registra actor; transición inválida → `409` sin evento; rollback si falla auditoría | T-05 | cerrada |

### Fase 3 · P2 · Comentarios con evento (R-TIC-08, R-TIC-09)

| ID | Tarea | Requisito | Qué cambia | Cómo se comprueba | Depende de | Estado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `T-07` | Comentarios (`POST /tickets/:id/comments`) y listado en detalle | R-TIC-08, R-TIC-09, R-TIC-10 · P-01, P-04 | Endpoint y método de servicio para `admin` y `resident` con visibilidad del ticket; `created_at` desde el servicio; contenido no vacío tras `trim`; emisión de `ticket: 'commented'` con `{ commentId }` en la misma tx; `GET /tickets/:id` devuelve `comments` con **solo `authorPersonId`** ordenados `created_at ASC, id ASC` (sin `authorName` ni `SECURITY DEFINER`) | E2E HTTP real: `admin` y `resident` con acceso crean comentario `201` y dejan evento `commented`; `resident` lee `GET /tickets/:id` en orden cronológico con solo `authorPersonId`; `resident` sin acceso recibe `404`; `porter` recibe `403`; contenido vacío → `400`; intento de editar/borrar → rechazado; fallo forzado de auditoría revierte el comentario; rechazo no emite evento | T-05 | cerrada |

### Fase 4 · Cierre, OpenAPI y alineación documental

| ID | Tarea | Requisito | Qué cambia | Cómo se comprueba | Depende de | Estado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `T-08` | Contrato OpenAPI de tickets | R-TIC-01 a R-TIC-10 · P-06 | `backend/src/config/tickets.openapi.ts` + anotaciones Swagger en `tickets.controller.ts` | Swagger servido en runtime coincide con DTOs, roles y códigos (`400`, `401`, `403`, `404`, `409`) | T-06, T-07 | cerrada |
| `T-09` | Verificación de cierre, historial y hand-off QA | R-TIC-01 a R-TIC-10 | Actualizar `spec.md` (`Estado` e historial) con commits y evidencia; enlazar casos `TC-xx` en `ED-215` (sin adjuntos). Aplicar migraciones en la base local principal **solo con autorización explícita** | `npm run lint`, `npm run build`, `npm test`, E2E focused de tickets en base desechable y `db:drift` contra la base temporal `ediflow_verify_tickets` (o la principal si se autorizó) pasan; QA recibe commit y tabla de transiciones | T-08 | cerrada |

## 3. Checkpoints

Se revisa antes de seguir; si uno falla, se corrige y se vuelve a pasar. `T-00` es el prerrequisito documental, no un checkpoint de código.

| Checkpoint | Al cerrar | Qué debe ser cierto | Estado |
| :--- | :--- | :--- | :--- |
| `C-1` | Fase 1 · `T-01` a `T-03` | Esquema de 3 estados y unidad opcional; FKs y `attachments` preservada; RLS/guards por rol; matriz de auditoría con payload derivado y scope NULL-safe; transiciones inválidas sin evento; rollback SQL de las 4 acciones; deploy/drift limpios | cerrada |
| `C-2` | Fase 2 · `T-04` a `T-06` | Matriz 3×3 y SLA unitarios; crear/leer por HTTP con ámbito y evento atómico; asignar/cambiar estado con `400`/`403`/`404`/`409`, responsable válido y rollback | cerrada |
| `C-3` | Fase 3 · `T-07` | Admin/residente visible comenta con evento atómico; comentarios ordenados y solo `authorPersonId`; Porter, vacío o ticket invisible rechazan sin escrituras; rollback de auditoría | cerrada |
| `C-4` | Fase 4 · `T-08`/`T-09` | OpenAPI coincide con DTOs/rutas; spec §6/§8 e historial al día; checks focused, build, lint, drift y secretos en verde; handoff `TC-xx` y límites explícitos | cerrada |

## 4. Analyze y trazabilidad

| Requisito | Tasks que lo cubren | Checkpoints |
| :--- | :--- | :--- |
| `R-TIC-01` | `T-01`, `T-04`, `T-05`, `T-08` | `C-1`, `C-2`, `C-4` |
| `R-TIC-02` | `T-01`, `T-02`, `T-05`, `T-07` | `C-1`, `C-2`, `C-3` |
| `R-TIC-03` | `T-02`, `T-05`, `T-07` | `C-1`, `C-2`, `C-3` |
| `R-TIC-04` | `T-02`, `T-05` | `C-1`, `C-2` |
| `R-TIC-05` | `T-02`, `T-06` | `C-1`, `C-2` |
| `R-TIC-06` | `T-02`, `T-03`, `T-04`, `T-06` | `C-1`, `C-2` |
| `R-TIC-07` | `T-04`, `T-05`, `T-06` | `C-2` |
| `R-TIC-08` | `T-02`, `T-07` | `C-1`, `C-3` |
| `R-TIC-09` | `T-03`, `T-05`, `T-06`, `T-07` | `C-1`, `C-2`, `C-3` |
| `R-TIC-10` | `T-04`, `T-05`, `T-06`, `T-07`, `T-08` | `C-2`, `C-3`, `C-4` |

Cada tarea cuelga de una historia y declara su prueba en §2. No hay requisitos huérfanos ni tareas sin historia. El cierre de toda la feature se concentra en `T-09`/`C-4`.

## 5. Ejecución, verificación y límites

- **Una tarea, un cambio.** Trabajo no previsto se agrega como task; no se cuela en el mismo diff.
- **Test primero:** si cambia comportamiento, primero falla por la razón correcta y después entra el diff mínimo.
- **Test congelado inimplementable:** no se reescribe en silencio; se documenta el bloqueo y se devuelve a quien aprobó la spec.
- **Plan insuficiente:** se corrige `plan.md`; no se improvisa arquitectura en código.
- Al cerrar una task se cambia su `Estado`; al cerrar la feature se actualiza `spec.md` §6/§8 en `T-09`.

Comprobación actual de `C-1`, desde `backend/`:

```bash
DIRECT_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres npm run test:e2e -- test/tickets-rls.e2e-spec.ts test/tickets-schema.e2e-spec.ts test/tickets-audit.e2e-spec.ts test/tickets-audit-atomicity.e2e-spec.ts
DIRECT_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres npm run test:e2e -- test/audit-operational.e2e-spec.ts test/access-audit.e2e-spec.ts test/qr-pass-rejection-audit.e2e-spec.ts
npm test
npm run build
npm run lint
npx tsc --noEmit --incremental false --pretty false
npx prisma validate
```

Resultado registrado: **74/74** focused, **28/28** de preservación y **299/299** unitarios, sin tests focused omitidos; build, `tsc`, lint y Prisma válidos, y drift sin diferencias. Los logs quedan en `output/ED-212-*`, no versionado.

Comprobación de `C-2` (`T-04` a `T-06`), desde `backend/`:

```bash
npm test
DIRECT_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres npm run test:e2e -- test/tickets-rls.e2e-spec.ts test/tickets-schema.e2e-spec.ts test/tickets-audit.e2e-spec.ts test/tickets-audit-atomicity.e2e-spec.ts test/tickets-create-read.e2e-spec.ts test/tickets-assign-status.e2e-spec.ts
DIRECT_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres npm run test:e2e -- test/audit-operational.e2e-spec.ts test/access-audit.e2e-spec.ts test/qr-pass-rejection-audit.e2e-spec.ts
npm run build
npm run lint
npx tsc --noEmit --incremental false --pretty false
npx prisma validate
```

Resultado registrado en `C-2`: **127/127** focused de tickets (74 de `C-1` + 53 nuevos: 30 en `tickets-create-read.e2e-spec.ts` y 23 en `tickets-assign-status.e2e-spec.ts`), **28/28** de preservación y **359/359** unitarios (299 previos + 60 de `ticket.model.spec.ts`), sin tests focused omitidos; build, `tsc`, lint (0 errores; 1 warning pre-existente en `test/visits-read.e2e-spec.ts`, archivo no tocado) y Prisma válidos. Rojo causal de los tests nuevos verificado contra `HEAD`: todos fallan por ruta inexistente (`expected 404 to be …`), cero imports rotos.

Decisiones de implementación registradas en `C-2` (detalle en la cabecera de `test/tickets-create-read.e2e-spec.ts`):

- **403 uniforme anti-oráculo en `POST /tickets`** para rechazos de ámbito (edificio/unidad inexistente, de otra org, sin membresía o sin turno), siguiendo el patrón ya certificado en `visits-create` y `porteria-today` vía `can_access_*`; bajo RLS esos casos son indistinguibles sin una función `SECURITY DEFINER` nueva (migración, fuera de `C-2`). `plan.md` §4.1 listaba `404` para «inexistente» en creación: desviación documentada, pendiente de alinear el plan (ver `output/issues.md`). El `404` vive en `GET`/`PATCH` por id, donde RLS oculta la fila.
- **Fallo del emisor de auditoría = `500`** (`InternalServerErrorException`), distinto del rechazo de ámbito (`403`): los tests de rollback fijan código, mensaje y cero escrituras/eventos, con falla real inyectada por `REVOKE EXECUTE` (no mock).

Comprobación de `C-3` (`T-07`), desde `backend/`:

```bash
DIRECT_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres npm run test:e2e -- test/tickets-comments.e2e-spec.ts
DIRECT_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres npm run test:e2e -- test/tickets-rls.e2e-spec.ts test/tickets-schema.e2e-spec.ts test/tickets-audit.e2e-spec.ts test/tickets-audit-atomicity.e2e-spec.ts test/tickets-create-read.e2e-spec.ts test/tickets-assign-status.e2e-spec.ts
npm test
npm run build
npm run lint
npx tsc --noEmit --incremental false --pretty false
```

Resultado registrado en `C-3`: **10/10** nuevos en `tickets-comments.e2e-spec.ts` (**137/137** focused de tickets sumando los 127 de `C-1`/`C-2`), **359/359** unitarios, `build`, `tsc` y `lint` (0 errores; 1 warning pre-existente en `test/visits-read.e2e-spec.ts`) en verde. Rojo causal verificado antes de tocar producción: 9/10 tests fallan por comportamiento (`404` por ruta inexistente `POST /tickets/:id/comments` y `comments` ausente en `GET /tickets/:id`; solo pasa la comprobación de que `PATCH`/`DELETE` de comentarios no están expuestos). Auditoría independiente de `C-3`: **APROBADO**.

Comprobación de `C-4` (`T-08` y `T-09`), desde `backend/`:

```bash
npm test
DIRECT_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres npm run test:e2e -- test/tickets-rls.e2e-spec.ts test/tickets-schema.e2e-spec.ts test/tickets-audit.e2e-spec.ts test/tickets-audit-atomicity.e2e-spec.ts test/tickets-create-read.e2e-spec.ts test/tickets-assign-status.e2e-spec.ts test/tickets-comments.e2e-spec.ts
DIRECT_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres npm run test:e2e -- test/audit-operational.e2e-spec.ts test/access-audit.e2e-spec.ts test/qr-pass-rejection-audit.e2e-spec.ts
npm run build
npm run lint
npx tsc --noEmit --incremental false --pretty false
npx prisma validate
# + db:deploy y db:drift sobre base desechable ediflow_verify_tickets (DROP en finally)
```

Resultado registrado en `C-4`: **364/364** unitarios (28 archivos, incl. 60 de `ticket.model.spec.ts` y 5 nuevos de `tickets.openapi.spec.ts` con rojo causal 5/5 previo), **137/137** focused de tickets (7 archivos), **28/28** de preservación (3 archivos), `build`, `tsc`, `lint` (0 errores; 1 warning pre-existente en `test/visits-read.e2e-spec.ts`), `prisma validate`, y `db:deploy` + `db:drift` sin diferencias en `ediflow_verify_tickets` (`DROP DATABASE` ejecutado al final). Escaneo de secretos (`P-05`): limpio (0 secretos reales; solo stub de prueba `t07-test-only-service-role`). Evidencia resumida en `output/ED-212-c3-c4/LEEME.md`.

Hand-off QA (`ED-215`):

- **Commits:** `C-1` (`f6b73f1`, `985f35c`, `3a4de44`, `6f28b15`), `C-2` (`96b9bd1`, `b041ded`), `C-3` (`77f4329`) y `C-4` (commit de cierre de `T-08`/`T-09`).
- **Base local principal `postgres`:** **no se aplicaron migraciones** (se verificó solo sobre bases desechables); requiere autorización explícita para migrar `postgres`.
- **Excepción G2:** adjuntos de tickets fuera de esta entrega (follow-up pendiente de firma con dueño y fecha en issue #56).
- **Tabla de transiciones 3×3 (`RN-27`, `PATCH /tickets/:id/status`, solo `admin`):**
  - Permitidas (`200`): `abierto → en_curso`, `abierto → resuelto` (fija `resolvedAt`, detiene SLA), `en_curso → resuelto` (fija `resolvedAt`, detiene SLA), `resuelto → en_curso` (reapertura: limpia `resolvedAt`, reinicia plazo SLA completo y registra actor).
  - Prohibidas (`409`, sin evento): `abierto → abierto`, `en_curso → abierto`, `en_curso → en_curso`, `resuelto → abierto`, `resuelto → resuelto`.
  - Catálogo inválido (`400`, sin evento): cualquier valor fuera de `abierto | en_curso | resuelto`.
- **Desviación conocida para QA:** `POST /tickets` responde `403` uniforme anti-oráculo ante edificio/unidad inexistente, de otra org, sin membresía o sin turno (triado en `output/issues.md` para alinear `plan.md` §4.1).

| Límite | Estado actual | Dónde se cierra |
| :--- | :--- | :--- |
| E2E global | No certificado: hay specs que exigen la base principal sembrada y variables `SEED_AUTH_*` ausentes; no se presenta como verde | `T-09`/entorno de QA |
| Idempotencia ante replay | Abierta: llamadas repetidas pueden duplicar eventos. No se añaden unicidades sin una clave de operación; reasignaciones A→B→A y reaperturas pueden ser legítimas | Diseño en `T-05`/`T-06`/`T-07` antes de prometer exactamente un evento ante reintentos |
| Adjuntos G2 | Fuera de alcance; FK/visibilidad de adjuntos en área común requiere follow-up con dueño y fecha en issue #56 | Follow-up antes de cerrar G2 |
| QA manual | Los `TC-xx` no se declaran aprobados por esta documentación | `ED-215` y `T-09` |

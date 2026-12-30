---
estado: borrador
version: 0.1
fecha: 2026-12-30
---

# TASKS — TICKETS

> **Orden:** ejecutar de arriba abajo; una tarea a la vez. No iniciar implementación hasta que `spec.md`, `plan.md` y este archivo estén aprobados por PM/TL.
> **Regla:** test primero (`P-04`) en toda tarea que cambia comportamiento. Los cambios en BD se verifican en base desechable antes de tocar la base local principal.

## 1. Resumen

| Campo | Valor |
| :--- | :--- |
| Feature | ED-212 · Tickets unificado (issue #56), ED-217 (#91), eventos ED-213 |
| Spec de referencia | `docs/04-specs/tickets/spec.md` (v0.1, borrador) |
| Plan de referencia | `docs/04-specs/tickets/plan.md` (v0.1, borrador) |
| Excepción G2 | **Adjuntos fuera de esta entrega** (follow-up con dueño y fecha a registrar en issue #56) |
| Estado | `borrador` — 0 de 9 tareas iniciadas |

## 2. Fases

### Fase 1 · Fundaciones (esquema, RLS y auditoría operativa)

| ID | Tarea | Requisito | Qué cambia | Cómo se comprueba | Depende de | Estado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `T-01` | Migración de esquema de tickets y comentarios | R-TIC-01, R-TIC-02 · P-02, P-03 | `backend/prisma/schema.prisma` + migración nueva: enum `ticket_status` (`abierto`, `en_curso`, `resuelto`, default `abierto`), drop `closed_at`, `unit_id` nullable en `tickets` y `ticket_comments`, nuevo `UNIQUE (org_id, building_id, id)` en `tickets` (**manteniendo** el `UNIQUE` de 4 columnas para no tocar `attachments`), FK de `ticket_comments` a 3 columnas + trigger de coherencia de `unit_id` con el padre | `prisma migrate deploy` y `db:drift` limpios en base desechable; insertar ticket sin `unit_id` y comentario con `unit_id` distinto falla; `attachments` sigue intacta | — | pendiente |
| `T-02` | Grants, RLS y trigger de tickets/comentarios | R-TIC-02, R-TIC-03, R-TIC-04, R-TIC-05, R-TIC-06, R-TIC-08 · P-01, P-02 | En la misma migración (o consecutiva): grants mínimos por columna a `ediflow_app`; `app_tickets_select`/`insert`/`update`; `app_ticket_comments_select`/`insert`; trigger `tickets_app_update_guard` (transiciones válidas + `resolved_at` + `staff.is_active` y `people.is_active` del mismo edificio **solo cuando cambia `assigned_to_person_id`**, sin exigir turno vigente) | E2E SQL con `ediflow_app`: `porter` inserta en su edificio con turno pero no lee ni comenta; `resident` lee propios + unidades vigentes y no otra unidad; `admin` asigna solo staff y persona activos del mismo edificio; cambio de estado en ticket cuyo staff se desactivó después sí pasa; transición inválida rechazada | T-01 | pendiente |
| `T-03` | Auditoría operativa de `ticket` (`created`, `assigned`, `status_changed`, `commented`) | R-TIC-09 · P-01, P-02 | `backend/src/models/audit-event.model.ts` (agregar `'commented'` y mover `ticket` a `OperationalAuditEventKind`), `backend/src/services/audit.service.ts` (rutear `'ticket'` a `emit_operational_event`), y migración SQL extendiendo `GRANT SELECT`/políticas de `ediflow_operational_audit_writer`, `audit_writer_operational_events_insert` y `emit_operational_event` | unit de `AuditService` + E2E en base desechable: las 4 acciones persisten y devuelven `{ id }` sin `findUniqueOrThrow` para `admin`, `resident` (`created`, `commented`) y `porter` (solo `created`); `porter` rechazado en `commented`/`assigned`/`status_changed`; `resident` rechazado en `assigned`/`status_changed`; comentario inexistente o de otro ticket rechazado; rollback si falla auditoría | T-02 | pendiente |

### Fase 2 · P1 · Dominio puro, creación y lectura (R-TIC-01 a R-TIC-07, R-TIC-10)

| ID | Tarea | Requisito | Qué cambia | Cómo se comprueba | Depende de | Estado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `T-04` | Modelos, parsers y reglas puras (transiciones + SLA) | R-TIC-01, R-TIC-06, R-TIC-07, R-TIC-10 · RNF-21 · P-04, P-06 | `backend/src/models/ticket.model.ts`: parsers estrictos (creación, filtros, asignación, transición, comentario), `assertTicketTransition(from, to)` para la matriz completa (3×3), `computeSlaDueAt(priority, from)` (`24/72/120 h`) y `deriveSlaState(...)` | unit (Vitest) probando **todas** las 9 transiciones (4 válidas, 5 inválidas incl. mismo estado), los 3 SLA, `slaState` detenido al resolver/reiniciado al reabrir, y rechazo `400` con el campo afectado | — | pendiente |
| `T-05` | Servicio y controller: crear (`POST /tickets`) y consultar (`GET /tickets`, `GET /tickets/:id`) | R-TIC-01, R-TIC-02, R-TIC-03, R-TIC-04, R-TIC-07, R-TIC-09, R-TIC-10 · P-01, P-04 | `backend/src/services/tickets.service.ts`, `backend/src/controllers/tickets.controller.ts` y registro en `app.module.ts`. Creación vía `$executeRaw` **sin `RETURNING`** (soporta `porter` sin `SELECT`) + evento `created` en la misma tx. Listado con `buildingId` opcional, filtros (`type`, `status`, `priority`, `unitId`, `assignedToPersonId`) y paginación | E2E HTTP real (solo `SUPABASE_CLIENT` simulado): 3 tipos en mismo endpoint y filtro `type`; área común sin unidad; `porter` crea `201` en su edificio con turno y `403` fuera de turno/en `GET`; `resident` ve solo propios + unidades vigentes; `admin` ve toda su org y filtra por `buildingId`; evento `created` persistido | T-03, T-04 | pendiente |
| `T-06` | Asignación (`PATCH /tickets/:id/assign`) y transiciones (`PATCH /tickets/:id/status`) | R-TIC-05, R-TIC-06, R-TIC-07, R-TIC-09 · P-01, P-04 | Endpoints y métodos de servicio exclusivos de `admin`; validación previa de `staff.is_active` y `people.is_active` del mismo edificio (`400`, sin exigir turno vigente); validación de transición (`409`); actualización atómica de `resolvedAt`/`slaDueAt` + eventos `assigned` / `status_changed` en la misma tx | E2E HTTP: `resident` y `porter` reciben `403` al asignar o cambiar estado; asignar persona no-staff, inactiva o de otro edificio → `400`; asignar staff válido no cambia estado y emite `assigned`; salto `abierto → resuelto` atómico; `resuelto → en_curso` limpia `resolvedAt`, recalcula SLA y registra actor; transición inválida → `409` sin evento | T-05 | pendiente |

### Fase 3 · P2 · Comentarios con evento (R-TIC-08, R-TIC-09)

| ID | Tarea | Requisito | Qué cambia | Cómo se comprueba | Depende de | Estado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `T-07` | Comentarios (`POST /tickets/:id/comments`) y listado en detalle | R-TIC-08, R-TIC-09, R-TIC-10 · P-01, P-04 | Endpoint y método de servicio para `admin` y `resident` con visibilidad del ticket; contenido no vacío tras `trim`; emisión de `ticket: 'commented'` con `{ commentId }` en la misma tx; `GET /tickets/:id` devuelve `comments` ordenados por `created_at ASC` | E2E HTTP: `admin` y `resident` con acceso crean comentario `201` y dejan evento `commented`; `resident` sin acceso recibe `404`; `porter` recibe `403`; contenido vacío → `400`; fallo forzado de auditoría revierte el comentario | T-05 | pendiente |

### Fase 4 · Cierre, OpenAPI y alineación documental

| ID | Tarea | Requisito | Qué cambia | Cómo se comprueba | Depende de | Estado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `T-08` | Contrato OpenAPI de tickets | R-TIC-01 a R-TIC-10 · P-06 | `backend/src/config/tickets.openapi.ts` + anotaciones Swagger en `tickets.controller.ts` | Swagger servido en runtime coincide con DTOs, roles y códigos (`400`, `401`, `403`, `404`, `409`) | T-06, T-07 | pendiente |
| `T-09` | Avisos en docs viejos + verificación de cierre y hand-off QA | R-TIC-01 a R-TIC-10 | Renglón de aviso arriba de `docs/01-requerimientos/06-reglas-negocio.md`, `docs/02-dominio/02-entidades.md`, `03-modelo-datos.md`, `04-estados.md` y `05-rls-permisos.md` apuntando a `docs/04-specs/tickets/spec.md`; actualizar `spec.md` (`Estado` e historial) con commits y evidencia; `lint`, `build`, unitarios y E2E en verde; `db:drift` limpio | `npm run lint`, `npm run build`, `npm test`, E2E focused de tickets y `npm run db:drift` pasan; aviso presente en los docs viejos; QA recibe commit y tabla de transiciones para `ED-215` (sin adjuntos) | T-08 | pendiente |

---
estado: aprobado
version: 1.1
fecha: 2026-12-31
---

# PLAN — TICKETS · cómo se construye

> **Fuente de comportamiento:** `docs/04-specs/tickets/spec.md` (v1.0, aprobado). Este documento cita `R-TIC-nn`, `RF-xx`, `RN-xx` y `UC-xx`; no los reescribe.
> **Premisa:** redactado y contrastado contra el código real del repositorio. La v1.0 se aprobó el 2026-12-31 tras ejecutar `T-00`; la v1.1 se aprobó el mismo día y solo precisa `RN-27` y organiza la salida por checkpoints.

## 1. Resumen

| Campo | Valor |
| :--- | :--- |
| Feature | ED-212 · Tickets unificado (issue #56), con alcance de portería alineado a ED-217 (#91) y eventos de comentarios (ED-213) |
| Spec de referencia | `docs/04-specs/tickets/spec.md` (v1.0, aprobado) |
| Estado | `aprobado` (v1.1, 2026-12-31) |
| Fuera de esta entrega | Adjuntos (Storage, `multer`, `attachments`), listado/seguimiento de portería, edición/borrado de tickets y comentarios, UI |

## 2. Contraste con el código actual

| Requisito | Qué existe hoy (`archivo:línea`) | Brecha / veredicto |
| :--- | :--- | :--- |
| `R-TIC-01` | `TicketType`, `TicketPriority`, `TicketStatus` (5 valores: `nuevo, asignado, en_progreso, resuelto, cerrado`) y `Ticket.closedAt` (`backend/prisma/schema.prisma:362-403`). Trigger `tickets_type_immutable` ya existe (`backend/prisma/migrations/20261215182753_initial_schema/migration.sql:733-744`). | Migrar `ticket_status` a 3 valores (`abierto`, `en_curso`, `resuelto`, default `abierto`) y eliminar `closed_at`. Reutilizar `tickets_type_immutable`. |
| `R-TIC-02` | `tickets.unit_id` y `ticket_comments.unit_id` son `NOT NULL`, con FK de 4 columnas `ticket_comments → tickets(org_id, building_id, unit_id, id)` (`backend/prisma/schema.prisma:391,425,431`; `20261215182753_initial_schema/migration.sql:232,254,609`). **No existe FK directa `tickets → buildings`.** | Hacer `unit_id` nullable en `tickets` y `ticket_comments` (**no tocar `attachments`**, la comparte `deliveries`; nota: mientras dure el follow-up, los adjuntos de `attachments` no aplican a tickets de área común). Agregar FK directa `tickets(org_id, building_id) → buildings(org_id, id)`, `UNIQUE (org_id, building_id, id)` en `tickets`, migrar FK de `ticket_comments` a 3 columnas `(org_id, building_id, ticket_id)` y añadir trigger de coherencia de `unit_id` con el padre. |
| `R-TIC-03` | Solo existe `GRANT SELECT` y `app_tickets_select` (`has_org_role(org_id,'admin') OR can_access_unit(...,'resident')`) en `backend/prisma/migrations/20261217085330_rls_tickets_attachments_policies/migration.sql:10-44`. `activeBuildingId` existe en `backend/src/models/auth-session.model.ts:10-16`, pero `rls-context.service.ts:43-48` solo envía `sub, role, org_id, app_roles`. | Actualizar `app_tickets_select` para residente: `can_access_unit(...,'resident') OR created_by_person_id = current_account().person_id`. Sin rama `SELECT` para portería. Admin queda por `org_id`, con `buildingId` opcional en listado. |
| `R-TIC-04` | No existe política `INSERT` en `tickets` para `ediflow_app`; sí existe `GRANT SELECT` table-level (`20261217085330_rls_tickets_attachments_policies/migration.sql:10-14`), pero sin política `SELECT` para `porter`. `can_access_building` y `can_access_unit` ya validan turno vigente de portería (`backend/prisma/migrations/20261216224647_rls_scope_functions/migration.sql:127-172`). | Crear política `INSERT` en `tickets` para `admin`, `resident` y `porter` (con turno vigente). **Evitar `RETURNING`:** aunque existe `GRANT SELECT`, `porter` no satisface ninguna política `SELECT` RLS sobre la fila insertada, por lo que `INSERT ... RETURNING` no podrá leerla (verificar comportamiento exacto en E2E); en el servicio, insertar con `$executeRaw` (sin `RETURNING`) y armar la respuesta con los valores generados. |
| `R-TIC-05` | `tickets.assigned_to_person_id` tiene FK a `people(org_id, id)` (`backend/prisma/schema.prisma:406`; `20261215182753_initial_schema/migration.sql:606`). Sin `GRANT UPDATE`. | Mantener FK a `people` (una FK no puede exigir `is_active = true`). Validar `staff.is_active = true` y `people.is_active = true` del mismo `(org_id, building_id)` (sin exigir turno vigente) en el servicio (`400`) **y** en el trigger `BEFORE UPDATE` (`tickets_app_update_guard`) solo cuando `assigned_to_person_id` cambie y no sea `NULL`. |
| `R-TIC-06`, `R-TIC-07` | No hay máquina de estados, ni cálculo de SLA, ni grants de escritura (`backend/src/app.module.ts:1-174` no registra módulo de tickets). | Módulo Nest de tickets con función pura de transiciones + cálculo SLA (`24/72/120 h`). Grants por columna + `app_tickets_update` (solo `admin`) + trigger `BEFORE UPDATE` (`tickets_app_update_guard`) siguiendo el patrón de `20261222192225_ed210_reservations_write_policies/migration.sql`. |
| `R-TIC-08` | `app_ticket_comments_select` existe usando `EXISTS` por 4 columnas (`20261217085330_rls_tickets_attachments_policies/migration.sql:50-72`). Sin `INSERT`. | Actualizar `app_ticket_comments_select` al join de 3 columnas `(org_id, building_id, id)` para heredar visibilidad de área común y excluir portería. Otorgar `INSERT` con `WITH CHECK` para `admin` y `resident` que vean el ticket y con `author_person_id = current_account().person_id`. Devolver solo `authorPersonId` (sin `authorName` ni función `SECURITY DEFINER`, orden `created_at ASC, id ASC`). |
| `R-TIC-09` | `AUDIT_ACTIONS.ticket` ya existe con `['created', 'assigned', 'status_changed']` (`backend/src/models/audit-event.model.ts:20`), **sin `'commented'`**. `AuditService.emit` solo envía `visit`/`qr_pass`/`access` a `emit_operational_event` (`backend/src/services/audit.service.ts:23-51`); todo lo demás cae en `emit_admin_event`, que **rechaza primero** con `42501` cualquier actor no-`admin` (`92-119`), cualquier acción distinta de `created`/`updated` (`123-139`) y cualquier entidad fuera de la lista admin (`162-275`), además del `ALTER POLICY audit_writer_events_insert` (`33-57`) en `20261221205130_ed114_core_audit_structure/migration.sql`. Además, aunque se extendiera `emit_admin_event`, la rama de `AuditService.emit` (`audit.service.ts:57-85`) hace luego `tx.event.findUniqueOrThrow` (`79-83`), que fallaría para no-`admin` porque `app_events_select` es solo `admin` (`20261217085649_rls_audit_policies/migration.sql:22-31`). `ediflow_operational_audit_writer` ya tiene `EXECUTE` en `current_account`, `can_access_building` y `can_access_unit` (`20261221193000_operational_audit_writer/migration.sql:56-66`). | Extender **(1)** `AUDIT_ACTIONS.ticket` y `OperationalAuditEventKind` con `'commented'`, **(2)** el `if` operativo de `AuditService.emit` para incluir `'ticket'`, **(3)** `GRANT SELECT` mínimo al writer sobre `tickets` y `ticket_comments` + políticas `SELECT` por `org_id`, **(4)** política `audit_writer_operational_events_insert` y `emit_operational_event` (base `20261223020000_access_operational_audit`). |
| `R-TIC-10` | No hay DTOs ni OpenAPI de tickets. Patrón de referencia: `backend/src/models/reservation.model.ts`, `backend/src/controllers/reservations.controller.ts` y `backend/src/config/reservations.openapi.ts`. | Crear modelos/parsers estrictos (`400` con el campo afectado), controller y OpenAPI. |

## 3. Arquitectura — dónde vive el dominio

Seguimos la convención actual `controllers/` · `services/` · `models/` (sin capa nueva mientras ADR-001 siga sin confirmar):

| Capa | Ruta nueva o modificada | Responsabilidad | Prohibido |
| :--- | :--- | :--- | :--- |
| Controller | `backend/src/controllers/tickets.controller.ts` (nuevo) | Rutas HTTP, `@Roles`, `@CurrentUser`, mapeo de excepciones, Swagger | Prisma, reglas de transición o cálculo SLA |
| Modelos / validación | `backend/src/models/ticket.model.ts` (nuevo) | Parsers estrictos de creación/filtros/asignación/estado/comentario, **función pura `assertTicketTransition(from, to)` y `computeSlaDueAt(priority, from)`** | Acceso a base o Nest |
| Servicio | `backend/src/services/tickets.service.ts` (nuevo) | Orquesta `RlsContextService.run`, validaciones de negocio (`staff` activo, ámbito, unidad/edificio), `INSERT` sin `RETURNING` para creación, transiciones, comentarios y `AuditService.emit` en la misma transacción | SQL directo fuera de `tx`, `SELECT *`, capturar y silenciar errores |
| OpenAPI | `backend/src/config/tickets.openapi.ts` (nuevo) | Schemas Swagger de tickets y comentarios | Lógica de negocio |
| Auditoría | `backend/src/models/audit-event.model.ts` y `backend/src/services/audit.service.ts` | Añadir `ticket: 'commented'` y rutear `ticket` al emisor operativo (retorna `{ id }` sin `findUniqueOrThrow`) | Releer `public.events` tras emitir |
| Registro | `backend/src/app.module.ts` | Registrar `TicketsController` y `TicketsService` | — |
| Base de datos | 2 migraciones nuevas en `backend/prisma/migrations/` + `backend/prisma/schema.prisma` | Migración 1 (`T-01`/`T-02`): enum, `closed_at`, `unit_id` nullable, FKs, grants por columna, RLS y triggers. Migración 2 (`T-03`): ampliación de `emit_operational_event` y permisos del writer operativo | Editar migraciones ya aplicadas o tocar `attachments` |

## 4. Contratos

### 4.1 Endpoints HTTP

| Método y ruta | `@Roles` | Entrada | Respuesta éxito | Errores |
| :--- | :--- | :--- | :--- | :--- |
| `POST /tickets` | `admin`, `resident`, `porter` | `{ type, priority, title, description, buildingId?, unitId? }` (`buildingId` **obligatorio** si `unitId` es `NULL`; si viene `unitId`, `buildingId` es opcional y se deriva/valida contra la unidad) | `201` ticket en `abierto` con `createdAt`, `updatedAt`, `slaDueAt` | `400` payload inválido / edificio o unidad inconsistente · `401` · `403` ámbito no autorizado (unidad/edificio inexistente, de otra org, sin membresía o sin turno vigente; uniforme anti-oráculo) |
| `GET /tickets` | `admin`, `resident` | Query opcional: `buildingId`, `unitId`, `type`, `status`, `priority`, `assignedToPersonId`, `page=1`, `pageSize=20` (máx `100`) | `200` `{ items, total, page, pageSize }` (incluye `slaDueAt` y `slaState` derivado: `en_plazo` / `vencido` / `resuelto_en_plazo` / `resuelto_fuera_de_plazo`, con `vencido` solo si `now > slaDueAt`) | `400` query inválido · `401` · `403` (`porter`) |
| `GET /tickets/:id` | `admin`, `resident` | Path UUID `id` | `200` ticket + `comments: [{ id, authorPersonId, content, createdAt }]` ordenados `created_at ASC, id ASC` | `400` UUID inválido · `401` · `403` (`porter`) · `404` inexistente o fuera de ámbito |
| `PATCH /tickets/:id/assign` | `admin` | `{ assignedToPersonId }` (UUID obligatorio; sin desasignación en el MVP) | `200` ticket actualizado (mismo estado) | `400` no es `staff` activo del mismo edificio · `401` · `403` (`resident`, `porter`) · `404` ticket inexistente o fuera de org |
| `PATCH /tickets/:id/status` | `admin` | `{ status }` (`abierto` \| `en_curso` \| `resuelto`) | `200` ticket actualizado (`resolvedAt`, `slaDueAt`) | `400` estado inválido · `401` · `403` (`resident`, `porter`) · `404` · `409` transición inválida (incluye mismo estado) |
| `POST /tickets/:id/comments` | `admin`, `resident` | `{ content }` (no vacío tras `trim`) | `201` `{ id, ticketId, authorPersonId, content, createdAt }` | `400` contenido vacío · `401` · `403` (`porter`) · `404` ticket inexistente o invisible |

### 4.2 Regla de `buildingId` en `POST /tickets` (área común)

- **Con `unitId`:** el servicio resuelve la unidad visible y deriva `buildingId` (si también vino `buildingId` y no coincide → `400`).
- **Sin `unitId` (área común):** el cliente envía `buildingId` obligatorio; el servidor valida que pertenezca a `user.orgId`, esté activo, y aplica ámbito por rol: `admin` en cualquier edificio activo de su org; `porter` exige `can_access_building(org_id, building_id, 'porter')` (turno vigente); `resident` exige `can_access_building(org_id, building_id, 'resident')` (membresía vigente en al menos una unidad del edificio).

### 4.3 Cambios de esquema y SQL (2 migraciones nuevas)

**Migración 1 (`T-01` + `T-02` — esquema, grants, RLS y triggers):**

1. **Precheck y enum `ticket_status`:** `DO $$ BEGIN IF EXISTS (SELECT 1 FROM public.tickets) THEN RAISE EXCEPTION 'tickets debe estar vacía antes de migrar ticket_status'; END IF; END $$;` y recrear el enum con `('abierto', 'en_curso', 'resuelto')`, default `'abierto'`.
2. **Eliminar `tickets.closed_at`** (`ALTER TABLE public.tickets DROP COLUMN closed_at`).
3. **`unit_id` nullable** en `tickets` y `ticket_comments` (**`attachments` intacta**):
   - `tickets`: agregar FK directa `(org_id, building_id) → buildings(org_id, id)` (`ON DELETE RESTRICT ON UPDATE RESTRICT`) y `UNIQUE (org_id, building_id, id)` (**conservando** `UNIQUE (org_id, building_id, unit_id, id)` para no romper `attachments`).
   - `ticket_comments`: reemplazar FK de 4 columnas por FK `(org_id, building_id, ticket_id) → tickets(org_id, building_id, id)`.
   - Trigger `BEFORE INSERT` en `ticket_comments` que verifica `NEW.unit_id IS NOT DISTINCT FROM t.unit_id` contra el ticket padre.
4. **Grants para `ediflow_app`:**
   - `SELECT` table-level ya existe desde `20261217085330` (se mantiene; los mínimos por columna aplican a escritura).
   - `tickets`: `GRANT INSERT (id, org_id, building_id, unit_id, created_by_person_id, type, priority, status, title, description, created_at, updated_at, sla_due_at)` y `GRANT UPDATE (status, assigned_to_person_id, resolved_at, sla_due_at, updated_at)`. Sin `DELETE`.
   - `ticket_comments`: `GRANT INSERT (id, org_id, building_id, unit_id, ticket_id, author_person_id, content, created_at)`. Sin `UPDATE`/`DELETE`.
5. **Políticas RLS:**
   - `app_tickets_select`: `admin` (org) `OR` (`resident` con `unit_id IS NOT NULL AND can_access_unit(...,'resident')`) `OR` (`resident` con `created_by_person_id = current_account().person_id`). Sin rama `porter`.
   - `app_tickets_insert`: `status = 'abierto'`, `resolved_at IS NULL`, `assigned_to_person_id IS NULL`, `created_by_person_id = current_account().person_id`, edificio activo de `org_id` (`EXISTS` en `public.buildings` con `is_active = true`) y ámbito por rol (`admin` en org con `can_access_building(..., 'admin')`; `resident` con `can_access_unit` si `unit_id IS NOT NULL` o `can_access_building(..., 'resident')` si área común; `porter` con `can_access_unit` si `unit_id IS NOT NULL` o `can_access_building(..., 'porter')` si área común).
   - `app_tickets_update`: solo `has_org_role(org_id, 'admin')`.
   - `app_ticket_comments_select`: `EXISTS` sobre `public.tickets` por `(org_id, building_id, id)` (hereda visibilidad del ticket; excluye `porter` y cubre área común).
   - `app_ticket_comments_insert`: `author_person_id = current_account().person_id`, excluye `porter` (`admin` o `resident`), y `EXISTS` sobre `public.tickets` por `(org_id, building_id, id)`.
6. **Trigger `tickets_app_update_guard` (`BEFORE UPDATE` en `tickets`, `SECURITY INVOKER`):**
   - **Allowlist estricta (default-deny):** `IF current_user <> 'ediflow_app' THEN RAISE EXCEPTION 'Rol no autorizado para actualizar tickets' USING ERRCODE = '42501'; END IF;`.
   - **Invariantes de estado y `resolved_at` (se validan siempre, cambie o no `status`):**
     - Si `NEW.status IS DISTINCT FROM OLD.status`: solo admite `abierto→en_curso`, `abierto→resuelto`, `en_curso→resuelto`, `resuelto→en_curso`; cualquier otra lanza `42501`.
     - Si `NEW.status = 'resuelto'`, exige `NEW.resolved_at IS NOT NULL`; si `NEW.status <> 'resuelto'`, exige `NEW.resolved_at IS NULL`.
   - **Desasignación prohibida:** si `OLD.assigned_to_person_id IS NOT NULL AND NEW.assigned_to_person_id IS NULL`, lanza `42501`.
   - **Responsable:** si `NEW.assigned_to_person_id IS NOT NULL` y `NEW.assigned_to_person_id IS DISTINCT FROM OLD.assigned_to_person_id`, exige `EXISTS (SELECT 1 FROM public.staff s JOIN public.people p ON p.org_id = s.org_id AND p.id = s.person_id WHERE s.org_id = NEW.org_id AND s.building_id = NEW.building_id AND s.person_id = NEW.assigned_to_person_id AND s.is_active = true AND p.is_active = true)`. *(Sin exigir turno vigente; solo al cambiar el asignado, para no bloquear cambios de estado si ese staff se desactiva después.)*

**Migración 2 (`T-03` — auditoría operativa de `ticket`):**

7. **Emisor operativo (`emit_operational_event` + política `audit_writer_operational_events_insert`):**
   - `GRANT SELECT (id, org_id, building_id, unit_id, created_by_person_id, type, priority, status, assigned_to_person_id)` on `public.tickets` y `GRANT SELECT (id, org_id, building_id, unit_id, ticket_id, author_person_id)` on `public.ticket_comments` a `ediflow_operational_audit_writer`, con políticas `SELECT` por `org_id` de `current_account()`.
   - Matriz exacta **rol × acción × `unit_id`**:

     | Acción | Rol | `unit_id IS NOT NULL` | `unit_id IS NULL` (área común) | Validación contra fila real y payload derivado |
     | --- | --- | --- | --- | --- |
     | `created` | `admin` | `can_access_building` | `can_access_building` | `tickets` existe; deriva `{ type, priority }` |
     | `created` | `resident` | `created_by = actor` + `can_access_unit` | `created_by = actor` + `can_access_building` | `tickets` existe; deriva `{ type, priority }` |
     | `created` | `porter` | `created_by = actor` + `can_access_unit` | `created_by = actor` + `can_access_building` | `tickets` existe; deriva `{ type, priority }` |
     | `assigned` | `admin` | `can_access_building` | `can_access_building` | `assigned_to_person_id IS NOT NULL` y coincide con `p_payload->>'assignedToPersonId'`; deriva `{ assignedToPersonId }` |
     | `status_changed` | `admin` | `can_access_building` | `can_access_building` | `p_payload->>'toStatus' = tickets.status`; `(fromStatus, toStatus)` pertenece a las cuatro transiciones de `RN-27` (implica catálogo válido y estados distintos); deriva `{ fromStatus, toStatus }` |
     | `commented` | `admin`, `resident` | `admin` o (`can_access_unit` / `created_by = actor`) | `admin` o `created_by = actor` | `p_payload->>'commentId'` UUID existente en `ticket_comments` del mismo ticket y `author_person_id = actor`; deriva `{ commentId }` |

   - **`REVOKE`/`GRANT EXECUTE`** se mantienen intactos sobre `emit_operational_event` (solo `ediflow_app`).

### 4.4 Notas de implementación de `RlsContextService` y autoridad temporal

- **Autoridad temporal única:** el servicio fija `now = new Date()` y lo pasa explícitamente como `created_at`, `updated_at` (y calcula `sla_due_at` con ese mismo `now`) en `POST /tickets`, `PATCH /tickets/:id/*` y `POST /tickets/:id/comments`, evitando desfases entre la respuesta HTTP y PostgreSQL.
- En `POST /tickets`, usar `INSERT INTO public.tickets (...) VALUES (...)` sin `RETURNING` (vía `$executeRaw`), porque `porter` no tiene `SELECT` en `tickets` y `tx.ticket.create()` fallaría al releer la fila. En la **misma transacción**, invocar `audit.emit(tx, { ..., entityType: 'ticket', action: 'created', ... })`.

### 4.5 Cobertura por capa

| Requisito | Capa unitaria | Capa E2E (base desechable + `ediflow_app`) | Límite manual QA (`ED-215`) |
| :--- | :--- | :--- | :--- |
| `R-TIC-01`, `R-TIC-10` | Parsers `400` y matriz 3×3 (`T-04`) | `POST /tickets` 3 tipos, filtro `type`, tipo inmutable (`T-05`) | Casos UI / Postman en `ED-215` |
| `R-TIC-02` | — | Área común sin unidad, FK a `buildings`, trigger de `ticket_comments.unit_id` (`T-01`, `T-05`) | — |
| `R-TIC-03`, `R-TIC-04` | — | Visibilidad `admin`/`resident` (incl. membresía vencida), `porter` crea `201` y recibe `403` en `GET`/`comments`/sin turno (`T-02`, `T-05`) | Validación de permisos en `ED-215` |
| `R-TIC-05`, `R-TIC-06`, `R-TIC-07` | Transiciones 3×3, SLA `24/72/120`, `slaState`, borde `now == slaDueAt` (`T-04`) | `assign` `staff`/`people` activos, no desasignación, `400` vs `409`, reapertura con actor (`T-02`, `T-06`) | Aprobación de tabla de transiciones (`ED-215`) |
| `R-TIC-08`, `R-TIC-09` | Ruteo `AuditService` (`T-03`) | Comentarios `authorPersonId`, orden `ASC`, rollback en las 4 acciones, matriz `emit_operational_event` (`T-03`, `T-07`) | Verificación en Ficha 360 (`ED-315`) |

## 5. Chequeo de constitución (`docs/README.md` §2.1)

| Principio | Cómo lo cumple este plan |
| :--- | :--- |
| `P-01` Aislamiento por edificio/org | Políticas RLS en `tickets`, `ticket_comments` y `emit_operational_event`; `porter` sin política `SELECT` ni `comments`; `resident` limitado a sus unidades + propios; `admin` limitado a `org_id`. |
| `P-02` Prisma dueño del esquema; RLS en migración | Todo cambio de enum, columnas, FKs, grants, políticas, triggers y función SQL vive en las 2 migraciones Prisma nuevas (§4.3), verificadas en una base desechable del Postgres de Supabase CLI (mismo flujo de `.github/workflows/ci.yml`: `DIRECT_URL`/`DATABASE_URL` sobrescritas para `db:deploy` y `db:drift`, sin tocar la base local principal `postgres`). |
| `P-03` Nada con historia se borra físicamente | Sin `DELETE` en `tickets`, `ticket_comments` ni `events`. `closed_at` se elimina antes de que existan datos (columna sin uso). |
| `P-04` Test rojo antes del cambio | Cada tarea de `tasks.md` define su prueba unitaria o E2E en base desechable; primero falla, luego implementación mínima. |
| `P-05` Sin secretos versionados | No se agregan credenciales, tokens ni variables de entorno (Storage queda fuera). |
| `P-06` Validación en el borde | `ticket.model.ts` valida cada body/query y devuelve `400` nombrando el campo afectado. |

## 6. Riesgos y mitigaciones

| Riesgo | Impacto | Mitigación |
| :--- | :--- | :--- |
| `INSERT ... RETURNING` de `porter` no puede leer la fila por RLS | Bloquea creación de tickets de portería | `INSERT` sin `RETURNING` vía `$executeRaw` + verificación en E2E con `ediflow_app` real |
| `app_attachments_select` queda roto al tocar `tickets` | Rompe migración si la política depende de columnas/FKs eliminadas | **No** borrar el `UNIQUE (org_id, building_id, unit_id, id)` de `tickets` (solo *añadir* el de 3 columnas), así la FK y policy existentes de `attachments` siguen intactas y compilando sin tocar `attachments` |
| `audit_writer_operational_events_insert` desalineado con `emit_operational_event` | Rechaza eventos en runtime y revierte tickets | Probar en E2E las 4 acciones (`created`, `assigned`, `status_changed`, `commented`) para los 3 roles |
| Desactivar un staff bloquea resolver/reabrir tickets ya asignados | Tickets atascados | El trigger valida `staff.is_active = true` **solo** cuando `assigned_to_person_id` cambia |
| `docs/01-requerimientos/` y `02-dominio/` siguen describiendo 5 estados | Bugs falsos de QA en `ED-215` | Ya alineados en `T-00` antes de iniciar `T-01` (`RF-18`, `RF-22`, `RN-03`, `RN-16`, `RN-18`, `RN-27..29`, `UC-16` y `02-dominio/*`) |

## 7. Salida comprobable

La aceptación se agrupa en `C-1` a `C-4`, definidos en `tasks.md` §3. Los archivos de producción son los previstos en §3 y §4; cada checkpoint exige sus comprobaciones y las regresiones de los anteriores. Los comandos, el estado actual y los límites viven en `tasks.md` §5; las evidencias detalladas quedan en `output/`, no en este plan. Aquí no se declara QA, E2E global ni despliegue.

---
estado: borrador
version: 0.2
fecha: 2026-12-15
---

# Entidades del dominio

Borrador reconstruido a partir del último schema compartido y los cambios indicados posteriormente. Contrastar con el archivo local antes del PR. La aprobación del ERD, RN-02 y los detalles de S2 siguen pendientes.

El diccionario usa los nombres físicos de PostgreSQL. Las restricciones compuestas y las decisiones SQL se detallan en `03-modelo-datos.md`.

## Sprint 1

### `organizations` — Organization

Representa la única organización administrada por la instalación de EdiFlow.

| Atributo | Tipo | Nullable | Clave |
| --- | --- | --- | --- |
| `id` | uuid | No | PK |
| `name` | text | No | UK |
| `created_at` | timestamptz | No | — |

### `buildings` — Building

Pertenece a la organización administrada por EdiFlow.
Su nombre es único. No se permite su desactivación
ni eliminación física.

| Atributo | Tipo | Nullable | Clave |
| --- | --- | --- | --- |
| `id` | uuid | No | PK |
| `org_id` | uuid | No | FK |
| `name` | text | No | — |
| `address` | text | No | — |
| `is_active` | boolean | No | — |

### `towers` — Tower

Subdivisión del edificio; nombre único por edificio.

| Atributo | Tipo | Nullable | Clave |
| --- | --- | --- | --- |
| `id` | uuid | No | PK |
| `org_id` | uuid | No | FK |
| `building_id` | uuid | No | FK |
| `name` | text | No | — |
| `is_active` | boolean | No | — |

### `units` — Unit

Una unidad pertenece a un edificio; torre opcional. Unicidad propuesta por torre y código, pendiente PM.

| Atributo | Tipo | Nullable | Clave |
| --- | --- | --- | --- |
| `id` | uuid | No | PK |
| `org_id` | uuid | No | FK |
| `building_id` | uuid | No | FK |
| `tower_id` | uuid | Sí | FK |
| `code` | text | No | — |
| `is_active` | boolean | No | — |

### `people` — Person

Persona física, con o sin cuenta; preservar historia y minimizar PII.

| Atributo | Tipo | Nullable | Clave |
| --- | --- | --- | --- |
| `id` | uuid | No | PK |
| `org_id` | uuid | No | FK |
| `full_name` | text | No | — |
| `email` | text | Sí | — |
| `phone` | text | Sí | — |
| `is_active` | boolean | No | — |

### `accounts` — Account

Vincula una persona con una identidad Supabase Auth; una cuenta por persona, UUID Auth único; sin contraseñas.

| Atributo | Tipo | Nullable | Clave |
| --- | --- | --- | --- |
| `id` | uuid | No | PK |
| `org_id` | uuid | No | FK |
| `person_id` | uuid | No | FK |
| `auth_user_id` | uuid | No | UK |
| `is_active` | boolean | No | — |
| `created_at` | timestamptz | No | — |
| `updated_at` | timestamptz | No | — |

### `roles` — Role

Catálogo global de roles de aplicación: admin, porter, resident. No otorga permisos por sí solo.

| Atributo | Tipo | Nullable | Clave |
| --- | --- | --- | --- |
| `code` | text | No | PK |
| `name` | text | No | — |
| `description` | text | Sí | — |
| `is_active` | boolean | No | — |

### `account_roles` — AccountRole

Asignación única de rol a cuenta dentro de organización; solo mediante administración autorizada.

| Atributo | Tipo | Nullable | Clave |
| --- | --- | --- | --- |
| `org_id` | uuid | No | PK, FK |
| `account_id` | uuid | No | PK, FK |
| `role_code` | text | No | PK, FK |
| `created_at` | timestamptz | No | — |

### `unit_memberships` — UnitMembership

Vínculo histórico owner/tenant con vigencia; no duplicar vigencias del mismo rol, persona y unidad.

| Atributo | Tipo | Nullable | Clave |
| --- | --- | --- | --- |
| `id` | uuid | No | PK |
| `org_id` | uuid | No | FK |
| `building_id` | uuid | No | FK |
| `unit_id` | uuid | No | FK |
| `person_id` | uuid | No | FK |
| `role` | MembershipRole | No | — |
| `valid_from` | date | No | — |
| `valid_to` | date | Sí | — |

### `staff` — Staff

Asignación de una persona a un edificio; una por persona y edificio; acceso condicionado a turno vigente y cuenta activa.

| Atributo | Tipo | Nullable | Clave |
| --- | --- | --- | --- |
| `id` | uuid | No | PK |
| `org_id` | uuid | No | FK |
| `building_id` | uuid | No | FK |
| `person_id` | uuid | No | FK |
| `position` | text | No | — |
| `is_active` | boolean | No | — |

### `shifts` — Shift

Franja de una asignación; fin posterior a inicio.

| Atributo | Tipo | Nullable | Clave |
| --- | --- | --- | --- |
| `id` | uuid | No | PK |
| `org_id` | uuid | No | FK |
| `building_id` | uuid | No | FK |
| `staff_id` | uuid | No | FK |
| `starts_at` | timestamptz | No | — |
| `ends_at` | timestamptz | No | — |

### `visits` — Visit

Autorización con motivo obligatorio y membresía vigente; estados según 04-estados.md.

| Atributo | Tipo | Nullable | Clave |
| --- | --- | --- | --- |
| `id` | uuid | No | PK |
| `org_id` | uuid | No | FK |
| `building_id` | uuid | No | FK |
| `unit_id` | uuid | No | FK |
| `authorized_by_person_id` | uuid | No | FK |
| `visitor_name` | text | No | — |
| `reason` | text | No | — |
| `valid_from` | timestamptz | No | — |
| `valid_to` | timestamptz | No | — |
| `recurrence` | jsonb | Sí | — |
| `status` | VisitStatus | No | — |

En una visita simple, `recurrence` es `NULL`. En una recurrente, cada ocurrencia guarda su propio objeto canónico camelCase `{validFrom, validTo, passWindow:{validFrom, validTo}}`, con `passWindow` efectivo siempre presente y fechas serializadas con `Date.toISOString()` (UTC, milisegundos y `Z`). Es metadato de trazabilidad, no una serie con estado; las ventanas operativas continúan en `valid_from`/`valid_to`. Formato aprobado en `../04-specs/access/plan.md` §5.1.

### `qr_passes` — QrPass

Pase por fecha, hash y nonce; consumo atómico único; nunca almacenar token en claro.

| Atributo | Tipo | Nullable | Clave |
| --- | --- | --- | --- |
| `id` | uuid | No | PK |
| `org_id` | uuid | No | FK |
| `building_id` | uuid | No | FK |
| `unit_id` | uuid | No | FK |
| `visit_id` | uuid | No | FK |
| `token_hash` | text | No | UK |
| `nonce` | text | No | UK |
| `manual_code_hash` | text | No | — |
| `valid_from` | timestamptz | No | — |
| `valid_to` | timestamptz | No | — |
| `used_at` | timestamptz | Sí | — |
| `used_by_staff_id` | uuid | Sí | FK |
| `status` | QrPassStatus | No | — |

`used_at` y `used_by_staff_id` se escriben juntos en el consumo atómico. El validador se referencia mediante `(org_id, building_id, used_by_staff_id)` hacia `staff(org_id, building_id, id)`, de modo que debe pertenecer al mismo edificio que el pase; ambos campos permanecen nulos hasta que el pase se usa.

### `access_events` — AccessEvent

Ingreso y egreso con personal validador; máximo uno de cada dirección por pase; salida cierra entrada previa.

| Atributo | Tipo | Nullable | Clave |
| --- | --- | --- | --- |
| `id` | uuid | No | PK |
| `org_id` | uuid | No | FK |
| `building_id` | uuid | No | FK |
| `unit_id` | uuid | No | FK |
| `pass_id` | uuid | No | FK |
| `staff_id` | uuid | No | FK |
| `direction` | AccessDirection | No | — |
| `occurred_at` | timestamptz | No | — |
| `closed_at` | timestamptz | Sí | — |

### `events` — Event

Bitácora append-only; actor explícito y ámbito consistente; no guardar secretos ni PII innecesaria.

| Atributo | Tipo | Nullable | Clave |
| --- | --- | --- | --- |
| `id` | uuid | No | PK |
| `org_id` | uuid | No | FK |
| `building_id` | uuid | Sí | FK |
| `unit_id` | uuid | Sí | FK |
| `actor_person_id` | uuid | Sí | FK |
| `actor_kind` | ActorKind | No | — |
| `entity_type` | text | No | — |
| `entity_id` | uuid | No | — |
| `action` | text | No | — |
| `payload` | jsonb | No | — |
| `occurred_at` | timestamptz | No | — |

## Sprint 2 — atributos propuestos

### `spaces` — Space

Catálogo de espacios, capacidad y reglas por espacio.

| Atributo | Tipo | Nullable | Clave |
| --- | --- | --- | --- |
| `id` | uuid | No | PK |
| `org_id` | uuid | No | FK |
| `building_id` | uuid | No | FK |
| `name` | text | No | — |
| `description` | text | Sí | — |
| `capacity` | integer | No | — |
| `min_advance_minutes` | integer | No | — |
| `max_duration_minutes` | integer | No | — |
| `cancellation_limit_minutes` | integer | No | — |
| `is_active` | boolean | No | — |

### `reservations` — Reservation

Franja no solapada; validar reglas y membresía en servicio.

| Atributo | Tipo | Nullable | Clave |
| --- | --- | --- | --- |
| `id` | uuid | No | PK |
| `org_id` | uuid | No | FK |
| `building_id` | uuid | No | FK |
| `unit_id` | uuid | No | FK |
| `space_id` | uuid | No | FK |
| `reserved_by_person_id` | uuid | No | FK |
| `starts_at` | timestamptz | No | — |
| `ends_at` | timestamptz | No | — |
| `guest_count` | integer | No | — |
| `status` | ReservationStatus | No | — |
| `created_at` | timestamptz | No | — |
| `cancelled_at` | timestamptz | Sí | — |

### `deliveries` — Delivery

Entrega a unidad; retiro con código o firma registrada.

| Atributo | Tipo | Nullable | Clave |
| --- | --- | --- | --- |
| `id` | uuid | No | PK |
| `org_id` | uuid | No | FK |
| `building_id` | uuid | No | FK |
| `unit_id` | uuid | No | FK |
| `received_by_staff_id` | uuid | No | FK |
| `picked_up_by_staff_id` | uuid | Sí | FK |
| `description` | text | Sí | — |
| `carrier` | text | Sí | — |
| `tracking_number` | text | Sí | — |
| `status` | DeliveryStatus | No | — |
| `received_at` | timestamptz | No | — |
| `notified_at` | timestamptz | Sí | — |
| `picked_up_at` | timestamptz | Sí | — |
| `pickup_code_hash` | text | Sí | — |
| `pickup_method` | PickupMethod | Sí | — |

### `tickets` — Ticket

Tipo inmutable; prioridad, SLA y transiciones conforme a RN-26–29.

| Atributo | Tipo | Nullable | Clave |
| --- | --- | --- | --- |
| `id` | uuid | No | PK |
| `org_id` | uuid | No | FK |
| `building_id` | uuid | No | FK |
| `unit_id` | uuid | No | FK |
| `created_by_person_id` | uuid | No | FK |
| `assigned_to_person_id` | uuid | Sí | FK |
| `type` | TicketType | No | — |
| `priority` | TicketPriority | No | — |
| `status` | TicketStatus | No | — |
| `title` | text | No | — |
| `description` | text | No | — |
| `created_at` | timestamptz | No | — |
| `updated_at` | timestamptz | No | — |
| `sla_due_at` | timestamptz | Sí | — |
| `resolved_at` | timestamptz | Sí | — |
| `closed_at` | timestamptz | Sí | — |

### `ticket_comments` — TicketComment

Comentario con autor y fecha.

| Atributo | Tipo | Nullable | Clave |
| --- | --- | --- | --- |
| `id` | uuid | No | PK |
| `org_id` | uuid | No | FK |
| `building_id` | uuid | No | FK |
| `unit_id` | uuid | No | FK |
| `ticket_id` | uuid | No | FK |
| `author_person_id` | uuid | No | FK |
| `content` | text | No | — |
| `created_at` | timestamptz | No | — |

### `attachments` — Attachment

Archivo privado de Storage; un único padre ticket o delivery.

| Atributo | Tipo | Nullable | Clave |
| --- | --- | --- | --- |
| `id` | uuid | No | PK |
| `org_id` | uuid | No | FK |
| `building_id` | uuid | No | FK |
| `unit_id` | uuid | No | FK |
| `ticket_id` | uuid | Sí | FK |
| `delivery_id` | uuid | Sí | FK |
| `uploaded_by_person_id` | uuid | No | FK |
| `kind` | AttachmentKind | No | — |
| `bucket` | text | No | — |
| `storage_path` | text | No | — |
| `file_name` | text | No | — |
| `mime_type` | text | No | — |
| `size_bytes` | integer | No | — |
| `created_at` | timestamptz | No | — |

## Enums

| Enum | Valores físicos |
| --- | --- |
| `MembershipRole` | `owner`, `tenant` |
| `VisitStatus` | `programada`, `en_curso`, `finalizada`, `vencida`, `cancelada` |
| `QrPassStatus` | `emitido`, `usado`, `vencido`, `revocado` |
| `AccessDirection` | `in`, `out` |
| `ReservationStatus` | `confirmada`, `cancelada`, `completada` |
| `DeliveryStatus` | `recibido`, `notificado`, `retirado` |
| `PickupMethod` | `code`, `signature` |
| `TicketType` | `incidente`, `mantenimiento`, `solicitud` |
| `TicketPriority` | `baja`, `media`, `alta` |
| `TicketStatus` | `nuevo`, `asignado`, `en_progreso`, `resuelto`, `cerrado` |
| `AttachmentKind` | `photo`, `signature`, `document` |
| `ActorKind` | `user`, `system` |

## Fuera del alcance actual

No crear `visitors`, `permissions` configurables, `audit_log` separado ni módulos opcionales sin aprobación. El catálogo `roles` sí se incorpora por decisión del Tech Lead; revisar la versión anterior del diccionario que lo descartaba.

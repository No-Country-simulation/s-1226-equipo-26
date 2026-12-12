---
estado: borrador
version: 0.1
fecha: 2026-12-12
---

# Entidades del dominio

Diccionario de entidades con su propósito, atributos clave e invariantes. La implementación vive en `backend/prisma/schema.prisma`; este documento describe el significado, no el DDL.

## Sprint 1

### `organizations` — organización (tenant raíz)

| Atributo | Tipo | Nota |
| --- | --- | --- |
| `id` | uuid | PK |
| `name` | text | Único por instancia |
| `created_at` | timestamptz | |

**Invariantes:** ninguna entidad operativa existe fuera de una organización (RN-01).

### `buildings` — edificio

| Atributo | Tipo | Nota |
| --- | --- | --- |
| `id` | uuid | PK |
| `organization_id` | uuid | FK, `NOT NULL` |
| `name` | text | Único dentro de la organización |
| `address` | text | |
| `is_active` | boolean | Baja lógica (RN-04) |

**Invariantes:** todo edificio pertenece a una organización. Desactivar un edificio no borra su historia.

### `units` — unidad

| Atributo | Tipo | Nota |
| --- | --- | --- |
| `id` | uuid | PK |
| `building_id` | uuid | FK, `NOT NULL` |
| `tower` | text | Puede ser nula si el edificio no tiene torres |
| `code` | text | Ej. `402` |
| `is_active` | boolean | Baja lógica |

**Invariantes:** `UNIQUE (building_id, code)` (RN-02). Una unidad no cambia de edificio.

### `people` — persona

| Atributo | Tipo | Nota |
| --- | --- | --- |
| `id` | uuid | PK |
| `organization_id` | uuid | FK, `NOT NULL` |
| `auth_user_id` | uuid | Nullable: referencia a Supabase Auth (RN-07) |
| `full_name` | text | |
| `email` | text | Nullable |
| `phone` | text | Nullable |
| `is_active` | boolean | |

**Invariantes:** una persona existe con o sin cuenta. Un `auth_user_id` se vincula a una sola persona. No se guardan datos personales que ningún RF use (RNF-23).

### `unit_memberships` — membresía persona ↔ unidad

| Atributo | Tipo | Nota |
| --- | --- | --- |
| `id` | uuid | PK |
| `unit_id` | uuid | FK |
| `person_id` | uuid | FK |
| `role` | enum | `owner` \| `tenant` |
| `valid_from` | date | `NOT NULL` |
| `valid_to` | date | Nullable = sin fecha de fin |

**Invariantes:** no hay dos membresías vigentes con el mismo rol para la misma persona y unidad (RN-06). Es histórica: un cambio de propietario cierra y abre, no edita.

### `staff` — personal de portería

| Atributo | Tipo | Nota |
| --- | --- | --- |
| `id` | uuid | PK |
| `building_id` | uuid | FK |
| `person_id` | uuid | FK |
| `position` | text | Ej. conserje, seguridad |
| `is_active` | boolean | |

**Invariantes:** solo personal activo y con usuario puede validar accesos (RN-16). El registro de acceso guarda qué `staff` validó.

### `shifts` — turno

| Atributo | Tipo | Nota |
| --- | --- | --- |
| `id` | uuid | PK |
| `staff_id` | uuid | FK |
| `starts_at` / `ends_at` | timestamptz | |

**Invariantes:** un turno pertenece a un solo integrante y no puede terminar antes de empezar.

### `visits` — visita preautorizada

| Atributo | Tipo | Nota |
| --- | --- | --- |
| `id` | uuid | PK |
| `unit_id` | uuid | FK, dueño de la autorización |
| `authorized_by_person_id` | uuid | FK: el residente que autoriza |
| `visitor_name` | text | No hay entidad visitante: no es usuario |
| `reason` | text | `NOT NULL` (RN-09) |
| `valid_from` / `valid_to` | timestamptz | Ventana de la visita |
| `recurrence` | jsonb \| null | Fechas o patrón de recurrencia (RN-10) |
| `status` | enum | Ver `04-estados.md` |

**Invariantes:** una visita siempre pertenece a una unidad con membresía vigente al momento de autorizar.

### `qr_passes` — pase

| Atributo | Tipo | Nota |
| --- | --- | --- |
| `id` | uuid | PK |
| `visit_id` | uuid | FK |
| `unit_id` | uuid | FK denormalizada: el pase se valida contra su unidad (RN-13) |
| `token_hash` | text | Se guarda el hash, no el token en claro |
| `nonce` | text | Único |
| `valid_from` / `valid_to` | timestamptz | Ventana propia del pase |
| `used_at` | timestamptz | `NULL` = disponible; se escribe una sola vez |
| `status` | enum | Ver `04-estados.md` |

**Invariantes:** un pase se consume una sola vez de forma atómica (RN-11, RNF-04). Un pase recurrente se emite por fecha, no con ventana infinita (RN-10).

### `access_events` — acceso (ingreso o egreso)

| Atributo | Tipo | Nota |
| --- | --- | --- |
| `id` | uuid | PK |
| `building_id` | uuid | FK |
| `unit_id` | uuid | FK |
| `pass_id` | uuid | FK |
| `staff_id` | uuid | FK: quién validó |
| `direction` | enum | `in` \| `out` |
| `occurred_at` | timestamptz | |
| `closed_at` | timestamptz | Nullable: cierra el ingreso en el egreso |

**Invariantes:** no puede haber dos ingresos abiertos del mismo pase (RN-17). No se borra ni se edita el hecho; se compensa con otro.

### `events` — auditoría append-only

| Atributo | Tipo | Nota |
| --- | --- | --- |
| `id` | uuid | PK |
| `organization_id` / `building_id` | uuid | Índices por edificio (RF-21) |
| `unit_id` | uuid | Nullable: no todo hecho es de una unidad |
| `actor_person_id` | uuid \| null | Nullable solo para el actor de sistema |
| `actor_kind` | enum | `user` \| `system` (RN-21) |
| `entity_type` | text | `visit`, `qr_pass`, `access`, `delivery`, `reservation`, `ticket`… |
| `entity_id` | uuid | |
| `action` | text | `created`, `used`, `checked_in`, `cancelled`… |
| `payload` | jsonb | Datos mínimos del hecho |
| `occurred_at` | timestamptz | Índice por fecha |

**Invariantes:** `UPDATE` y `DELETE` prohibidos a nivel de base, no solo de aplicación (RN-19). Corregir = emitir evento nuevo (RN-20). Es la fuente del timeline de la Ficha 360 (RN-22).

## Sprint 2 (declaradas, no detalladas)

| Entidad | Propósito | Invariante principal |
| --- | --- | --- |
| `deliveries` | Paquete o correspondencia recibida para una unidad | Estados `recibido → notificado → retirado`; el retiro exige código o firma (RN-23) |
| `spaces` | Espacio común reservable | Tiene capacidad y reglas propias (RN-25) |
| `reservations` | Franja reservada de un espacio | Sin solapamiento por `(space_id, tsrange)` (RN-24) |
| `tickets` | Solicitud unificada del residente | Tipo inmutable; transiciones válidas (RN-26, RN-27) |
| `ticket_comments` | Comentario de un ticket | Autor y fecha obligatorios |
| `attachments` | Foto o archivo adjunto | Pertenece a un ticket o a un delivery; en Supabase Storage con referencia en base |

## Entidades que no se crean

| Descartada | Por qué |
| --- | --- |
| `visitors` | Un visitante no es usuario ni tiene historia propia; su identidad vive en la visita. Si en S3 hace falta "visitante frecuente", se resuelve como consulta sobre `visits` |
| `roles` / `permissions` | El rol es un enum sobre la membresía y el personal; no hay roles configurables en el alcance |
| `notifications` | Opcional no decidido (`ED-307`) |
| `movings` | Opcional no decidido (`ED-311`) |
| `audit_log` separado | `events` ya es la auditoría; un segundo registro sería una segunda verdad |

---
estado: borrador
version: 0.2
fecha: 2026-12-15
---

# Modelo de datos

Fuente de verdad: `backend/prisma/schema.prisma`. Actualizar ambos en el mismo PR.

Borrador reconstruido a partir del último schema compartido y los cambios indicados posteriormente. Contrastar con el archivo local antes del PR. La aprobación del ERD y los detalles de S2 siguen pendientes. RN-02 está confirmada: el código de unidad es único dentro de cada edificio.

## Sprint 1 — core, accesos y auditoría

```mermaid
erDiagram
    organizations ||--o{ buildings : organization
    buildings ||--o{ towers : building
    buildings ||--o{ units : building
    towers |o--o{ units : tower
    organizations ||--o{ people : organization
    people ||--o| accounts : person
    accounts ||--o{ account_roles : account
    roles ||--o{ account_roles : role
    units ||--o{ unit_memberships : unit
    people ||--o{ unit_memberships : person
    buildings ||--o{ staff : building
    people ||--o{ staff : person
    staff ||--o{ shifts : staff
    units ||--o{ visits : unit
    people ||--o{ visits : authorizedBy
    visits ||--o{ qr_passes : visit
    units ||--o{ qr_passes : unit
    staff |o--o{ qr_passes : validatedBy
    qr_passes ||--o{ access_events : pass
    staff ||--o{ access_events : staff
    units ||--o{ access_events : unit
    organizations ||--o{ events : organization
    buildings |o--o{ events : building
    units |o--o{ events : unit
    people |o--o{ events : actor
    organizations {
        uuid id PK
        text name UK
        timestamptz created_at
    }
    buildings {
        uuid id PK
        uuid org_id FK
        text name
        text address
        boolean is_active
    }
    towers {
        uuid id PK
        uuid org_id FK
        uuid building_id FK
        text name
        boolean is_active
    }
    units {
        uuid id PK
        uuid org_id FK
        uuid building_id FK
        uuid tower_id FK "nullable"
        text code
        boolean is_active
    }
    people {
        uuid id PK
        uuid org_id FK
        text full_name
        text email "nullable"
        text phone "nullable"
        boolean is_active
    }
    accounts {
        uuid id PK
        uuid org_id FK
        uuid person_id FK
        uuid auth_user_id UK
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }
    roles {
        text code PK
        text name
        text description "nullable"
        boolean is_active
    }
    account_roles {
        uuid org_id PK,FK
        uuid account_id PK,FK
        text role_code PK,FK
        timestamptz created_at
    }
    unit_memberships {
        uuid id PK
        uuid org_id FK
        uuid building_id FK
        uuid unit_id FK
        uuid person_id FK
        MembershipRole role
        date valid_from
        date valid_to "nullable"
    }
    staff {
        uuid id PK
        uuid org_id FK
        uuid building_id FK
        uuid person_id FK
        text position
        boolean is_active
    }
    shifts {
        uuid id PK
        uuid org_id FK
        uuid building_id FK
        uuid staff_id FK
        timestamptz starts_at
        timestamptz ends_at
    }
    visits {
        uuid id PK
        uuid org_id FK
        uuid building_id FK
        uuid unit_id FK
        uuid authorized_by_person_id FK
        text visitor_name
        text reason
        timestamptz valid_from
        timestamptz valid_to
        jsonb recurrence "nullable"
        VisitStatus status
    }
    qr_passes {
        uuid id PK
        uuid org_id FK
        uuid building_id FK
        uuid unit_id FK
        uuid visit_id FK
        text token_hash UK
        text nonce UK
        text manual_code_hash
        timestamptz valid_from
        timestamptz valid_to
        timestamptz used_at "nullable"
        uuid used_by_staff_id FK "nullable"
        QrPassStatus status
    }
    access_events {
        uuid id PK
        uuid org_id FK
        uuid building_id FK
        uuid unit_id FK
        uuid pass_id FK
        uuid staff_id FK
        AccessDirection direction
        timestamptz occurred_at
        timestamptz closed_at "nullable"
    }
    events {
        uuid id PK
        uuid org_id FK
        uuid building_id FK "nullable"
        uuid unit_id FK "nullable"
        uuid actor_person_id FK "nullable"
        ActorKind actor_kind
        text entity_type
        uuid entity_id
        text action
        jsonb payload
        timestamptz occurred_at
    }
```

## Sprint 2 — operaciones

```mermaid
erDiagram
    buildings ||--o{ spaces : building
    spaces ||--o{ reservations : space
    units ||--o{ reservations : unit
    people ||--o{ reservations : reservedBy
    units ||--o{ deliveries : unit
    staff ||--o{ deliveries : receivedBy
    staff |o--o{ deliveries : pickedUpBy
    buildings ||--o{ tickets : building
    units |o--o{ tickets : unit
    people ||--o{ tickets : createdBy
    people |o--o{ tickets : assignedTo
    tickets ||--o{ ticket_comments : ticket
    people ||--o{ ticket_comments : author
    tickets |o--o{ attachments : ticket
    deliveries |o--o{ attachments : delivery
    people ||--o{ attachments : uploadedBy
    spaces {
        uuid id PK
        uuid org_id FK
        uuid building_id FK
        text name
        text description "nullable"
        integer capacity
        integer min_advance_minutes
        integer max_duration_minutes
        integer cancellation_limit_minutes
        boolean is_active
    }
    reservations {
        uuid id PK
        uuid org_id FK
        uuid building_id FK
        uuid unit_id FK
        uuid space_id FK
        uuid reserved_by_person_id FK
        timestamptz starts_at
        timestamptz ends_at
        integer guest_count
        ReservationStatus status
        timestamptz created_at
        timestamptz cancelled_at "nullable"
    }
    deliveries {
        uuid id PK
        uuid org_id FK
        uuid building_id FK
        uuid unit_id FK
        uuid received_by_staff_id FK
        uuid picked_up_by_staff_id FK "nullable"
        text description "nullable"
        text carrier "nullable"
        text tracking_number "nullable"
        DeliveryStatus status
        timestamptz received_at
        timestamptz notified_at "nullable"
        timestamptz picked_up_at "nullable"
        text pickup_code_hash "nullable"
        PickupMethod pickup_method "nullable"
    }
    tickets {
        uuid id PK
        uuid org_id FK
        uuid building_id FK
        uuid unit_id FK "nullable (área común)"
        uuid created_by_person_id FK
        uuid assigned_to_person_id FK "nullable"
        TicketType type
        TicketPriority priority
        TicketStatus status
        text title
        text description
        timestamptz created_at
        timestamptz updated_at
        timestamptz sla_due_at "nullable"
        timestamptz resolved_at "nullable"
    }
    ticket_comments {
        uuid id PK
        uuid org_id FK
        uuid building_id FK
        uuid unit_id FK "nullable (hereda del ticket)"
        uuid ticket_id FK
        uuid author_person_id FK
        text content
        timestamptz created_at
    }
    attachments {
        uuid id PK
        uuid org_id FK
        uuid building_id FK
        uuid unit_id FK
        uuid ticket_id FK "nullable"
        uuid delivery_id FK "nullable"
        uuid uploaded_by_person_id FK
        AttachmentKind kind
        text bucket
        text storage_path
        text file_name
        text mime_type
        integer size_bytes
        timestamptz created_at
    }
```

## Decisiones de modelado

- Tenancy: `org_id` explícito y FKs compuestas que validan organización, edificio y unidad cuando corresponda. `roles` es un catálogo global, no una tabla de recursos operativos. La autorización no se deduce solo de la existencia de una FK.
- Identidad: `people` conserva datos personales; `accounts` enlaza con Supabase Auth mediante `auth_user_id` único; `account_roles` asigna los códigos de `roles`. Una cuenta por persona, una organización por cuenta en esta propuesta; sin contraseñas locales. Admin abarca todos los edificios de su organización. Los roles no se autoconceden.
- Nombres: modelos PascalCase, propiedades camelCase, tablas y columnas snake_case. UUID en entidades, excepto catálogo `roles` (código) y asignaciones (PK compuesta).
- Torres: `tower_id` nullable y FK compuesta a `towers`. RN-02 confirmada por el TL: el código de unidad es único en todo el edificio, incluso entre torres distintas o unidades sin torre. La migración de ED-217 aplica `UNIQUE (building_id, code)` y conserva los UUID al renombrar las unidades de prueba de Torre B (por ejemplo, `101` pasa a `B-101`). Si existen otros códigos duplicados dentro de un edificio, la migración se detiene para corregirlos explícitamente.
- Personal: `staff` vincula persona y edificio; `shifts` vincula esa asignación y su franja. Los turnos vigentes determinan el ámbito de portería. Mantener ambas tablas separadas.
- Pases: almacenar hash del token firmado, nonce único y hash protegido del código manual. Consumir mediante actualización condicional atómica en la misma transacción que acceso y evento. Recurrencia JSONB; un pase por fecha. En una visita simple `recurrence` es `NULL`; en una recurrente guarda por ocurrencia el objeto canónico camelCase `{validFrom, validTo, passWindow:{validFrom, validTo}}`, con `passWindow` efectivo siempre presente y fechas `Date.toISOString()` (UTC, milisegundos y `Z`). Es metadato de trazabilidad, no una serie con estado; las ventanas operativas siguen en `valid_from`/`valid_to`. Formato aprobado en `../04-specs/access/plan.md` §5.1; la emisión y las colisiones usan el mecanismo controlado de T-11/plan §5.2.
- Auditoría: `events` append-only, trigger contra UPDATE/DELETE y TRUNCATE, revocación de permisos a roles de aplicación; los eventos se insertan dentro de la transacción del hecho. `actor_kind=system` identifica actor automático, `actor_person_id` nullable solo en ese caso. Si hay unidad debe haber edificio. Eventos organizacionales sin edificio permitidos según TL. Publicar `events` en `supabase_realtime` cuando se verifique la publicación y las políticas; limitar filas y payloads de portería.
- Reservas: extensión `btree_gist`, exclusión por `space_id` y `tstzrange(starts_at, ends_at, '[)')` para estados no cancelados; verificar duración positiva. Reglas de capacidad y plazo en servicio.
- Adjuntos: referencia a Storage privado; exactamente un padre (ticket o delivery), controlado por CHECK. No almacenar URLs públicas ni firmas o códigos en el payload de auditoría.
- Baja lógica: preservar historia de entidades desactivadas; resolver retención de fotos y anonimización (RNF-23/24). No incluir opcionales no aprobados.
- Seed: organización A con Torre Andes (60 unidades) y edificio B (10 propuestas); organización C con edificio C (5 propuestas). QA comprueba aislamiento entre tenants y dentro del mismo tenant.
- EdiFlow administra una única organización por instalación.
- Se mantienen org_id, las claves foráneas compuestas y las
  políticas RLS como mecanismos de integridad y seguridad.
- La administración de múltiples organizaciones no forma
  parte del alcance funcional del producto.

## Restricciones SQL previstas (aún no aplicadas)

| Tabla | Regla |
| --- | --- |
| units | Unicidad por edificio y código, incluso entre torres distintas |
| unit_memberships | Fechas válidas y no solapamiento para persona/unidad/rol; acordar inclusividad de valid_to |
| shifts, visits, qr_passes | Intervalos válidos; consumo de pase coherente |
| access_events | Ingreso/egreso únicos por pase, salida solo tras entrada mediante transacción |
| spaces, reservations | Capacidad, tiempos positivos, exclusión de solapamientos |
| deliveries | Datos y evidencia de retiro coherentes; firma en adjunto cuando corresponde |
| tickets | Tipo inmutable (`tickets_type_immutable`), FK directa a `buildings`, `unit_id` nullable (área común), sin desasignación y transiciones/responsable/invariantes de `resolved_at` en `tickets_app_update_guard`; SLA 24/72/120 h calculado en servicio y derivado al consultar |
| attachments | Un solo padre, tamaño válido |
| events | Actor y ámbito coherentes, append-only, protección de TRUNCATE |

## Pendientes

- TL: contrastar nombres/cardinalidades de `accounts`, `roles`, `account_roles` y `towers` con su ERD actualizado.
- Equipo: revisar detalles de Sprint 2 y estrategia de acceso a Realtime.
- ED-113: verificar hook, fuente de roles y claims en JWT, rol de aplicación, políticas RLS y entorno local/cloud.
- Aprobación del ERD antes de la migración definitiva; validar `db:deploy` y seed idempotente.

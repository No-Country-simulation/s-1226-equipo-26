---
estado: borrador
version: 0.1
fecha: 2026-12-12
fuente_de_verdad_del_esquema: backend/prisma/schema.prisma
---

# Modelo de datos

Describe el modelo; lo implementa Prisma. Si cambia uno, cambia el otro en el mismo PR. Al 2026-12-12 `backend/prisma/schema.prisma` tiene **0 modelos**: este documento es la propuesta a implementar en `ED-112`.

## 1. ERD — Sprint 1

```mermaid
erDiagram
    organizations ||--o{ buildings : agrupa
    organizations ||--o{ people : registra
    buildings ||--o{ units : contiene
    buildings ||--o{ staff : asigna
    buildings ||--o{ access_events : registra
    people ||--o{ unit_memberships : tiene
    units ||--o{ unit_memberships : recibe
    people ||--o{ staff : ocupa
    staff ||--o{ shifts : cumple
    units ||--o{ visits : autoriza
    people ||--o{ visits : preautoriza
    visits ||--o{ qr_passes : emite
    qr_passes ||--o{ access_events : consume
    staff ||--o{ access_events : valida
    units ||--o{ access_events : afecta
    buildings ||--o{ events : audita

    organizations {
        uuid id PK
        text name
        timestamptz created_at
    }
    buildings {
        uuid id PK
        uuid organization_id FK
        text name
        text address
        boolean is_active
    }
    units {
        uuid id PK
        uuid building_id FK
        text tower
        text code
        boolean is_active
    }
    people {
        uuid id PK
        uuid organization_id FK
        uuid auth_user_id
        text full_name
        text email
        text phone
        boolean is_active
    }
    unit_memberships {
        uuid id PK
        uuid unit_id FK
        uuid person_id FK
        text role
        date valid_from
        date valid_to
    }
    staff {
        uuid id PK
        uuid building_id FK
        uuid person_id FK
        text position
        boolean is_active
    }
    shifts {
        uuid id PK
        uuid staff_id FK
        timestamptz starts_at
        timestamptz ends_at
    }
    visits {
        uuid id PK
        uuid unit_id FK
        uuid authorized_by_person_id FK
        text visitor_name
        text reason
        timestamptz valid_from
        timestamptz valid_to
        jsonb recurrence
        text status
    }
    qr_passes {
        uuid id PK
        uuid visit_id FK
        uuid unit_id FK
        text token_hash
        text nonce
        timestamptz valid_from
        timestamptz valid_to
        timestamptz used_at
        text status
    }
    access_events {
        uuid id PK
        uuid building_id FK
        uuid unit_id FK
        uuid pass_id FK
        uuid staff_id FK
        text direction
        timestamptz occurred_at
        timestamptz closed_at
    }
    events {
        uuid id PK
        uuid organization_id
        uuid building_id
        uuid unit_id
        uuid actor_person_id
        text actor_kind
        text entity_type
        uuid entity_id
        text action
        jsonb payload
        timestamptz occurred_at
    }
```

## 2. ERD — Sprint 2

```mermaid
erDiagram
    units ||--o{ deliveries : recibe
    staff ||--o{ deliveries : registra
    buildings ||--o{ spaces : contiene
    spaces ||--o{ reservations : reserva
    units ||--o{ reservations : solicita
    units ||--o{ tickets : reporta
    people ||--o{ tickets : crea
    tickets ||--o{ ticket_comments : comenta
    tickets ||--o{ attachments : adjunta
    deliveries ||--o{ attachments : adjunta
```

Las tres entidades de S2 emiten a `events` con `unit_id` y actor (RF-22), igual que las de S1.

## 3. Decisiones de modelado

### 3.1 Tenancy

`organizations` es la raíz. `buildings.organization_id` y `people.organization_id` son `NOT NULL`. Las tablas operativas no repiten `organization_id`: se llega por `building_id`, salvo `events`, que lo denormaliza porque es la tabla que más se filtra por organización en la Ficha 360.

Consecuencia para RLS: la política de `units`, `visits`, `access_events` resuelve la organización por join a `buildings`. Es más SQL, pero no duplica un dato que puede quedar inconsistente.

### 3.2 Nombres

El backlog habla de `access_events`, `unit_memberships`. Prisma, sin configuración, genera tablas en PascalCase (`Building`). Propuesta: modelos en PascalCase y `@@map` a snake_case, para que el nombre de la tabla coincida con el vocabulario del backlog y con el SQL de RLS.

> Decisión pendiente: confirmar con backend. Si se prefiere el default de Prisma, se cambia este documento, no el backlog.

### 3.3 Pase: token o hash

Se guarda `token_hash` (SHA-256 del token firmado) más el `nonce`. El token en claro solo lo ve el residente que lo comparte. Con el hash no se puede reimprimir un pase robado desde la base.

### 3.4 Consumo atómico

`used_at` se escribe con un `UPDATE ... WHERE used_at IS NULL RETURNING *`. Si no devuelve fila, el pase ya fue usado. Es lo que hace cumplir RN-11 y RNF-04 sin locks explícitos.

### 3.5 `events` append-only

Tres capas, porque una sola no alcanza:

1. Permisos: `REVOKE UPDATE, DELETE ON events` para el rol de la API.
2. Trigger `BEFORE UPDATE OR DELETE` que lanza excepción.
3. Disciplina: ningún repositorio expone métodos de escritura sobre `events`.

Con Prisma el punto 1 es limitado: la API usa un rol de Postgres que hoy se saltea RLS. Por eso el trigger es el que realmente sostiene la regla.

### 3.6 Recurrencia de visitas

`visits.recurrence` es `jsonb` con las fechas o el patrón. Cada fecha produce su propio `qr_passes` con ventana acotada (RN-10). No se modela una tabla de ocurrencias hasta que alguien necesite cancelar una sola fecha: si eso pasa, se agrega.

### 3.7 Reservas

Requiere `CREATE EXTENSION btree_gist` (ya considerada en `ED-122`) y una columna `tsrange` o su equivalente calculado:

```sql
ALTER TABLE reservations
  ADD CONSTRAINT reservations_no_overlap
  EXCLUDE USING gist (space_id WITH =, tsrange(starts_at, ends_at) WITH &&);
```

> Decisión pendiente: `tsrange` generado por Postgres o columna explícita escrita por la aplicación.

### 3.8 Baja lógica

`is_active` en `buildings`, `units`, `people`, `staff`. No hay `deleted_at` con fecha porque nadie pidió "deshacer" ni consultas por fecha de baja: un booleano alcanza hasta que aparezca el requisito.

## 4. Lo que este modelo no resuelve todavía

- Retención y borrado de fotos de deliveries (RNF-24): falta plazo.
- Anonimización de personas con historia (RNF-23 y RN-04 en conflicto): falta definir qué campos se vacían.
- Mudanzas, notificaciones y KPIs: dependen de la decisión de opcionales.

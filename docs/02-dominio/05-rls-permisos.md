---
estado: borrador
version: 0.1
fecha: 2026-12-12
---

# RLS y matriz de permisos

Dos capas, no una. Ninguna de las dos alcanza sola.

| Capa | Qué protege | Dónde vive |
| --- | --- | --- |
| Guarda de aplicación | Cada endpoint, con el rol y el edificio resueltos en el servidor | NestJS: guard + servicio |
| RLS de Postgres | Acceso directo con la clave anon (Studio, Supabase client, Realtime) | SQL dentro de migraciones de Prisma |

**Límite conocido:** la API se conecta con el rol `postgres`, que **se saltea RLS**. Por lo tanto RLS no protege a la API. El aislamiento de la API lo hace el guard y los `WHERE` del repositorio. Escribir RLS y confiar en ella para la API es un agujero, no una defensa.

## 1. Claims de sesión

| Claim | Origen | Uso |
| --- | --- | --- |
| `sub` | Supabase Auth | Identifica la cuenta |
| `email` | Supabase Auth | Identifica la persona |
| `role` | Supabase Auth (`authenticated`) | Rol de Postgres, no rol de negocio |

Rol de negocio y edificio activo **no** viajan en el JWT: se resuelven en el servidor desde `people`, `unit_memberships` y `staff`, y se cachean por petición.

> Decisión pendiente: `ED-113` pide claims `org_id`/`role` en el token. Con Prisma y una sola conexión, agregar claims personalizados requiere un auth hook de Supabase y no reemplaza la resolución en el servidor. Propuesta: no usar claims de negocio; resolver en la API y mantener el JWT solo como prueba de identidad.

## 2. Matriz rol × tabla × operación

`C` crear, `R` leer, `U` actualizar, `D` desactivar (nunca borrado físico). `—` denegado. Todas las lecturas están además limitadas al edificio del actor.

| Tabla | admin | portería | residente |
| --- | --- | --- | --- |
| `organizations` | R | — | — |
| `buildings` | CRU | R (solo el suyo) | R (solo el suyo) |
| `units` | CRUD | R | R (solo las suyas) |
| `people` | CRUD | R (nombre del visitante esperado) | R (su propio registro) |
| `unit_memberships` | CRUD | R | R (las de su unidad) |
| `staff` | CRUD | R (compañeros del edificio) | — |
| `shifts` | CRUD | R (los propios) | — |
| `visits` | CRUD | R (del día y del edificio) | CRU (solo de sus unidades) |
| `qr_passes` | R | R | R (los de sus visitas) |
| `access_events` | R | CR (ingreso y egreso) | R (los de su unidad) |
| `events` | R | — | — |
| `deliveries` (S2) | R | CRU (alta y retiro) | R (los de su unidad) |
| `spaces` (S2) | CRUD | R | R |
| `reservations` (S2) | CRU | R | CRU (las propias) |
| `tickets` (S2) | CRU | — | CR (los de sus unidades) |
| `ticket_comments` (S2) | CR | — | CR (en sus tickets) |

## 3. Reglas de la matriz que se van a romper si nadie las mira

- **Administración no escribe accesos.** Un admin que puede "corregir" un acceso abre la puerta a un historial que miente. Si hay que corregir, se emite un evento compensatorio (RN-20).
- **Portería no ve datos personales completos.** Solo el nombre del visitante esperado y la unidad. No necesita el documento ni el teléfono del residente.
- **Residente no ve otras unidades del mismo edificio.** El aislamiento es por edificio *y* por unidad, no solo por edificio.
- **Nadie borra `events`.** Ni el admin.

## 4. Política RLS de referencia

Forma esperada, escrita dentro de una migración de Prisma:

```sql
ALTER TABLE units ENABLE ROW LEVEL SECURITY;

CREATE POLICY units_by_building ON units
  FOR SELECT TO authenticated
  USING (
    building_id IN (
      SELECT b.id FROM buildings b
      JOIN staff s ON s.building_id = b.id
      WHERE s.person_id = (SELECT id FROM people WHERE auth_user_id = auth.uid())
    )
  );
```

Detalles operativos que el SQL de arriba no cubre y hay que decidir al implementar `ED-112`:

1. Un residente no está en `staff`: necesita otra rama de la política que llegue por `unit_memberships`.
2. `auth.uid()` requiere que `people.auth_user_id` esté poblado; las personas sin usuario quedan fuera por diseño (RN-07).
3. Las políticas son `FOR SELECT`. Las escrituras de la API pasan por el rol `postgres` y no las usan; escribirlas igual para `INSERT`/`UPDATE` solo tiene sentido si algún cliente habla directo con Supabase.
4. Realtime requiere política de `SELECT` sobre `access_events` para el panel de portería (`ED-110`).

## 5. Pruebas que verifican esta matriz

| Caso | Verifica |
| --- | --- |
| TC-AUTH-05 | Endpoint sin token: `401` |
| TC-RBAC-01 | Residente crea unidad: `403`, no se crea nada |
| TC-RBAC-02 | Residente abre ruta de admin por URL: redirige o deniega |
| TC-MT-01 a TC-MT-04 | Aislamiento entre edificios A y B, incluido el buscador global |
| `ED-411` | La misma batería sobre el build final |

Estos casos viven en `qa/test-cases/`. Esta tabla es el índice, no la prueba.

---
estado: borrador
version: 0.3
fecha: 2026-12-19
---

# PLAN — ED-115 · accesos · cómo se construye

> **Estado:** propuesta técnica pendiente de aprobación. No autoriza implementación ni la creación de `tasks.md`.
> **Fuente de comportamiento:** `docs/04-specs/access/spec.md`. Este documento cita los `R-ACC-xx`, `RF-xx`, `RN-xx` y `UC-xx`; no los reescribe.
> **Contraste realizado sobre:** `feature/ED-115-pase-qr` publicada en `origin`; las citas `archivo:línea` refieren al estado de la rama vigente al escribir este plan.

## 1. Resumen

| Campo | Valor |
| :--- | :--- |
| Feature | ED-115 · pase QR firmado, vigencia, reconsulta y un solo uso |
| Spec de referencia | `docs/04-specs/access/spec.md` (versión vigente en la rama) |
| Estado | `borrador` · revisión de hallazgos incorporada; pendiente de aprobación |
| Dueño técnico | Backend · aprobación pendiente de Kevin |
| Rama / HEAD de partida | `feature/ED-115-pase-qr` |

Se propone construir la emisión inicial de visitas y pases, su reconsulta por el residente, la cancelación con revocación en cascada y un servicio interno de validación/consumo reutilizable. Quedan fuera el check-in/check-out como hechos operativos, el panel de portería, la emisión adicional, la revocación individual y el rate limit.

**Frontera confirmada por Kevin:** ED-115 entrega `validate(tx)` y `consume(tx)` como servicios internos, con pruebas, pero **no expone un endpoint público que consuma un pase por sí solo**. ED-116 invocará `consume(tx)` dentro de la misma transacción del `access_event`, la transición de la visita y la auditoría. Antes de tareas hay que volcar esta frontera y el mapeo de los `TC-QR` a la spec; esta entrega no modifica la spec.

## 2. Contraste con el código actual

| Requisito | Qué existe hoy | Veredicto |
| :--- | :--- | :--- |
| `R-ACC-01` | `Visit` y `QrPass` ya tienen unidad, autor, ventanas y estado (`backend/prisma/schema.prisma:186-234`). Hay políticas de inserción (`backend/prisma/migrations/20261217092424_rls_visits_write_policies/migration.sql:42-82` y `backend/prisma/migrations/20261217092832_rls_qr_passes_write_policies/migration.sql:124-173`), pero `AppModule` solo registra Health y Auth (`backend/src/app.module.ts:53-80`). | Parcial: faltan DTO, servicios y endpoints. |
| `R-ACC-02` | El borrador define `PassPresentation` (`backend/src/config/sprint1.openapi.ts:218-236`), pero no registra rutas (`backend/src/config/sprint1.openapi.ts:1-4`). La app no puede leer hashes ni nonce (`backend/prisma/migrations/20261217083951_rls_access_policies/migration.sql:20-35`); las políticas de residente permiten leer visitas y pases de sus unidades, no solo los creados por él (`backend/prisma/migrations/20261217083951_rls_access_policies/migration.sql:56-64,94-152`). | Nuevo: generación, recuperación y filtro de titularidad; endurecer también la lectura por creador. |
| `R-ACC-03` | Existe `used_at` y su restricción con `usado` (`backend/prisma/migrations/20261215182753_initial_schema/migration.sql:678-686`). La app solo tiene `UPDATE (status)` en pases (`backend/prisma/migrations/20261217092832_rls_qr_passes_write_policies/migration.sql:29-34`) y no escribe `access_events` (`backend/prisma/migrations/20261217092832_rls_qr_passes_write_policies/migration.sql:363-368`). | Nuevo: `consume(tx)` controlado y transaccional; no crear el acceso en ED-115. |
| `R-ACC-04` | Las ventanas son `timestamptz` y tienen restricción de período (`backend/prisma/schema.prisma:194-195,220-223`; `backend/prisma/migrations/20261215182753_initial_schema/migration.sql:673-686`). No hay servicio que clasifique antes, durante o después. | Nuevo: validación de ventana y pruebas de frontera. |
| `R-ACC-05` | ED-113 resuelve staff/turno y membresía mediante `can_access_building` y `can_access_unit` (`backend/prisma/migrations/20261216224647_rls_scope_functions/migration.sql:127-284`). Esas funciones usan fecha UTC para membresía (`backend/prisma/migrations/20261216224647_rls_scope_functions/migration.sql:197-204,270-277`) y las políticas de portería usan `date_trunc('day', now(), 'UTC')` (`backend/prisma/migrations/20261217083951_rls_access_policies/migration.sql:80-85,144-149`). | Parcial: reutilizar el contexto, pero migrar los cálculos de día a los helpers centrales de Argentina de §5.5 y contrastar el ámbito declarado. |
| `R-ACC-06` | `token_hash` es único (`backend/prisma/schema.prisma:217`), pero no existe generación ni verificación HMAC en `backend/src`. | Nuevo: token compacto, verificación de firma y búsqueda por hash. |
| `R-ACC-07` | `manual_code_hash` tiene un índice no único (`backend/prisma/schema.prisma:219,233`; `backend/prisma/migrations/20261215182753_initial_schema/migration.sql:393-405`). No hay código manual ni búsqueda. | Nuevo: derivación HMAC, unicidad, colisiones y consumo común con QR. |
| `R-ACC-08` | Hay cancelación y trigger de revocación (`backend/prisma/migrations/20261217092424_rls_visits_write_policies/migration.sql:89-163`; `backend/prisma/migrations/20261217092832_rls_qr_passes_write_policies/migration.sql:304-347`). Pero la política de actualización admite `can_manage_visit_pass(..., true)` con visita `programada` o `cancelada` (`backend/prisma/migrations/20261217092832_rls_qr_passes_write_policies/migration.sql:41-104,180-211`), así que no impide por sí sola una revocación individual. | Cambio: endurecer RLS/trigger, agregar servicio/eventos y cerrar la carrera cancelación/consumo. |
| `R-ACC-09` | `AuditService` envía todo actor `USER` a `emit_admin_event`; el camino `SYSTEM` hace `tx.event.create` (`backend/src/services/audit.service.ts:13-57`). El emisor SQL solo admite administración y acciones/entidades administrativas (`backend/prisma/migrations/20261217093432_rls_audit_writer/migration.sql:192-225,242-477`); el `INSERT` directo está revocado a la app (`backend/prisma/migrations/20261217093432_rls_audit_writer/migration.sql:510-515`). El catálogo TS no incluye `rejected` (`backend/src/models/audit-event.model.ts:6-20`). | Nuevo: emisor operativo, `qr_pass: rejected`, payload mínimo y rollback. |
| `R-ACC-10` | `visits.recurrence` es JSON anulable (`backend/prisma/schema.prisma:196`) y el borrador acepta un objeto libre (`backend/src/config/sprint1.openapi.ts:210-216`). `VisitCreated { visit, passes }` representa una visita con varios pases, no visitas independientes (`backend/src/config/sprint1.openapi.ts:234-236`). | Cambio de contrato: ocurrencias explícitas, máximo propuesto de 31 y respuesta agregada por visita (§5.1). |

**Conclusión:** la base de ED-113 es reutilizable, pero no existe una implementación QR terminada. Revocación, auditoría operativa, titularidad, consumo y cálculo de día local necesitan cambios explícitos; no basta con agregar controladores.

## 3. Decisión técnica

* **Stack:** NestJS 12, Prisma 7, PostgreSQL y Supabase Auth ya presentes (`backend/package.json:30-63`). Criptografía con `node:crypto`: HMAC-SHA256, bytes aleatorios y comparación de tiempo constante; sin librería JWT.
* **Patrón:** mantener `controllers/` / `services/` / `models/` (`backend/README.md:132-160`). No introducir una capa de dominio nueva mientras ADR-001 siga sin confirmar (`docs/03-arquitectura/README.md:52-68`).
* **Piezas propuestas:** `visits.controller.ts`, `visits.service.ts`, `qr-passes.service.ts`, DTOs en `models/`, extensión de `audit.service.ts` y `audit-event.model.ts`, y una migración Prisma con SQL RLS/funciones.
* **Alternativas descartadas:** JWT; guardar QR/código en claro o con cifrado reversible; endpoint público de consumo; índice parcial solo para pases `emitido`, que permite reutilizar un código viejo; rate limit, que pertenece a ED-406.
* **Restricciones:** toda consulta protegida pasa por `RlsContextService.run` (`backend/src/services/rls-context.service.ts:34-68`); no usar `DIRECT_URL` ni service role en dominio; proyecciones explícitas, sin `SELECT *`; los errores inesperados se propagan y revierten la transacción.

## 4. Dónde vive el dominio

| Capa / módulo | Ruta real o propuesta | Responsabilidad | Puede importar | Prohibido |
| :--- | :--- | :--- | :--- | :--- |
| Controller | `backend/src/controllers/visits.controller.ts` (nuevo) | Rutas, `@Roles`, `@CurrentUser`, validación de entrada y mapeo HTTP | DTOs y servicios | Prisma, HMAC, reglas de ventana/estado, queries |
| Visitas | `backend/src/services/visits.service.ts` (nuevo) | Membresía/titularidad, ocurrencias, creación y cancelación | `RlsContextService`, `QrPassService`, `AuditService`, Prisma `tx` | Controladores o conexión administrativa |
| Pases | `backend/src/services/qr-passes.service.ts` (nuevo) | Emisión, reconstrucción, `validate(tx)`, `consume(tx)` y clasificación de rechazos | `node:crypto`, `RlsContextService`, `AuditService`, Prisma `tx` | Controladores o secretos en claro |
| Modelos | `backend/src/models/visit.dto.ts`, `qr-pass.dto.ts` (nuevos) | Entrada/salida, resultados y payloads permitidos | Tipos de contrato | Reglas de negocio o acceso a base |
| Auditoría | `backend/src/services/audit.service.ts` y `models/audit-event.model.ts` | Emisor operativo y catálogo `visit`/`qr_pass`, incluido `rejected` | Funciones SQL controladas dentro de `tx` | `INSERT` directo de la app o lectura del evento sin RLS |
| Base | Nueva migración bajo `backend/prisma/migrations/` y `schema.prisma` | Índices, permisos, RLS, restricciones y funciones `SECURITY DEFINER` | Objetos calificados y contexto de identidad | `search_path` inseguro, identidad arbitraria o bypass de RLS |

**Interfaz para ED-116 (interna, no HTTP):** `consume(tx, actor, presentation, declaredScope)` devuelve un resultado tipado y se ejecuta dentro del `RlsContextService.run` del check-in; no abre otra transacción ni conexión. ED-115 la prueba directamente. ED-116 inserta `access_events`, cambia la visita y emite `access: checked_in` en la misma transacción.

| Regla | Protección propuesta |
| :--- | :--- |
| RN-06, RN-09 | Validación de entrada + `VisitsService` + políticas existentes; por ocurrencia: `validFrom > now()`, `validTo > validFrom` y `400` con campo |
| RN-10, RN-12 | Materialización por ocurrencia (máximo propuesto 31) + `passWindow` simple/recurrente dentro de la visita + restricción SQL |
| RN-11, RN-15 | `QrPassService.consume(tx)` con bloqueo y `UPDATE ... WHERE status='emitido' AND used_at IS NULL`; QR y manual convergen ahí |
| RN-13, RN-14, RN-16 | HMAC + búsqueda controlada + contraste de `declaredScope` con pase y turno ED-113 |
| RN-30, RN-31 | `VisitsService.cancel` + RLS endurecido + cascada + restricción contra cancelación con pase usado |
| RN-18, RN-21 | Emisor operativo en la misma `tx`; actor derivado de `current_account()`; irreconocibles solo en log técnico |

## 5. Modelo de datos y contratos

### 5.1 Recurrencia, ventanas y respuesta agregada

El borrador adopta la propuesta de revisión: **ocurrencias explícitas ISO 8601 y un máximo de 31 por solicitud**. El backend no interpreta `daily`/`weekly` ni expande fechas por zona local; el cliente envía instantes con offset (`-03:00` o `Z`) y PostgreSQL guarda `timestamptz`. Antes de `tasks.md` se confirma este contrato con el responsable de ED-108 (§9).

`VisitCreate` se define con `oneOf` en DTO y OpenAPI:

* **Visita simple:** `unitId`, `visitorName`, `reason`, `validFrom`, `validTo` y `passWindow` opcional. No se conserva la limitación del borrador actual, que no permitía acotar el pase de una visita simple.
* **Visita recurrente:** `unitId`, `visitorName`, `reason` y `recurrence.occurrences[]`, con `minItems: 1` y `maxItems: 31`. Cada ocurrencia tiene `validFrom`, `validTo` y `passWindow` opcional; no se exigen `validFrom`/`validTo` simples de nivel superior.

Ejemplo de visita simple con pase acotado:

```json
{
  "unitId": "uuid",
  "visitorName": "Visitante de prueba",
  "reason": "Visita familiar",
  "validFrom": "2026-12-20T14:00:00-03:00",
  "validTo": "2026-12-20T18:00:00-03:00",
  "passWindow": {
    "validFrom": "2026-12-20T15:00:00-03:00",
    "validTo": "2026-12-20T16:00:00-03:00"
  }
}
```

Ejemplo recurrente:

```json
{
  "unitId": "uuid",
  "visitorName": "Visitante de prueba",
  "reason": "Visita familiar",
  "recurrence": {
    "occurrences": [
      {
        "validFrom": "2026-12-20T14:00:00-03:00",
        "validTo": "2026-12-20T16:00:00-03:00",
        "passWindow": {
          "validFrom": "2026-12-20T14:30:00-03:00",
          "validTo": "2026-12-20T15:30:00-03:00"
        }
      }
    ]
  }
}
```

* Se valida todo el lote en el DTO/servicio antes de la primera inserción. En cada visita u ocurrencia se comprueban `validTo > validFrom`, `validFrom > now()` como regla estricta adoptada para hacer verificable la “fecha pasada” de UC-07, y una ventana de pase efectiva dentro de la ventana de la visita. Esta frontera estricta impide emitir un pase vigente en el instante de la creación (visita «de ahora»); si ED-108 necesita ese flujo, se acuerda con UC-07/spec antes de `tasks.md`. Si ED-108 acuerda otra frontera para “fecha pasada”, se edita UC-07/spec antes de tasks. Si `passWindow` omite un límite, se hereda el correspondiente de la visita; si excede la ventana o queda invertida, se rechaza, no se recorta (RN-12).
* Los errores son `400` con la ruta del campo afectado (`validFrom`, `validTo`, `passWindow.validFrom`, `recurrence.occurrences[i].validTo`, etc.). No se debe depender del error `42501` del trigger de emisión para validar una fecha pasada.
* El máximo `31` es una constante documentada en DTO/servicio y `maxItems: 31` en OpenAPI, no una variable de entorno. Superarlo responde `400` indicando el límite, como exige UC-07.
* Cada ocurrencia crea una `Visit` `programada` y un `QrPass`; `visits.recurrence` guarda metadatos canónicos de la ocurrencia, no una serie con estado ni cancelación de serie. La creación de todas las ocurrencias es atómica: si falla una validación, colisión o auditoría, no queda ninguna ocurrencia a medias.
* Se reemplaza `VisitCreated { visit, passes }` por `VisitCreated { items: Array<{ visit: Visit, presentation: PassPresentation }> }`. Una visita simple devuelve un elemento; una recurrente, uno por ocurrencia. `TC-ACC-02` verifica la independencia de las ocurrencias.

### 5.2 Material QR y código manual

1. Al emitir se genera un `nonce` aleatorio de al menos 128 bits. El payload canónico es `v1.<passId>.<nonce>`, sin datos personales; la firma es HMAC-SHA256 con `QR_SECRET` y el token es `payload.base64url(firma)`.
2. `token_hash` guarda `HMAC(QR_SECRET, "qr-lookup-v1\\0" + token)`, no el token. Validar exige formato estricto, firma válida con comparación de tiempo constante y una fila real obtenida por hash; el payload nunca autoriza por sí solo.
3. El código manual se deriva de `HMAC(QR_SECRET, "manual-v1\\0" + passId + "\\0" + nonce)`, convertido a seis dígitos con ceros a la izquierda. `manual_code_hash` guarda `HMAC(QR_SECRET, "manual-lookup-v1\\0" + code)`, no el código.
4. Para reconsultar, una función controlada devuelve el `nonce` **solo dentro del backend**, después de comprobar que el actor es el residente creador y que el pase sigue vigente. El backend reconstruye el mismo token y código; el nonce nunca aparece en DTO, log o evento. No se guarda token/código en claro ni cifrado reversible.
5. `QR_SECRET` será requerida en `backend/src/config/env.ts` y `backend/.env.example`, con longitud mínima de 32 caracteres, sin valor por defecto y sin imprimirla en errores. Hoy no está en ninguna de las dos (`backend/src/config/env.ts:4-15`; `backend/.env.example:1-31`).

**Unicidad y reintento:** se adopta un índice único `(org_id, manual_code_hash)` para **todas** las filas, no solo para `emitido` y no separado por edificio. Así un código viejo no puede ser capturado por un pase nuevo y identifica como máximo un pase dentro de la organización. Esta decisión reemplaza la propuesta parcial de issue #25; antes de implementarla hay que actualizar esa issue y sus comentarios y avisar a Marcos/QA, no dejar dos acuerdos contradictorios. La migración hará una comprobación previa de duplicados y se detendrá para remediación manual si existen; no borrará ni reescribirá historial.

La emisión usa una función SQL controlada dentro de la transacción exterior con `INSERT ... ON CONFLICT DO NOTHING RETURNING` (sin especificar una columna de conflicto, para cubrir también `token_hash` y `nonce`). Si no devuelve fila por una colisión de unicidad, el servicio genera un nonce nuevo, recalcula token/código/hashes y reintenta de forma acotada **dentro de la misma transacción exterior**. No se captura una excepción de unicidad para reintentar después: PostgreSQL ya habría abortado la transacción. Solo cuando `RETURNING` devuelve la fila se emite `qr_pass: created`; cualquier otro error se propaga. Si una ocurrencia posterior falla, la transacción exterior revierte todas las ocurrencias y sus eventos. Si se agotan los reintentos, se devuelve un conflicto de dominio `409` identificado y se revierte la creación completa, no un `500` inesperado.

La prueba de integración debe forzar una colisión en el primer intento y comprobar que el reintento inserta el pase y que el resto de las ocurrencias y sus eventos se confirman; otra prueba agota los reintentos y verifica rollback completo. El límite de capacidad del espacio de seis dígitos queda documentado en §7.

### 5.3 Endpoints de ED-115

| Ruta | Rol | Respuesta y errores |
| :--- | :--- | :--- |
| `POST /visits` | `resident` | `201` con `VisitCreated`; `400` con campo afectado por fecha pasada, ventana invertida, `passWindow` fuera de la visita o más de 31 ocurrencias; `403` sin membresía vigente; `409` por colisión agotada o conflicto de integridad |
| `GET /visits` | `resident` | `200` paginado, solo visitas creadas por el residente autenticado; filtros `page`, `pageSize`, `unitId` |
| `GET /visits/{id}` | `resident` | `200` con metadatos de una visita propia; `404` si no existe o no es accesible |
| `POST /visits/{id}/cancel` | `resident`, `admin` | `200` con la visita cancelada; `403` si no es creador/admin de su org, `404` inaccesible, `409` estado terminal o carrera |
| `GET /visits/{id}/passes` | `resident` | `200` paginado de metadatos de pases de visitas propias, sin hashes, nonce, token ni código |
| `GET /visits/{id}/passes/{passId}` | `resident` | `200` con el mismo `PassPresentation` mientras esté vigente; `404` por titularidad/ámbito, `409` si usado, revocado, vencido o aún no vigente |

Para resolver la lectura entre residentes se adopta el criterio restrictivo: **metadatos de visita y material de pase solo del creador** para el rol residente; la membresía sobre la unidad no basta. Esto amplía la prohibición actual de la spec, que menciona expresamente el material del pase pero no los metadatos de la visita, por lo que debe quedar alineado en `R-ACC-02`/UC-08 antes de implementar. Admin y portería conservan sus ámbitos propios. Si Kevin prefiere metadatos por unidad, debe cambiar esta tabla y las pruebas; no se deja una promesa ambigua.

No existen en el contrato borrador la emisión adicional ni la revocación individual: la primera queda fuera de S1 (spec §7-7) y la segunda está prohibida por RN-31; **solo se cancela la visita**. Tampoco se registra en ED-115 `POST /access-events/check-in` ni `check-out`, que pertenecen a ED-116.

Para presentaciones internas, los rechazos de dominio se devuelven como **resultado tipado**, no como excepción lanzada antes del commit: así el evento `qr_pass: rejected` puede confirmarse aunque no cambie el pase. Los errores inesperados sí se propagan y revierten todo. Cuando ED-116 exponga la presentación, se propone: `400` material malformado, `404` si no identifica un pase accesible, `403` sin turno/rol y `409` para vencido, aún no vigente, usado, revocado o discrepancia de edificio/unidad. `usedAt`/`validatedByStaffId` solo se devuelven cuando el ámbito coincide y está autorizado; una discrepancia recibe un motivo genérico.

### 5.4 Migraciones y autorización

* **Esquema:** cambiar el índice de `manual_code_hash` en `schema.prisma` y su migración al único `(org_id, manual_code_hash)` sobre todas las filas; mantener las restricciones de período/uso. Ejecutar comprobación previa de duplicados y `db:drift` después.
* **Emisión y colisiones:** la función SQL de emisión aplica el mecanismo `ON CONFLICT DO NOTHING RETURNING` y el reintento acotado descritos en §5.2, dentro de la misma transacción exterior de todas las ocurrencias. No se captura una excepción de unicidad para reintentar en una transacción abortada ni se confirma una ocurrencia parcial.
* **Búsqueda/recuperación:** funciones privadas `SECURITY DEFINER` con dueño interno sin login ni BYPASSRLS, `SET search_path = pg_catalog, pg_temp`, nombres calificados, columnas de retorno explícitas y `EXECUTE` revocado a `PUBLIC`, `anon`, `authenticated` y `service_role`; solo `ediflow_app` puede ejecutarlas. Derivan org/actor de `current_account()`, no de parámetros arbitrarios. No devuelven hashes; el nonce solo se devuelve al backend en la recuperación autorizada.
* **Consumo:** el servicio orquesta y una función controlada bloquea primero la visita padre, revalida turno/ámbito/ventana/estado y actualiza condicionalmente `status`/`used_at`. No se concede a la app un `UPDATE` genérico de `used_at`. La cancelación usa el mismo orden de bloqueos y una restricción que rechaza cancelar si existe un pase usado; el trigger de cascada solo revoca `emitido`.
* **Titularidad:** agregar el predicado de creador a la rama residente de `app_visits_select` y `app_qr_passes_select`, y repetirlo en el servicio para `GET /visits`, `GET /visits/{id}`, listado y reconsulta de pases. Así otro residente de la misma unidad no lee metadatos ni material ajenos. Esta ampliación respecto de la spec debe quedar explícita antes de implementar (§9).
* **Revocación:** separar la autorización de emisión de la de revocación. La revocación solo es válida cuando la visita ya está `cancelada`; debe reemplazarse la política actual que también acepta `programada`.
* **Auditoría general:** nueva función operativa y política mínima para `visit`/`qr_pass` y acciones `created`, `cancelled`, `used`, `revoked`, `rejected`. Para las acciones ordinarias valida actor, rol, org, recurso, ámbito y acción contra lista blanca SQL y TS. No se habilita `INSERT` directo a `ediflow_app`; se conservan los triggers append-only. El emisor devuelve el ID sin una lectura posterior que RLS pueda rechazar para residente/portería.
* **Excepción obligatoria para `qr_pass: rejected`:** el emisor recibe `declaredBuildingId`/`declaredUnitId` como parámetros separados —no confía en un payload editable— y deriva el actor de `current_account()`. Solo para esta acción exige staff activo y turno vigente en el **edificio declarado**, además de que el pase exista y pertenezca a la misma organización. Las columnas `org_id`/`building_id`/`unit_id` del evento siguen siendo las reales del pase; el payload guarda el motivo y el ámbito declarado. No se exige turno en el edificio del pase para este rechazo, porque el hecho auditado ocurrió en el edificio declarado. La política RLS de `events` debe permitir exactamente esta excepción; no basta con relajar la validación del servicio. Un pase de otra org se trata como irreconocible para evitar fuga entre organizaciones. Manipulados/inexistentes no generan evento; el log técnico contiene solo ID de petición y categoría de motivo, nunca token, código, nonce, hashes ni PII. El rechazo esperado se devuelve como resultado después del commit, no como error que revierta su propio evento.

### 5.5 Día local de Argentina (decisión incorporada)

No se mantiene UTC para los cálculos de “hoy” o “día”. Se crea una migración fundacional de ED-115, coordinada con ED-113/ED-110/ED-117, con una única zona `America/Argentina/Buenos_Aires` y helpers en `ediflow_private`:

* `local_timezone()` — `LANGUAGE sql`, `IMMUTABLE`, `SECURITY INVOKER`, `SET search_path = pg_catalog, pg_temp`; devuelve el literal de zona y es la única fuente de ese valor.
* `local_today(p_at timestamptz DEFAULT now())` — `LANGUAGE sql`, `STABLE`, `SECURITY INVOKER`, mismo `search_path`; devuelve `(p_at AT TIME ZONE ediflow_private.local_timezone())::date`. El parámetro permite probar fronteras sin relojes falsos.
* `local_day_range(p_at timestamptz DEFAULT now())` — `LANGUAGE sql`, `STABLE`, `SECURITY INVOKER`, mismo `search_path`; devuelve `tstzrange` `[00:00 ART, siguiente 00:00 ART)`. Calcula los extremos con `ediflow_private.local_today(p_at)::timestamp AT TIME ZONE ediflow_private.local_timezone()` y el día siguiente; no compara un `date` directamente con `timestamptz`, porque PostgreSQL usaría la zona de sesión y podría volver a medianoche UTC.

Se concede `EXECUTE` solo a `ediflow_app` y al rol propietario de las funciones existentes (`ediflow_rls_reader`), y se revoca a `PUBLIC`, `anon`, `authenticated` y `service_role`. La migración reemplaza los doce usos UTC localizados en:

* Membresías: `can_access_building` (`20261216224647_rls_scope_functions/migration.sql:197-204`), `can_access_unit` (`:270-277`), `app_unit_memberships_select` (`20261217082813_rls_staff_memberships_policies/migration.sql:123-130`) y `list_porter_residents` (`:204-211`), usando `ediflow_private.local_today()`.
* Filtro del día de portería: `app_visits_select` (`20261217083951_rls_access_policies/migration.sql:80-85`) y `app_qr_passes_select` (`:144-149`), usando `valid_from < upper(ediflow_private.local_day_range()) AND valid_to > lower(ediflow_private.local_day_range())`.

No cambian las comparaciones de instantes absolutos `starts_at <= now() < ends_at` de turnos, `valid_from <= now() < valid_to` de pases ni `valid_to > now()` del trigger de emisión. No hay migración de datos ni cambio de columnas `timestamptz`, ni zona por edificio en S1. ED-110/ED-117 deben reutilizar el mismo helper SQL, no repetir `Intl`/`-03:00` en TypeScript; la nota de `/porteria/visits/today` se actualiza en el cambio documental correspondiente.

Las pruebas de integración usan `p_at` fijo en `2026-12-20 23:59 ART` y `2026-12-21 00:00 ART` (`02:59`/`03:00 UTC` del día siguiente): membresía activa/vencida y filtro de visitas/pases cambian exactamente a medianoche local. También se ejecutan con rol `ediflow_app` y se revisan los tests existentes con fechas relativas.

## 6. Chequeo de constitución

| Principio | Cómo lo cumple este plan | Dónde se comprueba |
| :--- | :--- | :--- |
| `P-01` | Contexto RLS, funciones ED-113, filtro de creador para metadatos/material y contraste de building/unit; búsqueda por org derivada del actor | Políticas/migración + tests entre organizaciones, edificios y otro residente de la misma unidad para visitas y pases; `TC-MT-01` a `TC-MT-04` |
| `P-02` | `schema.prisma` y una migración Prisma son los únicos cambios de esquema; RLS/funciones van en SQL versionado | Revisión de migración + `npm run db:drift` + instalación limpia |
| `P-03` | Cancelar/revocar/consumir son cambios de estado; no hay DELETE; `events` sigue append-only | Revisión de schema/permisos + tests de UPDATE/DELETE/TRUNCATE rechazados |
| `P-04` | Cada comportamiento entra con test rojo antes del diff mínimo, incluidos concurrencia, rollback y rechazo | `tasks.md` posterior deberá identificar test y evidencia rojo por tarea |
| `P-05` | `QR_SECRET` solo por entorno; no se versionan secretos ni se registran token/código/nonce/hashes | Escaneo de secretos del diff + revisión de DTO/log/payload + `.env` ignorado |
| `P-06` | Validación explícita en tiempo de ejecución en el borde, como en `AuthController`; incluye fecha pasada, ventana invertida, `passWindow` y máximo 31 antes de insertar | Tests de cuerpo inválido `400` con campo afectado para cada DTO y ocurrencia |

## 7. Riesgos y límites

| Riesgo | Dónde | Mitigación |
| :--- | :--- | :--- |
| Dos presentaciones QR/manual consumen a la vez | `consume(tx)` | Bloqueo de visita + `UPDATE` condicional + único ganador; test concurrente que cuenta pases usados y eventos |
| Cancelación y presentación se aplican ambas | visita/pases | Mismo orden de bloqueos, restricción de pase usado y revalidación bajo bloqueo; test de ambas órdenes |
| Código manual reutilizado, ambiguo o colisión abortada | índice, emisión y búsqueda | Unicidad histórica por org + `ON CONFLICT DO NOTHING RETURNING` + reintento acotado + comprobación previa; tests de código viejo, colisión recuperada y rollback al agotar intentos |
| No se puede reconstruir el mismo material | nonce oculto | Derivación determinista, función autorizada y test de igualdad sin escritura; rotación de secreto fuera de S1 y requiere una spec nueva si se pide |
| Una función `SECURITY DEFINER` expone datos o identidad | migraciones | Dueño dedicado, search_path fijo, permiso EXECUTE mínimo, actor/org desde identidad verificada y pruebas con FORCE RLS y pool de conexiones |
| La auditoría se pierde, revierte el hecho o rechaza un entre edificios válido | `AuditService` | Emisor operativo en la misma tx; excepción expresa para `qr_pass: rejected` con turno en el edificio declarado y evento en el ámbito real; test de fallo con rollback y de rechazo entre edificios con evento persistido |
| Recurrencia ambigua o explosión de filas | DTO/servicio | Ocurrencias explícitas, máximo propuesto de 31, creación atómica y validación `400` por ocurrencia; confirmar el contrato con ED-108 antes de tasks |
| Día local calculado con UTC | membresía/turnos/listados | Helpers centrales `local_today()`/`local_day_range()` de §5.5, reemplazo de los doce usos UTC y pruebas en las fronteras 23:59/00:00 ART; coordinación con ED-110/ED-117 |
| Metadatos de otro residente expuestos por membresía de unidad | `app_visits_select` y servicios de lectura | Predicado de creador en RLS y servicio para visitas y pases; test de otro residente de la misma unidad para metadatos y material |
| Datos existentes rompen el índice | migración | Comprobación previa de duplicados, detención segura y remediación manual; no borrado automático |
| Swagger expuesto en entornos no productivos | `backend/src/main.ts:14-16` lo habilita solo si `NODE_ENV !== 'production'`; `backend/src/config/swagger.config.ts:23-38` | Riesgo transversal separado (dev/staging/demo, no producción); corrección/apagado y test 401 antes de demo o recomendación de merge, no tarea QR oculta |
| E2E sin usuarios reales | `SEED_AUTH_*` | No inventar UUID; completar usuarios confirmados y seed antes de E2E. Las pruebas de servicio/migración no dependen de eso |
| Rate limit ausente | validación | Fuera de ED-115 por RNF-06/ED-406; no agregarlo silenciosamente |

**Límites aceptados:** no hay rotación de `QR_SECRET`, emisión adicional, revocación individual, cancelación de serie, check-in/out, panel, precache ni rate limit en este recorte. Si alguno se vuelve necesario, se edita primero su RF/RN/spec o ADR responsable.

**Techo del código manual:** seis dígitos ofrecen como máximo `10^6` códigos por organización con la unicidad histórica propuesta. Con 10.000 pases históricos, la probabilidad aproximada de colisión por intento es 1 %; con 500.000, alrededor de 50 %, y cerca del millón el espacio se agota. Para S1 es un límite aceptado y los reintentos acotados devuelven un conflicto identificado al agotarse. Si crece el volumen, hay que cambiar la spec/longitud del código; no se relaja la unicidad ni se vuelve al índice parcial por edificio.

## 8. Pruebas por capa y límites manuales

| Requisito | Unitario (Vitest) | Integración PostgreSQL / servicio | Manual o E2E |
| :--- | :--- | :--- | :--- |
| `R-ACC-01`, `R-ACC-10` | Fecha pasada, `validTo > validFrom`, `passWindow` simple/recurrente, herencia/acotación, máximo 31 y campo del error | Membresía vigente, creación atómica de N visitas + N pases, independencia de cancelación, colisión recuperada y rollback al agotar reintentos | `TC-ACC-01`, `TC-ACC-02`; dependen de ED-108/ED-104 |
| `R-ACC-02` | Token/código deterministas, misma reconstrucción, manipulación y payload sin secretos | Creador para metadatos de visitas y material de pases, otro residente de la misma unidad, reconsulta sin escrituras y pase no vigente | `TC-ACC-01`; QA debe cubrir explícitamente visitas y pases de otro residente |
| `R-ACC-03`, `R-ACC-07` | Misma clasificación QR/manual, firma, comparación segura, doble uso y colisión de código | Dos llamadas concurrentes, QR contra manual, exactamente un `used_at` y un `used`; reintento de emisión sin transacción abortada y rollback si falla auditoría | `TC-QR-02`, `TC-QR-05` quedan para ED-116/ED-120 por la frontera confirmada |
| `R-ACC-04`, `R-ACC-05`, `R-ACC-06`, `R-ACC-08` | Fronteras `[validFrom, validTo)`, estados terminales y motivos | Turno/ámbito, edificio/unidad declarados, revocado, cancelación creador/admin, carreras y fronteras de día local de §5.5 | `TC-QR-01`, `03`, `04`, `06`, `07`, `08` quedan para ED-116/ED-120; `TC-ACC-03` es de ED-116 |
| `R-ACC-09` | Lista blanca, actor y minimización de payload/log | Evento en la misma tx, rollback, append-only, identificable vs irreconocible, ausencia de fuga entre organizaciones y rechazo entre edificios: turno en el edificio declarado, `building_id`/`unit_id` reales del pase y ámbito declarado en payload | Revisión QA de bitácora y del caso entre edificios; no inventar un `TC-xx` sin QA |
| RNF-03/04/19/25 | Validadores y clasificadores | Medición de rechazo `<1 s` con datos sembrados, concurrencia y escaneo de logs | La medición real de tablet/latencia queda para ED-109/ED-120; RNF-06 no se cubre aquí |

**Discrepancia de ID que QA debe resolver:** la revisión cita `TC-QR-06` para el cruce de edificios, pero `qa/test-cases/casos-sprint1.csv:21` asigna ese caso a `TC-QR-04`; `:23` asigna `TC-QR-06` a “antes del inicio de su ventana”. El test de integración se identifica por el comportamiento (rechazo entre edificios con evento persistido) hasta que QA alinee el ID; no se renombra ningún caso silenciosamente.

La prueba de aceptación de consumo se ejecuta contra `consume(tx)` en ED-115; la prueba de humo que escanea y registra ingreso solo puede cerrarse cuando ED-116 compone ese servicio con `access_events`. Esta distinción debe quedar escrita en la spec para que el criterio de éxito no prometa un E2E que ED-115 deliberadamente no expone.

## 9. Decisiones incorporadas y alineaciones antes de aprobar

### Responsables de revisión y confirmaciones

| Frente | Responsables | Confirmación requerida |
| :--- | :--- | :--- |
| Día local, RLS y auditoría | Luciano y Marcos (ED-113/ED-112; contexto del PR #37 y del comentario de Marcos sobre `local_today()`) | Revisar la migración nueva de `America/Argentina/Buenos_Aires`: helpers `local_today()` y `local_day_range()`, reemplazo de los 12 usos UTC en `can_access_building`, `can_access_unit`, `app_unit_memberships_select`, `list_porter_residents`, `app_visits_select` y `app_qr_passes_select`, más los ajustes de RLS/auditoría. Es una migración nueva que debe coordinarse con ED-110/ED-117. |
| Contrato de ocurrencias y respuesta | Kevin (ED-115/116) y el responsable de ED-108 | Confirmar las ocurrencias explícitas ISO, `passWindow` en visita simple y recurrente, el máximo 31 y `VisitCreated.items` antes de tocar OpenAPI y spec. |
| Titularidad de lecturas | Kevin y el responsable de ED-104/UC-08 | Confirmar R-ACC-02/UC-08: metadatos de visita y material de pase solo para el creador residente, antes de implementar RLS y endpoints. |
| Discrepancia de casos QR | QA — alexcalldev (ED-119/120/121) | Resolver la discrepancia `TC-QR-04`/`TC-QR-06`; ED-115 no renombra casos ni asigna el ID por su cuenta. |

> **Alcance documental:** Esta propuesta no modifica el texto de ningún RF ni RN. Se cumplen con la implementación los 13 RN citados en spec.md §3/§6 y los 4 RF que la spec cita como origen (RF-08, RF-09, RF-10, RF-13), con RF-06 (membresía vigente) y RF-07 (turnos) como dependencias indirectas ya cubiertas por ED-114/ED-113. Los cambios documentales pendientes se listan en «Cambio documental» de este mismo §9.

> **Alcance de la entrega:** el commit `1c5fa27` agrega únicamente `docs/04-specs/access/plan.md`; el PR conserva además cambios previos de la rama (spec, RF/RN/UC, OpenAPI y QA), que también deben revisarse. En este paso no se editan issues ni `tasks.md`: el Draft PR es un aviso al equipo, no una autorización para implementar ni mergear. Las confirmaciones se piden por issue #25 con deadline explícito (ver «Cambio documental» más abajo).

### Frontera de ED-115/ED-116

Kevin eligió **servicio compartido sin consumo público**. Hay que editar `spec.md` (§1, §4, `R-ACC-03`, `R-ACC-09` y §7) para declarar que ED-115 prueba `consume(tx)` internamente y que los `TC-QR` de humo se cierran al componer ED-116. No se crea `tasks.md` hasta que esa edición y este plan estén aprobados.

### Decisiones de esta revisión

| Decisión | Estado en este borrador | Alineación requerida antes de tasks |
| :--- | :--- | :--- |
| Ocurrencias explícitas ISO 8601, `passWindow` en visita simple y recurrente, máximo 31 | Incorporada como propuesta concreta en §5.1; no se usa `frequency`/`interval`/`until` ni variable de entorno | Confirmar con Kevin (ED-115/116) y ED-108 el máximo, la frontera estricta `validFrom > now()` y el contrato de §5.1; recién después actualizar spec §7-1, UC-07 y DTO/OpenAPI (`oneOf`, `minItems: 1`, `maxItems: 31`, `VisitCreated.items`). QA verifica `TC-ACC-02`; este PR no edita casos de prueba |
| Día local centralizado en `America/Argentina/Buenos_Aires` | Decisión incorporada en §5.5, coherente con el comentario de MarcosAVZ en PR #37 del 2026-12-18; se añade `local_day_range()` para no comparar `date` con `timestamptz` mediante la zona de sesión | Migración coordinada con ED-113/ED-110/ED-117; actualizar la nota de `/porteria/visits/today` y las pruebas de frontera; no repetir la zona en TypeScript |
| Unicidad histórica `(org_id, manual_code_hash)` y rechazo en el ámbito real del pase | Adoptadas en §5.2/§5.4, incluida la excepción de turno en el edificio declarado para `qr_pass: rejected` | Actualizar el acuerdo parcial previo de issue #25 y avisar a Marcos/QA; alinear el ID del caso entre edificios antes de escribir el test manual |
| Metadatos de visita y material de pase solo del creador para residente | Criterio restrictivo adoptado en §5.3/§5.4 para evitar filtrar `visitorName`, motivo y ventana a otro residente de la unidad | La spec actual solo prohíbe expresamente el material ajeno; Kevin debe confirmar y alinear `R-ACC-02`/UC-08 antes de implementar el predicado en `app_visits_select` |

### Cambio documental: ya alineado en esta rama vs. pendiente de confirmación

**Ya alineado en esta rama** (commits `8d4b3e5` y `3a0d5e2`, incluidos en el diff del PR): spec §7 (siete decisiones como propuesta de Kevin), R-ACC-08 con RN-30/RN-31, UC-07/UC-08/UC-09 (flujos y postcondiciones), RF-08/RF-13, RN-10/RN-12/RN-16, retiro de emisión adicional y revocación individual del OpenAPI borrador, `TC-ACC-02`/`TC-QR-08` en `casos-sprint1.csv`, `docs/README.md` §5 y `docs/04-specs/README.md`.

**Pendiente de confirmación** (se ejecuta en el mismo acto que la confirmación correspondiente; la spec no queda por delante de su origen):
* `spec.md`: R-ACC-02 (titularidad de metadatos de visita), R-ACC-03 y §4 (frontera `consume(tx)` interno y cierre de los TC-QR con ED-116), §1 (lista de RF).
* `07-casos-uso.md`: detalles de UC-07/UC-08 que dependan del contrato de ocurrencias (máximo 31, `passWindow`).
* OpenAPI borrador: `VisitCreate.oneOf`, `passWindow` en ambas variantes, máximo 31, `VisitCreated.items` y la nota de `/porteria/visits/today`.
* Issues #25, #13 y #17: menciones antiguas («endpoint de revocación por parte del residente» en #25, «acción de revocar» en ED-104/ED-108) y el acuerdo previo del índice del código manual.
* QA: resolver la discrepancia `TC-QR-04`/`TC-QR-06` señalada en §8 antes de asignar el caso manual de rechazo entre edificios.

Las confirmaciones se piden por issue #25 con deadline explícito; si vence el plazo sin objeción, las propuestas de este §9 quedan como decisión de Kevin y estas alineaciones se ejecutan antes de `tasks.md`.

## 10. Salida de esta propuesta

Con las alineaciones documentales de §9 confirmadas, se actualizan la spec, los RF/RN/UC afectados y el borrador OpenAPI en el mismo cambio correspondiente. Recién entonces se marca este plan como aprobado y se redacta `tasks.md` por historia, incluyendo como dependencias la migración de día local, el emisor operativo y las pruebas de colisión/concurrencia. Después de tasks, cada tarea de comportamiento entra con ATDD/TDD; esta entrega no contiene código de feature, migraciones ejecutadas, cambios externos ni tests nuevos.

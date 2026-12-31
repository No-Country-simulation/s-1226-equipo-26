---
estado: aprobado
version: 0.10
fecha: 2026-12-23
---

# PLAN — ACCESOS · cómo se construye

> **Estado por incrementos:** las secciones 1–10 documentan ED-115 v0.9 aprobado como base histórica; la sección 11 contiene el plan ED-116 aprobado el 2026-12-23. Para ED-116, el delta de spec re-aprobado y la sección 11 aprobada predominan sobre alcances y asignaciones QA anteriores, solo para `R-ACC-11` y `R-ACC-12`. La sección 12 contiene el delta ED-117 aprobado el 2026-12-26.

> **Estado:** aprobado para las secciones 1–12. La v0.6 quedó aprobada el 2026-12-21 junto con `tasks.md` v0.3; las v0.7/v0.8 precisaron T-11/T-12 y la v0.9 precisa lectura, paginación y titularidad de T-13, con decisiones explícitas de Kevin del 2026-12-22 y sin cambiar requisitos. La sección 12 quedó aprobada el 2026-12-26 y habilita redactar `tasks.md` desde `T-49`.
> **Fuente de comportamiento:** `docs/04-specs/access/spec.md`. Este documento cita los `R-ACC-xx`, `RF-xx`, `RN-xx` y `UC-xx`; no los reescribe.
> **Contraste realizado sobre:** `feature/ED-115-pase-qr` publicada en `origin`; las citas `archivo:línea` refieren al estado de la rama vigente al escribir este plan.

## 1. Resumen de ED-115 (base aprobada)

| Campo | Valor |
| :--- | :--- |
| Feature | ED-115 · pase QR firmado, vigencia, reconsulta y un solo uso |
| Spec de referencia | `docs/04-specs/access/spec.md` (versión vigente en la rama) |
| Estado | `aprobado` (v0.6, 2026-12-21; detalle en §9) |
| Dueño técnico | Backend (Kevin) |
| Rama / HEAD de partida | `feature/ED-115-pase-qr` |

Se propone construir la emisión inicial de visitas y pases, su reconsulta por el residente, la cancelación con revocación en cascada y un servicio interno de validación/consumo reutilizable. Quedan fuera el check-in/check-out como hechos operativos, el panel de portería, la emisión adicional, la revocación individual y el rate limit.

**Frontera ED-115/ED-116:** ED-115 entrega `validate(tx)` y `consume(tx)` como servicios internos, con pruebas, pero **no expone un endpoint público que consuma un pase por sí solo**. ED-116 invoca `consume(tx)` dentro de la misma transacción del `access_event`, la transición de la visita y la auditoría. La frontera y el mapeo de los `TC-QR` están en spec §4/§5 y R-ACC-03 (2026-12-21) y se ejecutan en `tasks.md`.

## 2. Contraste con el código actual

| Requisito | Qué existe hoy | Veredicto |
| :--- | :--- | :--- |
| `R-ACC-01` | `Visit` y `QrPass` ya tienen unidad, autor, ventanas y estado (`backend/prisma/schema.prisma:186-234`). Hay políticas de inserción (`backend/prisma/migrations/20261217092424_rls_visits_write_policies/migration.sql:42-82` y `backend/prisma/migrations/20261217092832_rls_qr_passes_write_policies/migration.sql:124-173`), pero `AppModule` solo registra Health y Auth (`backend/src/app.module.ts:53-80`). | Parcial: faltan DTO, servicios y endpoints. |
| `R-ACC-02` | El borrador define `PassPresentation` (`backend/src/config/sprint1.openapi.ts:218-236`), pero no registra rutas (`backend/src/config/sprint1.openapi.ts:1-4`). La app no puede leer hashes ni nonce (`backend/prisma/migrations/20261217083951_rls_access_policies/migration.sql:20-35`); las políticas de residente permiten leer visitas y pases de sus unidades, no solo los creados por él (`backend/prisma/migrations/20261217083951_rls_access_policies/migration.sql:56-64,94-152`). | Nuevo: generación, recuperación y filtro de titularidad; endurecer también la lectura por creador. |
| `R-ACC-03` | Existe `used_at` y su restricción con `usado` (`backend/prisma/migrations/20261215182753_initial_schema/migration.sql:678-686`), pero `qr_passes` no guarda quién consumió (`backend/prisma/schema.prisma:211-234`). La app solo tiene `UPDATE (status)` en pases (`backend/prisma/migrations/20261217092832_rls_qr_passes_write_policies/migration.sql:29-34`) y no escribe `access_events` (`backend/prisma/migrations/20261217092832_rls_qr_passes_write_policies/migration.sql:363-368`); `access_events.staff_id` pertenece a ED-116. | Nuevo: `consume(tx)` controlado y transaccional, con `used_by_staff_id` para poder devolver el primer uso; no crear el acceso en ED-115. |
| `R-ACC-04` | Las ventanas son `timestamptz` y tienen restricción de período (`backend/prisma/schema.prisma:194-195,220-223`; `backend/prisma/migrations/20261215182753_initial_schema/migration.sql:673-686`). No hay servicio que clasifique antes, durante o después. | Nuevo: validación de ventana y pruebas de frontera. |
| `R-ACC-05` | ED-113 resuelve staff/turno y membresía mediante `can_access_building` y `can_access_unit` (`backend/prisma/migrations/20261216224647_rls_scope_functions/migration.sql:127-284`). Esas funciones usan fecha UTC para membresía (`backend/prisma/migrations/20261216224647_rls_scope_functions/migration.sql:197-204,270-277`) y las políticas de portería usan `date_trunc('day', now(), 'UTC')` (`backend/prisma/migrations/20261217083951_rls_access_policies/migration.sql:80-85,144-149`). | Parcial: reutilizar el contexto, pero migrar los cálculos de día a los helpers centrales de Argentina de §5.5 y contrastar el ámbito declarado. |
| `R-ACC-06` | `token_hash` es único (`backend/prisma/schema.prisma:217`), pero no existe generación ni verificación HMAC en `backend/src`. | Nuevo: token compacto, verificación de firma y búsqueda por hash. |
| `R-ACC-07` | `manual_code_hash` tiene un índice no único (`backend/prisma/schema.prisma:219,233`; `backend/prisma/migrations/20261215182753_initial_schema/migration.sql:393-405`). No hay código manual ni búsqueda. | Nuevo: derivación HMAC, unicidad, colisiones y consumo común con QR. |
| `R-ACC-08` | Hay cancelación y trigger de revocación (`backend/prisma/migrations/20261217092424_rls_visits_write_policies/migration.sql:89-163`; `backend/prisma/migrations/20261217092832_rls_qr_passes_write_policies/migration.sql:304-347`). Pero la política de actualización admite `can_manage_visit_pass(..., true)` con visita `programada` o `cancelada` (`backend/prisma/migrations/20261217092832_rls_qr_passes_write_policies/migration.sql:41-104,180-211`), así que no impide por sí sola una revocación individual. | Cambio: endurecer RLS/trigger, agregar servicio/eventos y cerrar la carrera cancelación/consumo. |
| `R-ACC-09` | `AuditService` envía todo actor `USER` a `emit_admin_event` y después hace `tx.event.findUniqueOrThrow` (`backend/src/services/audit.service.ts:13-44`); `app_events_select` solo permite leer eventos a admin (`backend/prisma/migrations/20261217085649_rls_audit_policies/migration.sql:22-30`), así que una emisión de residente/portería puede insertar y luego fallar al releer. El emisor SQL solo admite administración y acciones/entidades administrativas (`backend/prisma/migrations/20261217093432_rls_audit_writer/migration.sql:192-225,242-477`); el `INSERT` directo está revocado a la app (`backend/prisma/migrations/20261217093432_rls_audit_writer/migration.sql:510-515`). El catálogo TS no incluye `rejected` (`backend/src/models/audit-event.model.ts:6-20`). | Nuevo: emisor operativo que devuelve el ID sin relectura, `qr_pass: rejected`, payload mínimo y rollback. |
| `R-ACC-10` | `visits.recurrence` es JSON anulable (`backend/prisma/schema.prisma:196`) y el borrador acepta un objeto libre (`backend/src/config/sprint1.openapi.ts:210-216`). `VisitCreated { visit, passes }` representa una visita con varios pases, no visitas independientes (`backend/src/config/sprint1.openapi.ts:234-236`). | Cambio de contrato adoptado: ocurrencias explícitas, máximo 31, metadato canónico por ocurrencia y respuesta agregada por visita (§5.1); DTO en T-10/T-12 y OpenAPI en T-15. |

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
| Auditoría | `backend/src/services/audit.service.ts` y `models/audit-event.model.ts` | Emisor operativo que devuelve el ID sin relectura y catálogo `visit`/`qr_pass`, incluido `rejected` | Funciones SQL controladas dentro de `tx` | `INSERT` directo de la app, `findUniqueOrThrow` posterior o lectura del evento sin RLS |
| Base | Nueva migración bajo `backend/prisma/migrations/` y `schema.prisma` | Índices, `used_by_staff_id`, rol dedicado, permisos, RLS, restricciones, guards y funciones controladas | Objetos calificados y contexto de identidad | `search_path` inseguro, identidad arbitraria, bypass de RLS o guards que se saltean por `current_user` |

**Interfaz para ED-116 (interna, no HTTP):** `validate(tx, actor, presentation, declaredScope, requestId)` y `consume(tx, actor, presentation, declaredScope, requestId)` devuelven un resultado tipado y se ejecutan dentro del `RlsContextService.run` del check-in; no abren otra transacción ni conexión. `requestId` lo genera el llamador en su frontera y lo propaga a logs y resultado; ED-115 lo prueba con IDs fijos y no inventa un middleware HTTP que hoy no existe.

Dentro de `run`, un rechazo de dominio **nunca se lanza como excepción**: se devuelve el resultado tipado y el llamador lo mapea a `400`/`404`/`409` **fuera** de `run`, de modo que Prisma confirme la transacción y conserve `qr_pass: rejected`. Los errores inesperados sí se propagan y revierten todo. `usedAt`/`validatedByStaffId` solo se incluyen cuando el ámbito coincide y está autorizado.

ED-115 prueba directamente esta interfaz. ED-116 inserta `access_events` con el mismo staff guardado en `qr_passes.used_by_staff_id`, cambia la visita y emite `access: checked_in` en la misma transacción; en su propia migración debe habilitar de forma controlada `programada → en_curso/finalizada`, que hoy rechazan `enforce_visit_app_update`/`app_visits_update`.

| Regla | Protección propuesta |
| :--- | :--- |
| RN-06, RN-09 | Validación de entrada + `VisitsService` + políticas existentes; por ocurrencia: `validFrom > now()`, `validTo > validFrom` y `400` con campo |
| RN-10, RN-12 | Materialización por ocurrencia (máximo 31) + `passWindow` simple/recurrente dentro de la visita + restricción SQL |
| RN-11, RN-15 | `QrPassService.consume(tx)` con bloqueo y `UPDATE ... WHERE status='emitido' AND used_at IS NULL`, persiste `used_at`/`used_by_staff_id`; QR y manual convergen ahí |
| RN-13, RN-14, RN-16 | HMAC + búsqueda controlada + contraste de `declaredScope` con pase y turno ED-113 |
| RN-30, RN-31 | `VisitsService.cancel` + RLS endurecido + cascada + restricción contra cancelación con pase usado |
| RN-18, RN-21 | Emisor operativo en la misma `tx`, sin relectura; actor derivado de `current_account()`; rechazo tipado y mapeo HTTP fuera de `run`; irreconocibles solo en log técnico con `requestId` + categoría |

## 5. Modelo de datos y contratos

### 5.1 Recurrencia, ventanas y respuesta agregada

Contrato adoptado (frente 2 de issue #25, confirmado por vencimiento de plazo; detalle en §9): **ocurrencias explícitas ISO 8601 y un máximo de 31 por solicitud**. El backend no interpreta `daily`/`weekly` ni expande fechas por zona local; el cliente envía instantes con offset (`-03:00` o `Z`) y PostgreSQL guarda `timestamptz`.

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

* Se valida todo el lote en el DTO/servicio antes de la primera inserción. En cada visita u ocurrencia se comprueban `validTo > validFrom`, `validFrom > now()` como regla estricta de frontera de contrato, alineada con la excepción «fecha igual o pasada» de UC-07 y con spec R-ACC-01/P1-1, y una ventana de pase efectiva dentro de la ventana de la visita. Esta frontera estricta impide emitir un pase vigente en el instante de la creación (visita «de ahora»); es decisión de trabajo del área (2026-12-18); cualquier cambio de frontera se edita en UC-07/spec en el mismo acto. Si `passWindow` omite un límite, se hereda el correspondiente de la visita; si excede la ventana o queda invertida, se rechaza, no se recorta (RN-12).
* Los errores son `400` con la ruta del campo afectado (`validFrom`, `validTo`, `passWindow.validFrom`, `recurrence.occurrences[i].validTo`, etc.). No se debe depender del error `42501` del trigger de emisión para validar una fecha igual o pasada.
* El máximo `31` es una constante documentada en DTO/servicio y `maxItems: 31` en OpenAPI, no una variable de entorno. Superarlo responde `400` indicando el límite, como exige UC-07.
* Cada ocurrencia crea una `Visit` `programada` y un `QrPass`. En una visita recurrente, `visits.recurrence` guarda el objeto canónico `{ validFrom, validTo, passWindow }` de esa ocurrencia, con `passWindow` efectivo ya heredado o acotado y siempre presente; el objeto canónico usa camelCase `{validFrom, validTo, passWindow:{validFrom, validTo}}` y cada fecha se serializa con `Date.toISOString()` (UTC, milisegundos y `Z`), precisión aprobada por Kevin el 2026-12-22; en una visita simple queda `NULL`. Es un metadato de trazabilidad, no una serie con estado ni cancelación de serie: `visits.valid_from`/`valid_to` y `qr_passes.valid_from`/`valid_to` siguen siendo la única fuente operativa para validar. T-12 comprueba igualdad y no `NULL`; T-15 refleja este formato en OpenAPI. La creación de todas las ocurrencias es atómica: si falla una validación, colisión o auditoría, no queda ninguna ocurrencia a medias.
* Se reemplaza `VisitCreated { visit, passes }` por `VisitCreated { items: Array<{ visit: Visit, presentation: PassPresentation }> }`, con la forma exacta aprobada por Kevin el 2026-12-22: `items: [{ visit: Visit, presentation: { pass: Pass, qrToken, manualCode } }]`, reutilizando los schemas completos `Visit`, `Pass` y `PassPresentation` del borrador OpenAPI y sin nonce ni hashes. Una visita simple devuelve un elemento; una recurrente, uno por ocurrencia. `TC-ACC-02` verifica la independencia de las ocurrencias.

### 5.2 Material QR y código manual

1. Al emitir se genera un `nonce` aleatorio de 16 bytes (128 bits), codificado en base64url sin padding (22 caracteres). El payload canónico es `v1.<passId>.<nonce>`, sin datos personales; la firma es HMAC-SHA256 con `QR_SECRET` y el token es `payload.base64url(firma)`.
2. `token_hash` guarda `HMAC(QR_SECRET, "qr-lookup-v1\\0" + token)` en hexadecimal minúsculo, no el token. Validar exige formato estricto, firma válida con comparación de tiempo constante y una fila real obtenida por hash; el payload nunca autoriza por sí solo.
3. El código manual se deriva de `HMAC(QR_SECRET, "manual-v1\\0" + passId + "\\0" + nonce)`: se interpretan sus primeros 4 bytes como `uint32` big-endian, se aplica módulo `1.000.000` y se formatea a seis dígitos con ceros a la izquierda. `manual_code_hash` guarda `HMAC(QR_SECRET, "manual-lookup-v1\\0" + code)` en hexadecimal minúsculo, no el código.

4. Para reconsultar, una función controlada con el dueño/permisos de T-05 comprueba **primero creador y ámbito** y devuelve un resultado tipado: `no_visible` (sin datos), `no_vigente` (motivo, sin nonce) o `vigente` (nonce **solo dentro del backend**). Así un pase ajeno recibe `404` aunque esté vencido y uno propio no vigente recibe `409`. El backend reconstruye el mismo token y código. El nonce nunca aparece **como campo separado** en DTO, log, error o evento: solo viaja dentro del `qrToken` firmado entregado al titular; los escaneos revisan campos/atributos, no el substring del token. No se guarda token/código en claro ni cifrado reversible.
5. `QR_SECRET` será requerida en `backend/src/config/env.ts` y `backend/.env.example`, con longitud mínima de 32 caracteres, sin valor por defecto y sin imprimirla en errores. Hoy no está en ninguna de las dos (`backend/src/config/env.ts:4-15`; `backend/.env.example:1-31`).

Estas codificaciones quedaron precisadas y aprobadas por Kevin el 2026-12-22; los tests deterministas citan este contrato y no una elección implícita de la implementación.

**Unicidad y reintento:** índice único adoptado `(org_id, manual_code_hash)` para **todas** las filas, no solo para `emitido` y no separado por edificio. Así un código viejo no puede ser capturado por un pase nuevo y identifica como máximo un pase dentro de la organización. Esta decisión reemplaza el acuerdo parcial de issue #25; la actualización de esa issue queda pendiente para el PR de implementación (§9), para no dejar dos acuerdos contradictorios. La migración hará una comprobación previa de duplicados y se detendrá para remediación manual si existen; no borrará ni reescribirá historial.

La emisión usa una función SQL controlada dentro de la transacción exterior con `INSERT ... ON CONFLICT DO NOTHING RETURNING` (sin especificar una columna de conflicto, para cubrir también `token_hash` y `nonce`). El `passId` se genera una vez por emisión; si no devuelve fila por una colisión de unicidad, el servicio genera un nonce nuevo, recalcula token/código/hashes y reintenta **dentro de la misma transacción exterior**, hasta `MAX_EMIT_ATTEMPTS = 5` intentos totales (inicial + 4 reintentos), constante aprobada por Kevin el 2026-12-22. No se captura una excepción de unicidad para reintentar después: PostgreSQL ya habría abortado la transacción. Solo cuando `RETURNING` devuelve la fila se emite `qr_pass: created`; cualquier otro error se propaga. Si una ocurrencia posterior falla, la transacción exterior revierte todas las ocurrencias y sus eventos. Si se agotan los cinco intentos, se lanza `QrPassEmissionConflictException extends ConflictException`, con HTTP `409` y código estable `QR_PASS_EMISSION_EXHAUSTED`; la excepción propaga dentro de `RlsContextService.run` para revertir la creación completa y cualquier escritura previa de la tx exterior. Es una excepción explícita y acotada a este conflicto de emisión, aprobada por Kevin el 2026-12-22: no cambia el resultado tipado con mapeo HTTP fuera de `run` exigido para `validate`/`consume` en §4.

La prueba de integración debe forzar una colisión en el primer intento y comprobar que el reintento inserta el pase y que el resto de las ocurrencias y sus eventos se confirman; otra prueba agota los reintentos y verifica rollback completo. El límite de capacidad del espacio de seis dígitos queda documentado en §7.

### 5.3 Endpoints de ED-115

| Ruta | Rol | Respuesta y errores |
| :--- | :--- | :--- |
| `POST /visits` | `resident` | `201` con `VisitCreated`; `400` con campo afectado por fecha igual o pasada, ventana invertida, `passWindow` fuera de la visita o más de 31 ocurrencias; `403` sin membresía vigente; `409` por colisión agotada o conflicto de integridad |
| `GET /me/units` (ED-108) | `resident` | `200` con las unidades activas donde tiene membresía vigente hoy: `id`, `code`, `buildingId`, `buildingName` y `towerName`; lista vacía si no tiene. El `id` es el `unitId` de `POST /visits`; ambos usan `can_access_unit(..., 'resident')` |
| `GET /visits` | `resident` | `200` paginado, solo visitas creadas por el residente autenticado; filtros `page`, `pageSize`, `unitId` |
| `GET /visits/{id}` | `resident` | `200` con metadatos de una visita propia; `404` si no existe o no es accesible |
| `POST /visits/{id}/cancel` | `resident`, `admin` | `200` con la visita cancelada; `403` si no es creador/admin de su org, `404` inaccesible, `409` estado terminal o carrera |
| `GET /visits/{id}/passes` | `resident` | `200` paginado de metadatos de pases de visitas propias, sin hashes, nonce, token ni código |
| `GET /visits/{id}/passes/{passId}` | `resident` | `200` con el mismo `PassPresentation` mientras esté vigente; `404` por titularidad/ámbito, `409` si usado, revocado, vencido o aún no vigente |

Precisión de T-12 aprobada por Kevin el 2026-12-22: antes de escribir, **dentro de la misma tx**, el servicio corrobora `current_account()`, visibilidad de la unidad y `can_access_unit(..., 'resident')`. Unidad inexistente, invisible o sin membresía vigente devuelve un resultado tipado que el controller mapea fuera de `run` a `403` genérico, sin escrituras y sin oráculo de existencia. Todo error durante la creación propaga dentro de `run` y revierte todas las ocurrencias, incluido el `409` de emisión; el mapeo fuera de `run` solo aplica al rechazo previo a escrituras. Como decisión de implementación, el controller pasa `new Date()` a `parseVisitCreate` (la frontera exacta ya se prueba en T-10) y `visit:created` usa payload `{}` mínimo.

Para resolver la lectura entre residentes se adopta el criterio restrictivo: **metadatos de visita y material de pase solo del creador** para el rol residente; la membresía sobre la unidad no basta. Esta ampliación quedó alineada en R-ACC-02/UC-08 el 2026-12-21 (spec §6 y §5 P1-1). Admin y portería conservan sus ámbitos propios.

Precisión de T-13 aprobada por Kevin el 2026-12-22: `GET /visits` siempre responde `200` filtrado a visitas propias; otro residente o un `unitId` válido sin filas propias recibe `items: []`/`total: 0`. `GET /visits/{id}` y `GET /visits/{id}/passes` con padre inexistente o ajeno responden `404` genérico; con padre propio, passes devuelve `PassPage`. `unitId` no UUID responde `400`; UUID válido inaccesible responde `200` vacío. Paginación: `page=1`, `pageSize=20`, máximo `100`; valores no enteros, `<1` o `pageSize>100` responden `400`, sin clamp. Orden estable `valid_from ASC, id ASC` en visitas y pases; `total` cuenta solo filas propias filtradas. Los tres GET conservan `@Roles(resident)`; admin/portería se verifican solo a nivel RLS/SQL, sin ampliar roles HTTP. La lectura residente exige membresía vigente **y** creador, con identidad derivada de `current_account()` dentro de la tx. Precisión SQL de implementación: predicado residente-only adicional sobre la visita padre en `app_qr_passes_select`, sin helpers, grants nuevos, `can_manage_visit_pass` ni recursión `visits → qr_passes → visits`.

No existen en el contrato borrador la emisión adicional ni la revocación individual: la primera queda fuera de S1 (spec §7-7) y la segunda está prohibida por RN-31; **solo se cancela la visita**. Tampoco se registra en ED-115 `POST /access-events/check-in` ni `check-out`, que pertenecen a ED-116.

Para presentaciones internas se aplica el contrato de §4: resultado tipado con `requestId`, mapeo HTTP fuera de `RlsContextService.run` y commit de la tx también cuando hay rechazo; los errores inesperados sí revierten todo. Cuando ED-116 exponga la presentación, se propone: `400` material malformado, `404` si no identifica un pase accesible, `403` sin turno/rol y `409` para vencido, aún no vigente, usado, revocado o discrepancia de edificio/unidad. `usedAt`/`validatedByStaffId` salen de `used_at`/`used_by_staff_id` y solo se devuelven cuando el ámbito coincide y está autorizado; una discrepancia recibe un motivo genérico. En la reconsulta del residente, la visibilidad se comprueba antes que la vigencia (§5.2) para no revelar pases ajenos con un `409`.

### 5.4 Migraciones y autorización

* **Esquema:** cambiar el índice de `manual_code_hash` en `schema.prisma` y su migración al único `(org_id, manual_code_hash)` sobre todas las filas; mantener las restricciones de período/uso. Agregar `qr_passes.used_by_staff_id` nullable con relación a `Staff` para persistir quién consumió el pase. El backfill histórico usa `access_events.staff_id` solo cuando existe una fuente inequívoca; si un pase ya usado no permite determinar el actor, la migración se detiene para remediación y no inventa un validador. `used_by_staff_id` documenta el consumo del pase; `access_events.staff_id` sigue documentando el hecho de acceso de ED-116 y debe usar el mismo staff, con una prueba de consistencia. Ejecutar comprobación previa de duplicados y `db:drift` después.
* **Emisión y colisiones:** la función SQL de emisión aplica el mecanismo `ON CONFLICT DO NOTHING RETURNING` y el reintento acotado descritos en §5.2, dentro de la misma transacción exterior de todas las ocurrencias. No se captura una excepción de unicidad para reintentar en una transacción abortada ni se confirma una ocurrencia parcial. Precisión de implementación de T-11: se crea `ediflow_private.issue_qr_pass` con firma posicional `(uuid, uuid, text, text, text, timestamptz, timestamptz)` —passId, visita, token hash, nonce, manual hash y ventana—, `SECURITY DEFINER` owned by `ediflow_qr_pass_writer`, con `search_path` fijo y retorno `uuid` nulo cuando `ON CONFLICT DO NOTHING` no inserta. No acepta org, edificio, unidad ni actor arbitrarios: corrobora la org con `current_account()` y deriva el ámbito de la visita padre visible bajo RLS. `EXECUTE` queda solo para `ediflow_app` y se revoca a `PUBLIC`, `anon`, `authenticated` y `service_role`. El writer recibe solo los `GRANT` de columnas y la política `INSERT` mínimos para emitir; la migración revoca a `ediflow_app` el `INSERT` directo de `qr_passes` **tanto a nivel tabla como por columnas** y elimina `app_qr_passes_insert`. Conserva los demás grants transitorios para T-12/T-20/T-31.
* **Búsqueda/recuperación:** funciones privadas con dueño `ediflow_qr_pass_writer`, `SECURITY DEFINER` solo cuando necesitan leer columnas protegidas, `SET search_path = pg_catalog, pg_temp`, nombres calificados, columnas de retorno explícitas y `EXECUTE` revocado a `PUBLIC`, `anon`, `authenticated` y `service_role`; solo `ediflow_app` puede ejecutarlas. Derivan org/actor de `current_account()`, no de parámetros arbitrarios. No devuelven hashes. La recuperación comprueba primero creador/ámbito y devuelve `no_visible`, `no_vigente` o `vigente`; el nonce solo se devuelve al backend en el tercer caso y nunca como campo separado de DTO/log/error/evento.
* **Consumo:** el servicio orquesta y una función controlada, con el dueño/permisos de T-05, bloquea primero la visita padre mediante el advisory lock definido en T-05, revalida turno/ámbito/ventana/estado y actualiza condicionalmente `status`/`used_at`/`used_by_staff_id`. No se concede a la app un `UPDATE` genérico de esas columnas. Devuelve éxito o rechazo tipado con `requestId`; el mapeo HTTP se hace fuera de `RlsContextService.run` para confirmar también el evento de rechazo (§4). La cancelación usa el mismo orden de bloqueos y una restricción que rechaza cancelar si existe un pase usado; el trigger de cascada solo revoca `emitido`.
* **Rol QR y guards (T-05):** crear `ediflow_qr_pass_writer` con `NOLOGIN`, `NOINHERIT` y `NOBYPASSRLS`, sin membresía para `ediflow_app`; solo el usuario de migraciones puede asumirlo para crear los objetos. Será dueño de emisión/recuperación/consumo y tendrá solo los `GRANT` de columnas y políticas RLS mínimos sobre `visits`/`qr_passes` y las lecturas de identidad/ámbito base; staff/turnos se conceden solo cuando la función controlada correspondiente los invoque (T-31). `EXECUTE` queda solo para `ediflow_app`. Los helpers puros son `SECURITY INVOKER`; las funciones que leen/escriben columnas protegidas son `SECURITY DEFINER` con `search_path` fijo. Los guards quedan con **default deny**: `lock_visit_for_qr_issue` valida también bajo el rol interno; `revoke_cancelled_visit_passes` no depende de que `current_user` sea `ediflow_app`; `enforce_visit_app_update` solo admite transiciones allowlistadas y rechaza cualquier rol no declarado en vez de hacer `RETURN NEW`. En ED-115 el rol QR no recibe `UPDATE` sobre `visits`; ED-116 deberá agregar y probar `programada → en_curso/finalizada` en su propia migración.
* **Secuencia y lock decididos por Kevin (2026-12-21):** T-05 solo crea el rol, sus permisos base y endurecer los guards; conserva temporalmente los `GRANT` directos de ED-113 sobre `qr_passes` hasta que T-11/T-20/T-31 incorporen sus funciones controladas, y conserva `INSERT`/`UPDATE` de `visits` para `ediflow_app`. No crea emisión/recuperación/consumo ni `used_by_staff_id` en T-05. Los guards no tienen excepción para postgres/seed: `lock_visit_for_qr_issue` y `enforce_visit_app_update` son `SECURITY INVOKER` con allowlist/default deny; `revoke_cancelled_visit_passes` es `SECURITY DEFINER` owned by `ediflow_qr_pass_writer`, con `search_path` fijo y sin depender de `current_user`. Para bloquear la visita sin conceder `UPDATE` al writer se usa `pg_advisory_xact_lock` sobre una clave derivable de `(org_id, visit_id)`, con la misma clave y orden en emisión, cancelación y consumo. Los fixtures históricos pueden usar un helper privilegio únicamente en su setup, nunca como excepción del guard de producción.
* **Titularidad:** agregar el predicado de creador a la rama residente de `app_visits_select` y `app_qr_passes_select`, y repetirlo en el servicio para `GET /visits`, `GET /visits/{id}`, listado y reconsulta de pases. Así otro residente de la misma unidad no lee metadatos ni material ajenos. La ampliación quedó explícita en spec R-ACC-02 (2026-12-21); el predicado se implementa en tasks T-13 (§9).
* **Revocación:** separar la autorización de emisión de la de revocación. La revocación solo es válida cuando la visita ya está `cancelada`; debe reemplazarse la política actual que también acepta `programada`.
* **Auditoría general:** nueva función operativa, separada de `emit_admin_event`, con dueño dedicado `ediflow_operational_audit_writer` (`NOLOGIN`, `NOINHERIT`, `NOBYPASSRLS`), sin membresías para `ediflow_app` y con sus propios `GRANT`, membresías y políticas mínimas para `visit`/`qr_pass` y acciones `created`, `cancelled`, `used`, `revoked`, `rejected`; el rol `ediflow_audit_writer` y el emisor administrativo existente conservan su alcance actual. Esta precisión de least privilege se incorporó al plan al corregir la review independiente de T-03, sin cambiar R-ACC-09 ni el alcance aprobado. Para las acciones ordinarias valida actor, rol, org, recurso, ámbito y acción contra lista blanca SQL y TS, con `GRANT`/`EXECUTE` explícitos. No se habilita `INSERT` directo a `ediflow_app`; se conservan los triggers append-only. El emisor devuelve el ID y `AuditService` lo retorna sin `findUniqueOrThrow` ni otra lectura posterior que RLS pueda rechazar para residente/portería; T-03 lo prueba con actores que no tienen `SELECT` sobre `events`.
* **Excepción obligatoria para `qr_pass: rejected`:** el emisor recibe `declaredBuildingId`/`declaredUnitId` como parámetros separados —no confía en un payload editable— y deriva el actor de `current_account()`. Solo para esta acción exige staff activo y turno vigente en el **edificio declarado**, además de que el pase exista y pertenezca a la misma organización. Las columnas `org_id`/`building_id`/`unit_id` del evento siguen siendo las reales del pase; el payload guarda el motivo y el ámbito declarado. No se exige turno en el edificio del pase para este rechazo, porque el hecho auditado ocurrió en el edificio declarado. La política RLS de `events` debe permitir exactamente esta excepción; no basta con relajar la validación del servicio. Un pase de otra org se trata como irreconocible para evitar fuga entre organizaciones. Manipulados/inexistentes no generan evento; el log técnico contiene solo el `requestId` recibido del llamador y la categoría de motivo, nunca token, código, nonce, hashes ni PII. El servicio devuelve el rechazo tipado dentro de `run`; el llamador lo mapea a HTTP fuera de `run`, después de que Prisma confirma la tx, para no revertir su propio evento.

### 5.5 Día local de Argentina (decisión incorporada)

No se mantiene UTC para los cálculos de “hoy” o “día”. Se crea una migración fundacional de ED-115, coordinada con ED-113/ED-110/ED-117, con una única zona `America/Argentina/Buenos_Aires` y helpers en `ediflow_private`:

* `local_timezone()` — `LANGUAGE sql`, `IMMUTABLE`, `SECURITY INVOKER`, `SET search_path = pg_catalog, pg_temp`; devuelve el literal de zona y es la única fuente de ese valor.
* `local_today(p_at timestamptz DEFAULT now())` — `LANGUAGE sql`, `STABLE`, `SECURITY INVOKER`, mismo `search_path`; devuelve `(p_at AT TIME ZONE ediflow_private.local_timezone())::date`. El parámetro permite probar fronteras sin relojes falsos.
* `local_day_range(p_at timestamptz DEFAULT now())` — `LANGUAGE sql`, `STABLE`, `SECURITY INVOKER`, mismo `search_path`; devuelve `tstzrange` `[00:00 ART, siguiente 00:00 ART)`. Calcula los extremos con `ediflow_private.local_today(p_at)::timestamp AT TIME ZONE ediflow_private.local_timezone()` y el día siguiente; no compara un `date` directamente con `timestamptz`, porque PostgreSQL usaría la zona de sesión y podría volver a medianoche UTC.

Se concede `EXECUTE` solo a `ediflow_app` y al rol propietario de las funciones existentes (`ediflow_rls_reader`), y se revoca a `PUBLIC`, `anon`, `authenticated` y `service_role`. La migración reemplaza los doce usos UTC localizados en:

* Membresías: `can_access_building` (`20261216224647_rls_scope_functions/migration.sql:197-204`), `can_access_unit` (`:270-277`), `app_unit_memberships_select` (`20261217082813_rls_staff_memberships_policies/migration.sql:123-130`) y `list_porter_residents` (`:204-211`), usando `ediflow_private.local_today()`.
* Filtro del día de portería: `app_visits_select` (`20261217083951_rls_access_policies/migration.sql:80-85`) y `app_qr_passes_select` (`:144-149`), usando `valid_from < upper(ediflow_private.local_day_range()) AND valid_to > lower(ediflow_private.local_day_range())`.

No cambian las comparaciones de instantes absolutos `starts_at <= now() < ends_at` de turnos, `valid_from <= now() < valid_to` de pases ni `valid_to > now()` del trigger de emisión. No hay migración de datos ni cambio de columnas `timestamptz`, ni zona por edificio en S1. ED-110/ED-117 deben reutilizar el mismo helper SQL, no repetir `Intl`/`-03:00` en TypeScript; la nota de `/porteria/visits/today` se actualiza en el cambio documental correspondiente.

Las pruebas se dividen por el riesgo que cubren: **(a)** los helpers se prueban con `p_at` fijo en `2026-12-20 23:59 ART` y `2026-12-21 00:00 ART` (`02:59`/`03:00 UTC` del día siguiente), comprobando `local_today()` y los extremos de `local_day_range()`; **(b)** las políticas se prueban con rol `ediflow_app` sembrando membresías, visitas y pases con fechas relativas a `local_today()` (ayer, hoy, mañana), para verificar que membresía y filtro de portería usan el helper. `p_at` no modifica `now()`: no se afirma que un timestamp fijo mueva las políticas. También se revisan los tests existentes con fechas relativas.

## 6. Chequeo de constitución

| Principio | Cómo lo cumple este plan | Dónde se comprueba |
| :--- | :--- | :--- |
| `P-01` | Contexto RLS, funciones ED-113, rol QR dedicado con guards default deny, filtro de creador para metadatos/material y contraste de building/unit; búsqueda por org derivada del actor | Políticas/migración + tests entre organizaciones, edificios y otro residente de la misma unidad, escrituras directas rechazadas y caminos controlados permitidos; `TC-MT-01` a `TC-MT-04` |
| `P-02` | `schema.prisma` y una migración Prisma son los únicos cambios de esquema; RLS/funciones van en SQL versionado | Revisión de migración + `npm run db:drift` + instalación limpia |
| `P-03` | Cancelar/revocar/consumir son cambios de estado; no hay DELETE; `events` sigue append-only | Revisión de schema/permisos + tests de UPDATE/DELETE/TRUNCATE rechazados |
| `P-04` | Cada comportamiento entra con test rojo antes del diff mínimo, incluidos concurrencia, rollback y rechazo | `tasks.md` identifica el test y la comprobación de cada tarea |
| `P-05` | `QR_SECRET` solo por entorno; no se versionan secretos ni se registran token/código/nonce/hashes. El nonce nunca es un campo separado de DTO/log/error/evento: solo viaja dentro del `qrToken` firmado del titular | Escaneo de secretos del diff + revisión de campos/atributos de DTO/log/payload (no substring del token) + `.env` ignorado |
| `P-06` | Validación explícita en tiempo de ejecución en el borde, como en `AuthController`; incluye fecha igual o pasada, ventana invertida, `passWindow` y máximo 31 antes de insertar | Tests de cuerpo inválido `400` con campo afectado para cada DTO y ocurrencia, con reloj inyectable para la frontera `validFrom > now()` |

## 7. Riesgos y límites

| Riesgo | Dónde | Mitigación |
| :--- | :--- | :--- |
| Dos presentaciones QR/manual consumen a la vez | `consume(tx)` | Bloqueo de visita + `UPDATE` condicional + único ganador; persistir `used_at`/`used_by_staff_id` y auditar también al perdedor; test concurrente que cuenta pases usados, validador y eventos |
| Cancelación y presentación se aplican ambas | visita/pases | Mismo orden de bloqueos, restricción de pase usado y revalidación bajo bloqueo; test de ambas órdenes |
| ED-116 cambia la visita y el guard actual lo rechaza | `enforce_visit_app_update` / `app_visits_update` | Contrato explícito en §4 y T-05; ED-116 agrega y prueba `programada → en_curso/finalizada` en su propia migración, sin relajar los guards de ED-115 |
| Código manual reutilizado, ambiguo o colisión abortada | índice, emisión y búsqueda | Unicidad histórica por org + `ON CONFLICT DO NOTHING RETURNING` + reintento acotado + comprobación previa; tests de código viejo, colisión recuperada y rollback al agotar intentos |
| No se puede reconstruir el mismo material | nonce oculto | Derivación determinista, función autorizada y test de igualdad sin escritura; rotación de secreto fuera de S1 y requiere una spec nueva si se pide |
| Una función `SECURITY DEFINER` expone datos o identidad, o un guard se saltea por rol | migraciones | `ediflow_qr_pass_writer` dedicado sin login/BYPASSRLS, search_path fijo, GRANT/RLS/EXECUTE mínimos, guards default deny, actor/org desde identidad verificada y pruebas de escrituras directas con ambos roles |
| La auditoría se pierde, revierte el hecho o rechaza un entre edificios válido | `AuditService` | Emisor operativo en la misma tx que devuelve ID sin relectura; excepción expresa para `qr_pass: rejected` con turno en el edificio declarado y evento en el ámbito real; tests con residente/portería sin SELECT, fallo con rollback y rechazo entre edificios persistido |
| Lanzar un `409` dentro de `run` borra el rechazo auditado | `consume(tx)` / ED-116 | Resultado tipado dentro de `run` y mapeo HTTP fuera, con commit también en rechazo; test del perdedor de una carrera y de errores inesperados que sí revierten |
| Recurrencia ambigua, metadato vacío o explosión de filas | DTO/servicio | Ocurrencias explícitas, máximo 31, `recurrence` canónica por ocurrencia, creación atómica y validación `400`; contrato adoptado (§5.1), en tasks T-10/T-12/T-15. |
| Día local calculado con UTC | membresía/turnos/listados | Helpers centrales de §5.5 y reemplazo de los doce usos UTC; pruebas de helpers con `p_at` en 23:59/00:00 ART y de políticas con fechas relativas a `local_today()`; coordinación con ED-110/ED-117 |
| Metadatos de otro residente expuestos por membresía de unidad | `app_visits_select` y servicios de lectura | Predicado de creador en RLS y servicio para visitas y pases; test de otro residente de la misma unidad para metadatos y material |
| Datos existentes rompen el índice o impiden conocer quién usó un pase | migración | Comprobación previa de duplicados y de pases usados sin fuente de validador; detención segura y remediación manual, sin borrado ni actores inventados |
| Swagger expuesto en entornos no productivos | `backend/src/main.ts:14-16` lo habilita solo si `NODE_ENV !== 'production'`; `backend/src/config/swagger.config.ts:23-38` | Riesgo transversal separado (dev/staging/demo, no producción); corrección/apagado y test 401 antes de demo o recomendación de merge, no tarea QR oculta |
| E2E sin usuarios reales | `SEED_AUTH_*` | No inventar UUID; completar usuarios confirmados y seed antes de E2E. Las pruebas de servicio/migración no dependen de eso |
| Rate limit ausente | validación | Fuera de ED-115 por RNF-06/ED-406; no agregarlo silenciosamente |

**Límites aceptados:** no hay rotación de `QR_SECRET`, emisión adicional, revocación individual, cancelación de serie, check-in/out, panel, precache ni rate limit en este recorte. Si alguno se vuelve necesario, se edita primero su RF/RN/spec o ADR responsable.

**Techo del código manual:** seis dígitos ofrecen como máximo `10^6` códigos por organización con la unicidad histórica adoptada. Con 10.000 pases históricos, la probabilidad aproximada de colisión por intento es 1 %; con 500.000, alrededor de 50 %, y cerca del millón el espacio se agota. Para S1 es un límite aceptado y los reintentos acotados devuelven un conflicto identificado al agotarse. Si crece el volumen, hay que cambiar la spec/longitud del código; no se relaja la unicidad ni se vuelve al índice parcial por edificio.

## 8. Pruebas por capa y límites manuales

| Requisito | Unitario (Vitest) | Integración PostgreSQL / servicio | Manual o E2E |
| :--- | :--- | :--- | :--- |
| `R-ACC-01`, `R-ACC-10` | Fecha igual o pasada, `validTo > validFrom`, `passWindow` simple/recurrente, herencia/acotación, máximo 31 y campo del error | Membresía vigente, creación atómica de N visitas + N pases con `recurrence` canónica, independencia de cancelación, colisión recuperada y rollback al agotar reintentos | `TC-ACC-01`, `TC-ACC-02`; dependen de ED-108/ED-104 |
| `R-ACC-02` | Token/código deterministas, misma reconstrucción, manipulación y ausencia de nonce como campo separado | Listado/lectura propia con `page`/`pageSize`/`unitId`, otro residente de la misma unidad → `404`, pase propio no vigente → `409`, pase ajeno no vigente → `404`, reconsulta sin escrituras y metadatos sin material/hashes | `TC-ACC-01`; QA debe cubrir explícitamente visitas y pases de otro residente |
| `R-ACC-03`, `R-ACC-07` | Misma clasificación QR/manual, firma, comparación segura, doble uso, `requestId` y colisión de código | Dos llamadas concurrentes, QR contra manual, exactamente un `used_at`/`used_by_staff_id` y un `used`; segundo rechazo con autor/hora sin fuga de ámbito; reintento de emisión sin transacción abortada y rollback si falla auditoría | `TC-QR-02`, `TC-QR-05` quedan para ED-116/ED-120 por la frontera confirmada |
| `R-ACC-04`, `R-ACC-05`, `R-ACC-06`, `R-ACC-08` | Fronteras `[validFrom, validTo)`, estados terminales y motivos | Turno/ámbito, edificio/unidad declarados, revocado, cancelación creador/admin, carreras y fronteras de día local de §5.5 | `TC-QR-01`, `03`, `04`, `06`, `07`, `08` quedan para ED-116/ED-120; `TC-ACC-03` es de ED-116 |
| `R-ACC-09` | Lista blanca, actor y minimización de payload/log a `requestId` + categoría | Emisión como residente/portería sin relectura, evento en la misma tx, rollback, append-only, identificable vs irreconocible —incluido aún no vigente—, perdedor de carrera con commit fuera de `run`, ausencia de fuga entre organizaciones y rechazo entre edificios con ámbito real/declarado | Revisión QA de bitácora y de los casos entre edificios/antes de ventana; no inventar un `TC-xx` sin QA |
| RNF-03/04/19/25 | Validadores y clasificadores | Medición de rechazo `<1 s` con datos sembrados, concurrencia y escaneo de logs limitado a `requestId` + categoría, sin token/código/nonce/hashes/PII | La medición real de tablet/latencia queda para ED-109/ED-120; RNF-06 no se cubre aquí |

**Discrepancia de ID `TC-QR-04`/`TC-QR-06` — resuelta el 2026-12-19:** QA confirmó que `qa/test-cases/casos-sprint1.csv` es la fuente de IDs (`TC-QR-04` = cruce de edificios, `TC-QR-06` = antes del inicio de su ventana) y la spec §5 quedó alineada con esa asignación. El test de integración se identifica por el comportamiento (rechazo entre edificios con evento persistido) y cita el ID del CSV; no se renombra ningún caso silenciosamente.

La prueba de aceptación de consumo se ejecuta contra `consume(tx)` en ED-115; la prueba de humo que escanea y registra ingreso solo puede cerrarse cuando ED-116 compone ese servicio con `access_events`. Esta distinción quedó escrita en spec §4 (2026-12-21).

## 9. Decisiones y alineaciones

### Responsables y estado de los frentes

| Frente | Responsables | Estado al 2026-12-21 |
| :--- | :--- | :--- |
| Día local, RLS y auditoría | Luciano y Marcos (ED-113/ED-112; contexto del PR #37 y del comentario de Marcos sobre `local_today()`) | Luciano sin objeción (Discord 19/12): aprueba los helpers de día local y el approach del PR. Marcos sin respuesta antes del vencimiento → decisión de Kevin por vencimiento de plazo. Migración en tasks T-02/T-03/T-05, coordinada con ED-110/ED-117. |
| Contrato de ocurrencias y respuesta | Kevin (ED-115/116) y el responsable de ED-108 | ED-108 sin respuesta antes del vencimiento → decisión de Kevin por vencimiento de plazo. Contrato adoptado (§5.1); spec y UC-07 alineados (2026-12-21); DTO en T-10/T-12 y OpenAPI en T-15. |
| Titularidad de lecturas | Kevin y el responsable de ED-104/UC-08 | ED-104 sin respuesta antes del vencimiento → decisión de Kevin por vencimiento de plazo. Alineado en R-ACC-02/UC-08 (2026-12-21); predicado RLS en tasks T-13. |
| Discrepancia de casos QR | QA — alexcalldev (ED-119/120/121) | Resuelta el 2026-12-19: QA confirmó que el CSV es la fuente de IDs y la spec §5 quedó alineada; ED-115 no renombra casos. |

> **Alcance documental:** la rama ya editó RF-08/RF-13 y RN-10/12/16/18 (y agregó RN-30/31) en commits previos, en el mismo acto que la spec; este cambio no toca RF; RN-09 queda alineada en v0.6 con la frontera de inicio posterior a la creación. Se cumplen con la implementación los 13 RN citados en spec.md §3/§6 y los 4 RF de origen (RF-08/09/10/13), con RF-06/RF-07 como dependencias indirectas.

> **Alcance de la entrega:** el PR #43 contiene spec y plan (v0.6 aprobado el 2026-12-21). `tasks.md` v0.3 (20 tareas en 6 fases) y la implementación van en un PR aparte. No se editan cuerpos de issues; el seguimiento va por comentarios (T-43).

### Frontera de ED-115/ED-116

La frontera ED-115/ED-116 (**servicio compartido sin consumo público**) está declarada en §1 y en spec §4/§5 y R-ACC-03; `tasks.md` la ejecuta en T-30/T-31, audita sus rechazos en T-32 y deja en T-43 el aviso a #26 del contrato de commit/`requestId` y de las transiciones de visita que deberá habilitar.

### Decisiones de esta revisión

> **Estado al 2026-12-21:** los cinco frentes de issue #25 siguen adoptados por el mecanismo publicado; las correcciones técnicas de la v0.6 y `tasks.md` v0.3 quedaron **aprobados el 2026-12-21** (no por vencimiento de plazo).

| Decisión | Estado al 2026-12-21 |
| :--- | :--- |
| Ocurrencias explícitas ISO 8601, `passWindow` en ambas variantes, máximo 31 | Adoptada por vencimiento del plazo (frente 2 de issue #25). Contrato en §5.1; spec §7-1 y UC-07 alineados; DTO en T-10/T-12 y OpenAPI en T-15. |
| Día local centralizado en `America/Argentina/Buenos_Aires` | Aprobada por Luciano (19/12) y por vencimiento de plazo. Migración en tasks T-02, coordinada con ED-110/ED-117; nota de `/porteria/visits/today` en T-15. |
| Unicidad histórica `(org_id, manual_code_hash)` y rechazo en el ámbito real del pase | Adoptada por vencimiento de plazo; Luciano no dio una confirmación propia del índice; no se le atribuye aprobación. Índice en tasks T-04; rechazo entre edificios en T-32. El acuerdo parcial previo de issue #25 se actualiza al abrir el PR de implementación. |
| Metadatos de visita y material de pase solo del creador para residente | Adoptada por vencimiento de plazo. Alineada en R-ACC-02/UC-08 (2026-12-21); predicado en `app_visits_select`/`app_qr_passes_select` en tasks T-13. |
| `used_by_staff_id` para devolver quién consumió primero | **Aprobada v0.6 (2026-12-21).** Columna nullable con backfill solo desde fuente inequívoca; T-31. |
| Rol `ediflow_qr_pass_writer`, permisos mínimos y guards default deny | **Aprobada v0.6 (2026-12-21).** Owner/GRANT/RLS/EXECUTE y matriz de triggers en T-05; ED-116 amplía transiciones en su propia migración. |
| Resultado tipado con `requestId` del llamador y mapeo HTTP fuera de `run` | **Aprobada v0.6 (2026-12-21).** Contrato en §4; T-30/T-31/T-32. Evita que un `409` revierta `qr_pass: rejected`. |
| `validFrom > now()`; el instante igual también se rechaza | **Aprobada v0.6 (2026-12-21).** Frontera estricta declarada en la v0.5; RN-09, UC-07 y T-10 alineados a «fecha igual o pasada». |
| Codificación QR, cinco intentos y conflicto de emisión con código | **Aprobada por Kevin (2026-12-22), v0.7.** Nonce de 16 bytes base64url, hashes hex minúsculos y código manual uint32 big-endian módulo 1.000.000; `MAX_EMIT_ATTEMPTS = 5`; `QrPassEmissionConflictException` con `QR_PASS_EMISSION_EXHAUSTED` solo al agotar emisión, propagando para rollback. Detalle en §5.2; no altera el resultado tipado de `validate`/`consume`. |
| Respuesta anidada, recurrence ISO UTC y 403 genérico en T-12 | **Aprobada por Kevin (2026-12-22), v0.8.** `items[].visit` es `Visit` completo e `items[].presentation` es `{pass: Pass, qrToken, manualCode}`; recurrence canónico camelCase con passWindow efectivo y `Date.toISOString()`; unidad inexistente/invisible/sin membresía → 403 genérico sin escrituras y errores de creación → rollback total. Detalle en §5.1/§5.3. |
| Lectura filtrada, detalle 404, paginación 20/100 ASC y creador+membresía en T-13 | **Aprobada por Kevin (2026-12-22), v0.9.** Listado siempre 200 solo con filas propias; detalle/pases de padre ajeno 404; `unitId` no UUID 400 e inaccesible 200 vacío; `page=1`, `pageSize=20`, máximo 100 con 400, orden `valid_from ASC,id ASC`; GET solo resident y admin/porter verificados en RLS; lectura exige membresía vigente y creador desde `current_account()`. Detalle en §5.3. |

### Cambio documental y correcciones de review

**Ejecutado en este cambio (2026-12-21):** spec §7 (precisa qué decisiones venían bajo plazo y cuáles son decisión de trabajo del área), §1 (RF + dependencias indirectas RF-06/RF-07), §2 (actores), §4 (frontera de consumo interno y cierre de los TC-QR de humo con ED-116), R-ACC-02 (titularidad: solo el creador), R-ACC-03 (servicio interno), P1-1 (escenario de reconsulta), UC-07/UC-08 (contrato de ocurrencias y titularidad) e historial §8. Lo ya alineado en commits previos de la rama: R-ACC-08 con RN-30/RN-31, UC-07/08/09, RF-08/RF-13, RN-10/12/16, retiro de emisión adicional y revocación individual del OpenAPI borrador, `TC-ACC-02`/`TC-QR-08` en el CSV, IDs `TC-QR-04`/`TC-QR-06` en spec §5, `docs/README.md` §5 y `docs/04-specs/README.md`.

**Correcciones de review incorporadas en la v0.6 (2026-12-21):** contraste y contrato de §2/§4/§5 para emisión sin relectura, `used_by_staff_id`, rol/permisos/guards, resultado tipado con `requestId` y commit fuera de `run`, recuperación `404`/`409`, nonce solo dentro del token, recurrencia canónica y pruebas de día local separadas. `tasks.md` v0.3 agrega T-05/T-15/T-43 y actualiza T-02/T-03/T-10/T-12/T-13/T-14/T-20/T-30/T-31/T-32/T-40; spec P2 agrega «aún no vigente», RN-09, spec R-ACC-01/P1-1 y UC-07 precisan «fecha igual o pasada». Todo esto quedó aprobado el 2026-12-21.

`docs/02-dominio/05-rls-permisos.md` v0.4 alinea la lectura del residente con «solo creador», que ya estaba adoptada en spec/UC. T-05 actualizará la matriz con el rol/guards y T-12/T-31 actualizarán `02-entidades.md` y `03-modelo-datos.md` con recurrencia canónica y `used_by_staff_id` al implementarse.

**Pendiente (va en `tasks.md` o en el PR de implementación):**
* OpenAPI borrador (`sprint1.openapi.ts`): `VisitCreate.oneOf`, `passWindow` en ambas variantes, máximo 31, `VisitCreated.items` y la nota de `/porteria/visits/today` — tarea T-15.
* PR #43: contiene solo spec y plan aprobados (v0.6). `tasks.md` v0.3 y la implementación van en un PR aparte contra la spec aprobada.
* Issues — T-43 solo comenta, sin editar el cuerpo de ninguna issue: en #25 cita el criterio «Endpoint de revocación por parte del residente», cubierto por `POST /visits/{id}/cancel` (T-20, revocación en cascada) y el criterio «Un pase revocado no valida aunque esté dentro de su ventana»; los `TC-QR-01` a `06` se cierran con ED-116 (#26), asignada a Kevin y que arranca al terminar ED-115, por lo que #25 queda abierta hasta entonces. En #26 comenta el contrato de resultado/commit/`requestId` y la guarda `programada → en_curso/finalizada`.

Los cinco frentes de issue #25 quedaron como decisión de Kevin por vencimiento del plazo (20/12/2026, 23:59 ART) sin objeciones; plan v0.6, RN-09 y `tasks.md` v0.3 quedaron aprobados el 2026-12-21.

## 10. Salida

Plan v0.6 **aprobado el 2026-12-21** (la v0.5 ya estaba aprobada). Planes v0.7, v0.8 y v0.9 **aprobados el 2026-12-22** únicamente para precisiones de implementación de T-11/T-12/T-13 decididas explícitamente por Kevin, sin cambiar requisitos. `tasks.md` v0.6 contiene 20 tareas en 6 fases, con las fundaciones SQL, la persistencia del validador, las pruebas de concurrencia/commit y el cierre externo explícitos. La reconsulta se implementa en T-14 y el borrador OpenAPI se alinea en T-15. Cada tarea de comportamiento entra con ATDD/TDD (test primero, rojo por la razón correcta). `tasks.md` y la implementación van en un PR aparte del PR #43 (spec + plan).

## 11. Incremento ED-116 · plan mínimo

> **Estado:** aprobado por Kevin el 2026-12-23. La spec del delta ED-116 quedó re-aprobada y la re-review independiente no encontró bloqueos de diseño. Habilita redactar tasks desde `T-44`; la implementación se ejecuta solo por tareas, una a la vez y con test rojo primero.
> **Base de contraste:** `feature/ED-115-tasks` @ `acd076c` (PR #66 abierto). Si la base cambia al mergear, se refresca este contraste antes de implementar.
> **Ajustes post-aprobación:** Kevin autorizó precisar el filtro de entradas, la dependencia de lista tardía de ED-110 y la cabecera de tasks para el primer commit ED-116.

### 11.1 Alcance y contraste con el código real

| Elemento | Qué existe hoy | Cambio mínimo |
| :--- | :--- | :--- |
| `R-ACC-11` | `QrPassService.consume(tx, ...)` valida, bloquea, consume y audita `qr_pass: used` (`backend/src/services/qr-passes.service.ts:284`); devuelve resultado tipado (`backend/src/models/qr-pass.dto.ts:49`) | Componerlo en un servicio HTTP de accesos; no duplicar validación QR ni consumo |
| `R-ACC-12` | No existe servicio de cierre; `CheckOutResult { entry, exit }` ya está definido (`backend/src/config/sprint1.openapi.ts:283`) | Implementar `close_access_entry` y su composición transaccional, sin crear otro contrato de salida |
| Modelo de acceso | `AccessEvent` ya tiene scope, pase, staff, dirección, `occurredAt` y `closedAt` (`backend/prisma/schema.prisma:240`); ya existen unicidad por pase/dirección y validación de cierre | No crear tabla ni cambiar `schema.prisma`; agregar solo el camino controlado de escritura |
| Contrato HTTP | Ya están borroneados check-in, check-out, `AccessEvent` y `CheckOutResult` (`backend/src/config/sprint1.openapi.ts:271`, `backend/src/config/sprint1.openapi.ts:420`) | Implementar esos dos contratos y precisar errores; no agregar endpoints |
| Escrituras | La app tiene revocado `INSERT/UPDATE` sobre `access_events` (`backend/prisma/migrations/20261217092832_rls_qr_passes_write_policies/migration.sql:366`). El trigger `visits_app_update_guard` (BEFORE UPDATE) ejecuta `enforce_visit_app_update` y rechaza todo `current_user <> 'ediflow_app'` (`backend/prisma/migrations/20261222050000_visit_cancel_cascade/migration.sql:125`) y solo allowlistea `programada → programada/cancelada` (`backend/prisma/migrations/20261222050000_visit_cancel_cascade/migration.sql:135`) | Reemplazar el trigger con allowlist **por rol**: app conserva solo sus transiciones actuales; `ediflow_access_writer` recibe únicamente `programada → en_curso` y `en_curso → finalizada`; todo otro rol sigue en `42501`. Crear además la policy RLS de UPDATE del writer; la policy sola no saltea el trigger. La app solo recibe `EXECUTE` de las funciones |
| Auditoría | El catálogo TS declara `access`, pero el tipo operativo solo admite `visit`/`qr_pass` (`backend/src/models/audit-event.model.ts:33`); `AuditService` lo deriva al camino administrativo (`backend/src/services/audit.service.ts:27`), cuyo SQL ya lo rechaza. El emisor operativo y su policy de INSERT también allowlistean solo `visit`/`qr_pass` (`backend/prisma/migrations/20261221193000_operational_audit_writer/migration.sql:123`, `backend/prisma/migrations/20261221193000_operational_audit_writer/migration.sql:248`) | Extender los cinco puntos: tipo operativo TS, rama de `AuditService`, allowlists de entidad/acción/rol SQL, policy `audit_writer_operational_events_insert` y GRANT/policies de SELECT sobre accesos/pases/visits para el emisor. Sacar `access` del tipo y ruteo administrativo TS; no agregar `access: rejected` |
| Check-out tardío | Las lecturas de portería limitan visits/pases al día local (`backend/prisma/migrations/20261222010000_qr_pass_read_ownership/migration.sql:50`, `backend/prisma/migrations/20261222010000_qr_pass_read_ownership/migration.sql:115`); el dominio exige no cerrar sola una visita `en_curso` al terminar el día (`docs/02-dominio/04-estados.md:38`) | El writer debe resolver una visita `en_curso` después de `valid_to` o del día local, sin abrir historial general a la app; la spec P1-7 ya incluye el escenario |
| Dependencia ED-110 · lista de personas dentro | Con esas policies, la app tampoco puede armar la lista fuera de día; `InsideVisitor` exige `visitorName` desde visits (`backend/src/config/sprint1.openapi.ts:287`) | **ED-110** debe prover lectura acotada por edificio de visits/pases `en_curso` —policy por estado o función controlada— para mostrar la persona y obtener el ID, sin historial general. Es bloqueante para el E2E tardío; ED-116 no crea endpoint de panel ni cambia policies de app |

Quedan fuera: panel y suscripción de ED-110, pantalla de ED-109, precache, escaneo de pase para egreso (límite S1 de UC-10), `access: rejected`, job o transición automática `programada → vencida`, nueva recurrencia, emisión/revocación individual, rate limit y cualquier nueva regla de negocio.

### 11.2 Dónde vive cada regla

| Pieza | Responsabilidad | Puede importar | Prohibido |
| :--- | :--- | :--- | :--- |
| `controllers/access-events.controller.ts` (nuevo) | Validar frontera, generar `requestId` con `randomUUID()` y mapear el resultado a HTTP fuera de `RlsContextService.run` | DTO y `AccessEventsService` | Prisma, SQL, HMAC o reglas de estado |
| `services/access-events.service.ts` (nuevo) | Abrir una única transacción RLS y orquestar consumo, escritor controlado y auditoría | `RlsContextService`, `QrPassService`, `AuditService` | Escribir directamente `access_events`/`visits`; abrir otra transacción |
| `models/access-event.dto.ts` (nuevo) | Parsers y tipos de entrada/respuesta | Utilidades de validación existentes | Reglas de dominio |
| Migración SQL nueva + rol `ediflow_access_writer` | Funciones `register_access_entry` y `close_access_entry`, `SECURITY DEFINER`, `search_path` fijo, dueño `NOLOGIN`/`NOINHERIT`/`NOBYPASSRLS` y `EXECUTE` solo para la app | Lecturas mínimas derivadas de `current_account()` y relaciones | Permisos para PUBLIC/app directa, identidad o scope recibidos como autoridad |
| `audit.service.ts` + `audit-event.model.ts` | Incorporar `access` al camino operativo con receipt `{id}`, sin `findUniqueOrThrow` | Emisor operativo dentro de la misma `tx` | `INSERT` directo de eventos o relectura bajo RLS |

`app.module.ts` solo cablea controller/servicio. Las funciones del writer derivan actor, organización, edificio, unidad, staff y tiempos desde la cuenta autenticada y las relaciones; ningún valor de esas columnas se acepta como autoridad desde el body.

La migración reemplaza `enforce_visit_app_update` con gate explícito por rol: `ediflow_app` conserva solo las transiciones ED-115; `ediflow_access_writer` admite únicamente las dos transiciones nuevas y sin editar datos de la visita; cualquier otro `current_user` —incluido postgres/seed— recibe `42501`. El reemplazo preserva intactos `details_changed`, la prohibición de editar visitas con pases y el guard T-20 que rechaza cancelar una visita con pase usado. Crea además las policies RLS del writer para lecturas mínimas, inserción de accesos, cierre de entrada y `UPDATE` de visits en esas transiciones; son necesarias pero no saltean el trigger. `app_visits_update` no se relaja y se otorga al writer `EXECUTE` del helper de lock existente.

El cierre recibe `GRANT UPDATE (closed_at)` **solo a nivel de columna**, no UPDATE de tabla; el INSERT usa una lista explícita de columnas y las funciones derivan `occurred_at`, staff, pase y scope, que no son editables por el llamador. La extensión de auditoría actualiza función, allowlists de rol/acción y policy `audit_writer_operational_events_insert`, además de los GRANT/policies de SELECT mínimos sobre accesos/pases/visits. La app sigue sin `INSERT` directo en `events`. No se reutilizan los writers QR o administrativo para mezclar permisos.

### 11.3 Contratos y transacciones

**Entrada de check-in:** `buildingId`/`unitId` UUID y exactamente uno de `qrToken` o `manualCode`; código de seis dígitos y propiedades adicionales rechazadas con `400` indicando el campo. El `requestId` viaja a consumo y logs, nunca el token, código, nonce o hashes.

**Entrada de check-out:** `POST /access-events/{id}/check-out`, con `id` UUID del ingreso abierto seleccionado y sin body. ED-109/ED-110 obtienen ese ID desde la lista de personas dentro; escanear el pase para salir queda fuera de S1 (UC-10 y spec §7-8). Al implementarlo se elimina de OpenAPI la palabra «propuesto» del parámetro.

**Check-in, dentro de una sola `tx`:**

1. `consume(...)` valida y consume; ya emite `qr_pass: used`.
2. Si devuelve `rejected`, el callback retorna normalmente y `run` confirma la única transacción con el rechazo auditado cuando corresponda; después el controller mapea el HTTP fuera de `run`. No existe una segunda transacción ni un commit «fuera de run».
3. Si devuelve `consumed`, `register_access_entry` revalida bajo el mismo lock, inserta la entrada y deja la visita `en_curso`.
4. `AuditService` emite `access: checked_in`; cualquier fallo posterior a `consumed` **propaga y revierte todo**. No se convierte en un rechazo tipado que confirme un consumo sin acceso.

**Check-out, dentro de una sola `tx`:**

1. `close_access_entry` busca dentro del scope autorizado exactamente `id = p_id AND direction = 'in' AND closed_at IS NULL`; deriva entrada → pase → visita, valida staff activo/turno y adquiere la misma clave `lock_qr_visit`. Después relee con el mismo predicado. Un ID inexistente, ajeno, de una fila `out` o ya cerrado no coincide y recibe el mismo `409` genérico, sin escrituras.
2. Cierra con `UPDATE ... WHERE id = p_id AND direction = 'in' AND closed_at IS NULL`; si afecta cero filas tras el lock, devuelve ese mismo `409` y no inserta salida. Si cierra, inserta la fila `out` con `closed_at = NULL` y deja la visita `finalizada`. Usa el mismo instante de transacción para cierre y salida; la salida guarda el staff actual, sin alterar el validador de la entrada.
3. Devuelve `{ entry, exit }` y `AuditService` emite `access: checked_out`. Un rechazo anterior a escribir puede ser tipado; un fallo durante las escrituras o auditoría propaga y revierte.

El writer y el guard comparten la clave/orden de lock existente y revalidan después de esperar. Sus políticas permiten resolver visitas del día vigente **y solo visitas `en_curso` con los pases/asociaciones necesarios** para cerrar accesos tardíos; no cambian las políticas generales de lectura de la app.

**Auditoría `access`:** el emisor deriva scope y payload desde las relaciones, con payload vacío desde la app:

| Acción | `entityId` | Payload derivado |
| :--- | :--- | :--- |
| `checked_in` | entrada | `{ visitId, passId, visitorName }` |
| `checked_out` | salida | `{ entryId, visitId, passId }` |

**Mapeo HTTP mínimo:**

| Resultado | Respuesta |
| :--- | :--- |
| Entrada inválida / `malformed` | `400` con campo o motivo, sin datos del pase |
| `not_found` en check-in | `404` genérico, sin oráculo de existencia |
| `no_active_shift` | `403` genérico |
| `tampered` | `409` con código de pase manipulado, sin revelar datos |
| `building_mismatch`, `unit_mismatch`, `expired`, `not_yet_valid`, `used`, `revoked` | `409` con motivo; `usedAt`/`validatedByStaffId` solo cuando el scope está autorizado |
| Check-out con ID que no identifica una entrada `in` abierta —inexistente, ajeno, fila `out` o ya cerrada— o que pierde la carrera | `409` genérico idéntico, sin oráculo; sin nueva salida ni `access: checked_out`/`access: rejected` (spec §7-9) |

OpenAPI se limita a reflejar estos contratos y errores. Los errores inesperados no se capturan para convertirlos en respuestas de dominio.

### 11.4 Chequeo de constitución

| Principio | Cómo se cumple y verifica |
| :--- | :--- |
| `P-01` | Actor/org/scope derivados en SQL; pruebas de otro edificio, unidad y organización sin fuga |
| `P-02` | Una migración Prisma SQL para writer, GRANT/RLS, guards y emisor; `db:drift` en base desechable |
| `P-03` | `events` append-only; `access_events` solo admite el cierre controlado de `closed_at`, sin UPDATE/DELETE arbitrarios, borrado ni backfill |
| `P-04` | Cada tarea entra con test rojo causal antes del diff de producción |
| `P-05` | Sin secretos en diff/logs/payload; irreconocibles solo `requestId` + categoría |
| `P-06` | Parsers de frontera con pruebas de UUID, `oneOf`, código manual y propiedades adicionales |

### 11.5 Verificación, archivos y límites

- **Unitarios:** parsers, mapeo de errores y payloads; no duplicar las pruebas de clasificación QR de ED-115.
- **Integración HTTP + PostgreSQL real:** QR y manual; campos de entrada/salida; visita y unidad correctas; eventos y actor; rechazo auditado dentro de la única `tx` y mapeo HTTP fuera de `run`; doble check-in/check-out concurrente; salida sin ingreso o ya cerrada sin `access: rejected`; ID de una fila `out` → mismo `409` genérico, nunca `500`, `23514` o `23505`; rollback forzado en cada escritura y auditoría; staff distinto en entrada/salida; recurrencia independiente.
- **Borde temporal y RLS:** check-out después de `valid_to` y del día local con turno vigente; rechazo sin turno; membresía residente vencida no bloquea el cierre (resolución RN-06/RN-17); escritura directa de app rechazada; app intentando `en_curso`/`finalizada`, writer fuera de sus dos transiciones y postgres/seed rechazados por el trigger; regresión de `details_changed`, edición con pases y cancelación con pase usado; INSERT de `access` rechazado si falta la policy del emisor; UPDATE de columnas distintas de `closed_at` rechazado; dueño/`SECURITY DEFINER`/`search_path`/`EXECUTE` y default deny verificados.
- **Dependencia ED-110 (bloqueante para E2E tardío):** T-47 prueba el cierre con un ID sembrado, pero eso no certifica que la app pueda armar la lista. ED-110 debe entregar la lectura acotada de visitas/pases `en_curso` por edificio antes del TC-ACC-04 tardío E2E; sin esa entrega, el caso queda bloqueado y T-48 no declara completo el flujo tardío de extremo a extremo.
- **QA y Realtime:** TC-ACC-03/04 se ejecutan conjuntamente con ED-109; TC-QR conserva el CSV; panel en vivo queda para ED-110. ED-116 solo verifica la publicación existente con `backend/test/sql/integrity.sql`; no crea GRANT/policies para `authenticated`/`anon`. El aislamiento de suscriptores por edificio y su prueba quedan para ED-110.
- **Archivos previstos:** controller/servicio/modelo y sus tests nuevos; `app.module.ts`, `audit.service.ts`, `audit-event.model.ts`, `sprint1.openapi.ts`; una migración SQL y tests de integración/RLS; actualización de `docs/02-dominio/05-rls-permisos.md` al implementar.
- **Datos existentes:** no hay backfill ni alteración de datos históricos. La migración verifica las restricciones existentes antes de aplicar los cambios de permisos; cualquier inconsistencia detiene el despliegue para remediación, no se inventa ni se borra.

Plan aprobado el 2026-12-23: las tareas nuevas comienzan en `T-44` en el mismo `tasks.md` y todas las tareas existentes de ED-115 permanecen cerradas. La implementación solo comienza con las tasks disponibles, una a la vez y con test rojo causal primero.

## 12. Incremento ED-117 · dataset de demo y precache

> **Estado:** aprobado el 2026-12-26. Contiene el delta técnico de `R-ACC-13` y `R-ACC-14` de `spec.md` y habilita las tasks desde `T-49` en `tasks.md`.
> **Base de trabajo:** rama `feature/ED-117-seed-precache` creada sobre `feature/ED-116-access-events` @ `555f6ce`. PR #66 (`feature/ED-115-tasks` → `dev`) sigue abierto y no se asume que ED-115/ED-116 estén mergeados en `dev`.
> **Decisión de contrato:** `buildingId` es **obligatorio** en query (`400` si falta o no es UUID válido) y `403` uniforme si `can_access_building(..., 'porter')` devuelve `false`. No se reutiliza `SessionService.resolve()` porque `POST /auth/session` es stateless, el JWT no lleva `building_id` (`docs/02-dominio/05-rls-permisos.md:19`) y `app_buildings_select` mezcla edificios de todos los roles del usuario (`backend/prisma/migrations/20261217090420_rls_structure_write_policies/migration.sql:18-32`).
> **Decisión de cuentas de demo (local, opción A aprobada):** si una `SEED_AUTH_*` está definida en el entorno, se respeta; si falta, el seed local crea o recupera idempotentemente los usuarios confirmados en Supabase Auth mediante `SUPABASE_SERVICE_ROLE_KEY` (`@supabase/supabase-js`, ya instalado), protegido por un guard estricto de host local sobre `SUPABASE_URL` y `DIRECT_URL` (sin `db` para HTTP Auth). La contraseña inicial de usuarios creados se lee de **`SEED_DEMO_PASSWORD`** (generada por `setup:local` si falta en `backend/.env`, plantilla vacía en `backend/.env.example`, nunca impresa ni versionada). Prohibido versionar contraseñas o ejecutarlo contra hosts no locales.
> **Decisión de fixtures:** setup privilegiado delimitado a fixtures, sin deshabilitar RLS ni otorgar `BYPASSRLS`. El guard de producción conserva su comportamiento default deny.

### 12.1 Alcance y contraste con el código real

| Elemento | Qué existe hoy | Cambio mínimo |
| :--- | :--- | :--- |
| Seed base | `backend/prisma/seed.ts` ya usa IDs fijos y `upsert`, y crea Torre Andes (`:75`, 60 unidades `:162`), Edificio B y Edificio C | Reutilizar la base; no recrear organizaciones, edificios o unidades |
| Visitas y pases | El seed no tiene fixtures de visitas/pases implementados (`backend/prisma/seed.ts:535`) | Agregar fixtures con IDs fijos, derivación del ámbito y fechas relativas; no inventar accesos ni eventos |
| Cuentas y membresías | `seed.ts:428-476` ya define 7 cuentas opcionales vía `SEED_AUTH_*` (`ADMIN_A`, `ADMIN_C`, `PORTER_ANDES`, `PORTER_B`, `RESIDENT_ANDES`, `RESIDENT_B`, `RESIDENT_C`); `admin` es por organización en `05-rls-permisos.md:25`. Al 2026-12-26 las 7 `SEED_AUTH_*` están vacías en `backend/.env.example:34-40` y ausentes en `backend/.env`, shell y `docker-compose.yml`, mientras que `docker-compose.yml:17-18` y `backend/.env` sí proveen `DIRECT_URL`, `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY`. Las membresías de demo están en la unidad 101 y comparten ventana (`seed.ts:298-306`, `:331`) | Mantener `ADMIN_A` cubriendo Torre Andes y Edificio B (decisión de Kevin 2026-12-26); resolver `authUserId` usando `SEED_AUTH_*` si está definida o creando/buscando el usuario confirmado en Supabase Auth local con guard de host local (`@supabase/supabase-js`); ubicar el residente de demo en la unidad 402 y dar vigencias distintas a propietario e inquilino |
| Turnos | Los turnos se calculan con `new Date()` y el `upsert` no renueva las fechas (`backend/prisma/seed.ts:393-410`) | Actualizar `startsAt`/`endsAt` en el `upsert` para que repetir el seed no deje turnos vencidos |
| Precache | El contrato `GET /porteria/visits/today` está en OpenAPI (`backend/src/config/sprint1.openapi.ts:435-437`), pero no hay controller de portería en `app.module.ts:81-89` | Implementar controller/servicio/DTO y cablearlos; no duplicar el contrato |
| Helper OpenAPI | `operation()` marca **todos** los query params como `required: false` (`backend/src/config/sprint1.openapi.ts:36-40`) | Agregar soporte de obligatoriedad **por parámetro** (ej. `requiredQuery`) para marcar `buildingId` como `required: true` solo en `/porteria/visits/today` sin alterar `page`, `pageSize` ni `unitId` |
| Sesión y ámbito | `POST /auth/session` es stateless (`backend/src/controllers/auth.controller.ts:136-148`), `AuthenticatedUser` no contiene `activeBuildingId` (`backend/src/models/auth-user.model.ts:20-26`) y `app_buildings_select` une los roles `admin`/`porter`/`resident` | No leer `activeBuildingId` ni reutilizar `SessionService.resolve()`. Exigir `buildingId` en query y validarlo dentro de la transacción RLS con `can_access_building(org_id, building_id, 'porter')`, mismo patrón de ámbito declarado y contrastado que `POST /access-events/check-in` |
| Día local y RLS | Ya existen `local_day_range()` (`backend/prisma/migrations/20261221180000_local_day/migration.sql:32`), `can_access_building` rama `porter` (`:79-100`) y la rama de portería de `app_visits_select` (`backend/prisma/migrations/20261222010000_qr_pass_read_ownership/migration.sql:10-54`) | Reutilizar helpers y policies; no crear otra zona horaria ni una lectura paralela sin RLS |
| Guards de pases | El guard rechaza `postgres/seed` y los tests ya documentan un setup transaccional de fixture (`backend/test/access-audit.e2e-spec.ts:363`, `:385`) | Reutilizar ese patrón solo para fixtures; no agregar una excepción de seed a producción |

Quedan fuera: panel y suscripción en vivo de ED-110, pantalla de ED-109, cambio de obligatoriedad en `GET /porteria/board` (se decide en ED-110), estado de sesión persistido en servidor, nueva recurrencia, emisión o revocación individual, rate limit, cambios de schema/RLS no necesarios y cualquier seed destinado a producción.

### 12.2 Dataset y setup de fixtures

| Datos | Base existente | Acción prevista |
| :--- | :--- | :--- |
| Torre Andes | Ya tiene dos torres y 60 unidades (`backend/prisma/seed.ts:75`, `:162`) | Conservar la estructura y agregar visitas de hoy, de otro día y casos negativos |
| Edificios B y C | B tiene 10 unidades en `orgA` y C tiene 5 unidades en `orgC` | Conservar ambos: B para aislamiento dentro de la organización y C para aislamiento entre organizaciones |
| Cuentas fijas | `seed.ts:428-476` define 7 cuentas vía `SEED_AUTH_*` (`ADMIN_A` cubre toda `orgA`, incluidos Andes y B; `ADMIN_C` cubre `orgC`). `docker-compose.yml:17-18` ya expone `SUPABASE_URL` local y `backend/.env` provee `SUPABASE_SERVICE_ROLE_KEY` | Usar `ADMIN_A` para Andes y B (confirmado por Kevin). Si `SEED_AUTH_*` falta, un helper local (con guard de host local sobre `SUPABASE_URL`, solo `localhost`/`127.0.0.1`/`::1`/`host.docker.internal`) busca o crea el usuario Auth confirmado con correo fijo de demo y vincula su UUID de forma idempotente, sin pasos manuales en Studio y sin imprimir ni versionar contraseñas/tokens |
| Unidad 402 y membresías | Las membresías actuales están en la unidad 101 y tienen la misma ventana (`backend/prisma/seed.ts:298-306`) | Ubicar el residente de demo en la unidad 402 y dar vigencias distintas a propietario e inquilino, sin superponer membresías de una misma persona |
| Visitas | No hay fixtures actuales | IDs fijos para hoy, ayer/mañana, otro edificio y otra organización; derivar el día con `ediflow_private.local_day_range()` |
| Pases | `QrPassStatus` contempla `emitido`, `usado`, `vencido` y `revocado` (`backend/prisma/schema.prisma:171-176`) | Sembrar vigente, vencido, usado, aún no vigente y revocado; “futuro” es `emitido` con `valid_from` futura, no un estado nuevo |

Para los pases históricos que el camino controlado de ED-115 no permite emitir, se reutiliza el patrón ya documentado en `backend/test/access-audit.e2e-spec.ts:363-385`: una transacción de setup que deshabilita solamente `qr_passes_issue_guard`, inserta el fixture, reactiva el trigger antes del `COMMIT` y hace `ROLLBACK` ante error. No se deshabilita RLS, no se otorga `BYPASSRLS` y no se modifica el guard de producción. Las aserciones de comportamiento se ejecutan con `ediflow_app` y RLS real; la conexión privilegiada se limita al setup del fixture.

El seed de demo local debe reutilizar ese helper de fixture y verificar que el trigger queda habilitado después de cada corrida. Los turnos se renuevan en el `upsert`; visitas y pases conservan IDs fijos y se actualizan solo dentro del setup de fixture, sin borrado ni duplicados. Si existe un conflicto con datos existentes, el seed se detiene para remediación y no borra ni reasigna registros.

### 12.3 Dónde vive cada regla

| Pieza | Responsabilidad | Puede importar | Prohibido |
| :--- | :--- | :--- | :--- |
| `backend/prisma/seed.ts` y helper de fixture local | Datos de demo, IDs fijos, refresh de fechas, resolución/creación idempotente de usuarios Auth locales (guard de host local sobre `DIRECT_URL` y `SUPABASE_URL`) y setup transaccional de pases históricos | Helpers SQL existentes, `assertLocalDatabase`, `@supabase/supabase-js` y conexión de setup local | Servicios de dominio, RLS deshabilitado, `BYPASSRLS`, excepciones en migraciones, contraseñas versionadas o ejecución contra hosts remotos |
| `backend/src/controllers/porteria.controller.ts` (nuevo) | Ruta `GET /porteria/visits/today`, `@Roles('porter')`, validación de `buildingId` obligatorio y mapeo HTTP fuera de `RlsContextService.run` | DTO y `PorteriaService` | Prisma, SQL, reglas de día o tenant |
| `backend/src/services/porteria.service.ts` (nuevo) | Abrir la transacción RLS, comprobar `can_access_building(org_id, buildingId, 'porter')` y consultar las visitas del día local | `RlsContextService`, helpers SQL y `VisitResponse` | `DIRECT_URL`, service role, `SessionService.resolve()`, agregación entre edificios o acceso por ID arbitrario |
| `backend/src/models/porteria.dto.ts` (nuevo) y `visit-created.dto.ts` | Parser estricto de `buildingId` requerido (rechazar ausente, vacío, array o no-UUID) y serialización de `VisitResponse` | Utilidades de validación y mapeo existentes | Reglas de negocio o exposición de QR, nonce, hashes o códigos |
| Helpers y policies existentes | `local_day_range()`, `can_access_building()` y la rama de portería de `app_visits_select` | Contexto de identidad y turno vigente | Una segunda zona horaria, una policy paralela o confiar en `buildingId` sin validarlo |
| `app.module.ts`, `sprint1.openapi.ts` y `sprint1.openapi.spec.ts` | Cableado del controller, obligatoriedad por parámetro en `operation()` y tests de contrato | Implementación del controller y del servicio | Cambiar globalmente `required` para `page`, `pageSize` o `unitId`; marcar el endpoint como implementado antes de las pruebas |

No se introduce una capa de dominio nueva ni estado de sesión persistido.

### 12.4 Contrato del precache

`GET /porteria/visits/today?buildingId=<uuid>`

| Aspecto | Contrato |
| :--- | :--- |
| Rol | `porter`; los demás roles reciben `403` de `RolesGuard` |
| Entrada | `buildingId` UUID **obligatorio** en query. Si falta, está vacío, llega repetido/array o no es UUID válido → `400` nombrando `buildingId` (sin asumir ni agregar edificios) |
| Validación de ámbito | Dentro de `RlsContextService.run`, verificar `ediflow_private.can_access_building(user.orgId, buildingId, 'porter')`. `buildingId` solo actúa como selector contrastado contra rol, `staff.is_active` y turno vigente (`RN-03`, `RN-16`) |
| Fuera de ámbito o sin turno | `403` uniforme (confirmado por Kevin 2026-12-26) cuando `can_access_building(..., 'porter')` devuelve `false` (edificio inexistente, de otra organización, de la misma organización sin turno, o turno vencido). Evita oráculo de existencia y evita disfrazar un turno vencido como día vacío `200 []`; alineado con `SessionService.resolve()` (`403`), check-out ED-116 (`403` sin turno) y `spec.md` P1-8/P2-9 |
| Éxito | `200` con `VisitResponse[]`, ordenado por `valid_from ASC, id ASC`, con las visitas que se superponen al día local (`valid_from < upper(local_day_range()) AND valid_to > lower(local_day_range())`) del edificio autorizado. Un día sin visitas devuelve `200 []` |
| Escrituras y secretos | Ninguna escritura; sin `PassPresentation`, QR, código manual, nonce, token hash ni manual code hash |
| OpenAPI | `operation()` incorpora `requiredQuery?: Query[]` (opcional, por defecto vacío) para declarar `buildingId` como `required: true` solo en `getTodayVisits`, manteniendo `required: false` en `page`, `pageSize`, `q`, `unitId` y demás endpoints borrador |

La consulta reutiliza `lower(ediflow_private.local_day_range())` y `upper(ediflow_private.local_day_range())`; no se repite `Intl`, `-03:00` ni una zona por edificio en TypeScript. Tampoco se reutiliza `RlsIdentityService.resolveSession`.

### 12.5 Chequeo de constitución

| Principio | Cómo se cumple y verifica |
| :--- | :--- |
| `P-01` | `buildingId` obligatorio validado con `can_access_building(..., 'porter')` y `app_visits_select`; tests de otro edificio de la misma organización, otra organización, inexistente, sin turno y usuario multi-rol (`admin`/`resident` + `porter`) |
| `P-02` | No se prevén cambios de schema; si hace falta SQL, queda confinado al fixture y se verifica `db:drift` limpio |
| `P-03` | `upsert` con IDs fijos y sin borrado físico; no se altera el historial ni `events` |
| `P-04` | Controller, servicio, parser, contrato OpenAPI y seed entran con tests rojos causales antes del diff mínimo |
| `P-05` | No se versionan credenciales ni secretos; los `SEED_AUTH_*` se confirman por entorno y no se exponen tokens, QR, nonce o hashes |
| `P-06` | `buildingId` se valida estrictamente en el borde con error `400` que nombra el campo |

### 12.6 Verificación, riesgos y límites

- **Unitarios:** parser estricto de `buildingId` (ausente, vacío, array, inválido, UUID válido en mayúsculas/minúsculas), mapeo `400`/`403`, orden y serialización de `VisitResponse`, y contrato OpenAPI (`required: true` solo en `getTodayVisits` sin afectar `page`/`pageSize`/`unitId`).
- **Integración HTTP + PostgreSQL real:** portería con turno vigente ve solo el día y el edificio autorizado; día vacío devuelve `200 []`; otro edificio de la misma organización, otro tenant, UUID inexistente y turno vencido devuelven el mismo `403`; usuario multi-rol (`admin`+`porter` o `resident`+`porter`) sin turno de portería en el edificio pedido recibe `403`; rol incorrecto y `buildingId` ausente/inválido; respuesta sin secretos y sin escrituras.
- **Fronteras de día:** helpers probados con `p_at` en 23:59/00:00 ART y políticas con visitas relativas a `local_today()`; `p_at` no se presenta como una modificación de `now()`.
- **Seed:** dos corridas sin duplicados (tanto con `SEED_AUTH_*` definidas como ausentes usando creación/búsqueda idempotente en Supabase Auth local), guard que rechace `SUPABASE_URL` no local sin llamar a la API, vigencias distintas en la unidad 402, turnos renovados en el `upsert` y trigger habilitado después del setup. La escritura directa como `postgres/seed` debe seguir rechazada y RLS debe permanecer activo.
- **QA:** ejecutar y documentar TC-MT-01 a 04 y, cuando ED-120 esté disponible, TC-QR-01 a 08. ED-117 no se marca Done solo porque el seed corra; QA debe confirmar los casos y el commit informado.
- **Riesgos y pendientes de entorno:**
  - PR #66 sigue abierto (`feature/ED-115-tasks` → `dev`) y `feature/ED-117-seed-precache` nace sobre `feature/ED-116-access-events` @ `555f6ce`.
  - Docker Desktop, Supabase CLI (9 contenedores saludables), `ediflow-web-1` y el modo docker de `backend/.env` (`setup:local`) quedaron reparados el 2026-12-26; las 3 migraciones pendientes de ED-116 ya se aplicaron en `supabase_db_ediflow`.
  - Contraseña de demo (opción A aprobada): `SEED_DEMO_PASSWORD` generada localmente por `setup:local` si falta (nunca impresa ni versionada); si un usuario ya existe en Auth local, el seed no sobreescribe su contraseña.
  - Los E2E heredados que leen `process.env.SEED_AUTH_*` directamente (`auth.e2e-spec.ts`, `audit-rls.e2e-spec.ts`, `rls-identity.e2e-spec.ts`) seguirán pidiendo esas variables si se ejecutan fuera del seed; no se alteran en ED-117 salvo que se decida explícitamente.
  - Conflictos con IDs existentes en el seed; setup de fixture que deje `qr_passes_issue_guard` deshabilitado si falla (debe revertirse en transacción y verificarse tras la corrida).
- **Archivos previstos:** `backend/scripts/setup-local.ts`, `backend/.env.example`, `backend/prisma/seed.ts`, helper local de usuarios Auth/fixtures y sus tests, `backend/src/controllers/porteria.controller.ts`, `backend/src/services/porteria.service.ts`, `backend/src/models/porteria.dto.ts` y sus tests, `backend/src/app.module.ts`, `backend/src/config/sprint1.openapi.ts` y `backend/src/config/sprint1.openapi.spec.ts`. No se prevén migraciones de schema ni cambios de RLS; si cambian, se actualiza `docs/02-dominio/05-rls-permisos.md` en el mismo PR.

Plan aprobado el 2026-12-26: las tareas nuevas comienzan en `T-49` en `tasks.md` y todas las tareas existentes de ED-115/ED-116 permanecen cerradas. La implementación comienza una tarea a la vez y con test rojo causal primero.

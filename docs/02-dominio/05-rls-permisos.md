---
estado: revisión
version: 0.7
fecha: 2026-12-23
---

Implementación de ED-113 verificada en el entorno local y ampliación ED-116
documentada sobre bases desechables. No se afirma despliegue a dev/main,
merge ni aprobación de QA; la revisión técnica y QA siguen pendientes.

# RLS y matriz de permisos

Estrategia iniciada en ED-112/ED-113 y ampliada por ED-116. Las evidencias de
ejecución se registran en `output/`; este documento no declara políticas
desplegadas en dev/main ni aprobación formal de QA.

## 1. Identidad y claims

`sub` identifica la cuenta en Supabase Auth y se vincula a `accounts.auth_user_id`. `role` conserva el rol PostgreSQL nativo (`authenticated`). Los claims personalizados son `org_id` y `app_roles` (lista de códigos de `roles` asignados en `account_roles`). No se coloca `building_id` en el JWT. Validar firma, emisor, audiencia y vencimiento; corroborar estado de cuenta, persona, rol y ámbito vigente en base. No confiar en metadatos editables por el usuario.

Hay una constancia sin verificar de que Supabase está levantado para Auth. El Compose actual solo contiene PostgreSQL, API y web; no se cambia por ahora. Falta verificar el hook real, la fuente de sus roles y que los identificadores coincidan con los de la base que usa Prisma. Un hook SQL cloud no consulta automáticamente la base local de Docker. Si se usa Realtime cloud, requiere que las filas estén en esa base publicada; la base local no se replica por defecto.

## 2. Ámbitos

- Admin: todos los edificios de la organización, según los permisos de la operación.
- Portería: rol asignado, cuenta/persona/staff activos y turno vigente en el edificio (`starts_at <= now() < ends_at`). La política consulta los turnos, no claims de edificio.
- Residente: rol asignado y membresía vigente de la unidad. Nunca otra unidad sin membresía.
- Sistema: operaciones internas con permisos mínimos y actor explícito.

## 3. Matriz de operaciones propuesta

C crear, R leer, U actualizar, D desactivar; — denegado. Ámbitos anteriores obligatorios. No se autoriza borrado físico de entidades históricas. Operaciones de administración de credenciales/roles son privilegiadas y no forman parte del CRUD genérico. La matriz requiere aprobación; en Realtime portería solo recibe eventos operativos necesarios, no toda la auditoría.

| Tabla | Admin | Portería | Residente |
| --- | --- | --- | --- |
| organizations | R | — | — |
| buildings | CRU | R | R |
| towers | CRUD | R | R (ámbito propio) |
| units | CRUD | R | R (propias) |
| people | CRUD | R (datos mínimos necesarios) | R (propio) |
| accounts, account_roles | R / gestión privilegiada | R (propia, mediante API) | R (propia, mediante API) |
| roles | R | R (roles propios, mediante API) | R (roles propios, mediante API) |
| unit_memberships | CRUD | R (ámbito y datos mínimos) | R (propias unidades) |
| staff | CRUD | R (edificio autorizado) | — |
| shifts | CRUD | R (propios) | — |
| visits | CRUD | R (del día y edificio autorizado) | CR (visitas creadas por el residente); U (solo visitas creadas) |
| qr_passes | R (sin secretos) | R (sin secretos; validación y consumo por API) | R (pases de visitas creadas por el residente; listado sin hashes ni material) |
| access_events | R | R; C/U solo mediante API controlada, sin escritura directa | R (propias unidades) |
| events | R | R (solo eventos operativos autorizados) | — |
| deliveries | R | CRU | R (propias unidades) |
| spaces | CRUD | R | R |
| reservations | CRU | R | CRU (propias) |
| tickets | CRU | C (edificio con turno vigente; unidad o área común) | CR (unidades vigentes + propios siempre, incluso con membresía vencida) |
| ticket_comments | CR | — | CR (tickets visibles; solo `author_person_id`) |
| attachments | R (según recurso) | CR (entregas autorizadas) | CR (tickets autorizados) |

En `visits` y `qr_passes`, la lectura del residente también se limita a las visitas que creó y sus pases; la membresía sobre la unidad no basta (R-ACC-02/UC-08). El listado no expone hashes ni material; la reconsulta individual solo está disponible para el creador y mientras el pase esté vigente. El residente solo puede actualizar o cancelar las visitas que creó (RN-30). Los pases se revocan únicamente como efecto de cancelar su visita, nunca individualmente (RN-31).

La lectura de una fila no implica autorización para ver todas sus columnas: exponer DTOs/proyecciones mínimas, proteger hashes y datos personales. Las escrituras pasan por API; clientes directos no reciben permisos de escritura por defecto. En `access_events`, la lectura no habilita INSERT/UPDATE directo: C/U solo mediante la API controlada y sus funciones. Las operaciones sobre cuentas y roles requieren autorización específica. El sistema emite eventos en la transacción de dominio, no mediante inserciones arbitrarias del frontend.

Los edificios pueden crearse, consultarse y editarse.
No pueden desactivarse ni eliminarse.

## 4. Aplicación y base

Separar `DIRECT_URL` de migraciones y `DATABASE_URL` de aplicación; rol de aplicación no propietario, sin superusuario ni BYPASSRLS, con permisos mínimos. Habilitar y forzar RLS en tablas protegidas. FORCE no afecta superusuarios ni BYPASSRLS. Definir políticas por operación con USING y WITH CHECK según corresponda. El rol postgres actual del Compose omite RLS: no afirmar aislamiento de la API hasta cambiarlo y verificarlo.

Para Prisma, establecer el contexto de identidad validado por el backend dentro de la misma transacción de la operación (contexto local a la transacción; nunca parámetros confiados al cliente). Evitar fuga de contexto entre conexiones del pool. Ausencia de contexto válido implica denegación. Definir roles y permisos de bootstrap/seed por separado.

Funciones `SECURITY DEFINER` para consultar permisos y turnos: esquema privado, nombres calificados, search_path seguro, permisos de ejecución mínimos y dueño dedicado con acceso controlado a tablas de autorización. Evitar recursión de políticas y probar interacción con FORCE RLS; SECURITY DEFINER no evade RLS automáticamente. No exponer funciones que permitan elegir identidad arbitraria.

## 5. Auditoría y Realtime

`events`: trigger contra UPDATE/DELETE y TRUNCATE, revocar dichos privilegios a roles no privilegiados y permitir inserción solo al emisor autorizado. Asegurar que la publicación `supabase_realtime` exista y contenga la tabla de forma reproducible. Portería solo puede recibir eventos operativos de edificio con turno vigente; filtrar por tipos/acciones permitidos, sin datos sensibles en payload. Verificar acceso tras finalización de turno, roles revocados y comportamiento real del servicio Realtime. Revisar acceso a `access_events` para el panel de portería (ED-110). Storage requiere políticas propias y URLs firmadas.

## 6. Pruebas de aceptación

| Caso | Resultado esperado |
| --- | --- |
| TC-AUTH-05 | 401 sin token |
| TC-RBAC-01 | 403 si residente intenta crear unidad |
| TC-RBAC-02 | Ruta de admin denegada a rol no habilitado |
| Admin A → Andes y B (misma org) | Acceso permitido según operación |
| Admin A → organización C | 403/404 por API; sin filas por RLS |
| Portería Andes → B (misma org) | Denegado sin turno vigente en B |
| Portería cambia de turno | Ámbito cambia sin esperar refresh del token |
| Residente → otra unidad | Denegado |
| Residente no creador → cancelar visita | Denegado; la visita y sus pases no cambian |
| Residente o admin → revocar un pase individual | Denegado; solo se revoca al cancelar la visita |
| Persona/cuenta/rol desactivado | Acceso denegado aunque JWT siga vigente |
| Consulta sin contexto autenticado | Sin datos protegidos |
| UPDATE/DELETE/TRUNCATE events | Rechazados |
| Realtime | No entrega eventos fuera de ámbito autorizado |

Relacionar casos con TC-MT-01 a 04 y ED-411 junto con QA. Probar mediante API y consultas directas con roles sin BYPASSRLS, no únicamente como postgres. Seed A/Andes 60, B pequeño en A, C pequeño en otra organización.


## 7. Rol QR writer, guards y advisory lock (T-05 · ED-115)

Migración `backend/prisma/migrations/20261221210000_qr_pass_writer_guards/`.
Verificada en bases desechables con `backend/test/qr-pass-writer-rls.e2e-spec.ts`
(catálogo del rol/funciones, default deny, caminos app/writer, cascada,
concurrencia del advisory lock, ramas de ventana del guard, validación
anti-DoS del helper, permisos productivos de T-11 y revocación del INSERT
directo de la app; el número de escenarios crece con cada ronda y no se fija
aquí). `local-day.e2e-spec.ts`, `audit-operational.e2e-spec.ts` y
`qr-pass-emission.e2e-spec.ts` también corren sobre bases PostgreSQL
desechables con la cadena completa de migraciones (incluidas T-05 y T-11),
con seeds históricos mediante helpers transaccionales documentados solo en
setup de test.

**Aplicado en la base principal:** después del checkpoint C-1 y con autorización
expresa de Kevin, T-03/T-04/T-05 se aplicaron en la base principal local mediante
`prisma migrate deploy`. Las 22 migraciones están aplicadas; `prisma migrate status`
confirma que el esquema está al día y `db:drift` no detecta diferencias. Las
evidencias de ejecución están en `output/t03-t05-main-migrate-deploy.log`,
`output/post-t03-t05-main-status.log` y `output/post-t03-t05-main-drift.log`
(directorio `output/` no versionado). Es una constancia histórica de ese
checkpoint: T-11 se verifica en base desechable y esta tarea no la aplica ni
ejecuta drift contra la base principal.

### 7.1 Rol `ediflow_qr_pass_writer`

| Atributo | Valor |
| --- | --- |
| LOGIN / SUPERUSER / CREATEDB / CREATEROLE | no |
| INHERIT / REPLICATION / BYPASSRLS | no |
| Membresías (pg_auth_members) | ninguna: no hereda de ningún rol |
| `ediflow_app` | no es miembro ni puede `SET ROLE` sobre él |
| Quién puede `SET ROLE` | solo el `CURRENT_USER` de migración (`GRANT ... TO CURRENT_USER WITH SET TRUE, INHERIT FALSE`) |
| `CREATE` sobre `ediflow_private` | otorgado solo durante la migración y revocado al terminar |

Un `DO` de la migración verifica atributos y membresías y se detiene si algo
no cumple. El writer no recibe `UPDATE` sobre `visits` ni `DELETE` en ninguna
tabla del dominio QR.

### 7.2 GRANTs, EXECUTE y políticas del writer

Principio (revisión pre-auditoría): producción otorga al writer **solo lo que
sus funciones controladas existentes necesitan**. T-05 partió de la cascada
`revoke_cancelled_visit_passes` (SELECT de validación + `UPDATE(status)`);
T-11 agregó `issue_qr_pass` con sus 10 permisos INSERT de columnas y su política
INSERT. No se otorgaron permisos especulativos: cada tarea amplía los GRANT
en su propia migración, junto con su función controlada (§7.2.1).

| Recurso | Permiso |
| --- | --- |
| `public.visits` | `SELECT` de columnas: `id, org_id, building_id, unit_id, authorized_by_person_id, status, valid_from, valid_to`. Sin `UPDATE`/`DELETE`. |
| `public.staff` | `SELECT (id, org_id, building_id, person_id, is_active)` desde T-31, con RLS limitada al staff de la persona de `current_account()`. |
| `public.qr_passes` | `SELECT` de columnas: `id, org_id, building_id, unit_id, visit_id, status, valid_from, valid_to, used_at`, más `nonce` (T-14), `token_hash, manual_code_hash` (T-30) y `used_by_staff_id` (T-31); `UPDATE (status, used_at, used_by_staff_id)`; `INSERT` solo de `id, org_id, building_id, unit_id, visit_id, token_hash, nonce, manual_code_hash, valid_from, valid_to` (10 columnas, T-11). En la emisión, `status` usa su default `emitido` y `used_at`/`used_by_staff_id` quedan NULL. |
| Funciones | `EXECUTE` en `current_account()`, `has_org_role(uuid,text)`, `can_access_unit(uuid,uuid,uuid,text)`, `can_manage_visit_pass(uuid,uuid,uuid,uuid,boolean)`, `lock_qr_visit(uuid,uuid)` y `can_access_building(uuid,uuid,text)` desde T-31. |

Sobre nonce/hashes, `used_at` y `used_by_staff_id`: la restricción
**permanente** de no leerlos ni actualizarlos directamente es de `ediflow_app`
(§7.5), no del writer. La línea base de T-05 no otorgaba esos permisos; T-14,
T-30 y T-31 ampliaron deliberadamente los del writer (§7.2.1). El writer es
NOLOGIN/NOINHERIT y solo es asumible por el usuario de migración o por sus
propias funciones controladas, así que sus lecturas quedan contenidas en el
camino controlado.

Políticas RLS propias (actor/org siempre desde `current_account()`, nunca
parámetros arbitrarios):

| Política | Tabla / comando | Regla |
| --- | --- | --- |
| `qr_writer_visits_select` | visits · SELECT | `org_id` = org de `current_account()` |
| `qr_writer_qr_passes_insert` | qr_passes · INSERT | T-11: `status='emitido'`, `used_at IS NULL`, vigencia futura y dentro de la ventana del padre; scope gestionable y membresía/rol sobre la unidad, todo derivado con `current_account()` y la visita visible |
| `qr_writer_qr_passes_select` | qr_passes · SELECT | `org_id` = org de `current_account()` |
| `qr_writer_qr_passes_update` | qr_passes · UPDATE | `USING`: `emitido`, `used_at` nulo y scope gestionable o edificio de portería autorizado. `WITH CHECK`: `revocado` con `used_at`/`used_by_staff_id` nulos y scope gestionable (cascada), o `usado` con ambos datos no nulos, dentro de la ventana, portería autorizada y staff activo del actor en el mismo edificio (consumo) |

#### 7.2.1 Frontera de permisos: qué amplía cada tarea

| Tarea | Amplía en su propia migración | Motivo |
| --- | --- | --- |
| T-11 (emisión) · **aplicada** | `GRANT INSERT` de 10 columnas (sin `status` ni `used_at`) + política INSERT; revoca a la app INSERT tabla/columnas y elimina `app_qr_passes_insert` | función controlada `issue_qr_pass` (plan §5.2: `INSERT ... ON CONFLICT DO NOTHING RETURNING` con reintento acotado) |
| T-14 (reconsulta) · **aplicada** | `GRANT SELECT (nonce)` | devolver `vigente` con nonce solo dentro del backend (plan §5.2.4) |
| T-30 (validación) · **aplicada en base desechable** | `GRANT SELECT (token_hash, manual_code_hash)` + función controlada `inspect_qr_pass` | lookup de la fila real por hash, turno y ámbito declarado; no devuelve hashes (plan §5.2.2-3) |
| T-31 (consumo) · **aplicada en base desechable** | Columna `used_by_staff_id` y su FK compuesta; `GRANT SELECT` de esa columna y de las columnas necesarias de `staff` + política `qr_writer_staff_select`; `GRANT UPDATE (used_at, used_by_staff_id)`; extensión de `qr_writer_qr_passes_update`; `GRANT EXECUTE` en `can_access_building(uuid,uuid,text)`; funciones controladas `inspect_qr_pass` de 5 argumentos y `consume_qr_pass` | Persistir el validador y ejecutar el `UPDATE` condicional bajo lock, con identidad, staff y turno derivados de `current_account()` |
| T-20 (cancelación) · **verificada en base desechable** | **Revoca** a `ediflow_app` el `UPDATE(status)` transitorio de `qr_passes` y elimina `app_qr_passes_update`; endurece `qr_writer_qr_passes_update` para exigir la visita ya `cancelada`; amplía `enforce_visit_app_update` para rechazar cancelar una visita con pases usados | la revocación solo ocurre por la cascada controlada al cancelar la visita (RN-31), y un pase ya consumido no se revierte (R-ACC-08) |

Notas: `can_access_unit` envuelve `can_access_building` y los helpers de día
(`local_today`/`local_day_range`) internamente como SECURITY DEFINER de
`ediflow_rls_reader`; por eso T-30 no necesitó EXECUTE directo en ellos. T-31
sí otorga EXECUTE directo solo en `can_access_building`, porque
`consume_qr_pass` y la política de consumo lo invocan directamente; no otorga
EXECUTE directo en `local_today`/`local_day_range`. El allowlist del guard de
emisión incluye al writer desde T-05 y T-11 lo ejercita con los permisos
productivos anteriores.

### 7.3 Matriz de guards

| Objeto | Tipo | Contexto de seguridad | Dueño | Allowlist / default deny | Qué exige |
| --- | --- | --- | --- | --- | --- |
| `ediflow_private.lock_qr_visit(p_org_id uuid, p_visit_id uuid)` | función helper | `SECURITY INVOKER`, `VOLATILE`, `search_path = pg_catalog, pg_temp` | usuario de migración | `EXECUTE` solo para `ediflow_app` y el writer; revocado a PUBLIC/anon/authenticated/service_role | valida args no nulos (22023), `current_account()` con org = `p_org_id` (42501) y padre existente y visible bajo el RLS del invocador (42501, mismo mensaje para inexistente e invisible) **antes** de `pg_advisory_xact_lock(hashtextextended(org_id \|\| ':' \|\| visit_id, 0))` |
| `lock_visit_for_qr_issue` | trigger `BEFORE INSERT` en qr_passes (`qr_passes_issue_guard`) | `SECURITY INVOKER`, search_path fijo | usuario de migración | solo `ediflow_app` y `ediflow_qr_pass_writer`; cualquier otro rol —incluido postgres/seed— se rechaza con `42501` | toma el advisory lock, valida padre `programada` y ventana del pase dentro de la del padre |
| `enforce_visit_app_update` | trigger `BEFORE UPDATE` en visits (`visits_app_update_guard`) | `SECURITY INVOKER`, search_path fijo | usuario de migración | solo `ediflow_app`; writer y roles no declarados se rechazan con `42501` aunque tuvieran grant | toma el advisory lock en toda escritura allowlistada; conserva transiciones `programada → programada/cancelada`, prohíbe editar datos al cancelar y editar visitas con pases, y rechaza cancelar una visita con pases `usado` (T-20) |
| `revoke_cancelled_visit_passes` | trigger `AFTER UPDATE OF status` en visits (`visits_revoke_passes_on_cancel`) | `SECURITY DEFINER`, search_path fijo | **`ediflow_qr_pass_writer`** | no depende de `current_user`: lo disparó el guard BEFORE, que ya rechazó roles no declarados | revoca solo `status='emitido'` en el scope exacto (org/edificio/unidad/visita) |

### 7.4 Advisory lock compartido

- Firma: `ediflow_private.lock_qr_visit(p_org_id uuid, p_visit_id uuid)`.
- **Validación antes de lockear (anti-DoS, hallazgo pre-auditoría)**: aunque
  `ediflow_app` tiene `EXECUTE`, no puede retener locks con UUIDs arbitrarios.
  El helper exige, en orden: (1) argumentos no nulos (`22023`); (2) identidad:
  `current_account()` debe devolver la cuenta autenticada y su org debe ser
  `p_org_id` (`42501` — sin claims o con org ajena se rechaza; nadie elige
  identidad ni ámbito arbitrario); (3) ámbito: el padre debe existir y ser
  **visible bajo el RLS del invocador** (`42501`; inexistente e invisible
  comparten mensaje, sin oráculo de existencia). Recién entonces adquiere el
  lock. Tests: `qr-pass-writer-rls.e2e-spec.ts` (sección anti-DoS).
- Clave: `hashtextextended(p_org_id::text \|\| ':' \|\| p_visit_id::text, 0)`
  (bigint), **inalterada** por la validación. Derivable solo de
  `(org_id, visit_id)`. Una colisión de hash solo serializa de más, no rompe
  correctitud.
- La **misma clave y orden** ya los usa la emisión controlada (T-11);
  cancelación (T-20) y consumo (T-31) deben conservarla.
- `enforce_visit_app_update` lo adquiere en toda escritura allowlistada de la
  app sobre la visita: equivale al row lock `FOR UPDATE` del guard anterior,
  pero sin exigir `UPDATE` al writer (PostgreSQL pide `UPDATE` incluso para
  `FOR KEY SHARE`, por eso el writer no usa row locks sobre `visits`).
- `lock_visit_for_qr_issue` lo adquiere antes de validar el padre.
- **Límite declarado**: un llamador autorizado aún puede retener locks de
  varias visitas *visibles* de su propia org dentro de una misma transacción
  (mismo alcance que sus escrituras normales); el helper no limita el número
  de claves ni la duración más allá del fin de la transacción.

### 7.5 Secuencia de GRANT QR (decisión Kevin 2026-12-21 y cierre de T-11)

1. **Histórico T-05:** creó el rol, sus permisos base y endureció los guards;
   **no revocó** los GRANT directos de ED-113. `ediflow_app` conservó
   temporalmente `INSERT` (11 columnas) y `UPDATE(status)` sobre `qr_passes`,
   e `INSERT`/`UPDATE` de columnas sobre `visits`. Esa conservación transitoria
   era de la **app**, no del writer.
2. La app sigue **sin** `SELECT` directo de
   `nonce`/`token_hash`/`manual_code_hash`/`used_by_staff_id` y **sin**
   `UPDATE` directo de `used_at`/`used_by_staff_id` (restricción permanente de
   la app; el writer los amplía solo cuando sus tareas controladas lo requieren,
   §7.2.1). Los datos operativos del consumo se devuelven mediante las funciones
   controladas, no mediante lectura o escritura directa de la tabla.
3. **Histórico T-05:** no creó funciones de emisión/recuperación/consumo ni
   `used_by_staff_id`. Esos permisos se agregan en T-11/T-14/T-30/T-31, cada
   uno con su función controlada owned by el writer y la misma clave de
   advisory lock.
4. **Aplicado T-11:** `20261222000000_qr_pass_emission` agrega la emisión
   controlada, los 10 permisos INSERT y la política mínima del writer (§7.6). Revoca a
   `ediflow_app` `INSERT` sobre `public.qr_passes` **tanto a nivel tabla como
   por las 11 columnas transitorias** y elimina `app_qr_passes_insert`.
   Conservaba `UPDATE(status)` hasta T-20; conserva los grants de `visits` y los
   demás permisos previstos para T-12/T-31.
5. **T-20 (migración creada, verificada en base desechable):**
   `20261222050000_visit_cancel_cascade` revoca a `ediflow_app` el
   `UPDATE(status)` de `qr_passes` y elimina `app_qr_passes_update`. Desde
   entonces la única vía de revocación es la cascada
   `revoke_cancelled_visit_passes`, que solo revoca `emitido` y solo cuando la
   visita ya quedó `cancelada` (RN-31); la política `qr_writer_qr_passes_update`
   exige esa misma condición, así que tampoco el writer revoca con la visita
   `programada`. La app conserva `INSERT`/`UPDATE` de columnas sobre `visits`,
   incluido `status`, que es su único camino de cancelación.
6. Default deny sin excepción para postgres/seed: los fixtures que lo
   necesiten usan setup privilegiada **solo en setup de test**, sin bypass en
   el SQL de producción ni aserciones debilitadas. Patrones usados en
   `backend/test/`: (a) deshabilitar el trigger durante el seed dentro de la
   transacción y rehabilitarlo antes de cualquier aserción; (b) históricamente
   en T-05, GRANT/política de fixture dentro de una transacción revertida con
   ROLLBACK. Desde T-11, `qr-pass-writer-rls` ejercita al writer con sus
   permisos productivos y sus helpers solo hacen ROLLBACK: no agregan GRANT ni
   políticas permisivas. Los roles de fixture se crean a nivel cluster y se
   eliminan en `afterAll`; las bases desechables se droppean con `FORCE`.
7. Idempotencia: el `DO` del rol es re-ejecutable entre bases (los roles son
   globales al cluster; el chequeo de membresías excluye al `CURRENT_USER` de
   migración y falla cerrado ante membresías de otros usuarios). La re-aplicación
   de una migración **en la misma base** no está soportada, igual que en las
   migraciones anteriores del repo: Prisma registra las aplicadas en
   `_prisma_migrations` y no las re-ejecuta.

### 7.6 Emisión controlada de pases QR (T-11 · ED-115)

Migración `backend/prisma/migrations/20261222000000_qr_pass_emission/`.
Verificada con `backend/test/qr-pass-emission.e2e-spec.ts` y la suite T-05
actualizada sobre bases desechables.

- **Función:** `ediflow_private.issue_qr_pass(uuid, uuid, text, text, text,
  timestamptz, timestamptz)`; la firma es posicional y devuelve `uuid` nullable.
  Es `VOLATILE`, `SECURITY DEFINER`, owned by **`ediflow_qr_pass_writer`**, con
  `search_path = pg_catalog, pg_temp` y nombres calificados. Se revoca
  `EXECUTE` a PUBLIC/anon/authenticated/service_role y se concede solo a
  `ediflow_app` (el owner conserva sus privilegios inherentes).
- **Identidad y ámbito:** no recibe org, edificio, unidad ni actor. Deriva la
  org con `current_account()`, toma `lock_qr_visit` y lee la visita padre
  visible bajo RLS. `can_manage_visit_pass` corrobora el dominio; cross-org o
  cross-unidad termina en `42501` sin pase ni evento.
- **Escritura:** inserta solo las 10 columnas otorgadas al writer; `status`
  usa el default `emitido` y `used_at` permanece NULL. Ejecuta
  `INSERT ... ON CONFLICT DO NOTHING RETURNING id` **sin target** y devuelve
  el id insertado o NULL ante una colisión de unicidad. La política
  `qr_writer_qr_passes_insert` exige el dominio aprobado, vigencia dentro de
  la del padre y `valid_to > now()`.
- **Transacción y reintento:** `QrPassService.emitir(tx)` usa solo la tx del
  llamador. Genera `passId` una vez; ante NULL recalcula nonce y material hasta
  5 intentos totales, sin capturar excepciones SQL. Solo tras el INSERT se
  emite `qr_pass:created` por el emisor operativo en la misma tx y sin releer el
  evento. Al agotarse lanza `QrPassEmissionConflictException` (409,
  `QR_PASS_EMISSION_EXHAUSTED`), que propaga para revertir toda la tx exterior.
- **Material público:** devuelve únicamente `{ passId, qrToken, manualCode }`.
  No expone nonce/hashes como campos separados ni los registra en logs; el
  nonce viaja únicamente dentro del token firmado entregado al titular.

### 7.7 Inspección controlada de pases QR (T-30/T-31 · ED-115)

Migraciones `backend/prisma/migrations/20261222030000_qr_pass_validation/` y
`20261222040000_qr_pass_consumption/`, verificadas en bases desechables con
`backend/test/qr-pass-validation.e2e-spec.ts` y
`backend/test/qr-pass-consumption.e2e-spec.ts`.

- **Función actual:** `ediflow_private.inspect_qr_pass(text, text, uuid, uuid,
  boolean)`; `VOLATILE`, `SECURITY DEFINER`, owned by
  **`ediflow_qr_pass_writer`**, con `search_path = pg_catalog, pg_temp`.
  `EXECUTE` solo para `ediflow_app` y el owner; revocado a
  PUBLIC/anon/authenticated/service_role. La firma inicial de T-30, de 4
  argumentos y `STABLE` sin lock, fue sustituida por T-31.
- **Autorización previa:** deriva persona/org de `current_account()` y exige
  `can_access_unit` de portería sobre el edificio/unidad declarados antes del
  lookup. Sin staff activo y turno vigente devuelve `no_active_shift` sin datos
  del pase.
- **Lookup:** recibe kind/hash derivados por el backend y lee la fila real con
  los `GRANT SELECT(token_hash, manual_code_hash)` del writer. Devuelve solo
  metadatos operativos, `used_at`, `used_by_staff_id` y `evaluated_at`; nunca
  devuelve nonce, token, código ni hashes. El servicio clasifica ámbito, estado
  y ventana y añade el `requestId` recibido; solo el ámbito autorizado recibe
  `usedAt`/`validatedByStaffId` en un rechazo por segundo uso.
- **Lock opcional:** `validate` usa `p_lock = false`, sin escritura ni bloqueo.
  `consume` usa `p_lock = true`: toma `lock_qr_visit`, relee la fila en una
  sentencia nueva y revalida el turno después de esperar. Así ve el commit del
  ganador antes de clasificar el rechazo.
- **Rechazos (T-32):** los motivos que identifican un pase (`building_mismatch`,
  `unit_mismatch`, `expired`, `not_yet_valid`, `used`, `revoked`) emiten
  `qr_pass: rejected` por el emisor operativo en la misma tx, con las columnas
  `org_id`/`building_id`/`unit_id` reales del pase y el ámbito declarado
  recibido como parámetros —nunca leído del payload—, más `{ reason }` en el
  payload. Cubre `validate` y `consume`, incluido el perdedor de una carrera.
  `malformed`, `tampered`, `not_found` y `no_active_shift` no acreditan un pase
  identificado: no generan evento de dominio y dejan solo un registro técnico
  con el `requestId` del llamador y la categoría, sin token, código, nonce,
  hashes ni PII (RNF-25).

### 7.8 Consumo controlado de pases QR (T-31 · ED-115)

Migración `backend/prisma/migrations/20261222040000_qr_pass_consumption/`,
verificada en base desechable con `backend/test/qr-pass-consumption.e2e-spec.ts`
y `backend/test/qr-pass-consumption-migration.e2e-spec.ts`.

- **Persistencia:** `qr_passes.used_by_staff_id` es nullable y referencia
  `(org_id, building_id, id)` de `staff` con la misma org y edificio del pase.
  El backfill usa un `access_events.in` del mismo pase/ámbito con staff
  existente en la misma org y edificio, aunque esté inactivo actualmente; si
  algún pase usado queda sin fuente, aborta con SQLSTATE `22023` para
  remediación manual y no inventa un validador.
- **Función:** `ediflow_private.consume_qr_pass(uuid, uuid, uuid)`; `VOLATILE`,
  `SECURITY DEFINER`, owned by **`ediflow_qr_pass_writer`**, con `search_path`
  fijo y `EXECUTE` solo para `ediflow_app` y el owner. Deriva actor y staff de
  `current_account()`, exige portería activa y turno vigente, y hace un `UPDATE`
  condicional por pase/org/ámbito declarado, `status='emitido'`,
  `used_at IS NULL` y ventana vigente.
- **Transacción:** `QrPassService.consume` inspecciona bajo lock; si el UPDATE
  no devuelve fila, reinspecciona para devolver el rechazo tipado. En el éxito
  emite `qr_pass: used` en la misma transacción. Los errores inesperados
  propagan y revierten consumo y auditoría; la app no tiene escritura directa
  sobre `used_at`/`used_by_staff_id`.

## Resultados de implementación ED-113

Verificaciones locales al 17/12/2026:

- 18 migraciones aplicadas.
- 21 tablas del dominio con RLS.
- 106 escenarios SQL de escritura y auditoría aprobados.
- 66 pruebas unitarias aprobadas.
- 40 pruebas de integración y E2E aprobadas.
- Pruebas HTTP manuales con JWT reales aprobadas.
- Verificación de turnos vigentes y revocación de permisos.
- Lint sin errores ni advertencias.
- Build correcto.
- Sin diferencias de esquema detectadas por Prisma.

Estos resultados corresponden a pruebas de desarrollo
y no constituyen todavía una aprobación formal de QA.

## ED-116 · Registro controlado de accesos

Cubre R-ACC-11/R-ACC-12 y aplica RN-16/RN-17/RN-18 sin redefinir la spec.
Las migraciones son T-44 `20261223010000_access_writer`, T-45
`20261223020000_access_operational_audit` y T-47
`20261223030000_access_check_out_scope`; no crean tablas ni columnas.

### Writer, funciones y transiciones

`ediflow_access_writer` es NOLOGIN/NOINHERIT/NOBYPASSRLS. La migración otorga
al usuario migrador membresía `WITH SET TRUE, INHERIT FALSE` para permitir
`SET ROLE`; no otorga membresía a `ediflow_app`, que no puede asumir el writer.
`register_access_entry` y
`close_access_entry` son propiedad del writer, `SECURITY DEFINER`, con
`search_path = pg_catalog, pg_temp` y nombres calificados. Se revoca EXECUTE a
PUBLIC/anon/authenticated/service_role y se concede solo el EXECUTE mínimo a
`ediflow_app`; identidad, org, ámbito, staff y tiempos se derivan en SQL.

`register_access_entry` registra la entrada después del consumo validado y
realiza solo `programada → en_curso`. `close_access_entry` exige el predicado
`id + direction = 'in' + closed_at IS NULL`, cierra con el staff actual
e inserta la salida en el mismo instante y realiza solo `en_curso → finalizada` (RN-17). Ambas comparten
`lock_qr_visit` y revalidan bajo el lock. En check-out, un ID inexistente,
ajeno, de una fila `out`, ya cerrado o perdedor de la carrera recibe el mismo
409 genérico, sin escrituras ni oráculo.

Los GRANT de escritura son por columnas: INSERT con lista explícita en
`access_events`, `UPDATE (closed_at)` solo por columna y `UPDATE (status)` de
`visits` limitado a las transiciones anteriores; no hay UPDATE/DELETE general.
T-44 y T-47 otorgan `GRANT CREATE` sobre `ediflow_private` al writer solo durante
la creación/reemplazo de funciones y lo revocan en la misma migración; T-45
aplica el mismo patrón al emisor operativo. No queda CREATE residual.

RN-16 exige staff activo y turno vigente. En el scope final de check-out, staff
ausente o inactivo recibe 409 como ID que no identifica una entrada abierta;
staff activo sin turno vigente recibe 403. La fila de entrada conserva su
`staff_id` validador; la fila de salida registra el `staff_id` del staff actual.

### Auditoría, transacción y límites ED-110

Solo existen `checked_in` y `checked_out`; no se crea `access:rejected` ni una
acción `rejected` para `access`. La app emite payload `{}`: SQL deriva scope y
payload desde `access_events → qr_passes → visits`. `checked_in` usa la entrada
y deriva `{visitId, passId, visitorName}`; `checked_out` usa la salida y deriva
`{entryId, visitId, passId}`. AuditService devuelve un receipt `{id}` sin
relectura de auditoría ni `findUniqueOrThrow`. Acceso, transición y evento se
confirman en la misma tx; cualquier fallo de escritura o auditoría propaga y
hace ROLLBACK del conjunto (RN-18).

`access_events` puede exponer el ID de una entrada tardía, pero las lecturas
actuales de `visits`/`qr_passes` no bastan para obtener `visitorName`.
Dependencia bloqueante ED-110: debe entregar la lista acotada por edificio de
ingresos `en_curso` fuera de día con `visitorName` e `ID`. Un ID sembrado
verifica el cierre, pero no certifica el E2E tardío de punta a punta.

La publicación `supabase_realtime` de `events`/`access_events` se verifica con
`backend/test/sql/integrity.sql`. El aislamiento de suscriptores por edificio y
sus pruebas siguen siendo responsabilidad de ED-110, no de este incremento.

## Pendientes de integración

- Validar los criterios HTTP sobre endpoints CRUD reales.
- ED-110 debe entregar la lista acotada de ingresos `en_curso` con
  `visitorName`/`ID` para el E2E tardío; la dependencia es bloqueante y un ID
  sembrado no lo certifica.
- Extender la auditoría a operaciones de otros módulos.
- Verificar aislamiento mediante Realtime y Storage.
- Separar credenciales administrativas del proceso
  de la API antes del despliegue productivo.
- Validar una instalación limpia en otro entorno.
- Obtener revisión técnica y aprobación de QA.

---
estado: revisión
version: 0.6
fecha: 2026-12-21
---
Implementación de ED-113 verificada en el entorno local.
Pendiente de revisión técnica, integración con los módulos
de dominio, aprobación de QA y merge hacia dev.

# RLS y matriz de permisos

Borrador de estrategia para ED-112; implementación y pruebas en ED-113. No representa políticas desplegadas.

## 1. Identidad y claims

`sub` identifica la cuenta en Supabase Auth y se vincula a `accounts.auth_user_id`. `role` conserva el rol PostgreSQL nativo (`authenticated`). Los claims personalizados son `org_id` y `app_roles` (lista de códigos de `roles` asignados en `account_roles`). No se coloca `building_id` en el JWT. Validar firma, emisor, audiencia y vencimiento; corroborar estado de cuenta, persona, rol y ámbito vigente en base. No confiar en metadatos editables por el usuario.

Hay una constancia sin verificar de que Supabase está levantado para Auth. El Compose actual solo contiene PostgreSQL, API y web; no se cambia por ahora. Falta verificar el hook real, la fuente de sus roles y que los identificadores coincidan con los de la base que usa Prisma. Un hook SQL cloud no consulta automáticamente la base local de Docker. Si se usa Realtime cloud, requiere que las filas estén en esa base publicada; la base local no se replica por defecto.

## 2. Ámbitos

- Admin: todos los edificios de su organización; nunca otra organización.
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
| qr_passes | R (sin secretos) | R (sin secretos; validación por API) | R (pases de visitas creadas por el residente; listado sin hashes ni material) |
| access_events | R | CR (cierre mediante API) | R (propias unidades) |
| events | R | R (solo eventos operativos autorizados) | — |
| deliveries | R | CRU | R (propias unidades) |
| spaces | CRUD | R | R |
| reservations | CRU | R | CRU (propias) |
| tickets | CRU | — | CR (propias unidades) |
| ticket_comments | CR | — | CR (tickets autorizados) |
| attachments | R (según recurso) | CR (entregas autorizadas) | CR (tickets autorizados) |

En `visits` y `qr_passes`, la lectura del residente también se limita a las visitas que creó y sus pases; la membresía sobre la unidad no basta (R-ACC-02/UC-08). El listado no expone hashes ni material; la reconsulta individual solo está disponible para el creador y mientras el pase esté vigente. El residente solo puede actualizar o cancelar las visitas que creó (RN-30). Los pases se revocan únicamente como efecto de cancelar su visita, nunca individualmente (RN-31).

La lectura de una fila no implica autorización para ver todas sus columnas: exponer DTOs/proyecciones mínimas, proteger hashes y datos personales. Las escrituras pasan por API; clientes directos no reciben permisos de escritura por defecto. Las operaciones sobre cuentas y roles requieren autorización específica. El sistema emite eventos en la transacción de dominio, no mediante inserciones arbitrarias del frontend.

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
anti-DoS del helper y GRANTs transitorios; el número de escenarios crece con
cada ronda y no se fija aquí). `local-day.e2e-spec.ts` y
`audit-operational.e2e-spec.ts` también corren sobre bases PostgreSQL
desechables con la cadena completa de migraciones (incluida T-05), con seeds
históricos mediante helpers transaccionales documentados solo en setup de
test.

**Aplicado en la base principal:** después del checkpoint C-1 y con autorización
expresa de Kevin, T-03/T-04/T-05 se aplicaron en la base principal local mediante
`prisma migrate deploy`. Las 22 migraciones están aplicadas; `prisma migrate status`
confirma que el esquema está al día y `db:drift` no detecta diferencias. Las
evidencias de ejecución están en `output/t03-t05-main-migrate-deploy.log`,
`output/post-t03-t05-main-status.log` y `output/post-t03-t05-main-drift.log`
(directorio `output/` no versionado).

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
sus funciones controladas existentes necesitan**. Hoy solo existe la cascada
`revoke_cancelled_visit_passes`, que requiere SELECT de validación +
`UPDATE(status)`. No se otorguan permisos especulativos para funciones que
aún no existen; cada tarea futura amplía los GRANT en su propia migración,
junto con su función controlada (frontera en §7.2.1).

| Recurso | Permiso |
| --- | --- |
| `public.visits` | `SELECT` de columnas: `id, org_id, building_id, unit_id, authorized_by_person_id, status, valid_from, valid_to`. Sin `UPDATE`/`DELETE`. |
| `public.qr_passes` | `SELECT` de columnas: `id, org_id, building_id, unit_id, visit_id, status, valid_from, valid_to, used_at`; `UPDATE (status)`. **Sin `INSERT` directo en T-05** (lo agregará T-11 con su función de emisión). |
| Funciones | `EXECUTE` en `current_account()`, `has_org_role(uuid,text)`, `can_access_unit(uuid,uuid,uuid,text)`, `can_manage_visit_pass(uuid,uuid,uuid,uuid,boolean)` y `lock_qr_visit(uuid,uuid)`. |

Sobre nonce/hashes y `used_at`: la restricción **permanente** de no leerlos
ni actualizarlos es de `ediflow_app` (§7.5), no del writer. Que el writer no
tenga hoy `SELECT` de `nonce`/`token_hash`/`manual_code_hash` ni `UPDATE` de
`used_at` es la **línea base de T-05**, no una negación permanente: T-14/T-30/
T-31 los amplían deliberadamente (§7.2.1). El writer es NOLOGIN/NOINHERIT y
solo es asumible por el usuario de migración o por sus propias funciones
controladas, así que sus lecturas quedan contenidas en el camino controlado.

Políticas RLS propias (actor/org siempre desde `current_account()`, nunca
parámetros arbitrarios):

| Política | Tabla / comando | Regla |
| --- | --- | --- |
| `qr_writer_visits_select` | visits · SELECT | `org_id` = org de `current_account()` |
| `qr_writer_qr_passes_select` | qr_passes · SELECT | `org_id` = org de `current_account()` |
| `qr_writer_qr_passes_update` | qr_passes · UPDATE | `USING` solo `emitido` gestionable; `WITH CHECK` solo `revocado` con `used_at` nulo (cascada de revocación). T-31 la extenderá para el consumo |

#### 7.2.1 Frontera de permisos: qué amplía cada tarea futura

| Tarea | Amplía en su propia migración | Motivo |
| --- | --- | --- |
| T-11 (emisión) | `GRANT INSERT` de las 11 columnas del pase + política INSERT (mismo dominio que la transitoria de la app) | función controlada de emisión (plan §5.2: `INSERT ... ON CONFLICT DO NOTHING RETURNING` con reintento acotado) |
| T-14 (reconsulta) | `GRANT SELECT (nonce)` | devolver `vigente` con nonce solo dentro del backend (plan §5.2.4) |
| T-30 (validación) | `GRANT SELECT (token_hash, manual_code_hash)` | lookup de la fila real por hash (plan §5.2.2-3) |
| T-31 (consumo) | columna `used_by_staff_id` + `GRANT UPDATE (used_at, used_by_staff_id)` + extensión de `qr_writer_qr_passes_update` (`WITH CHECK` para `emitido→usado`) + `GRANT EXECUTE` en `can_access_building(uuid,uuid,text)` **solo si** su función valida el turno de portería llamándolo directamente | `UPDATE ... SET used_at/used_by_staff_id` condicional (tasks T-31) |

Notas: `can_access_unit` envuelve `can_access_building` y los helpers de día
(`local_today`/`local_day_range`) internamente como SECURITY DEFINER de
`ediflow_rls_reader`, así que el writer **no** necesita EXECUTE directo en
esos helpers hoy; solo si una función futura los llama directamente. El
allowlist del guard de emisión ya incluye al writer, preparado para T-11.

### 7.3 Matriz de guards

| Objeto | Tipo | Contexto de seguridad | Dueño | Allowlist / default deny | Qué exige |
| --- | --- | --- | --- | --- | --- |
| `ediflow_private.lock_qr_visit(p_org_id uuid, p_visit_id uuid)` | función helper | `SECURITY INVOKER`, `VOLATILE`, `search_path = pg_catalog, pg_temp` | usuario de migración | `EXECUTE` solo para `ediflow_app` y el writer; revocado a PUBLIC/anon/authenticated/service_role | valida args no nulos (22023), `current_account()` con org = `p_org_id` (42501) y padre existente y visible bajo el RLS del invocador (42501, mismo mensaje para inexistente e invisible) **antes** de `pg_advisory_xact_lock(hashtextextended(org_id \|\| ':' \|\| visit_id, 0))` |
| `lock_visit_for_qr_issue` | trigger `BEFORE INSERT` en qr_passes (`qr_passes_issue_guard`) | `SECURITY INVOKER`, search_path fijo | usuario de migración | solo `ediflow_app` y `ediflow_qr_pass_writer`; cualquier otro rol —incluido postgres/seed— se rechaza con `42501` | toma el advisory lock, valida padre `programada` y ventana del pase dentro de la del padre |
| `enforce_visit_app_update` | trigger `BEFORE UPDATE` en visits (`visits_app_update_guard`) | `SECURITY INVOKER`, search_path fijo | usuario de migración | solo `ediflow_app`; writer y roles no declarados se rechazan con `42501` aunque tuvieran grant | toma el advisory lock en toda escritura allowlistada; conserva transiciones `programada → programada/cancelada`, prohíbe editar datos al cancelar y editar visitas con pases |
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
- La **misma clave y orden** deben usarla emisión (T-11), cancelación (T-20)
  y consumo (T-31).
- `enforce_visit_app_update` lo adquiere en toda escritura allowlistada de la
  app sobre la visita: equivale al row lock `FOR UPDATE` del guard anterior,
  pero sin exigir `UPDATE` al writer (PostgreSQL pide `UPDATE` incluso para
  `FOR KEY SHARE`, por eso el writer no usa row locks sobre `visits`).
- `lock_visit_for_qr_issue` lo adquiere antes de validar el padre.
- **Límite declarado**: un llamador autorizado aún puede retener locks de
  varias visitas *visibles* de su propia org dentro de una misma transacción
  (mismo alcance que sus escrituras normales); el helper no limita el número
  de claves ni la duración más allá del fin de la transacción.

### 7.5 Secuencia transitoria de GRANT QR (decisión Kevin 2026-12-21)

1. T-05 crea el rol, sus permisos base y endurece los guards; **no revoca**
   los GRANT directos de ED-113: `ediflow_app` conserva `INSERT` (11 columnas)
   y `UPDATE(status)` sobre `qr_passes`, e `INSERT`/`UPDATE` de columnas sobre
   `visits`, hasta T-11/T-20/T-31. Esa conservación transitoria es de la
   **app**, no del writer: el writer no recibe escrituras directas en T-05
   (§7.2.1).
2. La app sigue **sin** `SELECT` de `nonce`/`token_hash`/`manual_code_hash`
   y **sin** `UPDATE` de `used_at` (restricción permanente de la app; el
   writer las ampliará cuando sus tareas lo requieran, §7.2.1).
3. T-05 no crea funciones de emisión/recuperación/consumo ni
   `used_by_staff_id`: pertenecen a T-11/T-14/T-30/T-31, que ampliarán los
   GRANT del writer en sus propias migraciones (§7.2.1) y cerrarán los GRANT
   directos de la app, usando funciones controladas owned by el writer y esta
   misma clave de advisory lock.
4. Default deny sin excepción para postgres/seed: los fixtures históricos que
   lo necesiten usan setup privilegiada **solo en setup de test**, sin bypass
   en el SQL de producción ni aserciones debilitadas. Patrones usados en
   `backend/test/`: (a) deshabilitar el trigger durante el seed dentro de la
   transacción del fixture y rehabilitarlo antes de cualquier aserción
   (`audit-operational`); (b) GRANT/política de fixture **dentro de la
   transacción** que se revierte con ROLLBACK, sin residuos
   (`qr-pass-writer-rls`, para ejercitar el guard de emisión bajo el writer).
   Los roles de fixture (p. ej. `ediflow_t05_rogue`) se crean a nivel cluster
   y se eliminan en `afterAll`; las bases desechables se droppean.
5. Idempotencia: el `DO` del rol es re-ejecutable entre bases (los roles son
   globales al cluster; el chequeo de membresías excluye al `CURRENT_USER` de
   migración y falla cerrado ante membresías de otros usuarios). La re-aplicación
   de la migración **en la misma base** no está soportada (falla en
   `CREATE POLICY`, con rollback limpio), igual que las migraciones
   anteriores del repo: Prisma registra las aplicadas en `_prisma_migrations`
   y no las re-ejecuta.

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

## Pendientes de integración

- Validar los criterios HTTP sobre endpoints CRUD reales.
- Integrar consumo de QR y registro de accesos.
- Extender la auditoría a operaciones de otros módulos.
- Verificar aislamiento mediante Realtime y Storage.
- Separar credenciales administrativas del proceso
  de la API antes del despliegue productivo.
- Validar una instalación limpia en otro entorno.
- Obtener revisión técnica y aprobación de QA.

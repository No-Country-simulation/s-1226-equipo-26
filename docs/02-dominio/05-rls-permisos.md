---
estado: revisión
version: 0.4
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

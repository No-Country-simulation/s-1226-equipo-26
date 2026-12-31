# ED-211 — Reglas de espacios validadas en el servidor

## Identificación

- Sprint: 2.
- Issue: #55.
- Rama: feature/ED-211-space-rules.
- Dependencias: ED-112, ED-113 y ED-210.

## Objetivo

Validar las reglas configurables de cada espacio común
desde el backend, independientemente de las validaciones
realizadas por el frontend.

## Endpoints

| Método | Ruta | Roles |
|---|---|---|
| GET | /spaces | Admin, residente, portero |
| GET | /spaces/:id/rules | Admin |
| PUT | /spaces/:id/rules | Admin |
| POST | /reservations | Residente |

Todas las solicitudes requieren autenticación.

Los administradores solo pueden configurar espacios
pertenecientes a su organización.

## Contrato de reglas

| Campo | Tipo | Descripción |
|---|---|---|
| capacity | integer | Capacidad máxima, mayor que cero |
| openingMinute | integer | Apertura entre 0 y 1439 |
| closingMinute | integer | Cierre entre 1 y 1440 |
| maxDurationMinutes | integer | Duración máxima en minutos |
| minAdvanceMinutes | integer | Anticipación mínima en minutos |
| maxAdvanceMinutes | integer | Anticipación máxima en minutos |

La anticipación máxima debe ser positiva y mayor o igual
a la anticipación mínima.

La capacidad se compara directamente con guestCount.

## Consulta de configuración

GET /spaces/:id/rules

Respuesta HTTP 200:

```json
{
  "capacity": 20,
  "openingMinute": 480,
  "closingMinute": 1320,
  "maxDurationMinutes": 180,
  "minAdvanceMinutes": 1440,
  "maxAdvanceMinutes": 43200
}
```

## Actualización de configuración

PUT /spaces/:id/rules

El cuerpo debe contener los seis campos de configuración.

La respuesta HTTP 200 devuelve las reglas actualizadas.

No se admiten campos adicionales, incluyendo orgId,
buildingId, name, isActive o cancellationLimitMinutes.

No se cancelan ni modifican reservas existentes.
Las nuevas reservas se validan utilizando las reglas
vigentes del espacio.

## Franjas horarias

La apertura y el cierre representan minutos transcurridos
desde la medianoche local.

| Hora | Minutos |
|---|---:|
| 00:00 | 0 |
| 08:00 | 480 |
| 18:00 | 1080 |
| 22:00 | 1320 |
| 24:00 | 1440 |

Una configuración de apertura 1320 y cierre 120
representa una franja de 22:00 a 02:00 del día siguiente.

La configuración 0/1440 representa un espacio disponible
durante las 24 horas.

No se permiten horarios iguales de apertura y cierre.

Se utiliza la zona horaria oficial del proyecto:

America/Argentina/Buenos_Aires

Las fechas de las reservas deben enviarse en formato
ISO 8601 con zona horaria.

La disponibilidad de ED-210 continúa devolviendo
únicamente los intervalos ocupados. El frontend debe
combinar estos intervalos con las reglas del espacio.

## Errores de creación de reservas

Las siguientes respuestas utilizan HTTP 400:

| Código | Descripción |
|---|---|
| SPACE_CAPACITY_EXCEEDED | Capacidad excedida |
| SPACE_MAX_DURATION_EXCEEDED | Duración máxima excedida |
| SPACE_MIN_ADVANCE_NOT_MET | Anticipación mínima insuficiente |
| SPACE_MAX_ADVANCE_EXCEEDED | Anticipación máxima excedida |
| SPACE_OUTSIDE_ALLOWED_HOURS | Horario fuera de la franja permitida |

Ejemplo:

```json
{
  "code": "SPACE_MAX_DURATION_EXCEEDED",
  "message": "La duracion maxima es de 180 minutos"
}
```

Los solapamientos conservan HTTP 409 y el código
RESERVATION_OVERLAP definido por ED-210.

## Errores administrativos

| HTTP | Descripción |
|---|---|
| 400 | Configuración inválida |
| 401 | Solicitud no autenticada |
| 403 | Rol no autorizado |
| 404 | Espacio inexistente o no accesible |
| 503 | Auditoría no disponible; cambio revertido |

## Seguridad

- RolesGuard restringe los endpoints de configuración.
- RlsContextService conserva la identidad autenticada.
- PostgreSQL verifica la organización y el rol real.
- ediflow_app no puede actualizar spaces directamente.
- ediflow_space_rules_writer tiene permisos limitados
  a los seis campos configurables.
- No se deshabilitan políticas RLS.

## Auditoría

Los cambios se registran en public.events mediante
el escritor administrativo existente ediflow_audit_writer.

La operación utiliza funciones específicas para ED-211,
sin reemplazar los emisores compartidos anteriores.

- entity_type: space
- action: updated
- actor_kind: user
- actor_person_id: identidad real del administrador
- payload: valores anteriores y posteriores

La actualización y el evento se ejecutan dentro de
la misma transacción.

Si falla la auditoría, se revierte la actualización.

Guardar una configuración idéntica no genera otro evento.

La auditoría de creación y cancelación de reservas
continúa siendo responsabilidad de ED-213.

## Compatibilidad de datos existentes

La migración agrega:

- opening_minute, valor inicial 0.
- closing_minute, valor inicial 1440.
- max_advance_minutes, valor inicial 43200.

Si un espacio ya tiene una anticipación mínima superior
a 43200 minutos, se conserva esa configuración y se
ajusta la anticipación máxima para respetarla.

## Pruebas

- 23 pruebas unitarias de reglas de reservas.
- 23 pruebas unitarias de configuración.
- 8 pruebas E2E de validación de reservas.
- 11 pruebas E2E administrativas.
- 28 pruebas E2E originales de ED-210 conservadas.
- Contrato OpenAPI verificado.

Las pruebas E2E de reservas utilizan una base desechable
para respetar la inmutabilidad de los eventos.

Las comprobaciones SQL adicionales se encuentran en:

backend/test/sql/ed211-space-rules-security-checks.sql

Estas comprobaciones deben ejecutarse únicamente
contra Supabase local con los usuarios de demo sembrados.
Finalizan con ROLLBACK.

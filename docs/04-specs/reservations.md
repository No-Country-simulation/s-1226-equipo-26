---
estado: borrador
version: 0.1
fecha: 2026-12-22
---

# SPEC — Reservas · ED-210

## 1. Identidad

- Área: Reservas de espacios comunes.
- Sprint: 2.
- Issue: #54.
- Rama: feature/ED-210-reservations.
- Dependencias: ED-112, ED-113 y ED-122.
- Requisitos: RF-16, RF-17 y RN-24.

## 2. Modelo existente

ED-112 proporciona los modelos Space y Reservation.

PostgreSQL dispone de la extensión btree_gist y
del constraint reservations_no_overlap.

La exclusión se implementa mediante:

    space_id WITH =
    tstzrange(starts_at, ends_at, '[)') WITH &&

Las reservas canceladas quedan excluidas del constraint.

No se requiere una columna during adicional.

## 3. Reglas de negocio

- Una reserva pertenece a un espacio y una unidad
  del mismo edificio.
- La identidad del autor se obtiene de la sesión.
- El inicio debe ser anterior al final.
- La cantidad de invitados debe ser positiva.
- Los intervalos se interpretan como [inicio, fin).
- Dos reservas consecutivas son compatibles.
- Dos reservas de espacios diferentes son compatibles.
- Dos reservas superpuestas del mismo espacio no
  pueden quedar confirmadas.
- La cancelación conserva el historial y libera la franja.
- No se permite el borrado físico.

## 4. Estados

- confirmada
- cancelada
- completada

El alta genera una reserva confirmada.

La cancelación establece el estado cancelada y
registra cancelledAt.

La finalización automática no forma parte del
alcance inicial de ED-210.

## 5. Seguridad

- Se conserva el modelo de organización única.
- Se preservan orgId y las restricciones de integridad.
- El residente crea reservas en unidades autorizadas.
- No se aceptan identificadores de actor desde el body.
- Las operaciones utilizan RlsContextService.
- No se deshabilitan políticas RLS.
- No se utilizan conexiones privilegiadas en los servicios.

## 6. Endpoints propuestos

- GET /spaces
- GET /reservations
- GET /spaces/:id/availability?from=&to=
- POST /reservations
- POST /reservations/:id/cancel

Los contratos de listados y disponibilidad requieren
coordinación con frontend.

## 7. Códigos HTTP

- 200: consulta o cancelación correcta.
- 201: reserva confirmada.
- 400: datos inválidos.
- 401: autenticación requerida.
- 403: rol no autorizado.
- 404: recurso inexistente o no accesible.
- 409: solapamiento o conflicto de estado.

## 8. Concurrencia

La garantía contra reservas duplicadas reside en
PostgreSQL, no solamente en la aplicación.

La implementación debe manejar el conflicto de exclusión
y devolver HTTP 409 sin exponer información interna.

Las pruebas concurrentes deben comprobar que únicamente
una solicitud superpuesta queda confirmada.

## 9. Coordinación

- ED-211: validación de reglas del espacio.
- ED-213: emisión segura y transaccional de eventos.
- ED-206: consumo de endpoints desde frontend.
- ED-214: pruebas de concurrencia mediante QA.

## 10. Decisiones confirmadas por TL

- El residente autor puede cancelar su reserva.
- El administrador puede cancelar reservas de la
  organización.
- Otro residente de la misma unidad no puede
  cancelar una reserva ajena.
- Se aprueban los cinco endpoints definidos.
- La disponibilidad devuelve exclusivamente
  intervalos ocupados, sin datos personales,
  identificadores de reservas ni unidades.
- ED-211 y ED-213 dependen de ED-210.
- No se implementará otro emisor de auditoría.
- Se coordinará con ED-115 la extensión de
  emit_operational_event para reservas.

## Evidencias de implementacion ED-210

### Endpoints implementados

| Metodo | Ruta | Roles |
|---|---|---|
| GET | /spaces | Admin, residente, portero |
| GET | /spaces/:id/availability | Admin, residente, portero |
| GET | /reservations | Admin, residente, portero |
| POST | /reservations | Residente |
| POST | /reservations/:id/cancel | Admin, residente creador |

### Seguridad

- Todas las operaciones utilizan RlsContextService.
- La API opera mediante el rol restringido ediflow_app.
- La organizacion y el autor se obtienen desde la identidad autenticada.
- Un residente solamente puede reservar para sus unidades autorizadas.
- Otro residente de la misma unidad puede consultar la reserva, pero no cancelarla.
- La consulta de disponibilidad no expone personas, unidades ni identificadores de reservas.

### Integridad y concurrencia

- Se reutiliza reservations_no_overlap, implementado en ED-112.
- El constraint utiliza intervalos [inicio, fin).
- La creacion utiliza ON CONFLICT ON CONSTRAINT DO NOTHING.
- Un solapamiento devuelve HTTP 409 y el codigo RESERVATION_OVERLAP.
- Las reservas consecutivas y las reservas de espacios distintos son compatibles.
- La cancelacion libera inmediatamente la franja horaria.
- La fecha de cancelacion es asignada por PostgreSQL.

### Validaciones realizadas

- 66 pruebas unitarias aprobadas.
- 68 pruebas E2E aprobadas.
- 28 pruebas E2E específicas de ED-210.
- 134 pruebas automatizadas aprobadas en total.
- Cinco operaciones verificadas mediante OpenAPI.
- Concurrencia verificada mediante solicitudes HTTP simultaneas.
- Build y lint correctos.
- Sin diferencias de esquema detectadas por Prisma.

### Dependencias pendientes

- ED-211: configuracion y validacion de reglas de los espacios.
- ED-213: emision de eventos de creacion y cancelacion.
- La auditoria reutilizara el emisor operacional de ED-115.
- ED-214: validacion de los casos de prueba por QA.

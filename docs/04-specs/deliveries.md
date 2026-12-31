# ED-209 - Gestión de entregas (Deliveries)

## 1. Objetivo

Implementar el circuito de recepción, asignación,
notificación y retiro de entregas de EdiFlow.

Issue: #53.

## 2. Referencias

- RF-15: Registro y retiro de entregas.
- RN-23: Retiro mediante código o firma.
- UC-13: Recepción y retiro de entregas.
- REG-6: Entregas sin unidad identificada.
- REG-7: Retiro por miembros vigentes.
- PER-5: Prioridad del inquilino vigente.
- EST-4: Notificación dentro de la aplicación.
- ED-112: Modelo de datos.
- ED-113: Autenticación, RBAC y RLS.
- ED-114: CRUD administrativo.
- ED-115 y ED-116: Emisor de auditoría operativa.

## 3. Estados

Los estados existentes se conservan:

- recibido
- notificado
- retirado

Transiciones autorizadas:

- recibido -> notificado
- recibido -> retirado
- notificado -> retirado

El estado retirado es terminal.

Una entrega retirada no puede reactivarse,
modificarse ni retirarse nuevamente.

## 4. Entregas sin asignar

El edificio es obligatorio.
La unidad puede ser nula.

Las entregas sin unidad:

- Son visibles únicamente para administración
  y portería autorizada.
- Pueden tener fotografías.
- No pueden notificarse.
- No pueden retirarse.
- Pueden asignarse posteriormente a una unidad
  activa del mismo edificio.

La asignación actualiza la entrega y sus adjuntos
dentro de una misma transacción.

El evento created conserva la unidad original,
incluso cuando esta sea nula.

La asignación emite un nuevo evento assigned.

No se modifican eventos históricos.

## 5. Permisos

Administración:

- Consulta entregas de la organización.

Portería:

- Consulta entregas de edificios autorizados.
- Requiere asignación activa y turno vigente.
- Registra entregas.
- Asigna unidades.
- Notifica entregas.
- Registra retiros.

Residentes:

- Consultan entregas de unidades autorizadas.
- Consultan su código de retiro.
- No crean entregas.
- No ejecutan transiciones administrativas.

Si existe un inquilino vigente en la unidad,
el propietario no consulta ni retira sus entregas.

La regla se aplica tanto a las lecturas como
a la identificación de personas autorizadas
para retirar.

No se modifica la autorización general de unidades.
Se incorpora autorización específica para deliveries.

## 6. Fotografías y firmas

Utilizar un bucket privado de Supabase Storage.

El backend valida los permisos antes de acceder
a los archivos o generar URLs firmadas.

La service role key permanece exclusivamente
en el backend.

Si falla la carga de una fotografía, la entrega
se registra igualmente sin el adjunto.

Si falla la carga de una firma, el retiro por
firma no se completa.

No se admiten referencias arbitrarias a archivos
pertenecientes a otros edificios o entregas.

Los adjuntos conservan la integridad de sus
relaciones con tickets y deliveries.

Solo los adjuntos de entregas sin asignar pueden
tener unitId nulo.

## 7. Notificaciones

Las notificaciones del Sprint 2 son in-app.

La bandeja del residente se obtiene desde deliveries.

El badge contabiliza entregas autorizadas
no retiradas.

Las entregas notificadas se destacan visualmente.

La actualización puede realizarse mediante polling.

No se crea una tabla adicional de notificaciones.

No se implementa correo electrónico, Web Push
ni WhatsApp.

La gestión sent/read/failed pertenece a ED-312.

## 8. Retiro

El retiro requiere una unidad asignada y uno
de los siguientes métodos:

- Código de retiro.
- Firma registrada correctamente.

Portería selecciona al residente desde una lista
de miembros vigentes y autorizados de la unidad.

El backend obtiene y conserva el identificador
y el nombre de la persona seleccionada.

No se admite un nombre ingresado libremente.

Se registra además el portero responsable,
la fecha y el método de retiro.

Una persona sin cuenta de usuario puede retirar
mediante firma si cumple las reglas de membresía.

Los retiros simultáneos no pueden producir
dos operaciones exitosas sobre la misma entrega.

## 9. Código de retiro

Código de seis dígitos derivado mediante HMAC.

Disponible desde que la entrega tiene unidad.

El código solo se devuelve al residente autorizado.

No se almacena en texto plano.

No se devuelve a portería, administración,
eventos de auditoría ni logs.

El backend limita los intentos fallidos y
valida nuevamente la autorización al consultarlo.

Propuesta técnica:
- Secreto independiente DELIVERY_CODE_SECRET.
- Cinco intentos en una ventana de quince minutos.

Los parámetros del límite podrán ajustarse.

## 10. Contrato preliminar de la API

GET /deliveries
GET /deliveries/:id
POST /deliveries
POST /deliveries/:id/assign
POST /deliveries/:id/notify
POST /deliveries/:id/pickup
GET /deliveries/:id/pickup-code
GET /deliveries/:id/pickup-eligible
GET /units

GET /deliveries admite filtros por edificio,
estado, pendientes y retirados durante el día local.

La consulta de unidades reutiliza ED-114.

La fecha local corresponde a
America/Argentina/Buenos_Aires.

El transporte definitivo de fotografías y firmas
se coordina con ED-204 antes de cerrar OpenAPI.

## 11. Auditoría

Reutilizar ediflow_private.emit_operational_event.

Tomar como referencia la versión de ED-116
(PR #69), conservando los eventos de visitas,
pases QR y accesos.

Entidad: delivery.

Acciones:

- created
- assigned
- notified
- picked_up

El evento se registra en la misma transacción
que la modificación de la entrega.

Los datos de auditoría se derivan de la identidad
real y de los recursos autorizados.

No incluir códigos, hashes, secretos,
firmas ni URLs firmadas en los eventos.

## 12. Criterios de aceptación

- Registro de entregas con unidad.
- Registro de entregas sin unidad.
- Fotografía de entregas sin unidad.
- Asignación posterior y actualización de adjuntos.
- Aislamiento por edificio.
- Protección frente a residentes no autorizados.
- Prioridad del inquilino vigente.
- Notificación in-app.
- Retiro sin notificación previa.
- Retiro por código válido.
- Retiro mediante firma.
- Rechazo de nombres de retiro arbitrarios.
- Rechazo de miembros vencidos o no autorizados.
- Limitación de intentos de código.
- Rechazo de retiros duplicados y concurrentes.
- Alta exitosa ante fallo de fotografía.
- Retiro rechazado ante fallo de firma.
- Protección de archivos privados.
- Auditoría de todas las transiciones.
- Conservación de las restricciones de tickets.
- Conservación de los eventos de ED-115 y ED-116.

## 13. Fuera de alcance

- Notificaciones externas.
- Tabla de seguimiento de notificaciones ED-312.
- Implementación completa del frontend.
- Borrado físico de entregas.

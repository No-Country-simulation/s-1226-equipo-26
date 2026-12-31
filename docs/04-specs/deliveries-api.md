# ED-209 — Contrato de integración de Deliveries

## 1. Alcance

Contrato HTTP implementado para integrar el módulo de
entregas con ED-204 y la futura aplicación del residente.

- Swagger: `/docs`.
- OpenAPI JSON: `/docs-json`.
- Autenticación: Bearer JWT de Supabase.
- Identificadores: UUID.
- Fechas: ISO 8601.
- Propiedades JSON: camelCase.

La organización, identidad y permisos se resuelven
desde el contexto autenticado.

No enviar `orgId`, identificadores de personal,
nombres de quien retira ni estados controlados
por el backend.

## 2. Endpoints

| Método | Ruta | Roles | Éxito |
|---|---|---|---|
| GET | /deliveries | admin, porter, resident | 200 |
| GET | /deliveries/:id | admin, porter, resident | 200 |
| GET | /deliveries/:id/pickup-eligible | porter | 200 |
| GET | /deliveries/:id/pickup-code | resident | 200 |
| GET | /deliveries/:id/attachments | admin, porter | 200 |
| GET | /deliveries/:id/attachments/:attachmentId/url | admin, porter | 200 |
| POST | /deliveries | porter | 201 |
| POST | /deliveries/:id/assign | porter | 200 |
| POST | /deliveries/:id/notify | porter | 200 |
| POST | /deliveries/:id/pickup | porter | 200 |
| POST | /deliveries/:id/photo | porter | 201 |

Todas las operaciones están sujetas a RLS y al
ámbito de la identidad autenticada.

Portería requiere turno vigente en el edificio
correspondiente.

## 3. Listar entregas

### Pendientes

GET /deliveries?buildingId={buildingId}&view=pending&page=1&pageSize=20

Incluye entregas recibidas y notificadas.

### Retiradas durante el día

GET /deliveries?buildingId={buildingId}&view=picked_up_today&page=1&pageSize=20

El día se determina mediante la zona horaria
America/Argentina/Buenos_Aires.

### Filtros admitidos

- buildingId
- unitId
- view: all, pending, picked_up_today
- status: recibido, notificado, retirado
- page: por defecto 1
- pageSize: por defecto 20, máximo 100

`buildingId` es opcional en el listado: omitirlo devuelve las entregas visibles
por RLS para la cuenta y sus turnos/membresías. Un resultado vacío responde 200.
Portería envía siempre el edificio seleccionado desde esta pantalla.
En la creación (`POST /deliveries`) el edificio sí es obligatorio.

No combinar status con pending o picked_up_today.

Para recuperar todas las entregas autorizadas,
utilizar view=all u omitir view.

### Respuesta paginada

```json
{
  "items": [],
  "total": 0,
  "page": 1,
  "pageSize": 20
}
```

Los elementos de items tienen el mismo esquema
Delivery que devuelve la creación o consulta individual.

## 4. Consultar unidades disponibles

GET /units?buildingId={buildingId}&page=1&pageSize=100

Se utiliza el endpoint de Core implementado en ED-114.

El frontend debe ofrecer únicamente unidades activas
del edificio correspondiente y recorrer las páginas
cuando sea necesario.

El backend vuelve a validar la unidad al registrar
o asignar una entrega.

## 5. Registrar una entrega

POST /deliveries

Content-Type: application/json

### Ejemplo de solicitud

```json
{
  "buildingId": "11111111-1111-4111-8111-111111111111",
  "unitId": "22222222-2222-4222-8222-222222222222",
  "type": "paquete",
  "carrier": "Correo",
  "trackingNumber": "TEST-001",
  "description": "Paquete recibido en porteria"
}
```

### Campos

| Campo | Obligatorio | Restricción |
|---|---|---|
| buildingId | Sí | UUID del edificio |
| unitId | No | UUID o null |
| type | No | Texto de hasta 80 caracteres o null |
| carrier | No | Texto de hasta 120 caracteres o null |
| trackingNumber | No | Texto de hasta 120 caracteres o null |
| description | No | Texto de hasta 1000 caracteres o null |

### Respuesta HTTP 201

```json
{
  "id": "33333333-3333-4333-8333-333333333333",
  "orgId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  "buildingId": "11111111-1111-4111-8111-111111111111",
  "unitId": "22222222-2222-4222-8222-222222222222",
  "unitCode": "A-101",
  "receivedByStaffId": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  "pickedUpByStaffId": null,
  "pickedUpByPersonId": null,
  "pickedUpByPersonName": null,
  "type": "paquete",
  "carrier": "Correo",
  "trackingNumber": "TEST-001",
  "description": "Paquete recibido en porteria",
  "status": "recibido",
  "receivedAt": "2026-12-28T18:00:00.000Z",
  "notifiedAt": null,
  "pickedUpAt": null,
  "pickupMethod": null
}
```

Todos los identificadores y datos de los ejemplos
son ficticios.

### Entrega sin unidad

Enviar unitId como null u omitirlo.

La entrega queda visible únicamente para
administración y portería autorizada.

No podrá notificarse ni retirarse hasta asignarla.

La fotografía sí puede registrarse sin unidad.

## 6. Asignar unidad

POST /deliveries/:id/assign

```json
{
  "unitId": "22222222-2222-4222-8222-222222222222"
}
```

Respuesta: HTTP 200 con el objeto Delivery actualizado.

Solo se permite asignar entregas que todavía
no tengan una unidad.

La unidad de sus adjuntos se actualiza dentro
de la misma transacción.

No se permite reasignar una entrega ya asignada.

## 7. Registrar fotografía

POST /deliveries/:id/photo

Content-Type: multipart/form-data

Campo obligatorio:

- photo: archivo de imagen.

Formatos:

- image/jpeg
- image/png
- image/webp

Tamaño máximo: 5 MiB.

### Ejemplo frontend

```typescript
const form = new FormData();

form.append('photo', file);

await apiClient.postForm(
  `/deliveries/${deliveryId}/photo`,
  form,
);
```

No establecer manualmente el Content-Type multipart:
el cliente HTTP debe generar el boundary correspondiente.

### Respuesta HTTP 201

```json
{
  "id": "44444444-4444-4444-8444-444444444444",
  "deliveryId": "33333333-3333-4333-8333-333333333333",
  "kind": "photo",
  "fileName": "paquete.png",
  "mimeType": "image/png",
  "sizeBytes": 1024
}
```

### Si falla la fotografía

La entrega ya registrada conserva su existencia
y su estado.

El frontend debe informar el fallo y permitir
reintentar la carga sobre el mismo deliveryId.

No volver a crear la entrega.

No existe un endpoint genérico /deliveries/uploads.

## 8. Consultar fotografías y firmas

GET /deliveries/:id/attachments

Respuesta HTTP 200:

```json
{
  "items": [
    {
      "id": "44444444-4444-4444-8444-444444444444",
      "kind": "photo",
      "fileName": "paquete.png",
      "mimeType": "image/png",
      "sizeBytes": 1024,
      "createdAt": "2026-12-28T18:01:00.000Z"
    }
  ]
}
```

Cada adjunto puede ser photo o signature.

Para visualizarlo:

GET /deliveries/:id/attachments/:attachmentId/url

Respuesta HTTP 200:

```json
{
  "url": "https://storage.example.com/storage/v1/object/sign/deliveries/example?token=example-only",
  "expiresIn": 60
}
```

La URL anterior es ilustrativa y no permite
acceder a ningún archivo real.

El backend genera la URL firmada después
de validar los permisos.

La URL tiene una duración de 60 segundos.

No almacenar la URL permanentemente ni enviarla
a sistemas de analítica o logs.

Si vence, solicitar una URL nueva.

Los residentes no tienen acceso a estos endpoints
de adjuntos en el alcance actual.

## 9. Notificar al residente

POST /deliveries/:id/notify

Sin body o con un objeto JSON vacío.

```json
{}
```

Respuesta HTTP 200 con Delivery actualizado:

- status: notificado.
- notifiedAt: fecha de notificación.

La notificación es exclusivamente in-app.

No se crea una tabla adicional de notificaciones.

La bandeja del residente consulta GET /deliveries
con view=pending y puede actualizarse mediante polling.

El estado notificado permite destacar el aviso.

No se permite notificar una entrega sin unidad,
retirada o previamente notificada.

## 10. Consultar personas elegibles para retirar

GET /deliveries/:id/pickup-eligible

Respuesta HTTP 200:

```json
{
  "items": [
    {
      "personId": "55555555-5555-4555-8555-555555555555",
      "fullName": "Persona de ejemplo"
    }
  ]
}
```

Portería debe mostrar estas personas en un selector.

No enviar nombres libres.

El backend vuelve a validar la elegibilidad al retirar
y copia el nombre de la persona seleccionada.

Aplica PER-5:

Si existe un inquilino vigente, el propietario
no puede consultar ni retirar esas entregas.

También pueden aparecer personas sin cuenta de usuario.

## 11. Código de retiro del residente

GET /deliveries/:id/pickup-code

Exclusivo para residentes autorizados.

Respuesta HTTP 200:

```json
{
  "pickupCode": "012345"
}
```

El código del ejemplo es ficticio.

El código real se deriva mediante HMAC.

Se encuentra disponible desde que la entrega tiene
una unidad asignada, sin requerir notificación previa.

La respuesta utiliza Cache-Control: no-store.

El código nunca se incluye en listados generales,
respuestas de portería, eventos ni logs.

## 12. Registrar retiro mediante código

POST /deliveries/:id/pickup

Content-Type: application/json

```json
{
  "method": "code",
  "personId": "55555555-5555-4555-8555-555555555555",
  "code": "012345"
}
```

Respuesta HTTP 200 con Delivery actualizado:

- status: retirado.
- pickupMethod: code.
- pickedUpAt: fecha de retiro.
- pickedUpByPersonId: persona seleccionada.
- pickedUpByPersonName: nombre obtenido por el backend.

El código debe enviarse como string de seis dígitos.

No convertirlo a número porque puede comenzar con cero.

Hasta cuatro intentos incorrectos devuelven HTTP 400:

```json
{
  "code": "INVALID_PICKUP_CODE",
  "message": "Código de retiro incorrecto"
}
```

Al quinto intento incorrecto se devuelve HTTP 429:

```json
{
  "code": "PICKUP_CODE_LOCKED",
  "message": "Limite de intentos alcanzado"
}
```

El bloqueo dura 15 minutos.

El retiro mediante código exige que la persona
disponga de una cuenta.

Para personas sin cuenta utilizar firma.

Si la persona elegible no tiene una cuenta habilitada, el retiro por código
responde HTTP 409 antes de comprobar el código:

```json
{
  "code": "PICKUP_SIGNATURE_REQUIRED",
  "message": "Esta persona no tiene una cuenta habilitada. Utiliza firma en pantalla."
}
```

Este caso no consume intentos de código incorrecto.

## 13. Registrar retiro mediante firma

POST /deliveries/:id/pickup

Content-Type: multipart/form-data

Campos obligatorios:

- method: signature.
- personId: UUID de la persona seleccionada.
- signature: archivo de imagen.

### Ejemplo frontend

```typescript
const form = new FormData();

form.append('method', 'signature');
form.append('personId', selectedPersonId);
form.append('signature', signatureFile);

await apiClient.postForm(
  `/deliveries/${deliveryId}/pickup`,
  form,
);
```

Respuesta HTTP 200 con Delivery actualizado:

- status: retirado.
- pickupMethod: signature.

La carga de la firma y el retiro se coordinan
desde el mismo endpoint.

No cargar primero una firma mediante otro endpoint.

Si Storage falla, el retiro no se completa.

No enviar simultáneamente code y signature.

## 14. Errores HTTP

| Estado | Interpretación |
|---|---|
| 400 | Datos inválidos, archivo inválido o código incorrecto |
| 401 | Token inválido o ausente |
| 403 | Operación no autorizada |
| 404 | Recurso inexistente o no accesible |
| 409 | Transición o estado incompatible |
| 413 | Archivo demasiado grande para el límite multipart |
| 429 | Límite de intentos de código alcanzado |
| 503 | Servicio requerido temporalmente no disponible |

Según el origen del error, la respuesta puede contener
statusCode, message, error y/o code.

Las respuestas personalizadas no necesariamente
incluyen statusCode dentro del cuerpo.

El frontend debe utilizar también el estado HTTP
real para clasificar el error.

Un archivo mayor a 5 MiB puede recibir 400 por
validación de aplicación o 413 por el límite multipart.

## 15. Diferencias con el contrato provisional ED-204

| Contrato provisional | Contrato implementado |
|---|---|
| picked-up-today | picked_up_today |
| unitId obligatorio | buildingId obligatorio y unitId opcional |
| /deliveries/uploads | /deliveries/:id/photo |
| photoUploadId | Registrar entrega y luego cargar fotografía |
| signatureUploadId | Firma multipart en /deliveries/:id/pickup |
| pickedUpByName | personId obtenido del selector de elegibles |
| photoUrl en Delivery | Listado de adjuntos y URL privada firmada |
| pickupMethod en la solicitud | method en la solicitud |
| pickupCode en la solicitud | code en la solicitud |

## 16. Orden recomendado de integración

1. Consultar unidades autorizadas.
2. Crear una entrega y obtener su id.
3. Cargar fotografía opcional.
4. Asignar unidad si todavía no tiene.
5. Notificar al residente cuando corresponda.
6. Consultar personas elegibles.
7. Seleccionar retiro mediante código o firma.
8. Registrar el retiro.
9. Actualizar las listas de pendientes y retiradas.

## 17. Estado de la auditoría

Las operaciones de creación, asignación, notificación
y retiro invocan el emisor operativo compartido
dentro de su transacción.

La migración 20261230200000_ed209_delivery_operational_audit
extiende el emisor de ED-115 y ED-116 para delivery.

Las pruebas funcionales de escritura usan el emisor real
y verifican los cuatro eventos en la bitácora. Solo lo
reemplazan en los casos que simulan un fallo.

Si la auditoría falla, la operación responde 503
y se revierte la transacción.

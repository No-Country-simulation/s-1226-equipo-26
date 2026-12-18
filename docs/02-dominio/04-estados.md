---
estado: borrador
version: 0.1
fecha: 2026-12-12
---

# Máquinas de estado del dominio

Cada entidad con ciclo de vida define sus estados y transiciones válidas. Una transición no listada es un error, no una decisión del desarrollador.

## `visits.status`

```mermaid
stateDiagram-v2
    [*] --> programada
    programada --> en_curso : primer ingreso válido
    programada --> vencida : pasa valid_to sin ingreso
    programada --> cancelada : residente creador o administración cancela
    en_curso --> finalizada : egreso registrado
    finalizada --> [*]
    vencida --> [*]
    cancelada --> [*]
```

| Transición | Quién | Efecto |
| --- | --- | --- |
| `programada → en_curso` | Portería (check-in) | Pase consumido, acceso abierto, evento |
| `programada → vencida` | Sistema (job o cálculo al consultar) | Ninguno; el pase ya no valida |
| `programada → cancelada` | Residente creador o administración | Los pases dejan de validar, evento |
| `en_curso → finalizada` | Portería (check-out) | Acceso cerrado, evento |

Solo el residente que creó la visita o la administración puede cancelarla; otro residente de la misma unidad no tiene ese permiso (RN-30).

En una recurrencia, cada fecha es una visita independiente (RN-10): finalizar o cancelar una ocurrencia no cambia las demás.

Cancelar una visita `en_curso` no es una transición válida: la persona está físicamente dentro. Se registra el egreso y después se cancela lo que quede.

Una visita que queda `en_curso` al terminar el día no se cierra sola: el acceso abierto (`closed_at IS NULL`) se señala en el panel de portería como olvido de egreso. Cerrarlo automáticamente inventaría una hora de salida que nadie registró.

## `qr_passes.status`

```mermaid
stateDiagram-v2
    [*] --> emitido
    emitido --> usado : escaneo válido
    emitido --> vencido : pasa valid_to
    emitido --> revocado : se cancela la visita
    usado --> [*]
    vencido --> [*]
    revocado --> [*]
```

La revocación individual no es una transición válida: un pase solo pasa a `revocado` cuando se cancela su visita (RN-31).

Estados terminales. Un pase usado no vuelve a `emitido` aunque se registre un segundo escaneo: ese escaneo se rechaza (RN-11).

## `access_events.direction`

No es una máquina de estados sino un hecho con dos formas:

| `direction` | Cuándo | `closed_at` |
| --- | --- | --- |
| `in` | Check-in válido | `NULL` mientras la persona está dentro; se completa con el egreso |
| `out` | Check-out | Se completa en el registro de ingreso que cierra, no en el de egreso |

Regla: un `pass_id` puede tener como máximo un `in` con `closed_at IS NULL` (RN-17).

## `deliveries.status` (S2)

```mermaid
stateDiagram-v2
    [*] --> recibido
    recibido --> notificado : se avisa al residente
    notificado --> retirado : código o firma + quién entrega
    recibido --> retirado : retiro sin notificación previa (permitido)
    retirado --> [*]
```

## `reservations.status` (S2)

```mermaid
stateDiagram-v2
    [*] --> confirmada
    confirmada --> cancelada : residente o administración
    confirmada --> completada : pasa la franja
    cancelada --> [*]
    completada --> [*]
```

No existe `pendiente` en el alcance v1: la reserva se valida en el momento contra el constraint de exclusión. Si administración pide aprobación previa, se agrega `pendiente` y el estado pasa por ella.

## `tickets.status` (S2)

```mermaid
stateDiagram-v2
    [*] --> nuevo
    nuevo --> asignado : administración asigna responsable
    asignado --> en_progreso : el responsable toma el ticket
    en_progreso --> resuelto : se resuelve
    nuevo --> resuelto : resolución directa
    resuelto --> cerrado : el residente conforme o plazo de cierre
    resuelto --> en_progreso : reapertura
    cerrado --> [*]
```

Transiciones inválidas: `nuevo → cerrado`, cualquier salto que evite `resuelto`, y volver a `nuevo`. El ticket no se cancela: se resuelve y se cierra, porque un ticket cancelado es un incidente que la administración decidió no ver. Se verifican con `ED-215`.

## Cómo se emiten los eventos de cada transición

| Entidad | Acción en `events` | Hecho que la origina |
| --- | --- | --- |
| `visit` | `created`, `cancelled` | UC-07, cancelación |
| `qr_pass` | `created`, `used`, `revoked`, `rejected` | UC-07, UC-09, cancelación de la visita (RN-31) y rechazos identificables (RN-18) |
| `access` | `checked_in`, `checked_out` | UC-09, UC-10 |
| `delivery` | `created`, `notified`, `picked_up` | UC-13 |
| `reservation` | `created`, `cancelled` | UC-15 |
| `ticket` | `created`, `assigned`, `status_changed` | UC-16 |

Los rechazos que identifican un pase existente emiten `qr_pass: rejected` con actor y motivo. Una presentación manipulada o inexistente no emite evento de dominio —no hay `entity_id` que asignar— y queda solo en el registro técnico sin datos personales (RN-18, RNF-25).

Un hecho sin evento no aparece en la Ficha 360 y QA lo detecta en `ED-315`. Por eso la emisión vive en el servicio de dominio, no en el controlador: si se hace en el controlador, cualquier llamada interna se saltea la auditoría.


## Contrato de emisión de eventos

La emisión de acontecimientos se centraliza en `AuditService`,
ubicado en `backend/src/services/audit.service.ts`.

El contrato tipado se encuentra en
`backend/src/models/audit-event.model.ts`.

### Reglas de uso

- Cada servicio de dominio debe emitir sus eventos mediante AuditService.
- La operación de negocio y la emisión del evento deben ejecutarse
  dentro de la misma transacción de Prisma.
- Si falla la emisión, debe propagarse el error para revertir
  la transacción completa.
- El actor debe obtenerse del contexto autenticado del servidor.
- Los eventos automáticos utilizan actorKind SYSTEM.
- Los identificadores de organización, edificio y unidad deben
  corresponder al recurso afectado.
- El payload debe contener únicamente los datos necesarios
  para reconstruir el hecho.
- No almacenar contraseñas, JWT, códigos QR en claro ni secretos.
- No se permite modificar ni eliminar acontecimientos existentes.

### Ejemplo de uso

```typescript
await this.prisma.$transaction(async (tx) => {
  const unit = await tx.unit.create({
    data: unitData,
  });

  await this.audit.emit(tx, {
    orgId: unit.orgId,
    buildingId: unit.buildingId,
    unitId: unit.id,
    actorKind: ActorKind.USER,
    actorPersonId: currentUser.personId,
    entityType: 'unit',
    entityId: unit.id,
    action: 'created',
    payload: {
      code: unit.code,
    },
  });

  return unit;
});
```

### Pruebas

Pruebas unitarias:

`backend/src/services/audit.service.spec.ts`

Pruebas de integración:

`backend/test/audit.e2e-spec.ts`

Las pruebas de integración utilizan PostgreSQL local y verifican
la inserción de eventos y el rollback ante errores.

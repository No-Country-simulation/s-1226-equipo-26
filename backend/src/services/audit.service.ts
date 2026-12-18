
import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { ActorKind } from '../generated/prisma/enums.js';
import type { EmitAuditEventInput } from '../models/audit-event.model.js';

@Injectable()
export class AuditService {
  async emit(
    tx: Prisma.TransactionClient,
    input: EmitAuditEventInput,
  ) {
    // Los eventos de usuario utilizan el emisor autorizado.
    if (input.actorKind === ActorKind.USER) {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT ediflow_private.emit_admin_event(
          ${input.orgId}::uuid,
          ${input.buildingId ?? null}::uuid,
          ${input.unitId ?? null}::uuid,
          ${input.actorPersonId}::uuid,
          ${input.entityType}::text,
          ${input.entityId}::uuid,
          ${input.action}::text,
          ${JSON.stringify(input.payload)}::jsonb
        ) AS id
      `;

      const eventId = rows[0]?.id;

      if (!eventId) {
        throw new Error(
          'El emisor de auditoría no devolvió un identificador',
        );
      }

      return tx.event.findUniqueOrThrow({
        where: {
          id: eventId,
        },
      });
    }

    // Eventos internos de sistema.
    // Requieren una transacción autorizada independiente.
    return tx.event.create({
      data: {
        orgId: input.orgId,
        buildingId: input.buildingId ?? null,
        unitId: input.unitId ?? null,
        actorKind: input.actorKind,
        actorPersonId: input.actorPersonId ?? null,
        entityType: input.entityType,
        entityId: input.entityId,
        action: input.action,
        payload: input.payload,
      },
    });
  }
}

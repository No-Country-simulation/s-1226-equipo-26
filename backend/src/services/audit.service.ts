
import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import type { EmitAuditEventInput } from '../models/audit-event.model.js';

@Injectable()
export class AuditService {
  async emit(
    tx: Prisma.TransactionClient,
    input: EmitAuditEventInput,
  ) {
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

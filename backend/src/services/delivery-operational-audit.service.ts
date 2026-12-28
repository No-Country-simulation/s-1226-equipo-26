import {
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

import type {
  Prisma,
} from '../generated/prisma/client.js';

import type {
  AuthenticatedUser,
} from '../models/auth-user.model.js';

export type DeliveryAuditAction =
  | 'created'
  | 'assigned'
  | 'notified'
  | 'picked_up';

interface DeliveryAuditResource {
  id: string;
  orgId: string;
  buildingId: string;
  unitId: string | null;
}

@Injectable()
export class DeliveryOperationalAuditService {
  async emit(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    delivery: DeliveryAuditResource,
    action: DeliveryAuditAction,
  ): Promise<void> {
    try {
      const rows = await tx.$queryRaw<
        { id: string }[]
      >`
        SELECT
          ediflow_private.emit_operational_event(
            ${delivery.orgId}::uuid,
            ${delivery.buildingId}::uuid,
            ${delivery.unitId}::uuid,
            ${user.personId}::uuid,
            'delivery'::text,
            ${delivery.id}::uuid,
            ${action}::text,
            '{}'::jsonb,
            NULL::uuid,
            NULL::uuid
          ) AS id
      `;

      if (!rows[0]?.id) {
        throw new Error(
          'La auditoria no devolvio un identificador',
        );
      }
    } catch {
      throw new ServiceUnavailableException(
        'Auditoria operacional no disponible',
      );
    }
  }
}

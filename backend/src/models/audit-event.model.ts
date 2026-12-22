
import type { Prisma } from '../generated/prisma/client.js';
import { ActorKind } from '../generated/prisma/enums.js';

// Catálogo de entidades y acciones de auditoría.
export const AUDIT_ACTIONS = {
  organization: ['created', 'updated'],
  building: ['created', 'updated'],
  tower: ['created', 'updated'],
  unit: ['created', 'updated'],
  person: ['created', 'updated'],
  unit_membership: ['created', 'updated'],
  staff: ['created', 'updated'],
  shift: ['created', 'updated'],
  visit: ['created', 'cancelled'],
  qr_pass: ['created', 'used', 'revoked'],
  access: ['checked_in', 'checked_out'],
  delivery: ['created', 'notified', 'picked_up'],
  reservation: ['created', 'cancelled'],
  ticket: ['created', 'assigned', 'status_changed'],
} as const;

// Tipos de entidades admitidos.
export type AuditEntityType = keyof typeof AUDIT_ACTIONS;

// Combinaciones válidas de entidad y acción.
type AuditEventKind = {
  [E in AuditEntityType]: {
    entityType: E;
    action: (typeof AUDIT_ACTIONS)[E][number];
  };
}[AuditEntityType];

// El actor puede ser una persona o el sistema.
type AuditActor =
  | {
      actorKind: typeof ActorKind.USER;
      actorPersonId: string;
    }
  | {
      actorKind: typeof ActorKind.SYSTEM;
      actorPersonId?: null;
    };

// Si existe una unidad, debe existir un edificio.
type AuditScope =
  | {
      buildingId: string;
      unitId?: string | null;
    }
  | {
      buildingId?: null;
      unitId?: null;
    };

// Contrato de entrada del servicio de auditoría.
export type EmitAuditEventInput = {
  orgId: string;
  entityId: string;
  payload: Prisma.InputJsonObject;
} & AuditActor & AuditScope & AuditEventKind;

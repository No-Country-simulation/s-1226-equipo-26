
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
  qr_pass: ['created', 'used', 'revoked', 'rejected'],
  access: ['checked_in', 'checked_out'],
  delivery: ['created', 'notified', 'picked_up'],
  reservation: ['created', 'cancelled'],
  ticket: ['created', 'assigned', 'status_changed', 'commented'],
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

type OperationalAuditEventKind = {
  [E in 'visit' | 'qr_pass' | 'access' | 'ticket']: {
    entityType: E;
    action: (typeof AUDIT_ACTIONS)[E][number];
  };
}['visit' | 'qr_pass' | 'access' | 'ticket'];

type AdministrativeAuditEventKind = Exclude<
  AuditEventKind,
  OperationalAuditEventKind
>;

// El actor puede ser una persona o el sistema.
type AuditUserActor = {
  actorKind: typeof ActorKind.USER;
  actorPersonId: string;
};

type AuditSystemActor = {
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

type AuditEventBase = {
  orgId: string;
  entityId: string;
  payload: Prisma.InputJsonObject;
} & AuditScope;

// El camino operativo tiene un receipt propio: no promete un Event que
// después habría que leer con RLS.
export type EmitOperationalAuditEventInput = AuditEventBase &
  AuditUserActor &
  OperationalAuditEventKind & {
    // El ámbito declarado se autoriza por separado; nunca se lee del payload.
    declaredBuildingId?: string | null;
    declaredUnitId?: string | null;
  };

// El contrato administrativo excluye los eventos USER de
// visit/qr_pass/access; los eventos SYSTEM conservan todo el catálogo y su
// retorno Event.
export type EmitAuditEventInput = AuditEventBase &
  (
    | (AuditUserActor & AdministrativeAuditEventKind)
    | (AuditSystemActor & AuditEventKind)
  );

export type AuditEventReceipt = {
  id: string;
};

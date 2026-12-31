import { describe, expect, expectTypeOf, it } from 'vitest';

import { ActorKind } from '../generated/prisma/enums.js';
import { AUDIT_ACTIONS } from './audit-event.model.js';
import type {
  EmitAuditEventInput,
  EmitOperationalAuditEventInput,
} from './audit-event.model.js';

type UserAdministrativeInput = Extract<
  EmitAuditEventInput,
  { actorKind: typeof ActorKind.USER }
>;

describe('catálogo de auditoría operativa', () => {
  it('R-ACC-09 expone las acciones de visit y qr_pass incluido rejected', () => {
    expect(AUDIT_ACTIONS.visit).toEqual(['created', 'cancelled']);
    expect(AUDIT_ACTIONS.qr_pass).toEqual([
      'created',
      'used',
      'revoked',
      'rejected',
    ]);
  });

  it('R-TIC-09 expone las acciones de ticket incluido commented', () => {
    expect(AUDIT_ACTIONS.ticket).toEqual([
      'created',
      'assigned',
      'status_changed',
      'commented',
    ]);
  });

  it('R-TIC-09 mantiene ticket operativo y fuera del administrativo USER', () => {
    expectTypeOf<'ticket'>().toExtend<
      EmitOperationalAuditEventInput['entityType']
    >();
    expectTypeOf<'ticket'>().not.toExtend<
      UserAdministrativeInput['entityType']
    >();
  });
});

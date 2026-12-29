import { describe, expect, it } from 'vitest';

import { AUDIT_ACTIONS } from './audit-event.model.js';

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
});

import { describe, expect, it } from 'vitest';

import { AUDIT_ACTIONS } from './audit-event.model.js';

// T-45 · ED-116 · R-ACC-11/R-ACC-12 (spec §7-9 · tasks §11.2): el catálogo
// declara `access` solo con `checked_in`/`checked_out`; `access: rejected` no
// existe (decisión de Kevin 2026-12-23).
//
// Control: este caso ya pasa antes de T-45 porque el catálogo runtime ya
// declara las dos acciones; debe seguir verde después y protege la ausencia
// de `rejected` en el catálogo TS.

describe('T-45 · catálogo de auditoría de access', () => {
  it('R-ACC-11/R-ACC-12 · access solo admite checked_in y checked_out, nunca rejected', () => {
    expect(AUDIT_ACTIONS.access).toEqual(['checked_in', 'checked_out']);
    expect(AUDIT_ACTIONS.access).not.toContain('rejected');
  });
});

import { describe, expect, it } from 'vitest';

import type { VisitOccurrence } from './visit.dto.js';
import {
  canonicalRecurrence,
  toPassResponse,
  toVisitResponse,
} from './visit-created.dto.js';

const occurrence: VisitOccurrence = {
  validFrom: new Date('2099-02-02T14:00:00-03:00'),
  validTo: new Date('2099-02-02T18:00:00-03:00'),
  passWindow: {
    validFrom: new Date('2099-02-02T15:00:00-03:00'),
    validTo: new Date('2099-02-02T16:00:00-03:00'),
  },
};

describe('VisitCreated · serialización de contrato', () => {
  it('canonicaliza la occurrencia con passWindow efectivo y Date.toISOString', () => {
    expect(canonicalRecurrence(occurrence)).toEqual({
      validFrom: '2099-02-02T17:00:00.000Z',
      validTo: '2099-02-02T21:00:00.000Z',
      passWindow: {
        validFrom: '2099-02-02T18:00:00.000Z',
        validTo: '2099-02-02T19:00:00.000Z',
      },
    });
  });

  it('serializa Visit y Pass sin exponer campos protegidos y con NULL/usedAt explícitos', () => {
    const recurrence = canonicalRecurrence(occurrence);
    const visit = toVisitResponse({
      id: 'visit-1',
      orgId: 'org-1',
      buildingId: 'building-1',
      unitId: 'unit-1',
      authorizedByPersonId: 'person-1',
      visitorName: 'Visitante',
      reason: 'Motivo',
      validFrom: occurrence.validFrom,
      validTo: occurrence.validTo,
      recurrence,
      status: 'programada',
    });
    const pass = toPassResponse({
      id: 'pass-1',
      orgId: 'org-1',
      buildingId: 'building-1',
      unitId: 'unit-1',
      visitId: 'visit-1',
      validFrom: occurrence.passWindow.validFrom,
      validTo: occurrence.passWindow.validTo,
      usedAt: null,
      status: 'emitido',
    });

    expect(visit).toEqual({
      id: 'visit-1',
      orgId: 'org-1',
      buildingId: 'building-1',
      unitId: 'unit-1',
      authorizedByPersonId: 'person-1',
      visitorName: 'Visitante',
      reason: 'Motivo',
      validFrom: '2099-02-02T17:00:00.000Z',
      validTo: '2099-02-02T21:00:00.000Z',
      recurrence: {
        validFrom: '2099-02-02T17:00:00.000Z',
        validTo: '2099-02-02T21:00:00.000Z',
        passWindow: {
          validFrom: '2099-02-02T18:00:00.000Z',
          validTo: '2099-02-02T19:00:00.000Z',
        },
      },
      status: 'programada',
    });
    expect(pass).toEqual({
      id: 'pass-1',
      orgId: 'org-1',
      buildingId: 'building-1',
      unitId: 'unit-1',
      visitId: 'visit-1',
      validFrom: '2099-02-02T18:00:00.000Z',
      validTo: '2099-02-02T19:00:00.000Z',
      usedAt: null,
      status: 'emitido',
    });
    expect(JSON.stringify({ visit, pass })).not.toMatch(
      /nonce|tokenHash|manualCodeHash|QR_SECRET/,
    );
  });

  it('conserva recurrence NULL en una visita simple', () => {
    expect(
      toVisitResponse({
        id: 'visit-simple',
        orgId: 'org-1',
        buildingId: 'building-1',
        unitId: 'unit-1',
        authorizedByPersonId: 'person-1',
        visitorName: 'Visitante',
        reason: 'Motivo',
        validFrom: occurrence.validFrom,
        validTo: occurrence.validTo,
        recurrence: null,
        status: 'programada',
      }).recurrence,
    ).toBeNull();
  });
});

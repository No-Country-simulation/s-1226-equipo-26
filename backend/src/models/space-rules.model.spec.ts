import {
  describe,
  expect,
  it,
} from 'vitest';

import {
  validateReservationLimits,
  type SpaceReservationLimits,
} from './space-rules.model.js';

describe('ED-211 Reglas de espacios', () => {
  const MINUTE_MS = 60_000;

  const now = new Date(
    '2027-01-01T12:00:00.000Z',
  );

  const rules: SpaceReservationLimits = {
    capacity: 10,
    minAdvanceMinutes: 1440,
    maxAdvanceMinutes: 43200,
    maxDurationMinutes: 120,
  };

  function reservation(
    advanceMinutes = 2880,
    durationMinutes = 60,
    guestCount = 5,
  ) {
    const startsAt = new Date(
      now.getTime() +
      advanceMinutes * MINUTE_MS,
    );

    const endsAt = new Date(
      startsAt.getTime() +
      durationMinutes * MINUTE_MS,
    );

    return {
      startsAt,
      endsAt,
      guestCount,
    };
  }

  it('acepta una reserva valida', () => {
    expect(
      validateReservationLimits(
        rules,
        reservation(),
        now,
      ),
    ).toBeNull();
  });

  it('acepta la capacidad exacta', () => {
    expect(
      validateReservationLimits(
        rules,
        reservation(2880, 60, 10),
        now,
      ),
    ).toBeNull();
  });

  it('rechaza invitados por encima de la capacidad', () => {
    expect(
      validateReservationLimits(
        rules,
        reservation(2880, 60, 11),
        now,
      ),
    ).toMatchObject({
      code: 'SPACE_CAPACITY_EXCEEDED',
    });
  });

  it('acepta la duracion maxima exacta', () => {
    expect(
      validateReservationLimits(
        rules,
        reservation(2880, 120),
        now,
      ),
    ).toBeNull();
  });

  it('rechaza una duracion excesiva', () => {
    expect(
      validateReservationLimits(
        rules,
        reservation(2880, 121),
        now,
      ),
    ).toMatchObject({
      code: 'SPACE_MAX_DURATION_EXCEEDED',
    });
  });

  it('acepta exactamente un dia de anticipacion', () => {
    expect(
      validateReservationLimits(
        rules,
        reservation(1440),
        now,
      ),
    ).toBeNull();
  });

  it('rechaza una anticipacion insuficiente', () => {
    expect(
      validateReservationLimits(
        rules,
        reservation(1439),
        now,
      ),
    ).toMatchObject({
      code: 'SPACE_MIN_ADVANCE_NOT_MET',
    });
  });

  it('acepta exactamente 30 dias de anticipacion', () => {
    expect(
      validateReservationLimits(
        rules,
        reservation(43200),
        now,
      ),
    ).toBeNull();
  });

  it('rechaza una anticipacion excesiva', () => {
    expect(
      validateReservationLimits(
        rules,
        reservation(43201),
        now,
      ),
    ).toMatchObject({
      code: 'SPACE_MAX_ADVANCE_EXCEEDED',
    });
  });

  it('permite tres horas cuando el espacio lo admite', () => {
    expect(
      validateReservationLimits(
        {
          ...rules,
          maxDurationMinutes: 180,
        },
        reservation(2880, 180),
        now,
      ),
    ).toBeNull();
  });
});

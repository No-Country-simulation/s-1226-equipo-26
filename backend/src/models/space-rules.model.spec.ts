import {
  describe,
  expect,
  it,
} from 'vitest';

import {
  validateReservationLimits,
  validateReservationWindow,
  isValidSpaceOpeningHours,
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

describe('ED-211 Franjas horarias', () => {
  const timeZone =
    'America/Argentina/Buenos_Aires';

  const rules = {
    openingMinute: 480,
    closingMinute: 1320,
  };

  function reservation(
    start: string,
    end: string,
  ) {
    return {
      startsAt: new Date(start),
      endsAt: new Date(end),
    };
  }

  it('acepta una reserva dentro de la franja', () => {
    expect(
      validateReservationWindow(
        rules,
        reservation(
          '2027-01-03T10:00:00-03:00',
          '2027-01-03T12:00:00-03:00',
        ),
        timeZone,
      ),
    ).toBeNull();
  });

  it('acepta el inicio exacto de la apertura', () => {
    expect(
      validateReservationWindow(
        rules,
        reservation(
          '2027-01-03T08:00:00-03:00',
          '2027-01-03T10:00:00-03:00',
        ),
        timeZone,
      ),
    ).toBeNull();
  });

  it('acepta el final exacto del cierre', () => {
    expect(
      validateReservationWindow(
        rules,
        reservation(
          '2027-01-03T20:00:00-03:00',
          '2027-01-03T22:00:00-03:00',
        ),
        timeZone,
      ),
    ).toBeNull();
  });

  it('rechaza una reserva antes de la apertura', () => {
    expect(
      validateReservationWindow(
        rules,
        reservation(
          '2027-01-03T07:59:59.999-03:00',
          '2027-01-03T10:00:00-03:00',
        ),
        timeZone,
      ),
    ).toMatchObject({
      code: 'SPACE_OUTSIDE_ALLOWED_HOURS',
    });
  });

  it('rechaza una reserva despues del cierre', () => {
    expect(
      validateReservationWindow(
        rules,
        reservation(
          '2027-01-03T20:00:00-03:00',
          '2027-01-03T22:00:00.001-03:00',
        ),
        timeZone,
      ),
    ).toMatchObject({
      code: 'SPACE_OUTSIDE_ALLOWED_HOURS',
    });
  });

  it('interpreta correctamente las fechas UTC', () => {
    expect(
      validateReservationWindow(
        rules,
        reservation(
          '2027-01-03T11:00:00Z',
          '2027-01-03T13:00:00Z',
        ),
        timeZone,
      ),
    ).toBeNull();
  });

  it('rechaza atravesar una franja cerrada', () => {
    expect(
      validateReservationWindow(
        rules,
        reservation(
          '2027-01-03T21:00:00-03:00',
          '2027-01-04T09:00:00-03:00',
        ),
        timeZone,
      ),
    ).toMatchObject({
      code: 'SPACE_OUTSIDE_ALLOWED_HOURS',
    });
  });

  it('acepta una franja que cruza medianoche', () => {
    expect(
      validateReservationWindow(
        {
          openingMinute: 1320,
          closingMinute: 120,
        },
        reservation(
          '2027-01-03T23:00:00-03:00',
          '2027-01-04T01:00:00-03:00',
        ),
        timeZone,
      ),
    ).toBeNull();
  });

  it('acepta una reserva iniciada despues de medianoche', () => {
    expect(
      validateReservationWindow(
        {
          openingMinute: 1320,
          closingMinute: 120,
        },
        reservation(
          '2027-01-04T00:30:00-03:00',
          '2027-01-04T02:00:00-03:00',
        ),
        timeZone,
      ),
    ).toBeNull();
  });

  it('rechaza superar el cierre nocturno', () => {
    expect(
      validateReservationWindow(
        {
          openingMinute: 1320,
          closingMinute: 120,
        },
        reservation(
          '2027-01-03T23:00:00-03:00',
          '2027-01-04T03:00:00-03:00',
        ),
        timeZone,
      ),
    ).toMatchObject({
      code: 'SPACE_OUTSIDE_ALLOWED_HOURS',
    });
  });

  it('permite cruzar medianoche en espacios de 24 horas', () => {
    expect(
      validateReservationWindow(
        {
          openingMinute: 0,
          closingMinute: 1440,
        },
        reservation(
          '2027-01-03T23:00:00-03:00',
          '2027-01-04T01:00:00-03:00',
        ),
        timeZone,
      ),
    ).toBeNull();
  });

  it('rechaza una apertura y un cierre iguales', () => {
    expect(
      isValidSpaceOpeningHours({
        openingMinute: 480,
        closingMinute: 480,
      }),
    ).toBe(false);
  });

  it('rechaza horarios fuera de rango', () => {
    expect(
      isValidSpaceOpeningHours({
        openingMinute: -1,
        closingMinute: 1441,
      }),
    ).toBe(false);
  });
});

export interface SpaceReservationLimits {
  capacity: number;
  minAdvanceMinutes: number;
  maxAdvanceMinutes: number;
  maxDurationMinutes: number;
}

export interface ReservationRuleInput {
  startsAt: Date;
  endsAt: Date;
  guestCount: number;
}

export type ReservationRuleCode =
  | 'SPACE_CAPACITY_EXCEEDED'
  | 'SPACE_MAX_DURATION_EXCEEDED'
  | 'SPACE_MIN_ADVANCE_NOT_MET'
  | 'SPACE_MAX_ADVANCE_EXCEEDED'
  | 'SPACE_OUTSIDE_ALLOWED_HOURS';

export interface ReservationRuleViolation {
  code: ReservationRuleCode;
  message: string;
}

const MINUTE_MS = 60_000;

export function validateReservationLimits(
  rules: SpaceReservationLimits,
  input: ReservationRuleInput,
  now: Date,
): ReservationRuleViolation | null {
  if (input.guestCount > rules.capacity) {
    return {
      code: 'SPACE_CAPACITY_EXCEEDED',
      message: `La capacidad maxima del espacio es de ${rules.capacity} personas`,
    };
  }

  const durationMs =
    input.endsAt.getTime() -
    input.startsAt.getTime();

  if (
    durationMs >
    rules.maxDurationMinutes * MINUTE_MS
  ) {
    return {
      code: 'SPACE_MAX_DURATION_EXCEEDED',
      message: `La duracion maxima es de ${rules.maxDurationMinutes} minutos`,
    };
  }

  const advanceMs =
    input.startsAt.getTime() -
    now.getTime();

  if (
    advanceMs <
    rules.minAdvanceMinutes * MINUTE_MS
  ) {
    return {
      code: 'SPACE_MIN_ADVANCE_NOT_MET',
      message: `La reserva requiere una anticipacion minima de ${rules.minAdvanceMinutes} minutos`,
    };
  }

  if (
    advanceMs >
    rules.maxAdvanceMinutes * MINUTE_MS
  ) {
    return {
      code: 'SPACE_MAX_ADVANCE_EXCEEDED',
      message: `La anticipacion maxima es de ${rules.maxAdvanceMinutes} minutos`,
    };
  }

  return null;
}

export interface SpaceOpeningHours {
  openingMinute: number;
  closingMinute: number;
}

const DAY_MS = 24 * 60 * MINUTE_MS;

export function isValidSpaceOpeningHours(
  rules: SpaceOpeningHours,
): boolean {
  return (
    Number.isInteger(rules.openingMinute) &&
    Number.isInteger(rules.closingMinute) &&
    rules.openingMinute >= 0 &&
    rules.openingMinute < 1440 &&
    rules.closingMinute > 0 &&
    rules.closingMinute <= 1440 &&
    rules.openingMinute !== rules.closingMinute
  );
}

function formatMinute(value: number): string {
  const hours = Math.floor(value / 60);
  const minutes = value % 60;

  return (
    String(hours).padStart(2, '0') +
    ':' +
    String(minutes).padStart(2, '0')
  );
}

function localWallClockMs(
  date: Date,
  formatter: Intl.DateTimeFormat,
): number {
  const parts = formatter.formatToParts(date);

  const part = (
    type: Intl.DateTimeFormatPart['type'],
  ): number => {
    return Number(
      parts.find((item) => item.type === type)
        ?.value,
    );
  };

  return Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
    part('second'),
    date.getUTCMilliseconds(),
  );
}

export function validateReservationWindow(
  rules: SpaceOpeningHours,
  input: Pick<
    ReservationRuleInput,
    'startsAt' | 'endsAt'
  >,
  timeZone: string,
): ReservationRuleViolation | null {
  if (!isValidSpaceOpeningHours(rules)) {
    throw new Error(
      'Configuracion de horarios invalida',
    );
  }

  const { openingMinute, closingMinute } = rules;

  // Espacio disponible durante las 24 horas.
  if (
    openingMinute === 0 &&
    closingMinute === 1440
  ) {
    return null;
  }

  const formatter = new Intl.DateTimeFormat(
    'en-CA',
    {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    },
  );

  const start = localWallClockMs(
    input.startsAt,
    formatter,
  );

  const end = localWallClockMs(
    input.endsAt,
    formatter,
  );

  const startDay =
    Math.floor(start / DAY_MS) * DAY_MS;

  const overnight =
    closingMinute < openingMinute;

  const fitsWindow = (day: number): boolean => {
    const opensAt =
      day + openingMinute * MINUTE_MS;

    const closesAt =
      day +
      closingMinute * MINUTE_MS +
      (overnight ? DAY_MS : 0);

    return (
      start >= opensAt &&
      end <= closesAt
    );
  };

  if (
    fitsWindow(startDay) ||
    (overnight &&
      fitsWindow(startDay - DAY_MS))
  ) {
    return null;
  }

  return {
    code: 'SPACE_OUTSIDE_ALLOWED_HOURS',
    message:
      'La reserva debe estar dentro de la franja ' +
      `${formatMinute(openingMinute)} a ` +
      `${formatMinute(closingMinute)}` +
      (overnight ? ' del dia siguiente' : ''),
  };
}

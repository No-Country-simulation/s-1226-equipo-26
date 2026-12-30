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
  | 'SPACE_MAX_ADVANCE_EXCEEDED';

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

import { BadRequestException } from '@nestjs/common';

import { ReservationStatus } from '../generated/prisma/enums.js';

export const reservationStatuses = {
  confirmada: ReservationStatus.CONFIRMED,
  cancelada: ReservationStatus.CANCELLED,
  completada: ReservationStatus.COMPLETED,
} as const;

export interface ReservationCreateInput {
  spaceId: string;
  unitId: string;
  startsAt: Date;
  endsAt: Date;
  guestCount: number;
}

export interface ReservationPagination {
  page: number;
  pageSize: number;
  skip: number;
}

export interface SpaceFilters extends ReservationPagination {
  buildingId?: string;
}

export interface ReservationFilters extends SpaceFilters {
  unitId?: string;
  spaceId?: string;
  status?: ReservationStatus;
  from?: Date;
  to?: Date;
}

export interface AvailabilityInput {
  from: Date;
  to: Date;
}

function readObject(
  value: unknown,
  allowed: readonly string[],
): Record<string, unknown> {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    throw new BadRequestException(
      'Se esperaba un objeto',
    );
  }

  const data = value as Record<string, unknown>;

  for (const key of Object.keys(data)) {
    if (!allowed.includes(key)) {
      throw new BadRequestException(
        `Campo no permitido: ${key}`,
      );
    }
  }

  return data;
}

export function readReservationUuid(
  value: unknown,
  field: string,
): string {
  if (
    typeof value !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  ) {
    throw new BadRequestException(
      `${field} debe ser un UUID valido`,
    );
  }

  return value.toLowerCase();
}

function readOptionalUuid(
  value: unknown,
  field: string,
): string | undefined {
  return value === undefined
    ? undefined
    : readReservationUuid(value, field);
}

function readDate(
  value: unknown,
  field: string,
): Date {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  ) {
    throw new BadRequestException(
      `${field} debe ser una fecha ISO 8601 con zona horaria`,
    );
  }

  const date = new Date(value);

  const calendarDate = new Date(
    `${value.slice(0, 10)}T00:00:00Z`,
  );

  if (
    !Number.isFinite(date.getTime()) ||
    !Number.isFinite(calendarDate.getTime()) ||
    calendarDate.toISOString().slice(0, 10) !==
      value.slice(0, 10)
  ) {
    throw new BadRequestException(
      `${field} contiene una fecha invalida`,
    );
  }

  return date;
}

function readPositiveInteger(
  value: unknown,
  field: string,
  defaultValue: number,
): number {
  if (value === undefined) {
    return defaultValue;
  }

  if (
    typeof value !== 'string' ||
    !/^[1-9][0-9]*$/.test(value) ||
    !Number.isSafeInteger(Number(value))
  ) {
    throw new BadRequestException(
      `${field} debe ser un entero positivo`,
    );
  }

  return Number(value);
}

function readPagination(
  data: Record<string, unknown>,
): ReservationPagination {
  const page = readPositiveInteger(
    data.page,
    'page',
    1,
  );

  const pageSize = readPositiveInteger(
    data.pageSize,
    'pageSize',
    20,
  );

  const skip = (page - 1) * pageSize;

  if (pageSize > 100 || skip > 2147483647) {
    throw new BadRequestException(
      'Paginacion fuera de rango',
    );
  }

  return { page, pageSize, skip };
}

export function parseSpaceFilters(
  value: unknown,
): SpaceFilters {
  const data = readObject(value, [
    'buildingId',
    'page',
    'pageSize',
  ]);

  return {
    ...readPagination(data),
    buildingId: readOptionalUuid(
      data.buildingId,
      'buildingId',
    ),
  };
}

export function parseReservationFilters(
  value: unknown,
): ReservationFilters {
  const data = readObject(value, [
    'buildingId',
    'unitId',
    'spaceId',
    'status',
    'from',
    'to',
    'page',
    'pageSize',
  ]);

  let status: ReservationStatus | undefined;

  if (data.status !== undefined) {
    if (
      data.status !== 'confirmada' &&
      data.status !== 'cancelada' &&
      data.status !== 'completada'
    ) {
      throw new BadRequestException(
        'Estado de reserva invalido',
      );
    }

    status = reservationStatuses[data.status];
  }

  const from = data.from === undefined
    ? undefined
    : readDate(data.from, 'from');

  const to = data.to === undefined
    ? undefined
    : readDate(data.to, 'to');

  if (
    (from === undefined) !== (to === undefined) ||
    (from && to && to <= from)
  ) {
    throw new BadRequestException(
      'Intervalo de consulta invalido',
    );
  }

  return {
    ...readPagination(data),
    buildingId: readOptionalUuid(
      data.buildingId,
      'buildingId',
    ),
    unitId: readOptionalUuid(
      data.unitId,
      'unitId',
    ),
    spaceId: readOptionalUuid(
      data.spaceId,
      'spaceId',
    ),
    status,
    from,
    to,
  };
}

export function parseAvailability(
  value: unknown,
): AvailabilityInput {
  const data = readObject(value, ['from', 'to']);

  const from = readDate(data.from, 'from');
  const to = readDate(data.to, 'to');

  const maxRange = 62 * 24 * 60 * 60 * 1000;

  if (
    to <= from ||
    to.getTime() - from.getTime() > maxRange
  ) {
    throw new BadRequestException(
      'Intervalo de disponibilidad invalido',
    );
  }

  return { from, to };
}

export function parseReservationCreate(
  value: unknown,
): ReservationCreateInput {
  const data = readObject(value, [
    'spaceId',
    'unitId',
    'startsAt',
    'endsAt',
    'guestCount',
  ]);

  const startsAt = readDate(
    data.startsAt,
    'startsAt',
  );

  const endsAt = readDate(
    data.endsAt,
    'endsAt',
  );

  if (endsAt <= startsAt) {
    throw new BadRequestException(
      'El fin debe ser posterior al inicio',
    );
  }

  if (
    typeof data.guestCount !== 'number' ||
    !Number.isInteger(data.guestCount) ||
    data.guestCount <= 0 ||
    data.guestCount > 2147483647
  ) {
    throw new BadRequestException(
      'guestCount debe ser un entero positivo',
    );
  }

  return {
    spaceId: readReservationUuid(
      data.spaceId,
      'spaceId',
    ),
    unitId: readReservationUuid(
      data.unitId,
      'unitId',
    ),
    startsAt,
    endsAt,
    guestCount: data.guestCount,
  };
}

export function validateCancellationBody(
  value: unknown,
): void {
  if (value !== undefined) {
    readObject(value, []);
  }
}

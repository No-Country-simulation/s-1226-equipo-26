import { BadRequestException } from '@nestjs/common';

import {
  readObject,
  readUuid,
  readPagination,
} from './core-validation.model.js';

export interface StaffCreateInput {
  buildingId: string;
  personId: string;
  position: string;
}

export interface StaffUpdateInput {
  position?: string;
  isActive?: boolean;
}

export interface ShiftCreateInput {
  startsAt: Date;
  endsAt: Date;
}

export interface ShiftUpdateInput {
  startsAt?: Date;
  endsAt?: Date;
}

function readPosition(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.trim().length === 0
  ) {
    throw new BadRequestException(
      'position debe ser un texto no vacío',
    );
  }

  return value.trim();
}

function readDateTime(
  value: unknown,
  field: string,
): Date {
  if (typeof value !== 'string') {
    throw new BadRequestException(
      `${field} debe ser una fecha válida`,
    );
  }

  const pattern =
    /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

  if (!pattern.test(value)) {
    throw new BadRequestException(
      `${field} debe incluir fecha, hora y zona horaria`,
    );
  }

  const day = value.slice(0, 10);
  const calendarDate = new Date(`${day}T00:00:00Z`);
  const result = new Date(value);

  if (
    day.startsWith('0000') ||
    !Number.isFinite(calendarDate.getTime()) ||
    calendarDate.toISOString().slice(0, 10) !== day ||
    !Number.isFinite(result.getTime())
  ) {
    throw new BadRequestException(
      `${field} debe ser una fecha válida`,
    );
  }

  return result;
}

export function validateShiftInterval(
  startsAt: Date,
  endsAt: Date,
): void {
  if (endsAt.getTime() <= startsAt.getTime()) {
    throw new BadRequestException(
      'endsAt debe ser posterior a startsAt',
    );
  }
}

export function parseStaffList(value: unknown) {
  const data = readObject(value, [
    'page',
    'pageSize',
    'q',
    'buildingId',
  ]);

  return {
    ...readPagination({
      page: data.page,
      pageSize: data.pageSize,
      q: data.q,
    }),

    buildingId:
      data.buildingId === undefined
        ? undefined
        : readUuid(data.buildingId, 'buildingId'),
  };
}

export function parseStaffCreate(
  value: unknown,
): StaffCreateInput {
  const data = readObject(value, [
    'buildingId',
    'personId',
    'position',
  ]);

  return {
    buildingId: readUuid(
      data.buildingId,
      'buildingId',
    ),

    personId: readUuid(
      data.personId,
      'personId',
    ),

    position: readPosition(data.position),
  };
}

export function parseStaffUpdate(
  value: unknown,
): StaffUpdateInput {
  const data = readObject(value, [
    'position',
    'isActive',
  ]);

  const result: StaffUpdateInput = {};

  if (data.position !== undefined) {
    result.position = readPosition(data.position);
  }

  if (data.isActive !== undefined) {
    if (typeof data.isActive !== 'boolean') {
      throw new BadRequestException(
        'isActive debe ser booleano',
      );
    }

    result.isActive = data.isActive;
  }

  if (Object.keys(result).length === 0) {
    throw new BadRequestException(
      'Debe indicar al menos un campo para modificar',
    );
  }

  return result;
}

export function parseShiftList(value: unknown) {
  const data = readObject(value, [
    'page',
    'pageSize',
  ]);

  return readPagination(data);
}

export function parseShiftCreate(
  value: unknown,
): ShiftCreateInput {
  const data = readObject(value, [
    'startsAt',
    'endsAt',
  ]);

  const startsAt = readDateTime(
    data.startsAt,
    'startsAt',
  );

  const endsAt = readDateTime(
    data.endsAt,
    'endsAt',
  );

  validateShiftInterval(startsAt, endsAt);

  return {
    startsAt,
    endsAt,
  };
}

export function parseShiftUpdate(
  value: unknown,
): ShiftUpdateInput {
  const data = readObject(value, [
    'startsAt',
    'endsAt',
  ]);

  const result: ShiftUpdateInput = {};

  if (data.startsAt !== undefined) {
    result.startsAt = readDateTime(
      data.startsAt,
      'startsAt',
    );
  }

  if (data.endsAt !== undefined) {
    result.endsAt = readDateTime(
      data.endsAt,
      'endsAt',
    );
  }

  if (Object.keys(result).length === 0) {
    throw new BadRequestException(
      'Debe indicar al menos un campo para modificar',
    );
  }

  return result;
}

import { BadRequestException } from '@nestjs/common';

import {
  readObject,
  readPagination,
  readText,
  readUuid,
  type Pagination,
} from './core-validation.model.js';

export interface PersonCreateInput {
  fullName: string;
  email: string | null;
  phone: string | null;
}

export interface PersonUpdateInput {
  fullName?: string;
  email?: string | null;
  phone?: string | null;
  isActive?: boolean;
}

export interface PersonFilters extends Pagination {
  buildingId?: string;
}

function readNullableText(
  value: unknown,
  field: string,
): string | null {
  if (value === null) {
    return null;
  }

  return readText(value, field);
}

function readEmail(
  value: unknown,
): string | null {
  const email = readNullableText(
    value,
    'email',
  );

  if (
    email !== null &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    throw new BadRequestException(
      'email no es valido',
    );
  }

  return email;
}

export function parsePersonFilters(
  value: unknown,
): PersonFilters {
  const data = readObject(value, [
    'page',
    'pageSize',
    'q',
    'buildingId',
  ]);

  const { buildingId, ...pagination } = data;

  return {
    ...readPagination(pagination),

    buildingId:
      buildingId === undefined
        ? undefined
        : readUuid(buildingId, 'buildingId'),
  };
}

export function parsePersonCreate(
  value: unknown,
): PersonCreateInput {
  const data = readObject(value, [
    'fullName',
    'email',
    'phone',
  ]);

  return {
    fullName: readText(
      data.fullName,
      'fullName',
    ),

    email:
      data.email === undefined
        ? null
        : readEmail(data.email),

    phone:
      data.phone === undefined
        ? null
        : readNullableText(data.phone, 'phone'),
  };
}

export function parsePersonUpdate(
  value: unknown,
): PersonUpdateInput {
  const data = readObject(value, [
    'fullName',
    'email',
    'phone',
    'isActive',
  ]);

  const result: PersonUpdateInput = {};

  if (data.fullName !== undefined) {
    result.fullName = readText(
      data.fullName,
      'fullName',
    );
  }

  if (data.email !== undefined) {
    result.email = readEmail(data.email);
  }

  if (data.phone !== undefined) {
    result.phone = readNullableText(
      data.phone,
      'phone',
    );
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
      'No hay campos para actualizar',
    );
  }

  return result;
}

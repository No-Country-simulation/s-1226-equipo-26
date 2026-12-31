import { BadRequestException } from '@nestjs/common';

import {
  readObject,
  readPagination,
  readUuid,
  type Pagination,
} from './core-validation.model.js';

export type MembershipRoleValue =
  | 'owner'
  | 'tenant';

export interface MembershipCreateInput {
  personId: string;
  role: MembershipRoleValue;
  validFrom: Date;
  validTo: Date | null;
}

export interface MembershipUpdateInput {
  validFrom?: Date;
  validTo?: Date | null;
}

export function readDateOnly(
  value: unknown,
  field: string,
): Date {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value.startsWith('0000-')
  ) {
    throw new BadRequestException(
      `${field} debe tener formato YYYY-MM-DD`,
    );
  }

  const date = new Date(
    `${value}T00:00:00.000Z`,
  );

  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new BadRequestException(
      `${field} no es una fecha valida`,
    );
  }

  return date;
}

export function formatDateOnly(
  value: Date,
): string {
  return value.toISOString().slice(0, 10);
}

export function parseMembershipCreate(
  value: unknown,
): MembershipCreateInput {
  const data = readObject(value, [
    'personId',
    'role',
    'validFrom',
    'validTo',
  ]);

  if (
    data.role !== 'owner' &&
    data.role !== 'tenant'
  ) {
    throw new BadRequestException(
      'role debe ser owner o tenant',
    );
  }

  const validFrom = readDateOnly(
    data.validFrom,
    'validFrom',
  );

  const validTo =
    data.validTo === undefined ||
    data.validTo === null
      ? null
      : readDateOnly(data.validTo, 'validTo');

  if (
    validTo !== null &&
    validTo <= validFrom
  ) {
    throw new BadRequestException(
      'validTo debe ser posterior a validFrom',
    );
  }

  return {
    personId: readUuid(
      data.personId,
      'personId',
    ),
    role: data.role,
    validFrom,
    validTo,
  };
}

export function parseMembershipUpdate(
  value: unknown,
): MembershipUpdateInput {
  const data = readObject(value, [
    'validFrom',
    'validTo',
  ]);

  if (data.validFrom === undefined && data.validTo === undefined) {
    throw new BadRequestException('Indica validFrom o validTo');
  }

  return {
    ...(data.validFrom !== undefined ? { validFrom: readDateOnly(data.validFrom, 'validFrom') } : {}),
    ...(data.validTo !== undefined ? { validTo: data.validTo === null ? null : readDateOnly(data.validTo, 'validTo') } : {}),
  };
}

export function parseMembershipPagination(
  value: unknown,
): Pagination {
  return readPagination(
    readObject(value, [
      'page',
      'pageSize',
    ]),
  );
}

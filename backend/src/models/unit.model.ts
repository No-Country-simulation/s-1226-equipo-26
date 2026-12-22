import { BadRequestException } from '@nestjs/common';

import {
  readObject,
  readPagination,
  readText,
  readUuid,
  type Pagination,
} from './core-validation.model.js';

export interface UnitResponse {
  id: string;
  orgId: string;
  buildingId: string;
  towerId: string | null;
  code: string;
  isActive: boolean;
}

export interface UnitCreateInput {
  buildingId: string;
  towerId: string | null;
  code: string;
}

export interface UnitUpdateInput {
  code?: string;
  isActive?: boolean;
}

export interface UnitFilters extends Pagination {
  buildingId?: string;
}

export function parseUnitFilters(
  value: unknown,
): UnitFilters {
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

export function parseUnitCreate(
  value: unknown,
): UnitCreateInput {
  const data = readObject(value, [
    'buildingId',
    'towerId',
    'code',
  ]);

  return {
    buildingId: readUuid(
      data.buildingId,
      'buildingId',
    ),

    towerId:
      data.towerId === undefined ||
      data.towerId === null
        ? null
        : readUuid(data.towerId, 'towerId'),

    code: readText(data.code, 'code'),
  };
}

export function parseUnitUpdate(
  value: unknown,
): UnitUpdateInput {
  const data = readObject(value, [
    'code',
    'isActive',
  ]);

  const result: UnitUpdateInput = {};

  if (data.code !== undefined) {
    result.code = readText(data.code, 'code');
  }

  if (data.isActive !== undefined) {
    if (typeof data.isActive !== 'boolean') {
      throw new BadRequestException(
        'isActive debe ser booleano',
      );
    }

    result.isActive = data.isActive;
  }

  if (
    result.code === undefined &&
    result.isActive === undefined
  ) {
    throw new BadRequestException(
      'No hay campos para actualizar',
    );
  }

  return result;
}

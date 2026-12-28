import { BadRequestException } from '@nestjs/common';

import {
  readObject,
  readText,
} from './core-validation.model.js';

export interface BuildingResponse {
  id: string;
  orgId: string;
  name: string;
  address: string;
  isActive: boolean;
}

export interface TowerResponse {
  id: string;
  buildingId: string;
  name: string;
  isActive: boolean;
}

export interface BuildingCreateInput {
  name: string;
  address: string;
  towers: string[];
}

export interface BuildingUpdateInput {
  name?: string;
  address?: string;
}

export function parseBuildingCreate(
  value: unknown,
): BuildingCreateInput {
  const data = readObject(
    value,
    ['name', 'address', 'towers'],
  );

  let towers: string[] = [];

  if (data.towers !== undefined) {
    if (!Array.isArray(data.towers)) {
      throw new BadRequestException(
        'towers debe ser un arreglo',
      );
    }

    towers = data.towers.map(
      (name: unknown) => readText(name, 'tower'),
    );
  }

  return {
    name: readText(data.name, 'name'),
    address: readText(data.address, 'address'),
    towers,
  };
}

export function parseBuildingUpdate(
  value: unknown,
): BuildingUpdateInput {
  const data = readObject(
    value,
    ['name', 'address'],
  );

  const result: BuildingUpdateInput = {};

  if (data.name !== undefined) {
    result.name = readText(data.name, 'name');
  }

  if (data.address !== undefined) {
    result.address = readText(
      data.address,
      'address',
    );
  }

  if (
    result.name === undefined &&
    result.address === undefined
  ) {
    throw new BadRequestException(
      'No hay campos para actualizar',
    );
  }

  return result;
}

export function parseTowerCreate(
  value: unknown,
): { name: string } {
  const data = readObject(value, ['name']);

  return {
    name: readText(data.name, 'name'),
  };
}

import { BadRequestException } from '@nestjs/common';

export function readObject(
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

export function readText(
  value: unknown,
  field: string,
): string {
  if (
    typeof value !== 'string' ||
    value.trim().length === 0
  ) {
    throw new BadRequestException(
      `${field} debe ser un texto no vacio`,
    );
  }

  return value.trim();
}

export function readUuid(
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
    !/^[1-9][0-9]*$/.test(value)
  ) {
    throw new BadRequestException(
      `${field} debe ser un entero positivo`,
    );
  }

  const result = Number(value);

  if (!Number.isSafeInteger(result)) {
    throw new BadRequestException(
      `${field} fuera de rango`,
    );
  }

  return result;
}

export interface Pagination {
  page: number;
  pageSize: number;
  skip: number;
  q?: string;
}

export function readPagination(
  value: unknown,
): Pagination {
  const data = readObject(
    value,
    ['page', 'pageSize', 'q'],
  );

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

  if (pageSize > 100) {
    throw new BadRequestException(
      'pageSize no puede superar 100',
    );
  }

  const skip = (page - 1) * pageSize;

  if (skip > 2147483647) {
    throw new BadRequestException(
      'Paginacion fuera de rango',
    );
  }

  const q =
    data.q === undefined
      ? undefined
      : readText(data.q, 'q');

  return {
    page,
    pageSize,
    skip,
    q,
  };
}

import {
  BadRequestException,
  ConflictException,
} from '@nestjs/common';

import {
  readObject,
  readText,
  readUuid,
} from './core-validation.model.js';

// Catálogos del contrato HTTP (valores reales del enum en PostgreSQL).
export const TICKET_TYPES = [
  'incidente',
  'mantenimiento',
  'solicitud',
] as const;
export type TicketTypeName = (typeof TICKET_TYPES)[number];

export const TICKET_PRIORITIES = [
  'baja',
  'media',
  'alta',
] as const;
export type TicketPriorityName =
  (typeof TICKET_PRIORITIES)[number];

export const TICKET_STATUSES = [
  'abierto',
  'en_curso',
  'resuelto',
] as const;
export type TicketStatusName =
  (typeof TICKET_STATUSES)[number];

export type SlaState =
  | 'en_plazo'
  | 'vencido'
  | 'resuelto_en_plazo'
  | 'resuelto_fuera_de_plazo';

export interface TicketCreateInput {
  type: TicketTypeName;
  priority: TicketPriorityName;
  title: string;
  description: string;
  buildingId?: string;
  unitId?: string;
}

export interface TicketFilters {
  buildingId?: string;
  unitId?: string;
  type?: TicketTypeName;
  status?: TicketStatusName;
  priority?: TicketPriorityName;
  assignedToPersonId?: string;
  page: number;
  pageSize: number;
  skip: number;
}

// RN-28: plazo en horas según prioridad.
const SLA_HOURS: Record<TicketPriorityName, number> = {
  alta: 24,
  media: 72,
  baja: 120,
};

// RN-27: matriz de transiciones válidas (3×3; el resto se rechaza).
const VALID_TRANSITIONS: Record<
  TicketStatusName,
  readonly TicketStatusName[]
> = {
  abierto: ['en_curso', 'resuelto'],
  en_curso: ['resuelto'],
  resuelto: ['en_curso'],
};

function readCatalog<T extends string>(
  value: unknown,
  field: string,
  allowed: readonly T[],
): T {
  if (
    typeof value !== 'string' ||
    !allowed.includes(value as T)
  ) {
    throw new BadRequestException(
      `${field} debe ser uno de: ${allowed.join(', ')}`,
    );
  }

  return value as T;
}

function readOptionalUuid(
  value: unknown,
  field: string,
): string | undefined {
  return value === undefined
    ? undefined
    : readUuid(value, field);
}

function readOptionalCatalog<T extends string>(
  value: unknown,
  field: string,
  allowed: readonly T[],
): T | undefined {
  return value === undefined
    ? undefined
    : readCatalog(value, field, allowed);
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

export function parseTicketCreate(
  value: unknown,
): TicketCreateInput {
  const data = readObject(value, [
    'type',
    'priority',
    'title',
    'description',
    'buildingId',
    'unitId',
  ]);

  const unitId = readOptionalUuid(data.unitId, 'unitId');
  const buildingId = readOptionalUuid(
    data.buildingId,
    'buildingId',
  );

  // Plan §4.2: sin unidad (área común) el edificio es obligatorio.
  if (unitId === undefined && buildingId === undefined) {
    throw new BadRequestException(
      'buildingId es obligatorio cuando no se indica unitId',
    );
  }

  return {
    type: readCatalog(data.type, 'type', TICKET_TYPES),
    priority: readCatalog(
      data.priority,
      'priority',
      TICKET_PRIORITIES,
    ),
    title: readText(data.title, 'title'),
    description: readText(
      data.description,
      'description',
    ),
    buildingId,
    unitId,
  };
}

export function parseTicketFilters(
  value: unknown,
): TicketFilters {
  const data = readObject(value, [
    'buildingId',
    'unitId',
    'type',
    'status',
    'priority',
    'assignedToPersonId',
    'page',
    'pageSize',
  ]);

  const page = readPositiveInteger(data.page, 'page', 1);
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

  return {
    buildingId: readOptionalUuid(
      data.buildingId,
      'buildingId',
    ),
    unitId: readOptionalUuid(data.unitId, 'unitId'),
    type: readOptionalCatalog(
      data.type,
      'type',
      TICKET_TYPES,
    ),
    status: readOptionalCatalog(
      data.status,
      'status',
      TICKET_STATUSES,
    ),
    priority: readOptionalCatalog(
      data.priority,
      'priority',
      TICKET_PRIORITIES,
    ),
    assignedToPersonId: readOptionalUuid(
      data.assignedToPersonId,
      'assignedToPersonId',
    ),
    page,
    pageSize,
    skip,
  };
}

export function parseTicketAssign(value: unknown): {
  assignedToPersonId: string;
} {
  const data = readObject(value, ['assignedToPersonId']);

  // null o faltante: la desasignación no existe en el MVP (R-TIC-05).
  return {
    assignedToPersonId: readUuid(
      data.assignedToPersonId,
      'assignedToPersonId',
    ),
  };
}

export function parseTicketStatus(value: unknown): {
  status: TicketStatusName;
} {
  const data = readObject(value, ['status']);

  return {
    status: readCatalog(
      data.status,
      'status',
      TICKET_STATUSES,
    ),
  };
}

export function parseTicketComment(value: unknown): {
  content: string;
} {
  const data = readObject(value, ['content']);

  return {
    content: readText(data.content, 'content'),
  };
}

// R-TIC-10: 400 si algún valor está fuera de catálogo;
// 409 si ambos son válidos pero la transición está prohibida (RN-27),
// incluido pasar al mismo estado.
export function assertTicketTransition(
  from: string,
  to: string,
): void {
  if (
    !TICKET_STATUSES.includes(from as TicketStatusName) ||
    !TICKET_STATUSES.includes(to as TicketStatusName)
  ) {
    throw new BadRequestException(
      `Transicion de ticket fuera de catalogo: ${from} -> ${to}`,
    );
  }

  const allowed =
    VALID_TRANSITIONS[from as TicketStatusName];

  if (!allowed.includes(to as TicketStatusName)) {
    throw new ConflictException(
      `Transicion de ticket no permitida: ${from} -> ${to}`,
    );
  }
}

// RN-28: el plazo se calcula desde el instante dado (creación o reapertura).
export function computeSlaDueAt(
  priority: TicketPriorityName,
  from: Date,
): Date {
  return new Date(
    from.getTime() + SLA_HOURS[priority] * 3_600_000,
  );
}

// R-TIC-07: estado derivado en lectura, sin persistir. Con estado
// `resuelto` se evalúa contra resolvedAt (SLA detenido) y se ignora now;
// en el instante exacto del vencimiento sigue en plazo.
export function deriveSlaState(input: {
  status: TicketStatusName;
  slaDueAt: Date | null;
  resolvedAt: Date | null;
  now: Date;
}): SlaState | null {
  if (input.slaDueAt === null) {
    return null;
  }

  if (input.status === 'resuelto') {
    const resolvedAt = input.resolvedAt ?? input.now;

    return resolvedAt.getTime() > input.slaDueAt.getTime()
      ? 'resuelto_fuera_de_plazo'
      : 'resuelto_en_plazo';
  }

  return input.now.getTime() > input.slaDueAt.getTime()
    ? 'vencido'
    : 'en_plazo';
}

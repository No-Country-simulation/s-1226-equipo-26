import { BadRequestException } from '@nestjs/common';

/**
 * Máximo de ocurrencias de una visita recurrente por solicitud (plan §5.1 / UC-07).
 * Es una constante de contrato, no una variable de entorno.
 */
export const MAX_OCCURRENCES = 31;

export interface PassWindow {
  validFrom: Date;
  validTo: Date;
}

export interface VisitOccurrence {
  validFrom: Date;
  validTo: Date;
  passWindow: PassWindow;
}

/**
 * Entrada validada y normalizada de `VisitCreate` (oneOf).
 * `kind` discrimina la variante; la simple trae una única ocurrencia y la
 * recurrente una por fecha. En ambas, `passWindow` ya es la ventana efectiva.
 */
export type ParsedVisitCreate =
  | {
      kind: 'simple';
      unitId: string;
      visitorName: string;
      reason: string;
      occurrences: VisitOccurrence[];
    }
  | {
      kind: 'recurrente';
      unitId: string;
      visitorName: string;
      reason: string;
      occurrences: VisitOccurrence[];
    };

/** Rechazo de frontera: 400 cuyo message abre con la ruta del campo afectado. */
function reject(path: string, detail: string): never {
  throw new BadRequestException(`${path}: ${detail}`);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Misma regex UUID de auth.controller.parseBuildingId.
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Se exige hora y offset explícito (Z o ±hh:mm): el contrato son instantes, no fechas locales sin zona.
const ISO_INSTANT_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

function parseInstant(value: unknown, path: string): Date {
  if (typeof value !== 'string' || !ISO_INSTANT_RE.test(value)) {
    reject(
      path,
      'debe ser un string ISO 8601 con hora y offset (ej. "2026-12-20T14:00:00-03:00" o "Z")',
    );
  }
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) {
    reject(path, 'debe ser una fecha ISO 8601 válida');
  }
  return instant;
}

function parsePassWindow(
  raw: unknown,
  path: string,
  visitFrom: Date,
  visitTo: Date,
): PassWindow {
  if (raw === undefined) {
    return { validFrom: visitFrom, validTo: visitTo };
  }
  if (!isObject(raw)) {
    reject(path, 'debe ser un objeto con validFrom y/o validTo');
  }
  const data = raw;
  const validFrom =
    data.validFrom === undefined
      ? visitFrom
      : parseInstant(data.validFrom, `${path}.validFrom`);
  const validTo =
    data.validTo === undefined
      ? visitTo
      : parseInstant(data.validTo, `${path}.validTo`);

  // RN-12: la ventana efectiva no se recorta; si excede la de la visita se rechaza.
  if (validFrom.getTime() < visitFrom.getTime()) {
    reject(`${path}.validFrom`, 'queda fuera de la ventana de la visita');
  }
  if (validTo.getTime() > visitTo.getTime()) {
    reject(`${path}.validTo`, 'queda fuera de la ventana de la visita');
  }
  if (validTo.getTime() <= validFrom.getTime()) {
    // La ruta señala el límite que el cliente proveyó: si omitió validTo, el proveído es validFrom.
    reject(
      data.validTo === undefined ? `${path}.validFrom` : `${path}.validTo`,
      'la ventana del pase queda invertida (validTo debe ser posterior a validFrom)',
    );
  }
  return { validFrom, validTo };
}

function route(prefix: string, field: string): string {
  return prefix === '' ? field : `${prefix}.${field}`;
}

function parseOccurrence(raw: unknown, prefix: string, now: Date): VisitOccurrence {
  if (!isObject(raw)) {
    // En la variante simple `raw` es el cuerpo, ya validado como objeto en parseVisitCreate;
    // en la recurrente el prefijo siempre es recurrence.occurrences[i]. No hay fallback posible.
    reject(prefix, 'debe ser un objeto con validFrom y validTo');
  }
  const data = raw;
  const validFrom = parseInstant(data.validFrom, route(prefix, 'validFrom'));
  const validTo = parseInstant(data.validTo, route(prefix, 'validTo'));

  if (validTo.getTime() <= validFrom.getTime()) {
    reject(route(prefix, 'validTo'), 'debe ser posterior a validFrom');
  }
  // RN-09 / UC-07: el instante igual o pasado se rechaza; la frontera es estricta.
  if (validFrom.getTime() <= now.getTime()) {
    reject(route(prefix, 'validFrom'), 'debe ser posterior al instante de creación (now)');
  }

  return {
    validFrom,
    validTo,
    passWindow: parsePassWindow(
      data.passWindow,
      route(prefix, 'passWindow'),
      validFrom,
      validTo,
    ),
  };
}

function parseOccurrences(recurrence: unknown, now: Date): VisitOccurrence[] {
  if (!isObject(recurrence)) {
    reject('recurrence', 'debe ser un objeto con occurrences');
  }
  const { occurrences } = recurrence;
  if (!Array.isArray(occurrences) || occurrences.length === 0) {
    reject(
      'recurrence.occurrences',
      `debe ser un array de entre 1 y ${MAX_OCCURRENCES} ocurrencias`,
    );
  }
  if (occurrences.length > MAX_OCCURRENCES) {
    reject(
      'recurrence.occurrences',
      `supera el máximo de ${MAX_OCCURRENCES} ocurrencias por solicitud`,
    );
  }
  return occurrences.map((raw, index) =>
    parseOccurrence(raw, `recurrence.occurrences[${index}]`, now),
  );
}

export function parseVisitCreate(body: unknown, now: Date): ParsedVisitCreate {
  if (!isObject(body)) {
    throw new BadRequestException('El cuerpo debe ser un objeto');
  }

  const { unitId, visitorName, reason } = body;
  if (typeof unitId !== 'string' || !UUID_RE.test(unitId)) {
    reject('unitId', 'debe ser un UUID válido');
  }
  if (typeof visitorName !== 'string' || visitorName.trim() === '') {
    reject('visitorName', 'debe ser un string no vacío');
  }
  if (typeof reason !== 'string' || reason.trim() === '') {
    reject('reason', 'debe ser un string no vacío');
  }

  const base = { unitId: unitId.toLowerCase(), visitorName, reason };

  // oneOf: la presencia de `recurrence` discrimina la variante; las propiedades extra se ignoran.
  if (body.recurrence !== undefined) {
    return {
      kind: 'recurrente',
      ...base,
      occurrences: parseOccurrences(body.recurrence, now),
    };
  }
  return {
    kind: 'simple',
    ...base,
    occurrences: [parseOccurrence(body, '', now)],
  };
}

export interface PageQuery {
  page: number;
  pageSize: number;
}

export interface VisitListQuery extends PageQuery {
  unitId?: string;
}

const MAX_PAGE_SIZE = 100;

export function parseUuidParam(value: unknown, path: string): string {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    reject(path, 'debe ser un UUID válido');
  }
  return value.toLowerCase();
}

function parsePageValue(
  value: unknown,
  path: string,
  fallback: number,
  maximum?: number,
): number {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    reject(path, 'debe ser un entero positivo');
  }
  const parsed = Number(value);
  if (
    !Number.isSafeInteger(parsed) ||
    (maximum !== undefined && parsed > maximum)
  ) {
    reject(
      path,
      maximum === undefined
        ? 'está fuera del rango soportado'
        : `debe ser como máximo ${maximum}`,
    );
  }
  return parsed;
}

export function parsePageQuery(query: unknown): PageQuery {
  if (!isObject(query)) {
    throw new BadRequestException('La query debe ser un objeto');
  }
  const page = parsePageValue(query.page, 'page', 1);
  const pageSize = parsePageValue(
    query.pageSize,
    'pageSize',
    20,
    MAX_PAGE_SIZE,
  );
  if (!Number.isSafeInteger((page - 1) * pageSize)) {
    reject('page', 'produce un offset fuera del rango soportado');
  }
  return { page, pageSize };
}

export function parseVisitListQuery(query: unknown): VisitListQuery {
  const page = parsePageQuery(query);
  if (!isObject(query)) {
    throw new BadRequestException('La query debe ser un objeto');
  }
  if (query.unitId === undefined) {
    return page;
  }
  return { ...page, unitId: parseUuidParam(query.unitId, 'unitId') };
}

import type { IncomingHttpHeaders } from 'node:http';

import { BadRequestException } from '@nestjs/common';

export type CheckInInput =
  | {
      kind: 'qr';
      buildingId: string;
      unitId: string;
      qrToken: string;
    }
  | {
      kind: 'manual';
      buildingId: string;
      unitId: string;
      manualCode: string;
    };

export interface AccessEventResponse {
  id: string;
  orgId: string;
  buildingId: string;
  unitId: string;
  passId: string;
  staffId: string;
  direction: 'in' | 'out';
  occurredAt: string;
  closedAt: string | null;
}

export interface CheckInSuccess {
  kind: 'checked_in';
  entry: AccessEventResponse;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MANUAL_CODE_RE = /^[0-9]{6}$/;
const ALLOWED_FIELDS = new Set([
  'buildingId',
  'unitId',
  'qrToken',
  'manualCode',
]);

function reject(field: string, detail: string): never {
  throw new BadRequestException(`${field}: ${detail}`);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(data: Record<string, unknown>, field: string): boolean {
  return Object.prototype.hasOwnProperty.call(data, field);
}

function parseUuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    reject(field, 'debe ser un string UUID');
  }
  return value.toLowerCase();
}

export function parseCheckInInput(body: unknown): CheckInInput {
  if (!isObject(body)) {
    reject('body', 'se esperaba un objeto');
  }

  for (const field of Object.keys(body)) {
    if (!ALLOWED_FIELDS.has(field)) {
      reject(field, 'propiedad no permitida');
    }
  }

  const buildingId = parseUuid(body.buildingId, 'buildingId');
  const unitId = parseUuid(body.unitId, 'unitId');
  const hasQr = hasOwn(body, 'qrToken');
  const hasManual = hasOwn(body, 'manualCode');

  if (hasQr === hasManual) {
    reject('qrToken/manualCode', 'debe indicar exactamente una presentación');
  }

  if (hasQr) {
    const { qrToken } = body;
    if (typeof qrToken !== 'string' || qrToken.length === 0) {
      reject('qrToken', 'debe ser un string no vacío');
    }
    return { kind: 'qr', buildingId, unitId, qrToken };
  }

  const { manualCode } = body;
  if (typeof manualCode !== 'string' || !MANUAL_CODE_RE.test(manualCode)) {
    reject('manualCode', 'debe ser un string de exactamente seis dígitos');
  }
  return { kind: 'manual', buildingId, unitId, manualCode };
}

export function parseCheckOutInput(
  id: unknown,
  headers: IncomingHttpHeaders,
): string {
  const parsedId = parseUuid(id, 'id');
  const contentLength = headers['content-length'];
  // req.body no distingue ausencia de JSON {}: los metadatos nativos sí.
  // shortcut: toda Transfer-Encoding se rechaza, incluso chunked vacía; CL solo con dígitos 0 se acepta como cero bytes, escalar si ED-109 necesita streaming chunked.
  const hasBody =
    headers['transfer-encoding'] !== undefined ||
    (contentLength !== undefined && !/^0+$/.test(contentLength));
  if (hasBody) {
    reject('body', 'no se esperaba body');
  }
  return parsedId;
}

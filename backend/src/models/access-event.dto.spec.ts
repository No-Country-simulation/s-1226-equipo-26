import type { IncomingHttpHeaders } from 'node:http';

import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { parseCheckInInput, parseCheckOutInput } from './access-event.dto.js';

const BUILDING_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const UNIT_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const BUILDING_ID_UPPER = BUILDING_ID.toUpperCase();
const UNIT_ID_UPPER = UNIT_ID.toUpperCase();

// UUID nil es sintácticamente válido en el parser; existencia y ámbito se
// resuelven en servicio/SQL, no se endurece esta capa sin un rojo de dominio.

function validQr(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    buildingId: BUILDING_ID_UPPER,
    unitId: UNIT_ID_UPPER,
    qrToken: 'token-no-validado-todavia',
    ...overrides,
  };
}

// qrToken solo se exige string no vacío aquí: no se recorta; los espacios se
// clasifican como malformed en consume, la capa que valida la presentación.

function validManual(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    buildingId: BUILDING_ID,
    unitId: UNIT_ID,
    manualCode: '012345',
    ...overrides,
  };
}

function expectBadRequest(body: unknown, field: string | RegExp): void {
  let thrown: unknown;
  try {
    parseCheckInInput(body);
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(BadRequestException);
  expect((thrown as BadRequestException).message).toMatch(
    typeof field === 'string' ? new RegExp(field) : field,
  );
}

describe('AccessEvent check-in DTO · frontera de entrada', () => {
  it('acepta QR no vacío, normaliza UUID y no valida firma en el parser', () => {
    expect(parseCheckInInput(validQr())).toEqual({
      kind: 'qr',
      buildingId: BUILDING_ID,
      unitId: UNIT_ID,
      qrToken: 'token-no-validado-todavia',
    });
  });

  it('acepta manualCode de seis dígitos y conserva el cero inicial', () => {
    expect(parseCheckInInput(validManual())).toEqual({
      kind: 'manual',
      buildingId: BUILDING_ID,
      unitId: UNIT_ID,
      manualCode: '012345',
    });
  });

  it.each([
    { name: 'null', body: null },
    { name: 'array', body: [] },
    { name: 'string', body: 'check-in' },
    { name: 'number', body: 123 },
    { name: 'boolean', body: true },
    { name: 'undefined', body: undefined },
  ])('rechaza cuerpo $name con 400 indicando body', ({ body }) => {
    expectBadRequest(body, 'body');
  });

  it.each([
    {
      name: 'buildingId ausente',
      body: { unitId: UNIT_ID, qrToken: 'x' },
      field: 'buildingId',
    },
    {
      name: 'unitId ausente',
      body: { buildingId: BUILDING_ID, qrToken: 'x' },
      field: 'unitId',
    },
    {
      name: 'buildingId no UUID',
      body: validQr({ buildingId: 'no-uuid' }),
      field: 'buildingId',
    },
    {
      name: 'unitId no UUID',
      body: validQr({ unitId: 'no-uuid' }),
      field: 'unitId',
    },
    {
      name: 'buildingId no string',
      body: validQr({ buildingId: 123 }),
      field: 'buildingId',
    },
    {
      name: 'unitId no string',
      body: validQr({ unitId: 456 }),
      field: 'unitId',
    },
    {
      name: 'sin presentación',
      body: { buildingId: BUILDING_ID, unitId: UNIT_ID },
      field: /qrToken|manualCode/,
    },
    {
      name: 'dos presentaciones',
      body: validQr({ manualCode: '012345' }),
      field: /qrToken|manualCode/,
    },
    {
      name: 'qrToken vacío',
      body: validQr({ qrToken: '' }),
      field: 'qrToken',
    },
    {
      name: 'qrToken numérico',
      body: validQr({ qrToken: 123 }),
      field: 'qrToken',
    },
    {
      name: 'qrToken undefined presente',
      body: validQr({ qrToken: undefined }),
      field: 'qrToken',
    },
    {
      name: 'manualCode vacío',
      body: validManual({ manualCode: '' }),
      field: 'manualCode',
    },
    {
      name: 'manualCode corto',
      body: validManual({ manualCode: '12345' }),
      field: 'manualCode',
    },
    {
      name: 'manualCode largo',
      body: validManual({ manualCode: '1234567' }),
      field: 'manualCode',
    },
    {
      name: 'manualCode alfanumérico',
      body: validManual({ manualCode: '12345a' }),
      field: 'manualCode',
    },
    {
      name: 'manualCode numérico',
      body: validManual({ manualCode: 123456 }),
      field: 'manualCode',
    },
    {
      name: 'manualCode null',
      body: validManual({ manualCode: null }),
      field: 'manualCode',
    },
    {
      name: 'propiedad nonce',
      body: validQr({ nonce: 'no-permitido' }),
      field: 'nonce',
    },
    {
      name: 'propiedad staffId',
      body: validQr({ staffId: 'no-permitido' }),
      field: 'staffId',
    },
  ])('rechaza $name con 400 indicando el campo', ({ body, field }) => {
    expectBadRequest(body, field);
  });
});

const ENTRY_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function expectCheckOutBadRequest(
  id: unknown,
  headers: IncomingHttpHeaders,
  field: 'id' | 'body',
): void {
  let thrown: unknown;
  try {
    parseCheckOutInput(id, headers);
  } catch (error) {
    thrown = error;
  }

  expect(thrown).toBeInstanceOf(BadRequestException);
  if (thrown instanceof BadRequestException) {
    expect(thrown.message).toMatch(new RegExp(`^${field}\\b`, 'i'));
  }
}

describe('AccessEvent check-out DTO · frontera de entrada', () => {
  it.each([
    { name: 'sin metadatos', headers: {} },
    { name: 'Content-Length 0', headers: { 'content-length': '0' } },
    { name: 'Content-Length 00', headers: { 'content-length': '00' } },
    { name: 'Content-Length 000', headers: { 'content-length': '000' } },
    {
      name: 'solo Content-Type',
      headers: { 'content-type': 'application/json' },
    },
  ])('acepta UUID sin body: $name', ({ headers }) => {
    expect(parseCheckOutInput(ENTRY_ID.toUpperCase(), headers)).toBe(ENTRY_ID);
  });

  it.each([
    { name: 'no UUID', id: 'no-uuid' },
    { name: 'vacío', id: '' },
    { name: 'numérico', id: 123 },
    { name: 'ausente', id: undefined },
    { name: 'objeto', id: { value: ENTRY_ID } },
  ])('rechaza id $name con 400 indicando id', ({ id }) => {
    expectCheckOutBadRequest(id, {}, 'id');
  });

  it.each([
    {
      name: 'Content-Length 1',
      headers: { 'content-length': '1' },
    },
    {
      name: 'Content-Length 01',
      headers: { 'content-length': '01' },
    },
    {
      name: 'Content-Length 0001',
      headers: { 'content-length': '0001' },
    },
    {
      name: 'Content-Length 0.0 (no es solo dígitos cero)',
      headers: { 'content-length': '0.0' },
    },
    {
      name: 'JSON vacío {} (Content-Length 2)',
      headers: {
        'content-length': '2',
        'content-type': 'application/json',
      },
    },
    {
      name: 'JSON con propiedades (Content-Length 19)',
      headers: {
        'content-length': '19',
        'content-type': 'application/json',
      },
    },
    {
      name: 'transferencia chunked',
      headers: { 'transfer-encoding': 'chunked' },
    },
    {
      name: 'Transfer-Encoding aunque Content-Length sea 0',
      headers: { 'content-length': '0', 'transfer-encoding': 'chunked' },
    },
  ])('rechaza body presente: $name con 400 indicando body', ({ headers }) => {
    expectCheckOutBadRequest(ENTRY_ID, headers, 'body');
  });
});

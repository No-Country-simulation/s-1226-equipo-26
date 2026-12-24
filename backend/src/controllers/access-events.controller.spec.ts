import { HttpException } from '@nestjs/common';
import type { Request } from 'express';

import type { AuthenticatedUser } from '../models/auth-user.model.js';
import type { QrPassRejection } from '../models/qr-pass.dto.js';
import { AccessEventsService } from '../services/access-events.service.js';

import { AccessEventsController } from './access-events.controller.js';

const actor: AuthenticatedUser = {
  authUserId: '10000000-0000-4000-8000-000000000001',
  accountId: '10000000-0000-4000-8000-000000000002',
  personId: '10000000-0000-4000-8000-000000000003',
  orgId: '10000000-0000-4000-8000-000000000004',
  roles: ['porter'],
};

const body = {
  buildingId: '10000000-0000-4000-8000-000000000005',
  unitId: '10000000-0000-4000-8000-000000000006',
  qrToken: 'presentation-not-used-by-the-mapper',
};

// Contiene letras para que mayúscula → minúscula sea observable en el stub.
const ENTRY_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function controllerReturning(result: unknown): AccessEventsController {
  // Stub del colaborador para aislar el contrato HTTP del controller; el
  // consumo y la transacción se prueban por HTTP + PostgreSQL real.
  const service = {
    checkIn: async () => {
      if (result instanceof Error) {
        throw result;
      }
      return result;
    },
    checkOut: async () => {
      if (result instanceof Error) {
        throw result;
      }
      return result;
    },
  } as unknown as AccessEventsService;
  return new AccessEventsController(service);
}

function requestWith(headers: Request['headers']): Request {
  return { headers } as Request;
}

async function expectHttpError(
  pending: Promise<unknown>,
  status: number,
  expectedBody?: Record<string, unknown>,
): Promise<HttpException> {
  let thrown: unknown;
  try {
    await pending;
  } catch (error) {
    thrown = error;
  }

  expect(thrown).toBeInstanceOf(HttpException);
  const error = thrown as HttpException;
  expect(error.getStatus()).toBe(status);
  if (expectedBody !== undefined) {
    expect(Object.keys(expectedBody).length).toBeGreaterThan(0);
    expect(error.getResponse()).toMatchObject(expectedBody);
  }
  return error;
}

function rejection(reason: QrPassRejection['reason']): QrPassRejection {
  return { kind: 'rejected', reason, requestId: 'req-mapper-unit' };
}

describe('AccessEventsController · mapeo de consume fuera de run', () => {
  it('R-ACC-11 · malformed → 400 con motivo y sin datos del pase', async () => {
    const error = await expectHttpError(
      controllerReturning(rejection('malformed')).checkIn(actor, body),
      400,
      { statusCode: 400, message: 'malformed', code: 'malformed' },
    );

    expect(JSON.stringify(error.getResponse())).not.toContain('passId');
    expect(JSON.stringify(error.getResponse())).not.toContain('visitId');
  });

  it('R-ACC-11 · not_found → 404 genérico, sin motivo ni oráculo', async () => {
    const error = await expectHttpError(
      controllerReturning(rejection('not_found')).checkIn(actor, body),
      404,
    );

    const response = JSON.stringify(error.getResponse());
    expect(response).not.toContain('not_found');
    expect(response).not.toContain('passId');
    expect(response).not.toContain('visitId');
  });

  it('R-ACC-11 · no_active_shift → 403 genérico, sin datos del pase', async () => {
    const error = await expectHttpError(
      controllerReturning(rejection('no_active_shift')).checkIn(actor, body),
      403,
    );

    const response = JSON.stringify(error.getResponse());
    expect(response).not.toContain('no_active_shift');
    expect(response).not.toContain('passId');
    expect(response).not.toContain('visitId');
  });

  it('R-ACC-11 · tampered → 409 con motivo y sin datos del pase', async () => {
    const error = await expectHttpError(
      controllerReturning(rejection('tampered')).checkIn(actor, body),
      409,
      { statusCode: 409, message: 'tampered', code: 'tampered' },
    );

    const response = JSON.stringify(error.getResponse());
    expect(response).not.toContain('passId');
    expect(response).not.toContain('visitId');
    expect(response).not.toContain('usedAt');
    expect(response).not.toContain('validatedByStaffId');
  });

  it('R-ACC-11 · building_mismatch → 409 con motivo, sin detalles de uso', async () => {
    const error = await expectHttpError(
      controllerReturning(rejection('building_mismatch')).checkIn(actor, body),
      409,
      {
        statusCode: 409,
        message: 'building_mismatch',
        code: 'building_mismatch',
      },
    );

    const response = JSON.stringify(error.getResponse());
    expect(response).not.toContain('usedAt');
    expect(response).not.toContain('validatedByStaffId');
  });

  it('R-ACC-11 · unit_mismatch → 409 con motivo, sin detalles de uso', async () => {
    const error = await expectHttpError(
      controllerReturning(rejection('unit_mismatch')).checkIn(actor, body),
      409,
      { statusCode: 409, message: 'unit_mismatch', code: 'unit_mismatch' },
    );

    const response = JSON.stringify(error.getResponse());
    expect(response).not.toContain('usedAt');
    expect(response).not.toContain('validatedByStaffId');
  });

  it('R-ACC-11 · expired → 409 con motivo, sin detalles de uso', async () => {
    const error = await expectHttpError(
      controllerReturning(rejection('expired')).checkIn(actor, body),
      409,
      { statusCode: 409, message: 'expired', code: 'expired' },
    );

    const response = JSON.stringify(error.getResponse());
    expect(response).not.toContain('usedAt');
    expect(response).not.toContain('validatedByStaffId');
  });

  it('R-ACC-11 · not_yet_valid → 409 con motivo, sin detalles de uso', async () => {
    const error = await expectHttpError(
      controllerReturning(rejection('not_yet_valid')).checkIn(actor, body),
      409,
      { statusCode: 409, message: 'not_yet_valid', code: 'not_yet_valid' },
    );

    const response = JSON.stringify(error.getResponse());
    expect(response).not.toContain('usedAt');
    expect(response).not.toContain('validatedByStaffId');
  });

  it('R-ACC-11 · revoked → 409 con motivo, sin detalles de uso', async () => {
    const error = await expectHttpError(
      controllerReturning(rejection('revoked')).checkIn(actor, body),
      409,
      { statusCode: 409, message: 'revoked', code: 'revoked' },
    );

    const response = JSON.stringify(error.getResponse());
    expect(response).not.toContain('usedAt');
    expect(response).not.toContain('validatedByStaffId');
  });

  it('R-ACC-03/R-ACC-11 · used autorizado → 409 con usedAt y validador', async () => {
    const usedAt = new Date('2026-12-23T15:04:05.000Z');
    const validatedByStaffId = '10000000-0000-4000-8000-000000000007';
    const used: QrPassRejection = {
      ...rejection('used'),
      // ED-115 solo adjunta estos detalles cuando el ámbito está autorizado.
      usedAt,
      validatedByStaffId,
    };

    const error = await expectHttpError(
      controllerReturning(used).checkIn(actor, body),
      409,
      {
        statusCode: 409,
        message: 'used',
        code: 'used',
        usedAt: usedAt.toISOString(),
        validatedByStaffId,
      },
    );

    const response = JSON.stringify(error.getResponse());
    expect(response).not.toContain('passId');
    expect(response).not.toContain('visitId');
  });

  it('R-ACC-03/R-ACC-11 · used sin detalle autorizado → 409 sin usedAt ni validador', async () => {
    const error = await expectHttpError(
      controllerReturning(rejection('used')).checkIn(actor, body),
      409,
      { statusCode: 409, message: 'used', code: 'used' },
    );

    const response = JSON.stringify(error.getResponse());
    expect(response).not.toContain('usedAt');
    expect(response).not.toContain('validatedByStaffId');
    expect(response).not.toContain('passId');
    expect(response).not.toContain('visitId');
  });

  it('R-ACC-11 · checked_in devuelve el AccessEvent exacto, sin envelope ni secretos', async () => {
    const entry = {
      id: '10000000-0000-4000-8000-000000000008',
      orgId: actor.orgId,
      buildingId: body.buildingId,
      unitId: body.unitId,
      passId: '10000000-0000-4000-8000-000000000009',
      staffId: '10000000-0000-4000-8000-000000000007',
      direction: 'in',
      occurredAt: '2026-12-23T15:04:05.000Z',
      closedAt: null,
    };

    await expect(
      controllerReturning({ kind: 'checked_in', entry }).checkIn(actor, body),
    ).resolves.toEqual(entry);
  });

  it('CONTROL R-ACC-11 · error inesperado propaga idéntico, no se vuelve dominio', async () => {
    const failure = new Error('fallo SQL inesperado');

    await expect(
      controllerReturning(failure).checkIn(actor, body),
    ).rejects.toBe(failure);
  });

  it('CONTROL R-ACC-11 · requestId UUIDv4 llega como dato a consume', async () => {
    let receivedRequestId: string | undefined;
    const service = {
      checkIn: async (
        _actor: AuthenticatedUser,
        _input: unknown,
        requestId: string,
      ) => {
        receivedRequestId = requestId;
        return rejection('not_found');
      },
    } as unknown as AccessEventsService;

    await expect(
      new AccessEventsController(service).checkIn(actor, body),
    ).rejects.toBeInstanceOf(HttpException);
    expect(receivedRequestId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });
});

describe('AccessEventsController · check-out composición final fuera de run', () => {
  // El E2E HTTP verifica el @HttpCode(200), no el 201 por defecto de @Post.
  it('R-ACC-12/A6 · checked_out devuelve {entry,exit} para 200 sin kind', async () => {
    const entry = {
      id: ENTRY_ID,
      orgId: actor.orgId,
      buildingId: body.buildingId,
      unitId: body.unitId,
      passId: '10000000-0000-4000-8000-000000000009',
      staffId: '10000000-0000-4000-8000-000000000007',
      direction: 'in' as const,
      occurredAt: '2026-12-23T15:04:05.000Z',
      closedAt: '2026-12-23T16:04:05.000Z',
    };
    const exit = {
      ...entry,
      id: '10000000-0000-4000-8000-000000000011',
      staffId: '10000000-0000-4000-8000-000000000012',
      direction: 'out' as const,
      occurredAt: entry.closedAt,
      closedAt: null,
    };

    await expect(
      controllerReturning({ kind: 'checked_out', entry, exit }).checkOut(
        actor,
        ENTRY_ID,
        requestWith({}),
      ),
    ).resolves.toEqual({ entry, exit });
  });

  it('R-ACC-12/A4-BAJA-1 · propaga actor y UUID normalizado en minúscula al servicio', async () => {
    const calls: Array<{ actor: AuthenticatedUser; id: string }> = [];
    const service = {
      checkOut: async (receivedActor: AuthenticatedUser, id: string) => {
        calls.push({ actor: receivedActor, id });
        return { kind: 'rejected', reason: 'not_found' };
      },
    } as unknown as AccessEventsService;

    const error = await expectHttpError(
      new AccessEventsController(service).checkOut(
        actor,
        ENTRY_ID.toUpperCase(),
        requestWith({}),
      ),
      409,
    );

    expect(calls).toEqual([{ actor, id: ENTRY_ID }]);
    const response = JSON.stringify(error.getResponse());
    expect(response).not.toContain('not_found');
    expect(response).not.toContain(ENTRY_ID);
  });

  it('R-ACC-12 · no_active_shift → 403 genérico sin motivo ni id', async () => {
    const error = await expectHttpError(
      controllerReturning({
        kind: 'rejected',
        reason: 'no_active_shift',
      }).checkOut(actor, ENTRY_ID, requestWith({})),
      403,
    );

    const response = JSON.stringify(error.getResponse());
    expect(response).not.toContain('no_active_shift');
    expect(response).not.toContain(ENTRY_ID);
  });

  it('CONTROL R-ACC-12 · error inesperado de checkOut propaga idéntico', async () => {
    const failure = new Error('fallo SQL inesperado de cierre');

    await expect(
      controllerReturning(failure).checkOut(actor, ENTRY_ID, requestWith({})),
    ).rejects.toBe(failure);
  });

  it.each([
    { name: 'id no UUID', id: 'no-uuid', headers: {}, field: 'id' },
    {
      name: 'JSON vacío {}',
      id: ENTRY_ID,
      headers: { 'content-length': '2' },
      field: 'body',
    },
  ])(
    'R-ACC-12/P-06 · $name → 400 del parser antes de close',
    async ({ id, headers, field }) => {
      const error = await expectHttpError(
        Promise.resolve().then(() =>
          controllerReturning(undefined).checkOut(
            actor,
            id,
            requestWith(headers),
          ),
        ),
        400,
      );

      expect(error.message).toMatch(new RegExp(`^${field}\\b`, 'i'));
    },
  );
});

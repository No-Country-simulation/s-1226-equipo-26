import { Buffer } from 'node:buffer';

import { ConflictException, Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import type { Prisma } from '../generated/prisma/client.js';
import type { AuthenticatedUser } from '../models/auth-user.model.js';
import { AuditService } from './audit.service.js';
import {
  deriveQrPassMaterial,
  MAX_EMIT_ATTEMPTS,
  NodeQrPassEntropy,
  QrPassEmissionConflictException,
  QrPassService,
} from './qr-passes.service.js';

// T-11: ejercita la fuente REAL de producción (NodeQrPassEntropy), no
// SequenceEntropy ni un mock. Los vectores de derivación son literales
// independientes, verificados con node:crypto y openssl; no se calculan con
// la función bajo test. El wiring real de providers está en
// qr-passes.wiring.spec.ts.
describe('NodeQrPassEntropy · fuente real de entropía QR', () => {
  it('newNonce genera dos nonces distintos, cada uno de 16 bytes en base64url canónico sin padding', () => {
    const entropy = new NodeQrPassEntropy();

    const first = entropy.newNonce();
    const second = entropy.newNonce();

    expect(second).not.toBe(first);
    for (const nonce of [first, second]) {
      expect(nonce).toMatch(/^[A-Za-z0-9_-]{22}$/);
      expect(nonce).not.toContain('=');
      const bytes = Buffer.from(nonce, 'base64url');
      expect(bytes).toHaveLength(16);
      expect(bytes.toString('base64url')).toBe(nonce);
    }
  });

  it('newPassId genera dos UUIDs v4 minúsculos canónicos distintos', () => {
    const entropy = new NodeQrPassEntropy();

    const first = entropy.newPassId();
    const second = entropy.newPassId();

    const uuidV4 =
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    expect(second).not.toBe(first);
    expect(first).toMatch(uuidV4);
    expect(second).toMatch(uuidV4);
  });

  it('deriva token, código y hashes deterministas con los literales del contrato', () => {
    const material = deriveQrPassMaterial(
      't11-test-only-secret-no-productivo-0123456789',
      '0e1a2b3c-0000-4000-8000-000000000001',
      'AQIDBAUGBwgJCgsMDQ4PEA',
    );

    expect(material).toEqual({
      qrToken:
        'v1.0e1a2b3c-0000-4000-8000-000000000001.AQIDBAUGBwgJCgsMDQ4PEA.' +
        'UO9MH0nUQmJRUAZPQ9mMt15CzZUEPeNgD_njpQamYdE',
      manualCode: '012867',
      tokenHash:
        'a18c0d122b4c7e8ddc02a0691d78adf48e109897f53bf3d53ddf09d3c8091e91',
      manualCodeHash:
        '766c2ae2a37189a698b670f4e9081ad9078e23e4422440ef0b4f2beacb68b064',
    });
  });

  it('fija cinco intentos y el conflicto 409 con código estable', () => {
    expect(MAX_EMIT_ATTEMPTS).toBe(5);

    const error = new QrPassEmissionConflictException();
    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getStatus()).toBe(409);
    expect(error.code).toBe('QR_PASS_EMISSION_EXHAUSTED');
  });
});

describe('T-30/T-31 · QrPassService · presentación, validación y consumo', () => {
  const secret = 't11-test-only-secret-no-productivo-0123456789';
  const actor: AuthenticatedUser = {
    authUserId: '10000000-0000-4000-8000-000000000001',
    accountId: '10000000-0000-4000-8000-000000000002',
    personId: '10000000-0000-4000-8000-000000000003',
    orgId: '10000000-0000-4000-8000-000000000004',
    roles: ['porter'],
  };
  const scope = {
    buildingId: '10000000-0000-4000-8000-000000000005',
    unitId: '10000000-0000-4000-8000-000000000006',
  };
  const validToken =
    'v1.0e1a2b3c-0000-4000-8000-000000000001.AQIDBAUGBwgJCgsMDQ4PEA.' +
    'UO9MH0nUQmJRUAZPQ9mMt15CzZUEPeNgD_njpQamYdE';

  function service(): QrPassService {
    return new QrPassService(
      new AuditService(),
      new NodeQrPassEntropy(),
      secret,
    );
  }

  function foundRow(overrides: Record<string, unknown> = {}) {
    return {
      result: 'found',
      reason: null,
      pass_id: '10000000-0000-4000-8000-000000000007',
      org_id: actor.orgId,
      building_id: scope.buildingId,
      unit_id: scope.unitId,
      visit_id: '10000000-0000-4000-8000-000000000008',
      actor_person_id: actor.personId,
      valid_from: new Date('2026-12-22T11:00:00.000Z'),
      valid_to: new Date('2026-12-22T13:00:00.000Z'),
      used_at: null,
      status: 'emitido',
      evaluated_at: new Date('2026-12-22T12:00:00.000Z'),
      ...overrides,
    };
  }

  // El primer $queryRaw es la inspección; los siguientes, el recibo del
  // emisor operativo que T-32 agrega al rechazo identificable.
  function txReturning(row: unknown): Prisma.TransactionClient {
    let inspected = false;
    return {
      $queryRaw: async () => {
        if (!inspected) {
          inspected = true;
          return [row];
        }
        return [{ id: '10000000-0000-4000-8000-0000000000aa' }];
      },
    } as unknown as Prisma.TransactionClient;
  }

  it('R-ACC-06 · rechaza la firma alterada como tampered', async () => {
    const tampered = `${validToken.slice(0, -1)}A`;

    const result = await service().validate(
      {} as Prisma.TransactionClient,
      actor,
      { kind: 'qr', qrToken: tampered },
      scope,
      'req-unit-tampered',
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'tampered',
      requestId: 'req-unit-tampered',
    });
  });

  it('R-ACC-06 · devuelve valid solo para la fila real encontrada', async () => {
    const evaluatedAt = new Date('2026-12-22T12:00:00.000Z');
    const tx = {
      $queryRaw: async () => [
        {
          result: 'found',
          reason: null,
          pass_id: '10000000-0000-4000-8000-000000000007',
          org_id: actor.orgId,
          building_id: scope.buildingId,
          unit_id: scope.unitId,
          visit_id: '10000000-0000-4000-8000-000000000008',
          actor_person_id: actor.personId,
          valid_from: new Date('2026-12-22T11:00:00.000Z'),
          valid_to: new Date('2026-12-22T13:00:00.000Z'),
          used_at: null,
          status: 'emitido',
          evaluated_at: evaluatedAt,
        },
      ],
    } as unknown as Prisma.TransactionClient;

    const result = await service().validate(
      tx,
      actor,
      { kind: 'qr', qrToken: validToken },
      scope,
      'req-unit-valid',
    );

    expect(result).toEqual({
      kind: 'valid',
      requestId: 'req-unit-valid',
      passId: '10000000-0000-4000-8000-000000000007',
      orgId: actor.orgId,
      buildingId: scope.buildingId,
      unitId: scope.unitId,
      visitId: '10000000-0000-4000-8000-000000000008',
      actorPersonId: actor.personId,
    });
  });

  it('R-ACC-04 · rechaza expired cuando valid_to ya pasó', async () => {
    const result = await service().validate(
      txReturning(
        foundRow({ valid_to: new Date('2026-12-22T11:30:00.000Z') }),
      ),
      actor,
      { kind: 'qr', qrToken: validToken },
      scope,
      'req-unit-expired',
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'expired',
      requestId: 'req-unit-expired',
    });
  });

  it('R-ACC-04 · rechaza not_yet_valid cuando valid_from aún no llegó', async () => {
    const result = await service().validate(
      txReturning(
        foundRow({ valid_from: new Date('2026-12-22T12:30:00.000Z') }),
      ),
      actor,
      { kind: 'qr', qrToken: validToken },
      scope,
      'req-unit-future',
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'not_yet_valid',
      requestId: 'req-unit-future',
    });
  });

  it('R-ACC-03 · rechaza used con la hora del primer consumo', async () => {
    const usedAt = new Date('2026-12-22T11:30:00.000Z');
    const result = await service().validate(
      txReturning(foundRow({ status: 'usado', used_at: usedAt })),
      actor,
      { kind: 'qr', qrToken: validToken },
      scope,
      'req-unit-used',
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'used',
      requestId: 'req-unit-used',
      usedAt,
    });
  });

  it('R-ACC-04 · rechaza revoked aunque la ventana siga abierta', async () => {
    const result = await service().validate(
      txReturning(foundRow({ status: 'revocado' })),
      actor,
      { kind: 'qr', qrToken: validToken },
      scope,
      'req-unit-revoked',
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'revoked',
      requestId: 'req-unit-revoked',
    });
  });

  it('R-ACC-05 · rechaza building_mismatch antes de revelar el pase', async () => {
    const result = await service().validate(
      txReturning(
        foundRow({
          building_id: '10000000-0000-4000-8000-000000000009',
          status: 'usado',
          used_at: new Date('2026-12-22T11:30:00.000Z'),
        }),
      ),
      actor,
      { kind: 'qr', qrToken: validToken },
      scope,
      'req-unit-building-mismatch',
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'building_mismatch',
      requestId: 'req-unit-building-mismatch',
    });
  });

  it('R-ACC-05 · rechaza unit_mismatch sin filtrar el primer uso', async () => {
    const result = await service().validate(
      txReturning(
        foundRow({
          unit_id: '10000000-0000-4000-8000-000000000009',
          status: 'usado',
          used_at: new Date('2026-12-22T11:30:00.000Z'),
        }),
      ),
      actor,
      { kind: 'qr', qrToken: validToken },
      scope,
      'req-unit-unit-mismatch',
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'unit_mismatch',
      requestId: 'req-unit-unit-mismatch',
    });
  });

  it('R-ACC-07 · rechaza malformed un código manual de cinco dígitos', async () => {
    const result = await service().validate(
      {} as Prisma.TransactionClient,
      actor,
      { kind: 'manual', manualCode: '12345' },
      scope,
      'req-unit-manual-malformed',
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'malformed',
      requestId: 'req-unit-manual-malformed',
    });
  });

  it('R-ACC-07 · un código manual válido usa la misma clasificación', async () => {
    const result = await service().validate(
      txReturning(foundRow()),
      actor,
      { kind: 'manual', manualCode: '012867' },
      scope,
      'req-unit-valid-manual',
    );

    expect(result).toEqual({
      kind: 'valid',
      requestId: 'req-unit-valid-manual',
      passId: '10000000-0000-4000-8000-000000000007',
      orgId: actor.orgId,
      buildingId: scope.buildingId,
      unitId: scope.unitId,
      visitId: '10000000-0000-4000-8000-000000000008',
      actorPersonId: actor.personId,
    });
  });

  it('R-ACC-07 · propaga not_found para un código manual inexistente', async () => {
    const result = await service().validate(
      txReturning({ result: 'rejected', reason: 'not_found' }),
      actor,
      { kind: 'manual', manualCode: '000000' },
      scope,
      'req-unit-manual-not-found',
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'not_found',
      requestId: 'req-unit-manual-not-found',
    });
  });

  it('R-ACC-06 · rechaza malformed un QR fuera del formato canónico', async () => {
    const result = await service().validate(
      {} as Prisma.TransactionClient,
      actor,
      { kind: 'qr', qrToken: 'v1.not-a-token' },
      scope,
      'req-unit-qr-malformed',
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'malformed',
      requestId: 'req-unit-qr-malformed',
    });
  });

  it('R-ACC-04 · el instante exacto de valid_from sí es válido', async () => {
    const evaluatedAt = new Date('2026-12-22T12:00:00.000Z');
    const result = await service().validate(
      txReturning(foundRow({ valid_from: evaluatedAt, evaluated_at: evaluatedAt })),
      actor,
      { kind: 'qr', qrToken: validToken },
      scope,
      'req-unit-valid-from-boundary',
    );

    expect(result).toMatchObject({
      kind: 'valid',
      requestId: 'req-unit-valid-from-boundary',
    });
  });

  it('R-ACC-04 · el instante exacto de valid_to ya está vencido', async () => {
    const evaluatedAt = new Date('2026-12-22T12:00:00.000Z');
    const result = await service().validate(
      txReturning(foundRow({ valid_to: evaluatedAt, evaluated_at: evaluatedAt })),
      actor,
      { kind: 'qr', qrToken: validToken },
      scope,
      'req-unit-valid-to-boundary',
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'expired',
      requestId: 'req-unit-valid-to-boundary',
    });
  });

  it('R-ACC-06 · rechaza malformed un nonce base64url no canónico', async () => {
    const parts = validToken.split('.');
    parts[2] = `${parts[2].slice(0, -1)}B`;

    const result = await service().validate(
      {} as Prisma.TransactionClient,
      actor,
      { kind: 'qr', qrToken: parts.join('.') },
      scope,
      'req-unit-noncanonical-nonce',
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'malformed',
      requestId: 'req-unit-noncanonical-nonce',
    });
  });

  it('R-ACC-06 · rechaza malformed una firma base64url no canónica', async () => {
    const parts = validToken.split('.');
    parts[3] = `${parts[3].slice(0, -1)}F`;

    const result = await service().validate(
      {} as Prisma.TransactionClient,
      actor,
      { kind: 'qr', qrToken: parts.join('.') },
      scope,
      'req-unit-noncanonical-signature',
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'malformed',
      requestId: 'req-unit-noncanonical-signature',
    });
  });

  it('T-31 · consume devuelve consumed con hora y validador persistidos', async () => {
    const usedAt = new Date('2026-12-22T12:00:00.000Z');
    const staffId = '10000000-0000-4000-8000-000000000009';
    let call = 0;
    const tx = {
      $queryRaw: async () => {
        call += 1;
        if (call === 1) return [foundRow()];
        if (call === 2) {
          return [
            {
              pass_id: '10000000-0000-4000-8000-000000000007',
              org_id: actor.orgId,
              building_id: scope.buildingId,
              unit_id: scope.unitId,
              visit_id: '10000000-0000-4000-8000-000000000008',
              actor_person_id: actor.personId,
              used_at: usedAt,
              used_by_staff_id: staffId,
            },
          ];
        }
        return [{ id: '10000000-0000-4000-8000-000000000010' }];
      },
    } as unknown as Prisma.TransactionClient;

    const result = await service().consume(
      tx,
      actor,
      { kind: 'qr', qrToken: validToken },
      scope,
      'req-unit-consumed',
    );

    expect(result).toEqual({
      kind: 'consumed',
      requestId: 'req-unit-consumed',
      passId: '10000000-0000-4000-8000-000000000007',
      orgId: actor.orgId,
      buildingId: scope.buildingId,
      unitId: scope.unitId,
      visitId: '10000000-0000-4000-8000-000000000008',
      actorPersonId: actor.personId,
      usedAt,
      validatedByStaffId: staffId,
    });
  });

  it('T-31 · consume devuelve used tipado con el primer validador', async () => {
    const usedAt = new Date('2026-12-22T11:30:00.000Z');
    const staffId = '10000000-0000-4000-8000-000000000009';
    const result = await service().consume(
      txReturning(
        foundRow({
          status: 'usado',
          used_at: usedAt,
          used_by_staff_id: staffId,
        }),
      ),
      actor,
      { kind: 'qr', qrToken: validToken },
      scope,
      'req-unit-consume-used',
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'used',
      requestId: 'req-unit-consume-used',
      usedAt,
      validatedByStaffId: staffId,
    });
  });

  it('T-31 · relee bajo lock cuando el update condicional no devuelve fila', async () => {
    const usedAt = new Date('2026-12-22T11:30:00.000Z');
    const staffId = '10000000-0000-4000-8000-000000000009';
    let call = 0;
    const tx = {
      $queryRaw: async () => {
        call += 1;
        if (call === 1) return [foundRow()];
        if (call === 2) return [];
        if (call === 3) {
          return [
            foundRow({
              status: 'usado',
              used_at: usedAt,
              used_by_staff_id: staffId,
            }),
          ];
        }
        return [{ id: '10000000-0000-4000-8000-0000000000aa' }];
      },
    } as unknown as Prisma.TransactionClient;

    const result = await service().consume(
      tx,
      actor,
      { kind: 'qr', qrToken: validToken },
      scope,
      'req-unit-consume-retry',
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'used',
      requestId: 'req-unit-consume-retry',
      usedAt,
      validatedByStaffId: staffId,
    });
  });

  // T-32: la clasificación entre identificable e irreconocible es la rama
  // que decide bitácora de dominio contra registro técnico.
  it('T-32 · todo motivo identificable emite una vez con el ámbito real y el declarado', async () => {
    const cases = [
      { overrides: { status: 'vencido' }, reason: 'expired' },
      {
        overrides: { valid_from: new Date('2026-12-22T12:30:00.000Z') },
        reason: 'not_yet_valid',
      },
      {
        overrides: {
          status: 'usado',
          used_at: new Date('2026-12-22T11:30:00.000Z'),
          used_by_staff_id: '10000000-0000-4000-8000-000000000009',
        },
        reason: 'used',
      },
      { overrides: { status: 'revocado' }, reason: 'revoked' },
      {
        overrides: { building_id: '10000000-0000-4000-8000-0000000000bb' },
        reason: 'building_mismatch',
      },
      {
        overrides: { unit_id: '10000000-0000-4000-8000-0000000000cc' },
        reason: 'unit_mismatch',
      },
    ];

    for (const { overrides, reason } of cases) {
      const emit = vi.fn(async (_tx: unknown, _input: unknown) => ({
        id: 'evento',
      }));
      const service = new QrPassService(
        { emit } as unknown as AuditService,
        new NodeQrPassEntropy(),
        secret,
      );

      const result = await service.validate(
        txReturning(foundRow(overrides)),
        actor,
        { kind: 'qr', qrToken: validToken },
        scope,
        `req-unit-audit-${reason}`,
      );

      expect(result).toMatchObject({ kind: 'rejected', reason });
      expect(emit).toHaveBeenCalledTimes(1);
      expect(emit.mock.calls[0]?.[1]).toMatchObject({
        actorPersonId: actor.personId,
        entityType: 'qr_pass',
        entityId: '10000000-0000-4000-8000-000000000007',
        action: 'rejected',
        orgId: actor.orgId,
        buildingId: overrides.building_id ?? scope.buildingId,
        unitId: overrides.unit_id ?? scope.unitId,
        declaredBuildingId: scope.buildingId,
        declaredUnitId: scope.unitId,
        payload: { reason },
      });
    }
  });

  it('T-32 · el irreconocible no emite evento y solo registra requestId y categoría', async () => {
    const emit = vi.fn(async (_tx: unknown, _input: unknown) => ({
      id: 'evento',
    }));
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const service = new QrPassService(
      { emit } as unknown as AuditService,
      new NodeQrPassEntropy(),
      secret,
    );

    try {
      const fromSql = await service.validate(
        txReturning({ result: 'rejected', reason: 'not_found' }),
        actor,
        { kind: 'qr', qrToken: validToken },
        scope,
        'req-unit-audit-not-found',
      );
      const fromSqlShift = await service.validate(
        txReturning({ result: 'rejected', reason: 'no_active_shift' }),
        actor,
        { kind: 'qr', qrToken: validToken },
        scope,
        'req-unit-audit-no-shift',
      );
      const malformed = await service.validate(
        {} as Prisma.TransactionClient,
        actor,
        { kind: 'manual', manualCode: '12ab' },
        scope,
        'req-unit-audit-malformed',
      );

      expect(fromSql).toMatchObject({ reason: 'not_found' });
      expect(fromSqlShift).toMatchObject({ reason: 'no_active_shift' });
      expect(malformed).toMatchObject({ reason: 'malformed' });
      expect(emit).not.toHaveBeenCalled();

      const logged = warn.mock.calls
        .map((args: unknown[]) => args.map(String).join(' '))
        .join('\n');
      expect(logged).toContain('req-unit-audit-not-found');
      expect(logged).toContain('not_found');
      expect(logged).toContain('req-unit-audit-no-shift');
      expect(logged).toContain('no_active_shift');
      expect(logged).toContain('req-unit-audit-malformed');
      expect(logged).toContain('malformed');
      expect(logged).not.toContain(validToken);
    } finally {
      warn.mockRestore();
    }
  });
});

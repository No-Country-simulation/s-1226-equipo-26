import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Prisma } from '../generated/prisma/client.js';
import type { AuthenticatedUser } from '../models/auth-user.model.js';
import type { RlsContextService } from './rls-context.service.js';
import { PorteriaService } from './porteria.service.js';

const porter: AuthenticatedUser = {
  authUserId: 'auth-porter-1',
  accountId: 'account-porter-1',
  personId: 'person-porter-1',
  orgId: 'org-A',
  roles: ['porter'],
};

const BUILDING_ID = 'ed1f1000-0000-4000-8000-000000000010';

function makeVisitRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'visit-1',
    org_id: 'org-A',
    building_id: BUILDING_ID,
    unit_id: 'unit-1',
    authorized_by_person_id: 'person-1',
    visitor_name: 'Mariana López',
    reason: 'Visita familiar',
    valid_from: new Date('2026-12-26T03:00:00.000Z'),
    valid_to: new Date('2026-12-27T03:00:00.000Z'),
    recurrence: null,
    status: 'programada',
    ...overrides,
  };
}

describe('PorteriaService', () => {
  const queryRaw = vi.fn();

  // Mock de RlsContextService: ejecuta la operación directamente con un tx mock.
  const rls = {
    run: vi.fn(
      async (
        _identity: unknown,
        operation: (tx: Prisma.TransactionClient) => Promise<unknown>,
      ) => {
        const tx = { $queryRaw: queryRaw } as unknown as Prisma.TransactionClient;
        return operation(tx);
      },
    ),
  } as unknown as RlsContextService;

  const service = new PorteriaService(rls);

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('devuelve forbidden cuando can_access_building es false', async () => {
    // Primera llamada: can_access_building → false
    queryRaw.mockResolvedValueOnce([{ allowed: false }]);

    const result = await service.getTodayVisits(porter, BUILDING_ID);

    expect(result).toEqual({ kind: 'forbidden' });
    // No debe haber hecho la query de visitas
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it('devuelve las visitas del día ordenadas cuando can_access_building es true', async () => {
    // Primera llamada: can_access_building → true
    queryRaw.mockResolvedValueOnce([{ allowed: true }]);
    // Segunda llamada: query de visitas
    queryRaw.mockResolvedValueOnce([
      makeVisitRow({ id: 'visit-1', valid_from: new Date('2026-12-26T03:00:00.000Z') }),
      makeVisitRow({ id: 'visit-2', valid_from: new Date('2026-12-26T05:00:00.000Z') }),
    ]);

    const result = await service.getTodayVisits(porter, BUILDING_ID);

    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.visits).toHaveLength(2);
      expect(result.visits[0].id).toBe('visit-1');
      expect(result.visits[1].id).toBe('visit-2');
      // Sin secretos: no debe tener qrToken, manualCode, nonce ni hashes
      expect(result.visits[0]).not.toHaveProperty('qrToken');
      expect(result.visits[0]).not.toHaveProperty('manualCode');
      expect(result.visits[0]).not.toHaveProperty('nonce');
      expect(result.visits[0]).not.toHaveProperty('tokenHash');
      expect(result.visits[0]).not.toHaveProperty('manualCodeHash');
    }
  });

  it('devuelve array vacío cuando no hay visitas del día', async () => {
    queryRaw.mockResolvedValueOnce([{ allowed: true }]);
    queryRaw.mockResolvedValueOnce([]);

    const result = await service.getTodayVisits(porter, BUILDING_ID);

    expect(result).toEqual({ kind: 'ok', visits: [] });
  });

  it('la query de visitas filtra por building_id y superposición con el día local', async () => {
    queryRaw.mockResolvedValueOnce([{ allowed: true }]);
    queryRaw.mockResolvedValueOnce([]);

    await service.getTodayVisits(porter, BUILDING_ID);

    // La segunda llamada a $queryRaw es la query de visitas.
    // Verificamos que se pasó el buildingId como parámetro.
    const visitQueryCall = queryRaw.mock.calls[1];
    expect(visitQueryCall).toBeDefined();
    // El buildingId debe aparecer en los parámetros de la query
    const params = visitQueryCall.slice(1);
    expect(params).toContain(BUILDING_ID);
  });

  it('can_access_building se llama con orgId, buildingId y rol porter', async () => {
    queryRaw.mockResolvedValueOnce([{ allowed: false }]);

    await service.getTodayVisits(porter, BUILDING_ID);

    const accessCall = queryRaw.mock.calls[0];
    const params = accessCall.slice(1);
    expect(params).toContain(porter.orgId);
    expect(params).toContain(BUILDING_ID);
    expect(params).toContain('porter');
  });
});

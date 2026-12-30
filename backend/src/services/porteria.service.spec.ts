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
  const findEntries = vi.fn();

  // Mock de RlsContextService: ejecuta la operación directamente con un tx mock.
  const rls = {
    run: vi.fn(
      async (
        _identity: unknown,
        operation: (tx: Prisma.TransactionClient) => Promise<unknown>,
      ) => {
        const tx = {
          $queryRaw: queryRaw,
          accessEvent: { findMany: findEntries },
        } as unknown as Prisma.TransactionClient;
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

  it('mapea una visita al contrato público exacto, sin material de pase', async () => {
    queryRaw.mockResolvedValueOnce([{ allowed: true }]);
    queryRaw.mockResolvedValueOnce([makeVisitRow()]);

    const result = await service.getTodayVisits(porter, BUILDING_ID);

    expect(result).toStrictEqual({
      kind: 'ok',
      visits: [
        {
          id: 'visit-1',
          orgId: 'org-A',
          buildingId: BUILDING_ID,
          unitId: 'unit-1',
          authorizedByPersonId: 'person-1',
          visitorName: 'Mariana López',
          reason: 'Visita familiar',
          validFrom: '2026-12-26T03:00:00.000Z',
          validTo: '2026-12-27T03:00:00.000Z',
          recurrence: null,
          status: 'programada',
        },
      ],
    });
  });

  it('devuelve array vacío cuando no hay visitas del día', async () => {
    queryRaw.mockResolvedValueOnce([{ allowed: true }]);
    queryRaw.mockResolvedValueOnce([]);

    const result = await service.getTodayVisits(porter, BUILDING_ID);

    expect(result).toEqual({ kind: 'ok', visits: [] });
  });

  it('no consulta datos del tablero sin turno autorizado', async () => {
    queryRaw.mockResolvedValueOnce([{ allowed: false }]);
    expect(await service.getBoard(porter, BUILDING_ID)).toEqual({
      kind: 'forbidden',
    });
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(findEntries).not.toHaveBeenCalled();
  });

  it('separa esperadas e ingresos abiertos y conserva ingresos de días anteriores', async () => {
    queryRaw.mockResolvedValueOnce([{ allowed: true }]);
    queryRaw.mockResolvedValueOnce([
      makeVisitRow(),
      makeVisitRow({ id: 'cancelled', status: 'cancelada' }),
      makeVisitRow({ id: 'started', status: 'en_curso' }),
    ]);
    findEntries.mockResolvedValueOnce([
      {
        id: 'entry-1',
        orgId: 'org-A',
        buildingId: BUILDING_ID,
        unitId: 'unit-1',
        passId: 'pass-1',
        staffId: 'staff-1',
        occurredAt: new Date('2026-12-20T01:00:00Z'),
        pass: { visit: { visitorName: 'Visita de ayer' } },
      },
    ]);
    const result = await service.getBoard(porter, BUILDING_ID);
    if (result.kind !== 'ok') throw new Error('Tablero no autorizado');
    expect(result.board.expected.map((visit) => visit.id)).toEqual(['visit-1']);
    expect(result.board.expectedCount).toBe(1);
    expect(result.board.insideCount).toBe(1);
    expect(result.board.inside[0]).toEqual({
      visitorName: 'Visita de ayer',
      entry: {
        id: 'entry-1',
        orgId: 'org-A',
        buildingId: BUILDING_ID,
        unitId: 'unit-1',
        passId: 'pass-1',
        staffId: 'staff-1',
        direction: 'in',
        closedAt: null,
        occurredAt: '2026-12-20T01:00:00.000Z',
      },
    });
    expect(findEntries).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          orgId: 'org-A',
          buildingId: BUILDING_ID,
          direction: 'IN',
          closedAt: null,
        },
      }),
    );
  });
});

import { ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { AuthenticatedUser } from '../models/auth-user.model.js';
import type { PorteriaService } from '../services/porteria.service.js';
import { PorteriaController } from './porteria.controller.js';

const porter: AuthenticatedUser = {
  authUserId: 'auth-porter-1',
  accountId: 'account-porter-1',
  personId: 'person-porter-1',
  orgId: 'org-A',
  roles: ['porter'],
};

const BUILDING_ID = 'ed1f1000-0000-4000-8000-000000000010';

describe('PorteriaController', () => {
  const getTodayVisits = vi.fn();
  const service = { getTodayVisits } as unknown as PorteriaService;
  const controller = new PorteriaController(service);

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('devuelve 200 con las visitas cuando el servicio retorna ok', async () => {
    getTodayVisits.mockResolvedValue({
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

    const result = await controller.getTodayVisits(porter, {
      buildingId: BUILDING_ID,
    });

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('visit-1');
    expect(getTodayVisits).toHaveBeenCalledWith(porter, BUILDING_ID);
  });

  it('devuelve 200 con array vacío cuando no hay visitas', async () => {
    getTodayVisits.mockResolvedValue({ kind: 'ok', visits: [] });

    const result = await controller.getTodayVisits(porter, {
      buildingId: BUILDING_ID,
    });

    expect(result).toEqual([]);
  });

  it('mapea forbidden a 403 ForbiddenException', async () => {
    getTodayVisits.mockResolvedValue({ kind: 'forbidden' });

    await expect(
      controller.getTodayVisits(porter, { buildingId: BUILDING_ID }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rechaza con 400 cuando buildingId falta', async () => {
    await expect(
      controller.getTodayVisits(porter, {}),
    ).rejects.toThrow(/buildingId/);
    expect(getTodayVisits).not.toHaveBeenCalled();
  });

  it('rechaza con 400 cuando buildingId no es UUID', async () => {
    await expect(
      controller.getTodayVisits(porter, { buildingId: 'no-uuid' }),
    ).rejects.toThrow(/buildingId/);
    expect(getTodayVisits).not.toHaveBeenCalled();
  });

  it('normaliza buildingId a minúsculas antes de llamar al servicio', async () => {
    getTodayVisits.mockResolvedValue({ kind: 'ok', visits: [] });

    await controller.getTodayVisits(porter, {
      buildingId: BUILDING_ID.toUpperCase(),
    });

    expect(getTodayVisits).toHaveBeenCalledWith(porter, BUILDING_ID);
  });
});

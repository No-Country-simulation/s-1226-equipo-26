
import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '../generated/prisma/client.js';
import { ActorKind } from '../generated/prisma/enums.js';
import { AuditService } from './audit.service.js';

describe('AuditService', () => {
  const service = new AuditService();

  it('registra un evento utilizando la transacción recibida', async () => {
    const create = vi.fn().mockResolvedValue({
      id: 'event-1',
    });

    const tx = {
      event: { create },
    } as unknown as Prisma.TransactionClient;

    const result = await service.emit(tx, {
      orgId: 'org-1',
      buildingId: 'building-1',
      unitId: 'unit-1',
      actorKind: ActorKind.USER,
      actorPersonId: 'person-1',
      entityType: 'unit',
      entityId: 'unit-1',
      action: 'created',
      payload: { code: '101' },
    });

    expect(create).toHaveBeenCalledWith({
      data: {
        orgId: 'org-1',
        buildingId: 'building-1',
        unitId: 'unit-1',
        actorKind: ActorKind.USER,
        actorPersonId: 'person-1',
        entityType: 'unit',
        entityId: 'unit-1',
        action: 'created',
        payload: { code: '101' },
      },
    });

    expect(result).toEqual({ id: 'event-1' });
  });

  it('admite eventos generados por el sistema', async () => {
    const create = vi.fn().mockResolvedValue({
      id: 'event-2',
    });

    const tx = {
      event: { create },
    } as unknown as Prisma.TransactionClient;

    await service.emit(tx, {
      orgId: 'org-1',
      actorKind: ActorKind.SYSTEM,
      entityType: 'organization',
      entityId: 'org-1',
      action: 'updated',
      payload: {},
    });

    expect(create).toHaveBeenCalledWith({
      data: {
        orgId: 'org-1',
        buildingId: null,
        unitId: null,
        actorKind: ActorKind.SYSTEM,
        actorPersonId: null,
        entityType: 'organization',
        entityId: 'org-1',
        action: 'updated',
        payload: {},
      },
    });
  });

  it('propaga el error si no se puede registrar el evento', async () => {
    const create = vi.fn().mockRejectedValue(
      new Error('Error de base de datos'),
    );

    const tx = {
      event: { create },
    } as unknown as Prisma.TransactionClient;

    await expect(
      service.emit(tx, {
        orgId: 'org-1',
        actorKind: ActorKind.SYSTEM,
        entityType: 'organization',
        entityId: 'org-1',
        action: 'updated',
        payload: {},
      }),
    ).rejects.toThrow('Error de base de datos');
  });
});

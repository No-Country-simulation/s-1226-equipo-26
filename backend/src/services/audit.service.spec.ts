
import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '../generated/prisma/client.js';
import { ActorKind } from '../generated/prisma/enums.js';
import type { EmitAuditEventInput } from '../models/audit-event.model.js';
import { AuditService } from './audit.service.js';

describe('AuditService', () => {
  const service = new AuditService();

  const userEvent: EmitAuditEventInput = {
    orgId: 'org-1',
    buildingId: 'building-1',
    unitId: 'unit-1',
    actorKind: ActorKind.USER,
    actorPersonId: 'person-1',
    entityType: 'unit',
    entityId: 'unit-1',
    action: 'created',
    payload: {
      code: '101',
    },
  };

  const systemEvent: EmitAuditEventInput = {
    orgId: 'org-1',
    actorKind: ActorKind.SYSTEM,
    entityType: 'organization',
    entityId: 'org-1',
    action: 'updated',
    payload: {},
  };

  // ==========================================
  // PRUEBA 1: EMISION ADMINISTRATIVA
  // ==========================================

  it('registra un evento de usuario mediante el emisor autorizado', async () => {
    const queryRaw = vi.fn().mockResolvedValue([
      { id: 'event-1' },
    ]);

    const findUniqueOrThrow = vi.fn().mockResolvedValue({
      id: 'event-1',
    });

    const create = vi.fn();

    const tx = {
      $queryRaw: queryRaw,
      event: {
        create,
        findUniqueOrThrow,
      },
    } as unknown as Prisma.TransactionClient;

    const result = await service.emit(tx, userEvent);

    expect(queryRaw).toHaveBeenCalledWith(
      expect.any(Array),
      'org-1',
      'building-1',
      'unit-1',
      'person-1',
      'unit',
      'unit-1',
      'created',
      JSON.stringify({ code: '101' }),
    );

    expect(findUniqueOrThrow).toHaveBeenCalledWith({
      where: {
        id: 'event-1',
      },
    });

    expect(create).not.toHaveBeenCalled();

    expect(result).toEqual({
      id: 'event-1',
    });
  });

  // ==========================================
  // PRUEBA 2: ERROR DEL EMISOR
  // ==========================================

  it('propaga los errores del emisor sin recurrir a inserciones directas', async () => {
    const queryRaw = vi.fn().mockRejectedValue(
      new Error('Actor no autorizado'),
    );

    const create = vi.fn();
    const findUniqueOrThrow = vi.fn();

    const tx = {
      $queryRaw: queryRaw,
      event: {
        create,
        findUniqueOrThrow,
      },
    } as unknown as Prisma.TransactionClient;

    await expect(
      service.emit(tx, userEvent),
    ).rejects.toThrow('Actor no autorizado');

    expect(create).not.toHaveBeenCalled();

    expect(findUniqueOrThrow).not.toHaveBeenCalled();
  });

  // ==========================================
  // PRUEBA 3: RESPUESTA INVALIDA DEL EMISOR
  // ==========================================

  it('rechaza una respuesta sin identificador de evento', async () => {
    const queryRaw = vi.fn().mockResolvedValue([]);

    const findUniqueOrThrow = vi.fn();

    const tx = {
      $queryRaw: queryRaw,
      event: {
        findUniqueOrThrow,
      },
    } as unknown as Prisma.TransactionClient;

    await expect(
      service.emit(tx, userEvent),
    ).rejects.toThrow(
      'El emisor de auditoría no devolvió un identificador',
    );

    expect(findUniqueOrThrow).not.toHaveBeenCalled();
  });

  // ==========================================
  // PRUEBA 4: EVENTOS DE SISTEMA
  // ==========================================

  it('conserva el registro de eventos internos de sistema', async () => {
    const create = vi.fn().mockResolvedValue({
      id: 'event-2',
    });

    const queryRaw = vi.fn();

    const tx = {
      $queryRaw: queryRaw,
      event: { create },
    } as unknown as Prisma.TransactionClient;

    const result = await service.emit(tx, systemEvent);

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

    expect(queryRaw).not.toHaveBeenCalled();

    expect(result).toEqual({
      id: 'event-2',
    });
  });

  // ==========================================
  // PRUEBA 5: ERROR DE EVENTO DE SISTEMA
  // ==========================================

  it('propaga el error si falla un evento interno de sistema', async () => {
    const create = vi.fn().mockRejectedValue(
      new Error('Error de base de datos'),
    );

    const tx = {
      event: { create },
    } as unknown as Prisma.TransactionClient;

    await expect(
      service.emit(tx, systemEvent),
    ).rejects.toThrow('Error de base de datos');
  });
});

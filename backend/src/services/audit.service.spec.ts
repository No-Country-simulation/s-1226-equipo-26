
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

  it('devuelve el ID operativo sin releer events', async () => {
    const queryRaw = vi.fn().mockResolvedValue([
      { id: 'event-operational-1' },
    ]);
    const findUniqueOrThrow = vi.fn();
    const findUnique = vi.fn();
    const create = vi.fn();

    const tx = {
      $queryRaw: queryRaw,
      event: { create, findUnique, findUniqueOrThrow },
    } as unknown as Prisma.TransactionClient;

    const result = await service.emit(tx, {
      orgId: 'org-1',
      buildingId: 'building-1',
      unitId: 'unit-1',
      actorKind: ActorKind.USER,
      actorPersonId: 'person-1',
      entityType: 'visit',
      entityId: 'visit-1',
      action: 'created',
      payload: { source: 'resident' },
    });

    expect(result).toEqual({ id: 'event-operational-1' });
    expect(queryRaw.mock.calls[0][0].join(' ')).toContain(
      'emit_operational_event',
    );
    expect(findUniqueOrThrow).not.toHaveBeenCalled();
    expect(findUnique).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('R-TIC-09 rutea ticket created al emisor operativo sin releer events', async () => {
    const queryRaw = vi.fn().mockResolvedValue([
      { id: 'event-ticket-1' },
    ]);
    const findUniqueOrThrow = vi.fn().mockResolvedValue({
      id: 'admin-event',
      action: 'created',
      payload: { source: 'admin' },
    });
    const create = vi.fn();

    const tx = {
      $queryRaw: queryRaw,
      event: { create, findUniqueOrThrow },
    } as unknown as Prisma.TransactionClient;

    // Literal contextual: hoy selecciona la sobrecarga administrativa; al mover
    // ticket al tipo operativo seleccionará la operativa, sin cambiar el test.
    const result = await service.emit(tx, {
      orgId: 'org-1',
      buildingId: 'building-1',
      unitId: 'unit-1',
      actorKind: ActorKind.USER,
      actorPersonId: 'person-1',
      entityType: 'ticket',
      entityId: 'ticket-1',
      action: 'created',
      payload: { source: 'resident' },
    });

    const sql = queryRaw.mock.calls[0]?.[0]?.join(' ') ?? '';

    expect.soft(sql).toContain('emit_operational_event');
    expect.soft(sql).not.toContain('emit_admin_event');
    expect.soft(result).toEqual({ id: 'event-ticket-1' });
    expect.soft(findUniqueOrThrow).not.toHaveBeenCalled();
    expect.soft(create).not.toHaveBeenCalled();
  });

  it('pasa el ámbito declarado separado para qr_pass rejected', async () => {
    const queryRaw = vi.fn().mockResolvedValue([
      { id: 'event-rejected-1' },
    ]);
    const findUniqueOrThrow = vi.fn();
    const findUnique = vi.fn();

    const tx = {
      $queryRaw: queryRaw,
      event: { findUnique, findUniqueOrThrow },
    } as unknown as Prisma.TransactionClient;

    const result = await service.emit(tx, {
      orgId: 'org-1',
      buildingId: 'real-building',
      unitId: 'real-unit',
      actorKind: ActorKind.USER,
      actorPersonId: 'person-1',
      entityType: 'qr_pass',
      entityId: 'pass-1',
      action: 'rejected',
      payload: { reason: 'building_mismatch' },
      declaredBuildingId: 'declared-building',
      declaredUnitId: 'declared-unit',
    });

    expect(result).toEqual({ id: 'event-rejected-1' });
    expect(queryRaw.mock.calls[0].slice(1)).toEqual([
      'org-1',
      'real-building',
      'real-unit',
      'person-1',
      'qr_pass',
      'pass-1',
      'rejected',
      JSON.stringify({ reason: 'building_mismatch' }),
      'declared-building',
      'declared-unit',
    ]);
    expect(findUniqueOrThrow).not.toHaveBeenCalled();
    expect(findUnique).not.toHaveBeenCalled();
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

  it('rechaza una respuesta operativa sin identificador', async () => {
    const queryRaw = vi.fn().mockResolvedValue([]);
    const findUniqueOrThrow = vi.fn();
    const tx = {
      $queryRaw: queryRaw,
      event: { findUniqueOrThrow },
    } as unknown as Prisma.TransactionClient;

    await expect(
      service.emit(tx, {
        orgId: 'org-1',
        buildingId: 'building-1',
        unitId: 'unit-1',
        actorKind: ActorKind.USER,
        actorPersonId: 'person-1',
        entityType: 'visit',
        entityId: 'visit-1',
        action: 'created',
        payload: {},
      }),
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

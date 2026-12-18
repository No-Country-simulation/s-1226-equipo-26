
import { randomUUID } from 'node:crypto';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from 'vitest';
import { ActorKind } from '../src/generated/prisma/enums.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { AuditService } from '../src/services/audit.service.js';
import { assertLocalDatabase } from '../src/config/local-database.js';

describe('AuditService (integration)', () => {
  let prisma: PrismaClient;
  const audit = new AuditService();

  // Conexión a PostgreSQL antes de ejecutar las pruebas.

  beforeAll(async () => {
    const databaseUrl = process.env.DIRECT_URL;

    assertLocalDatabase(databaseUrl);

    if (!databaseUrl) {
      throw new Error('DIRECT_URL no configurada');
    }

    prisma = new PrismaClient({
      adapter: new PrismaPg({
        connectionString: databaseUrl,
      }),
    });

    await prisma.$connect();
  });


  // Cerrar la conexión al terminar todas las pruebas.
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  // ==========================================
  // PRUEBA 1: REGISTRO REAL DE UN EVENTO
  // ==========================================

  it('registra un evento dentro de una transacción real', async () => {
    const orgId = randomUUID();

    const rollback = new Error('Rollback intencional de prueba');

    await expect(
      prisma.$transaction(async (tx) => {
        await tx.organization.create({
          data: {
            id: orgId,
            name: `Test Audit ${orgId}`,
          },
        });

        const event = await audit.emit(tx, {
          orgId,
          actorKind: ActorKind.SYSTEM,
          entityType: 'organization',
          entityId: orgId,
          action: 'created',
          payload: {
            source: 'integration-test',
          },
        });

        const savedEvent = await tx.event.findUnique({
          where: { id: event.id },
        });

        expect(savedEvent).not.toBeNull();
        expect(savedEvent?.orgId).toBe(orgId);
        expect(savedEvent?.entityType).toBe('organization');
        expect(savedEvent?.action).toBe('created');
        expect(savedEvent?.actorKind).toBe(ActorKind.SYSTEM);
        expect(savedEvent?.actorPersonId).toBeNull();
        expect(savedEvent?.payload).toEqual({
          source: 'integration-test',
        });

        // Revertimos los datos para no contaminar la auditoría.
        throw rollback;
      }),
    ).rejects.toBe(rollback);

    const organization = await prisma.organization.findUnique({
      where: { id: orgId },
    });

    const events = await prisma.event.count({
      where: { orgId },
    });

    expect(organization).toBeNull();
    expect(events).toBe(0);
  });

  // ==========================================
  // PRUEBA 2: ERROR REAL Y ROLLBACK AUTOMÁTICO
  // ==========================================

  it('revierte la operación de negocio si falla la auditoría', async () => {
    const orgId = randomUUID();
    const invalidOrgId = randomUUID();

    await expect(
      prisma.$transaction(async (tx) => {
        await tx.organization.create({
          data: {
            id: orgId,
            name: `Test Rollback ${orgId}`,
          },
        });

        // Intentamos registrar un evento asociado
        // a una organización que no existe.
        await audit.emit(tx, {
          orgId: invalidOrgId,
          actorKind: ActorKind.SYSTEM,
          entityType: 'organization',
          entityId: orgId,
          action: 'created',
          payload: {},
        });
      }),
    ).rejects.toMatchObject({
      code: 'P2003',
    });

    const organization = await prisma.organization.findUnique({
      where: { id: orgId },
    });

    const events = await prisma.event.count({
      where: { entityId: orgId },
    });

    expect(organization).toBeNull();
    expect(events).toBe(0);
  });
});

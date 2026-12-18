
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parse } from 'dotenv';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from 'vitest';

import {
  PrismaClient,
  type Prisma,
} from '../src/generated/prisma/client.js';

import { ActorKind } from '../src/generated/prisma/enums.js';
import { AuditService } from '../src/services/audit.service.js';
import { assertLocalDatabase } from '../src/config/local-database.js';

const seedId = (n: number): string =>
  `ed1f1000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('AuditService con RLS (integration)', () => {
  let prisma: PrismaClient;
  let authUserId: string;

  const audit = new AuditService();

  const orgId = seedId(1);
  const buildingId = seedId(10);
  const actorPersonId = seedId(401);

  beforeAll(async () => {
    const env = parse(readFileSync('.env'));

    const directUrl = process.env.DIRECT_URL;

    assertLocalDatabase(directUrl);

    if (!directUrl) {
      throw new Error('DIRECT_URL no configurada');
    }

    const url = new URL(directUrl);

    // Esta prueba utiliza exclusivamente Supabase local.
    if (url.port !== '54322') {
      throw new Error('Puerto de Supabase local incorrecto');
    }

    const password =
      process.env.EDIFLOW_APP_DB_PASSWORD ??
      env.EDIFLOW_APP_DB_PASSWORD;

    if (!password) {
      throw new Error(
        'Falta EDIFLOW_APP_DB_PASSWORD',
      );
    }

    authUserId =
      process.env.SEED_AUTH_ADMIN_A ??
      env.SEED_AUTH_ADMIN_A ??
      '';

    if (!authUserId) {
      throw new Error('Falta SEED_AUTH_ADMIN_A');
    }

    // Conectar realmente con el rol restringido.
    url.username = 'ediflow_app';
    url.password = encodeURIComponent(password);

    prisma = new PrismaClient({
      adapter: new PrismaPg({
        connectionString: url.toString(),
      }),
    });

    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  async function setContext(
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const claims = JSON.stringify({
      sub: authUserId,
      role: 'authenticated',
      org_id: orgId,
      app_roles: ['admin'],
    });

    await tx.$queryRaw`
      SELECT pg_catalog.set_config(
        'request.jwt.claims',
        ${claims},
        true
      )
    `;
  }

  async function createUnit(
    tx: Prisma.TransactionClient,
    unitId: string,
  ) {
    return tx.unit.create({
      data: {
        id: unitId,
        orgId,
        buildingId,
        code: `AUDIT-${unitId}`,
        isActive: true,
      },
    });
  }

  // ==========================================
  // PRUEBA 1: AUDITORIA AUTORIZADA
  // ==========================================

  it('registra una unidad y su evento utilizando el rol restringido', async () => {
    const unitId = randomUUID();

    const rollback = new Error(
      'Rollback intencional de prueba',
    );

    await expect(
      prisma.$transaction(async (tx) => {
        const roles = await tx.$queryRaw<
          {
            current_user: string;
            session_user: string;
            rls: boolean;
          }[]
        >`
          SELECT
            current_user,
            session_user,
            row_security_active(
              'public.events'::regclass
            ) AS rls
        `;

        expect(roles[0]).toEqual({
          current_user: 'ediflow_app',
          session_user: 'ediflow_app',
          rls: true,
        });

        await setContext(tx);

        const unit = await createUnit(tx, unitId);

        const event = await audit.emit(tx, {
          orgId,
          buildingId,
          unitId: unit.id,
          actorKind: ActorKind.USER,
          actorPersonId,
          entityType: 'unit',
          entityId: unit.id,
          action: 'created',
          payload: {
            code: unit.code,
          },
        });

        expect(event.id).toBeTruthy();
        expect(event.orgId).toBe(orgId);
        expect(event.entityId).toBe(unitId);
        expect(event.actorPersonId).toBe(actorPersonId);
        expect(event.action).toBe('created');

        throw rollback;
      }),
    ).rejects.toBe(rollback);

    await prisma.$transaction(async (tx) => {
      await setContext(tx);

      expect(
        await tx.unit.findUnique({
          where: { id: unitId },
        }),
      ).toBeNull();

      expect(
        await tx.event.count({
          where: { entityId: unitId },
        }),
      ).toBe(0);
    });
  });

  // ==========================================
  // PRUEBA 2: FALLO DE AUDITORIA Y ROLLBACK
  // ==========================================

  it('revierte la unidad si la auditoría rechaza al actor', async () => {
    const unitId = randomUUID();

    await expect(
      prisma.$transaction(async (tx) => {
        await setContext(tx);

        await createUnit(tx, unitId);

        await audit.emit(tx, {
          orgId,
          buildingId,
          unitId,
          actorKind: ActorKind.USER,

          // Persona incorrecta: residente Andes.
          actorPersonId: seedId(405),

          entityType: 'unit',
          entityId: unitId,
          action: 'created',
          payload: {},
        });
      }),
    ).rejects.toThrow();

    await prisma.$transaction(async (tx) => {
      await setContext(tx);

      expect(
        await tx.unit.findUnique({
          where: { id: unitId },
        }),
      ).toBeNull();

      expect(
        await tx.event.count({
          where: { entityId: unitId },
        }),
      ).toBe(0);
    });
  });
});

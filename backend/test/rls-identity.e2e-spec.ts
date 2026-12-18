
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

import { PrismaClient } from '../src/generated/prisma/client.js';

import type { AppRole } from '../src/models/auth-user.model.js';

import { RlsContextService } from '../src/services/rls-context.service.js';

import { RlsIdentityService } from '../src/services/rls-identity.service.js';

import { assertLocalDatabase } from '../src/config/local-database.js';

const seedId = (n: number): string =>
  `ed1f1000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('RlsIdentityService (integration)', () => {
  let prisma: PrismaClient;
  let service: RlsIdentityService;
  let env: Record<string, string>;

  beforeAll(async () => {
    env = parse(readFileSync('.env'));

    const directUrl = process.env.DIRECT_URL;

    assertLocalDatabase(directUrl);

    if (!directUrl) {
      throw new Error('DIRECT_URL no configurada');
    }

    const url = new URL(directUrl);

    if (url.port !== '54322') {
      throw new Error(
        'Puerto de Supabase local incorrecto',
      );
    }

    const password =
      process.env.EDIFLOW_APP_DB_PASSWORD ??
      env.EDIFLOW_APP_DB_PASSWORD;

    if (!password) {
      throw new Error(
        'Falta EDIFLOW_APP_DB_PASSWORD',
      );
    }

    url.username = 'ediflow_app';
    url.password = encodeURIComponent(password);

    prisma = new PrismaClient({
      adapter: new PrismaPg({
        connectionString: url.toString(),
      }),
    });

    await prisma.$connect();

    const rls = new RlsContextService(prisma);

    service = new RlsIdentityService(rls);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  function identity(
    key: string,
    org: number,
    roles: AppRole[],
  ) {
    const authUserId =
      process.env[key] ?? env[key];

    if (!authUserId) {
      throw new Error(`Falta ${key}`);
    }

    return {
      authUserId,
      orgId: seedId(org),
      roles,
    };
  }

  // ==========================================
  // CASOS DE IDENTIDAD Y AMBITO
  // ==========================================

  const cases = [
    {
      name: 'Admin A',
      key: 'SEED_AUTH_ADMIN_A',
      org: 1,
      role: 'admin',
      account: 601,
      person: 401,
      buildings: [10, 11],
    },
    {
      name: 'Admin C',
      key: 'SEED_AUTH_ADMIN_C',
      org: 2,
      role: 'admin',
      account: 602,
      person: 402,
      buildings: [12],
    },
    {
      name: 'Resident Andes',
      key: 'SEED_AUTH_RESIDENT_ANDES',
      org: 1,
      role: 'resident',
      account: 605,
      person: 405,
      buildings: [10],
    },
    {
      name: 'Resident B',
      key: 'SEED_AUTH_RESIDENT_B',
      org: 1,
      role: 'resident',
      account: 606,
      person: 406,
      buildings: [11],
    },
    {
      name: 'Resident C',
      key: 'SEED_AUTH_RESIDENT_C',
      org: 2,
      role: 'resident',
      account: 607,
      person: 407,
      buildings: [12],
    },
  ] as const;

  it.each(cases)(
    'resuelve identidad y edificios de $name',
    async (item) => {
      const input = identity(
        item.key,
        item.org,
        [item.role],
      );

      const account =
        await service.resolveAccount(input);

      expect(account).toEqual({
        authUserId: input.authUserId,
        accountId: seedId(item.account),
        personId: seedId(item.person),
        orgId: seedId(item.org),
        roles: [item.role],
      });

      const session =
        await service.resolveSession(input);

      expect(session).toEqual({
        user: account,
        buildingIds: item.buildings.map(seedId),
      });
    },
  );

  // ==========================================
  // ORGANIZACION INCORRECTA
  // ==========================================

  it('rechaza una organizacion que no corresponde a la cuenta', async () => {
    const input = identity(
      'SEED_AUTH_ADMIN_A',
      2,
      ['admin'],
    );

    expect(
      await service.resolveAccount(input),
    ).toBeNull();

    expect(
      await service.resolveSession(input),
    ).toBeNull();
  });

  // ==========================================
  // ESCALADA DE PRIVILEGIOS
  // ==========================================

  it('descarta un rol adicional no asignado a la cuenta', async () => {
    const input = identity(
      'SEED_AUTH_RESIDENT_ANDES',
      1,
      ['resident', 'admin'],
    );

    const session =
      await service.resolveSession(input);

    expect(session?.user.roles).toEqual([
      'resident',
    ]);

    expect(session?.buildingIds).toEqual([
      seedId(10),
    ]);
  });

  it('rechaza una identidad sin roles autorizados', async () => {
    const input = identity(
      'SEED_AUTH_RESIDENT_ANDES',
      1,
      ['admin'],
    );

    expect(
      await service.resolveAccount(input),
    ).toBeNull();

    expect(
      await service.resolveSession(input),
    ).toBeNull();
  });

  // ==========================================
  // LIMPIEZA DEL CONTEXTO
  // ==========================================

  it('no conserva el contexto fuera de la transaccion', async () => {
    const input = identity(
      'SEED_AUTH_ADMIN_A',
      1,
      ['admin'],
    );

    const session =
      await service.resolveSession(input);

    expect(session).not.toBeNull();

    const buildings =
      await prisma.building.findMany({
        select: {
          id: true,
        },
      });

    expect(buildings).toEqual([]);
  });
});

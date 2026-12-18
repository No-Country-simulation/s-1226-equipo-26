
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from 'vitest';

import {
  PrismaPg,
} from '@prisma/adapter-pg';

import {
  PrismaClient,
  type Prisma,
} from '../src/generated/prisma/client.js';

import {
  assertLocalDatabase,
} from '../src/config/local-database.js';

import {
  RlsContextService,
} from '../src/services/rls-context.service.js';

import type {
  AuthenticatedUser,
} from '../src/models/auth-user.model.js';

const adminA: AuthenticatedUser = {
  authUserId:
    '00000000-0000-4000-8000-000000000001',
  accountId:
    '00000000-0000-4000-8000-000000000002',
  personId:
    '00000000-0000-4000-8000-000000000003',
  orgId:
    'ed1f1000-0000-4000-8000-000000000001',
  roles: ['admin'],
};

const adminC: AuthenticatedUser = {
  authUserId:
    '00000000-0000-4000-8000-000000000004',
  accountId:
    '00000000-0000-4000-8000-000000000005',
  personId:
    '00000000-0000-4000-8000-000000000006',
  orgId:
    'ed1f1000-0000-4000-8000-000000000002',
  roles: ['admin'],
};

async function readContext(
  client: Pick<
    Prisma.TransactionClient,
    '$queryRaw'
  >,
) {
  const rows = await client.$queryRaw<
    Array<{
      claims: string | null;
      pid: number;
    }>
  >`
    SELECT
      NULLIF(
        current_setting(
          'request.jwt.claims',
          true
        ),
        ''
      ) AS claims,
      pg_backend_pid() AS pid
  `;

  return rows[0]!;
}

describe('RlsContextService (integration)', () => {
  let prisma: PrismaClient;
  let service: RlsContextService;

  beforeAll(async () => {
    const databaseUrl =
      process.env.DATABASE_URL;

    assertLocalDatabase(databaseUrl);

    prisma = new PrismaClient({
      adapter: new PrismaPg({
        connectionString: databaseUrl,
        max: 1,
      }),
    });

    await prisma.$connect();

    service = new RlsContextService(prisma);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('establece los claims dentro de la transaccion', async () => {
    const result = await service.run(
      adminA,
      async (tx) => readContext(tx),
    );

    expect(result.claims).not.toBeNull();

    expect(
      JSON.parse(result.claims!),
    ).toEqual({
      sub: adminA.authUserId,
      role: 'authenticated',
      org_id: adminA.orgId,
      app_roles: ['admin'],
    });
  });

  it('elimina los claims despues del commit', async () => {
    const inside = await service.run(
      adminA,
      async (tx) => readContext(tx),
    );

    const outside =
      await readContext(prisma);

    expect(outside.pid).toBe(inside.pid);

    expect(outside.claims).toBeNull();
  });

  it('no mezcla identidades al reutilizar la conexion', async () => {
    const first = await service.run(
      adminA,
      async (tx) => readContext(tx),
    );

    const second = await service.run(
      adminC,
      async (tx) => readContext(tx),
    );

    expect(second.pid).toBe(first.pid);

    expect(
      JSON.parse(first.claims!),
    ).toMatchObject({
      sub: adminA.authUserId,
      org_id: adminA.orgId,
    });

    expect(
      JSON.parse(second.claims!),
    ).toMatchObject({
      sub: adminC.authUserId,
      org_id: adminC.orgId,
    });

    const outside =
      await readContext(prisma);

    expect(outside.claims).toBeNull();
  });

  it('elimina los claims despues de un rollback', async () => {
    const rollback = new Error(
      'Rollback intencional',
    );

    let transactionPid:
      number | undefined;

    await expect(
      service.run(
        adminA,
        async (tx) => {
          const inside =
            await readContext(tx);

          transactionPid = inside.pid;

          expect(
            inside.claims,
          ).not.toBeNull();

          throw rollback;
        },
      ),
    ).rejects.toBe(rollback);

    const outside =
      await readContext(prisma);

    expect(outside.pid)
      .toBe(transactionPid);

    expect(outside.claims).toBeNull();
  });
});

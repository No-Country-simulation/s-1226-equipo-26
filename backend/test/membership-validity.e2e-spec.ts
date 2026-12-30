import { randomUUID } from 'node:crypto';

import type {
  INestApplication,
} from '@nestjs/common';

import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';

import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import request from 'supertest';
import type { App } from 'supertest/types.js';

import { AppModule } from '../src/app.module.js';

import {
  PrismaClient,
  type Prisma,
} from '../src/generated/prisma/client.js';

import {
  MembershipRole,
} from '../src/generated/prisma/enums.js';

import {
  SUPABASE_CLIENT,
} from '../src/config/supabase.provider.js';

import {
  assertLocalDatabase,
} from '../src/config/local-database.js';

import type {
  AuthenticatedUser,
} from '../src/models/auth-user.model.js';

import {
  RlsContextService,
} from '../src/services/rls-context.service.js';

import {
  PrismaService,
} from '../src/services/prisma.service.js';

import {
  AuditService,
} from '../src/services/audit.service.js';

const ISSUER =
  'http://127.0.0.1:54321/auth/v1';

const ids = {
  org: randomUUID(),
  building: randomUUID(),
  unit: randomUUID(),
  expiryUnit: randomUUID(),

  adminPerson: randomUUID(),
  adminAccount: randomUUID(),
  adminAuth: randomUUID(),

  residentPerson: randomUUID(),
  residentAccount: randomUUID(),
  residentAuth: randomUUID(),

  firstMembership: randomUUID(),
  secondMembership: randomUUID(),
  thirdMembership: randomUUID(),
  expiryMembership: randomUUID(),
};

function dateOnly(value: string): Date {
  return new Date(`${value}T00:00:00Z`);
}

async function relativeDate(
  db: Prisma.TransactionClient,
  days: number,
): Promise<Date> {
  const [row] = await db.$queryRaw<
    { day: string }[]
  >`
    SELECT to_char(
      (
        now() AT TIME ZONE
        'America/Argentina/Buenos_Aires'
      )::date + ${days}::integer,
      'YYYY-MM-DD'
    ) AS day
  `;

  if (!row) {
    throw new Error(
      'No se pudo obtener la fecha local',
    );
  }

  return dateOnly(row.day);
}

type Identity = Pick<
  AuthenticatedUser,
  'authUserId' | 'orgId' | 'roles'
>;

// Las operaciones HTTP exitosas se revierten
// despues de ejecutarse realmente.
//
// Esto conserva la auditoria append-only
// sin dejar eventos temporales.

class RollbackRlsContextService
  extends RlsContextService {

  override async run<T>(
    identity: Identity,
    operation: (
      tx: Prisma.TransactionClient,
    ) => Promise<T>,
  ): Promise<T> {
    const rollback = new Error(
      'Rollback intencional de prueba',
    );

    let result!: T;

    try {
      return await super.run(
        identity,
        async (tx) => {
          result = await operation(tx);
          throw rollback;
        },
      );
    } catch (error) {
      if (error === rollback) {
        return result;
      }

      throw error;
    }
  }
}

describe('ED-114 Vigencia de membresias (e2e)', () => {
  let app: INestApplication<App>;
  let fixtureDb: PrismaClient;

  beforeAll(async () => {
    const directUrl = process.env.DIRECT_URL;
    const runtimeUrl = process.env.DATABASE_URL;

    assertLocalDatabase(directUrl);
    assertLocalDatabase(runtimeUrl);

    if (!directUrl || !runtimeUrl) {
      throw new Error(
        'Faltan conexiones de PostgreSQL',
      );
    }

    const direct = new URL(directUrl);
    const runtime = new URL(runtimeUrl);

    if (
      direct.username !== 'postgres' ||
      runtime.username !== 'ediflow_app' ||
      direct.port !== '54322' ||
      runtime.port !== '54322' ||
      direct.hostname !== runtime.hostname ||
      direct.pathname !== runtime.pathname
    ) {
      throw new Error(
        'Se requiere Supabase local con conexiones separadas',
      );
    }

    fixtureDb = new PrismaClient({
      adapter: new PrismaPg({
        connectionString: directUrl,
      }),
    });

    await fixtureDb.$connect();

    await fixtureDb.$transaction(async (tx) => {
      await tx.organization.create({
        data: {
          id: ids.org,
          name: `ED114-validity-${ids.org}`,
        },
      });

      await tx.building.create({
        data: {
          id: ids.building,
          orgId: ids.org,
          name: 'Edificio de prueba',
          address: 'Direccion de prueba',
        },
      });

      await tx.unit.createMany({
        data: [
          {
            id: ids.unit,
            orgId: ids.org,
            buildingId: ids.building,
            code: '101',
          },
          {
            id: ids.expiryUnit,
            orgId: ids.org,
            buildingId: ids.building,
            code: '102',
          },
        ],
      });

      await tx.person.createMany({
        data: [
          {
            id: ids.adminPerson,
            orgId: ids.org,
            fullName: 'Admin de prueba',
          },
          {
            id: ids.residentPerson,
            orgId: ids.org,
            fullName: 'Residente de prueba',
          },
        ],
      });

      await tx.account.createMany({
        data: [
          {
            id: ids.adminAccount,
            orgId: ids.org,
            personId: ids.adminPerson,
            authUserId: ids.adminAuth,
          },
          {
            id: ids.residentAccount,
            orgId: ids.org,
            personId: ids.residentPerson,
            authUserId: ids.residentAuth,
          },
        ],
      });

      await tx.accountRole.createMany({
        data: [
          {
            orgId: ids.org,
            accountId: ids.adminAccount,
            roleCode: 'admin',
          },
          {
            orgId: ids.org,
            accountId: ids.residentAccount,
            roleCode: 'resident',
          },
        ],
      });

      await tx.unitMembership.createMany({
        data: [
          {
            id: ids.firstMembership,
            unitId: ids.unit,
            role: MembershipRole.OWNER,
            validFrom: dateOnly('2031-01-01'),
            validTo: dateOnly('2031-02-01'),
          },
          {
            id: ids.secondMembership,
            unitId: ids.unit,
            role: MembershipRole.TENANT,
            validFrom: dateOnly('2031-04-01'),
            validTo: dateOnly('2031-06-01'),
          },
          {
            id: ids.thirdMembership,
            unitId: ids.unit,
            role: MembershipRole.TENANT,
            validFrom: dateOnly('2031-08-01'),
            validTo: dateOnly('2031-10-01'),
          },
          {
            id: ids.expiryMembership,
            unitId: ids.expiryUnit,
            role: MembershipRole.TENANT,
            validFrom: await relativeDate(tx, -3),
            validTo: await relativeDate(tx, 2),
          },
        ].map((membership) => ({
          ...membership,
          orgId: ids.org,
          buildingId: ids.building,
          personId: ids.residentPerson,
        })),
      });
    });

    vi.stubEnv(
      'SUPABASE_JWT_ISSUER',
      ISSUER,
    );

    const moduleFixture =
      await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(SUPABASE_CLIENT)
        .useValue({
          auth: {
            getClaims: async (token: string) => {
              if (
                token !== 'admin' &&
                token !== 'resident'
              ) {
                return {
                  data: null,
                  error: {
                    message: 'Invalid JWT',
                    status: 401,
                  },
                };
              }

              return {
                error: null,
                data: {
                  claims: {
                    sub: token === 'admin'
                      ? ids.adminAuth
                      : ids.residentAuth,
                    iss: ISSUER,
                    aud: ['authenticated'],
                    role: 'authenticated',
                    exp:
                      Math.floor(Date.now() / 1000)
                      + 3600,
                    org_id: ids.org,
                    app_roles: [token],
                  },
                },
              };
            },
          },
        })
        .overrideProvider(RlsContextService)
        .useFactory({
          factory: (prisma: PrismaService) =>
            new RollbackRlsContextService(prisma),
          inject: [PrismaService],
        })
        .compile();

    app = moduleFixture.createNestApplication();

    await app.init();
  });

  function updateMembership(
    membershipId: string,
    validTo: string,
  ) {
    return request(app.getHttpServer())
      .patch(
        `/units/${ids.unit}/memberships/${membershipId}`,
      )
      .set('Authorization', 'Bearer admin')
      .send({ validTo });
  }

  // ==========================================
  // EXTENSIONES DE VIGENCIA
  // ==========================================

  it('permite extender una membresia sin superposiciones', async () => {
    const response = await updateMembership(
      ids.firstMembership,
      '2031-03-01',
    ).expect(200);

    expect(response.body).toMatchObject({
      id: ids.firstMembership,
      personId: ids.residentPerson,
      role: 'owner',
      validFrom: '2031-01-01',
      validTo: '2031-03-01',
    });
  });

  it('permite extender hasta el inicio de otra membresia', async () => {
    const response = await updateMembership(
      ids.firstMembership,
      '2031-04-01',
    ).expect(200);

    expect(response.body).toMatchObject({
      validTo: '2031-04-01',
    });
  });

  it('rechaza extensiones superpuestas con otro rol', async () => {
    await updateMembership(
      ids.firstMembership,
      '2031-04-02',
    ).expect(409);
  });

  it('rechaza extensiones superpuestas con el mismo rol', async () => {
    await updateMembership(
      ids.secondMembership,
      '2031-08-02',
    ).expect(409);
  });

  it('rechaza fechas de fin anteriores o iguales al inicio', async () => {
    await updateMembership(
      ids.firstMembership,
      '2031-01-01',
    ).expect(400);
  });

  it('permite reducir la vigencia', async () => {
    const response = await updateMembership(
      ids.firstMembership,
      '2031-01-15',
    ).expect(200);

    expect(response.body).toMatchObject({
      validTo: '2031-01-15',
    });
  });

  it('permite corregir Desde sin modificar Hasta', async () => {
    const response = await request(app.getHttpServer())
      .patch(`/units/${ids.unit}/memberships/${ids.firstMembership}`)
      .set('Authorization', 'Bearer admin')
      .send({ validFrom: '2030-12-15' })
      .expect(200);

    expect(response.body).toMatchObject({
      validFrom: '2030-12-15',
      validTo: '2031-02-01',
    });
  });

  it('rechaza Desde igual o posterior a Hasta', async () => {
    await request(app.getHttpServer())
      .patch(`/units/${ids.unit}/memberships/${ids.firstMembership}`)
      .set('Authorization', 'Bearer admin')
      .send({ validFrom: '2031-02-01' })
      .expect(400);
  });

  it('rechaza Desde si invade otra membresia', async () => {
    await request(app.getHttpServer())
      .patch(`/units/${ids.unit}/memberships/${ids.secondMembership}`)
      .set('Authorization', 'Bearer admin')
      .send({ validFrom: '2031-01-15' })
      .expect(409);
  });

  it('rechaza una edición sin fechas', async () => {
    await request(app.getHttpServer())
      .patch(`/units/${ids.unit}/memberships/${ids.firstMembership}`)
      .set('Authorization', 'Bearer admin')
      .send({})
      .expect(400);
  });

  it('permite quitar Hasta cuando no hay otra vigencia posterior', async () => {
    const response = await request(app.getHttpServer())
      .patch(`/units/${ids.unit}/memberships/${ids.thirdMembership}`)
      .set('Authorization', 'Bearer admin')
      .send({ validTo: null })
      .expect(200);

    expect(response.body).toMatchObject({
      validFrom: '2031-08-01',
      validTo: null,
    });
  });

  it('no emite auditoria cuando validTo no cambia', async () => {
    const audit = vi.spyOn(
      app.get(AuditService),
      'emit',
    );

    try {
      await updateMembership(
        ids.firstMembership,
        '2031-02-01',
      ).expect(200);

      expect(audit).not.toHaveBeenCalled();
    } finally {
      audit.mockRestore();
    }
  });

  // ==========================================
  // REVOCACION DE ACCESO POR VENCIMIENTO
  // ==========================================

  it('una membresia vencida revoca el acceso RLS a la unidad', async () => {
    const rls = app.get(RlsContextService);

    const identity: Identity = {
      authUserId: ids.residentAuth,
      orgId: ids.org,
      roles: ['resident'],
    };

    async function readUnit() {
      return rls.run(
        identity,
        async (tx) => {
          const connection =
            await tx.$queryRaw<
              {
                role: string;
                rls: boolean;
              }[]
            >`
              SELECT
                current_user AS role,
                row_security_active(
                  'public.units'::regclass
                ) AS rls
            `;

          expect(connection[0]).toEqual({
            role: 'ediflow_app',
            rls: true,
          });

          return tx.unit.findFirst({
            where: {
              id: ids.expiryUnit,
              orgId: ids.org,
            },
          });
        },
      );
    }

    // Membresia vigente.

    expect(await readUnit()).toMatchObject({
      id: ids.expiryUnit,
    });

    // Alcanzar la fecha limite.

    await fixtureDb.unitMembership.update({
      where: {
        id: ids.expiryMembership,
      },
      data: {
        validTo: await relativeDate(fixtureDb, 0),
      },
    });

    expect(await readUnit()).toBeNull();

    // Membresia vencida desde ayer.

    await fixtureDb.unitMembership.update({
      where: {
        id: ids.expiryMembership,
      },
      data: {
        validTo: await relativeDate(fixtureDb, -1),
      },
    });

    expect(await readUnit()).toBeNull();
  });

  // ==========================================
  // LIMPIEZA DE FIXTURES
  // ==========================================

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      try {
        if (fixtureDb) {
          await fixtureDb.$transaction(
            async (tx) => {
              await tx.unitMembership.deleteMany({
                where: { orgId: ids.org },
              });

              await tx.accountRole.deleteMany({
                where: { orgId: ids.org },
              });

              await tx.account.deleteMany({
                where: { orgId: ids.org },
              });

              await tx.person.deleteMany({
                where: { orgId: ids.org },
              });

              await tx.unit.deleteMany({
                where: { orgId: ids.org },
              });

              await tx.building.deleteMany({
                where: { orgId: ids.org },
              });

              await tx.organization.deleteMany({
                where: { id: ids.org },
              });
            },
          );
        }
      } finally {
        await fixtureDb?.$disconnect();
        vi.unstubAllEnvs();
      }
    }
  });
});

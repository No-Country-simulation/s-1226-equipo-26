
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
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
import { PrismaClient } from '../src/generated/prisma/client.js';
import { SUPABASE_CLIENT } from '../src/config/supabase.provider.js';
import { assertLocalDatabase } from '../src/config/local-database.js';

const ISSUER =
  'http://127.0.0.1:54321/auth/v1';

const TOKEN = 'test-porter-lifecycle';

// Identificadores exclusivos de esta suite.

const ids = {
  org: randomUUID(),
  building: randomUUID(),
  otherBuilding: randomUUID(),
  unit: randomUUID(),
  otherUnit: randomUUID(),
  person: randomUUID(),
  account: randomUUID(),
  authUser: randomUUID(),
  staff: randomUUID(),
  shift: randomUUID(),
};

const HOUR = 60 * 60 * 1000;

describe('Porteria y revocacion de permisos (e2e)', () => {
  let app: INestApplication<App>;
  let fixtureDb: PrismaClient;

  // ==========================================
  // 1. PREPARAR DATOS DE PRUEBA
  // ==========================================

  beforeAll(async () => {
    const directUrl = process.env.DIRECT_URL;
    const databaseUrl = process.env.DATABASE_URL;

    assertLocalDatabase(directUrl);
    assertLocalDatabase(databaseUrl);

    if (!directUrl || !databaseUrl) {
      throw new Error(
        'Faltan las conexiones de PostgreSQL',
      );
    }

    const direct = new URL(directUrl);
    const runtime = new URL(databaseUrl);

    if (
      direct.username !== 'postgres' ||
      runtime.username !== 'ediflow_app' ||
      direct.port !== '54322' ||
      runtime.port !== '54322' ||
      direct.hostname !== runtime.hostname ||
      direct.pathname !== runtime.pathname
    ) {
      throw new Error(
        'Las pruebas requieren Supabase local y conexiones separadas',
      );
    }

    // Conexion privilegiada exclusivamente
    // para crear y limpiar fixtures.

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
          name: `Test porteria ${ids.org}`,
        },
      });

      await tx.building.createMany({
        data: [
          {
            id: ids.building,
            orgId: ids.org,
            name: 'Edificio asignado',
            address: 'Direccion de prueba',
            isActive: true,
          },
          {
            id: ids.otherBuilding,
            orgId: ids.org,
            name: 'Edificio no asignado',
            address: 'Direccion de prueba',
            isActive: true,
          },
        ],
      });

      await tx.unit.createMany({
        data: [
          {
            id: ids.unit,
            orgId: ids.org,
            buildingId: ids.building,
            code: '101',
            isActive: true,
          },
          {
            id: ids.otherUnit,
            orgId: ids.org,
            buildingId: ids.otherBuilding,
            code: '201',
            isActive: true,
          },
        ],
      });

      await tx.person.create({
        data: {
          id: ids.person,
          orgId: ids.org,
          fullName: 'Portero de prueba',
          isActive: true,
        },
      });

      await tx.account.create({
        data: {
          id: ids.account,
          orgId: ids.org,
          personId: ids.person,
          authUserId: ids.authUser,
          isActive: true,
        },
      });

      await tx.accountRole.create({
        data: {
          orgId: ids.org,
          accountId: ids.account,
          roleCode: 'porter',
        },
      });

      await tx.staff.create({
        data: {
          id: ids.staff,
          orgId: ids.org,
          buildingId: ids.building,
          personId: ids.person,
          position: 'Portero',
          isActive: true,
        },
      });

      // Inicialmente el turno todavia no empieza.

      const now = Date.now();

      await tx.shift.create({
        data: {
          id: ids.shift,
          orgId: ids.org,
          buildingId: ids.building,
          staffId: ids.staff,
          startsAt: new Date(now + HOUR),
          endsAt: new Date(now + 2 * HOUR),
        },
      });
    });

    // ========================================
    // 2. PREPARAR NESTJS Y AUTENTICACION
    // ========================================

    vi.stubEnv(
      'SUPABASE_JWT_ISSUER',
      ISSUER,
    );

    const getClaims = vi.fn(
      async (token: string) => {
        if (token !== TOKEN) {
          return {
            data: null,
            error: {
              message: 'Invalid JWT',
              status: 401,
            },
          };
        }

        return {
          data: {
            claims: {
              sub: ids.authUser,
              iss: ISSUER,
              aud: ['authenticated'],
              role: 'authenticated',
              exp: Math.floor(Date.now() / 1000) + 3600,
              org_id: ids.org,
              app_roles: ['porter'],
            },
          },
          error: null,
        };
      },
    );

    const moduleFixture =
      await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(SUPABASE_CLIENT)
        .useValue({
          auth: {
            getClaims,
          },
        })
        .compile();

    app = moduleFixture.createNestApplication();

    await app.init();
  });

  // ==========================================
  // 3. FUNCIONES AUXILIARES
  // ==========================================

  function session(buildingId?: string) {
    return request(app.getHttpServer())
      .post('/auth/session')
      .set(
        'Authorization',
        `Bearer ${TOKEN}`,
      )
      .send(
        buildingId === undefined
          ? {}
          : { buildingId },
      );
  }

  function expectedSession(
    buildingIds: string[],
    activeBuildingId: string | null,
  ) {
    return {
      accountId: ids.account,
      personId: ids.person,
      orgId: ids.org,
      appRoles: ['porter'],
      buildingIds,
      activeBuildingId,
    };
  }

  // ==========================================
  // 4. CICLO DE VIDA DEL TURNO
  // ==========================================

  it('otorga y revoca acceso segun el turno vigente', async () => {
    // Turno futuro: la identidad es valida,
    // pero todavia no puede operar.

    await session()
      .expect(200)
      .expect(expectedSession([], null));

    await session(ids.building)
      .expect(403);

    // Activar temporalmente el turno de prueba.

    const now = Date.now();

    await fixtureDb.shift.update({
      where: {
        id: ids.shift,
      },
      data: {
        startsAt: new Date(now - HOUR),
        endsAt: new Date(now + HOUR),
      },
    });

    // El edificio asignado queda disponible.

    await session()
      .expect(200)
      .expect(
        expectedSession(
          [ids.building],
          ids.building,
        ),
      );

    await session(ids.building)
      .expect(200)
      .expect(
        expectedSession(
          [ids.building],
          ids.building,
        ),
      );

    // No puede acceder a otro edificio,
    // aunque pertenezca a la misma organizacion.

    await session(ids.otherBuilding)
      .expect(403);

    // Simular la finalizacion del turno.

    await fixtureDb.shift.update({
      where: {
        id: ids.shift,
      },
      data: {
        startsAt: new Date(now - 2 * HOUR),
        endsAt: new Date(now - HOUR),
      },
    });

    // El mismo token ya no otorga acceso.

    await session()
      .expect(200)
      .expect(expectedSession([], null));

    await session(ids.building)
      .expect(403);
  });

  it('TC-MT-01 y TC-MT-02: porteria solo consulta unidades del edificio autorizado', async () => {
    const authorization = `Bearer ${TOKEN}`;

    const now = Date.now();

    // Activar el turno del portero.

    await fixtureDb.shift.update({
      where: {
        id: ids.shift,
      },
      data: {
        startsAt: new Date(now - HOUR),
        endsAt: new Date(now + HOUR),
      },
    });

    // Listado general: solo la unidad autorizada.

    const response = await request(
      app.getHttpServer(),
    )
      .get('/units')
      .set('Authorization', authorization)
      .expect(200);

    expect(response.body).toMatchObject({
      items: [
        {
          id: ids.unit,
          buildingId: ids.building,
          code: '101',
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    });

    // Listado filtrado por edificio autorizado.

    await request(app.getHttpServer())
      .get('/units')
      .query({
        buildingId: ids.building,
      })
      .set('Authorization', authorization)
      .expect(200)
      .expect((result) => {
        expect(result.body).toMatchObject({
          total: 1,
        });
      });

    // Consulta individual autorizada.

    await request(app.getHttpServer())
      .get(`/units/${ids.unit}`)
      .set('Authorization', authorization)
      .expect(200)
      .expect((result) => {
        expect(result.body).toMatchObject({
          id: ids.unit,
          buildingId: ids.building,
        });
      });

    // Edificio no autorizado.

    await request(app.getHttpServer())
      .get('/units')
      .query({
        buildingId: ids.otherBuilding,
      })
      .set('Authorization', authorization)
      .expect(404);

    // Unidad de otro edificio.

    await request(app.getHttpServer())
      .get(`/units/${ids.otherUnit}`)
      .set('Authorization', authorization)
      .expect(404);

    // Finalizar temporalmente el turno.

    await fixtureDb.shift.update({
      where: {
        id: ids.shift,
      },
      data: {
        startsAt: new Date(now - 2 * HOUR),
        endsAt: new Date(now - HOUR),
      },
    });

    // El mismo token pierde acceso a las unidades.

    await request(app.getHttpServer())
      .get('/units')
      .set('Authorization', authorization)
      .expect(200)
      .expect({
        items: [],
        total: 0,
        page: 1,
        pageSize: 20,
      });

    await request(app.getHttpServer())
      .get(`/units/${ids.unit}`)
      .set('Authorization', authorization)
      .expect(404);
  });

  it('porteria no puede crear ni editar unidades aunque tenga turno vigente', async () => {
    const authorization = `Bearer ${TOKEN}`;

    const now = Date.now();

    await fixtureDb.shift.update({
      where: {
        id: ids.shift,
      },
      data: {
        startsAt: new Date(now - HOUR),
        endsAt: new Date(now + HOUR),
      },
    });

    await request(app.getHttpServer())
      .post('/units')
      .set('Authorization', authorization)
      .send({
        buildingId: ids.building,
        code: '999',
      })
      .expect(403);

    await request(app.getHttpServer())
      .patch(`/units/${ids.unit}`)
      .set('Authorization', authorization)
      .send({
        code: '999',
      })
      .expect(403);

    // La lectura de unidades no habilita
    // la consulta administrativa de membresias.

    await request(app.getHttpServer())
      .get(`/units/${ids.unit}/memberships`)
      .set('Authorization', authorization)
      .expect(403);

    const unit = await fixtureDb.unit.findUnique({
      where: {
        id: ids.unit,
      },
    });

    expect(unit?.code).toBe('101');

    expect(
      await fixtureDb.unit.count({
        where: {
          orgId: ids.org,
          code: '999',
        },
      }),
    ).toBe(0);
  });

  // ==========================================
  // 5. REVOCACION DE IDENTIDAD Y ROL
  // ==========================================

  it('rechaza el mismo token si se desactiva la cuenta o se revoca el rol', async () => {
    await session().expect(200);

    // Desactivar la cuenta.

    await fixtureDb.account.update({
      where: {
        id: ids.account,
      },
      data: {
        isActive: false,
      },
    });

    await session().expect(403);

    // Reactivar la cuenta.

    await fixtureDb.account.update({
      where: {
        id: ids.account,
      },
      data: {
        isActive: true,
      },
    });

    await session().expect(200);

    // Desactivar la persona vinculada.

    await fixtureDb.person.update({
      where: {
        id: ids.person,
      },
      data: {
        isActive: false,
      },
    });

    await session().expect(403);

    // Reactivar la persona.

    await fixtureDb.person.update({
      where: {
        id: ids.person,
      },
      data: {
        isActive: true,
      },
    });

    await session().expect(200);

    // Revocar el rol administrativo de la cuenta
    // de prueba: en este caso, el rol porter.



    const removed =
      await fixtureDb.accountRole.deleteMany({
        where: {
          orgId: ids.org,
          accountId: ids.account,
          roleCode: 'porter',
        },
      });

    expect(removed.count).toBe(1);

    // El token conserva el claim porter,
    // pero la base ya no reconoce ese permiso.

    await session().expect(403);
  });

  // ==========================================
  // 6. LIMPIEZA DE FIXTURES
  // ==========================================

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      try {
        if (fixtureDb) {
          await fixtureDb.$transaction(
            async (tx) => {
              await tx.shift.deleteMany({
                where: { id: ids.shift },
              });

              await tx.staff.deleteMany({
                where: { id: ids.staff },
              });

              await tx.accountRole.deleteMany({
                where: {
                  orgId: ids.org,
                  accountId: ids.account,
                },
              });

              await tx.account.deleteMany({
                where: { id: ids.account },
              });

              await tx.person.deleteMany({
                where: { id: ids.person },
              });

              await tx.unit.deleteMany({
                where: {
                  orgId: ids.org,
                  id: {
                    in: [
                      ids.unit,
                      ids.otherUnit,
                    ],
                  },
                },
              });

              await tx.building.deleteMany({
                where: {
                  orgId: ids.org,
                  id: {
                    in: [
                      ids.building,
                      ids.otherBuilding,
                    ],
                  },
                },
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

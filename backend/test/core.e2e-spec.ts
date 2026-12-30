import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';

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
  SUPABASE_CLIENT,
} from '../src/config/supabase.provider.js';

import {
  assertLocalDatabase,
} from '../src/config/local-database.js';

import type {
  Prisma,
} from '../src/generated/prisma/client.js';

import type {
  AuthenticatedUser,
} from '../src/models/auth-user.model.js';

import type {
  BuildingResponse,
  TowerResponse,
} from '../src/models/building.model.js';

import {
  PrismaService,
} from '../src/services/prisma.service.js';

import {
  RlsContextService,
} from '../src/services/rls-context.service.js';

import {
  AuditService,
} from '../src/services/audit.service.js';

import {
  DocumentBuilder,
  SwaggerModule,
} from '@nestjs/swagger';

import {
  applyCoreOpenApi,
  CORE_OPENAPI_PATHS,
} from '../src/config/core.openapi.js';

const seedId = (n: number): string =>
  `ed1f1000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const ISSUER =
  'http://127.0.0.1:54321/auth/v1';

const ADMIN = 'Bearer admin-a';

type Identity = Pick<
  AuthenticatedUser,
  'authUserId' | 'orgId' | 'roles'
>;

// Las operaciones usan PostgreSQL real y RLS.
// Las transacciones exitosas se revierten al finalizar
// para no modificar el seed ni dejar eventos de prueba.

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

describe('ED-114 Core (e2e)', () => {
  let app: INestApplication<App>;

  const profiles: Record<
    string,
    {
      key: string;
      org: number;
      role: string;
    }
  > = {
    'admin-a': {
      key: 'SEED_AUTH_ADMIN_A',
      org: 1,
      role: 'admin',
    },
    'admin-c': {
      key: 'SEED_AUTH_ADMIN_C',
      org: 2,
      role: 'admin',
    },
    resident: {
      key: 'SEED_AUTH_RESIDENT_ANDES',
      org: 1,
      role: 'resident',
    },
    porter: {
      key: 'SEED_AUTH_PORTER_ANDES',
      org: 1,
      role: 'porter',
    },
  };

  beforeAll(async () => {
    const url = process.env.DATABASE_URL;

    assertLocalDatabase(url);

    if (!url) {
      throw new Error(
        'DATABASE_URL no configurada',
      );
    }

    const database = new URL(url);

    if (
      database.username !== 'ediflow_app' ||
      database.port !== '54322'
    ) {
      throw new Error(
        'Se requiere Supabase local y ediflow_app',
      );
    }

    for (const profile of Object.values(profiles)) {
      if (!process.env[profile.key]) {
        throw new Error(`Falta ${profile.key}`);
      }
    }

    vi.stubEnv('SUPABASE_JWT_ISSUER', ISSUER);

    const moduleFixture =
      await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(SUPABASE_CLIENT)
        .useValue({
          auth: {
            getClaims: async (token: string) => {
              const profile = profiles[token];

              if (!profile) {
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
                    iss: ISSUER,
                    aud: ['authenticated'],
                    role: 'authenticated',
                    exp:
                      Math.floor(Date.now() / 1000)
                      + 3600,
                    sub: process.env[profile.key],
                    org_id: seedId(profile.org),
                    app_roles: [profile.role],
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

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  // 1. Autenticacion y autorizacion.

  it('devuelve 401 sin token', async () => {
    await request(app.getHttpServer())
      .get('/buildings')
      .expect(401);
  });

  it.each(['resident', 'porter'])(
    'deniega operaciones administrativas a %s',
    async (role) => {
      await request(app.getHttpServer())
        .post('/buildings')
        .set('Authorization', `Bearer ${role}`)
        .send({
          name: 'No autorizado',
          address: 'Direccion',
        })
        .expect(403);
    },
  );

  // 2. Listado y consulta.

  it('lista edificios paginados de la organizacion', async () => {
    const response = await request(
      app.getHttpServer(),
    )
      .get('/buildings?page=1&pageSize=1')
      .set('Authorization', ADMIN)
      .expect(200);

    const body = response.body as {
      items: BuildingResponse[];
      page: number;
      pageSize: number;
      total: number;
    };

    expect(body.page).toBe(1);
    expect(body.pageSize).toBe(1);
    expect(body.items).toHaveLength(1);
    expect(body.items[0]?.orgId).toBe(seedId(1));
    expect(body.total).toBeGreaterThanOrEqual(2);
  });

  it('permite buscar edificios por texto', async () => {
    await request(app.getHttpServer())
      .get(`/buildings?q=${randomUUID()}`)
      .set('Authorization', ADMIN)
      .expect(200)
      .expect({
        items: [],
        page: 1,
        pageSize: 20,
        total: 0,
      });
  });

  it('rechaza un pageSize mayor a 100', async () => {
    await request(app.getHttpServer())
      .get('/buildings?pageSize=101')
      .set('Authorization', ADMIN)
      .expect(400);
  });

  it('consulta un edificio autorizado', async () => {
    const response = await request(
      app.getHttpServer(),
    )
      .get(`/buildings/${seedId(10)}`)
      .set('Authorization', ADMIN)
      .expect(200);

    expect(response.body).toMatchObject({
      id: seedId(10),
      orgId: seedId(1),
    });
  });

  it('no permite acceder a otra organizacion', async () => {
    await request(app.getHttpServer())
      .get(`/buildings/${seedId(12)}`)
      .set('Authorization', ADMIN)
      .expect(404);
  });

  it('rechaza un UUID invalido', async () => {
    await request(app.getHttpServer())
      .get('/buildings/invalido')
      .set('Authorization', ADMIN)
      .expect(400);
  });

  // 3. Creacion de edificios.

  it('crea un edificio con dos torres y auditoria', async () => {
    const audit = vi.spyOn(
      app.get(AuditService),
      'emit',
    );

    try {
      const response = await request(
        app.getHttpServer(),
      )
        .post('/buildings')
        .set('Authorization', ADMIN)
        .send({
          name: `ED114-${randomUUID()}`,
          address: 'Direccion de prueba',
          towers: ['Torre Norte', 'Torre Sur'],
        })
        .expect(201);

      const body = response.body as BuildingResponse;

      expect(body.orgId).toBe(seedId(1));
      expect(body.isActive).toBe(true);
      expect(body.id).toBeTruthy();

      expect(audit).toHaveBeenCalledTimes(3);

      expect(audit).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          entityType: 'building',
          entityId: body.id,
          action: 'created',
        }),
      );

      expect(audit).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          entityType: 'tower',
          buildingId: body.id,
          action: 'created',
        }),
      );
    } finally {
      audit.mockRestore();
    }
  });

  it('rechaza un edificio duplicado', async () => {
    const response = await request(
      app.getHttpServer(),
    )
      .get(`/buildings/${seedId(10)}`)
      .set('Authorization', ADMIN)
      .expect(200);

    const building =
      response.body as BuildingResponse;

    await request(app.getHttpServer())
      .post('/buildings')
      .set('Authorization', ADMIN)
      .send({
        name: building.name,
        address: 'Otra direccion',
      })
      .expect(409);
  });

  it('rechaza datos incompletos', async () => {
    await request(app.getHttpServer())
      .post('/buildings')
      .set('Authorization', ADMIN)
      .send({
        name: 'Sin direccion',
      })
      .expect(400);
  });

  it('rechaza orgId enviado por el cliente', async () => {
    await request(app.getHttpServer())
      .post('/buildings')
      .set('Authorization', ADMIN)
      .send({
        orgId: seedId(2),
        name: 'Edificio',
        address: 'Direccion',
      })
      .expect(400);
  });

  // 4. Actualizacion.

  it('permite editar nombre y direccion', async () => {
    const name = `ED114-${randomUUID()}`;

    const response = await request(
      app.getHttpServer(),
    )
      .patch(`/buildings/${seedId(10)}`)
      .set('Authorization', ADMIN)
      .send({
        name,
        address: 'Nueva direccion',
      })
      .expect(200);

    expect(response.body).toMatchObject({
      id: seedId(10),
      name,
      address: 'Nueva direccion',
      isActive: true,
    });
  });

  it('no emite auditoria si el edificio no cambia', async () => {
    const response = await request(app.getHttpServer())
      .get(`/buildings/${seedId(10)}`)
      .set('Authorization', ADMIN)
      .expect(200);

    const building = response.body as BuildingResponse;

    const audit = vi.spyOn(
      app.get(AuditService),
      'emit',
    );

    try {
      await request(app.getHttpServer())
        .patch(`/buildings/${seedId(10)}`)
        .set('Authorization', ADMIN)
        .send({
          name: building.name,
          address: building.address,
        })
        .expect(200);

      expect(audit).not.toHaveBeenCalled();
    } finally {
      audit.mockRestore();
    }
  });

  it('rechaza la desactivacion de edificios', async () => {
    await request(app.getHttpServer())
      .patch(`/buildings/${seedId(10)}`)
      .set('Authorization', ADMIN)
      .send({ isActive: false })
      .expect(400);
  });

  it('rechaza una actualizacion vacia', async () => {
    await request(app.getHttpServer())
      .patch(`/buildings/${seedId(10)}`)
      .set('Authorization', ADMIN)
      .send({})
      .expect(400);
  });

  // 5. Torres.

  it('lista las torres del edificio', async () => {
    const response = await request(
      app.getHttpServer(),
    )
      .get(`/buildings/${seedId(10)}/towers`)
      .set('Authorization', ADMIN)
      .expect(200);

    const towers = response.body as TowerResponse[];

    expect(towers.length).toBeGreaterThan(0);

    for (const tower of towers) {
      expect(tower.buildingId).toBe(seedId(10));
    }
  });

  it('crea una torre con auditoria real', async () => {
    const name = `ED114-${randomUUID()}`;

    const response = await request(
      app.getHttpServer(),
    )
      .post(`/buildings/${seedId(10)}/towers`)
      .set('Authorization', ADMIN)
      .send({ name })
      .expect(201);

    expect(response.body).toMatchObject({
      name,
      buildingId: seedId(10),
      isActive: true,
    });
  });

  it('rechaza una torre duplicada', async () => {
    const response = await request(
      app.getHttpServer(),
    )
      .get(`/buildings/${seedId(10)}/towers`)
      .set('Authorization', ADMIN)
      .expect(200);

    const towers = response.body as TowerResponse[];
    const tower = towers[0];

    if (!tower) {
      throw new Error(
        'El seed no contiene torres',
      );
    }

    await request(app.getHttpServer())
      .post(`/buildings/${seedId(10)}/towers`)
      .set('Authorization', ADMIN)
      .send({ name: tower.name })
      .expect(409);
  });

  it('rechaza torres en edificios no autorizados', async () => {
    await request(app.getHttpServer())
      .post(`/buildings/${seedId(12)}/towers`)
      .set('Authorization', ADMIN)
      .send({ name: 'Torre no autorizada' })
      .expect(404);
  });

  // 6. Atomicidad.

  it('revierte el edificio si falla una de sus torres', async () => {
    const name = `ED114-${randomUUID()}`;

    await request(app.getHttpServer())
      .post('/buildings')
      .set('Authorization', ADMIN)
      .send({
        name,
        address: 'Direccion',
        towers: ['Duplicada', 'Duplicada'],
      })
      .expect(409);

    await request(app.getHttpServer())
      .get(`/buildings?q=${name}`)
      .set('Authorization', ADMIN)
      .expect(200)
      .expect({
        items: [],
        page: 1,
        pageSize: 20,
        total: 0,
      });
  });

  // 7. Seguridad SQL de la nueva migracion.

  it('conserva los privilegios minimos', async () => {
    const prisma = app.get(PrismaService);

    const rows = await prisma.$queryRaw<
      {
        building_insert_active: boolean;
        building_update_active: boolean;
        unit_update_tower: boolean;
        audit_read_tower: boolean;
        audit_create: boolean;
      }[]
    >`
      SELECT
        has_column_privilege(
          'ediflow_app', 'public.buildings',
          'is_active', 'INSERT'
        ) AS building_insert_active,

        has_column_privilege(
          'ediflow_app', 'public.buildings',
          'is_active', 'UPDATE'
        ) AS building_update_active,

        has_column_privilege(
          'ediflow_app', 'public.units',
          'tower_id', 'UPDATE'
        ) AS unit_update_tower,

        has_column_privilege(
          'ediflow_audit_writer', 'public.towers',
          'id', 'SELECT'
        ) AS audit_read_tower,

        has_schema_privilege(
          'ediflow_audit_writer',
          'ediflow_private', 'CREATE'
        ) AS audit_create
    `;

    expect(rows[0]).toEqual({
      building_insert_active: false,
      building_update_active: false,
      unit_update_tower: false,
      audit_read_tower: true,
      audit_create: false,
    });
  });

  // 8. CRUD DE UNIDADES

  describe('Units', () => {

    it('lista unidades por edificio', async () => {
      const response = await request(
        app.getHttpServer(),
      )
        .get(`/units?buildingId=${seedId(11)}`)
        .set('Authorization', ADMIN)
        .expect(200);

      expect(response.body).toMatchObject({
        total: 10,
        page: 1,
        pageSize: 20,
      });
    });

    it('usa codigos distintos para las dos torres del mismo edificio', async () => {
      const response = await request(
        app.getHttpServer(),
      )
        .get(
          `/units?buildingId=${seedId(10)}&q=101`,
        )
        .set('Authorization', ADMIN)
        .expect(200);

      expect(response.body).toMatchObject({
        items: expect.arrayContaining([
          expect.objectContaining({
            code: '101',
            towerId: seedId(20),
          }),
        ]),
      });

      const secondTower = await request(app.getHttpServer())
        .get(`/units?buildingId=${seedId(10)}&q=B-101`)
        .set('Authorization', ADMIN)
        .expect(200);
      expect(secondTower.body.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 'B-101', towerId: seedId(21) }),
      ]));
    });

    it('busca unidades por persona vinculada sin cruzar organizaciones', async () => {
      const found = await request(app.getHttpServer())
        .get('/units?q=residente%20andes')
        .set('Authorization', ADMIN)
        .expect(200);

      expect(found.body.total).toBe(1);
      // ED-117: Residente Andes vive en la unidad 402 (111).
      expect(found.body.items[0].id).toBe(seedId(111));

      const foreign = await request(app.getHttpServer())
        .get('/units?q=Residente%20C')
        .set('Authorization', ADMIN)
        .expect(200);

      expect(foreign.body).toMatchObject({
        items: [],
        total: 0,
      });
    });

    it('consulta una unidad autorizada', async () => {
      await request(app.getHttpServer())
        .get(`/units/${seedId(101)}`)
        .set('Authorization', ADMIN)
        .expect(200);
    });

    it('deniega la creacion a residentes', async () => {
      await request(app.getHttpServer())
        .post('/units')
        .set('Authorization', 'Bearer resident')
        .send({
          buildingId: seedId(10),
          code: 'NO-AUTORIZADO',
        })
        .expect(403);
    });

    it('crea una unidad con torre', async () => {
      const code = `UNIT-${randomUUID()}`;

      const response = await request(
        app.getHttpServer(),
      )
        .post('/units')
        .set('Authorization', ADMIN)
        .send({
          buildingId: seedId(10),
          towerId: seedId(20),
          code,
        })
        .expect(201);

      expect(response.body).toMatchObject({
        orgId: seedId(1),
        buildingId: seedId(10),
        towerId: seedId(20),
        code,
        isActive: true,
      });
    });

    it('crea una unidad sin torre', async () => {
      const response = await request(
        app.getHttpServer(),
      )
        .post('/units')
        .set('Authorization', ADMIN)
        .send({
          buildingId: seedId(11),
          code: `UNIT-${randomUUID()}`,
        })
        .expect(201);

      expect(response.body).toMatchObject({
        buildingId: seedId(11),
        towerId: null,
        isActive: true,
      });
    });

    it('rechaza duplicados dentro de una torre', async () => {
      await request(app.getHttpServer())
        .post('/units')
        .set('Authorization', ADMIN)
        .send({
          buildingId: seedId(10),
          towerId: seedId(20),
          code: '101',
        })
        .expect(409);
    });

    it('rechaza un codigo existente en otra torre del mismo edificio', async () => {
      await request(app.getHttpServer())
        .post('/units')
        .set('Authorization', ADMIN)
        .send({ buildingId: seedId(10), towerId: seedId(21), code: '101' })
        .expect(409);
    });

    it('rechaza duplicados sin torre', async () => {
      await request(app.getHttpServer())
        .post('/units')
        .set('Authorization', ADMIN)
        .send({
          buildingId: seedId(11),
          towerId: null,
          code: '101',
        })
        .expect(409);
    });

    it('rechaza una torre de otro edificio', async () => {
      await request(app.getHttpServer())
        .post('/units')
        .set('Authorization', ADMIN)
        .send({
          buildingId: seedId(11),
          towerId: seedId(20),
          code: '999',
        })
        .expect(409);
    });

    it('no crea unidades fuera del ambito autorizado', async () => {
      await request(app.getHttpServer())
        .post('/units')
        .set('Authorization', ADMIN)
        .send({
          buildingId: seedId(12),
          code: '999',
        })
        .expect(404);
    });

    it('permite editar el codigo de una unidad', async () => {
      const code = `UNIT-${randomUUID()}`;

      const response = await request(
        app.getHttpServer(),
      )
        .patch(`/units/${seedId(101)}`)
        .set('Authorization', ADMIN)
        .send({ code })
        .expect(200);

      expect(response.body).toMatchObject({
        id: seedId(101),
        code,
        towerId: seedId(20),
        buildingId: seedId(10),
      });
    });

    it('no emite auditoria si la unidad no cambia', async () => {
      const response = await request(app.getHttpServer())
        .get(`/units/${seedId(101)}`)
        .set('Authorization', ADMIN)
        .expect(200);

      const unit = response.body as {
        code: string;
        isActive: boolean;
      };

      const audit = vi.spyOn(
        app.get(AuditService),
        'emit',
      );

      try {
        await request(app.getHttpServer())
          .patch(`/units/${seedId(101)}`)
          .set('Authorization', ADMIN)
          .send({
            code: unit.code,
            isActive: unit.isActive,
          })
          .expect(200);

        expect(audit).not.toHaveBeenCalled();
      } finally {
        audit.mockRestore();
      }
    });

    it('permite desactivar logicamente una unidad', async () => {
      const response = await request(
        app.getHttpServer(),
      )
        .patch(`/units/${seedId(101)}`)
        .set('Authorization', ADMIN)
        .send({ isActive: false })
        .expect(200);

      expect(response.body).toMatchObject({
        id: seedId(101),
        isActive: false,
      });
    });

    it('rechaza codigos duplicados al editar', async () => {
      await request(app.getHttpServer())
        .patch(`/units/${seedId(101)}`)
        .set('Authorization', ADMIN)
        .send({ code: '102' })
        .expect(409);
    });

    it('mantiene towerId inmutable', async () => {
      await request(app.getHttpServer())
        .patch(`/units/${seedId(101)}`)
        .set('Authorization', ADMIN)
        .send({ towerId: seedId(21) })
        .expect(400);
    });

    it('mantiene buildingId inmutable', async () => {
      await request(app.getHttpServer())
        .patch(`/units/${seedId(101)}`)
        .set('Authorization', ADMIN)
        .send({ buildingId: seedId(11) })
        .expect(400);
    });

    it('rechaza estados activos invalidos', async () => {
      await request(app.getHttpServer())
        .patch(`/units/${seedId(101)}`)
        .set('Authorization', ADMIN)
        .send({ isActive: 'false' })
        .expect(400);
    });

    it('no permite editar unidades fuera del ambito', async () => {
      await request(app.getHttpServer())
        .patch(`/units/${seedId(301)}`)
        .set('Authorization', ADMIN)
        .send({ code: 'NO-AUTORIZADO' })
        .expect(404);
    });

  });

  // 9. CRUD DE PERSONAS

  describe('People', () => {

    it('lista personas de la organizacion', async () => {
      const response = await request(
        app.getHttpServer(),
      )
        .get('/people')
        .set('Authorization', ADMIN)
        .expect(200);

      expect(response.body).toMatchObject({
        items: expect.arrayContaining([
          expect.objectContaining({
            id: seedId(405),
            orgId: seedId(1),
          }),
        ]),
      });
    });

    it('busca personas por nombre', async () => {
      const response = await request(
        app.getHttpServer(),
      )
        .get('/people')
        .query({ q: 'Residente Andes' })
        .set('Authorization', ADMIN)
        .expect(200);

      expect(response.body).toMatchObject({
        items: expect.arrayContaining([
          expect.objectContaining({
            id: seedId(405),
          }),
        ]),
      });
    });

    it('filtra personas por edificio', async () => {
      const response = await request(
        app.getHttpServer(),
      )
        .get(`/people?buildingId=${seedId(11)}`)
        .set('Authorization', ADMIN)
        .expect(200);

      expect(response.body).toMatchObject({
        items: expect.arrayContaining([
          expect.objectContaining({
            id: seedId(406),
          }),
        ]),
      });
    });

    it('consulta una persona autorizada', async () => {
      await request(app.getHttpServer())
        .get(`/people/${seedId(405)}`)
        .set('Authorization', ADMIN)
        .expect(200);
    });

    it('no consulta personas fuera del ambito', async () => {
      await request(app.getHttpServer())
        .get(`/people/${seedId(407)}`)
        .set('Authorization', ADMIN)
        .expect(404);
    });

    it('crea una persona sin cuenta de usuario', async () => {
      const fullName = `Persona-${randomUUID()}`;

      const response = await request(
        app.getHttpServer(),
      )
        .post('/people')
        .set('Authorization', ADMIN)
        .send({ fullName })
        .expect(201);

      expect(response.body).toMatchObject({
        orgId: seedId(1),
        fullName,
        email: null,
        phone: null,
        isActive: true,
      });
    });

    it('crea una persona con datos de contacto', async () => {
      const response = await request(
        app.getHttpServer(),
      )
        .post('/people')
        .set('Authorization', ADMIN)
        .send({
          fullName: 'Persona de prueba',
          email: 'persona@example.com',
          phone: '3624000000',
        })
        .expect(201);

      expect(response.body).toMatchObject({
        email: 'persona@example.com',
        phone: '3624000000',
      });
    });

    it('rechaza nombres vacios', async () => {
      await request(app.getHttpServer())
        .post('/people')
        .set('Authorization', ADMIN)
        .send({ fullName: '   ' })
        .expect(400);
    });

    it('rechaza correos invalidos', async () => {
      await request(app.getHttpServer())
        .post('/people')
        .set('Authorization', ADMIN)
        .send({
          fullName: 'Persona',
          email: 'correo-invalido',
        })
        .expect(400);
    });

    it('rechaza la vinculacion arbitraria de cuentas', async () => {
      await request(app.getHttpServer())
        .post('/people')
        .set('Authorization', ADMIN)
        .send({
          fullName: 'Persona',
          authUserId: randomUUID(),
        })
        .expect(400);
    });

    it('permite editar datos personales', async () => {
      const response = await request(
        app.getHttpServer(),
      )
        .patch(`/people/${seedId(405)}`)
        .set('Authorization', ADMIN)
        .send({
          fullName: 'Nombre actualizado',
          email: 'actualizado@example.com',
          phone: '3624111111',
        })
        .expect(200);

      expect(response.body).toMatchObject({
        id: seedId(405),
        fullName: 'Nombre actualizado',
        email: 'actualizado@example.com',
        phone: '3624111111',
      });
    });

    it('permite quitar datos de contacto', async () => {
      await request(app.getHttpServer())
        .patch(`/people/${seedId(405)}`)
        .set('Authorization', ADMIN)
        .send({
          email: null,
          phone: null,
        })
        .expect(200);
    });

    it('permite desactivar logicamente una persona', async () => {
      const response = await request(
        app.getHttpServer(),
      )
        .patch(`/people/${seedId(408)}`)
        .set('Authorization', ADMIN)
        .send({ isActive: false })
        .expect(200);

      expect(response.body).toMatchObject({
        id: seedId(408),
        isActive: false,
      });
    });

    it('impide desactivar la propia identidad', async () => {
      await request(app.getHttpServer())
        .patch(`/people/${seedId(401)}`)
        .set('Authorization', ADMIN)
        .send({ isActive: false })
        .expect(409);
    });

    it('deniega creaciones a residentes', async () => {
      await request(app.getHttpServer())
        .post('/people')
        .set('Authorization', 'Bearer resident')
        .send({
          fullName: 'No autorizado',
        })
        .expect(403);
    });

  });

  // 10. MEMBRESIAS

  // ED-117: 501/502 viven en la unidad 402 (111); 101 queda sin demo.
  describe('Memberships', () => {

    it('devuelve el nombre de la persona en las membresias', async () => {
      const response = await request(app.getHttpServer())
        .get(`/units/${seedId(111)}/memberships`)
        .set('Authorization', ADMIN)
        .expect(200);

      expect(response.body.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            personId: seedId(405),
            personName: 'Residente Andes',
          }),
          expect.objectContaining({
            personId: seedId(408),
            personName: 'Familiar Andes',
          }),
        ]),
      );
    });

    it('lista membresias de una unidad', async () => {
      const response = await request(
        app.getHttpServer(),
      )
        .get(`/units/${seedId(111)}/memberships`)
        .set('Authorization', ADMIN)
        .expect(200);

      expect(response.body).toMatchObject({
        total: 2,
        items: expect.arrayContaining([
          expect.objectContaining({
            id: seedId(501),
            role: 'owner',
            validFrom: '2020-01-01',
          }),
          expect.objectContaining({
            id: seedId(502),
            role: 'tenant',
          }),
        ]),
      });
    });

    it('crea una membresia sin vencimiento', async () => {
      const response = await request(
        app.getHttpServer(),
      )
        .post(`/units/${seedId(101)}/memberships`)
        .set('Authorization', ADMIN)
        .send({
          personId: seedId(406),
          role: 'owner',
          validFrom: '2026-01-01',
        })
        .expect(201);

      expect(response.body).toMatchObject({
        orgId: seedId(1),
        buildingId: seedId(10),
        unitId: seedId(101),
        personId: seedId(406),
        role: 'owner',
        validFrom: '2026-01-01',
        validTo: null,
      });
    });

    it('crea una membresia con vencimiento', async () => {
      const response = await request(
        app.getHttpServer(),
      )
        .post(`/units/${seedId(101)}/memberships`)
        .set('Authorization', ADMIN)
        .send({
          personId: seedId(406),
          role: 'tenant',
          validFrom: '2026-01-01',
          validTo: '2026-12-31',
        })
        .expect(201);

      expect(response.body).toMatchObject({
        role: 'tenant',
        validTo: '2026-12-31',
      });
    });

    it('rechaza membresias superpuestas del mismo rol', async () => {
      await request(app.getHttpServer())
        .post(`/units/${seedId(111)}/memberships`)
        .set('Authorization', ADMIN)
        .send({
          personId: seedId(405),
          role: 'owner',
          validFrom: '2026-01-01',
        })
        .expect(409);
    });

    it('rechaza superposiciones entre roles de una misma persona', async () => {
      await request(app.getHttpServer())
        .post(`/units/${seedId(111)}/memberships`)
        .set('Authorization', ADMIN)
        .send({
          personId: seedId(405),
          role: 'tenant',
          validFrom: '2026-01-01',
        })
        .expect(409);
    });

    it('permite intervalos consecutivos sin superposicion', async () => {
      await request(app.getHttpServer())
        .post(`/units/${seedId(101)}/memberships`)
        .set('Authorization', ADMIN)
        .send({
          personId: seedId(405),
          role: 'owner',
          validFrom: '2019-01-01',
          validTo: '2020-01-01',
        })
        .expect(201);
    });

    it('rechaza fechas inexistentes', async () => {
      await request(app.getHttpServer())
        .post(`/units/${seedId(101)}/memberships`)
        .set('Authorization', ADMIN)
        .send({
          personId: seedId(406),
          role: 'tenant',
          validFrom: '2026-02-30',
        })
        .expect(400);
    });

    it('rechaza intervalos invalidos', async () => {
      await request(app.getHttpServer())
        .post(`/units/${seedId(101)}/memberships`)
        .set('Authorization', ADMIN)
        .send({
          personId: seedId(406),
          role: 'tenant',
          validFrom: '2026-06-01',
          validTo: '2026-05-01',
        })
        .expect(400);
    });

    it('rechaza roles ajenos al dominio', async () => {
      await request(app.getHttpServer())
        .post(`/units/${seedId(101)}/memberships`)
        .set('Authorization', ADMIN)
        .send({
          personId: seedId(406),
          role: 'admin',
          validFrom: '2026-01-01',
        })
        .expect(400);
    });

    it('rechaza personas fuera del ambito', async () => {
      await request(app.getHttpServer())
        .post(`/units/${seedId(101)}/memberships`)
        .set('Authorization', ADMIN)
        .send({
          personId: seedId(407),
          role: 'tenant',
          validFrom: '2026-01-01',
        })
        .expect(404);
    });

    it('rechaza unidades fuera del ambito', async () => {
      await request(app.getHttpServer())
        .post(`/units/${seedId(301)}/memberships`)
        .set('Authorization', ADMIN)
        .send({
          personId: seedId(405),
          role: 'tenant',
          validFrom: '2026-01-01',
        })
        .expect(404);
    });

    it('cierra la vigencia conservando la membresia', async () => {
      const response = await request(
        app.getHttpServer(),
      )
        .patch(
          `/units/${seedId(111)}/memberships/${seedId(501)}`,
        )
        .set('Authorization', ADMIN)
        .send({
          validTo: '2026-12-21',
        })
        .expect(200);

      expect(response.body).toMatchObject({
        id: seedId(501),
        personId: seedId(405),
        role: 'owner',
        validFrom: '2020-01-01',
        validTo: '2026-12-21',
      });
    });

    it('no cierra con una fecha anterior al inicio', async () => {
      await request(app.getHttpServer())
        .patch(
          `/units/${seedId(111)}/memberships/${seedId(501)}`,
        )
        .set('Authorization', ADMIN)
        .send({
          validTo: '2019-01-01',
        })
        .expect(400);
    });

    it('no cierra una membresia de otra unidad', async () => {
      await request(app.getHttpServer())
        .patch(
          `/units/${seedId(201)}/memberships/${seedId(501)}`,
        )
        .set('Authorization', ADMIN)
        .send({
          validTo: '2026-12-21',
        })
        .expect(404);
    });

    it('no permite modificar el rol al cerrar', async () => {
      await request(app.getHttpServer())
        .patch(
          `/units/${seedId(101)}/memberships/${seedId(501)}`,
        )
        .set('Authorization', ADMIN)
        .send({
          role: 'tenant',
          validTo: '2026-12-21',
        })
        .expect(400);
    });

    it('deniega escrituras a residentes', async () => {
      await request(app.getHttpServer())
        .post(`/units/${seedId(101)}/memberships`)
        .set('Authorization', 'Bearer resident')
        .send({
          personId: seedId(405),
          role: 'owner',
          validFrom: '2026-01-01',
        })
        .expect(403);
    });

  });

  describe('Staff', () => {
    const staffId = seedId(701);

    const createBody = {
      buildingId: seedId(10),
      personId: seedId(408),
      position: 'Auxiliar de portería',
    };

    it('devuelve el nombre de la persona en el personal', async () => {
      const listed = await request(app.getHttpServer())
        .get('/staff')
        .set('Authorization', ADMIN)
        .query({
          buildingId: seedId(10),
        })
        .expect(200);

      expect(listed.body.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: staffId,
            personId: seedId(403),
            personName: 'Conserje Andes',
          }),
        ]),
      );

      const response = await request(app.getHttpServer())
        .get(`/staff/${staffId}`)
        .set('Authorization', ADMIN)
        .expect(200);

      expect(response.body).toMatchObject({
        personId: seedId(403),
        personName: 'Conserje Andes',
      });

      expect(response.body).not.toHaveProperty('person');
      expect(response.body).not.toHaveProperty('email');
      expect(response.body).not.toHaveProperty('phone');
    });

    it('lista personal con paginación', async () => {
      const response = await request(app.getHttpServer())
        .get('/staff')
        .set('Authorization', ADMIN)
        .query({
          page: 1,
          pageSize: 2,
        })
        .expect(200);

      expect(response.body.page).toBe(1);
      expect(response.body.pageSize).toBe(2);
      expect(response.body.items).toHaveLength(2);
      expect(response.body.total).toBeGreaterThanOrEqual(3);
    });

    it('filtra personal por edificio', async () => {
      const response = await request(app.getHttpServer())
        .get('/staff')
        .set('Authorization', ADMIN)
        .query({
          buildingId: seedId(10),
        })
        .expect(200);

      expect(response.body.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: staffId,
            buildingId: seedId(10),
          }),
        ]),
      );
    });

    it('busca personal por nombre de persona', async () => {
      const response = await request(app.getHttpServer())
        .get('/staff')
        .set('Authorization', ADMIN)
        .query({
          q: 'Conserje Andes',
        })
        .expect(200);

      expect(response.body.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: staffId,
            personId: seedId(403),
          }),
        ]),
      );
    });

    it('consulta una asignación existente', async () => {
      const response = await request(app.getHttpServer())
        .get(`/staff/${staffId}`)
        .set('Authorization', ADMIN)
        .expect(200);

      expect(response.body).toMatchObject({
        id: staffId,
        buildingId: seedId(10),
        personId: seedId(403),
        isActive: true,
      });
    });

    it('crea una asignación y emite auditoría', async () => {
      const spy = vi.spyOn(
        app.get(AuditService),
        'emit',
      );

      try {
        const response = await request(app.getHttpServer())
          .post('/staff')
          .set('Authorization', ADMIN)
          .send(createBody)
          .expect(201);

        expect(response.body).toMatchObject({
          ...createBody,
          isActive: true,
        });

        expect(spy).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({
            entityType: 'staff',
            action: 'created',
            buildingId: seedId(10),
          }),
        );
      } finally {
        spy.mockRestore();
      }
    });

    it('rechaza asignaciones duplicadas', async () => {
      await request(app.getHttpServer())
        .post('/staff')
        .set('Authorization', ADMIN)
        .send({
          buildingId: seedId(10),
          personId: seedId(403),
          position: 'Conserje',
        })
        .expect(409);
    });

    it('rechaza un edificio fuera del ámbito autorizado', async () => {
      await request(app.getHttpServer())
        .post('/staff')
        .set('Authorization', ADMIN)
        .send({
          ...createBody,
          buildingId: seedId(12),
        })
        .expect(404);
    });

    it('rechaza una persona fuera del ámbito autorizado', async () => {
      await request(app.getHttpServer())
        .post('/staff')
        .set('Authorization', ADMIN)
        .send({
          ...createBody,
          personId: seedId(407),
        })
        .expect(404);
    });

    it('rechaza puestos vacíos', async () => {
      await request(app.getHttpServer())
        .post('/staff')
        .set('Authorization', ADMIN)
        .send({
          ...createBody,
          position: '   ',
        })
        .expect(400);
    });

    it('rechaza orgId enviado por el cliente', async () => {
      await request(app.getHttpServer())
        .post('/staff')
        .set('Authorization', ADMIN)
        .send({
          ...createBody,
          orgId: seedId(1),
        })
        .expect(400);
    });

    it('modifica el puesto del personal', async () => {
      const response = await request(app.getHttpServer())
        .patch(`/staff/${staffId}`)
        .set('Authorization', ADMIN)
        .send({
          position: 'Supervisor de portería',
        })
        .expect(200);

      expect(response.body).toMatchObject({
        id: staffId,
        position: 'Supervisor de portería',
        buildingId: seedId(10),
        personId: seedId(403),
      });
    });

    it('desactiva personal sin borrado físico', async () => {
      const response = await request(app.getHttpServer())
        .patch(`/staff/${staffId}`)
        .set('Authorization', ADMIN)
        .send({
          isActive: false,
        })
        .expect(200);

      expect(response.body).toMatchObject({
        id: staffId,
        isActive: false,
      });
    });

    it('protege las relaciones de personal', async () => {
      await request(app.getHttpServer())
        .patch(`/staff/${staffId}`)
        .set('Authorization', ADMIN)
        .send({
          personId: seedId(408),
          buildingId: seedId(11),
        })
        .expect(400);
    });

    it('rechaza identificadores inválidos', async () => {
      await request(app.getHttpServer())
        .get('/staff/id-invalido')
        .set('Authorization', ADMIN)
        .expect(400);
    });

    it('protege personal frente a otra identidad administrativa', async () => {
      await request(app.getHttpServer())
        .get(`/staff/${staffId}`)
        .set('Authorization', 'Bearer admin-c')
        .expect(404);
    });

    it('rechaza solicitudes sin autenticación', async () => {
      await request(app.getHttpServer())
        .get('/staff')
        .expect(401);
    });

    it('impide listar personal al residente', async () => {
      await request(app.getHttpServer())
        .get('/staff')
        .set('Authorization', 'Bearer resident')
        .expect(403);
    });

    it('impide crear personal al portero', async () => {
      await request(app.getHttpServer())
        .post('/staff')
        .set('Authorization', 'Bearer porter')
        .send(createBody)
        .expect(403);
    });
  });

  describe('Shifts', () => {
    const staffId = seedId(701);
    const shiftId = seedId(801);

    const createBody = {
      startsAt: '2031-01-10T08:00:00.000Z',
      endsAt: '2031-01-10T16:00:00.000Z',
    };

    it('lista los turnos del personal', async () => {
      const response = await request(app.getHttpServer())
        .get(`/staff/${staffId}/shifts`)
        .set('Authorization', ADMIN)
        .expect(200);

      expect(response.body.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: shiftId,
            staffId,
            buildingId: seedId(10),
          }),
        ]),
      );
    });

    it('crea un turno y emite auditoría', async () => {
      const spy = vi.spyOn(
        app.get(AuditService),
        'emit',
      );

      try {
        const response = await request(app.getHttpServer())
          .post(`/staff/${staffId}/shifts`)
          .set('Authorization', ADMIN)
          .send(createBody)
          .expect(201);

        expect(response.body).toMatchObject({
          staffId,
          buildingId: seedId(10),
          startsAt: createBody.startsAt,
          endsAt: createBody.endsAt,
        });

        expect(spy).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({
            entityType: 'shift',
            action: 'created',
            buildingId: seedId(10),
          }),
        );
      } finally {
        spy.mockRestore();
      }
    });

    it('acepta zona horaria explícita y normaliza a UTC', async () => {
      const response = await request(app.getHttpServer())
        .post(`/staff/${staffId}/shifts`)
        .set('Authorization', ADMIN)
        .send({
          startsAt: '2031-01-10T08:00:00-03:00',
          endsAt: '2031-01-10T16:00:00-03:00',
        })
        .expect(201);

      expect(response.body.startsAt).toBe(
        '2031-01-10T11:00:00.000Z',
      );

      expect(response.body.endsAt).toBe(
        '2031-01-10T19:00:00.000Z',
      );
    });

    it('rechaza intervalos invertidos', async () => {
      await request(app.getHttpServer())
        .post(`/staff/${staffId}/shifts`)
        .set('Authorization', ADMIN)
        .send({
          startsAt: createBody.endsAt,
          endsAt: createBody.startsAt,
        })
        .expect(400);
    });

    it('rechaza fechas inexistentes', async () => {
      await request(app.getHttpServer())
        .post(`/staff/${staffId}/shifts`)
        .set('Authorization', ADMIN)
        .send({
          startsAt: '2031-02-30T08:00:00Z',
          endsAt: '2031-03-01T16:00:00Z',
        })
        .expect(400);
    });

    it('rechaza fechas sin zona horaria', async () => {
      await request(app.getHttpServer())
        .post(`/staff/${staffId}/shifts`)
        .set('Authorization', ADMIN)
        .send({
          startsAt: '2031-01-10T08:00:00',
          endsAt: '2031-01-10T16:00:00',
        })
        .expect(400);
    });

    it('modifica las fechas de un turno', async () => {
      const response = await request(app.getHttpServer())
        .patch(`/staff/${staffId}/shifts/${shiftId}`)
        .set('Authorization', ADMIN)
        .send(createBody)
        .expect(200);

      expect(response.body).toMatchObject({
        id: shiftId,
        staffId,
        startsAt: createBody.startsAt,
        endsAt: createBody.endsAt,
      });
    });

    it('permite modificar solamente el fin del turno', async () => {
      const listed = await request(app.getHttpServer())
        .get(`/staff/${staffId}/shifts`)
        .set('Authorization', ADMIN)
        .expect(200);

      const current = listed.body.items.find(
        (item: { id: string }) => item.id === shiftId,
      );

      expect(current).toBeDefined();

      const endsAt = new Date(
        Date.parse(current.endsAt) + 60 * 60 * 1000,
      ).toISOString();

      const response = await request(app.getHttpServer())
        .patch(`/staff/${staffId}/shifts/${shiftId}`)
        .set('Authorization', ADMIN)
        .send({ endsAt })
        .expect(200);

      expect(response.body.startsAt).toBe(
        current.startsAt,
      );

      expect(response.body.endsAt).toBe(endsAt);
    });

    it('valida el intervalo resultante de una edición parcial', async () => {
      const listed = await request(app.getHttpServer())
        .get(`/staff/${staffId}/shifts`)
        .set('Authorization', ADMIN)
        .expect(200);

      const current = listed.body.items.find(
        (item: { id: string }) => item.id === shiftId,
      );

      expect(current).toBeDefined();

      await request(app.getHttpServer())
        .patch(`/staff/${staffId}/shifts/${shiftId}`)
        .set('Authorization', ADMIN)
        .send({
          endsAt: current.startsAt,
        })
        .expect(400);
    });

    it('rechaza un turno perteneciente a otro personal', async () => {
      await request(app.getHttpServer())
        .patch(`/staff/${staffId}/shifts/${seedId(802)}`)
        .set('Authorization', ADMIN)
        .send(createBody)
        .expect(404);
    });

    it('protege las relaciones de un turno', async () => {
      await request(app.getHttpServer())
        .patch(`/staff/${staffId}/shifts/${shiftId}`)
        .set('Authorization', ADMIN)
        .send({
          ...createBody,
          staffId: seedId(702),
        })
        .expect(400);
    });

    it('protege los turnos frente a otra identidad administrativa', async () => {
      await request(app.getHttpServer())
        .get(`/staff/${staffId}/shifts`)
        .set('Authorization', 'Bearer admin-c')
        .expect(404);
    });

    it('impide crear turnos al residente', async () => {
      await request(app.getHttpServer())
        .post(`/staff/${staffId}/shifts`)
        .set('Authorization', 'Bearer resident')
        .send(createBody)
        .expect(403);
    });

    it('rechaza una edición vacía', async () => {
      await request(app.getHttpServer())
        .patch(`/staff/${staffId}/shifts/${shiftId}`)
        .set('Authorization', ADMIN)
        .send({})
        .expect(400);
    });
  });

  describe('Core OpenAPI', () => {
    function createDocument() {
      const config = new DocumentBuilder()
        .setTitle('EdiFlow Core')
        .setVersion('1.0')
        .addBearerAuth()
        .build();

      return SwaggerModule.createDocument(
        app,
        config,
      );
    }

    it('documenta el nombre de personas en membresias y personal', () => {
      const document = createDocument();

      applyCoreOpenApi(document);

      const schemas = document.components?.schemas;

      expect(schemas?.Membership).toMatchObject({
        required: expect.arrayContaining(['personName']),
        properties: {
          personName: {
            type: 'string',
          },
        },
      });

      expect(schemas?.Staff).toMatchObject({
        required: expect.arrayContaining(['personName']),
        properties: {
          personName: {
            type: 'string',
          },
        },
      });

      expect(schemas?.MembershipCreate)
        .not.toHaveProperty('properties.personName');

      expect(schemas?.StaffCreate)
        .not.toHaveProperty('properties.personName');
    });

    it('documenta las 24 operaciones de Core', () => {
      const document = createDocument();

      applyCoreOpenApi(document);

      let total = 0;

      for (const path of CORE_OPENAPI_PATHS) {
        const item = document.paths[path];

        expect(item).toBeDefined();

        for (const method of [
          'get',
          'post',
          'patch',
        ] as const) {
          const operation = item[method];

          if (!operation) {
            continue;
          }

          expect(operation.responses).toBeDefined();

          expect(operation.security).toEqual([
            { bearer: [] },
          ]);

          total++;
        }
      }

      expect(total).toBe(24);
    });

    it('documenta los permisos de porteria sobre unidades', () => {
      const document = createDocument();

      applyCoreOpenApi(document);

      expect(
        document.paths['/units'].get?.description,
      ).toContain('admin, porter');

      expect(
        document.paths['/units/{id}'].get?.description,
      ).toContain('admin, porter');

      expect(
        document.paths['/units'].post?.description,
      ).not.toContain('porter');

      expect(
        document.paths['/units/{id}'].patch?.description,
      ).not.toContain('porter');
    });

    it('documenta la extension de vigencia de membresias', () => {
      const document = createDocument();

      applyCoreOpenApi(document);

      const operation =
        document.paths[
          '/units/{id}/memberships/{membershipId}'
        ].patch;

      expect(operation?.description)
        .toContain('extender');

      expect(operation?.responses['409'])
        .toBeDefined();

      expect(operation?.operationId)
        .toBe('updateMembership');
    });

    it('documenta las propiedades protegidas', () => {
      const document = createDocument();

      applyCoreOpenApi(document);

      const schemas = document.components?.schemas;

      expect(schemas?.BuildingUpdate).toMatchObject({
        additionalProperties: false,
      });

      expect(
        schemas?.BuildingUpdate,
      ).not.toHaveProperty('properties.isActive');

      expect(schemas?.UnitUpdate).toMatchObject({
        additionalProperties: false,
      });

      expect(
        schemas?.UnitUpdate,
      ).not.toHaveProperty('properties.towerId');

      expect(
        schemas?.PersonCreate,
      ).not.toHaveProperty('properties.authUserId');

      expect(schemas?.StaffUpdate).toMatchObject({
        additionalProperties: false,
      });

      expect(schemas?.ShiftUpdate).toMatchObject({
        additionalProperties: false,
      });
    });

    it('no incorpora rutas que no están implementadas', () => {
      const document = createDocument();

      const originalPaths = Object.keys(
        document.paths,
      ).sort();

      const authSession = structuredClone(
        document.paths['/auth/session'],
      );

      applyCoreOpenApi(document);

      expect(Object.keys(document.paths).sort())
        .toEqual(originalPaths);

      expect(document.paths['/auth/session'])
        .toEqual(authSession);
    });
  });

});

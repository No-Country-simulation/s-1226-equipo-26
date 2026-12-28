import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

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

import {
  SUPABASE_CLIENT,
} from '../src/config/supabase.provider.js';

import {
  assertLocalDatabase,
} from '../src/config/local-database.js';

import type {
  AppRole,
} from '../src/models/auth-user.model.js';

import {
  DeliveryCodeService,
} from '../src/services/delivery-code.service.js';

const ISSUER = 'http://127.0.0.1:54321/auth/v1';

const todayDeliveryId = randomUUID();
const yesterdayDeliveryId = randomUUID();
const codeDeliveryId = randomUUID();

const TEST_DELIVERY_SECRET = '33'.repeat(32);

const testCodes = new DeliveryCodeService(
  Buffer.from(TEST_DELIVERY_SECRET, 'hex'),
);

interface Fixtures {
  org: string;
  externalOrg: string;
  building: string;
  unit: string;
  owner: string;
  tenant: string;
  tenantNoAccount: string;
  expired: string;

  adminAuth: string;
  externalAdminAuth: string;
  ownerAuth: string;
  tenantAuth: string;
  porterAuth: string;
  idlePorterAuth: string;

  delivery: string;
  unassigned: string;
  otherDelivery: string;
  externalDelivery: string;
}

interface DeliveryItem {
  id: string;
  unitId: string | null;
  status: string;
}

interface DeliveryPage {
  items: DeliveryItem[];
  total: number;
  page: number;
  pageSize: number;
}

interface EligibleResponse {
  items: {
    personId: string;
    fullName: string;
  }[];
}

interface Profile {
  token: string;
  authUserId: string;
  orgId: string;
  role: AppRole;
}

describe('ED-209 Consultas de entregas (e2e)', () => {
  let app: INestApplication<App>;
  let fixtureDb: PrismaClient;
  let f: Fixtures;

  beforeAll(async () => {
    const directUrl = process.env.DIRECT_URL;
    const databaseUrl = process.env.DATABASE_URL;

    assertLocalDatabase(directUrl);
    assertLocalDatabase(databaseUrl);

    if (!directUrl || !databaseUrl) {
      throw new Error(
        'Faltan conexiones de PostgreSQL',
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
        'Se requiere Supabase local',
      );
    }

    fixtureDb = new PrismaClient({
      adapter: new PrismaPg({
        connectionString: directUrl,
      }),
    });

    await fixtureDb.$connect();

    const fixtureSource = await readFile(
      new URL(
        './sql/deliveries-rls.sql',
        import.meta.url,
      ),
      'utf8',
    );

    const setup = fixtureSource.match(
      /^DO \$setup\$[\s\S]*?^\$setup\$;/m,
    )?.[0];

    if (!setup) {
      throw new Error(
        'No se encontraron los fixtures de ED-209',
      );
    }

    f = await fixtureDb.$transaction(async (tx) => {
      // Ejecutar exclusivamente el bloque SQL
      // de fixtures guardado en el repositorio.

      await tx.$executeRawUnsafe(setup);

      const rows = await tx.$queryRaw<
        { fixture: Fixtures }[]
      >`
        SELECT
          current_setting('ed209.fixture')::jsonb
            AS fixture
      `;

      const fixture = rows[0]?.fixture;

      if (!fixture) {
        throw new Error(
          'No se pudo cargar el fixture',
        );
      }

      // Preparar dos entregas recibidas anteriormente.

      for (const id of [
        todayDeliveryId,
        yesterdayDeliveryId,
      ]) {
        await tx.$executeRaw`
          INSERT INTO public.deliveries (
            id,
            org_id,
            building_id,
            unit_id,
            received_by_staff_id,
            received_at,
            description,
            pickup_code_hash
          )
          SELECT
            ${id}::uuid,
            org_id,
            building_id,
            unit_id,
            received_by_staff_id,
            now() - interval '2 days',
            'ED209 prueba de fecha local',
            repeat('a', 64)

          FROM public.deliveries
          WHERE id = ${fixture.delivery}::uuid
        `;
      }

      // Registrar un retiro al comienzo del dia local.

      // El otro se registra inmediatamente antes,
      // durante el dia anterior.

      await tx.$executeRaw`
        UPDATE public.deliveries

        SET
          status = 'retirado',
          pickup_method = 'code',
          picked_up_by_staff_id =
            received_by_staff_id,

          picked_up_by_person_id =
            ${fixture.tenant}::uuid,

          picked_up_by_person_name = (
            SELECT full_name
            FROM public.people
            WHERE id = ${fixture.tenant}::uuid
          ),

          picked_up_at = (
            (
              (
                CURRENT_TIMESTAMP
                AT TIME ZONE
                  'America/Argentina/Buenos_Aires'
              )::date::timestamp
              AT TIME ZONE
                'America/Argentina/Buenos_Aires'
            )

            - CASE
                WHEN id = ${yesterdayDeliveryId}::uuid
                  THEN interval '1 millisecond'
                ELSE interval '0 seconds'
              END
          ),

          pickup_code_hash = NULL

        WHERE id IN (
          ${todayDeliveryId}::uuid,
          ${yesterdayDeliveryId}::uuid
        )
      `;

      await tx.$executeRaw`
        INSERT INTO public.deliveries (
          id,
          org_id,
          building_id,
          unit_id,
          received_by_staff_id,
          description,
          pickup_code_hash
        )
        SELECT
          ${codeDeliveryId}::uuid,
          org_id,
          building_id,
          unit_id,
          received_by_staff_id,
          'ED209 codigo valido',
          ${testCodes.initialProof(codeDeliveryId)}

        FROM public.deliveries
        WHERE id = ${fixture.delivery}::uuid
      `;

      return fixture;
    });

    const profiles: Profile[] = [
      {
        token: 'admin',
        authUserId: f.adminAuth,
        orgId: f.org,
        role: 'admin',
      },
      {
        token: 'external-admin',
        authUserId: f.externalAdminAuth,
        orgId: f.externalOrg,
        role: 'admin',
      },
      {
        token: 'porter',
        authUserId: f.porterAuth,
        orgId: f.org,
        role: 'porter',
      },
      {
        token: 'idle-porter',
        authUserId: f.idlePorterAuth,
        orgId: f.org,
        role: 'porter',
      },
      {
        token: 'tenant',
        authUserId: f.tenantAuth,
        orgId: f.org,
        role: 'resident',
      },
      {
        token: 'owner',
        authUserId: f.ownerAuth,
        orgId: f.org,
        role: 'resident',
      },
    ];

    vi.stubEnv(
      'SUPABASE_JWT_ISSUER',
      ISSUER,
    );

    vi.stubEnv(
      'DELIVERY_CODE_SECRET',
      TEST_DELIVERY_SECRET,
    );

    // Solo se simula la verificacion del JWT.
    // Los permisos y cuentas se validan realmente.

    const getClaims = vi.fn(
      async (token: string) => {
        const identity = profiles.find(
          (item) => item.token === token,
        );

        if (!identity) {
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
              sub: identity.authUserId,
              iss: ISSUER,
              aud: ['authenticated'],
              role: 'authenticated',
              org_id: identity.orgId,
              app_roles: [identity.role],

              exp:
                Math.floor(Date.now() / 1000)
                + 3600,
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
          auth: { getClaims },
        })
        .compile();

    app = moduleFixture.createNestApplication();

    await app.init();
  });

  function get(
    path: string,
    token: string,
  ) {
    return request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${token}`);
  }

  // ==========================================
  // AUTENTICACION Y RLS
  // ==========================================

  it('rechaza solicitudes sin token', async () => {
    await request(app.getHttpServer())
      .get('/deliveries')
      .expect(401);
  });

  it('administracion consulta entregas autorizadas', async () => {
    await get('/deliveries', 'admin')
      .expect(200)
      .expect((response) => {
        const body = response.body as DeliveryPage;

        const ids = body.items.map(
          (item) => item.id,
        );

        expect(ids).toContain(f.delivery);
        expect(ids).toContain(f.unassigned);
        expect(ids).toContain(f.externalDelivery);
      });
  });

  it('porteria consulta solo su edificio', async () => {
    await get('/deliveries', 'porter')
      .expect(200)
      .expect((response) => {
        const body = response.body as DeliveryPage;

        const ids = body.items.map(
          (item) => item.id,
        );

        expect(ids).toContain(f.delivery);
        expect(ids).toContain(f.unassigned);
        expect(ids).toContain(f.otherDelivery);

        expect(ids).not.toContain(
          f.externalDelivery,
        );
      });
  });

  it('porteria sin turno no consulta entregas', async () => {
    await get('/deliveries', 'idle-porter')
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          items: [],
          total: 0,
        });
      });
  });

  it('inquilino consulta solo su unidad', async () => {
    await get('/deliveries', 'tenant')
      .expect(200)
      .expect((response) => {
        const body = response.body as DeliveryPage;

        const ids = body.items.map(
          (item) => item.id,
        );

        expect(ids).toContain(f.delivery);

        expect(ids).not.toContain(f.unassigned);
        expect(ids).not.toContain(f.otherDelivery);
        expect(ids).not.toContain(f.externalDelivery);
      });
  });

  it('propietario con inquilino no consulta la entrega', async () => {
    await get(
      `/deliveries/${f.delivery}`,
      'owner',
    ).expect(404);
  });

  it('administrador externo no consulta la entrega', async () => {
    await get(
      `/deliveries/${f.delivery}`,
      'external-admin',
    ).expect(404);
  });

  it('porteria no consulta entregas de otro edificio', async () => {
    await get(
      `/deliveries/${f.externalDelivery}`,
      'porter',
    ).expect(404);
  });

  // ==========================================
  // FILTROS Y PAGINACION
  // ==========================================

  it('lista las entregas pendientes', async () => {
    await get(
      '/deliveries?view=pending',
      'porter',
    )
      .expect(200)
      .expect((response) => {
        const body = response.body as DeliveryPage;

        expect(body.items.length).toBeGreaterThan(0);

        for (const item of body.items) {
          expect([
            'recibido',
            'notificado',
          ]).toContain(item.status);
        }
      });
  });

  it('lista retiradas durante el dia local', async () => {
    await get(
      '/deliveries?view=picked_up_today',
      'porter',
    )
      .expect(200)
      .expect((response) => {
        const body = response.body as DeliveryPage;

        const ids = body.items.map(
          (item) => item.id,
        );

        expect(ids).toContain(todayDeliveryId);

        expect(ids).not.toContain(
          yesterdayDeliveryId,
        );
      });
  });

  it('pagina las entregas autorizadas', async () => {
    await get(
      '/deliveries?page=1&pageSize=1',
      'porter',
    )
      .expect(200)
      .expect((response) => {
        const body = response.body as DeliveryPage;

        expect(body.items).toHaveLength(1);
        expect(body.total).toBeGreaterThan(1);
        expect(body.page).toBe(1);
        expect(body.pageSize).toBe(1);
      });
  });

  it.each([
    'view=invalid',
    'status=invalid',
    'pageSize=101',
    'view=pending&status=retirado',
    'buildingId=invalid',
  ])('rechaza el filtro %s', async (query) => {
    await get(
      `/deliveries?${query}`,
      'porter',
    ).expect(400);
  });

  // ==========================================
  // PROTECCION DE CAMPOS
  // ==========================================

  it('no expone codigo, hash ni intentos fallidos', async () => {
    await get(
      `/deliveries/${f.delivery}`,
      'porter',
    )
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          id: f.delivery,
        });

        for (const field of [
          'pickupCode',
          'pickupCodeHash',
          'pickupFailedAttempts',
          'pickupAttemptWindowStartedAt',
        ]) {
          expect(response.body)
            .not.toHaveProperty(field);
        }
      });
  });

  // ==========================================
  // PERSONAS ELEGIBLES
  // ==========================================

  it('lista inquilinos vigentes, incluso sin cuenta', async () => {
    await get(
      `/deliveries/${f.delivery}/pickup-eligible`,
      'porter',
    )
      .expect(200)
      .expect((response) => {
        const body =
          response.body as EligibleResponse;

        const ids = body.items.map(
          (item) => item.personId,
        );

        expect(ids).toContain(f.tenant);
        expect(ids).toContain(f.tenantNoAccount);

        expect(ids).not.toContain(f.owner);
        expect(ids).not.toContain(f.expired);
      });
  });

  it('rechaza elegibilidad sin unidad asignada', async () => {
    await get(
      `/deliveries/${f.unassigned}/pickup-eligible`,
      'porter',
    ).expect(404);
  });

  it.each([
    'admin',
    'tenant',
  ])('rechaza consultar personas como %s', async (token) => {
    await get(
      `/deliveries/${f.delivery}/pickup-eligible`,
      token,
    ).expect(403);
  });


  // ==========================================
  // CONSULTA SEGURA DEL CODIGO
  // ==========================================

  it('devuelve el codigo al inquilino autorizado sin cache', async () => {
    await get(
      `/deliveries/${codeDeliveryId}/pickup-code`,
      'tenant',
    )
      .expect(200)
      .expect('Cache-Control', 'no-store')
      .expect({
        pickupCode: testCodes.deriveCode(codeDeliveryId),
      });
  });

  it.each([
    'admin',
    'porter',
  ])('no permite consultar el codigo como %s', async (token) => {
    await get(
      `/deliveries/${codeDeliveryId}/pickup-code`,
      token,
    ).expect(403);
  });

  it('propietario con inquilino no recibe el codigo', async () => {
    await get(
      `/deliveries/${codeDeliveryId}/pickup-code`,
      'owner',
    ).expect(404);
  });

  it('entrega sin unidad no devuelve codigo', async () => {
    await get(
      `/deliveries/${f.unassigned}/pickup-code`,
      'tenant',
    ).expect(404);
  });

  it('entrega sin prueba no devuelve codigo', async () => {
    await get(
      `/deliveries/${f.delivery}/pickup-code`,
      'tenant',
    ).expect(404);
  });

  it('entrega retirada no devuelve codigo', async () => {
    await get(
      `/deliveries/${todayDeliveryId}/pickup-code`,
      'tenant',
    ).expect(404);
  });

  it('rechaza un identificador invalido', async () => {
    await get(
      '/deliveries/invalid/pickup-code',
      'tenant',
    ).expect(400);
  });

  it('no devuelve un codigo si la clave no coincide', async () => {
    vi.stubEnv(
      'DELIVERY_CODE_SECRET',
      '44'.repeat(32),
    );

    try {
      await get(
        `/deliveries/${codeDeliveryId}/pickup-code`,
        'tenant',
      ).expect(404);
    } finally {
      vi.stubEnv(
        'DELIVERY_CODE_SECRET',
        TEST_DELIVERY_SECRET,
      );
    }
  });

  it('falla de forma segura si no existe la clave', async () => {
    vi.stubEnv(
      'DELIVERY_CODE_SECRET',
      '',
    );

    try {
      await get(
        `/deliveries/${codeDeliveryId}/pickup-code`,
        'tenant',
      ).expect(503);
    } finally {
      vi.stubEnv(
        'DELIVERY_CODE_SECRET',
        TEST_DELIVERY_SECRET,
      );
    }
  });
  // ==========================================
  // LIMPIEZA DE FIXTURES
  // ==========================================

  afterAll(async () => {
    try {
      if (app) {
        await app.close();
      }

      if (fixtureDb && f) {
        const where = {
          orgId: {
            in: [f.org, f.externalOrg],
          },
        };

        await fixtureDb.$transaction(async (tx) => {
          await tx.attachment.deleteMany({ where });
          await tx.delivery.deleteMany({ where });
          await tx.shift.deleteMany({ where });
          await tx.staff.deleteMany({ where });
          await tx.unitMembership.deleteMany({ where });
          await tx.accountRole.deleteMany({ where });
          await tx.account.deleteMany({ where });
          await tx.person.deleteMany({ where });
          await tx.unit.deleteMany({ where });
          await tx.building.deleteMany({ where });

          await tx.organization.deleteMany({
            where: {
              id: {
                in: [f.org, f.externalOrg],
              },
            },
          });
        });
      }
    } finally {
      if (fixtureDb) {
        await fixtureDb.$disconnect();
      }

      vi.unstubAllEnvs();
    }
  });
});


import {
  Controller,
  Get,
  type INestApplication,
} from '@nestjs/common';

import { Test } from '@nestjs/testing';

import {
  afterAll,
  beforeAll,
  beforeEach,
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

import {
  Roles,
} from '../src/decorators/roles.decorator.js';

const seedId = (n: number): string =>
  `ed1f1000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const ISSUER =
  'http://127.0.0.1:54321/auth/v1';


// ==========================================
// CONTROLADOR EXCLUSIVO DE PRUEBAS
// ==========================================

const adminOperation = vi.fn(() => ({
  authorized: true,
}));

@Controller('__test__')
class AuthorizationTestController {

  @Get('admin')
  @Roles('admin')
  adminOnly() {
    return adminOperation();
  }

  @Get('without-role')
  withoutRole() {
    return { authorized: true };
  }
}


// ==========================================
// PERFILES DE PRUEBA
// ==========================================

const profiles = [
  {
    name: 'Admin A',
    token: 'test-admin-a',
    key: 'SEED_AUTH_ADMIN_A',
    org: 1,
    account: 601,
    person: 401,
    role: 'admin',
    buildings: [10, 11],
    deniedBuilding: 12,
  },
  {
    name: 'Admin C',
    token: 'test-admin-c',
    key: 'SEED_AUTH_ADMIN_C',
    org: 2,
    account: 602,
    person: 402,
    role: 'admin',
    buildings: [12],
    deniedBuilding: 10,
  },
  {
    name: 'Resident Andes',
    token: 'test-resident-andes',
    key: 'SEED_AUTH_RESIDENT_ANDES',
    org: 1,
    account: 605,
    person: 405,
    role: 'resident',
    buildings: [10],
    deniedBuilding: 11,
  },
  {
    name: 'Resident B',
    token: 'test-resident-b',
    key: 'SEED_AUTH_RESIDENT_B',
    org: 1,
    account: 606,
    person: 406,
    role: 'resident',
    buildings: [11],
    deniedBuilding: 10,
  },
  {
    name: 'Resident C',
    token: 'test-resident-c',
    key: 'SEED_AUTH_RESIDENT_C',
    org: 2,
    account: 607,
    person: 407,
    role: 'resident',
    buildings: [12],
    deniedBuilding: 11,
  },
] as const;


// ==========================================
// SUITE DE PRUEBAS HTTP
// ==========================================

describe('Auth y RBAC (e2e)', () => {
  let app: INestApplication<App>;

  const getClaims = vi.fn(
    async (token: string) => {

      const baseClaims = {
        iss: ISSUER,
        aud: ['authenticated'],
        role: 'authenticated',
        exp: Math.floor(Date.now() / 1000) + 3600,
      };

      // Usuario autenticado sin permisos EdiFlow.

      if (token === 'test-unlinked') {
        return {
          data: {
            claims: {
              ...baseClaims,
              sub: '00000000-0000-4000-8000-000000000099',
              app_roles: [],
            },
          },
          error: null,
        };
      }

      // Portero para comprobar RBAC por HTTP.

      if (token === 'test-porter') {
        return {
          data: {
            claims: {
              ...baseClaims,
              sub: process.env.SEED_AUTH_PORTER_ANDES,
              org_id: seedId(1),
              app_roles: ['porter'],
            },
          },
          error: null,
        };
      }

      const profile = profiles.find(
        (item) => item.token === token,
      );

      // Simular el rechazo de un JWT invalido.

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
        data: {
          claims: {
            ...baseClaims,
            sub: process.env[profile.key],
            org_id: seedId(profile.org),
            app_roles: [profile.role],
          },
        },
        error: null,
      };
    },
  );


  // ========================================
  // PREPARACION DEL ENTORNO
  // ========================================

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;

    assertLocalDatabase(databaseUrl);

    if (!databaseUrl) {
      throw new Error('DATABASE_URL no configurada');
    }

    const url = new URL(databaseUrl);

    if (
      url.username !== 'ediflow_app' ||
      url.port !== '54322'
    ) {
      throw new Error(
        'Las pruebas requieren Supabase local y ediflow_app',
      );
    }

    for (const profile of profiles) {
      if (!process.env[profile.key]) {
        throw new Error(`Falta ${profile.key}`);
      }
    }

    if (!process.env.SEED_AUTH_PORTER_ANDES) {
      throw new Error(
        'Falta SEED_AUTH_PORTER_ANDES',
      );
    }

    vi.stubEnv(
      'SUPABASE_JWT_ISSUER',
      ISSUER,
    );

    const moduleFixture =
      await Test.createTestingModule({
        imports: [AppModule],
        controllers: [
          AuthorizationTestController,
        ],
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

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      vi.unstubAllEnvs();
    }
  });


  // ========================================
  // 1. AUTENTICACION OBLIGATORIA
  // ========================================

  it('devuelve 401 cuando no existe token', async () => {
    await request(app.getHttpServer())
      .post('/auth/session')
      .send({})
      .expect(401);

    expect(getClaims).not.toHaveBeenCalled();
  });

  it('devuelve 401 cuando Auth rechaza el token', async () => {
    await request(app.getHttpServer())
      .post('/auth/session')
      .set(
        'Authorization',
        'Bearer invalid-token',
      )
      .send({})
      .expect(401);
  });

  it('devuelve 403 para usuario sin permisos EdiFlow', async () => {
    await request(app.getHttpServer())
      .post('/auth/session')
      .set(
        'Authorization',
        'Bearer test-unlinked',
      )
      .send({})
      .expect(403);
  });

  it('devuelve 400 si buildingId no es UUID', async () => {
    await request(app.getHttpServer())
      .post('/auth/session')
      .set(
        'Authorization',
        'Bearer test-admin-a',
      )
      .send({
        buildingId: 'invalid-building',
      })
      .expect(400);
  });


  // ========================================
  // 2. IDENTIDAD Y AMBITO POR PERFIL
  // ========================================

  it.each(profiles)(
    'resuelve la sesion de $name mediante RLS',
    async (profile) => {

      const buildingIds =
        profile.buildings.map(seedId);

      const activeBuildingId =
        buildingIds.length === 1
          ? buildingIds[0] ?? null
          : null;

      await request(app.getHttpServer())
        .post('/auth/session')
        .set(
          'Authorization',
          `Bearer ${profile.token}`,
        )
        .send({})
        .expect(200)
        .expect({
          accountId: seedId(profile.account),
          personId: seedId(profile.person),
          orgId: seedId(profile.org),
          appRoles: [profile.role],
          buildingIds,
          activeBuildingId,
        });
    },
  );


  // ========================================
  // 3. AISLAMIENTO DE EDIFICIOS
  // ========================================

  it.each(profiles)(
    'impide seleccionar edificios no autorizados a $name',
    async (profile) => {

      await request(app.getHttpServer())
        .post('/auth/session')
        .set(
          'Authorization',
          `Bearer ${profile.token}`,
        )
        .send({
          buildingId: seedId(
            profile.deniedBuilding,
          ),
        })
        .expect(403);
    },
  );

  it('permite al Admin A seleccionar el edificio B de su organizacion', async () => {
    await request(app.getHttpServer())
      .post('/auth/session')
      .set(
        'Authorization',
        'Bearer test-admin-a',
      )
      .send({
        buildingId: seedId(11),
      })
      .expect(200)
      .expect({
        accountId: seedId(601),
        personId: seedId(401),
        orgId: seedId(1),
        appRoles: ['admin'],
        buildingIds: [
          seedId(10),
          seedId(11),
        ],
        activeBuildingId: seedId(11),
      });
  });


  // ========================================
  // 4. RBAC EN ENDPOINTS PROTEGIDOS
  // ========================================

  it('permite al administrador acceder a un endpoint administrativo', async () => {
    await request(app.getHttpServer())
      .get('/__test__/admin')
      .set(
        'Authorization',
        'Bearer test-admin-a',
      )
      .expect(200)
      .expect({
        authorized: true,
      });

    expect(adminOperation)
      .toHaveBeenCalledTimes(1);
  });

  it('impide al residente ejecutar un endpoint administrativo', async () => {
    await request(app.getHttpServer())
      .get('/__test__/admin')
      .set(
        'Authorization',
        'Bearer test-resident-andes',
      )
      .expect(403);

    expect(adminOperation)
      .not.toHaveBeenCalled();
  });

  it('impide al portero ejecutar un endpoint administrativo', async () => {
    await request(app.getHttpServer())
      .get('/__test__/admin')
      .set(
        'Authorization',
        'Bearer test-porter',
      )
      .expect(403);

    expect(adminOperation)
      .not.toHaveBeenCalled();
  });

  it('impide acceder a un endpoint administrativo sin token', async () => {
    await request(app.getHttpServer())
      .get('/__test__/admin')
      .expect(401);

    expect(adminOperation)
      .not.toHaveBeenCalled();
  });

  it('deniega por defecto endpoints sin roles declarados', async () => {
    await request(app.getHttpServer())
      .get('/__test__/without-role')
      .set(
        'Authorization',
        'Bearer test-admin-a',
      )
      .expect(403);
  });
});

import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Client } from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { SUPABASE_CLIENT } from '../src/config/supabase.provider.js';
import type { AppRole } from '../src/models/auth-user.model.js';
import {
  createDisposableDatabase,
  dropDisposableDatabase,
  type DisposableDatabase,
} from './helpers/e2e-database.js';

// ED-108 · el residente necesita el ID de su unidad para POST /visits.
// Guards, Prisma y RLS son reales; el único doble es Supabase Auth.

const ISSUER = 'http://127.0.0.1:54321/auth/v1';
const PATH = '/me/units';

const ids = {
  org: randomUUID(),
  externalOrg: randomUUID(),
  building: randomUUID(),
  otherBuilding: randomUUID(),
  inactiveBuilding: randomUUID(),
  externalBuilding: randomUUID(),
  tower: randomUUID(),
  inactiveTower: randomUUID(),
  ownUnit: randomUUID(),
  secondUnit: randomUUID(),
  otherBuildingUnit: randomUUID(),
  expiredUnit: randomUUID(),
  endsTodayUnit: randomUUID(),
  futureUnit: randomUUID(),
  neighbourUnit: randomUUID(),
  inactiveUnit: randomUUID(),
  inactiveBuildingUnit: randomUUID(),
  externalUnit: randomUUID(),
};

interface Actor {
  personId: string;
  authUserId: string;
  orgId: string;
  roles: AppRole[];
}

function actor(roles: AppRole[], orgId = ids.org): Actor {
  return { personId: randomUUID(), authUserId: randomUUID(), orgId, roles };
}

const actors = {
  resident: actor(['resident']),
  neighbour: actor(['resident']),
  withoutUnits: actor(['resident']),
  adminResident: actor(['admin', 'resident']),
  admin: actor(['admin']),
  porter: actor(['porter']),
  external: actor(['resident'], ids.externalOrg),
};

const getClaims = vi.fn(async (token: string) => {
  const found = (actors as Record<string, Actor | undefined>)[token];
  if (!found) {
    return { data: null, error: { message: 'Invalid JWT', status: 401 } };
  }
  return {
    data: {
      claims: {
        sub: found.authUserId,
        iss: ISSUER,
        aud: ['authenticated'],
        role: 'authenticated',
        exp: Math.floor(Date.now() / 1000) + 3600,
        org_id: found.orgId,
        app_roles: found.roles,
      },
    },
    error: null,
  };
});

describe('ED-108 · GET /me/units HTTP + DB', () => {
  let db: DisposableDatabase | undefined;
  let admin: Client;
  let http: INestApplication<App> | undefined;
  let moduleFixture: TestingModule | undefined;

  beforeAll(async () => {
    db = await createDisposableDatabase({ prefix: 'ediflow_me_units' });
    admin = db.admin;
    await seedFixtures();

    vi.stubEnv('DATABASE_URL', db.appConnectionString);
    vi.stubEnv('SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'me-units-test-only');
    vi.stubEnv('QR_SECRET', 'me-units-test-only-secret-no-productivo-0123');
    vi.stubEnv('SUPABASE_JWT_ISSUER', ISSUER);

    moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(SUPABASE_CLIENT)
      .useValue({ auth: { getClaims } })
      .compile();
    http = moduleFixture.createNestApplication();
    await http.init();
  }, 180_000);

  afterAll(async () => {
    await (http ?? moduleFixture)?.close().catch(() => undefined);
    await dropDisposableDatabase(db);
    vi.unstubAllEnvs();
  });

  // Los días son relativos al día local de Argentina, el mismo que usa RLS.
  async function seedMembership(
    unitId: string,
    personId: string,
    role: 'owner' | 'tenant',
    fromDays: number,
    toDays: number | null,
  ): Promise<void> {
    await admin.query(
      `INSERT INTO public.unit_memberships
       (id, org_id, building_id, unit_id, person_id, role, valid_from, valid_to)
       SELECT $1, u.org_id, u.building_id, u.id, $3, $4::public.membership_role,
              today.day + $5::integer, today.day + $6::integer
       FROM public.units u,
            (SELECT (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date
                    AS day) today
       WHERE u.id = $2`,
      [randomUUID(), unitId, personId, role, fromDays, toDays],
    );
  }

  async function seedFixtures(): Promise<void> {
    await admin.query(
      `INSERT INTO public.organizations (id, name)
       VALUES ($1, 'Org ED-108'), ($2, 'Org externa ED-108')`,
      [ids.org, ids.externalOrg],
    );
    await admin.query(
      `INSERT INTO public.roles (code, name, is_active) VALUES
       ('admin', 'Admin', true), ('porter', 'Porter', true),
       ('resident', 'Resident', true)`,
    );
    await admin.query(
      `INSERT INTO public.buildings (id, org_id, name, address, is_active) VALUES
       ($1, $5, 'Torre Andes', 'Fixture', true),
       ($2, $5, 'Edificio B', 'Fixture', true),
       ($3, $5, 'Edificio cerrado', 'Fixture', false),
       ($4, $6, 'Edificio externo', 'Fixture', true)`,
      [
        ids.building,
        ids.otherBuilding,
        ids.inactiveBuilding,
        ids.externalBuilding,
        ids.org,
        ids.externalOrg,
      ],
    );
    await admin.query(
      `INSERT INTO public.towers (id, org_id, building_id, name, is_active)
       VALUES ($1, $3, $4, 'Torre A', true), ($2, $3, $4, 'Torre vieja', false)`,
      [ids.tower, ids.inactiveTower, ids.org, ids.building],
    );

    const units: [string, string, string, string | null, string, boolean][] = [
      [ids.ownUnit, ids.org, ids.building, ids.tower, '402', true],
      [ids.secondUnit, ids.org, ids.building, ids.inactiveTower, '101', true],
      [ids.otherBuildingUnit, ids.org, ids.otherBuilding, null, '900', true],
      [ids.expiredUnit, ids.org, ids.building, null, '201', true],
      [ids.endsTodayUnit, ids.org, ids.building, null, '202', true],
      [ids.futureUnit, ids.org, ids.building, null, '203', true],
      [ids.neighbourUnit, ids.org, ids.building, ids.inactiveTower, '403', true],
      [ids.inactiveUnit, ids.org, ids.building, null, '404', false],
      [ids.inactiveBuildingUnit, ids.org, ids.inactiveBuilding, null, '1', true],
      [ids.externalUnit, ids.externalOrg, ids.externalBuilding, null, '402', true],
    ];
    for (const unit of units) {
      await admin.query(
        `INSERT INTO public.units
         (id, org_id, building_id, tower_id, code, is_active)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        unit,
      );
    }

    for (const [name, item] of Object.entries(actors)) {
      const accountId = randomUUID();
      await admin.query(
        `INSERT INTO public.people (id, org_id, full_name, is_active)
         VALUES ($1, $2, $3, true)`,
        [item.personId, item.orgId, name],
      );
      await admin.query(
        `INSERT INTO public.accounts
         (id, org_id, person_id, auth_user_id, is_active, updated_at)
         VALUES ($1, $2, $3, $4, true, now())`,
        [accountId, item.orgId, item.personId, item.authUserId],
      );
      for (const role of item.roles) {
        await admin.query(
          `INSERT INTO public.account_roles (org_id, account_id, role_code)
           VALUES ($1, $2, $3)`,
          [item.orgId, accountId, role],
        );
      }
    }

    const { resident, neighbour, adminResident, external } = actors;
    await seedMembership(ids.ownUnit, resident.personId, 'tenant', 0, null);
    await seedMembership(ids.secondUnit, resident.personId, 'owner', -30, 1);
    await seedMembership(ids.otherBuildingUnit, resident.personId, 'owner', -30, null);
    await seedMembership(ids.expiredUnit, resident.personId, 'tenant', -30, -1);
    await seedMembership(ids.endsTodayUnit, resident.personId, 'tenant', -30, 0);
    await seedMembership(ids.futureUnit, resident.personId, 'tenant', 1, null);
    await seedMembership(ids.inactiveUnit, resident.personId, 'tenant', -30, null);
    await seedMembership(ids.inactiveBuildingUnit, resident.personId, 'tenant', -30, null);
    await seedMembership(ids.neighbourUnit, neighbour.personId, 'tenant', -30, null);
    await seedMembership(ids.neighbourUnit, adminResident.personId, 'owner', -30, null);
    await seedMembership(ids.externalUnit, external.personId, 'owner', -30, null);
  }

  function get(token?: keyof typeof actors) {
    const call = request(http!.getHttpServer()).get(PATH);
    return token ? call.set('Authorization', `Bearer ${token}`) : call;
  }

  it('devuelve solo las unidades vigentes, ordenadas por edificio y código', async () => {
    const response = await get('resident');

    expect(response.status).toBe(200);
    // Quedan afuera: vencida, que termina hoy, futura, inactiva, edificio inactivo y ajenas.
    expect(response.body).toStrictEqual([
      {
        id: ids.otherBuildingUnit,
        code: '900',
        buildingId: ids.otherBuilding,
        buildingName: 'Edificio B',
        towerName: null,
      },
      {
        id: ids.secondUnit,
        code: '101',
        buildingId: ids.building,
        buildingName: 'Torre Andes',
        towerName: null,
      },
      {
        id: ids.ownUnit,
        code: '402',
        buildingId: ids.building,
        buildingName: 'Torre Andes',
        towerName: 'Torre A',
      },
    ]);
  });

  it('no mezcla unidades de otra persona ni de otra organización', async () => {
    const neighbour = await get('neighbour');
    const external = await get('external');

    expect(neighbour.body.map((unit: { id: string }) => unit.id)).toEqual([
      ids.neighbourUnit,
    ]);
    expect(external.body.map((unit: { id: string }) => unit.id)).toEqual([
      ids.externalUnit,
    ]);
  });

  it('quien además es admin recibe solo sus unidades, no todas las del edificio', async () => {
    const response = await get('adminResident');

    expect(response.status).toBe(200);
    // Como admin, RLS le mostraría la torre inactiva: igual no se informa.
    expect(response.body).toStrictEqual([
      {
        id: ids.neighbourUnit,
        code: '403',
        buildingId: ids.building,
        buildingName: 'Torre Andes',
        towerName: null,
      },
    ]);
  });

  it('devuelve una lista vacía si no tiene unidades vigentes', async () => {
    const response = await get('withoutUnits');

    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
  });

  it('rechaza sin sesión (401) y a quien no es residente (403)', async () => {
    expect((await get()).status).toBe(401);
    expect((await get('admin')).status).toBe(403);
    expect((await get('porter')).status).toBe(403);
  });

  it('el ID que devuelve sirve para autorizar una visita', async () => {
    const [unit] = (await get('neighbour')).body as { id: string }[];
    const start = Date.now() + 60 * 60 * 1000;
    const response = await request(http!.getHttpServer())
      .post('/visits')
      .set('Authorization', 'Bearer neighbour')
      .send({
        unitId: unit?.id,
        visitorName: 'María Gómez',
        reason: 'Visita familiar',
        validFrom: new Date(start).toISOString(),
        validTo: new Date(start + 60 * 60 * 1000).toISOString(),
      });

    expect(response.status).toBe(201);
  });
});

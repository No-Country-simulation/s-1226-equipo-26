import { randomUUID } from 'node:crypto';

import { type INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { Client } from 'pg';
import request, { type Response } from 'supertest';
import type { App } from 'supertest/types.js';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { AppModule } from '../src/app.module.js';
import { SUPABASE_CLIENT } from '../src/config/supabase.provider.js';
import type { AppRole } from '../src/models/auth-user.model.js';
import {
  createDisposableDatabase,
  dropDisposableDatabase,
  type DisposableDatabase,
} from './helpers/e2e-database.js';

// @R-ACC-13 · T-51/T-52/C-13 · aceptación HTTP + PostgreSQL real.
// AppModule, AuthGuard, RolesGuard, Prisma y RLS son reales. El único doble
// externo es SUPABASE_CLIENT.auth.getClaims. No se importa DTO ni servicio:
// la aserción atraviesa GET /porteria/visits/today como lo haría la tablet.

const ISSUER = 'http://127.0.0.1:54321/auth/v1';
const TEST_SECRET = 't51-test-only-secret-no-productivo-0123456789';
const PATH = '/porteria/visits/today';
const PORTER_TOKEN = 't51-porter-token';
const ADMINPORTER_TOKEN = 't51-admin-porter-token';
const MULTI_ADMIN_TOKEN = 't51-multi-admin-token';
const MULTI_RESIDENT_TOKEN = 't51-multi-resident-token';
const RESIDENT_TOKEN = 't51-resident-token';
const HOUR_MS = 60 * 60 * 1000;

const ids = {
  org: randomUUID(),
  externalOrg: randomUUID(),
  building: randomUUID(),
  otherBuilding: randomUUID(),
  emptyBuilding: randomUUID(),
  expiredBuilding: randomUUID(),
  externalBuilding: randomUUID(),
  unit: randomUUID(),
  otherUnit: randomUUID(),
  emptyUnit: randomUUID(),
  expiredUnit: randomUUID(),
  externalUnit: randomUUID(),
  porterPerson: randomUUID(),
  porterAccount: randomUUID(),
  porterAuth: randomUUID(),
  adminPorterPerson: randomUUID(),
  adminPorterAccount: randomUUID(),
  adminPorterAuth: randomUUID(),
  adminPorterStaff: randomUUID(),
  adminPorterShift: randomUUID(),
  multiAdminPerson: randomUUID(),
  multiAdminAccount: randomUUID(),
  multiAdminAuth: randomUUID(),
  multiResidentPerson: randomUUID(),
  multiResidentAccount: randomUUID(),
  multiResidentAuth: randomUUID(),
  residentPerson: randomUUID(),
  residentAccount: randomUUID(),
  residentAuth: randomUUID(),
  authorPerson: randomUUID(),
  externalAuthorPerson: randomUUID(),
  authorMembership: randomUUID(),
  externalAuthorMembership: randomUUID(),
  mainStaff: randomUUID(),
  emptyStaff: randomUUID(),
  expiredStaff: randomUUID(),
  mainShift: randomUUID(),
  emptyShift: randomUUID(),
  expiredShift: randomUUID(),
  fullDayVisit: '10000000-0000-4000-8000-000000000001',
  tieVisitA: '10000000-0000-4000-8000-000000000002',
  tieVisitB: '10000000-0000-4000-8000-000000000003',
  lateVisit: '10000000-0000-4000-8000-000000000004',
  outsideUpperVisit: '10000000-0000-4000-8000-000000000005',
  outsideLowerVisit: '10000000-0000-4000-8000-000000000006',
  otherBuildingVisit: '10000000-0000-4000-8000-000000000007',
  externalVisit: '10000000-0000-4000-8000-000000000008',
  sentinelPass: '10000000-0000-4000-8000-000000000009',
};

interface Identity {
  sub: string;
  orgId: string;
  roles: AppRole[];
}

const identities: Record<string, Identity> = {
  [PORTER_TOKEN]: {
    sub: ids.porterAuth,
    orgId: ids.org,
    roles: ['porter'],
  },
  [ADMINPORTER_TOKEN]: {
    sub: ids.adminPorterAuth,
    orgId: ids.org,
    roles: ['admin', 'porter'],
  },
  [MULTI_ADMIN_TOKEN]: {
    sub: ids.multiAdminAuth,
    orgId: ids.org,
    roles: ['admin', 'porter'],
  },
  [MULTI_RESIDENT_TOKEN]: {
    sub: ids.multiResidentAuth,
    orgId: ids.org,
    roles: ['resident', 'porter'],
  },
  [RESIDENT_TOKEN]: {
    sub: ids.residentAuth,
    orgId: ids.org,
    roles: ['resident'],
  },
};

const getClaims = vi.fn(async (token: string) => {
  const identity = identities[token];
  if (!identity) {
    return {
      data: null,
      error: { message: 'Invalid JWT', status: 401 },
    };
  }
  return {
    data: {
      claims: {
        sub: identity.sub,
        iss: ISSUER,
        aud: ['authenticated'],
        role: 'authenticated',
        exp: Math.floor(Date.now() / 1000) + 3600,
        org_id: identity.orgId,
        app_roles: identity.roles,
      },
    },
    error: null,
  };
});

interface DayRange {
  lower: Date;
  upper: Date;
}

describe('R-ACC-13 · GET /porteria/visits/today HTTP + DB', () => {
  let db: DisposableDatabase | undefined;
  let admin: Client;
  let appSql: Client;
  let http: INestApplication<App>;
  let moduleFixture: TestingModule | undefined;
  let today: DayRange;

  beforeAll(async () => {
    db = await createDisposableDatabase({ prefix: 'ediflow_t51' });
    admin = db.admin;
    appSql = new Client({ connectionString: db.appConnectionString });
    await appSql.connect();

    const range = await appSql.query<{ lower: Date; upper: Date }>(
      `SELECT lower(ediflow_private.local_day_range()) AS lower,
              upper(ediflow_private.local_day_range()) AS upper`,
    );
    today = { lower: range.rows[0].lower, upper: range.rows[0].upper };

    await seedFixtures();

    vi.stubEnv('DATABASE_URL', db.appConnectionString);
    vi.stubEnv('SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 't51-test-only-service-role');
    vi.stubEnv('QR_SECRET', TEST_SECRET);
    vi.stubEnv('SUPABASE_JWT_ISSUER', ISSUER);

    moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(SUPABASE_CLIENT)
      .useValue({ auth: { getClaims } })
      .compile();

    http = moduleFixture.createNestApplication();
    await http.init();
  }, 180_000);

  afterAll(async () => {
    if (http) {
      await http.close().catch(() => undefined);
    } else {
      await moduleFixture?.close().catch(() => undefined);
    }
    await appSql?.end().catch(() => undefined);
    await dropDisposableDatabase(db);
    vi.unstubAllEnvs();
  });

  async function seedActor(
    personId: string,
    accountId: string,
    authUserId: string,
    orgId: string,
    fullName: string,
    roles: AppRole[],
  ): Promise<void> {
    await admin.query(
      `INSERT INTO public.people (id, org_id, full_name, is_active)
       VALUES ($1, $2, $3, true)`,
      [personId, orgId, fullName],
    );
    await admin.query(
      `INSERT INTO public.accounts
       (id, org_id, person_id, auth_user_id, is_active, updated_at)
       VALUES ($1, $2, $3, $4, true, now())`,
      [accountId, orgId, personId, authUserId],
    );
    for (const role of roles) {
      await admin.query(
        `INSERT INTO public.account_roles (org_id, account_id, role_code)
         VALUES ($1, $2, $3)`,
        [orgId, accountId, role],
      );
    }
  }

  async function seedVisit(
    id: string,
    orgId: string,
    buildingId: string,
    unitId: string,
    authorId: string,
    validFrom: Date,
    validTo: Date,
    visitorName: string,
  ): Promise<void> {
    await admin.query(
      `INSERT INTO public.visits
       (id, org_id, building_id, unit_id, authorized_by_person_id,
        visitor_name, reason, valid_from, valid_to, recurrence, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'Fixture R-ACC-13',
               $7::timestamptz, $8::timestamptz, NULL, 'programada')`,
      [id, orgId, buildingId, unitId, authorId, visitorName, validFrom, validTo],
    );
  }

  async function seedFixtures(): Promise<void> {
    await admin.query('BEGIN');
    try {
      await admin.query(
        `INSERT INTO public.organizations (id, name) VALUES
         ($1, 'Org R-ACC-13'), ($2, 'Org externa R-ACC-13')`,
        [ids.org, ids.externalOrg],
      );
      await admin.query(
        `INSERT INTO public.roles (code, name, is_active) VALUES
         ('admin', 'Admin', true), ('porter', 'Porter', true),
         ('resident', 'Resident', true)`,
      );
      await admin.query(
        `INSERT INTO public.buildings
         (id, org_id, name, address, is_active) VALUES
         ($1, $6, 'Principal', 'Fixture', true),
         ($2, $6, 'Otro edificio', 'Fixture', true),
         ($3, $6, 'Día vacío', 'Fixture', true),
         ($4, $6, 'Turno vencido', 'Fixture', true),
         ($5, $7, 'Edificio externo', 'Fixture', true)`,
        [
          ids.building,
          ids.otherBuilding,
          ids.emptyBuilding,
          ids.expiredBuilding,
          ids.externalBuilding,
          ids.org,
          ids.externalOrg,
        ],
      );
      await admin.query(
        `INSERT INTO public.units
         (id, org_id, building_id, code, is_active) VALUES
         ($1, $6, $7, 'MAIN', true),
         ($2, $6, $8, 'OTHER', true),
         ($3, $6, $9, 'EMPTY', true),
         ($4, $6, $10, 'EXPIRED', true),
         ($5, $11, $12, 'EXTERNAL', true)`,
        [
          ids.unit,
          ids.otherUnit,
          ids.emptyUnit,
          ids.expiredUnit,
          ids.externalUnit,
          ids.org,
          ids.building,
          ids.otherBuilding,
          ids.emptyBuilding,
          ids.expiredBuilding,
          ids.externalOrg,
          ids.externalBuilding,
        ],
      );

      await seedActor(
        ids.porterPerson,
        ids.porterAccount,
        ids.porterAuth,
        ids.org,
        'Porter con turno',
        ['porter'],
      );
      await seedActor(
        ids.adminPorterPerson,
        ids.adminPorterAccount,
        ids.adminPorterAuth,
        ids.org,
        'Admin y porter con turno',
        ['admin', 'porter'],
      );
      await seedActor(
        ids.multiAdminPerson,
        ids.multiAdminAccount,
        ids.multiAdminAuth,
        ids.org,
        'Admin y porter sin turno',
        ['admin', 'porter'],
      );
      await seedActor(
        ids.multiResidentPerson,
        ids.multiResidentAccount,
        ids.multiResidentAuth,
        ids.org,
        'Resident y porter sin turno',
        ['resident', 'porter'],
      );
      await seedActor(
        ids.residentPerson,
        ids.residentAccount,
        ids.residentAuth,
        ids.org,
        'Resident sin rol porter',
        ['resident'],
      );
      await admin.query(
        `INSERT INTO public.people (id, org_id, full_name, is_active) VALUES
         ($1, $2, 'Autora de visitas', true),
         ($3, $4, 'Autora externa', true)`,
        [ids.authorPerson, ids.org, ids.externalAuthorPerson, ids.externalOrg],
      );
      await admin.query(
        `INSERT INTO public.unit_memberships
         (id, org_id, building_id, unit_id, person_id, role, valid_from, valid_to)
         VALUES
         ($1, $3, $4, $5, $6, 'owner', '2020-01-01', NULL),
         ($2, $7, $8, $9, $10, 'owner', '2020-01-01', NULL)`,
        [
          ids.authorMembership,
          ids.externalAuthorMembership,
          ids.org,
          ids.building,
          ids.unit,
          ids.authorPerson,
          ids.externalOrg,
          ids.externalBuilding,
          ids.externalUnit,
          ids.externalAuthorPerson,
        ],
      );

      await admin.query(
        `INSERT INTO public.staff
         (id, org_id, building_id, person_id, position, is_active) VALUES
         ($1, $4, $5, $7, 'Porter', true),
         ($2, $4, $6, $7, 'Porter', true),
         ($3, $4, $8, $7, 'Porter', true)`,
        [
          ids.mainStaff,
          ids.emptyStaff,
          ids.expiredStaff,
          ids.org,
          ids.building,
          ids.emptyBuilding,
          ids.porterPerson,
          ids.expiredBuilding,
        ],
      );
      await admin.query(
        `INSERT INTO public.shifts
         (id, org_id, building_id, staff_id, starts_at, ends_at) VALUES
         ($1, $4, $5, $7, now() - interval '1 hour', now() + interval '1 hour'),
         ($2, $4, $6, $8, now() - interval '1 hour', now() + interval '1 hour'),
         ($3, $4, $9, $10, now() - interval '2 hours', now() - interval '1 hour')`,
        [
          ids.mainShift,
          ids.emptyShift,
          ids.expiredShift,
          ids.org,
          ids.building,
          ids.emptyBuilding,
          ids.mainStaff,
          ids.emptyStaff,
          ids.expiredBuilding,
          ids.expiredStaff,
        ],
      );
      await admin.query(
        `INSERT INTO public.staff
         (id, org_id, building_id, person_id, position, is_active)
         VALUES ($1, $2, $3, $4, 'Porter', true)`,
        [
          ids.adminPorterStaff,
          ids.org,
          ids.building,
          ids.adminPorterPerson,
        ],
      );
      await admin.query(
        `INSERT INTO public.shifts
         (id, org_id, building_id, staff_id, starts_at, ends_at)
         VALUES (
           $1, $2, $3, $4,
           now() - interval '1 hour', now() + interval '1 hour'
         )`,
        [
          ids.adminPorterShift,
          ids.org,
          ids.building,
          ids.adminPorterStaff,
        ],
      );

      const lower = today.lower.getTime();
      const upper = today.upper.getTime();
      // Inserción deliberadamente fuera de orden: la respuesta debe ordenar.
      await seedVisit(
        ids.lateVisit,
        ids.org,
        ids.building,
        ids.unit,
        ids.authorPerson,
        new Date(lower + 2 * HOUR_MS),
        new Date(lower + 3 * HOUR_MS),
        'Visita tarde',
      );
      await seedVisit(
        ids.tieVisitB,
        ids.org,
        ids.building,
        ids.unit,
        ids.authorPerson,
        new Date(lower + HOUR_MS),
        new Date(lower + 2 * HOUR_MS),
        'Visita empate B',
      );
      await seedVisit(
        ids.outsideUpperVisit,
        ids.org,
        ids.building,
        ids.unit,
        ids.authorPerson,
        new Date(upper),
        new Date(upper + HOUR_MS),
        'Visita desde el límite superior',
      );
      await seedVisit(
        ids.tieVisitA,
        ids.org,
        ids.building,
        ids.unit,
        ids.authorPerson,
        new Date(lower + HOUR_MS),
        new Date(lower + 2 * HOUR_MS),
        'Visita empate A',
      );
      await seedVisit(
        ids.outsideLowerVisit,
        ids.org,
        ids.building,
        ids.unit,
        ids.authorPerson,
        new Date(lower - HOUR_MS),
        new Date(lower),
        'Visita hasta el límite inferior',
      );
      await seedVisit(
        ids.fullDayVisit,
        ids.org,
        ids.building,
        ids.unit,
        ids.authorPerson,
        new Date(lower),
        new Date(upper),
        'Visita día completo',
      );
      await seedVisit(
        ids.otherBuildingVisit,
        ids.org,
        ids.otherBuilding,
        ids.otherUnit,
        ids.authorPerson,
        new Date(lower),
        new Date(upper),
        'Visita de otro edificio',
      );
      await seedVisit(
        ids.externalVisit,
        ids.externalOrg,
        ids.externalBuilding,
        ids.externalUnit,
        ids.externalAuthorPerson,
        new Date(lower),
        new Date(upper),
        'Visita de otra organización',
      );

      await admin.query(
        'ALTER TABLE public.qr_passes DISABLE TRIGGER qr_passes_issue_guard',
      );
      await admin.query(
        `INSERT INTO public.qr_passes
         (id, org_id, building_id, unit_id, visit_id, token_hash, nonce,
          manual_code_hash, valid_from, valid_to, status)
         SELECT $1, v.org_id, v.building_id, v.unit_id, v.id,
                'T51-TOKEN-HASH-SENTINEL', 'T51-NONCE-SENTINEL',
                'T51-MANUAL-HASH-SENTINEL', v.valid_from, v.valid_to, 'emitido'
         FROM public.visits v WHERE v.id = $2`,
        [ids.sentinelPass, ids.fullDayVisit],
      );
      await admin.query(
        'ALTER TABLE public.qr_passes ENABLE TRIGGER qr_passes_issue_guard',
      );
      await admin.query('COMMIT');
    } catch (error) {
      await admin.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  async function getToday(
    token: string,
    query?: Record<string, string | string[]>,
  ): Promise<Response> {
    let call = request(http.getHttpServer())
      .get(PATH)
      .set('Authorization', `Bearer ${token}`);
    if (query) {
      call = call.query(query);
    }
    return call;
  }

  async function writeSnapshot() {
    const result = await admin.query<{
      visits: number;
      passes: number;
      access_events: number;
      events: number;
    }>(
      `SELECT
         (SELECT COUNT(*)::int FROM public.visits) AS visits,
         (SELECT COUNT(*)::int FROM public.qr_passes) AS passes,
         (SELECT COUNT(*)::int FROM public.access_events) AS access_events,
         (SELECT COUNT(*)::int FROM public.events) AS events`,
    );
    return result.rows[0];
  }

  it('200 solo con visitas del día del edificio, orden valid_from ASC, id ASC y sin secretos', async () => {
    const response = await getToday(PORTER_TOKEN, {
      buildingId: ids.building.toUpperCase(),
    });

    expect(response.status).toBe(200);
    expect(response.body.map((visit: { id: string }) => visit.id)).toEqual([
      ids.fullDayVisit,
      ids.tieVisitA,
      ids.tieVisitB,
      ids.lateVisit,
    ]);
    const serialized = JSON.stringify(response.body);
    for (const sentinel of [
      'qrToken',
      'manualCode',
      'nonce',
      'tokenHash',
      'manualCodeHash',
      'T51-TOKEN-HASH-SENTINEL',
      'T51-NONCE-SENTINEL',
      'T51-MANUAL-HASH-SENTINEL',
      ids.otherBuildingVisit,
      ids.externalVisit,
      ids.outsideUpperVisit,
      ids.outsideLowerVisit,
    ]) {
      expect(serialized).not.toContain(sentinel);
    }
  });

  it('200 para admin+porter con turno sigue excluyendo visitas fuera del día', async () => {
    const response = await getToday(ADMINPORTER_TOKEN, {
      buildingId: ids.building,
    });

    expect(response.status).toBe(200);
    expect(response.body.map((visit: { id: string }) => visit.id)).toEqual([
      ids.fullDayVisit,
      ids.tieVisitA,
      ids.tieVisitB,
      ids.lateVisit,
    ]);
    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toContain(ids.outsideUpperVisit);
    expect(serialized).not.toContain(ids.outsideLowerVisit);
  });

  it('200 [] en un edificio autorizado sin visitas del día', async () => {
    const response = await getToday(PORTER_TOKEN, {
      buildingId: ids.emptyBuilding,
    });
    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
  });

  it('403 uniforme fuera de ámbito, otra org, UUID inexistente, turno vencido y multi-rol sin turno', async () => {
    const responses = await Promise.all([
      getToday(PORTER_TOKEN, { buildingId: ids.otherBuilding }),
      getToday(PORTER_TOKEN, { buildingId: ids.externalBuilding }),
      getToday(PORTER_TOKEN, { buildingId: randomUUID() }),
      getToday(PORTER_TOKEN, { buildingId: ids.expiredBuilding }),
      getToday(MULTI_ADMIN_TOKEN, { buildingId: ids.building }),
      getToday(MULTI_RESIDENT_TOKEN, { buildingId: ids.building }),
    ]);

    for (const response of responses) {
      expect(response.status).toBe(403);
      expect(response.body).toEqual(responses[0].body);
      expect(JSON.stringify(response.body)).not.toContain('Visita');
    }
  });

  it('403 para un rol sin porter aunque el edificio tenga turno', async () => {
    const response = await getToday(RESIDENT_TOKEN, {
      buildingId: ids.building,
    });
    expect(response.status).toBe(403);
  });

  it.each([
    ['ausente', undefined],
    ['vacío', { buildingId: '' }],
    ['no UUID', { buildingId: 'not-a-uuid' }],
    ['array', { buildingId: [ids.building, ids.otherBuilding] }],
  ])('400 nombrando buildingId cuando es %s', async (_case, query) => {
    const response = await getToday(PORTER_TOKEN, query);
    expect(response.status).toBe(400);
    expect(JSON.stringify(response.body)).toContain('buildingId');
  });

  it('distingue las fronteras 23:59/00:00 ART con p_at', async () => {
    const result = await appSql.query<{
      day: string;
      lower: Date;
      upper: Date;
    }>(
      `SELECT ediflow_private.local_today(p_at)::text AS day,
              lower(ediflow_private.local_day_range(p_at)) AS lower,
              upper(ediflow_private.local_day_range(p_at)) AS upper
       FROM (VALUES
         ('2026-12-20 23:59:00-03:00'::timestamptz),
         ('2026-12-21 00:00:00-03:00'::timestamptz)
       ) AS v(p_at)
       ORDER BY p_at`,
    );

    expect(result.rows.map((row) => row.day)).toEqual([
      '2026-12-20',
      '2026-12-21',
    ]);
    expect(result.rows[1].lower.getTime()).toBe(
      result.rows[0].upper.getTime(),
    );
  });

  it('no realiza escrituras en éxito ni en rechazo', async () => {
    const before = await writeSnapshot();
    await getToday(PORTER_TOKEN, { buildingId: ids.building });
    await getToday(PORTER_TOKEN, { buildingId: ids.otherBuilding });
    const after = await writeSnapshot();
    expect(after).toEqual(before);
  });

  it('ED-109: tablero entrega el contrato sin secretos y respeta edificio/turno', async () => {
    const before = await writeSnapshot();
    const response = await request(http.getHttpServer()).get('/porteria/board')
      .set('Authorization', `Bearer ${PORTER_TOKEN}`)
      .query({ buildingId: ids.building });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      buildingId: ids.building, inside: [], insideCount: 0, expectedCount: 4,
    });
    expect(response.body.expected).toHaveLength(4);
    const serialized = JSON.stringify(response.body);
    for (const forbidden of ['qrToken', 'manualCode', 'nonce', 'tokenHash', ids.otherBuildingVisit, ids.externalVisit]) {
      expect(serialized).not.toContain(forbidden);
    }
    for (const buildingId of [ids.otherBuilding, ids.expiredBuilding, ids.externalBuilding]) {
      const denied = await request(http.getHttpServer()).get('/porteria/board')
        .set('Authorization', `Bearer ${PORTER_TOKEN}`).query({ buildingId });
      expect(denied.status).toBe(403);
    }
    expect(await writeSnapshot()).toEqual(before);
  });

  it('ED-109: tablero exige edificio, autenticación y rol de portería', async () => {
    expect((await request(http.getHttpServer()).get('/porteria/board')
      .set('Authorization', `Bearer ${PORTER_TOKEN}`)).status).toBe(400);
    expect((await request(http.getHttpServer()).get('/porteria/board')
      .query({ buildingId: ids.building })).status).toBe(401);
    expect((await request(http.getHttpServer()).get('/porteria/board')
      .set('Authorization', `Bearer ${RESIDENT_TOKEN}`).query({ buildingId: ids.building })).status).toBe(403);
  });

  it('ED-109: lector SQL restringe EXECUTE y comprueba ámbito aun sin controller', async () => {
    const permissions = await admin.query(`
      SELECT p.prosecdef, p.provolatile, p.proconfig, r.rolname,
        has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute,
        has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute,
        has_function_privilege('ediflow_app', p.oid, 'EXECUTE') AS app_execute
      FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
      WHERE p.oid = 'ediflow_private.list_open_access_entries(uuid)'::regprocedure
    `);
    expect(permissions.rows[0]).toMatchObject({
      prosecdef: true, provolatile: 's', rolname: 'ediflow_access_writer',
      anon_execute: false, authenticated_execute: false, app_execute: true,
    });
    expect(permissions.rows[0].proconfig).toContain('search_path=""');
    await appSql.query('BEGIN');
    try {
      await appSql.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({
        sub: ids.porterAuth, org_id: ids.org, app_roles: ['porter'], role: 'authenticated',
      })]);
      for (const buildingId of [ids.otherBuilding, ids.externalBuilding, ids.expiredBuilding]) {
        const rows = await appSql.query('SELECT * FROM ediflow_private.list_open_access_entries($1)', [buildingId]);
        expect(rows.rows).toEqual([]);
      }
    } finally { await appSql.query('ROLLBACK'); }
  });
});

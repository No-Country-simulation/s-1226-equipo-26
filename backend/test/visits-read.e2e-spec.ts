import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { type INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { parse } from 'dotenv';
import { Client } from 'pg';
import request from 'supertest';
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
import { assertLocalDatabase } from '../src/config/local-database.js';
import { SUPABASE_CLIENT } from '../src/config/supabase.provider.js';
import { QrPassService } from '../src/services/qr-passes.service.js';
import { RlsContextService } from '../src/services/rls-context.service.js';

// T-13/T-14 / R-ACC-02 · aceptación HTTP + SQL escrita antes del dominio.
// El único doble externo es SUPABASE_CLIENT.auth.getClaims. AuthGuard,
// RolesGuard, AppModule, Prisma, PostgreSQL y RLS son reales. La base se crea
// con todas las migraciones vigentes y se elimina con DROP FORCE.
//
// `other` tiene una visita/pase propio y `empty` es un tercer residente de la
// misma unidad sin filas: así se distinguen «solo filas propias» de «listado
// vacío» sin ocultar la titularidad con un fixture trivial.

const TEST_SECRET = 't13-test-only-secret-no-productivo-0123456789';
const ISSUER = 'http://127.0.0.1:54321/auth/v1';
const CREATOR_TOKEN = 't13-creator-token';
const OTHER_TOKEN = 't13-other-token';
const EMPTY_TOKEN = 't13-empty-token';
const EXTERNAL_TOKEN = 't13-external-token';
const ADMIN_TOKEN = 't13-admin-token';
const PORTER_TOKEN = 't13-porter-token';
const NO_SHIFT_TOKEN = 't13-no-shift-token';
const RECONSULT_TOKEN = 't14-reconsult-token';

const ids = {
  org: randomUUID(),
  externalOrg: randomUUID(),
  building: randomUUID(),
  otherBuilding: randomUUID(),
  externalBuilding: randomUUID(),
  unit: randomUUID(),
  inaccessibleUnit: randomUUID(),
  externalUnit: randomUUID(),

  creatorPerson: randomUUID(),
  otherPerson: randomUUID(),
  emptyPerson: randomUUID(),
  reconsultPerson: randomUUID(),
  externalPerson: randomUUID(),
  adminPerson: randomUUID(),
  porterPerson: randomUUID(),
  noShiftPerson: randomUUID(),

  creatorAccount: randomUUID(),
  otherAccount: randomUUID(),
  emptyAccount: randomUUID(),
  reconsultAccount: randomUUID(),
  externalAccount: randomUUID(),
  adminAccount: randomUUID(),
  porterAccount: randomUUID(),
  noShiftAccount: randomUUID(),

  creatorAuth: randomUUID(),
  otherAuth: randomUUID(),
  emptyAuth: randomUUID(),
  reconsultAuth: randomUUID(),
  externalAuth: randomUUID(),
  adminAuth: randomUUID(),
  porterAuth: randomUUID(),
  noShiftAuth: randomUUID(),

  creatorMembership: randomUUID(),
  otherMembership: randomUUID(),
  emptyMembership: randomUUID(),
  reconsultMembership: randomUUID(),
  externalMembership: randomUUID(),
  porterStaff: randomUUID(),
  noShiftStaff: randomUUID(),
  porterShift: randomUUID(),

  otherVisit: randomUUID(),
  externalVisit: randomUUID(),
  porterTodayVisit: randomUUID(),
  porterOtherBuildingVisit: randomUUID(),
  porterOutsideVisit: randomUUID(),
  reconsultValidVisit: randomUUID(),
  reconsultUsedVisit: randomUUID(),
  reconsultRevokedVisit: randomUUID(),
  reconsultExpiredVisit: randomUUID(),
  reconsultFutureVisit: randomUUID(),

  creatorPass: randomUUID(),
  otherPass: randomUUID(),
  externalPass: randomUUID(),
  porterTodayPass: randomUUID(),
  porterOtherBuildingPass: randomUUID(),
  porterOutsidePass: randomUUID(),
  reconsultUsedPass: randomUUID(),
  reconsultRevokedPass: randomUUID(),
  reconsultExpiredPass: randomUUID(),
  reconsultFuturePass: randomUUID(),
};

const reconsultNow = Date.now();
const reconsultWindows = {
  validVisit: {
    validFrom: new Date(reconsultNow - 2 * 60 * 60 * 1000).toISOString(),
    validTo: new Date(reconsultNow + 2 * 60 * 60 * 1000).toISOString(),
  },
  current: {
    validFrom: new Date(reconsultNow - 60 * 60 * 1000).toISOString(),
    validTo: new Date(reconsultNow + 60 * 60 * 1000).toISOString(),
  },
  expired: {
    validFrom: new Date(reconsultNow - 3 * 60 * 60 * 1000).toISOString(),
    validTo: new Date(reconsultNow - 60 * 60 * 1000).toISOString(),
  },
  usedAt: new Date(reconsultNow - 30 * 60 * 1000).toISOString(),
};

// IDs literales hacen visible el desempate id ASC y evitan que el orden de
// inserción del seed sea una expectativa implícita.
const creatorVisitIds = Array.from(
  { length: 25 },
  (_, index) =>
    `10000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
);
const creatorDetailVisitId = creatorVisitIds[0]!;

const creatorVisits = creatorVisitIds.map((id, index) => {
  const validFrom = new Date(
    Date.UTC(2099, 0, 1, Math.floor(index / 2), 0, 0),
  ).toISOString();
  const validTo = new Date(
    Date.UTC(2099, 0, 1, Math.floor(index / 2) + 2, 0, 0),
  ).toISOString();
  return {
    id,
    validFrom,
    validTo,
    reason: `T-13 creator visit ${index + 1}`,
  };
});

function secretHex(): string {
  return `${randomUUID().replaceAll('-', '')}${randomUUID().replaceAll('-', '')}`;
}

const creatorPassSecrets = {
  tokenHash: secretHex(),
  nonce: randomUUID(),
  manualCodeHash: secretHex(),
};
const protectedSentinels = [
  'T13-QR-TOKEN-DO-NOT-EXPOSE',
  'T13-MANUAL-CODE-DO-NOT-EXPOSE',
  ...Object.values(creatorPassSecrets),
];

interface Claims {
  sub: string;
  orgId: string;
  roles: string[];
}

const claims = {
  creator: {
    sub: ids.creatorAuth,
    orgId: ids.org,
    roles: ['resident'],
  },
  other: {
    sub: ids.otherAuth,
    orgId: ids.org,
    roles: ['resident'],
  },
  empty: {
    sub: ids.emptyAuth,
    orgId: ids.org,
    roles: ['resident'],
  },
  reconsult: {
    sub: ids.reconsultAuth,
    orgId: ids.org,
    roles: ['resident'],
  },
  external: {
    sub: ids.externalAuth,
    orgId: ids.externalOrg,
    roles: ['resident'],
  },
  admin: {
    sub: ids.adminAuth,
    orgId: ids.org,
    roles: ['admin'],
  },
  porter: {
    sub: ids.porterAuth,
    orgId: ids.org,
    roles: ['porter'],
  },
  noShift: {
    sub: ids.noShiftAuth,
    orgId: ids.org,
    roles: ['porter'],
  },
} satisfies Record<string, Claims>;

const tokenClaims: Record<string, Claims> = {
  [CREATOR_TOKEN]: claims.creator,
  [OTHER_TOKEN]: claims.other,
  [EMPTY_TOKEN]: claims.empty,
  [RECONSULT_TOKEN]: claims.reconsult,
  [EXTERNAL_TOKEN]: claims.external,
  [ADMIN_TOKEN]: claims.admin,
  [PORTER_TOKEN]: claims.porter,
  [NO_SHIFT_TOKEN]: claims.noShift,
};

interface VisitResponse {
  id: string;
  orgId: string;
  buildingId: string;
  unitId: string;
  authorizedByPersonId: string;
  visitorName: string;
  reason: string;
  validFrom: string;
  validTo: string;
  recurrence: unknown;
  status: string;
}

interface PassResponse {
  id: string;
  orgId: string;
  buildingId: string;
  unitId: string;
  visitId: string;
  validFrom: string;
  validTo: string;
  usedAt: string | null;
  status: string;
}

interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

const VISIT_KEYS = [
  'id',
  'orgId',
  'buildingId',
  'unitId',
  'authorizedByPersonId',
  'visitorName',
  'reason',
  'validFrom',
  'validTo',
  'recurrence',
  'status',
].sort();
const PASS_KEYS = [
  'id',
  'orgId',
  'buildingId',
  'unitId',
  'visitId',
  'validFrom',
  'validTo',
  'usedAt',
  'status',
].sort();
const PAGE_KEYS = ['items', 'page', 'pageSize', 'total'].sort();

function expectNoProtectedFields(
  value: unknown,
  protectedValues: string[] = protectedSentinels,
): void {
  if (Array.isArray(value)) {
    for (const item of value) {
      expectNoProtectedFields(item, protectedValues);
    }
    return;
  }
  if (value === null || typeof value !== 'object') {
    return;
  }
  for (const [key, nested] of Object.entries(value)) {
    const normalized = key.replaceAll('_', '').toLowerCase();
    expect(
      ['qrtoken', 'manualcode', 'nonce', 'tokenhash', 'manualcodehash'],
      `campo protegido: ${key}`,
    ).not.toContain(normalized);
    if (typeof nested === 'string') {
      for (const protectedValue of protectedValues) {
        expect(
          nested.includes(protectedValue),
          `valor protegido en ${key}`,
        ).toBe(false);
      }
    }
    expectNoProtectedFields(nested, protectedValues);
  }
}

function expectPageShape<T>(body: Page<T>): void {
  expect(Object.keys(body).sort()).toEqual(PAGE_KEYS);
  expect(body.page).toBe(1);
  expect(body.pageSize).toBe(20);
}

describe('T-13 · R-ACC-02 · lectura HTTP + RLS solo creador', () => {
  let root: Client;
  let admin: Client;
  let appSql: Client;
  let app: INestApplication<App>;
  let moduleFixture: TestingModule | undefined;
  let databaseName: string;
  let today: string;

  const getClaims = vi.fn(async (token: string) => {
    const identity = tokenClaims[token];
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

  beforeAll(async () => {
    const env = parse(readFileSync('.env'));
    const directUrl = process.env.DIRECT_URL ?? env.DIRECT_URL;
    const password =
      process.env.EDIFLOW_APP_DB_PASSWORD ?? env.EDIFLOW_APP_DB_PASSWORD;

    assertLocalDatabase(directUrl);
    if (!directUrl || !password) {
      throw new Error('Faltan las conexiones locales de prueba');
    }
    const direct = new URL(directUrl);
    if (
      !['127.0.0.1', 'localhost'].includes(direct.hostname) ||
      direct.port !== '54322' ||
      direct.pathname !== '/postgres'
    ) {
      throw new Error(
        'T-13 sólo admite DIRECT_URL 127.0.0.1/localhost:54322/postgres',
      );
    }

    root = new Client({ connectionString: directUrl });
    await root.connect();
    databaseName = `ediflow_t13_${randomUUID().replaceAll('-', '')}`;
    await root.query(`CREATE DATABASE "${databaseName}"`);

    const disposableUrl = new URL(directUrl);
    disposableUrl.pathname = `/${databaseName}`;
    admin = new Client({ connectionString: disposableUrl.toString() });
    await admin.connect();

    const migrationsPath = path.resolve('prisma/migrations');
    for (const migration of readdirSync(migrationsPath, {
      withFileTypes: true,
    })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()) {
      await admin.query(
        readFileSync(
          path.join(migrationsPath, migration, 'migration.sql'),
          'utf8',
        ),
      );
    }

    const appUrl = new URL(disposableUrl);
    appUrl.username = 'ediflow_app';
    appUrl.password = encodeURIComponent(password);
    const appConnectionString = appUrl.toString();
    appSql = new Client({ connectionString: appConnectionString });
    await appSql.connect();

    const restricted = await appSql.query<{
      current_user: string;
      session_user: string;
      rls: boolean;
    }>(`
      SELECT current_user, session_user,
             row_security_active('public.accounts'::regclass) AS rls
    `);
    if (
      restricted.rows[0]?.current_user !== 'ediflow_app' ||
      restricted.rows[0]?.session_user !== 'ediflow_app' ||
      restricted.rows[0]?.rls !== true
    ) {
      throw new Error('La conexión de prueba no es ediflow_app con RLS');
    }

    const todayResult = await appSql.query<{ today: string }>(
      'SELECT ediflow_private.local_today()::text AS today',
    );
    today = todayResult.rows[0]?.today ?? '';
    if (!today) {
      throw new Error('local_today() no devolvió la fecha de fixtures');
    }

    await seedFixtures();

    vi.stubEnv('DATABASE_URL', appConnectionString);
    vi.stubEnv('SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 't13-test-only-service-role');
    vi.stubEnv('QR_SECRET', TEST_SECRET);
    vi.stubEnv('SUPABASE_JWT_ISSUER', ISSUER);

    moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(SUPABASE_CLIENT)
      .useValue({ auth: { getClaims } })
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  }, 120_000);

  afterAll(async () => {
    if (app) {
      await app.close().catch(() => undefined);
    } else {
      await moduleFixture?.close().catch(() => undefined);
    }
    await appSql?.end().catch(() => undefined);
    await admin?.end().catch(() => undefined);
    if (root && databaseName) {
      await root
        .query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`)
        .catch(() => undefined);
    }
    await root?.end().catch(() => undefined);
    vi.unstubAllEnvs();
  });

  async function seedActor(
    personId: string,
    accountId: string,
    authUserId: string,
    orgId: string,
    fullName: string,
    role: string,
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
    await admin.query(
      `INSERT INTO public.account_roles (org_id, account_id, role_code)
       VALUES ($1, $2, $3)`,
      [orgId, accountId, role],
    );
  }

  async function seedMembership(
    membershipId: string,
    personId: string,
    unitId: string,
    buildingId: string,
    orgId: string,
  ): Promise<void> {
    await admin.query(
      `INSERT INTO public.unit_memberships
       (id, org_id, building_id, unit_id, person_id, role, valid_from, valid_to)
       VALUES ($1, $2, $3, $4, $5, 'tenant', $6::date - 1, NULL)`,
      [membershipId, orgId, buildingId, unitId, personId, today],
    );
  }

  async function seedVisit(
    id: string,
    orgId: string,
    buildingId: string,
    unitId: string,
    authorId: string,
    reason: string,
    validFrom: string,
    validTo: string,
    status = 'programada',
  ): Promise<void> {
    await admin.query(
      `INSERT INTO public.visits
       (id, org_id, building_id, unit_id, authorized_by_person_id,
        visitor_name, reason, valid_from, valid_to, recurrence, status)
       VALUES ($1, $2, $3, $4, $5, 'Visitante T-13', $6,
               $7::timestamptz, $8::timestamptz, NULL, $9)`,
      [id, orgId, buildingId, unitId, authorId, reason, validFrom, validTo, status],
    );
  }

  async function seedPass(
    id: string,
    visitId: string,
    tokenHash: string,
    nonce: string,
    manualCodeHash: string,
    status = 'emitido',
    usedAt: string | null = null,
  ): Promise<void> {
    await admin.query(
      `INSERT INTO public.qr_passes
       (id, org_id, building_id, unit_id, visit_id, token_hash, nonce,
        manual_code_hash, valid_from, valid_to, used_at, status)
       SELECT $1, v.org_id, v.building_id, v.unit_id, v.id,
              $2, $3, $4, v.valid_from, v.valid_to, $6::timestamptz, $7
       FROM public.visits v WHERE v.id = $5`,
      [id, tokenHash, nonce, manualCodeHash, visitId, usedAt, status],
    );
  }

  async function seedFixtures(): Promise<void> {
    await admin.query('BEGIN');
    try {
      await admin.query(
        `INSERT INTO public.organizations (id, name)
         VALUES ($1, $2), ($3, $4)`,
        [ids.org, `T-13 ${ids.org}`, ids.externalOrg, `T-13 externa ${ids.externalOrg}`],
      );
      await admin.query(
        `INSERT INTO public.roles (code, name, is_active) VALUES
         ('admin', 'Admin T-13', true),
         ('porter', 'Porter T-13', true),
         ('resident', 'Resident T-13', true)`,
      );
      await admin.query(
        `INSERT INTO public.buildings
         (id, org_id, name, address, is_active) VALUES
         ($1, $2, 'T-13 principal', 'Fixture', true),
         ($3, $2, 'T-13 otro edificio', 'Fixture', true),
         ($4, $5, 'T-13 externo', 'Fixture', true)`,
        [ids.building, ids.org, ids.otherBuilding, ids.externalBuilding, ids.externalOrg],
      );
      await admin.query(
        `INSERT INTO public.units
         (id, org_id, building_id, code, is_active) VALUES
         ($1, $2, $3, 'T13-SHARED', true),
         ($4, $2, $5, 'T13-NO-ACCESS', true),
         ($6, $7, $8, 'T13-EXTERNAL', true)`,
        [
          ids.unit,
          ids.org,
          ids.building,
          ids.inaccessibleUnit,
          ids.otherBuilding,
          ids.externalUnit,
          ids.externalOrg,
          ids.externalBuilding,
        ],
      );

      await seedActor(
        ids.creatorPerson,
        ids.creatorAccount,
        ids.creatorAuth,
        ids.org,
        'Residente creador T-13',
        'resident',
      );
      await seedActor(
        ids.otherPerson,
        ids.otherAccount,
        ids.otherAuth,
        ids.org,
        'Residente con filas propias T-13',
        'resident',
      );
      await seedActor(
        ids.emptyPerson,
        ids.emptyAccount,
        ids.emptyAuth,
        ids.org,
        'Residente sin filas T-13',
        'resident',
      );
      await seedActor(
        ids.reconsultPerson,
        ids.reconsultAccount,
        ids.reconsultAuth,
        ids.org,
        'Residente reconsulta T-14',
        'resident',
      );
      await seedActor(
        ids.externalPerson,
        ids.externalAccount,
        ids.externalAuth,
        ids.externalOrg,
        'Residente externa T-13',
        'resident',
      );
      await seedActor(
        ids.adminPerson,
        ids.adminAccount,
        ids.adminAuth,
        ids.org,
        'Admin T-13',
        'admin',
      );
      await seedActor(
        ids.porterPerson,
        ids.porterAccount,
        ids.porterAuth,
        ids.org,
        'Porter con turno T-13',
        'porter',
      );
      await seedActor(
        ids.noShiftPerson,
        ids.noShiftAccount,
        ids.noShiftAuth,
        ids.org,
        'Porter sin turno T-13',
        'porter',
      );

      await seedMembership(
        ids.creatorMembership,
        ids.creatorPerson,
        ids.unit,
        ids.building,
        ids.org,
      );
      await seedMembership(
        ids.otherMembership,
        ids.otherPerson,
        ids.unit,
        ids.building,
        ids.org,
      );
      await seedMembership(
        ids.emptyMembership,
        ids.emptyPerson,
        ids.unit,
        ids.building,
        ids.org,
      );
      await seedMembership(
        ids.reconsultMembership,
        ids.reconsultPerson,
        ids.unit,
        ids.building,
        ids.org,
      );
      await seedMembership(
        ids.externalMembership,
        ids.externalPerson,
        ids.externalUnit,
        ids.externalBuilding,
        ids.externalOrg,
      );

      await admin.query(
        `INSERT INTO public.staff
         (id, org_id, building_id, person_id, position, is_active) VALUES
         ($1, $2, $3, $4, 'Porter T-13', true),
         ($5, $2, $3, $6, 'Porter sin turno T-13', true)`,
        [
          ids.porterStaff,
          ids.org,
          ids.building,
          ids.porterPerson,
          ids.noShiftStaff,
          ids.noShiftPerson,
        ],
      );
      await admin.query(
        `INSERT INTO public.shifts
         (id, org_id, building_id, staff_id, starts_at, ends_at)
         VALUES ($1, $2, $3, $4, now() - interval '1 hour', now() + interval '1 hour')`,
        [ids.porterShift, ids.org, ids.building, ids.porterStaff],
      );

      // Insertión deliberadamente inversa: el orden de respuesta no puede
      // dependen del orden físico del seed. Los pares comparten valid_from.
      for (const visit of [...creatorVisits].reverse()) {
        await seedVisit(
          visit.id,
          ids.org,
          ids.building,
          ids.unit,
          ids.creatorPerson,
          visit.reason,
          visit.validFrom,
          visit.validTo,
        );
      }
      await seedVisit(
        ids.otherVisit,
        ids.org,
        ids.building,
        ids.unit,
        ids.otherPerson,
        'T-13 other own visit',
        '2099-02-01T17:00:00.000Z',
        '2099-02-01T19:00:00.000Z',
      );
      await seedVisit(
        ids.externalVisit,
        ids.externalOrg,
        ids.externalBuilding,
        ids.externalUnit,
        ids.externalPerson,
        'T-13 external visit',
        '2099-02-02T17:00:00.000Z',
        '2099-02-02T19:00:00.000Z',
      );

      // Fixtures T-14: el pase vigente se emite con QrPassService dentro del
      // test; los no vigentes se siembran con su estado y ventana reales.
      await seedVisit(
        ids.reconsultValidVisit,
        ids.org,
        ids.building,
        ids.unit,
        ids.reconsultPerson,
        'T-14 valid visit',
        reconsultWindows.validVisit.validFrom,
        reconsultWindows.validVisit.validTo,
      );
      await seedVisit(
        ids.reconsultUsedVisit,
        ids.org,
        ids.building,
        ids.unit,
        ids.reconsultPerson,
        'T-14 used visit',
        reconsultWindows.current.validFrom,
        reconsultWindows.current.validTo,
        'en_curso',
      );
      await seedVisit(
        ids.reconsultRevokedVisit,
        ids.org,
        ids.building,
        ids.unit,
        ids.reconsultPerson,
        'T-14 revoked visit',
        reconsultWindows.current.validFrom,
        reconsultWindows.current.validTo,
        'cancelada',
      );
      await seedVisit(
        ids.reconsultExpiredVisit,
        ids.org,
        ids.building,
        ids.unit,
        ids.reconsultPerson,
        'T-14 expired visit',
        reconsultWindows.expired.validFrom,
        reconsultWindows.expired.validTo,
        'vencida',
      );
      await seedVisit(
        ids.reconsultFutureVisit,
        ids.org,
        ids.building,
        ids.unit,
        ids.reconsultPerson,
        'T-14 future visit',
        '2099-04-01T17:00:00.000Z',
        '2099-04-01T19:00:00.000Z',
      );

      // Visitas de admin para comprobar que las ramas admin/porter no se
      // alteran. El rango se calcula con el rol de app, que sí tiene EXECUTE;
      // el seed privilegiado solo recibe instantes ya calculados.
      const dayRange = await appSql.query<{ lower: Date; upper: Date }>(
        `SELECT lower(ediflow_private.local_day_range()) AS lower,
                upper(ediflow_private.local_day_range()) AS upper`,
      );
      const dayStart = dayRange.rows[0]?.lower;
      const dayEnd = dayRange.rows[0]?.upper;
      if (!dayStart || !dayEnd) {
        throw new Error('local_day_range() no devolvió los límites del fixture');
      }
      await admin.query(
        `INSERT INTO public.visits
         (id, org_id, building_id, unit_id, authorized_by_person_id,
          visitor_name, reason, valid_from, valid_to, status)
         VALUES
         ($1, $2, $3, $4, $5, 'Visitante T-13', 'T-13 porter today',
          $10::timestamptz + interval '2 hours',
          $10::timestamptz + interval '3 hours', 'programada'),
         ($6, $2, $7, $8, $5, 'Visitante T-13', 'T-13 porter other building',
          $10::timestamptz + interval '2 hours',
          $10::timestamptz + interval '3 hours', 'programada'),
         ($9, $2, $3, $4, $5, 'Visitante T-13', 'T-13 porter outside day',
          $11::timestamptz + interval '2 hours',
          $11::timestamptz + interval '3 hours', 'programada')`,
        [
          ids.porterTodayVisit,
          ids.org,
          ids.building,
          ids.unit,
          ids.adminPerson,
          ids.porterOtherBuildingVisit,
          ids.otherBuilding,
          ids.inaccessibleUnit,
          ids.porterOutsideVisit,
          dayStart,
          dayEnd,
        ],
      );

      // Setup privilegiado histórico: el guard de emisión se deshabilita sólo
      // dentro de esta tx de seed y se rehabilita antes del COMMIT. Un error
      // hace ROLLBACK de todo, incluida la alteration DDL.
      await admin.query(
        'ALTER TABLE public.qr_passes DISABLE TRIGGER qr_passes_issue_guard',
      );
      await seedPass(
        ids.creatorPass,
        creatorDetailVisitId,
        creatorPassSecrets.tokenHash,
        creatorPassSecrets.nonce,
        creatorPassSecrets.manualCodeHash,
      );
      await seedPass(
        ids.reconsultUsedPass,
        ids.reconsultUsedVisit,
        secretHex(),
        randomUUID(),
        secretHex(),
        'usado',
        reconsultWindows.usedAt,
      );
      await seedPass(
        ids.reconsultRevokedPass,
        ids.reconsultRevokedVisit,
        secretHex(),
        randomUUID(),
        secretHex(),
        'revocado',
      );
      await seedPass(
        ids.reconsultExpiredPass,
        ids.reconsultExpiredVisit,
        secretHex(),
        randomUUID(),
        secretHex(),
        'vencido',
      );
      await seedPass(
        ids.reconsultFuturePass,
        ids.reconsultFutureVisit,
        secretHex(),
        randomUUID(),
        secretHex(),
      );
      await seedPass(
        ids.otherPass,
        ids.otherVisit,
        secretHex(),
        randomUUID(),
        secretHex(),
      );
      await seedPass(
        ids.externalPass,
        ids.externalVisit,
        secretHex(),
        randomUUID(),
        secretHex(),
      );
      await seedPass(
        ids.porterTodayPass,
        ids.porterTodayVisit,
        secretHex(),
        randomUUID(),
        secretHex(),
      );
      await seedPass(
        ids.porterOtherBuildingPass,
        ids.porterOtherBuildingVisit,
        secretHex(),
        randomUUID(),
        secretHex(),
      );
      await seedPass(
        ids.porterOutsidePass,
        ids.porterOutsideVisit,
        secretHex(),
        randomUUID(),
        secretHex(),
      );
      await admin.query(
        'ALTER TABLE public.qr_passes ENABLE TRIGGER qr_passes_issue_guard',
      );
      await admin.query('COMMIT');
    } catch (error) {
      await admin.query('ROLLBACK').catch(() => undefined);
      throw error;
    }

    const guards = await admin.query<{ tgname: string; tgenabled: string }>(
      `SELECT tgname, tgenabled FROM pg_catalog.pg_trigger
       WHERE tgname IN ('qr_passes_issue_guard', 'visits_app_update_guard')
       ORDER BY tgname`,
    );
    expect(guards.rows).toEqual([
      { tgname: 'qr_passes_issue_guard', tgenabled: 'O' },
      { tgname: 'visits_app_update_guard', tgenabled: 'O' },
    ]);
  }

  function getHttp(pathname: string, token: string, query?: Record<string, string>) {
    let call = request(app.getHttpServer())
      .get(pathname)
      .set('Authorization', `Bearer ${token}`);
    if (query) {
      call = call.query(query);
    }
    return call;
  }

  function postVisits(token: string, body: object) {
    return request(app.getHttpServer())
      .post('/visits')
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  async function withClaims<T>(
    identity: Claims,
    operation: () => Promise<T>,
  ): Promise<T> {
    await appSql.query('BEGIN');
    try {
      await appSql.query(
        `SELECT pg_catalog.set_config('request.jwt.claims', $1, true)`,
        [
          JSON.stringify({
            sub: identity.sub,
            role: 'authenticated',
            org_id: identity.orgId,
            app_roles: identity.roles,
          }),
        ],
      );
      const result = await operation();
      await appSql.query('ROLLBACK');
      return result;
    } catch (error) {
      await appSql.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  async function visibleVisitIds(
    identity: Claims,
    candidates: string[],
  ): Promise<string[]> {
    return withClaims(identity, async () => {
      const result = await appSql.query<{ id: string }>(
        `SELECT id FROM public.visits
         WHERE id = ANY($1::uuid[]) ORDER BY id`,
        [candidates],
      );
      return result.rows.map((row) => row.id);
    });
  }

  async function visiblePassIds(
    identity: Claims,
    candidates: string[],
  ): Promise<string[]> {
    return withClaims(identity, async () => {
      const result = await appSql.query<{ id: string }>(
        `SELECT id FROM public.qr_passes
         WHERE id = ANY($1::uuid[]) ORDER BY id`,
        [candidates],
      );
      return result.rows.map((row) => row.id);
    });
  }

  async function expectedCreatorOrder(): Promise<string[]> {
    const result = await admin.query<{ id: string }>(
      `SELECT id FROM public.visits
       WHERE authorized_by_person_id = $1
       ORDER BY valid_from ASC, id ASC`,
      [ids.creatorPerson],
    );
    return result.rows.map((row) => row.id);
  }

  async function expectGenericVisitNotFound(
    token: string,
    visitId: string,
  ): Promise<void> {
    const target = await getHttp(`/visits/${visitId}`, token);
    const missing = await getHttp(`/visits/${randomUUID()}`, token);
    expect(target.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(target.body).toEqual(missing.body);
  }

  async function expectGenericPassesNotFound(
    token: string,
    visitId: string,
  ): Promise<void> {
    const target = await getHttp(`/visits/${visitId}/passes`, token);
    const missing = await getHttp(`/visits/${randomUUID()}/passes`, token);
    expect(target.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(target.body).toEqual(missing.body);
  }

  async function withCreatorMembershipExpired(
    operation: () => Promise<void>,
  ): Promise<void> {
    await admin.query(
      'UPDATE public.unit_memberships SET valid_to = $2::date WHERE id = $1',
      [ids.creatorMembership, today],
    );
    try {
      await operation();
    } finally {
      await admin.query(
        'UPDATE public.unit_memberships SET valid_to = NULL WHERE id = $1',
        [ids.creatorMembership],
      );
    }
  }

  interface PolicySnapshot {
    table: 'visits' | 'qr_passes';
    name: string;
    definition: string;
  }

  async function readPolicy(
    table: 'visits' | 'qr_passes',
    name: string,
  ): Promise<PolicySnapshot> {
    const result = await admin.query<{ definition: string }>(
      `SELECT pg_catalog.pg_get_expr(p.polqual, p.polrelid) AS definition
       FROM pg_catalog.pg_policy p
       INNER JOIN pg_catalog.pg_class c ON c.oid = p.polrelid
       INNER JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relname = $1 AND p.polname = $2`,
      [table, name],
    );
    const definition = result.rows[0]?.definition;
    if (!definition) {
      throw new Error(`No existe la policy ${name} en ${table}`);
    }
    return { table, name, definition };
  }

  async function recreatePolicy(
    snapshot: PolicySnapshot,
    permissive: boolean,
  ): Promise<void> {
    await admin.query(
      `DROP POLICY ${snapshot.name} ON public.${snapshot.table}`,
    );
    await admin.query(
      `CREATE POLICY ${snapshot.name} ON public.${snapshot.table}
       FOR SELECT TO ediflow_app
       USING (${permissive ? 'true' : snapshot.definition})`,
    );
  }

  // Seam de verificación del servicio: sólo en esta base desechable se hace
  // RLS permisiva para demostrar que el servicio repite el predicado. La
  // restauración se hace en finally, se compara pg_get_expr y, además,
  // afterAll elimina la base con FORCE. Nunca se toca la base principal.
  async function withPermissiveReadPolicies(
    operation: () => Promise<void>,
  ): Promise<void> {
    const snapshots = [
      await readPolicy('visits', 'app_visits_select'),
      await readPolicy('qr_passes', 'app_qr_passes_select'),
    ];
    await admin.query('BEGIN');
    try {
      for (const snapshot of snapshots) {
        await recreatePolicy(snapshot, true);
      }
      await admin.query('COMMIT');
    } catch (error) {
      await admin.query('ROLLBACK').catch(() => undefined);
      throw error;
    }

    try {
      await operation();
    } finally {
      await admin.query('BEGIN');
      try {
        for (const snapshot of snapshots) {
          await recreatePolicy(snapshot, false);
        }
        await admin.query('COMMIT');
      } catch (error) {
        await admin.query('ROLLBACK').catch(() => undefined);
        throw error;
      }
      for (const snapshot of snapshots) {
        expect(await readPolicy(snapshot.table, snapshot.name)).toEqual(snapshot);
      }
    }
  }

  it('R-ACC-02: creador recibe default 20, total 25 y orden valid_from/id ASC', async () => {
    const expected = await expectedCreatorOrder();
    const response = await getHttp('/visits', CREATOR_TOKEN);
    expect(response.status).toBe(200);
    expectPageShape(response.body as Page<VisitResponse>);
    expect(response.body.total).toBe(25);
    expect(response.body.items).toHaveLength(20);
    expect(response.body.items.map((item: VisitResponse) => item.id)).toEqual(
      expected.slice(0, 20),
    );
    for (const item of response.body.items as VisitResponse[]) {
      expect(Object.keys(item).sort()).toEqual(VISIT_KEYS);
    }
    expectNoProtectedFields(response.body);
  }, 30_000);

  it('R-ACC-02: page 2 devuelve las 5 restantes y pageSize 100 no trunca', async () => {
    const expected = await expectedCreatorOrder();
    const page2 = await getHttp('/visits', CREATOR_TOKEN, { page: '2' });
    expect(page2.status).toBe(200);
    expect(page2.body).toMatchObject({ page: 2, pageSize: 20, total: 25 });
    expect(page2.body.items.map((item: VisitResponse) => item.id)).toEqual(
      expected.slice(20),
    );

    const max = await getHttp('/visits', CREATOR_TOKEN, { pageSize: '100' });
    expect(max.status).toBe(200);
    expect(max.body).toMatchObject({ page: 1, pageSize: 100, total: 25 });
    expect(max.body.items.map((item: VisitResponse) => item.id)).toEqual(expected);
  }, 30_000);

  it('R-ACC-02: detalle propio devuelve VisitResponse sin material protegido', async () => {
    const response = await getHttp(
      `/visits/${creatorDetailVisitId}`,
      CREATOR_TOKEN,
    );
    expect(response.status).toBe(200);
    expect(Object.keys(response.body).sort()).toEqual(VISIT_KEYS);
    expect(response.body).toMatchObject({
      id: creatorDetailVisitId,
      orgId: ids.org,
      buildingId: ids.building,
      unitId: ids.unit,
      authorizedByPersonId: ids.creatorPerson,
      status: 'programada',
    });
    expectNoProtectedFields(response.body);
  }, 30_000);

  it('R-ACC-02: passes propio devuelve PassPage default sin QR, código, nonce ni hashes', async () => {
    const response = await getHttp(
      `/visits/${creatorDetailVisitId}/passes`,
      CREATOR_TOKEN,
    );
    expect(response.status).toBe(200);
    expectPageShape(response.body as Page<PassResponse>);
    expect(response.body.total).toBe(1);
    expect(response.body.items).toHaveLength(1);
    expect(response.body.items[0]).toMatchObject({
      id: ids.creatorPass,
      visitId: creatorDetailVisitId,
      unitId: ids.unit,
      status: 'emitido',
      usedAt: null,
    });
    expect(Object.keys(response.body.items[0]).sort()).toEqual(PASS_KEYS);
    expectNoProtectedFields(response.body);
  }, 30_000);

  it('R-ACC-02: PassPage page 2 está vacía con total 1', async () => {
    const response = await getHttp(
      `/visits/${creatorDetailVisitId}/passes`,
      CREATOR_TOKEN,
      { page: '2' },
    );
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      items: [],
      page: 2,
      pageSize: 20,
      total: 1,
    });
  }, 30_000);

  it('R-ACC-02: segundo residente ve sólo sus filas y no el detalle/pases del creador', async () => {
    const list = await getHttp('/visits', OTHER_TOKEN);
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject({ page: 1, pageSize: 20, total: 1 });
    expect(list.body.items.map((item: VisitResponse) => item.id)).toEqual([
      ids.otherVisit,
    ]);
    expectNoProtectedFields(list.body);

    await expectGenericVisitNotFound(OTHER_TOKEN, creatorDetailVisitId);
    await expectGenericPassesNotFound(OTHER_TOKEN, creatorDetailVisitId);
  }, 30_000);

  it('R-ACC-02: residente sin filas de la misma unidad recibe 200 vacío y 404 genérico idéntico', async () => {
    const list = await getHttp('/visits', EMPTY_TOKEN);
    expect(list.status).toBe(200);
    expect(list.body).toEqual({ items: [], page: 1, pageSize: 20, total: 0 });

    await expectGenericVisitNotFound(EMPTY_TOKEN, creatorDetailVisitId);
    await expectGenericPassesNotFound(EMPTY_TOKEN, creatorDetailVisitId);
  }, 30_000);

  it('R-ACC-02: unitId propio filtra y UUID válido inaccesible devuelve 200 vacío', async () => {
    const own = await getHttp('/visits', CREATOR_TOKEN, { unitId: ids.unit });
    expect(own.status).toBe(200);
    expect(own.body.total).toBe(25);
    expect(own.body.items).toHaveLength(20);

    for (const unitId of [ids.inaccessibleUnit, ids.externalUnit, randomUUID()]) {
      const inaccessible = await getHttp('/visits', CREATOR_TOKEN, { unitId });
      expect(inaccessible.status).toBe(200);
      expect(inaccessible.body).toEqual({
        items: [],
        page: 1,
        pageSize: 20,
        total: 0,
      });
    }
  }, 30_000);

  it('R-ACC-02: unitId no UUID devuelve 400 real en la frontera HTTP', async () => {
    const response = await getHttp('/visits', CREATOR_TOKEN, {
      unitId: 'not-a-uuid',
    });
    expect(response.status).toBe(400);
  }, 30_000);

  const invalidPageQueries: Array<[string, Record<string, string>]> = [
    ['page=0', { page: '0' }],
    ['page negativo', { page: '-1' }],
    ['page no entero', { page: '1.5' }],
    ['page no numérico', { page: 'abc' }],
    ['pageSize=0', { pageSize: '0' }],
    ['pageSize=101', { pageSize: '101' }],
    ['pageSize no entero', { pageSize: '2.5' }],
  ];

  it.each(invalidPageQueries)(
    'R-ACC-02: query inválida %s devuelve 400 sin clamp',
    async (_name, query) => {
      const response = await getHttp('/visits', CREATOR_TOKEN, query);
      expect(response.status).toBe(400);
    },
    30_000,
  );

  it.each([
    ['page=0', { page: '0' }],
    ['pageSize=101', { pageSize: '101' }],
    ['page no entero', { page: 'nope' }],
  ] as Array<[string, Record<string, string>]>) (
    'R-ACC-02: PassPage rechaza %s con 400',
    async (_name, query) => {
      const response = await getHttp(
        `/visits/${creatorDetailVisitId}/passes`,
        CREATOR_TOKEN,
        query,
      );
      expect(response.status).toBe(400);
    },
    30_000,
  );

  it('R-ACC-02: creador que pierde membresía recibe listado vacío', async () => {
    await withCreatorMembershipExpired(async () => {
      const response = await getHttp('/visits', CREATOR_TOKEN);
      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        items: [],
        page: 1,
        pageSize: 20,
        total: 0,
      });
    });
  }, 30_000);

  it('R-ACC-02: creador que pierde membresía recibe detalle y passes 404 genérico', async () => {
    await withCreatorMembershipExpired(async () => {
      await expectGenericVisitNotFound(CREATOR_TOKEN, creatorDetailVisitId);
      await expectGenericPassesNotFound(CREATOR_TOKEN, creatorDetailVisitId);
    });
  }, 30_000);

  it.each([
    ['admin', ADMIN_TOKEN],
    ['porter', PORTER_TOKEN],
    ['porter sin turno', NO_SHIFT_TOKEN],
  ])('R-ACC-02: rol %s no residente recibe 403 de RolesGuard en los tres GET', async (_role, token) => {
    for (const pathname of [
      '/visits',
      `/visits/${creatorDetailVisitId}`,
      `/visits/${creatorDetailVisitId}/passes`,
    ]) {
      const response = await getHttp(pathname, token);
      expect(response.status).toBe(403);
      expect(response.body.message).toBe('Permisos insuficientes');
    }
  }, 30_000);

  it('R-ACC-02 RLS: otro residente de la misma unidad NO lee la visita del creador', async () => {
    // Rojo causal esperado antes de T-13: la policy actual devuelve la fila
    // porque `other` tiene membresía, aunque no sea el autor.
    expect(await visibleVisitIds(claims.other, [creatorDetailVisitId])).toEqual([]);
  });

  it('R-ACC-02 RLS: otro residente de la misma unidad NO lee el pase del creador', async () => {
    // Rojo causal esperado antes de T-13: EXISTS del padre + membresía deja
    // pasar el pase ajeno en la policy actual.
    expect(await visiblePassIds(claims.other, [ids.creatorPass])).toEqual([]);
  });

  it('R-ACC-02 RLS: el creador con membresía sí lee su visita y su pase', async () => {
    expect(
      await visibleVisitIds(claims.creator, [creatorDetailVisitId]),
    ).toEqual([creatorDetailVisitId]);
    expect(await visiblePassIds(claims.creator, [ids.creatorPass])).toEqual([
      ids.creatorPass,
    ]);
  });

  it('R-ACC-02 RLS: admin ve toda su org y ninguna fila de otra org', async () => {
    const ownVisits = [
      ...creatorVisitIds,
      ids.otherVisit,
      ids.porterTodayVisit,
      ids.porterOtherBuildingVisit,
      ids.porterOutsideVisit,
    ];
    const ownPasses = [
      ids.creatorPass,
      ids.otherPass,
      ids.porterTodayPass,
      ids.porterOtherBuildingPass,
      ids.porterOutsidePass,
    ];
    expect(
      await visibleVisitIds(claims.admin, [...ownVisits, ids.externalVisit]),
    ).toEqual([...ownVisits].sort());
    expect(
      await visiblePassIds(claims.admin, [...ownPasses, ids.externalPass]),
    ).toEqual([...ownPasses].sort());
  });

  it('R-ACC-02 RLS: porter con turno sólo ve día y edificio autorizados', async () => {
    const visitCandidates = [
      ids.porterTodayVisit,
      ids.porterOtherBuildingVisit,
      ids.porterOutsideVisit,
      creatorDetailVisitId,
    ];
    const passCandidates = [
      ids.porterTodayPass,
      ids.porterOtherBuildingPass,
      ids.porterOutsidePass,
      ids.creatorPass,
    ];
    expect(await visibleVisitIds(claims.porter, visitCandidates)).toEqual([
      ids.porterTodayVisit,
    ]);
    expect(await visiblePassIds(claims.porter, passCandidates)).toEqual([
      ids.porterTodayPass,
    ]);
  });

  it('R-ACC-02 RLS: porter sin turno ve cero visitas y pases', async () => {
    expect(
      await visibleVisitIds(claims.noShift, [
        ids.porterTodayVisit,
        ids.porterOtherBuildingVisit,
        ids.porterOutsideVisit,
        creatorDetailVisitId,
      ]),
    ).toEqual([]);
    expect(
      await visiblePassIds(claims.noShift, [
        ids.porterTodayPass,
        ids.porterOtherBuildingPass,
        ids.porterOutsidePass,
        ids.creatorPass,
      ]),
    ).toEqual([]);
  });

  it('R-ACC-02 regresión T-11/T-12: POST /visits sigue emitiendo visita, pase y eventos', async () => {
    const reason = `T-13 emission regression ${randomUUID()}`;
    const response = await postVisits(EXTERNAL_TOKEN, {
      unitId: ids.externalUnit,
      visitorName: 'Visitante regresión T-13',
      reason,
      validFrom: '2099-03-01T14:00:00-03:00',
      validTo: '2099-03-01T18:00:00-03:00',
    });
    expect(response.status).toBe(201);
    expect(response.body.items).toHaveLength(1);
    expect(response.body.items[0].presentation.qrToken).toEqual(expect.any(String));
    expect(response.body.items[0].presentation.manualCode).toMatch(/^\d{6}$/);

    const persisted = await admin.query<{
      visits: number;
      passes: number;
      events: number;
    }>(
      `SELECT
       (SELECT count(*)::int FROM public.visits WHERE reason = $1) AS visits,
       (SELECT count(*)::int FROM public.qr_passes p
          INNER JOIN public.visits v ON v.id = p.visit_id
         WHERE v.reason = $1) AS passes,
       (SELECT count(*)::int FROM public.events e
          INNER JOIN public.visits v ON v.id = e.entity_id
         WHERE v.reason = $1 AND e.action = 'created') AS events`,
      [reason],
    );
    expect(persisted.rows[0]).toEqual({ visits: 1, passes: 1, events: 1 });
    const passEvent = await admin.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.events e
       INNER JOIN public.qr_passes p ON p.id = e.entity_id
       INNER JOIN public.visits v ON v.id = p.visit_id
       WHERE v.reason = $1 AND e.action = 'created'`,
      [reason],
    );
    expect(passEvent.rows[0]?.n).toBe(1);
  }, 30_000);

  it('R-ACC-02 seam: el servicio repite creador aunque RLS sea permisiva sólo en la base desechable', async () => {
    await withPermissiveReadPolicies(async () => {
      // Control del seam: sin el predicado del servicio, RLS permisiva sí
      // devolvería la fila ajena. Esta aserción evita un falso verde por un
      // fixture que nunca llegó a relajar la policy.
      expect(
        await visibleVisitIds(claims.empty, [creatorDetailVisitId]),
      ).toEqual([creatorDetailVisitId]);

      const list = await getHttp('/visits', EMPTY_TOKEN);
      expect(list.status).toBe(200);
      expect(list.body).toEqual({
        items: [],
        page: 1,
        pageSize: 20,
        total: 0,
      });
      await expectGenericVisitNotFound(EMPTY_TOKEN, creatorDetailVisitId);
      await expectGenericPassesNotFound(EMPTY_TOKEN, creatorDetailVisitId);
    });
  }, 30_000);

  describe('T-14 · reconsulta del material del pase', () => {
    const presentationPath = (visitId: string, passId: string) =>
      `/visits/${visitId}/passes/${passId}`;

    it('R-ACC-02: pase vigente devuelve el material emitido sin escrituras ni secretos separados', async () => {
      if (!moduleFixture) {
        throw new Error('AppModule no inicializado');
      }
      const qrPasses = moduleFixture.get(QrPassService);
      const rls = moduleFixture.get(RlsContextService);
      const emitted = await rls.run(
        {
          authUserId: ids.reconsultAuth,
          orgId: ids.org,
          roles: ['resident' as const],
        },
        (tx) =>
          qrPasses.emitir(tx, {
            visitId: ids.reconsultValidVisit,
            validFrom: new Date(reconsultWindows.current.validFrom),
            validTo: new Date(reconsultWindows.current.validTo),
          }),
      );
      const snapshot = () =>
        admin.query<{
          pass_xmin: string | null;
          visits: number;
          passes: number;
          events: number;
        }>(
          `SELECT
           (SELECT xmin::text FROM public.qr_passes WHERE id = $1) AS pass_xmin,
           (SELECT count(*)::int FROM public.visits) AS visits,
           (SELECT count(*)::int FROM public.qr_passes) AS passes,
           (SELECT count(*)::int FROM public.events) AS events`,
          [emitted.passId],
        );
      const before = await snapshot();

      const response = await getHttp(
        presentationPath(ids.reconsultValidVisit, emitted.passId),
        RECONSULT_TOKEN,
      );

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        pass: {
          id: emitted.passId,
          orgId: ids.org,
          buildingId: ids.building,
          unitId: ids.unit,
          visitId: ids.reconsultValidVisit,
          validFrom: reconsultWindows.current.validFrom,
          validTo: reconsultWindows.current.validTo,
          usedAt: null,
          status: 'emitido',
        },
        qrToken: emitted.qrToken,
        manualCode: emitted.manualCode,
      });
      expect(Object.keys(response.body).sort()).toEqual([
        'manualCode',
        'pass',
        'qrToken',
      ]);
      expect(Object.keys(response.body.pass).sort()).toEqual(PASS_KEYS);
      expect((await snapshot()).rows[0]).toEqual(before.rows[0]);

      const secrets = await admin.query<{
        nonce: string;
        token_hash: string;
        manual_code_hash: string;
      }>(
        `SELECT nonce, token_hash, manual_code_hash
         FROM public.qr_passes WHERE id = $1`,
        [emitted.passId],
      );
      const secret = secrets.rows[0]!;
      const serialized = JSON.stringify(response.body);
      expect(serialized.includes('"nonce"')).toBe(false);
      expect(serialized.includes('"tokenHash"')).toBe(false);
      expect(serialized.includes('"manualCodeHash"')).toBe(false);
      expect(serialized.includes(secret.token_hash)).toBe(false);
      expect(serialized.includes(secret.manual_code_hash)).toBe(false);
      expect(response.body.qrToken.split('.')[2] === secret.nonce).toBe(true);
    }, 30_000);

    it.each([
      [
        'usado',
        ids.reconsultUsedVisit,
        ids.reconsultUsedPass,
        'El pase ya fue utilizado',
      ],
      [
        'revocado',
        ids.reconsultRevokedVisit,
        ids.reconsultRevokedPass,
        'El pase fue revocado',
      ],
      [
        'vencido',
        ids.reconsultExpiredVisit,
        ids.reconsultExpiredPass,
        'El pase está vencido',
      ],
      [
        'aún no vigente',
        ids.reconsultFutureVisit,
        ids.reconsultFuturePass,
        'El pase aún no está vigente',
      ],
    ] as Array<[string, string, string, string]>) (
      'R-ACC-02: pase propio %s responde 409 con motivo y sin material',
      async (_name, visitId, passId, message) => {
        const response = await getHttp(
          presentationPath(visitId, passId),
          RECONSULT_TOKEN,
        );
        expect(response.status).toBe(409);
        expect(response.body.message).toBe(message);
        expect(response.body).not.toHaveProperty('qrToken');
        expect(response.body).not.toHaveProperty('manualCode');
        expect(response.body).not.toHaveProperty('nonce');
        expect(response.body).not.toHaveProperty('tokenHash');
        expect(response.body).not.toHaveProperty('manualCodeHash');
      },
      30_000,
    );

    it.each([
      ['otra residencia de la misma unidad', ids.otherVisit, ids.otherPass],
      ['otra organización', ids.externalVisit, ids.externalPass],
    ] as Array<[string, string, string]>) (
      'R-ACC-02: pase de %s recibe 404 genérico aunque no esté vigente',
      async (_name, visitId, passId) => {
        const target = await getHttp(
          presentationPath(visitId, passId),
          RECONSULT_TOKEN,
        );
        const missing = await getHttp(
          presentationPath(randomUUID(), randomUUID()),
          RECONSULT_TOKEN,
        );
        expect(target.status).toBe(404);
        expect(missing.status).toBe(404);
        expect(target.body).toEqual(missing.body);
      },
      30_000,
    );

    it.each([ADMIN_TOKEN, PORTER_TOKEN, NO_SHIFT_TOKEN])(
      'R-ACC-02: rol no residente %s recibe 403 en la reconsulta',
      async (token) => {
        const response = await getHttp(
          presentationPath(ids.reconsultValidVisit, randomUUID()),
          token,
        );
        expect(response.status).toBe(403);
        expect(response.body.message).toBe('Permisos insuficientes');
      },
      30_000,
    );

    it('R-ACC-02: IDs no UUID responden 400 en la frontera', async () => {
      const response = await getHttp(
        '/visits/not-a-uuid/passes/not-a-uuid',
        RECONSULT_TOKEN,
      );
      expect(response.status).toBe(400);
    });

    it('R-ACC-02 SQL: no_vigente no devuelve nonce y no_visible no revela datos', async () => {
      const query = `SELECT result, reason, pass_id, nonce
        FROM ediflow_private.reconsult_qr_pass($1::uuid, $2::uuid)`;
      const used = await withClaims(claims.reconsult, () =>
        appSql.query(query, [
          ids.reconsultUsedVisit,
          ids.reconsultUsedPass,
        ]),
      );
      expect(used.rows[0]).toEqual({
        result: 'no_vigente',
        reason: 'used',
        pass_id: ids.reconsultUsedPass,
        nonce: null,
      });

      const hidden = await withClaims(claims.reconsult, () =>
        appSql.query(query, [ids.otherVisit, ids.otherPass]),
      );
      expect(hidden.rows[0]).toEqual({
        result: 'no_visible',
        reason: null,
        pass_id: null,
        nonce: null,
      });
    });

    it('R-ACC-02 SQL: función controlled, STABLE y EXECUTE solo para app; nonce solo para writer', async () => {
      const result = await admin.query<{
        owner: string;
        prosecdef: boolean;
        provolatile: string;
        proconfig: string[];
        app_execute: boolean;
        anon_execute: boolean;
        authenticated_execute: boolean;
        service_role_execute: boolean;
        app_nonce: boolean;
        writer_nonce: boolean;
      }>(
        `SELECT r.rolname AS owner, p.prosecdef, p.provolatile, p.proconfig,
         has_function_privilege('ediflow_app', p.oid, 'EXECUTE') AS app_execute,
         has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute,
         has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute,
         has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_execute,
         has_column_privilege('ediflow_app', 'public.qr_passes', 'nonce', 'SELECT') AS app_nonce,
         has_column_privilege('ediflow_qr_pass_writer', 'public.qr_passes', 'nonce', 'SELECT') AS writer_nonce
         FROM pg_catalog.pg_proc p
         INNER JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
         INNER JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
         WHERE n.nspname = 'ediflow_private'
           AND p.proname = 'reconsult_qr_pass'`,
      );
      expect(result.rows).toHaveLength(1);
      const row = result.rows[0]!;
      expect(row).toMatchObject({
        owner: 'ediflow_qr_pass_writer',
        prosecdef: true,
        provolatile: 's',
        app_execute: true,
        anon_execute: false,
        authenticated_execute: false,
        service_role_execute: false,
        app_nonce: false,
        writer_nonce: true,
      });
      expect(row.proconfig).toContain('search_path=pg_catalog, pg_temp');
    });

    it('R-ACC-02 regresión: ediflow_app sigue sin SELECT directo de nonce', async () => {
      await expect(
        appSql.query('SELECT nonce FROM public.qr_passes WHERE id = $1', [
          ids.creatorPass,
        ]),
      ).rejects.toMatchObject({ code: '42501' });
    });
  });
});

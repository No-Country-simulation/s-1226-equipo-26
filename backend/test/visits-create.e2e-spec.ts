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
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { AppModule } from '../src/app.module.js';
import { assertLocalDatabase } from '../src/config/local-database.js';
import { SUPABASE_CLIENT } from '../src/config/supabase.provider.js';
import {
  QR_PASS_ENTROPY,
  type QrPassEntropySource,
} from '../src/services/qr-passes.service.js';

// T-12 (R-ACC-01, R-ACC-10; plan §5.1/§5.3; tasks.md v0.5).
// ROJO CERTIFICADO ETAPA=A2: con el stub 501 registrado hubo 9 rojos
// causales y 400/403 verdes por AuthGuard, RolesGuard, parseVisitCreate y
// RLS reales. El borde local_today añadido después se comprueba primero con
// ese mismo stub (501). La implementación real debe ejercitar controller,
// service, RlsContextService, PrismaService y PostgreSQL hasta verde.
//
// Único doble externo: SUPABASE_CLIENT.auth.getClaims. No se verifica la
// firma JWT real aquí; esa frontera queda cubierta por ED-113. No se
// overriden AuthGuard, RolesGuard, RLS ni servicios de dominio. El otro
// doble es el seam propio QR_PASS_ENTROPY, necesario para forzar colisiones
// reales sin mockear la derivación, los reintentos ni la unicidad.
//
// La base es desechable: DIRECT_URL sólo 127.0.0.1/localhost:54322/postgres,
// CREATE DATABASE único, todas las migraciones (incluida T-11), fixtures
// admin, conexión real ediflow_app y DROP FORCE. Las proyecciones admin de
// verificación no leen nonce ni hashes. Las fechas HTTP son futuras y los
// valores canónicos esperados son literales ISO UTC con milisegundos y Z.

const TEST_SECRET = 't12-test-only-secret-no-productivo-0123456789';
const ISSUER = 'http://127.0.0.1:54321/auth/v1';
const RESIDENT_TOKEN = 't12-resident-token';
const PORTER_TOKEN = 't12-porter-token';

const ids = {
  org: randomUUID(),
  otherOrg: randomUUID(),
  building: randomUUID(),
  otherBuilding: randomUUID(),
  unit: randomUUID(),
  noMembershipUnit: randomUUID(),
  expiredUnit: randomUUID(),
  boundaryUnit: randomUUID(),
  invisibleUnit: randomUUID(),
  otherUnit: randomUUID(),
  residentPerson: randomUUID(),
  porterPerson: randomUUID(),
  otherPerson: randomUUID(),
  residentAccount: randomUUID(),
  porterAccount: randomUUID(),
  otherAccount: randomUUID(),
  residentAuth: randomUUID(),
  porterAuth: randomUUID(),
  otherAuth: randomUUID(),
  membership: randomUUID(),
  expiredMembership: randomUUID(),
  boundaryMembership: randomUUID(),
  invisibleMembership: randomUUID(),
  otherMembership: randomUUID(),
};

const reasons = {
  simple: `T-12 simple ${randomUUID()}`,
  bounded: `T-12 bounded ${randomUUID()}`,
  recurrent: `T-12 recurrent ${randomUUID()}`,
  collision: `T-12 collision ${randomUUID()}`,
  invalid: `T-12 invalid ${randomUUID()}`,
  noMembership: `T-12 no membership ${randomUUID()}`,
  expired: `T-12 expired ${randomUUID()}`,
  boundary: `T-12 boundary ${randomUUID()}`,
  invisible: `T-12 invisible ${randomUUID()}`,
  otherOrg: `T-12 other org ${randomUUID()}`,
  missing: `T-12 missing ${randomUUID()}`,
  porter: `T-12 porter ${randomUUID()}`,
};

// Entradas con offset y salidas canónicas independientes, literales y futuras.
const SIMPLE_FROM = '2099-01-01T14:00:00-03:00';
const SIMPLE_TO = '2099-01-01T18:00:00-03:00';
const SIMPLE_FROM_UTC = '2099-01-01T17:00:00.000Z';
const SIMPLE_TO_UTC = '2099-01-01T21:00:00.000Z';
const BOUNDED_FROM = '2099-01-01T15:00:00-03:00';
const BOUNDED_TO = '2099-01-01T16:00:00-03:00';
const BOUNDED_FROM_UTC = '2099-01-01T18:00:00.000Z';
const BOUNDED_TO_UTC = '2099-01-01T19:00:00.000Z';

const RECURRENT_INPUT = [
  {
    validFrom: '2099-02-01T14:00:00-03:00',
    validTo: '2099-02-01T16:00:00-03:00',
  },
  {
    validFrom: '2099-02-02T14:00:00-03:00',
    validTo: '2099-02-02T18:00:00-03:00',
    passWindow: {
      validFrom: '2099-02-02T15:00:00-03:00',
      validTo: '2099-02-02T16:00:00-03:00',
    },
  },
  {
    validFrom: '2099-02-03T14:00:00-03:00',
    validTo: '2099-02-03T17:00:00-03:00',
    passWindow: {
      validFrom: '2099-02-03T14:30:00-03:00',
      validTo: '2099-02-03T15:30:00-03:00',
    },
  },
] as const;

const RECURRENT_CANONICAL = [
  {
    validFrom: '2099-02-01T17:00:00.000Z',
    validTo: '2099-02-01T19:00:00.000Z',
    passWindow: {
      validFrom: '2099-02-01T17:00:00.000Z',
      validTo: '2099-02-01T19:00:00.000Z',
    },
  },
  {
    validFrom: '2099-02-02T17:00:00.000Z',
    validTo: '2099-02-02T21:00:00.000Z',
    passWindow: {
      validFrom: '2099-02-02T18:00:00.000Z',
      validTo: '2099-02-02T19:00:00.000Z',
    },
  },
  {
    validFrom: '2099-02-03T17:00:00.000Z',
    validTo: '2099-02-03T20:00:00.000Z',
    passWindow: {
      validFrom: '2099-02-03T17:30:00.000Z',
      validTo: '2099-02-03T18:30:00.000Z',
    },
  },
] as const;

// Nonces válidos base64url de 16 bytes. Son distintos entre casos; el caso
// de rollback repite deliberadamente el primero para chocar con la primera
// ocurrencia dentro de la misma transacción.
const NONCES = {
  simple: 'AQIDBAUGBwgJCgsMDQ4PEA',
  bounded: 'ERITFBUWFxgZGhscHR4fIA',
  recurrent: [
    'ISIjJCUmJygpKissLS4vMA',
    'kZKTlJWWl5iZmpucnZ6foA',
    'oaKjpKWmp6ipqqusra6vsA',
  ],
  collision: 'MTIzNDU2Nzg5Ojs8PT4_QA',
  collisionFree: 'gYKDhIWGh4iJiouMjY6PkA',
} as const;

class SequenceEntropy implements QrPassEntropySource {
  private passIds: string[] = [];
  private nonces: string[] = [];
  private passIdIndex = 0;
  private nonceIndex = 0;

  use(passIds: string[], nonces: string[]): void {
    this.passIds = [...passIds];
    this.nonces = [...nonces];
    this.passIdIndex = 0;
    this.nonceIndex = 0;
  }

  reset(): void {
    this.use([], []);
  }

  newPassId(): string {
    const value = this.passIds[this.passIdIndex];
    this.passIdIndex += 1;
    if (value === undefined) {
      throw new Error('SequenceEntropy: passId inesperado');
    }
    return value;
  }

  newNonce(): string {
    const value = this.nonces[this.nonceIndex];
    this.nonceIndex += 1;
    if (value === undefined) {
      throw new Error('SequenceEntropy: nonce inesperado');
    }
    return value;
  }
}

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

interface CreatedItem {
  visit: VisitResponse;
  presentation: {
    pass: PassResponse;
    qrToken: string;
    manualCode: string;
  };
}

interface CreatedResponse {
  items: CreatedItem[];
}

interface VisitRow {
  id: string;
  org_id: string;
  building_id: string;
  unit_id: string;
  authorized_by_person_id: string;
  visitor_name: string;
  reason: string;
  valid_from: Date;
  valid_to: Date;
  recurrence: unknown;
  status: string;
}

interface PassRow {
  id: string;
  org_id: string;
  building_id: string;
  unit_id: string;
  visit_id: string;
  valid_from: Date;
  valid_to: Date;
  used_at: Date | null;
  status: string;
}

interface EventRow {
  entity_type: string;
  entity_id: string;
  action: string;
  payload: unknown;
  actor_person_id: string;
  actor_kind: string;
  org_id: string;
  building_id: string;
  unit_id: string;
}

interface DatabaseCounts {
  visits: number;
  passes: number;
  events: number;
}

function simpleBody(reason: string, unitId: string = ids.unit) {
  return {
    unitId,
    visitorName: 'Visitante T-12',
    reason,
    validFrom: SIMPLE_FROM,
    validTo: SIMPLE_TO,
  };
}

function iso(value: Date): string {
  return value.toISOString();
}

function expectNoProtectedFields(value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) {
      expectNoProtectedFields(item);
    }
    return;
  }
  if (value === null || typeof value !== 'object') {
    return;
  }
  for (const [key, nested] of Object.entries(value)) {
    const normalized = key.replaceAll('_', '').toLowerCase();
    expect(['nonce', 'tokenhash', 'manualcodehash']).not.toContain(normalized);
    expectNoProtectedFields(nested);
  }
}

function expectItemContract(item: CreatedItem): void {
  expect(Object.keys(item).sort()).toEqual(['presentation', 'visit']);
  expect(Object.keys(item.visit).sort()).toEqual(
    [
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
    ].sort(),
  );
  expect(Object.keys(item.presentation).sort()).toEqual([
    'manualCode',
    'pass',
    'qrToken',
  ]);
  expect(Object.keys(item.presentation.pass).sort()).toEqual(
    [
      'id',
      'orgId',
      'buildingId',
      'unitId',
      'visitId',
      'validFrom',
      'validTo',
      'usedAt',
      'status',
    ].sort(),
  );
  expect(item.presentation.qrToken).toMatch(
    /^v1\.[0-9a-f-]+\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/,
  );
  expect(item.presentation.qrToken.split('.')[1]).toBe(
    item.presentation.pass.id,
  );
  expect(item.presentation.manualCode).toMatch(/^\d{6}$/);
  expectNoProtectedFields(item);
}

describe('T-12 · R-ACC-01/R-ACC-10 · POST /visits', () => {
  let root: Client;
  let admin: Client;
  let appSql: Client;
  let app: INestApplication<App>;
  let moduleFixture: TestingModule | undefined;
  let databaseName: string;
  const entropy = new SequenceEntropy();

  const getClaims = vi.fn(async (token: string) => {
    const baseClaims = {
      iss: ISSUER,
      aud: ['authenticated'],
      role: 'authenticated',
      exp: Math.floor(Date.now() / 1000) + 3600,
    };

    if (token === RESIDENT_TOKEN) {
      return {
        data: {
          claims: {
            ...baseClaims,
            sub: ids.residentAuth,
            org_id: ids.org,
            app_roles: ['resident'],
          },
        },
        error: null,
      };
    }
    if (token === PORTER_TOKEN) {
      return {
        data: {
          claims: {
            ...baseClaims,
            sub: ids.porterAuth,
            org_id: ids.org,
            app_roles: ['porter'],
          },
        },
        error: null,
      };
    }
    return {
      data: null,
      error: { message: 'Invalid JWT', status: 401 },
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
        'T-12 sólo admite DIRECT_URL 127.0.0.1/localhost:54322/postgres',
      );
    }

    root = new Client({ connectionString: directUrl });
    await root.connect();
    databaseName = `ediflow_t12_${randomUUID().replaceAll('-', '')}`;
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

    await seedFixtures();

    // Estas variables deben estar presentes antes de compilar AppModule:
    // PrismaService se construye con DATABASE_URL y los providers validan
    // QR_SECRET/Supabase mediante loadEnv.
    vi.stubEnv('DATABASE_URL', appConnectionString);
    vi.stubEnv('SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 't12-test-only-service-role');
    vi.stubEnv('QR_SECRET', TEST_SECRET);
    vi.stubEnv('SUPABASE_JWT_ISSUER', ISSUER);

    moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(SUPABASE_CLIENT)
      .useValue({ auth: { getClaims } })
      .overrideProvider(QR_PASS_ENTROPY)
      .useValue(entropy)
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  }, 120_000);

  beforeEach(() => {
    entropy.reset();
    vi.clearAllMocks();
  });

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

  async function seedFixtures(): Promise<void> {
    const todayResult = await appSql.query<{ today: string }>(
      'SELECT ediflow_private.local_today()::text AS today',
    );
    const today = todayResult.rows[0]?.today;
    if (!today) {
      throw new Error('local_today() no devolvió la fecha de fixtures');
    }

    await admin.query('BEGIN');
    try {
      await admin.query(
        `INSERT INTO public.organizations (id, name)
         VALUES ($1, $2), ($3, $4)`,
        [
          ids.org,
          `T-12 ${ids.org}`,
          ids.otherOrg,
          `T-12 otra org ${ids.otherOrg}`,
        ],
      );
      await admin.query(
        `INSERT INTO public.roles (code, name, is_active) VALUES
         ('admin', 'Admin T-12', true),
         ('porter', 'Porter T-12', true),
         ('resident', 'Resident T-12', true)`,
      );
      await admin.query(
        `INSERT INTO public.buildings
         (id, org_id, name, address, is_active) VALUES
         ($1, $2, $3, 'Fixture', true),
         ($4, $5, $6, 'Fixture', true)`,
        [
          ids.building,
          ids.org,
          `T-12 ${ids.building}`,
          ids.otherBuilding,
          ids.otherOrg,
          `T-12 ${ids.otherBuilding}`,
        ],
      );
      await admin.query(
        `INSERT INTO public.units
         (id, org_id, building_id, code, is_active) VALUES
         ($1, $2, $3, 'T12-OK', true),
         ($4, $2, $3, 'T12-NO-MEMBERSHIP', true),
         ($5, $2, $3, 'T12-EXPIRED', true),
         ($6, $2, $3, 'T12-INVISIBLE', true),
         ($7, $8, $9, 'T12-OTHER-ORG', true),
         ($10, $2, $3, 'T12-BOUNDARY', true)`,
        [
          ids.unit,
          ids.org,
          ids.building,
          ids.noMembershipUnit,
          ids.expiredUnit,
          ids.invisibleUnit,
          ids.otherUnit,
          ids.otherOrg,
          ids.otherBuilding,
          ids.boundaryUnit,
        ],
      );
      await admin.query(
        `INSERT INTO public.people (id, org_id, full_name, is_active)
         VALUES ($1, $2, 'Residente T-12', true),
                ($3, $2, 'Porter T-12', true),
                ($4, $5, 'Residente otra org T-12', true)`,
        [
          ids.residentPerson,
          ids.org,
          ids.porterPerson,
          ids.otherPerson,
          ids.otherOrg,
        ],
      );
      await admin.query(
        `INSERT INTO public.accounts
         (id, org_id, person_id, auth_user_id, is_active, updated_at)
         VALUES ($1, $2, $3, $4, true, now()),
                ($5, $2, $6, $7, true, now()),
                ($8, $9, $10, $11, true, now())`,
        [
          ids.residentAccount,
          ids.org,
          ids.residentPerson,
          ids.residentAuth,
          ids.porterAccount,
          ids.porterPerson,
          ids.porterAuth,
          ids.otherAccount,
          ids.otherOrg,
          ids.otherPerson,
          ids.otherAuth,
        ],
      );
      await admin.query(
        `INSERT INTO public.account_roles
         (org_id, account_id, role_code) VALUES
         ($1, $2, 'resident'),
         ($1, $3, 'porter'),
         ($4, $5, 'resident')`,
        [
          ids.org,
          ids.residentAccount,
          ids.porterAccount,
          ids.otherOrg,
          ids.otherAccount,
        ],
      );

      // Vigentes y vencidas se calculan con el helper SQL real, no con UTC
      // ni con current_date de la sesión admin.
      await admin.query(
        `INSERT INTO public.unit_memberships
         (id, org_id, building_id, unit_id, person_id, role,
          valid_from, valid_to)
         VALUES
         ($1, $2, $3, $4, $5, 'tenant', $6::date - 1, NULL),
         ($7, $2, $3, $8, $5, 'tenant', $6::date - 10, $6::date - 1),
         ($9, $2, $3, $10, $11, 'tenant', $6::date - 1, NULL),
         ($12, $13, $14, $15, $16, 'tenant', $6::date - 1, NULL),
         ($17, $2, $3, $18, $5, 'tenant', $6::date - 10, $6::date)`,
        [
          ids.membership,
          ids.org,
          ids.building,
          ids.unit,
          ids.residentPerson,
          today,
          ids.expiredMembership,
          ids.expiredUnit,
          ids.invisibleMembership,
          ids.invisibleUnit,
          ids.porterPerson,
          ids.otherMembership,
          ids.otherOrg,
          ids.otherBuilding,
          ids.otherUnit,
          ids.otherPerson,
          ids.boundaryMembership,
          ids.boundaryUnit,
        ],
      );
      await admin.query('COMMIT');
    } catch (error) {
      await admin.query('ROLLBACK');
      throw error;
    }
  }

  function postVisits(token: string, body: object) {
    return request(app.getHttpServer())
      .post('/visits')
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  async function databaseCounts(): Promise<DatabaseCounts> {
    const result = await admin.query<DatabaseCounts>(`
      SELECT
        (SELECT count(*)::int FROM public.visits) AS visits,
        (SELECT count(*)::int FROM public.qr_passes) AS passes,
        (SELECT count(*)::int FROM public.events) AS events
    `);
    return result.rows[0];
  }

  async function readVisits(reason: string): Promise<VisitRow[]> {
    const result = await admin.query<VisitRow>(
      `SELECT id, org_id, building_id, unit_id, authorized_by_person_id,
              visitor_name, reason, valid_from, valid_to, recurrence,
              status::text AS status
       FROM public.visits
       WHERE reason = $1
       ORDER BY valid_from, id`,
      [reason],
    );
    return result.rows;
  }

  async function readPasses(reason: string): Promise<PassRow[]> {
    const result = await admin.query<PassRow>(
      `SELECT p.id, p.org_id, p.building_id, p.unit_id, p.visit_id,
              p.valid_from, p.valid_to, p.used_at, p.status::text AS status
       FROM public.qr_passes p
       INNER JOIN public.visits v
         ON v.org_id = p.org_id
        AND v.building_id = p.building_id
        AND v.unit_id = p.unit_id
        AND v.id = p.visit_id
       WHERE v.reason = $1
       ORDER BY p.valid_from, p.id`,
      [reason],
    );
    return result.rows;
  }

  async function expectCreatedEvents(
    visits: VisitRow[],
    passes: PassRow[],
  ): Promise<void> {
    const visitIds = visits.map((visit) => visit.id);
    const passIds = passes.map((pass) => pass.id);
    const result = await admin.query<EventRow>(
      `SELECT entity_type, entity_id, action, payload, actor_person_id,
              actor_kind::text AS actor_kind, org_id, building_id, unit_id
       FROM public.events
       WHERE action = 'created'
         AND (
           (entity_type = 'visit' AND entity_id = ANY($1::uuid[]))
           OR
           (entity_type = 'qr_pass' AND entity_id = ANY($2::uuid[]))
         )
       ORDER BY entity_type, entity_id`,
      [visitIds, passIds],
    );
    const events = result.rows;

    expect(events).toHaveLength(visits.length * 2);
    for (const visit of visits) {
      expect(
        events.filter(
          (event) =>
            event.entity_type === 'visit' && event.entity_id === visit.id,
        ),
      ).toHaveLength(1);
    }
    for (const pass of passes) {
      expect(
        events.filter(
          (event) =>
            event.entity_type === 'qr_pass' && event.entity_id === pass.id,
        ),
      ).toHaveLength(1);
    }
    for (const event of events) {
      expect(event.payload).toEqual({});
      expect(event).toMatchObject({
        action: 'created',
        actor_person_id: ids.residentPerson,
        actor_kind: 'user',
        org_id: ids.org,
        building_id: ids.building,
        unit_id: ids.unit,
      });
    }
  }

  async function expectGenericForbidden(
    reason: string,
    unitId: string,
  ): Promise<void> {
    const before = await databaseCounts();
    const target = await postVisits(RESIDENT_TOKEN, simpleBody(reason, unitId));
    expect(target.status).toBe(403);

    // La referencia inexistente no fija un mensaje privado: compara el
    // cuerpo completo para impedir un oráculo por unidad/membresía/org.
    const reference = await postVisits(
      RESIDENT_TOKEN,
      simpleBody(`${reason} referencia`, randomUUID()),
    );
    expect(reference.status).toBe(403);
    expect(target.body).toEqual(reference.body);
    // Un residente válido no debe quedar rechazado por el default deny del
    // guard; este 403 debe venir del precheck de dominio.
    expect(target.body.message).not.toBe('Endpoint sin permisos configurados');
    expect(target.body.message).not.toBe('Permisos insuficientes');
    expect(await databaseCounts()).toEqual(before);
    expect(await readVisits(reason)).toEqual([]);
    expect(await readPasses(reason)).toEqual([]);
  }

  it('R-ACC-01: visita simple 201 crea visita + pase con passWindow heredado y dos eventos, sin nonce ni hashes', async () => {
    entropy.use([randomUUID()], [NONCES.simple]);

    const response = await postVisits(
      RESIDENT_TOKEN,
      simpleBody(reasons.simple),
    );
    expect(response.status).toBe(201);
    const body = response.body as CreatedResponse;
    expect(Object.keys(body)).toEqual(['items']);
    expect(body.items).toHaveLength(1);
    const item = body.items[0];
    expectItemContract(item);
    expect(item.visit).toEqual({
      id: expect.any(String),
      orgId: ids.org,
      buildingId: ids.building,
      unitId: ids.unit,
      authorizedByPersonId: ids.residentPerson,
      visitorName: 'Visitante T-12',
      reason: reasons.simple,
      validFrom: SIMPLE_FROM_UTC,
      validTo: SIMPLE_TO_UTC,
      recurrence: null,
      status: 'programada',
    });
    expect(item.presentation.pass).toEqual({
      id: expect.any(String),
      orgId: ids.org,
      buildingId: ids.building,
      unitId: ids.unit,
      visitId: item.visit.id,
      validFrom: SIMPLE_FROM_UTC,
      validTo: SIMPLE_TO_UTC,
      usedAt: null,
      status: 'emitido',
    });

    const visits = await readVisits(reasons.simple);
    const passes = await readPasses(reasons.simple);
    expect(visits).toHaveLength(1);
    expect(passes).toHaveLength(1);
    expect(visits[0]).toMatchObject({
      id: item.visit.id,
      org_id: ids.org,
      building_id: ids.building,
      unit_id: ids.unit,
      authorized_by_person_id: ids.residentPerson,
      recurrence: null,
      status: 'programada',
    });
    expect(iso(visits[0].valid_from)).toBe(SIMPLE_FROM_UTC);
    expect(iso(visits[0].valid_to)).toBe(SIMPLE_TO_UTC);
    expect(passes[0]).toMatchObject({
      id: item.presentation.pass.id,
      visit_id: item.visit.id,
      used_at: null,
      status: 'emitido',
    });
    expect(iso(passes[0].valid_from)).toBe(SIMPLE_FROM_UTC);
    expect(iso(passes[0].valid_to)).toBe(SIMPLE_TO_UTC);
    await expectCreatedEvents(visits, passes);
  });

  it('R-ACC-01/RN-12: passWindow acotado responde y persiste la ventana efectiva, no la de la visita', async () => {
    entropy.use([randomUUID()], [NONCES.bounded]);

    const response = await postVisits(RESIDENT_TOKEN, {
      ...simpleBody(reasons.bounded),
      passWindow: {
        validFrom: BOUNDED_FROM,
        validTo: BOUNDED_TO,
      },
    });
    expect(response.status).toBe(201);
    const body = response.body as CreatedResponse;
    expect(body.items).toHaveLength(1);
    const item = body.items[0];
    expectItemContract(item);
    expect(item.visit.validFrom).toBe(SIMPLE_FROM_UTC);
    expect(item.visit.validTo).toBe(SIMPLE_TO_UTC);
    expect(item.visit.recurrence).toBeNull();
    expect(item.presentation.pass.validFrom).toBe(BOUNDED_FROM_UTC);
    expect(item.presentation.pass.validTo).toBe(BOUNDED_TO_UTC);

    const visits = await readVisits(reasons.bounded);
    const passes = await readPasses(reasons.bounded);
    expect(visits).toHaveLength(1);
    expect(passes).toHaveLength(1);
    expect(iso(visits[0].valid_from)).toBe(SIMPLE_FROM_UTC);
    expect(iso(visits[0].valid_to)).toBe(SIMPLE_TO_UTC);
    expect(iso(passes[0].valid_from)).toBe(BOUNDED_FROM_UTC);
    expect(iso(passes[0].valid_to)).toBe(BOUNDED_TO_UTC);
    await expectCreatedEvents(visits, passes);
  });

  it('R-ACC-10: tres ocurrencias crean 3 visitas + 3 pases + 6 eventos con items anidados y recurrence ISO canónica', async () => {
    entropy.use(
      [randomUUID(), randomUUID(), randomUUID()],
      [...NONCES.recurrent],
    );

    const response = await postVisits(RESIDENT_TOKEN, {
      unitId: ids.unit,
      visitorName: 'Visitante recurrente T-12',
      reason: reasons.recurrent,
      recurrence: { occurrences: RECURRENT_INPUT },
    });
    expect(response.status).toBe(201);
    const body = response.body as CreatedResponse;
    expect(Object.keys(body)).toEqual(['items']);
    expect(body.items).toHaveLength(3);

    for (const [index, item] of body.items.entries()) {
      const expected = RECURRENT_CANONICAL[index];
      expectItemContract(item);
      expect(item.visit).toMatchObject({
        orgId: ids.org,
        buildingId: ids.building,
        unitId: ids.unit,
        authorizedByPersonId: ids.residentPerson,
        visitorName: 'Visitante recurrente T-12',
        reason: reasons.recurrent,
        validFrom: expected.validFrom,
        validTo: expected.validTo,
        recurrence: expected,
        status: 'programada',
      });
      expect(item.presentation.pass).toMatchObject({
        orgId: ids.org,
        buildingId: ids.building,
        unitId: ids.unit,
        visitId: item.visit.id,
        validFrom: expected.passWindow.validFrom,
        validTo: expected.passWindow.validTo,
        usedAt: null,
        status: 'emitido',
      });
    }
    expect(new Set(body.items.map((item) => item.visit.id)).size).toBe(3);
    expect(
      new Set(body.items.map((item) => item.presentation.pass.id)).size,
    ).toBe(3);

    const visits = await readVisits(reasons.recurrent);
    const passes = await readPasses(reasons.recurrent);
    expect(visits).toHaveLength(3);
    expect(passes).toHaveLength(3);
    expect(visits.map((visit) => visit.id)).toEqual(
      body.items.map((item) => item.visit.id),
    );
    expect(passes.map((pass) => pass.id)).toEqual(
      body.items.map((item) => item.presentation.pass.id),
    );
    expect(passes.map((pass) => pass.visit_id)).toEqual(
      body.items.map((item) => item.visit.id),
    );
    expect(visits.map((visit) => visit.recurrence)).toEqual(
      RECURRENT_CANONICAL,
    );
    expect(visits.map((visit) => iso(visit.valid_from))).toEqual(
      RECURRENT_CANONICAL.map((occurrence) => occurrence.validFrom),
    );
    expect(visits.map((visit) => iso(visit.valid_to))).toEqual(
      RECURRENT_CANONICAL.map((occurrence) => occurrence.validTo),
    );
    expect(passes.map((pass) => iso(pass.valid_from))).toEqual(
      RECURRENT_CANONICAL.map((occurrence) => occurrence.passWindow.validFrom),
    );
    expect(passes.map((pass) => iso(pass.valid_to))).toEqual(
      RECURRENT_CANONICAL.map((occurrence) => occurrence.passWindow.validTo),
    );
    await expectCreatedEvents(visits, passes);
  });

  it('R-ACC-10/R-ACC-07: cinco colisiones en la segunda ocurrencia devuelven 409 con código y revierten todo el lote', async () => {
    const firstPassId = randomUUID();
    const secondPassId = randomUUID();
    // La primera ocurrencia consumes nonce[0]. La segunda recibe un passId
    // distinto pero repite ese nonce cinco veces: colisión real de la
    // restricción única. El nonce libre posterior detecta un intento de más.
    entropy.use(
      [firstPassId, secondPassId, randomUUID()],
      [
        NONCES.collision,
        NONCES.collision,
        NONCES.collision,
        NONCES.collision,
        NONCES.collision,
        NONCES.collision,
        NONCES.collisionFree,
      ],
    );
    const before = await databaseCounts();

    const response = await postVisits(RESIDENT_TOKEN, {
      unitId: ids.unit,
      visitorName: 'Visitante rollback T-12',
      reason: reasons.collision,
      recurrence: {
        occurrences: [RECURRENT_INPUT[0], RECURRENT_INPUT[1]],
      },
    });
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ statusCode: 409 });
    // El contrato exige el código estable observable; no fija si viaja en
    // `code` o en el mensaje de error de Nest.
    expect(JSON.stringify(response.body)).toContain(
      'QR_PASS_EMISSION_EXHAUSTED',
    );
    expect(await databaseCounts()).toEqual(before);
    expect(await readVisits(reasons.collision)).toEqual([]);
    expect(await readPasses(reasons.collision)).toEqual([]);
  });

  it('R-ACC-01: unidad sin membresía devuelve 403 genérico idéntico y cero escrituras', async () => {
    await expectGenericForbidden(reasons.noMembership, ids.noMembershipUnit);
  });

  it('R-ACC-01: membresía vencida según local_today devuelve 403 genérico idéntico y cero escrituras', async () => {
    await expectGenericForbidden(reasons.expired, ids.expiredUnit);
  });

  it('R-ACC-01: valid_to igual a local_today queda excluido con 403 genérico y cero escrituras', async () => {
    await expectGenericForbidden(reasons.boundary, ids.boundaryUnit);
  });

  it('R-ACC-01: unidad invisible por membresía de otra persona devuelve 403 genérico idéntico y cero escrituras', async () => {
    await expectGenericForbidden(reasons.invisible, ids.invisibleUnit);
  });

  it('R-ACC-01: unidad de otra organización devuelve 403 genérico idéntico y cero escrituras', async () => {
    await expectGenericForbidden(reasons.otherOrg, ids.otherUnit);
  });

  it('R-ACC-01: unidad inexistente devuelve 403 genérico idéntico y cero escrituras', async () => {
    await expectGenericForbidden(reasons.missing, randomUUID());
  });

  it('R-ACC-10: body recurrente inválido devuelve 400 con la ruta de la ocurrencia y cero escrituras', async () => {
    const before = await databaseCounts();
    const response = await postVisits(RESIDENT_TOKEN, {
      unitId: ids.unit,
      visitorName: 'Visitante inválido T-12',
      reason: reasons.invalid,
      recurrence: {
        occurrences: [
          RECURRENT_INPUT[0],
          {
            validFrom: '2099-03-02T14:00:00-03:00',
            validTo: '2099-03-02T14:00:00-03:00',
          },
        ],
      },
    });
    expect(response.status).toBe(400);
    expect(response.body.message).toMatch(
      /^recurrence\.occurrences\[1\]\.validTo:/,
    );
    expect(await databaseCounts()).toEqual(before);
    expect(await readVisits(reasons.invalid)).toEqual([]);
    expect(await readPasses(reasons.invalid)).toEqual([]);
  });

  it('R-ACC-01: rol no residente recibe 403 de RolesGuard y cero escrituras', async () => {
    const before = await databaseCounts();
    const response = await postVisits(PORTER_TOKEN, simpleBody(reasons.porter));
    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({
      statusCode: 403,
      message: 'Permisos insuficientes',
      error: 'Forbidden',
    });
    expect(await databaseCounts()).toEqual(before);
    expect(await readVisits(reasons.porter)).toEqual([]);
    expect(await readPasses(reasons.porter)).toEqual([]);
  });
});

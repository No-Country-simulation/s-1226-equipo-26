import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { type INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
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
import { PrismaClient } from '../src/generated/prisma/client.js';
import type { AuthenticatedUser } from '../src/models/auth-user.model.js';
import type { QrPassPresentation } from '../src/models/qr-pass.dto.js';
import { AuditService } from '../src/services/audit.service.js';
import {
  deriveQrPassMaterial,
  NodeQrPassEntropy,
  QrPassService,
} from '../src/services/qr-passes.service.js';
import { RlsContextService } from '../src/services/rls-context.service.js';

// T-20 y T-33 (R-ACC-08; tasks.md v0.7) sobre la API HTTP real: controller,
// AuthGuard/RolesGuard, VisitsService, RlsContextService, Prisma y PostgreSQL
// en base desechable. Único doble externo: SUPABASE_CLIENT.auth.getClaims.
// El consumo (T-31) no tiene endpoint en ED-115: se ejercita con el servicio
// real contra la misma base, como en qr-pass-consumption.e2e-spec.ts.

const TEST_SECRET = 't20-test-only-secret-no-productivo-0123456789';
const ISSUER = 'http://127.0.0.1:54321/auth/v1';
const CREATOR_TOKEN = 't20-creator-token';
const OTHER_RESIDENT_TOKEN = 't20-other-resident-token';
const ADMIN_TOKEN = 't20-admin-token';
const PORTER_TOKEN = 't20-porter-token';

const ids = {
  org: randomUUID(),
  building: randomUUID(),
  unit: randomUUID(),
  otherUnit: randomUUID(),
  creatorPerson: randomUUID(),
  otherResidentPerson: randomUUID(),
  adminPerson: randomUUID(),
  porterPerson: randomUUID(),
  creatorAccount: randomUUID(),
  otherResidentAccount: randomUUID(),
  adminAccount: randomUUID(),
  porterAccount: randomUUID(),
  creatorAuth: randomUUID(),
  otherResidentAuth: randomUUID(),
  adminAuth: randomUUID(),
  porterAuth: randomUUID(),
  creatorMembership: randomUUID(),
  otherResidentMembership: randomUUID(),
  porterStaff: randomUUID(),
  porterShift: randomUUID(),
};

const porter: AuthenticatedUser = {
  authUserId: ids.porterAuth,
  accountId: ids.porterAccount,
  personId: ids.porterPerson,
  orgId: ids.org,
  roles: ['porter'],
};

const declaredScope = { buildingId: ids.building, unitId: ids.unit };

interface VisitRow {
  id: string;
  status: string;
}

interface PassRow {
  id: string;
  status: string;
  used_at: Date | null;
  used_by_staff_id: string | null;
}

interface EventRow {
  entity_type: string;
  entity_id: string;
  action: string;
  payload: unknown;
  actor_person_id: string;
  org_id: string;
  building_id: string;
  unit_id: string;
}

interface SeededVisit {
  visitId: string;
  passes: Array<{
    passId: string;
    qrToken: string;
    manualCode: string;
    status: string;
  }>;
}

let passSequence = 200;
function material() {
  passSequence += 1;
  const passId = `00000000-0000-4000-8000-${passSequence
    .toString()
    .padStart(12, '0')}`;
  const nonce = Buffer.alloc(16, passSequence).toString('base64url');
  return { passId, nonce, ...deriveQrPassMaterial(TEST_SECRET, passId, nonce) };
}

describe('T-20 / T-33 · R-ACC-08 · cancelar la visita y revocar sus pases', () => {
  let root: Client;
  let admin: Client;
  let appSql: Client;
  let app: INestApplication<App>;
  let moduleFixture: TestingModule | undefined;
  let databaseName: string;
  let consumeApp: PrismaClient;
  let rls: RlsContextService;
  let qrPasses: QrPassService;

  const getClaims = vi.fn(async (token: string) => {
    const baseClaims = {
      iss: ISSUER,
      aud: ['authenticated'],
      role: 'authenticated',
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
    const byToken: Record<string, { sub: string; roles: string[] }> = {
      [CREATOR_TOKEN]: { sub: ids.creatorAuth, roles: ['resident'] },
      [OTHER_RESIDENT_TOKEN]: {
        sub: ids.otherResidentAuth,
        roles: ['resident'],
      },
      [ADMIN_TOKEN]: { sub: ids.adminAuth, roles: ['admin'] },
      [PORTER_TOKEN]: { sub: ids.porterAuth, roles: ['porter'] },
    };
    const entry = byToken[token];
    if (!entry) {
      return { data: null, error: { message: 'Invalid JWT', status: 401 } };
    }
    return {
      data: {
        claims: {
          ...baseClaims,
          sub: entry.sub,
          org_id: ids.org,
          app_roles: entry.roles,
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

    root = new Client({ connectionString: directUrl });
    await root.connect();
    databaseName = `ediflow_t20_${randomUUID().replaceAll('-', '')}`;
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

    consumeApp = new PrismaClient({
      adapter: new PrismaPg({ connectionString: appConnectionString }),
    });
    await consumeApp.$connect();
    rls = new RlsContextService(consumeApp);
    qrPasses = new QrPassService(
      new AuditService(),
      new NodeQrPassEntropy(),
      TEST_SECRET,
    );

    await seedFixtures();

    vi.stubEnv('DATABASE_URL', appConnectionString);
    vi.stubEnv('SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 't20-test-only-service-role');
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

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => {
    if (app) {
      await app.close().catch(() => undefined);
    } else {
      await moduleFixture?.close().catch(() => undefined);
    }
    await consumeApp?.$disconnect().catch(() => undefined);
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
        'INSERT INTO public.organizations (id, name) VALUES ($1, $2)',
        [ids.org, `T-20 ${ids.org}`],
      );
      await admin.query(
        `INSERT INTO public.roles (code, name, is_active) VALUES
         ('admin', 'Admin T-20', true),
         ('porter', 'Porter T-20', true),
         ('resident', 'Resident T-20', true)`,
      );
      await admin.query(
        `INSERT INTO public.buildings (id, org_id, name, address, is_active)
         VALUES ($1, $2, 'Edificio T-20', 'Fixture', true)`,
        [ids.building, ids.org],
      );
      await admin.query(
        `INSERT INTO public.units (id, org_id, building_id, code, is_active)
         VALUES ($1, $2, $3, 'T20-A', true), ($4, $2, $3, 'T20-B', true)`,
        [ids.unit, ids.org, ids.building, ids.otherUnit],
      );
      await admin.query(
        `INSERT INTO public.people (id, org_id, full_name, is_active) VALUES
         ($1, $5, 'Creador T-20', true),
         ($2, $5, 'Otro residente T-20', true),
         ($3, $5, 'Admin T-20', true),
         ($4, $5, 'Portero T-20', true)`,
        [
          ids.creatorPerson,
          ids.otherResidentPerson,
          ids.adminPerson,
          ids.porterPerson,
          ids.org,
        ],
      );
      await admin.query(
        `INSERT INTO public.accounts
         (id, org_id, person_id, auth_user_id, is_active, updated_at) VALUES
         ($1, $5, $6, $7, true, now()),
         ($2, $5, $8, $9, true, now()),
         ($3, $5, $10, $11, true, now()),
         ($4, $5, $12, $13, true, now())`,
        [
          ids.creatorAccount,
          ids.otherResidentAccount,
          ids.adminAccount,
          ids.porterAccount,
          ids.org,
          ids.creatorPerson,
          ids.creatorAuth,
          ids.otherResidentPerson,
          ids.otherResidentAuth,
          ids.adminPerson,
          ids.adminAuth,
          ids.porterPerson,
          ids.porterAuth,
        ],
      );
      await admin.query(
        `INSERT INTO public.account_roles (org_id, account_id, role_code)
         VALUES ($1, $2, 'resident'), ($1, $3, 'resident'),
                ($1, $4, 'admin'), ($1, $5, 'porter')`,
        [
          ids.org,
          ids.creatorAccount,
          ids.otherResidentAccount,
          ids.adminAccount,
          ids.porterAccount,
        ],
      );
      await admin.query(
        `INSERT INTO public.unit_memberships
         (id, org_id, building_id, unit_id, person_id, role, valid_from,
          valid_to) VALUES
         ($1, $3, $4, $5, $6, 'tenant', $7::date - 1, NULL),
         ($2, $3, $4, $5, $8, 'tenant', $7::date - 1, NULL)`,
        [
          ids.creatorMembership,
          ids.otherResidentMembership,
          ids.org,
          ids.building,
          ids.unit,
          ids.creatorPerson,
          today,
          ids.otherResidentPerson,
        ],
      );
      await admin.query(
        `INSERT INTO public.staff
         (id, org_id, building_id, person_id, position, is_active)
         VALUES ($1, $2, $3, $4, 'Portería', true)`,
        [ids.porterStaff, ids.org, ids.building, ids.porterPerson],
      );
      await admin.query(
        `INSERT INTO public.shifts
         (id, org_id, building_id, staff_id, starts_at, ends_at)
         VALUES ($1, $2, $3, $4, now() - interval '1 hour',
                 now() + interval '2 hours')`,
        [ids.porterShift, ids.org, ids.building, ids.porterStaff],
      );
      await admin.query('COMMIT');
    } catch (error) {
      await admin.query('ROLLBACK');
      throw error;
    }
  }

  // Fixture dueña del pase: la emisión controlada ya está probada en T-11, así
  // que aquí se siembra el estado exacto y se suspende solo el guard de emisión.
  async function seedVisit(
    passStatuses: Array<'emitido' | 'usado' | 'vencido'>,
    window: { from: string; to: string } = {
      from: "now() - interval '1 hour'",
      to: "now() + interval '1 hour'",
    },
  ): Promise<SeededVisit> {
    const visitId = randomUUID();
    const passes = passStatuses.map((status) => ({
      ...material(),
      status,
    }));

    await admin.query('BEGIN');
    try {
      await admin.query(
        `INSERT INTO public.visits
         (id, org_id, building_id, unit_id, authorized_by_person_id,
          visitor_name, reason, valid_from, valid_to, status)
         VALUES ($1, $2, $3, $4, $5, 'Visitante T-20', 'Fixture T-20',
                 ${window.from}, ${window.to}, 'programada')`,
        [
          visitId,
          ids.org,
          ids.building,
          ids.unit,
          ids.creatorPerson,
        ],
      );
      await admin.query(
        'ALTER TABLE public.qr_passes DISABLE TRIGGER qr_passes_issue_guard',
      );
      for (const pass of passes) {
        await admin.query(
          `INSERT INTO public.qr_passes
           (id, org_id, building_id, unit_id, visit_id, token_hash, nonce,
            manual_code_hash, valid_from, valid_to, used_at, status,
            used_by_staff_id)
           SELECT $1, v.org_id, v.building_id, v.unit_id, v.id,
                  $2, $3, $4, v.valid_from, v.valid_to,
                  CASE WHEN $6::text = 'usado' THEN now() END,
                  $6::text::public.qr_pass_status,
                  CASE WHEN $6::text = 'usado' THEN $7::uuid END
           FROM public.visits v WHERE v.id = $5`,
          [
            pass.passId,
            pass.tokenHash,
            pass.nonce,
            pass.manualCodeHash,
            visitId,
            pass.status,
            ids.porterStaff,
          ],
        );
      }
      await admin.query(
        'ALTER TABLE public.qr_passes ENABLE TRIGGER qr_passes_issue_guard',
      );
      await admin.query('COMMIT');
    } catch (error) {
      await admin.query('ROLLBACK');
      throw error;
    }

    return {
      visitId,
      passes: passes.map((pass) => ({
        passId: pass.passId,
        qrToken: pass.qrToken,
        manualCode: pass.manualCode,
        status: pass.status,
      })),
    };
  }

  function cancel(visitId: string, token: string = CREATOR_TOKEN) {
    return request(app.getHttpServer())
      .post(`/visits/${visitId}/cancel`)
      .set('Authorization', `Bearer ${token}`);
  }

  async function readVisit(visitId: string): Promise<VisitRow> {
    const result = await admin.query<VisitRow>(
      'SELECT id, status::text AS status FROM public.visits WHERE id = $1',
      [visitId],
    );
    expect(result.rows).toHaveLength(1);
    return result.rows[0];
  }

  async function readPasses(visitId: string): Promise<PassRow[]> {
    const result = await admin.query<PassRow>(
      `SELECT id, status::text AS status, used_at, used_by_staff_id
       FROM public.qr_passes WHERE visit_id = $1 ORDER BY id`,
      [visitId],
    );
    return result.rows;
  }

  async function readEvents(visitId: string): Promise<EventRow[]> {
    const result = await admin.query<EventRow>(
      `SELECT e.entity_type, e.entity_id, e.action, e.payload,
              e.actor_person_id, e.org_id, e.building_id, e.unit_id
       FROM public.events e
       WHERE (
         e.entity_type = 'visit' AND e.entity_id = $1
       ) OR (
         e.entity_type = 'qr_pass'
         AND e.entity_id IN (
           SELECT id FROM public.qr_passes WHERE visit_id = $1
         )
       )
       ORDER BY e.entity_type, e.action, e.entity_id`,
      [visitId],
    );
    return result.rows;
  }

  function validate(
    presentation: QrPassPresentation,
    requestId: string,
  ): Promise<{ kind: string; reason?: string }> {
    return rls.run(porter, (tx) =>
      qrPasses.validate(tx, porter, presentation, declaredScope, requestId),
    );
  }

  it('R-ACC-08 · el creador cancela: visita cancelada, todos los emitidos revocados y un evento por hecho', async () => {
    const seeded = await seedVisit(['emitido', 'emitido']);

    const response = await cancel(seeded.visitId);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: seeded.visitId,
      orgId: ids.org,
      buildingId: ids.building,
      unitId: ids.unit,
      authorizedByPersonId: ids.creatorPerson,
      visitorName: 'Visitante T-20',
      status: 'cancelada',
    });

    expect(await readVisit(seeded.visitId)).toEqual({
      id: seeded.visitId,
      status: 'cancelada',
    });
    for (const pass of await readPasses(seeded.visitId)) {
      expect(pass).toEqual({
        id: pass.id,
        status: 'revocado',
        used_at: null,
        used_by_staff_id: null,
      });
    }

    const events = await readEvents(seeded.visitId);
    const visitEvents = events.filter((event) => event.entity_type === 'visit');
    const passEvents = events.filter(
      (event) => event.entity_type === 'qr_pass',
    );
    expect(visitEvents).toEqual([
      {
        entity_type: 'visit',
        entity_id: seeded.visitId,
        action: 'cancelled',
        payload: {},
        actor_person_id: ids.creatorPerson,
        org_id: ids.org,
        building_id: ids.building,
        unit_id: ids.unit,
      },
    ]);
    expect(passEvents).toHaveLength(2);
    for (const event of passEvents) {
      expect(event).toMatchObject({
        action: 'revoked',
        payload: {},
        actor_person_id: ids.creatorPerson,
        org_id: ids.org,
        building_id: ids.building,
        unit_id: ids.unit,
      });
      expect(event.entity_id).toBe(
        seeded.passes.find((pass) => pass.passId === event.entity_id)?.passId,
      );
    }
  });

  it('R-ACC-08 · la cascada revoca solo los pases emitidos', async () => {
    const seeded = await seedVisit(['emitido', 'vencido']);

    expect((await cancel(seeded.visitId)).status).toBe(200);

    const statuses = (await readPasses(seeded.visitId))
      .map((pass) => pass.status)
      .sort();
    expect(statuses).toEqual(['revocado', 'vencido']);
    const events = await readEvents(seeded.visitId);
    expect(events.filter((event) => event.action === 'revoked')).toHaveLength(1);
  });

  it('R-ACC-08 · la portería no cancela visitas', async () => {
    const seeded = await seedVisit(['emitido']);

    const response = await cancel(seeded.visitId, PORTER_TOKEN);

    expect(response.status).toBe(403);
    expect(response.body.message).toBe('Permisos insuficientes');
    expect(await readVisit(seeded.visitId)).toEqual({
      id: seeded.visitId,
      status: 'programada',
    });
  });

  it('R-ACC-08 · un pase revocado no valida aunque esté dentro de su ventana', async () => {
    const seeded = await seedVisit(['emitido']);
    expect(
      await validate(
        { kind: 'qr', qrToken: seeded.passes[0].qrToken },
        'req-t20-before-cancel',
      ),
    ).toMatchObject({ kind: 'valid' });

    expect((await cancel(seeded.visitId)).status).toBe(200);

    expect(
      await validate(
        { kind: 'qr', qrToken: seeded.passes[0].qrToken },
        'req-t20-after-cancel',
      ),
    ).toEqual({
      kind: 'rejected',
      reason: 'revoked',
      requestId: 'req-t20-after-cancel',
    });
    expect(
      await validate(
        { kind: 'manual', manualCode: seeded.passes[0].manualCode },
        'req-t20-after-cancel-manual',
      ),
    ).toMatchObject({ kind: 'rejected', reason: 'revoked' });
  });

  it('R-ACC-08 · el administrador cancela una visita que no creó', async () => {
    const seeded = await seedVisit(['emitido']);

    const response = await cancel(seeded.visitId, ADMIN_TOKEN);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: seeded.visitId, status: 'cancelada' });
    expect((await readPasses(seeded.visitId))[0].status).toBe('revocado');
    const events = await readEvents(seeded.visitId);
    expect(
      events.filter((event) => event.action === 'cancelled'),
    ).toHaveLength(1);
    expect(events.find((event) => event.action === 'cancelled')).toMatchObject({
      actor_person_id: ids.adminPerson,
    });
  });

  it('R-ACC-08 · otro residente de la misma unidad no cancela ni altera nada', async () => {
    const seeded = await seedVisit(['emitido']);

    const response = await cancel(seeded.visitId, OTHER_RESIDENT_TOKEN);

    expect(response.status).toBe(404);
    // El 404 debe venir de la titularidad, no de una ruta inexistente.
    expect(response.body.message).not.toMatch(/^Cannot POST/);
    expect(await readVisit(seeded.visitId)).toEqual({
      id: seeded.visitId,
      status: 'programada',
    });
    expect((await readPasses(seeded.visitId))[0].status).toBe('emitido');
    expect(await readEvents(seeded.visitId)).toEqual([]);
  });

  it('R-ACC-08 · cancelar con un pase usado devuelve 409 y no cambia nada', async () => {
    const seeded = await seedVisit(['emitido', 'usado']);

    const response = await cancel(seeded.visitId);

    expect(response.status).toBe(409);
    expect(await readVisit(seeded.visitId)).toEqual({
      id: seeded.visitId,
      status: 'programada',
    });
    const passes = await readPasses(seeded.visitId);
    expect(passes.map((pass) => pass.status).sort()).toEqual([
      'emitido',
      'usado',
    ]);
    expect(await readEvents(seeded.visitId)).toEqual([]);
  });

  it('R-ACC-08 · un estado terminal no admite una segunda cancelación', async () => {
    const seeded = await seedVisit(['emitido']);
    expect((await cancel(seeded.visitId)).status).toBe(200);
    const eventsAfterFirst = await readEvents(seeded.visitId);

    const second = await cancel(seeded.visitId);

    expect(second.status).toBe(409);
    expect(await readVisit(seeded.visitId)).toEqual({
      id: seeded.visitId,
      status: 'cancelada',
    });
    expect(await readEvents(seeded.visitId)).toEqual(eventsAfterFirst);
  });

  it('P-01 · la app no revoca pases ni cancela saltando el guard de pase usado', async () => {
    const seeded = await seedVisit(['emitido', 'usado']);
    const claims = JSON.stringify({
      sub: ids.creatorAuth,
      role: 'authenticated',
      org_id: ids.org,
      app_roles: ['resident'],
    });

    await appSql.query('BEGIN');
    try {
      await appSql.query(
        `SELECT pg_catalog.set_config('request.jwt.claims', $1, true)`,
        [claims],
      );
      await expect(
        appSql.query(
          `UPDATE public.qr_passes SET status = 'revocado' WHERE id = $1`,
          [seeded.passes[0].passId],
        ),
      ).rejects.toMatchObject({ code: '42501' });
    } finally {
      await appSql.query('ROLLBACK').catch(() => undefined);
    }

    await appSql.query('BEGIN');
    try {
      await appSql.query(
        `SELECT pg_catalog.set_config('request.jwt.claims', $1, true)`,
        [claims],
      );
      await expect(
        appSql.query(
          `UPDATE public.visits SET status = 'cancelada' WHERE id = $1`,
          [seeded.visitId],
        ),
      ).rejects.toThrow(/pases usados/i);
    } finally {
      await appSql.query('ROLLBACK').catch(() => undefined);
    }

    expect((await readPasses(seeded.visitId))[0].status).toBe('emitido');
    expect(await readVisit(seeded.visitId)).toEqual({
      id: seeded.visitId,
      status: 'programada',
    });
  });

  it('T-33 · consumo primero y cancelación después: la cancelación pierde con 409', async () => {
    const seeded = await seedVisit(['emitido']);

    const consumed = await rls.run(porter, (tx) =>
      qrPasses.consume(
        tx,
        porter,
        { kind: 'qr', qrToken: seeded.passes[0].qrToken },
        declaredScope,
        'req-t33-consume-first',
      ),
    );
    expect(consumed.kind).toBe('consumed');

    const response = await cancel(seeded.visitId);

    expect(response.status).toBe(409);
    expect((await readPasses(seeded.visitId))[0].status).toBe('usado');
    expect(await readVisit(seeded.visitId)).toEqual({
      id: seeded.visitId,
      status: 'programada',
    });
  });

  it('T-33 · cancelación primero y consumo después: el consumo pierde con motivo revocado', async () => {
    const seeded = await seedVisit(['emitido']);

    expect((await cancel(seeded.visitId)).status).toBe(200);

    const consumed = await rls.run(porter, (tx) =>
      qrPasses.consume(
        tx,
        porter,
        { kind: 'qr', qrToken: seeded.passes[0].qrToken },
        declaredScope,
        'req-t33-cancel-first',
      ),
    );

    expect(consumed).toMatchObject({ kind: 'rejected', reason: 'revoked' });
    expect((await readPasses(seeded.visitId))[0].status).toBe('revocado');
  });

  it('T-33 · cancelación y consumo simultáneos: nunca quedan ambos aplicados', async () => {
    const seeded = await seedVisit(['emitido']);

    const [cancelResponse, consumed] = await Promise.all([
      cancel(seeded.visitId),
      rls.run(porter, (tx) =>
        qrPasses.consume(
          tx,
          porter,
          { kind: 'qr', qrToken: seeded.passes[0].qrToken },
          declaredScope,
          'req-t33-race',
        ),
      ),
    ]);

    const storedVisit = await readVisit(seeded.visitId);
    const storedPass = (await readPasses(seeded.visitId))[0];

    const cancelled = cancelResponse.status === 200;
    const consumedOk = consumed.kind === 'consumed';

    expect([cancelled, consumedOk].filter(Boolean)).toHaveLength(1);
    if (consumedOk) {
      expect(storedPass.status).toBe('usado');
      expect(storedVisit.status).toBe('programada');
      expect(cancelResponse.status).toBe(409);
    } else {
      expect(cancelResponse.status).toBe(200);
      expect(storedPass.status).toBe('revocado');
      expect(storedVisit.status).toBe('cancelada');
      expect(consumed).toMatchObject({ kind: 'rejected', reason: 'revoked' });
    }
  });
});

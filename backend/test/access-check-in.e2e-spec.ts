import { randomBytes, randomUUID } from 'node:crypto';

import { Logger, type INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { Client } from 'pg';
import request, { type Response } from 'supertest';
import type { App } from 'supertest/types.js';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { AppModule } from '../src/app.module.js';
import { SUPABASE_CLIENT } from '../src/config/supabase.provider.js';
import { deriveQrPassMaterial } from '../src/services/qr-passes.service.js';
import {
  createDisposableDatabase,
  dropDisposableDatabase,
  type DisposableDatabase,
} from './helpers/e2e-database.js';

// T-46/T-48 · ED-116 · R-ACC-03/R-ACC-09/R-ACC-11 (spec §5 P1-7/P2 · plan §11 ·
// tasks §11.2). Acepta solo la frontera HTTP real de AppModule + PostgreSQL
// desechable. La suite no importa DTO/servicio/modelo ni simula sus colaboradores;
// T-48 exige además el envelope ApiError con statusCode coherente.
//
// Único doble externo: SUPABASE_CLIENT.auth.getClaims, igual que en los e2e HTTP
// ED-115. AuthGuard, RolesGuard, RLS, consumo, writer y auditoría son reales.
// Los fallos posterior a consume se fuerzan solo en la BD desechable con triggers
// y funciones de test. Cada trigger avanza una secuencia propia antes de lanzar:
// nextval no se revierte, de modo que la marca demuestra que se alcanzó registro,
// transición o auditoría aunque la transacción productiva haya hecho ROLLBACK.
//
// Fixtures: mismo patrón dueño de T-31/T-32/T-44/T-45. La visita y el pase se
// derivan por INSERT admin; el guard de emisión se suspende solo dentro de la tx
// de setup. Las lecturas de verificación son admin después del COMMIT/ROLLBACK.

const TEST_SECRET = 't46-test-only-secret-no-productivo-0123456789';
const ISSUER = 'http://127.0.0.1:54321/auth/v1';
const PORTER_A_TOKEN = 't46-porter-a-token';
const PORTER_B_TOKEN = 't46-porter-b-token';
const PORTER_C_TOKEN = 't46-porter-c-token';
const RESIDENT_TOKEN = 't46-resident-token';
const HOUR_MS = 3_600_000;
const CHECK_IN_PATH = '/access-events/check-in';
const UUID_V4_SOURCE =
  '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const UUID_V4 = new RegExp(`^${UUID_V4_SOURCE}$`, 'i');
// Acepta requestId=..., requestId: ... y objetos JSON sin fijar un layout de log.
const REQUEST_ID_IN_TEXT = new RegExp(
  `requestId["']?\\s*(?::|=|\\s)\\s*["']?(${UUID_V4_SOURCE})`,
  'i',
);

const ids = {
  org: randomUUID(),
  otherOrg: randomUUID(),
  building: randomUUID(),
  otherBuilding: randomUUID(),
  foreignBuilding: randomUUID(),
  unit: randomUUID(),
  otherUnit: randomUUID(),
  otherBuildingUnit: randomUUID(),
  foreignUnit: randomUUID(),
  residentPerson: randomUUID(),
  residentAccount: randomUUID(),
  residentAuth: randomUUID(),
  foreignResidentPerson: randomUUID(),
  porterAPerson: randomUUID(),
  porterAAccount: randomUUID(),
  porterAAuth: randomUUID(),
  porterAStaff: randomUUID(),
  porterAOtherStaff: randomUUID(),
  porterAShift: randomUUID(),
  porterAOtherShift: randomUUID(),
  porterBPerson: randomUUID(),
  porterBAccount: randomUUID(),
  porterBAuth: randomUUID(),
  porterBStaff: randomUUID(),
  porterBShift: randomUUID(),
  porterCPerson: randomUUID(),
  porterCAccount: randomUUID(),
  porterCAuth: randomUUID(),
  porterCStaff: randomUUID(),
  porterCShift: randomUUID(),
  membership: randomUUID(),
  foreignMembership: randomUUID(),
};

const ownScope = { buildingId: ids.building, unitId: ids.unit };
const otherUnitScope = {
  buildingId: ids.building,
  unitId: ids.otherUnit,
};
const otherBuildingScope = {
  buildingId: ids.otherBuilding,
  unitId: ids.otherBuildingUnit,
};

interface ClaimsIdentity {
  sub: string;
  orgId: string;
  roles: Array<'porter' | 'resident'>;
}

const tokenIdentities: Record<string, ClaimsIdentity> = {
  [PORTER_A_TOKEN]: {
    sub: ids.porterAAuth,
    orgId: ids.org,
    roles: ['porter'],
  },
  [PORTER_B_TOKEN]: {
    sub: ids.porterBAuth,
    orgId: ids.org,
    roles: ['porter'],
  },
  [PORTER_C_TOKEN]: {
    sub: ids.porterCAuth,
    orgId: ids.org,
    roles: ['porter'],
  },
  [RESIDENT_TOKEN]: {
    sub: ids.residentAuth,
    orgId: ids.org,
    roles: ['resident'],
  },
};

const getClaims = vi.fn(async (token: string) => {
  const identity = tokenIdentities[token];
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

interface PassMaterial {
  passId: string;
  nonce: string;
  qrToken: string;
  manualCode: string;
  tokenHash: string;
  manualCodeHash: string;
}

interface SeededPass extends PassMaterial {
  visitId: string;
  visitorName: string;
  orgId: string;
  buildingId: string;
  unitId: string;
  status: 'emitido' | 'vencido' | 'revocado';
  visitStatus: 'programada' | 'cancelada';
}

interface WriteSnapshot {
  visits: number;
  visits_in_progress: number;
  passes: number;
  passes_used: number;
  access_events: number;
  events: number;
}

interface PassState {
  status: string;
  used_at: Date | null;
  used_by_staff_id: string | null;
  visit_status: string;
  building_id: string;
  unit_id: string;
}

interface AccessRow {
  id: string;
  org_id: string;
  building_id: string;
  unit_id: string;
  pass_id: string;
  staff_id: string;
  direction: string;
  occurred_at: Date;
  closed_at: Date | null;
}

interface EventRow {
  id: string;
  entity_type: string;
  entity_id: string;
  action: string;
  payload: Record<string, unknown>;
  actor_person_id: string | null;
  actor_kind: string;
  org_id: string;
  building_id: string | null;
  unit_id: string | null;
  occurred_at: Date;
}

type PresentationKind = 'qr' | 'manual';
type FailureKind = 'registration' | 'transition';
type FailureKindWithAudit = FailureKind | 'audit';

function material(): PassMaterial {
  const passId = randomUUID();
  const nonce = randomBytes(16).toString('base64url');
  return {
    passId,
    nonce,
    ...deriveQrPassMaterial(TEST_SECRET, passId, nonce),
  };
}

function bodyFor(
  pass: PassMaterial,
  kind: PresentationKind,
  scope: { buildingId: string; unitId: string },
): Record<string, unknown> {
  return {
    buildingId: scope.buildingId,
    unitId: scope.unitId,
    ...(kind === 'qr'
      ? { qrToken: pass.qrToken }
      : { manualCode: pass.manualCode }),
  };
}

function tamperQrToken(token: string): string {
  const parts = token.split('.');
  const signature = parts[3];
  parts[3] = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
  return parts.join('.');
}

function expectHttp(response: Response, status: number): void {
  expect(response.status).toBe(status);
  // Un 404 del mapeo not_found no debe confundirse con la ruta inexistente.
  expect(response.text).not.toContain(`Cannot POST ${CHECK_IN_PATH}`);
  if (status >= 400) {
    expect(response.body?.statusCode, response.text).toBe(status);
  }
}

function expectReason(
  response: Response,
  status: number,
  reason: string,
): void {
  expectHttp(response, status);
  expect(response.text).toContain(reason);
}

function expectNoSecretValues(
  text: string,
  ...passes: Array<PassMaterial & { visitorName?: string }>
): void {
  expect(text).not.toContain(TEST_SECRET);
  for (const pass of passes) {
    for (const secret of [
      pass.qrToken,
      pass.manualCode,
      pass.nonce,
      pass.tokenHash,
      pass.manualCodeHash,
      pass.visitorName,
    ]) {
      if (secret) {
        expect(text).not.toContain(secret);
      }
    }
  }
}

function expectNoPassFields(
  response: Response,
  allowUsedDetails = false,
  identified = false,
): void {
  const body = JSON.stringify(response.body);
  // En un rechazo identificado no se prohíben IDs que el contrato no declara
  // secretos; en irreconocibles/genéricos sí se evita todo oráculo de existencia.
  for (const field of [
    ...(!identified ? ['passId', 'visitId'] : []),
    'qrToken',
    'manualCode',
    'nonce',
    'tokenHash',
    'manualCodeHash',
    'visitorName',
  ]) {
    expect(body).not.toContain(`"${field}"`);
  }
  if (!allowUsedDetails) {
    expect(body).not.toContain('"usedAt"');
    expect(body).not.toContain('"validatedByStaffId"');
  }
}

describe('T-46 · R-ACC-11 · POST /access-events/check-in HTTP + DB', () => {
  let db: DisposableDatabase | undefined;
  let admin: Client;
  let http: INestApplication<App>;
  let moduleFixture: TestingModule | undefined;

  beforeAll(async () => {
    db = await createDisposableDatabase({ prefix: 'ediflow_t46' });
    admin = db.admin;
    await seedBaseFixtures();

    vi.stubEnv('DATABASE_URL', db.appConnectionString);
    vi.stubEnv('SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 't46-test-only-service-role');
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

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    if (http) {
      await http.close().catch(() => undefined);
    } else {
      await moduleFixture?.close().catch(() => undefined);
    }
    await dropDisposableDatabase(db);
    vi.unstubAllEnvs();
  });

  async function checkIn(
    body: object,
    token: string = PORTER_A_TOKEN,
  ): Promise<Response> {
    return request(http.getHttpServer())
      .post(CHECK_IN_PATH)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  async function readWriteSnapshot(): Promise<WriteSnapshot> {
    const result = await admin.query<WriteSnapshot>(
      `SELECT
         (SELECT count(*)::int FROM public.visits) AS visits,
         (SELECT count(*)::int FROM public.visits
           WHERE status = 'en_curso') AS visits_in_progress,
         (SELECT count(*)::int FROM public.qr_passes) AS passes,
         (SELECT count(*)::int FROM public.qr_passes
           WHERE status = 'usado' OR used_at IS NOT NULL) AS passes_used,
         (SELECT count(*)::int FROM public.access_events) AS access_events,
         (SELECT count(*)::int FROM public.events) AS events`,
    );
    const snapshot = result.rows[0];
    if (!snapshot) {
      throw new Error('No se pudo leer el snapshot de escrituras');
    }
    return snapshot;
  }

  async function expectBadRequestWithoutWrites(
    body: object,
    field: string | RegExp,
  ): Promise<Response> {
    const before = await readWriteSnapshot();
    const response = await checkIn(body);
    expectHttp(response, 400);
    expect(await readWriteSnapshot()).toEqual(before);
    expect(response.text).toMatch(
      typeof field === 'string' ? new RegExp(field) : field,
    );
    return response;
  }

  async function seedBaseFixtures(): Promise<void> {
    await admin.query('BEGIN');
    try {
      await admin.query(
        `INSERT INTO public.organizations (id, name) VALUES
         ($1, $3), ($2, $4)`,
        [
          ids.org,
          ids.otherOrg,
          `T-46 ${ids.org}`,
          `T-46 other ${ids.otherOrg}`,
        ],
      );
      await admin.query(
        `INSERT INTO public.roles (code, name, is_active) VALUES
         ('admin', 'Admin T-46', true),
         ('porter', 'Porter T-46', true),
         ('resident', 'Resident T-46', true)`,
      );
      await admin.query(
        `INSERT INTO public.buildings
         (id, org_id, name, address, is_active) VALUES
         ($1, $4, 'Edificio T-46', 'Fixture', true),
         ($2, $4, 'Otro edificio T-46', 'Fixture', true),
         ($3, $5, 'Edificio ajeno T-46', 'Fixture', true)`,
        [
          ids.building,
          ids.otherBuilding,
          ids.foreignBuilding,
          ids.org,
          ids.otherOrg,
        ],
      );
      await admin.query(
        `INSERT INTO public.units
         (id, org_id, building_id, code, is_active) VALUES
         ($1, $5, $7, 'T46-A', true),
         ($2, $5, $7, 'T46-B', true),
         ($3, $5, $8, 'T46-C', true),
         ($4, $6, $9, 'T46-X', true)`,
        [
          ids.unit,
          ids.otherUnit,
          ids.otherBuildingUnit,
          ids.foreignUnit,
          ids.org,
          ids.otherOrg,
          ids.building,
          ids.otherBuilding,
          ids.foreignBuilding,
        ],
      );
      await admin.query(
        `INSERT INTO public.people (id, org_id, full_name, is_active) VALUES
         ($1, $6, 'Residente T-46', true),
         ($2, $6, 'Porter A T-46', true),
         ($3, $6, 'Porter B T-46', true),
         ($4, $6, 'Porter C T-46', true),
         ($5, $7, 'Residente ajeno T-46', true)`,
        [
          ids.residentPerson,
          ids.porterAPerson,
          ids.porterBPerson,
          ids.porterCPerson,
          ids.foreignResidentPerson,
          ids.org,
          ids.otherOrg,
        ],
      );
      await admin.query(
        `INSERT INTO public.accounts
         (id, org_id, person_id, auth_user_id, is_active, updated_at) VALUES
         ($1, $4, $5, $6, true, now()),
         ($2, $4, $7, $8, true, now()),
         ($3, $4, $9, $10, true, now()),
         ($11, $4, $12, $13, true, now())`,
        [
          ids.porterAAccount,
          ids.porterBAccount,
          ids.porterCAccount,
          ids.org,
          ids.porterAPerson,
          ids.porterAAuth,
          ids.porterBPerson,
          ids.porterBAuth,
          ids.porterCPerson,
          ids.porterCAuth,
          ids.residentAccount,
          ids.residentPerson,
          ids.residentAuth,
        ],
      );
      await admin.query(
        `INSERT INTO public.account_roles (org_id, account_id, role_code) VALUES
         ($1, $2, 'porter'), ($1, $3, 'porter'), ($1, $4, 'porter'),
         ($1, $5, 'resident')`,
        [
          ids.org,
          ids.porterAAccount,
          ids.porterBAccount,
          ids.porterCAccount,
          ids.residentAccount,
        ],
      );
      await admin.query(
        `INSERT INTO public.staff
         (id, org_id, building_id, person_id, position, is_active) VALUES
         ($1, $5, $6, $7, 'Portería', true),
         ($2, $5, $8, $7, 'Portería', true),
         ($3, $5, $6, $9, 'Portería', true),
         ($4, $5, $6, $10, 'Portería', true)`,
        [
          ids.porterAStaff,
          ids.porterAOtherStaff,
          ids.porterBStaff,
          ids.porterCStaff,
          ids.org,
          ids.building,
          ids.porterAPerson,
          ids.otherBuilding,
          ids.porterBPerson,
          ids.porterCPerson,
        ],
      );
      await admin.query(
        `INSERT INTO public.shifts
         (id, org_id, building_id, staff_id, starts_at, ends_at) VALUES
         ($1, $5, $6, $7, now() - interval '1 hour', now() + interval '2 hours'),
         ($2, $5, $8, $9, now() - interval '1 hour', now() + interval '2 hours'),
         ($3, $5, $6, $10, now() - interval '1 hour', now() + interval '2 hours'),
         ($4, $5, $6, $11, now() - interval '3 hours', now() - interval '1 hour')`,
        [
          ids.porterAShift,
          ids.porterAOtherShift,
          ids.porterBShift,
          ids.porterCShift,
          ids.org,
          ids.building,
          ids.porterAStaff,
          ids.otherBuilding,
          ids.porterAOtherStaff,
          ids.porterBStaff,
          ids.porterCStaff,
        ],
      );
      await admin.query(
        `INSERT INTO public.unit_memberships
         (id, org_id, building_id, unit_id, person_id, role, valid_from, valid_to)
         VALUES
         ($1, $3, $4, $5, $6, 'tenant', CURRENT_DATE - 1, NULL),
         ($2, $7, $8, $9, $10, 'tenant', CURRENT_DATE - 1, NULL)`,
        [
          ids.membership,
          ids.foreignMembership,
          ids.org,
          ids.building,
          ids.unit,
          ids.residentPerson,
          ids.otherOrg,
          ids.foreignBuilding,
          ids.foreignUnit,
          ids.foreignResidentPerson,
        ],
      );
      await admin.query('COMMIT');
    } catch (error) {
      await admin.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  async function seedPass(
    options: {
      window?: 'current' | 'past' | 'future';
      status?: 'emitido' | 'vencido' | 'revocado';
      foreign?: boolean;
      visitorName?: string;
    } = {},
  ): Promise<SeededPass> {
    const pass = material();
    const visitId = randomUUID();
    const status = options.status ?? 'emitido';
    const window =
      options.window ?? (status === 'vencido' ? 'past' : 'current');
    const now = Date.now();
    const windows = {
      current: [now - 2 * HOUR_MS, now + 2 * HOUR_MS],
      past: [now - 3 * HOUR_MS, now - 2 * HOUR_MS],
      future: [now + HOUR_MS, now + 2 * HOUR_MS],
    } as const;
    const [validFrom, validTo] = windows[window].map(
      (value) => new Date(value),
    );
    const orgId = options.foreign ? ids.otherOrg : ids.org;
    const buildingId = options.foreign ? ids.foreignBuilding : ids.building;
    const unitId = options.foreign ? ids.foreignUnit : ids.unit;
    const authorId = options.foreign
      ? ids.foreignResidentPerson
      : ids.residentPerson;
    const visitStatus = status === 'revocado' ? 'cancelada' : 'programada';
    const visitorName =
      options.visitorName ?? `Visitante privado T-46 ${visitId}`;

    await admin.query('BEGIN');
    try {
      await admin.query(
        `INSERT INTO public.visits
         (id, org_id, building_id, unit_id, authorized_by_person_id,
          visitor_name, reason, valid_from, valid_to, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::visit_status)`,
        [
          visitId,
          orgId,
          buildingId,
          unitId,
          authorId,
          visitorName,
          `Fixture T-46 ${pass.passId}`,
          validFrom,
          validTo,
          visitStatus,
        ],
      );
      await admin.query(
        'ALTER TABLE public.qr_passes DISABLE TRIGGER qr_passes_issue_guard',
      );
      await admin.query(
        `INSERT INTO public.qr_passes
         (id, org_id, building_id, unit_id, visit_id, token_hash, nonce,
          manual_code_hash, valid_from, valid_to, used_at, status)
         SELECT $1, v.org_id, v.building_id, v.unit_id, v.id,
                $2, $3, $4, v.valid_from, v.valid_to, NULL,
                $6::qr_pass_status
         FROM public.visits v WHERE v.id = $5`,
        [
          pass.passId,
          pass.tokenHash,
          pass.nonce,
          pass.manualCodeHash,
          visitId,
          status,
        ],
      );
      await admin.query(
        'ALTER TABLE public.qr_passes ENABLE TRIGGER qr_passes_issue_guard',
      );
      await admin.query('COMMIT');
    } catch (error) {
      await admin.query('ROLLBACK').catch(() => undefined);
      throw error;
    }

    return {
      ...pass,
      visitId,
      visitorName,
      orgId,
      buildingId,
      unitId,
      status,
      visitStatus,
    };
  }

  async function readState(passId: string): Promise<PassState> {
    const result = await admin.query<PassState>(
      `SELECT p.status::text, p.used_at, p.used_by_staff_id,
              v.status::text AS visit_status, v.building_id, v.unit_id
       FROM public.qr_passes p
       INNER JOIN public.visits v
         ON v.org_id = p.org_id
        AND v.building_id = p.building_id
        AND v.unit_id = p.unit_id
        AND v.id = p.visit_id
       WHERE p.id = $1`,
      [passId],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error(`Fixture inexistente: ${passId}`);
    }
    return row;
  }

  async function readAccess(passId: string): Promise<AccessRow[]> {
    const result = await admin.query<AccessRow>(
      `SELECT id, org_id, building_id, unit_id, pass_id, staff_id,
              direction::text, occurred_at, closed_at
       FROM public.access_events WHERE pass_id = $1 ORDER BY occurred_at, id`,
      [passId],
    );
    return result.rows;
  }

  async function readEvents(
    passId: string,
    access?: { entityId: string; action: string },
  ): Promise<EventRow[]> {
    const result = await admin.query<EventRow>(
      `SELECT id, entity_type, entity_id, action, payload,
              actor_person_id, actor_kind, org_id, building_id, unit_id,
              occurred_at
       FROM public.events
       WHERE (entity_type = 'qr_pass' AND entity_id = $1)
          OR (
              $2::uuid IS NOT NULL
              AND entity_type = 'access'
              AND entity_id = $2
              AND action = $3
          )
       ORDER BY entity_type, action, id`,
      [passId, access?.entityId ?? null, access?.action ?? null],
    );
    return result.rows;
  }

  async function readCheckedInEntityIds(): Promise<string[]> {
    const result = await admin.query<{ entity_id: string }>(
      `SELECT entity_id FROM public.events
       WHERE entity_type = 'access' AND action = 'checked_in'
       ORDER BY entity_id`,
    );
    return result.rows.map((row) => row.entity_id);
  }

  async function expectUnchanged(pass: SeededPass): Promise<void> {
    expect(await readState(pass.passId)).toMatchObject({
      status: pass.status,
      used_at: null,
      used_by_staff_id: null,
      visit_status: pass.visitStatus,
      building_id: pass.buildingId,
      unit_id: pass.unitId,
    });
    expect(await readAccess(pass.passId)).toEqual([]);
  }

  async function expectRejectionEvent(
    pass: SeededPass,
    reason: string,
    declaredScope: { buildingId: string; unitId: string },
    actorPersonId: string = ids.porterAPerson,
  ): Promise<void> {
    const events = await readEvents(pass.passId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      entity_type: 'qr_pass',
      entity_id: pass.passId,
      action: 'rejected',
      actor_person_id: actorPersonId,
      actor_kind: 'user',
      org_id: pass.orgId,
      building_id: pass.buildingId,
      unit_id: pass.unitId,
    });
    expect(events[0]?.payload).toEqual({
      reason,
      declaredBuildingId: declaredScope.buildingId,
      declaredUnitId: declaredScope.unitId,
    });
  }

  async function expectCheckInSuccess(
    response: Response,
    pass: SeededPass,
    staffId: string,
    actorPersonId: string,
    expectedRejections = 0,
  ): Promise<AccessRow> {
    expectHttp(response, 201);
    expectNoSecretValues(response.text, pass);

    const access = await readAccess(pass.passId);
    expect(access).toHaveLength(1);
    const entry = access[0];
    if (!entry) {
      throw new Error('Check-in exitoso sin entrada persistida');
    }
    expect(entry).toMatchObject({
      org_id: pass.orgId,
      building_id: pass.buildingId,
      unit_id: pass.unitId,
      pass_id: pass.passId,
      staff_id: staffId,
      direction: 'in',
      closed_at: null,
    });
    expect(response.body).toMatchObject({
      id: entry.id,
      orgId: pass.orgId,
      buildingId: pass.buildingId,
      unitId: pass.unitId,
      passId: pass.passId,
      staffId,
      direction: 'in',
      occurredAt: entry.occurred_at.toISOString(),
      closedAt: null,
    });

    const state = await readState(pass.passId);
    expect(state).toMatchObject({
      status: 'usado',
      used_by_staff_id: staffId,
      visit_status: 'en_curso',
      building_id: pass.buildingId,
      unit_id: pass.unitId,
    });
    expect(state.used_at?.getTime()).toBe(entry.occurred_at.getTime());

    const events = await readEvents(pass.passId, {
      entityId: entry.id,
      action: 'checked_in',
    });
    expect(events).toHaveLength(2 + expectedRejections);
    expect(
      events.filter(
        (event) => event.entity_type === 'qr_pass' && event.action === 'used',
      ),
    ).toHaveLength(1);
    expect(events.filter((event) => event.action === 'rejected')).toHaveLength(
      expectedRejections,
    );
    const checkedIn = events.filter(
      (event) =>
        event.entity_type === 'access' && event.action === 'checked_in',
    );
    expect(checkedIn).toHaveLength(1);
    expect(checkedIn[0]).toMatchObject({
      entity_id: entry.id,
      actor_person_id: actorPersonId,
      actor_kind: 'user',
      org_id: pass.orgId,
      building_id: pass.buildingId,
      unit_id: pass.unitId,
    });
    expect(checkedIn[0]?.payload).toEqual({
      visitId: pass.visitId,
      passId: pass.passId,
      visitorName: pass.visitorName,
    });
    return entry;
  }

  it.each([{ kind: 'qr' as const }, { kind: 'manual' as const }])(
    'R-ACC-11 · $kind consume y persiste entrada, visita/unidad y access:checked_in',
    async ({ kind }) => {
      const pass = await seedPass();
      const response = await checkIn(bodyFor(pass, kind, ownScope));
      await expectCheckInSuccess(
        response,
        pass,
        ids.porterAStaff,
        ids.porterAPerson,
      );
      const board = await request(http.getHttpServer()).get('/porteria/board')
        .set('Authorization', `Bearer ${PORTER_A_TOKEN}`)
        .query({ buildingId: pass.buildingId });
      expect(board.status).toBe(200);
      expect(board.body.inside).toContainEqual({
        entry: response.body, visitorName: expect.any(String),
      });
      expect(JSON.stringify(board.body)).not.toContain('qrToken');
      expect(JSON.stringify(board.body)).not.toContain('manualCode');
    },
  );

  it.each([
    {
      name: 'buildingId ausente',
      body: { unitId: ids.unit, qrToken: 'x' },
      field: 'buildingId',
    },
    {
      name: 'unitId ausente',
      body: { buildingId: ids.building, qrToken: 'x' },
      field: 'unitId',
    },
    {
      name: 'buildingId no UUID',
      body: { buildingId: 'no-uuid', unitId: ids.unit, qrToken: 'x' },
      field: 'buildingId',
    },
    {
      name: 'buildingId no string',
      body: { buildingId: 123, unitId: ids.unit, qrToken: 'x' },
      field: 'buildingId',
    },
    {
      name: 'unitId no UUID',
      body: { buildingId: ids.building, unitId: 'no-uuid', qrToken: 'x' },
      field: 'unitId',
    },
    {
      name: 'unitId no string',
      body: { buildingId: ids.building, unitId: 456, qrToken: 'x' },
      field: 'unitId',
    },
    {
      name: 'sin qrToken ni manualCode',
      body: { buildingId: ids.building, unitId: ids.unit },
      field: 'qrToken|manualCode',
    },
    {
      name: 'qrToken y manualCode a la vez',
      body: {
        buildingId: ids.building,
        unitId: ids.unit,
        qrToken: 'x',
        manualCode: '123456',
      },
      field: 'qrToken|manualCode',
    },
    {
      name: 'qrToken vacío',
      body: { buildingId: ids.building, unitId: ids.unit, qrToken: '' },
      field: 'qrToken',
    },
    {
      name: 'qrToken no string',
      body: { buildingId: ids.building, unitId: ids.unit, qrToken: 123 },
      field: 'qrToken',
    },
    {
      name: 'manualCode no string',
      body: { buildingId: ids.building, unitId: ids.unit, manualCode: 123456 },
      field: 'manualCode',
    },
    {
      name: 'propiedad adicional nonce',
      body: {
        buildingId: ids.building,
        unitId: ids.unit,
        qrToken: 'x',
        nonce: 't46-extra-nonce-secret-value',
      },
      field: 'nonce',
    },
    {
      name: 'propiedad adicional staffId',
      body: {
        buildingId: ids.building,
        unitId: ids.unit,
        qrToken: 'x',
        staffId: ids.porterAStaff,
      },
      field: 'staffId',
    },
  ])(
    'R-ACC-11/P-06 · entrada inválida: $name → 400 con campo',
    async ({ body, field }) => {
      const response = await expectBadRequestWithoutWrites(body, field);
      expectNoSecretValues(response.text);
      expect(response.text).not.toContain('t46-extra-nonce-secret-value');
      expect(response.text).not.toContain(ids.porterAStaff);
    },
  );

  it.each(['12345', '1234567', '12345a', ''])(
    'R-ACC-11/P-06 · manualCode %s no de seis dígitos → 400 con manualCode',
    async (manualCode) => {
      const response = await expectBadRequestWithoutWrites(
        {
          buildingId: ids.building,
          unitId: ids.unit,
          manualCode,
        },
        'manualCode',
      );
      expectNoSecretValues(response.text);
    },
  );

  // ED-115 ya prueba AuthGuard con token rechazado en auth.e2e-spec.ts
  // («devuelve 401 cuando Auth rechaza el token»). Este caso no duplica esa
  // cobertura: verifica que LA NUEVA RUTA conserva APP_GUARD y no queda pública.
  it('R-ACC-11 · token desconocido → 401 en la frontera de esta ruta', async () => {
    const unknownToken = 't46-unknown-token';
    const response = await checkIn(
      { buildingId: ids.building, unitId: ids.unit, qrToken: 'x' },
      unknownToken,
    );
    expectHttp(response, 401);
    expect(getClaims).toHaveBeenCalledWith(unknownToken);
    expect(response.text).not.toContain(unknownToken);
    expectNoSecretValues(response.text);
  });

  // CONTROL del guard existente, no evidencia de consumo ni de dominio.
  it('CONTROL R-ACC-11 · rol no-porter → 403 por RolesGuard, sin escrituras', async () => {
    const pass = material();
    const before = await readWriteSnapshot();
    const response = await checkIn(
      bodyFor(pass, 'qr', ownScope),
      RESIDENT_TOKEN,
    );
    expectHttp(response, 403);
    expect(response.text).toContain('Permisos insuficientes');
    expect(await readWriteSnapshot()).toEqual(before);
    expectNoSecretValues(response.text, pass);
  });

  it('R-ACC-03/P-06 · QR sintácticamente malformed llega a consume → 400 sin datos', async () => {
    const qrToken = 't46-malformed-secret-token';
    const response = await expectBadRequestWithoutWrites(
      {
        buildingId: ids.building,
        unitId: ids.unit,
        qrToken,
      },
      'malformed',
    );
    expectNoPassFields(response);
    expect(response.text).not.toContain(qrToken);
  });

  it.each([{ kind: 'qr' as const }, { kind: 'manual' as const }])(
    'R-ACC-03/R-ACC-09 · $kind válido pero inexistente → 404 genérico sin oráculo',
    async ({ kind }) => {
      const missing = material();
      const response = await checkIn(bodyFor(missing, kind, ownScope));
      expectHttp(response, 404);
      expectNoPassFields(response);
      expectNoSecretValues(response.text, missing);
      const events = await admin.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM public.events WHERE entity_id = $1',
        [missing.passId],
      );
      expect(events.rows[0]?.n).toBe(0);
    },
  );

  it('R-ACC-09/P-01 · pase de otra org → 404 genérico sin existencia, datos ni evento', async () => {
    const foreign = await seedPass({ foreign: true });
    const response = await checkIn(bodyFor(foreign, 'qr', ownScope));
    expectHttp(response, 404);
    expectNoPassFields(response);
    expectNoSecretValues(response.text, foreign);
    await expectUnchanged(foreign);
    expect(await readEvents(foreign.passId)).toEqual([]);
  });

  it('R-ACC-11 · no_active_shift → 403 genérico, sin consumo ni evento', async () => {
    const pass = await seedPass();
    const response = await checkIn(
      bodyFor(pass, 'manual', ownScope),
      PORTER_C_TOKEN,
    );
    expectHttp(response, 403);
    expectNoPassFields(response);
    expectNoSecretValues(response.text, pass);
    await expectUnchanged(pass);
    expect(await readEvents(pass.passId)).toEqual([]);
  });

  it('R-ACC-03/R-ACC-09 · tampered → 409 sin datos, consumo ni evento', async () => {
    const pass = await seedPass();
    const tampered = tamperQrToken(pass.qrToken);
    const response = await checkIn({
      buildingId: ids.building,
      unitId: ids.unit,
      qrToken: tampered,
    });
    expectReason(response, 409, 'tampered');
    expectNoPassFields(response);
    expectNoSecretValues(response.text, pass);
    expect(response.text).not.toContain(tampered);
    await expectUnchanged(pass);
    expect(await readEvents(pass.passId)).toEqual([]);
  });

  it.each([
    {
      reason: 'building_mismatch',
      kind: 'qr' as const,
      scope: otherBuildingScope,
      window: 'current' as const,
      status: 'emitido' as const,
    },
    {
      reason: 'unit_mismatch',
      kind: 'manual' as const,
      scope: otherUnitScope,
      window: 'current' as const,
      status: 'emitido' as const,
    },
    {
      reason: 'expired',
      kind: 'qr' as const,
      scope: ownScope,
      window: 'past' as const,
      status: 'vencido' as const,
    },
    {
      reason: 'not_yet_valid',
      kind: 'manual' as const,
      scope: ownScope,
      window: 'future' as const,
      status: 'emitido' as const,
    },
    {
      reason: 'revoked',
      kind: 'qr' as const,
      scope: ownScope,
      window: 'current' as const,
      status: 'revocado' as const,
    },
  ])(
    'R-ACC-09/R-ACC-11 · $reason → 409 con motivo y rechazo COMMIT en la única tx',
    async ({ reason, kind, scope, window, status }) => {
      const pass = await seedPass({ window, status });
      const response = await checkIn(bodyFor(pass, kind, scope));
      expectReason(response, 409, reason);
      expectNoPassFields(response, false, true);
      expectNoSecretValues(response.text, pass);
      await expectUnchanged(pass);
      // Si el controller lanzara el error dentro de run, este evento haría
      // ROLLBACK. Debe existir después del 409: el rechazo retornó normal.
      await expectRejectionEvent(pass, reason, scope);
    },
  );

  it('R-ACC-03/R-ACC-11 · used con scope autorizado informa usedAt/validador sin duplicar el hecho', async () => {
    const pass = await seedPass();
    const first = await checkIn(bodyFor(pass, 'qr', ownScope));
    const entry = await expectCheckInSuccess(
      first,
      pass,
      ids.porterAStaff,
      ids.porterAPerson,
    );

    const second = await checkIn(
      bodyFor(pass, 'manual', ownScope),
      PORTER_B_TOKEN,
    );
    expectReason(second, 409, 'used');
    expect(second.body).toMatchObject({
      validatedByStaffId: ids.porterAStaff,
    });
    expect(Date.parse(second.body.usedAt)).toBe(entry.occurred_at.getTime());
    expectNoPassFields(second, true, true);
    expectNoSecretValues(second.text, pass);

    expect(await readAccess(pass.passId)).toHaveLength(1);
    const events = await readEvents(pass.passId, {
      entityId: entry.id,
      action: 'checked_in',
    });
    expect(events).toHaveLength(3);
    expect(
      events.filter(
        (event) =>
          event.entity_type === 'access' && event.action === 'checked_in',
      ),
    ).toHaveLength(1);
    const rejection = events.find((event) => event.action === 'rejected');
    expect(rejection).toMatchObject({
      entity_type: 'qr_pass',
      actor_person_id: ids.porterBPerson,
      building_id: ids.building,
      unit_id: ids.unit,
    });
    expect(rejection?.payload).toEqual({
      reason: 'used',
      declaredBuildingId: ids.building,
      declaredUnitId: ids.unit,
    });
  });

  it('R-ACC-03/R-ACC-11 · used sin scope autorizado → 403 y oculta usedAt/validador', async () => {
    const pass = await seedPass();
    const first = await checkIn(bodyFor(pass, 'qr', ownScope));
    const entry = await expectCheckInSuccess(
      first,
      pass,
      ids.porterAStaff,
      ids.porterAPerson,
    );

    const second = await checkIn(
      bodyFor(pass, 'manual', ownScope),
      PORTER_C_TOKEN,
    );
    expectHttp(second, 403);
    expectNoPassFields(second);
    expectNoSecretValues(second.text, pass);
    expect(second.text).not.toContain(ids.porterAStaff);
    expect(second.text).not.toContain(entry.occurred_at.toISOString());
    expect(await readAccess(pass.passId)).toHaveLength(1);
    expect(
      await readEvents(pass.passId, {
        entityId: entry.id,
        action: 'checked_in',
      }),
    ).toHaveLength(2);
  });

  async function countVisitLockWaiters(visitId: string): Promise<number> {
    const result = await admin.query<{ n: number }>(
      `WITH key AS (
         SELECT pg_catalog.hashtextextended(
           $1::text || ':' || $2::text, 0
         ) AS value
       )
       SELECT count(DISTINCT l.pid)::int AS n
       FROM pg_catalog.pg_locks l
       CROSS JOIN key
       WHERE l.locktype = 'advisory'
         AND l.granted = false
         AND l.database = (
           SELECT oid FROM pg_catalog.pg_database
           WHERE datname = current_database()
         )
         AND l.classid = ((key.value >> 32) & 4294967295)::oid
         AND l.objid = (key.value & 4294967295)::oid`,
      [ids.org, visitId],
    );
    const count = result.rows[0]?.n;
    if (count === undefined) {
      throw new Error('pg_locks no devolvió el conteo de la barrera');
    }
    return count;
  }

  async function observeVisitLockBarrier(
    visitId: string,
    settled: () => boolean,
  ): Promise<number> {
    const deadline = Date.now() + 10_000;
    let maxWaiters = 0;
    while (Date.now() < deadline) {
      maxWaiters = Math.max(maxWaiters, await countVisitLockWaiters(visitId));
      if (maxWaiters >= 2 || settled()) {
        return maxWaiters;
      }
      // Solo cede el event loop entre observaciones; no hay sleeps.
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    return maxWaiters;
  }

  async function runConcurrentCheckInWithBarrier(
    pass: SeededPass,
  ): Promise<{ responses: Response[]; maxWaiters: number }> {
    const disposableUrl = db?.disposableUrl;
    if (!disposableUrl) {
      throw new Error('La base desechable no está disponible para la barrera');
    }
    const lockClient = new Client({ connectionString: disposableUrl });
    await lockClient.connect();
    let inTransaction = false;
    let observed: Array<
      Promise<{ ok: true; response: Response } | { ok: false; error: unknown }>
    > = [];

    try {
      await lockClient.query('BEGIN');
      inTransaction = true;
      // Misma clave que lock_qr_visit; admin solo la retiene como barrera.
      await lockClient.query(
        `SELECT pg_catalog.pg_advisory_xact_lock(
           pg_catalog.hashtextextended($1::text || ':' || $2::text, 0)
         )`,
        [ids.org, pass.visitId],
      );

      let settledCount = 0;
      observed = [
        checkIn(bodyFor(pass, 'qr', ownScope), PORTER_A_TOKEN),
        checkIn(bodyFor(pass, 'manual', ownScope), PORTER_B_TOKEN),
      ].map((pending) =>
        pending
          .then(
            (response) => ({ ok: true as const, response }),
            (error: unknown) => ({ ok: false as const, error }),
          )
          .then((outcome) => {
            settledCount += 1;
            return outcome;
          }),
      );

      // Con dominio real, ambos deben esperar la misma clave antes de que
      // cualquiera consuma. Si ambas respuestas terminan antes, se libera la
      // barrera para evaluar el fallo de comportamiento sin timeout.
      const maxWaiters = await observeVisitLockBarrier(
        pass.visitId,
        () => settledCount === 2,
      );
      await lockClient.query('COMMIT');
      inTransaction = false;

      const outcomes = await Promise.all(observed);
      const responses = outcomes.map((outcome) => {
        if (!outcome.ok) {
          throw outcome.error;
        }
        return outcome.response;
      });
      return { responses, maxWaiters };
    } finally {
      if (inTransaction) {
        await lockClient.query('ROLLBACK').catch(() => undefined);
      }
      await Promise.allSettled(observed);
      await lockClient.end().catch(() => undefined);
    }
  }

  it('R-ACC-03/R-ACC-11/O-1 · doble check-in QR+manual concurrente: un ganador y UN hecho/checked_in', async () => {
    const pass = await seedPass();
    const { responses, maxWaiters } =
      await runConcurrentCheckInWithBarrier(pass);
    // Primero el comportamiento HTTP; con dominio real, dos PIDs prueban
    // solapamiento en la misma clave de lock.
    expect(
      responses.map((response) => response.status).sort((a, b) => a - b),
    ).toEqual([201, 409]);
    expect(maxWaiters).toBe(2);
    const winnerIndex = responses.findIndex(
      (response) => response.status === 201,
    );
    if (winnerIndex < 0) {
      throw new Error('La carrera no tuvo ganador HTTP 201');
    }
    const winner = responses[winnerIndex];
    const loser = responses[winnerIndex === 0 ? 1 : 0];
    if (!winner || !loser) {
      throw new Error('La carrera no devolvió dos respuestas');
    }
    const winnerStaff = winnerIndex === 0 ? ids.porterAStaff : ids.porterBStaff;
    const winnerPerson =
      winnerIndex === 0 ? ids.porterAPerson : ids.porterBPerson;
    const loserPerson =
      winnerIndex === 0 ? ids.porterBPerson : ids.porterAPerson;

    const entry = await expectCheckInSuccess(
      winner,
      pass,
      winnerStaff,
      winnerPerson,
      1,
    );
    expectReason(loser, 409, 'used');
    expect(loser.body).toMatchObject({ validatedByStaffId: winnerStaff });
    expect(Date.parse(loser.body.usedAt)).toBe(entry.occurred_at.getTime());
    expectNoPassFields(loser, true, true);
    expectNoSecretValues(loser.text, pass);

    expect(await readAccess(pass.passId)).toHaveLength(1);
    const events = await readEvents(pass.passId, {
      entityId: entry.id,
      action: 'checked_in',
    });
    expect(
      events.filter(
        (event) =>
          event.entity_type === 'access' && event.action === 'checked_in',
      ),
    ).toHaveLength(1);
    expect(
      events.filter(
        (event) => event.entity_type === 'qr_pass' && event.action === 'used',
      ),
    ).toHaveLength(1);
    const rejection = events.find((event) => event.action === 'rejected');
    expect(rejection).toMatchObject({ actor_person_id: loserPerson });
  }, 30_000);

  const failureConfig = {
    registration: {
      sequence: 't46_registration_marker',
      functionName: 't46_fail_registration',
      triggerName: 't46_fail_registration_trigger',
      table: 'public.access_events',
      functionSql: `
        CREATE FUNCTION public.t46_fail_registration() RETURNS trigger
        LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public
        AS $test$
        BEGIN
          IF NEW.direction = 'in' THEN
            PERFORM pg_catalog.nextval('public.t46_registration_marker');
            RAISE EXCEPTION 'T-46 forced registration failure' USING ERRCODE = 'P0001';
          END IF;
          RETURN NEW;
        END;
        $test$`,
      triggerSql: `
        CREATE TRIGGER t46_fail_registration_trigger
        BEFORE INSERT ON public.access_events
        FOR EACH ROW EXECUTE FUNCTION public.t46_fail_registration()`,
    },
    transition: {
      sequence: 't46_transition_marker',
      functionName: 't46_fail_transition',
      triggerName: 't46_fail_transition_trigger',
      table: 'public.visits',
      functionSql: `
        CREATE FUNCTION public.t46_fail_transition() RETURNS trigger
        LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public
        AS $test$
        BEGIN
          IF OLD.status = 'programada' AND NEW.status = 'en_curso' THEN
            PERFORM pg_catalog.nextval('public.t46_transition_marker');
            RAISE EXCEPTION 'T-46 forced transition failure' USING ERRCODE = 'P0001';
          END IF;
          RETURN NEW;
        END;
        $test$`,
      triggerSql: `
        CREATE TRIGGER t46_fail_transition_trigger
        BEFORE UPDATE OF status ON public.visits
        FOR EACH ROW EXECUTE FUNCTION public.t46_fail_transition()`,
    },
    audit: {
      sequence: 't46_audit_marker',
      functionName: 't46_fail_audit',
      triggerName: 't46_fail_audit_trigger',
      table: 'public.events',
      functionSql: `
        CREATE FUNCTION public.t46_fail_audit() RETURNS trigger
        LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public
        AS $test$
        BEGIN
          IF NEW.entity_type = 'access' AND NEW.action = 'checked_in' THEN
            PERFORM pg_catalog.nextval('public.t46_audit_marker');
            RAISE EXCEPTION 'T-46 forced audit failure' USING ERRCODE = 'P0001';
          END IF;
          RETURN NEW;
        END;
        $test$`,
      triggerSql: `
        CREATE TRIGGER t46_fail_audit_trigger
        BEFORE INSERT ON public.events
        FOR EACH ROW EXECUTE FUNCTION public.t46_fail_audit()`,
    },
  } as const;

  async function checkInWithForcedFailure(
    kind: FailureKindWithAudit,
    pass: SeededPass,
  ): Promise<{
    response: Response;
    marker: { last_value: number; is_called: boolean };
  }> {
    const config = failureConfig[kind];
    await admin.query('BEGIN');
    try {
      await admin.query(`CREATE SEQUENCE public.${config.sequence}`);
      await admin.query(
        `GRANT USAGE ON SEQUENCE public.${config.sequence} TO PUBLIC`,
      );
      await admin.query(config.functionSql);
      await admin.query(config.triggerSql);
      await admin.query('COMMIT');
    } catch (error) {
      await admin.query('ROLLBACK').catch(() => undefined);
      throw error;
    }

    try {
      const response = await checkIn(bodyFor(pass, 'qr', ownScope));
      const marker = await admin.query<{
        last_value: number;
        is_called: boolean;
      }>(
        `SELECT last_value::int AS last_value, is_called
         FROM public.${config.sequence}`,
      );
      const row = marker.rows[0];
      if (!row) {
        throw new Error('La secuencia de test no devolvió su marca');
      }
      return { response, marker: row };
    } finally {
      await admin.query(
        `DROP TRIGGER IF EXISTS ${config.triggerName} ON ${config.table}`,
      );
      await admin.query(
        `DROP FUNCTION IF EXISTS public.${config.functionName}()`,
      );
      await admin.query(`DROP SEQUENCE IF EXISTS public.${config.sequence}`);
    }
  }

  it.each([
    { kind: 'registration' as const },
    { kind: 'transition' as const },
    { kind: 'audit' as const },
  ])(
    'R-ACC-09/R-ACC-11 · fallo forzado en $kind propaga 500 y revierte también el consumo',
    async ({ kind }) => {
      const pass = await seedPass();
      const checkedInBefore = await readCheckedInEntityIds();
      const { response, marker } = await checkInWithForcedFailure(kind, pass);

      expectHttp(response, 500);
      expect(response.text).not.toMatch(
        /malformed|not_found|no_active_shift|tampered|building_mismatch|unit_mismatch|expired|not_yet_valid|used|revoked|checked_in/,
      );
      expect(response.text).not.toContain('T-46 forced');
      expectNoPassFields(response);
      expectNoSecretValues(response.text, pass);
      // La marca no transaccional prueba que se llegó al punto forzado; los
      // datos siguientes prueban que todo lo anterior fue revertido.
      expect(marker).toEqual({ last_value: 1, is_called: true });
      expect(await readState(pass.passId)).toMatchObject({
        status: 'emitido',
        used_at: null,
        used_by_staff_id: null,
        visit_status: 'programada',
      });
      expect(await readAccess(pass.passId)).toEqual([]);
      expect(await readEvents(pass.passId)).toEqual([]);
      // Detecta incluso un evento huérfano cuyo INSERT de access hizo ROLLBACK:
      // se comparan entity_id/acción, sin depender del payload derivado.
      expect(await readCheckedInEntityIds()).toEqual(checkedInBefore);
    },
    30_000,
  );

  it('R-ACC-09/P-05 · requestId randomUUID único y logs sin token/código/nonce/hashes/PII', async () => {
    const pass = await seedPass();
    const missing = material();
    const logSpies = (
      ['log', 'warn', 'error', 'debug', 'verbose', 'fatal'] as const
    ).map((method) =>
      vi.spyOn(Logger.prototype, method).mockImplementation(() => undefined),
    );

    const tampered = await checkIn({
      buildingId: ids.building,
      unitId: ids.unit,
      qrToken: tamperQrToken(pass.qrToken),
    });
    const notFound = await checkIn(bodyFor(missing, 'manual', ownScope));
    const identified = await checkIn(bodyFor(pass, 'qr', otherUnitScope));
    expectReason(tampered, 409, 'tampered');
    expectHttp(notFound, 404);
    expectReason(identified, 409, 'unit_mismatch');
    const successPass = await seedPass();
    const success = await checkIn(bodyFor(successPass, 'manual', ownScope));
    await expectCheckInSuccess(
      success,
      successPass,
      ids.porterAStaff,
      ids.porterAPerson,
    );

    const entries = logSpies.flatMap((spy) =>
      spy.mock.calls.map((args) => args.map(String).join(' ')),
    );
    const logged = entries.join('\n');
    const hasCategory = (entry: string, category: string): boolean =>
      new RegExp(`(^|[^a-z0-9_])${category}([^a-z0-9_]|$)`, 'i').test(entry);
    const tamperedEntry = entries.find((entry) =>
      hasCategory(entry, 'tampered'),
    );
    const notFoundEntry = entries.find((entry) =>
      hasCategory(entry, 'not_found'),
    );
    expect(tamperedEntry).toBeDefined();
    expect(notFoundEntry).toBeDefined();
    const firstRequestId = REQUEST_ID_IN_TEXT.exec(tamperedEntry ?? '')?.[1];
    const secondRequestId = REQUEST_ID_IN_TEXT.exec(notFoundEntry ?? '')?.[1];
    expect(firstRequestId).toBeDefined();
    expect(secondRequestId).toBeDefined();
    expect(firstRequestId).toMatch(UUID_V4);
    expect(secondRequestId).toMatch(UUID_V4);
    expect(firstRequestId).not.toBe(secondRequestId);
    expectNoSecretValues(logged, pass, missing, successPass);
    expectNoSecretValues(tampered.text, pass);
    expectNoSecretValues(notFound.text, missing);
    expectNoSecretValues(identified.text, pass);
    expectNoSecretValues(success.text, successPass);
  });
});

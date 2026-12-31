import { randomBytes, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { createConnection } from 'node:net';

import { type INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { Client } from 'pg';
import request, { type Response } from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { SUPABASE_CLIENT } from '../src/config/supabase.provider.js';
import type {
  CanonicalRecurrence,
  VisitCreatedItem,
} from '../src/models/visit-created.dto.js';
import { deriveQrPassMaterial } from '../src/services/qr-passes.service.js';
import {
  createDisposableDatabase,
  dropDisposableDatabase,
  type DisposableDatabase,
} from './helpers/e2e-database.js';

// T-47/T-48 · ED-116 · R-ACC-12 (spec §5 P1-7 y §7-8/9 · plan §11 · tasks §11.2).
// Composición final: close → lectura entry/exit → access:checked_out → 200, todo
// en la misma RlsContextService.run y con rollback de auditoría. T-48 exige
// ApiError y distingue el rechazo de framing de Node anterior al controller.
// El ID tardío sembrado no certifica ED-110. AppModule, guards, RLS, writer y
// auditoría son reales; único doble: auth.getClaims.

const TEST_SECRET = 't47-test-only-secret-no-productivo-0123456789';
const ISSUER = 'http://127.0.0.1:54321/auth/v1';
const PORTER_TOKEN = 't47-porter-token';
const PORTER_B_TOKEN = 't47-porter-b-token';
const PORTER_C_TOKEN = 't47-porter-c-token';
const RESIDENT_TOKEN = 't47-resident-token';
const CHECK_IN_PATH = '/access-events/check-in';
const HOUR_MS = 3_600_000;

const ids = {
  org: randomUUID(),
  otherOrg: randomUUID(),
  building: randomUUID(),
  otherBuilding: randomUUID(),
  foreignBuilding: randomUUID(),
  unit: randomUUID(),
  otherUnit: randomUUID(),
  foreignUnit: randomUUID(),
  residentPerson: randomUUID(),
  residentAccount: randomUUID(),
  residentAuth: randomUUID(),
  lateResidentPerson: randomUUID(),
  foreignResidentPerson: randomUUID(),
  foreignPorterPerson: randomUUID(),
  porterPerson: randomUUID(),
  porterAccount: randomUUID(),
  porterAuth: randomUUID(),
  porterStaff: randomUUID(),
  porterShift: randomUUID(),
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
  otherBuildingStaff: randomUUID(),
  foreignStaff: randomUUID(),
  membership: randomUUID(),
  otherMembership: randomUUID(),
  lateMembership: randomUUID(),
  foreignMembership: randomUUID(),
};

interface RawHttpResponse {
  status: number;
  body: string;
  raw: string;
}

type ScopeName = 'own' | 'otherBuilding' | 'foreignOrg';

interface FixtureScope {
  orgId: string;
  buildingId: string;
  unitId: string;
  authorPersonId: string;
  staffId: string;
}

interface PassFixture extends FixtureScope {
  passId: string;
  visitId: string;
  qrToken: string;
  visitorName: string;
  validFrom: Date;
  validTo: Date;
}

interface OpenEntryFixture extends PassFixture {
  entryId: string;
  entryStaffId: string;
}

interface ClosedCycleFixture extends OpenEntryFixture {
  exitId: string;
}

interface SeedPassOptions {
  scope?: ScopeName;
  window?: 'current' | 'outside';
  visitStatus?: 'programada' | 'en_curso' | 'finalizada';
  passStatus?: 'emitido' | 'usado';
  authorPersonId?: string;
  visitorName?: string;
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

interface AuditEventRow {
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
}

interface DomainSnapshot {
  accessEvents: AccessRow[];
  events: AuditEventRow[];
  visits: Array<{ id: string; status: string }>;
  passes: Array<{
    id: string;
    status: string;
    used_at: Date | null;
    used_by_staff_id: string | null;
  }>;
}

interface ClaimsIdentity {
  sub: string;
  roles: Array<'porter' | 'resident'>;
}

const tokenIdentities: Record<string, ClaimsIdentity> = {
  [PORTER_TOKEN]: { sub: ids.porterAuth, roles: ['porter'] },
  [PORTER_B_TOKEN]: { sub: ids.porterBAuth, roles: ['porter'] },
  [PORTER_C_TOKEN]: { sub: ids.porterCAuth, roles: ['porter'] },
  [RESIDENT_TOKEN]: { sub: ids.residentAuth, roles: ['resident'] },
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
        // 2100-01-01T00:00:00Z: vencimiento fijo, independiente del reloj.
        exp: 4_102_444_800,
        org_id: ids.org,
        app_roles: identity.roles,
      },
    },
    error: null,
  };
});

function expectStatus(response: Response, status: number): void {
  // El texto hace visible la causa HTTP en los rojos de aceptación.
  expect(response.status, response.text).toBe(status);
  if (status >= 400) {
    expect(response.body?.statusCode, response.text).toBe(status);
  }
}

function expectRawStatus(response: RawHttpResponse, status: number): void {
  expect(response.status, response.raw).toBe(status);
  if (status >= 400) {
    let body: { statusCode?: number } | undefined;
    try {
      body = JSON.parse(response.body) as { statusCode?: number };
    } catch {
      body = undefined;
    }
    expect(body?.statusCode, response.raw).toBe(status);
  }
}

function expectPlatformReject(response: RawHttpResponse): void {
  // Node rechaza CL duplicado/CL+TE antes del controller: 400, Connection: close
  // y cuerpo vacío. ApiError application/json no aplica a este transporte.
  expect(response.status, response.raw).toBe(400);
  expect(response.raw).toMatch(/^Connection:[ \t]*close[ \t]*\r?$/im);
  expect(response.body, response.raw).toBe('');
}

function mentionsField(value: unknown, field: 'id' | 'body'): boolean {
  if (typeof value === 'string') {
    return new RegExp(`\\b${field}\\b`, 'i').test(value);
  }
  if (Array.isArray(value)) {
    return value.some((item) => mentionsField(item, field));
  }
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).some(
      ([key, nested]) =>
        key.toLowerCase() === field || mentionsField(nested, field),
    );
  }
  return false;
}

function expectErrorField(response: Response, field: 'id' | 'body'): void {
  // Acepta un campo estructurado o un mensaje legible, sin fijar un layout.
  expect(mentionsField(response.body, field), response.text).toBe(true);
}

describe('T-47 · R-ACC-12 · POST /access-events/{id}/check-out · HTTP + DB', () => {
  let db: DisposableDatabase | undefined;
  let admin: Client;
  let http: INestApplication<App>;
  let port: number;
  let moduleFixture: TestingModule | undefined;

  beforeAll(async () => {
    db = await createDisposableDatabase({ prefix: 'ediflow_t47' });
    admin = db.admin;
    await seedBaseFixtures();

    vi.stubEnv('DATABASE_URL', db.appConnectionString);
    vi.stubEnv('SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 't47-test-only-service-role');
    vi.stubEnv('QR_SECRET', TEST_SECRET);
    vi.stubEnv('SUPABASE_JWT_ISSUER', ISSUER);

    moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(SUPABASE_CLIENT)
      .useValue({ auth: { getClaims } })
      .compile();

    http = moduleFixture.createNestApplication();
    await http.listen(0, '127.0.0.1');
    // Nest Express entrega http.Server; App también admite listeners en su tipo.
    const server = http.getHttpServer() as Server;
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('La app real no expone un puerto TCP para las sondas');
    }
    port = address.port;
  }, 180_000);

  afterAll(async () => {
    if (http) {
      await http.close().catch(() => undefined);
    } else {
      await moduleFixture?.close().catch(() => undefined);
    }
    await dropDisposableDatabase(db);
    vi.unstubAllEnvs();
  });

  async function rawPost(
    path: string,
    headers: string[],
    wireBody = '',
  ): Promise<RawHttpResponse> {
    return new Promise((resolve, reject) => {
      const socket = createConnection({ host: '127.0.0.1', port });
      let raw = '';
      socket.setEncoding('utf8');
      socket.setTimeout(10_000, () => {
        socket.destroy(new Error('Timeout en sonda HTTP cruda'));
      });
      socket.on('connect', () => {
        const head = [
          `POST ${path} HTTP/1.1`,
          'Host: 127.0.0.1',
          `Authorization: Bearer ${PORTER_TOKEN}`,
          'Connection: close',
          ...headers,
          '',
          '',
        ].join('\r\n');
        socket.write(head);
        if (wireBody) {
          socket.write(wireBody);
        }
        // Connection: close hace que el servidor cierre tras responder; no
        // enviamos FIN antes de que terminen guards y transacción.
      });
      socket.on('data', (chunk: string) => {
        raw += chunk;
      });
      socket.on('end', () => {
        const statusLine = /^HTTP\/1\.1 (\d{3})/.exec(raw);
        if (!statusLine) {
          reject(new Error(`Respuesta HTTP cruda inválida: ${raw}`));
          return;
        }
        const headerEnd = raw.indexOf('\r\n\r\n');
        resolve({
          status: Number(statusLine[1]),
          body: headerEnd < 0 ? '' : raw.slice(headerEnd + 4),
          raw,
        });
      });
      socket.on('error', reject);
    });
  }

  async function seedBaseFixtures(): Promise<void> {
    await admin.query(
      `INSERT INTO public.organizations (id, name) VALUES
       ($1, $3), ($2, $4)`,
      [ids.org, ids.otherOrg, `T-47 ${ids.org}`, `T-47 other ${ids.otherOrg}`],
    );
    await admin.query(
      `INSERT INTO public.roles (code, name, is_active) VALUES
       ('admin', 'Admin T-47', true),
       ('porter', 'Porter T-47', true),
       ('resident', 'Resident T-47', true)`,
    );
    await admin.query(
      `INSERT INTO public.buildings
       (id, org_id, name, address, is_active) VALUES
       ($1, $4, 'Edificio T-47', 'Fixture', true),
       ($2, $4, 'Otro edificio T-47', 'Fixture', true),
       ($3, $5, 'Edificio ajeno T-47', 'Fixture', true)`,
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
       ($1, $4, $6, 'T47-A', true),
       ($2, $4, $7, 'T47-B', true),
       ($3, $5, $8, 'T47-X', true)`,
      [
        ids.unit,
        ids.otherUnit,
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
       ($1, $8, 'Residente T-47', true),
       ($2, $8, 'Residente tardío T-47', true),
       ($3, $9, 'Residente ajeno T-47', true),
       ($4, $8, 'Porter A T-47', true),
       ($5, $8, 'Porter B T-47', true),
       ($6, $8, 'Porter C T-47', true),
       ($7, $9, 'Porter ajeno T-47', true)`,
      [
        ids.residentPerson,
        ids.lateResidentPerson,
        ids.foreignResidentPerson,
        ids.porterPerson,
        ids.porterBPerson,
        ids.porterCPerson,
        ids.foreignPorterPerson,
        ids.org,
        ids.otherOrg,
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
        ids.residentAccount,
        ids.porterAccount,
        ids.porterBAccount,
        ids.porterCAccount,
        ids.org,
        ids.residentPerson,
        ids.residentAuth,
        ids.porterPerson,
        ids.porterAuth,
        ids.porterBPerson,
        ids.porterBAuth,
        ids.porterCPerson,
        ids.porterCAuth,
      ],
    );
    await admin.query(
      `INSERT INTO public.account_roles (org_id, account_id, role_code) VALUES
       ($1, $2, 'resident'), ($1, $3, 'porter'),
       ($1, $4, 'porter'), ($1, $5, 'porter')`,
      [
        ids.org,
        ids.residentAccount,
        ids.porterAccount,
        ids.porterBAccount,
        ids.porterCAccount,
      ],
    );
    await admin.query(
      `INSERT INTO public.staff
       (id, org_id, building_id, person_id, position, is_active) VALUES
       ($1, $6, $7, $8, 'Portería', true),
       ($2, $6, $7, $9, 'Portería', true),
       ($3, $6, $7, $10, 'Portería', true),
       ($4, $6, $11, $9, 'Portería', true),
       ($5, $12, $13, $14, 'Portería', true)`,
      [
        ids.porterStaff,
        ids.porterBStaff,
        ids.porterCStaff,
        ids.otherBuildingStaff,
        ids.foreignStaff,
        ids.org,
        ids.building,
        ids.porterPerson,
        ids.porterBPerson,
        ids.porterCPerson,
        ids.otherBuilding,
        ids.otherOrg,
        ids.foreignBuilding,
        ids.foreignPorterPerson,
      ],
    );
    await admin.query(
      `INSERT INTO public.shifts
       (id, org_id, building_id, staff_id, starts_at, ends_at) VALUES
       ($1, $4, $5, $6, now() - interval '1 hour', now() + interval '2 hours'),
       ($2, $4, $5, $7, now() - interval '1 hour', now() + interval '2 hours'),
       ($3, $4, $5, $8, now() - interval '3 hours', now() - interval '1 hour')`,
      [
        ids.porterShift,
        ids.porterBShift,
        ids.porterCShift,
        ids.org,
        ids.building,
        ids.porterStaff,
        ids.porterBStaff,
        ids.porterCStaff,
      ],
    );
    await admin.query(
      `INSERT INTO public.unit_memberships
       (id, org_id, building_id, unit_id, person_id, role, valid_from, valid_to)
       VALUES
       ($1, $5, $6, $7, $8, 'tenant', CURRENT_DATE - 1, NULL),
       ($2, $5, $9, $10, $8, 'tenant', CURRENT_DATE - 1, NULL),
       ($3, $5, $6, $7, $11, 'tenant', CURRENT_DATE - 10, CURRENT_DATE - 1),
       ($4, $12, $13, $14, $15, 'tenant', CURRENT_DATE - 1, NULL)`,
      [
        ids.membership,
        ids.otherMembership,
        ids.lateMembership,
        ids.foreignMembership,
        ids.org,
        ids.building,
        ids.unit,
        ids.residentPerson,
        ids.otherBuilding,
        ids.otherUnit,
        ids.lateResidentPerson,
        ids.otherOrg,
        ids.foreignBuilding,
        ids.foreignUnit,
        ids.foreignResidentPerson,
      ],
    );
  }

  function scopeFor(scope: ScopeName): FixtureScope {
    const scopes: Record<ScopeName, FixtureScope> = {
      own: {
        orgId: ids.org,
        buildingId: ids.building,
        unitId: ids.unit,
        authorPersonId: ids.residentPerson,
        staffId: ids.porterStaff,
      },
      otherBuilding: {
        orgId: ids.org,
        buildingId: ids.otherBuilding,
        unitId: ids.otherUnit,
        authorPersonId: ids.residentPerson,
        staffId: ids.otherBuildingStaff,
      },
      foreignOrg: {
        orgId: ids.otherOrg,
        buildingId: ids.foreignBuilding,
        unitId: ids.foreignUnit,
        authorPersonId: ids.foreignResidentPerson,
        staffId: ids.foreignStaff,
      },
    };
    return scopes[scope];
  }

  function windowIso(kind: 'current' | 'outside'): {
    from: Date;
    to: Date;
  } {
    const now = Date.now();
    return kind === 'outside'
      ? {
          from: new Date(now - 50 * HOUR_MS),
          to: new Date(now - 46 * HOUR_MS),
        }
      : {
          from: new Date(now - 2 * HOUR_MS),
          to: new Date(now + 2 * HOUR_MS),
        };
  }

  async function seedPass(options: SeedPassOptions = {}): Promise<PassFixture> {
    const scope = scopeFor(options.scope ?? 'own');
    const window = windowIso(options.window ?? 'current');
    const passId = randomUUID();
    const visitId = randomUUID();
    const nonce = randomBytes(16).toString('base64url');
    const material = deriveQrPassMaterial(TEST_SECRET, passId, nonce);
    const visitorName =
      options.visitorName ?? `Visitante privado T-47 ${visitId}`;
    const authorPersonId = options.authorPersonId ?? scope.authorPersonId;
    const visitStatus = options.visitStatus ?? 'programada';
    const passStatus = options.passStatus ?? 'emitido';
    const usedAt = passStatus === 'usado' ? window.from : null;
    const usedByStaffId = passStatus === 'usado' ? scope.staffId : null;

    await admin.query('BEGIN');
    try {
      await admin.query(
        `INSERT INTO public.visits
         (id, org_id, building_id, unit_id, authorized_by_person_id,
          visitor_name, reason, valid_from, valid_to, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::visit_status)`,
        [
          visitId,
          scope.orgId,
          scope.buildingId,
          scope.unitId,
          authorPersonId,
          visitorName,
          `Fixture T-47 ${passId}`,
          window.from,
          window.to,
          visitStatus,
        ],
      );
      await admin.query(
        'ALTER TABLE public.qr_passes DISABLE TRIGGER qr_passes_issue_guard',
      );
      await admin.query(
        `INSERT INTO public.qr_passes
         (id, org_id, building_id, unit_id, visit_id, token_hash, nonce,
          manual_code_hash, valid_from, valid_to, used_at, status,
          used_by_staff_id)
         SELECT $1, v.org_id, v.building_id, v.unit_id, v.id,
                $2, $3, $4, v.valid_from, v.valid_to, $5,
                $6::qr_pass_status, $7
         FROM public.visits v WHERE v.id = $8`,
        [
          passId,
          material.tokenHash,
          nonce,
          material.manualCodeHash,
          usedAt,
          passStatus,
          usedByStaffId,
          visitId,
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
      ...scope,
      authorPersonId,
      passId,
      visitId,
      qrToken: material.qrToken,
      visitorName,
      validFrom: window.from,
      validTo: window.to,
    };
  }

  async function checkOut(
    id: string,
    token: string = PORTER_TOKEN,
  ): Promise<Response> {
    return request(http.getHttpServer())
      .post(`/access-events/${id}/check-out`)
      .set('Authorization', `Bearer ${token}`);
  }

  async function checkInPass(
    pass: PassFixture,
    token: string = PORTER_TOKEN,
  ): Promise<OpenEntryFixture> {
    const response = await request(http.getHttpServer())
      .post(CHECK_IN_PATH)
      .set('Authorization', `Bearer ${token}`)
      .send({
        buildingId: pass.buildingId,
        unitId: pass.unitId,
        qrToken: pass.qrToken,
      });
    const entryStaffId =
      token === PORTER_B_TOKEN ? ids.porterBStaff : ids.porterStaff;

    // CONTROL T-46: el setup normal siempre atraviesa el HTTP real existente.
    expectStatus(response, 201);
    expect(response.body).toMatchObject({
      id: expect.any(String),
      passId: pass.passId,
      staffId: entryStaffId,
      direction: 'in',
      closedAt: null,
    });
    return {
      ...pass,
      entryId: (response.body as { id: string }).id,
      entryStaffId,
    };
  }

  async function checkInOpenEntry(
    token: string = PORTER_TOKEN,
  ): Promise<OpenEntryFixture> {
    return checkInPass(await seedPass(), token);
  }

  async function waitForWindow(validFrom: Date): Promise<void> {
    const deadline = Date.now() + 5_000;
    while (true) {
      const result = await admin.query<{ valid: boolean }>(
        'SELECT pg_catalog.now() >= $1::timestamptz AS valid',
        [validFrom],
      );
      if (result.rows[0]?.valid) {
        return;
      }
      if (Date.now() >= deadline) {
        throw new Error(
          `La ventana ${validFrom.toISOString()} no quedó vigente`,
        );
      }
      // POST /visits exige validFrom futuro: solo cede el event loop hasta que
      // PostgreSQL alcance esa ventana; no hay sleep ni UPDATE del fixture.
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }

  async function createCanonicalRecurrence(): Promise<
    [OpenEntryFixture, OpenEntryFixture]
  > {
    const now = Date.now();
    const occurrences = [
      {
        validFrom: new Date(now + 1_000).toISOString(),
        validTo: new Date(now + 2 * HOUR_MS).toISOString(),
      },
      {
        validFrom: new Date(now + 1_500).toISOString(),
        validTo: new Date(now + 3 * HOUR_MS).toISOString(),
      },
    ];
    const expected: CanonicalRecurrence[] = occurrences.map((occurrence) => ({
      validFrom: occurrence.validFrom,
      validTo: occurrence.validTo,
      passWindow: {
        validFrom: occurrence.validFrom,
        validTo: occurrence.validTo,
      },
    }));
    const reason = `T-47 canonical recurrence ${randomUUID()}`;
    const response = await request(http.getHttpServer())
      .post('/visits')
      .set('Authorization', `Bearer ${RESIDENT_TOKEN}`)
      .send({
        unitId: ids.unit,
        visitorName: 'Visitante recurrente T-47',
        reason,
        recurrence: { occurrences },
      });

    expectStatus(response, 201);
    const body = response.body as { items: VisitCreatedItem[] };
    expect(Object.keys(response.body)).toEqual(['items']);
    expect(body.items).toHaveLength(2);
    for (const [index, item] of body.items.entries()) {
      const canonical = expected[index];
      if (!canonical) {
        throw new Error('Respuesta recurrente sin occurrencia esperada');
      }
      expect(item.visit.recurrence).toEqual(canonical);
      expect(item.visit.validFrom).toBe(canonical.validFrom);
      expect(item.visit.validTo).toBe(canonical.validTo);
      expect(item.visit.reason).toBe(reason);
      expect(item.visit.status).toBe('programada');
      expect(item.presentation.pass).toMatchObject({
        visitId: item.visit.id,
        validFrom: canonical.passWindow.validFrom,
        validTo: canonical.passWindow.validTo,
        usedAt: null,
        status: 'emitido',
      });
    }
    expect(new Set(body.items.map((item) => item.visit.id)).size).toBe(2);
    expect(
      new Set(body.items.map((item) => item.presentation.pass.id)).size,
    ).toBe(2);

    const stored = await admin.query<{
      id: string;
      reason: string;
      valid_from: Date;
      recurrence: CanonicalRecurrence | null;
      status: string;
    }>(
      `SELECT id, reason, valid_from, recurrence, status::text AS status
       FROM public.visits
       WHERE id = ANY($1::uuid[])
       ORDER BY valid_from, id`,
      [body.items.map((item) => item.visit.id)],
    );
    expect(stored.rows).toHaveLength(2);
    expect(stored.rows.map((row) => row.recurrence)).toEqual(expected);
    expect(stored.rows.map((row) => row.valid_from.toISOString())).toEqual(
      occurrences.map((occurrence) => occurrence.validFrom),
    );
    // No hay ID de serie: comparten el lote/motivo y el formato canónico, pero
    // cada occurrence conserva su propio objeto y sus IDs/ventanas distintos.
    expect([...new Set(stored.rows.map((row) => row.reason))]).toEqual([
      reason,
    ]);
    expect(
      new Set(stored.rows.map((row) => row.valid_from.toISOString())).size,
    ).toBe(2);
    expect(stored.rows.every((row) => row.status === 'programada')).toBe(true);

    const fixtures: PassFixture[] = body.items.map((item) => ({
      orgId: item.visit.orgId,
      buildingId: item.visit.buildingId,
      unitId: item.visit.unitId,
      authorPersonId: item.visit.authorizedByPersonId,
      staffId: ids.porterStaff,
      passId: item.presentation.pass.id,
      visitId: item.visit.id,
      qrToken: item.presentation.qrToken,
      visitorName: item.visit.visitorName,
      validFrom: new Date(item.presentation.pass.validFrom),
      validTo: new Date(item.presentation.pass.validTo),
    }));
    const [firstFixture, secondFixture] = fixtures;
    if (!firstFixture || !secondFixture) {
      throw new Error('POST /visits no devolvió las dos ocurrencias');
    }
    await waitForWindow(firstFixture.validFrom);
    await waitForWindow(secondFixture.validFrom);

    // Los pases y QR salen del POST real; no se derivan ni se siembran aparte.
    return [
      await checkInPass(firstFixture, PORTER_TOKEN),
      await checkInPass(secondFixture, PORTER_TOKEN),
    ];
  }

  // Setup privilegiados documentados de T-44/T-45: admin deriva scope del pase
  // dueño; no se inventan org/building/unit ni staff para access_events.
  async function seedAccessRow(
    id: string,
    pass: PassFixture,
    options: {
      staffId: string;
      direction?: 'in' | 'out';
      occurredAt: Date;
      closedAt?: Date | null;
    },
  ): Promise<void> {
    await admin.query(
      `INSERT INTO public.access_events
       (id, org_id, building_id, unit_id, pass_id, staff_id, direction,
        occurred_at, closed_at)
       SELECT $1, q.org_id, q.building_id, q.unit_id, q.id, $2,
              $3::access_direction, $4::timestamptz, $5::timestamptz
       FROM public.qr_passes q WHERE q.id = $6`,
      [
        id,
        options.staffId,
        options.direction ?? 'in',
        options.occurredAt,
        options.closedAt ?? null,
        pass.passId,
      ],
    );
  }

  async function seedOpenEntryAdmin(
    options: SeedPassOptions = {},
  ): Promise<OpenEntryFixture> {
    const pass = await seedPass({
      ...options,
      visitStatus: 'en_curso',
      passStatus: 'usado',
    });
    const entryId = randomUUID();
    await seedAccessRow(entryId, pass, {
      staffId: pass.staffId,
      occurredAt: pass.validFrom,
    });
    return { ...pass, entryId, entryStaffId: pass.staffId };
  }

  async function seedClosedCycleAdmin(): Promise<ClosedCycleFixture> {
    const pass = await seedPass({
      visitStatus: 'finalizada',
      passStatus: 'usado',
    });
    const entryId = randomUUID();
    const exitId = randomUUID();
    const closedAt = new Date(pass.validFrom.getTime() + 30 * 60_000);
    await admin.query('BEGIN');
    try {
      await seedAccessRow(entryId, pass, {
        staffId: pass.staffId,
        occurredAt: pass.validFrom,
        closedAt,
      });
      await seedAccessRow(exitId, pass, {
        staffId: pass.staffId,
        direction: 'out',
        occurredAt: closedAt,
      });
      await admin.query('COMMIT');
    } catch (error) {
      await admin.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
    return {
      ...pass,
      entryId,
      entryStaffId: pass.staffId,
      exitId,
    };
  }

  async function readAccessOfPass(passId: string): Promise<AccessRow[]> {
    const result = await admin.query<AccessRow>(
      `SELECT id, org_id, building_id, unit_id, pass_id, staff_id,
              direction::text, occurred_at, closed_at
       FROM public.access_events WHERE pass_id = $1 ORDER BY direction, id`,
      [passId],
    );
    return result.rows;
  }

  async function readVisitStatus(visitId: string): Promise<string | null> {
    const result = await admin.query<{ status: string }>(
      'SELECT status::text AS status FROM public.visits WHERE id = $1',
      [visitId],
    );
    return result.rows[0]?.status ?? null;
  }

  async function readAccessEventsForPass(
    passId: string,
  ): Promise<AuditEventRow[]> {
    const result = await admin.query<AuditEventRow>(
      `SELECT e.id, e.entity_type, e.entity_id, e.action, e.payload,
              e.actor_person_id, e.actor_kind, e.org_id, e.building_id, e.unit_id
       FROM public.events e
       WHERE e.entity_type = 'access'
         AND e.entity_id IN (
           SELECT ae.id FROM public.access_events ae WHERE ae.pass_id = $1
         )
       ORDER BY e.action, e.id`,
      [passId],
    );
    return result.rows;
  }

  async function readDomainSnapshot(): Promise<DomainSnapshot> {
    const accessEvents = await admin.query<AccessRow>(
      `SELECT id, org_id, building_id, unit_id, pass_id, staff_id,
              direction::text, occurred_at, closed_at
       FROM public.access_events ORDER BY id`,
    );
    const events = await admin.query<AuditEventRow>(
      `SELECT id, entity_type, entity_id, action, payload,
              actor_person_id, actor_kind, org_id, building_id, unit_id
       FROM public.events ORDER BY id`,
    );
    const visits = await admin.query<{ id: string; status: string }>(
      'SELECT id, status::text AS status FROM public.visits ORDER BY id',
    );
    const passes = await admin.query<DomainSnapshot['passes'][number]>(
      `SELECT id, status::text, used_at, used_by_staff_id
       FROM public.qr_passes ORDER BY id`,
    );
    return {
      accessEvents: accessEvents.rows,
      events: events.rows,
      visits: visits.rows,
      passes: passes.rows,
    };
  }

  async function readPassDomainState(fixture: PassFixture) {
    const visit = await admin.query<{
      id: string;
      status: string;
      valid_from: Date;
      valid_to: Date;
      recurrence: CanonicalRecurrence | null;
    }>(
      `SELECT id, status::text AS status, valid_from, valid_to, recurrence
       FROM public.visits WHERE id = $1`,
      [fixture.visitId],
    );
    const pass = await admin.query<{
      id: string;
      status: string;
      valid_from: Date;
      valid_to: Date;
      used_at: Date | null;
      used_by_staff_id: string | null;
    }>(
      `SELECT id, status::text AS status, valid_from, valid_to,
              used_at, used_by_staff_id
       FROM public.qr_passes WHERE id = $1`,
      [fixture.passId],
    );
    return {
      accessEvents: await readAccessOfPass(fixture.passId),
      visit: visit.rows[0] ?? null,
      pass: pass.rows[0] ?? null,
      events: await readAccessEventsForPass(fixture.passId),
    };
  }

  async function expectCheckOutSuccess(
    response: Response,
    fixture: OpenEntryFixture,
    exitStaffId: string,
    exitActorPersonId: string,
  ): Promise<{ entry: AccessRow; exit: AccessRow }> {
    const rows = await readAccessOfPass(fixture.passId);
    const visitStatus = await readVisitStatus(fixture.visitId);
    const events = await readAccessEventsForPass(fixture.passId);
    const entry = rows.find((row) => row.id === fixture.entryId);
    const exit = rows.find((row) => row.direction === 'out');

    // Las lecturas ya se hicieron: el rojo evidencia la composición todavía no
    // habilitada, no un fixture que falla antes de ejercitar la aceptación.
    expectStatus(response, 200);
    expect(rows).toHaveLength(2);
    if (!entry || !exit) {
      throw new Error('Check-out exitoso sin entry+exit persistidos');
    }
    const closedAt = entry.closed_at;
    if (!closedAt) {
      throw new Error('Check-out exitoso sin closed_at en la entrada');
    }

    expect(entry).toMatchObject({
      org_id: fixture.orgId,
      building_id: fixture.buildingId,
      unit_id: fixture.unitId,
      pass_id: fixture.passId,
      staff_id: fixture.entryStaffId,
      direction: 'in',
    });
    expect(exit).toMatchObject({
      org_id: fixture.orgId,
      building_id: fixture.buildingId,
      unit_id: fixture.unitId,
      pass_id: fixture.passId,
      staff_id: exitStaffId,
      direction: 'out',
      closed_at: null,
    });
    expect(exit.occurred_at.getTime()).toBe(closedAt.getTime());
    expect(visitStatus).toBe('finalizada');

    expect(Object.keys(response.body).sort()).toEqual(['entry', 'exit']);
    expect(response.body).toMatchObject({
      entry: {
        id: entry.id,
        orgId: fixture.orgId,
        buildingId: fixture.buildingId,
        unitId: fixture.unitId,
        passId: fixture.passId,
        staffId: fixture.entryStaffId,
        direction: 'in',
        occurredAt: entry.occurred_at.toISOString(),
        closedAt: closedAt.toISOString(),
      },
      exit: {
        id: exit.id,
        orgId: fixture.orgId,
        buildingId: fixture.buildingId,
        unitId: fixture.unitId,
        passId: fixture.passId,
        staffId: exitStaffId,
        direction: 'out',
        occurredAt: exit.occurred_at.toISOString(),
        closedAt: null,
      },
    });
    expect(response.body.exit.id).not.toBe(entry.id);

    const checkedOut = events.filter((event) => event.action === 'checked_out');
    expect(checkedOut).toHaveLength(1);
    const checkedOutEvent = checkedOut[0];
    if (!checkedOutEvent) {
      throw new Error('Check-out exitoso sin access:checked_out');
    }
    expect(checkedOutEvent).toMatchObject({
      entity_type: 'access',
      entity_id: exit.id,
      action: 'checked_out',
      actor_person_id: exitActorPersonId,
      actor_kind: 'user',
      org_id: fixture.orgId,
      building_id: fixture.buildingId,
      unit_id: fixture.unitId,
    });
    expect(checkedOutEvent.payload).toEqual({
      entryId: fixture.entryId,
      visitId: fixture.visitId,
      passId: fixture.passId,
    });
    expect(events.filter((event) => event.action === 'rejected')).toHaveLength(
      0,
    );
    return { entry, exit };
  }

  async function countVisitLockWaiters(
    orgId: string,
    visitId: string,
  ): Promise<number> {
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
      [orgId, visitId],
    );
    const count = result.rows[0]?.n;
    if (count === undefined) {
      throw new Error('pg_locks no devolvió el conteo de la barrera');
    }
    return count;
  }

  async function observeVisitLockBarrier(
    orgId: string,
    visitId: string,
    settled: () => boolean,
  ): Promise<number> {
    const deadline = Date.now() + 10_000;
    let maxWaiters = 0;
    while (Date.now() < deadline) {
      maxWaiters = Math.max(
        maxWaiters,
        await countVisitLockWaiters(orgId, visitId),
      );
      if (maxWaiters >= 2 || settled()) {
        return maxWaiters;
      }
      // Solo cede el event loop entre observaciones; no hay sleeps.
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    return maxWaiters;
  }

  async function runConcurrentCheckOutWithBarrier(
    fixture: OpenEntryFixture,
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
      await lockClient.query(
        `SELECT pg_catalog.pg_advisory_xact_lock(
           pg_catalog.hashtextextended($1::text || ':' || $2::text, 0)
         )`,
        [fixture.orgId, fixture.visitId],
      );

      let settledCount = 0;
      observed = [
        checkOut(fixture.entryId, PORTER_TOKEN),
        checkOut(fixture.entryId, PORTER_B_TOKEN),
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

      // Sin close terminan antes; con close real deben esperar dos PIDs en la
      // misma clave antes de que cualquiera cierre. No hay sleeps ni expect poll.
      const maxWaiters = await observeVisitLockBarrier(
        fixture.orgId,
        fixture.visitId,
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

  interface ProbeConfig {
    sequence: string;
    functionName: string;
    triggerName: string;
  }

  const probeConfig = {
    audit: {
      sequence: 't47_audit_marker',
      functionName: 't47_fail_checked_out_audit',
      triggerName: 't47_fail_checked_out_audit_trigger',
    },
  } as const;

  async function withCheckedOutAuditFailure<T>(
    config: ProbeConfig,
    operation: () => Promise<T>,
  ): Promise<T> {
    await admin.query('BEGIN');
    try {
      await admin.query(`CREATE SEQUENCE public.${config.sequence}`);
      await admin.query(
        `GRANT USAGE ON SEQUENCE public.${config.sequence} TO PUBLIC`,
      );
      await admin.query(
        `CREATE FUNCTION public.${config.functionName}() RETURNS trigger
         LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public
         AS $test$
         BEGIN
           IF NEW.entity_type = 'access' AND NEW.action = 'checked_out' THEN
             PERFORM pg_catalog.nextval('public.${config.sequence}');
             RAISE EXCEPTION 'T-47 forced checked_out audit failure'
               USING ERRCODE = 'P0001';
           END IF;
           RETURN NEW;
         END;
         $test$`,
      );
      await admin.query(
        `CREATE TRIGGER ${config.triggerName}
         BEFORE INSERT ON public.events
         FOR EACH ROW EXECUTE FUNCTION public.${config.functionName}()`,
      );
      await admin.query('COMMIT');
    } catch (error) {
      await admin.query('ROLLBACK').catch(() => undefined);
      throw error;
    }

    try {
      return await operation();
    } finally {
      await admin.query(
        `DROP TRIGGER IF EXISTS ${config.triggerName} ON public.events`,
      );
      await admin.query(
        `DROP FUNCTION IF EXISTS public.${config.functionName}()`,
      );
      await admin.query(`DROP SEQUENCE IF EXISTS public.${config.sequence}`);
    }
  }

  async function readSequenceMarker(sequence: string): Promise<{
    last_value: number;
    is_called: boolean;
  }> {
    const result = await admin.query<{
      last_value: number;
      is_called: boolean;
    }>(
      `SELECT last_value::int AS last_value, is_called
       FROM public.${sequence}`,
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error('La secuencia de test no devolvió su marca');
    }
    return row;
  }

  it('R-ACC-12 · éxito 200 {entry,exit} con cierre+out+visita finalizada+checked_out', async () => {
    const fixture = await checkInOpenEntry();
    const before = await request(http.getHttpServer()).get('/porteria/board')
      .set('Authorization', `Bearer ${PORTER_TOKEN}`).query({ buildingId: ids.building });
    expect(before.status).toBe(200);
    expect(before.body.inside.some((visitor: { entry: { id: string } }) => visitor.entry.id === fixture.entryId)).toBe(true);
    const response = await checkOut(fixture.entryId);

    await expectCheckOutSuccess(
      response,
      fixture,
      ids.porterStaff,
      ids.porterPerson,
    );
    const after = await request(http.getHttpServer()).get('/porteria/board')
      .set('Authorization', `Bearer ${PORTER_TOKEN}`).query({ buildingId: ids.building });
    expect(after.status).toBe(200);
    expect(after.body.inside.some((visitor: { entry: { id: string } }) => visitor.entry.id === fixture.entryId)).toBe(false);
  });

  it('R-ACC-12 · IDs inexistente/ajenos/out/cerrado → mismo 409 genérico sin escrituras ni eventos', async () => {
    const foreignOrg = await seedOpenEntryAdmin({ scope: 'foreignOrg' });
    const otherBuilding = await seedOpenEntryAdmin({ scope: 'otherBuilding' });
    const closed = await seedClosedCycleAdmin();
    const porterAOtherBuildingAssignments = await admin.query<{
      count: number;
    }>(
      `SELECT count(*)::int AS count
       FROM public.staff
       WHERE org_id = $1 AND building_id = $2 AND person_id = $3`,
      [ids.org, ids.otherBuilding, ids.porterPerson],
    );
    // El caso conservado es otro edificio SIN asignación para Porter A; el
    // caso de staff inactivo se siembra y limpia en el test de scope siguiente.
    expect(porterAOtherBuildingAssignments.rows[0]?.count).toBe(0);
    const missingId = randomUUID();
    const before = await readDomainSnapshot();

    const responses = [
      await checkOut(missingId),
      await checkOut(foreignOrg.entryId),
      await checkOut(otherBuilding.entryId),
      await checkOut(closed.exitId),
      await checkOut(closed.entryId),
    ];
    for (const response of responses) {
      expectStatus(response, 409);
    }
    const after = await readDomainSnapshot();
    const leaked = responses.flatMap((response) =>
      [
        '23514',
        '23505',
        missingId,
        foreignOrg.entryId,
        otherBuilding.entryId,
        closed.entryId,
        closed.exitId,
      ].filter((marker) => response.text.includes(marker)),
    );

    expect({
      statuses: responses.map((response) => response.status),
      uniqueBodies: [...new Set(responses.map((response) => response.text))],
      leaked,
      writes: after,
    }).toEqual({
      statuses: [409, 409, 409, 409, 409],
      uniqueBodies: [expect.any(String)],
      leaked: [],
      writes: before,
    });
  });

  it('R-ACC-12/A5 · staff activo define scope: inactivo → 409 y activo sin turno → 403', async () => {
    const own = await checkInOpenEntry();
    const otherBuilding = await seedOpenEntryAdmin({ scope: 'otherBuilding' });
    const inactiveStaffId = randomUUID();
    await admin.query(
      `INSERT INTO public.staff
       (id, org_id, building_id, person_id, position, is_active)
       VALUES ($1, $2, $3, $4, 'Portería inactiva T-47', false)`,
      [inactiveStaffId, ids.org, ids.otherBuilding, ids.porterPerson],
    );

    try {
      const preconditions = await admin.query<{
        porter_c_active: boolean;
        porter_c_current_shift: boolean;
        other_staff_active: boolean;
        other_current_shift: boolean;
        inactive_staff: boolean;
      }>(
        `SELECT
           EXISTS (
             SELECT 1 FROM public.staff
             WHERE id = $1 AND building_id = $2 AND is_active = true
           ) AS porter_c_active,
           EXISTS (
             SELECT 1 FROM public.shifts
             WHERE staff_id = $1 AND building_id = $2
               AND starts_at <= now() AND ends_at > now()
           ) AS porter_c_current_shift,
           EXISTS (
             SELECT 1 FROM public.staff
             WHERE id = $3 AND building_id = $4 AND is_active = true
           ) AS other_staff_active,
           EXISTS (
             SELECT 1 FROM public.shifts
             WHERE staff_id = $3 AND building_id = $4
               AND starts_at <= now() AND ends_at > now()
           ) AS other_current_shift,
           EXISTS (
             SELECT 1 FROM public.staff
             WHERE id = $5 AND building_id = $4 AND is_active = false
           ) AS inactive_staff`,
        [
          ids.porterCStaff,
          ids.building,
          ids.otherBuildingStaff,
          ids.otherBuilding,
          inactiveStaffId,
        ],
      );
      expect(preconditions.rows[0]).toEqual({
        porter_c_active: true,
        porter_c_current_shift: false,
        other_staff_active: true,
        other_current_shift: false,
        inactive_staff: true,
      });

      const before = await readDomainSnapshot();
      const ownExpired = await checkOut(own.entryId, PORTER_C_TOKEN);
      const activeOtherBuilding = await checkOut(
        otherBuilding.entryId,
        PORTER_B_TOKEN,
      );
      const inactive = await checkOut(otherBuilding.entryId, PORTER_TOKEN);
      const missing = await checkOut(randomUUID());
      const after = await readDomainSnapshot();
      const responses = [ownExpired, activeOtherBuilding, inactive, missing];
      expectStatus(ownExpired, 403);
      expectStatus(activeOtherBuilding, 403);
      expectStatus(inactive, 409);
      expectStatus(missing, 409);
      const leaked = responses.flatMap((response) =>
        [
          'no_active_shift',
          'not_found',
          '23514',
          '23505',
          own.entryId,
          otherBuilding.entryId,
          inactiveStaffId,
        ].filter((marker) => response.text.includes(marker)),
      );

      expect({
        statuses: responses.map((response) => response.status),
        forbiddenUniqueBodies: [
          ...new Set([ownExpired.text, activeOtherBuilding.text]),
        ],
        generic409UniqueBodies: [...new Set([inactive.text, missing.text])],
        leaked,
        writes: after,
      }).toEqual({
        statuses: [403, 403, 409, 409],
        forbiddenUniqueBodies: [expect.any(String)],
        generic409UniqueBodies: [expect.any(String)],
        leaked: [],
        writes: before,
      });
    } finally {
      await admin.query('DELETE FROM public.staff WHERE id = $1', [
        inactiveStaffId,
      ]);
    }
  });

  it('R-ACC-12 · staff distinto conserva validador de entrada y registra staff actual en salida', async () => {
    const fixture = await checkInOpenEntry(PORTER_TOKEN);
    const response = await checkOut(fixture.entryId, PORTER_B_TOKEN);

    await expectCheckOutSuccess(
      response,
      fixture,
      ids.porterBStaff,
      ids.porterBPerson,
    );
  });

  it('R-ACC-12 · cierre tardío con turno y membresía vencida usando ID sembrado; no certifica lista ED-110', async () => {
    // La ventana termina 46 h antes: ni valid_to ni el día local siguen vigentes.
    // El ID se siembra porque esta prueba no certifica la lectura de ED-110.
    const fixture = await seedOpenEntryAdmin({
      window: 'outside',
      authorPersonId: ids.lateResidentPerson,
    });
    const preconditions = await admin.query<{
      membership_valid_to: Date;
      shift_ends_at: Date;
    }>(
      `SELECT m.valid_to AS membership_valid_to, s.ends_at AS shift_ends_at
       FROM public.unit_memberships m CROSS JOIN public.shifts s
       WHERE m.id = $1 AND s.id = $2`,
      [ids.lateMembership, ids.porterShift],
    );
    const precondition = preconditions.rows[0];
    if (!precondition) {
      throw new Error('Fixture tardío sin membresía/turno');
    }
    expect(fixture.validTo.getTime()).toBeLessThan(Date.now() - 24 * HOUR_MS);
    expect(precondition.membership_valid_to.getTime()).toBeLessThan(Date.now());
    expect(precondition.shift_ends_at.getTime()).toBeGreaterThan(Date.now());

    const boardBefore = await request(http.getHttpServer()).get('/porteria/board')
      .set('Authorization', `Bearer ${PORTER_TOKEN}`).query({ buildingId: ids.building });
    expect(boardBefore.status).toBe(200);
    expect(boardBefore.body.inside).toContainEqual({
      visitorName: fixture.visitorName,
      entry: expect.objectContaining({ id: fixture.entryId }),
    });
    const response = await checkOut(fixture.entryId);
    await expectCheckOutSuccess(
      response,
      fixture,
      ids.porterStaff,
      ids.porterPerson,
    );
  });

  it('R-ACC-12/P1-7 · cerrar una ocurrencia canónica no modifica la otra', async () => {
    // Arrange real: POST /visits crea el lote, sus dos pases y recurrence
    // canónica; ambos check-ins usan los QR devueltos por ese mismo POST.
    const [first, second] = await createCanonicalRecurrence();
    expect(first.visitId).not.toBe(second.visitId);
    expect(first.passId).not.toBe(second.passId);
    expect(first.validFrom.toISOString()).not.toBe(
      second.validFrom.toISOString(),
    );
    const secondBefore = await readPassDomainState(second);

    const response = await checkOut(first.entryId);
    const secondAfter = await readPassDomainState(second);
    await expectCheckOutSuccess(
      response,
      first,
      ids.porterStaff,
      ids.porterPerson,
    );
    expect(secondAfter).toEqual(secondBefore);
  }, 30_000);

  it('R-ACC-12/O-1 · doble egreso concurrente con barrera real: un 200 y el perdedor con el mismo 409', async () => {
    // La barrera exige dos waiters reales: un ganador 200+evento y el perdedor
    // con el mismo 409 genérico, sin segunda salida ni segundo evento.
    const fixture = await checkInOpenEntry();
    const beforeRace = await readDomainSnapshot();
    const { responses, maxWaiters } =
      await runConcurrentCheckOutWithBarrier(fixture);
    const baseline = await checkOut(randomUUID());
    const afterRace = await readDomainSnapshot();

    expect({
      statuses: responses
        .map((response) => response.status)
        .sort((a, b) => a - b),
      maxWaiters,
      accessDelta:
        afterRace.accessEvents.length - beforeRace.accessEvents.length,
      eventDelta: afterRace.events.length - beforeRace.events.length,
    }).toEqual({
      statuses: [200, 409],
      maxWaiters: 2,
      accessDelta: 1,
      eventDelta: 1,
    });

    const winnerIndex = responses.findIndex(
      (response) => response.status === 200,
    );
    if (winnerIndex < 0) {
      throw new Error('La carrera no tuvo ganador HTTP 200');
    }
    const winner = responses[winnerIndex];
    const loser = responses[winnerIndex === 0 ? 1 : 0];
    if (!winner || !loser) {
      throw new Error('La carrera no devolvió dos respuestas');
    }
    expectStatus(loser, 409);
    expectStatus(baseline, 409);
    expect({
      loserStatus: loser.status,
      baselineStatus: baseline.status,
      sameGenericBody: loser.text === baseline.text,
      leaked:
        /23514|23505/.test(loser.text) || loser.text.includes(fixture.entryId),
    }).toEqual({
      loserStatus: 409,
      baselineStatus: 409,
      sameGenericBody: true,
      leaked: false,
    });

    const winnerStaff = winnerIndex === 0 ? ids.porterStaff : ids.porterBStaff;
    const winnerPerson =
      winnerIndex === 0 ? ids.porterPerson : ids.porterBPerson;
    await expectCheckOutSuccess(winner, fixture, winnerStaff, winnerPerson);
  }, 30_000);

  it('R-ACC-12/R-ACC-09 · fallo forzado de auditoría checked_out → 500, marker alcanzó escritura y ROLLBACK total', async () => {
    const fixture = await checkInOpenEntry();
    const config = probeConfig.audit;
    await withCheckedOutAuditFailure(config, async () => {
      const before = await readDomainSnapshot();
      const response = await checkOut(fixture.entryId);
      const marker = await readSequenceMarker(config.sequence);
      const after = await readDomainSnapshot();
      const leaked = /T-47 forced|23514|23505|checked_out/.test(response.text);

      expectStatus(response, 500);
      expect({
        status: response.status,
        marker,
        leaked,
        writes: after,
      }).toEqual({
        status: 500,
        marker: { last_value: 1, is_called: true },
        leaked: false,
        writes: before,
      });
    });
  }, 30_000);

  it('R-ACC-12/A6 · UUID en mayúsculas se normaliza y completa checked_out+200', async () => {
    // El parser normaliza mayúscula → minúscula; el unitario fija el UUID
    // exacto que llega al servicio.
    const fixture = await checkInOpenEntry();
    const response = await checkOut(fixture.entryId.toUpperCase());

    await expectCheckOutSuccess(
      response,
      fixture,
      ids.porterStaff,
      ids.porterPerson,
    );
  }, 30_000);

  it('R-ACC-12/P-06 · id no UUID → 400 indicando id', async () => {
    const response = await request(http.getHttpServer())
      .post('/access-events/no-uuid/check-out')
      .set('Authorization', `Bearer ${PORTER_TOKEN}`);

    expectStatus(response, 400);
    expectErrorField(response, 'id');
  });

  it.each([
    { name: '{unexpected:true}', body: { unexpected: true } },
    { name: '{}', body: {} },
  ])(
    'R-ACC-12/P-06 · body $name → 400 porque el contrato es sin body',
    async ({ body }) => {
      const response = await request(http.getHttpServer())
        .post(`/access-events/${randomUUID()}/check-out`)
        .set('Authorization', `Bearer ${PORTER_TOKEN}`)
        .send(body);

      expectStatus(response, 400);
      expectErrorField(response, 'body');
    },
  );

  it('CONTROL R-ACC-12 · token desconocido → 401 por AuthGuard en esta ruta', async () => {
    const unknownToken = 't47-unknown-token';
    const response = await request(http.getHttpServer())
      .post(`/access-events/${randomUUID()}/check-out`)
      .set('Authorization', `Bearer ${unknownToken}`);

    expectStatus(response, 401);
    expect(response.text).not.toContain(unknownToken);
  });

  it('CONTROL R-ACC-12 · rol no-porter → 403 por RolesGuard en esta ruta', async () => {
    const response = await request(http.getHttpServer())
      .post(`/access-events/${randomUUID()}/check-out`)
      .set('Authorization', `Bearer ${RESIDENT_TOKEN}`);

    expectStatus(response, 403);
    expect(response.text).toContain('Permisos insuficientes');
  });

  it('H1/A4-MEDIA-1 · Content-Length 00 aceptado → mismo 409 genérico de ID inexistente', async () => {
    // Distingue framing aceptado (409 del close real) de 400 del parser,
    // comparando statusCode y cuerpo con otro ID ausente.
    const missingId = randomUUID();
    const response = await rawPost(`/access-events/${missingId}/check-out`, [
      'Content-Length: 00',
    ]);
    const reference = await checkOut(randomUUID());

    expectRawStatus(response, 409);
    expectStatus(reference, 409);
    expect(
      {
        status: response.status,
        referenceStatus: reference.status,
        sameGenericBody: response.body === reference.text,
        leaked: response.body.includes(missingId),
      },
      response.raw,
    ).toEqual({
      status: 409,
      referenceStatus: 409,
      sameGenericBody: true,
      leaked: false,
    });
  });

  it('H2/A4-MEDIA-1 CONTROL · Content-Length 0 explícito → mismo 409 genérico', async () => {
    // Control del CL canónico, con statusCode y cuerpo comparables al ID ausente.
    const missingId = randomUUID();
    const response = await rawPost(`/access-events/${missingId}/check-out`, [
      'Content-Length: 0',
    ]);
    const reference = await checkOut(randomUUID());

    expectRawStatus(response, 409);
    expectStatus(reference, 409);
    expect(
      {
        status: response.status,
        referenceStatus: reference.status,
        sameGenericBody: response.body === reference.text,
        leaked: response.body.includes(missingId),
      },
      response.raw,
    ).toEqual({
      status: 409,
      referenceStatus: 409,
      sameGenericBody: true,
      leaked: false,
    });
  });

  it.each([
    { name: 'vacío', wireBody: '0\r\n\r\n' },
    { name: 'con payload {}', wireBody: '2\r\n{}\r\n0\r\n\r\n' },
  ])(
    'H3 strict · Transfer-Encoding chunked $name → 400',
    async ({ wireBody }) => {
      const response = await rawPost(
        `/access-events/${randomUUID()}/check-out`,
        ['Transfer-Encoding: chunked'],
        wireBody,
      );

      expectRawStatus(response, 400);
      expect(response.body).toContain('body');
    },
  );

  it.each([
    {
      name: 'Content-Length duplicado',
      headers: ['Content-Length: 0', 'Content-Length: 0'],
      wireBody: '',
    },
    {
      name: 'Content-Length + Transfer-Encoding',
      headers: ['Content-Length: 0', 'Transfer-Encoding: chunked'],
      wireBody: '0\r\n\r\n',
    },
  ])(
    'CONTROL Node pre-controller · $name → 400, close y body vacío (ApiError application/json no aplica)',
    async ({ headers, wireBody }) => {
      const response = await rawPost(
        `/access-events/${randomUUID()}/check-out`,
        headers,
        wireBody,
      );

      // Límite de transporte observado de Node; no se atribuye al parser.
      expectPlatformReject(response);
      expect(response.body).not.toContain('Not Implemented');
      expect(response.body).not.toContain('body: no se esperaba body');
    },
  );
});

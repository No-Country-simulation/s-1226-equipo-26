import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { PrismaPg } from '@prisma/adapter-pg';
import { parse } from 'dotenv';
import { Client } from 'pg';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from 'vitest';

import { assertLocalDatabase } from '../src/config/local-database.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import type { AuthenticatedUser } from '../src/models/auth-user.model.js';
import type {
  QrPassConsumeResult,
  QrPassDeclaredScope,
  QrPassPresentation,
} from '../src/models/qr-pass.dto.js';
import { AuditService } from '../src/services/audit.service.js';
import {
  deriveQrPassMaterial,
  NodeQrPassEntropy,
  QrPassService,
} from '../src/services/qr-passes.service.js';
import { RlsContextService } from '../src/services/rls-context.service.js';

// T-31 · consumo real concurrente por RlsContextService.run + QrPassService +
// PostgreSQL en base desechable. Las aserciones de escritura leen de vuelta
// después del COMMIT; no se certifican transacciones que solo hacen ROLLBACK.

const TEST_SECRET = 't31-test-only-secret-no-productivo-0123456789';

const ids = {
  org: randomUUID(),
  building: randomUUID(),
  otherBuilding: randomUUID(),
  unit: randomUUID(),
  otherUnit: randomUUID(),
  otherBuildingUnit: randomUUID(),
  residentPerson: randomUUID(),
  residentAccount: randomUUID(),
  residentAuth: randomUUID(),
  porterAPerson: randomUUID(),
  porterAAccount: randomUUID(),
  porterAAuth: randomUUID(),
  porterBPerson: randomUUID(),
  porterBAccount: randomUUID(),
  porterBAuth: randomUUID(),
  porterAStaff: randomUUID(),
  porterBStaff: randomUUID(),
  porterAOtherStaff: randomUUID(),
  porterAShift: randomUUID(),
  porterBShift: randomUUID(),
  porterAOtherShift: randomUUID(),
};

const porterA: AuthenticatedUser = {
  authUserId: ids.porterAAuth,
  accountId: ids.porterAAccount,
  personId: ids.porterAPerson,
  orgId: ids.org,
  roles: ['porter'],
};

const porterB: AuthenticatedUser = {
  authUserId: ids.porterBAuth,
  accountId: ids.porterBAccount,
  personId: ids.porterBPerson,
  orgId: ids.org,
  roles: ['porter'],
};

const ownScope: QrPassDeclaredScope = {
  buildingId: ids.building,
  unitId: ids.unit,
};

let sequence = 100;
function material() {
  sequence += 1;
  const passId = `00000000-0000-4000-8000-${sequence.toString().padStart(12, '0')}`;
  const nonce = Buffer.alloc(16, sequence).toString('base64url');
  return {
    passId,
    nonce,
    ...deriveQrPassMaterial(TEST_SECRET, passId, nonce),
  };
}

describe('T-31 · R-ACC-03/R-ACC-07 · consume', () => {
  let root: Client;
  let admin: Client;
  let appSql: Client;
  let app: PrismaClient;
  let rls: RlsContextService;
  let service: QrPassService;
  let databaseName: string;

  beforeAll(async () => {
    const env = parse(readFileSync('.env'));
    const directUrl = process.env.DIRECT_URL ?? env.DIRECT_URL;
    const password =
      process.env.EDIFLOW_APP_DB_PASSWORD ??
      env.EDIFLOW_APP_DB_PASSWORD;

    assertLocalDatabase(directUrl);
    if (!directUrl || !password) {
      throw new Error('Faltan las conexiones locales de prueba');
    }

    root = new Client({ connectionString: directUrl });
    await root.connect();
    databaseName = `ediflow_t31_${randomUUID().replaceAll('-', '')}`;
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
    app = new PrismaClient({
      adapter: new PrismaPg({ connectionString: appConnectionString }),
    });
    await app.$connect();
    rls = new RlsContextService(app);
    service = new QrPassService(
      new AuditService(),
      new NodeQrPassEntropy(),
      TEST_SECRET,
    );

    await seedBaseFixtures();
  }, 120_000);

  afterAll(async () => {
    await app?.$disconnect().catch(() => undefined);
    await appSql?.end().catch(() => undefined);
    await admin?.end().catch(() => undefined);
    if (root && databaseName) {
      await root
        .query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`)
        .catch(() => undefined);
    }
    await root?.end().catch(() => undefined);
  });

  async function seedBaseFixtures(): Promise<void> {
    await admin.query(
      'INSERT INTO public.organizations (id, name) VALUES ($1, $2)',
      [ids.org, `T-31 ${ids.org}`],
    );
    await admin.query(
      `INSERT INTO public.roles (code, name, is_active) VALUES
       ('admin', 'Admin T-31', true),
       ('porter', 'Porter T-31', true),
       ('resident', 'Resident T-31', true)`,
    );
    await admin.query(
      `INSERT INTO public.buildings
       (id, org_id, name, address, is_active) VALUES
       ($1, $3, 'Edificio T-31', 'Fixture', true),
       ($2, $3, 'Otro edificio T-31', 'Fixture', true)`,
      [ids.building, ids.otherBuilding, ids.org],
    );
    await admin.query(
      `INSERT INTO public.units
       (id, org_id, building_id, code, is_active) VALUES
       ($1, $4, $5, 'T31-A', true),
       ($2, $4, $5, 'T31-B', true),
       ($3, $4, $6, 'T31-C', true)`,
      [
        ids.unit,
        ids.otherUnit,
        ids.otherBuildingUnit,
        ids.org,
        ids.building,
        ids.otherBuilding,
      ],
    );
    await admin.query(
      `INSERT INTO public.people (id, org_id, full_name, is_active) VALUES
       ($1, $4, 'Residente T-31', true),
       ($2, $4, 'Porter A T-31', true),
       ($3, $4, 'Porter B T-31', true)`,
      [ids.residentPerson, ids.porterAPerson, ids.porterBPerson, ids.org],
    );
    await admin.query(
      `INSERT INTO public.accounts
       (id, org_id, person_id, auth_user_id, is_active, updated_at) VALUES
       ($1, $4, $5, $6, true, now()),
       ($2, $4, $7, $8, true, now()),
       ($3, $4, $9, $10, true, now())`,
      [
        ids.residentAccount,
        ids.porterAAccount,
        ids.porterBAccount,
        ids.org,
        ids.residentPerson,
        ids.residentAuth,
        ids.porterAPerson,
        ids.porterAAuth,
        ids.porterBPerson,
        ids.porterBAuth,
      ],
    );
    await admin.query(
      `INSERT INTO public.account_roles (org_id, account_id, role_code) VALUES
       ($1, $2, 'resident'), ($1, $3, 'porter'), ($1, $4, 'porter')`,
      [ids.org, ids.residentAccount, ids.porterAAccount, ids.porterBAccount],
    );
    await admin.query(
      `INSERT INTO public.staff
       (id, org_id, building_id, person_id, position, is_active) VALUES
       ($1, $2, $3, $4, 'Portería', true),
       ($5, $2, $3, $6, 'Portería', true),
       ($7, $2, $8, $4, 'Portería', true)`,
      [
        ids.porterAStaff,
        ids.org,
        ids.building,
        ids.porterAPerson,
        ids.porterBStaff,
        ids.porterBPerson,
        ids.porterAOtherStaff,
        ids.otherBuilding,
      ],
    );
    await admin.query(
      `INSERT INTO public.shifts
       (id, org_id, building_id, staff_id, starts_at, ends_at) VALUES
       ($1, $2, $3, $4, now() - interval '1 hour', now() + interval '2 hours'),
       ($5, $2, $3, $6, now() - interval '1 hour', now() + interval '2 hours'),
       ($7, $2, $8, $9, now() - interval '1 hour', now() + interval '2 hours')`,
      [
        ids.porterAShift,
        ids.org,
        ids.building,
        ids.porterAStaff,
        ids.porterBShift,
        ids.porterBStaff,
        ids.porterAOtherShift,
        ids.otherBuilding,
        ids.porterAOtherStaff,
      ],
    );
  }

  async function seedPass() {
    const pass = material();
    const visitId = randomUUID();
    await admin.query('BEGIN');
    try {
      await admin.query(
        `INSERT INTO public.visits
         (id, org_id, building_id, unit_id, authorized_by_person_id,
          visitor_name, reason, valid_from, valid_to, status)
         VALUES ($1, $2, $3, $4, $5, 'Visitante T-31', 'Fixture T-31',
                 now() - interval '2 hours', now() + interval '2 hours',
                 'programada')`,
        [visitId, ids.org, ids.building, ids.unit, ids.residentPerson],
      );
      await admin.query(
        'ALTER TABLE public.qr_passes DISABLE TRIGGER qr_passes_issue_guard',
      );
      await admin.query(
        `INSERT INTO public.qr_passes
         (id, org_id, building_id, unit_id, visit_id, token_hash, nonce,
          manual_code_hash, valid_from, valid_to, used_at, status)
         SELECT $1, v.org_id, v.building_id, v.unit_id, v.id,
                $2, $3, $4, v.valid_from, v.valid_to, NULL, 'emitido'
         FROM public.visits v WHERE v.id = $5`,
        [
          pass.passId,
          pass.tokenHash,
          pass.nonce,
          pass.manualCodeHash,
          visitId,
        ],
      );
      await admin.query(
        'ALTER TABLE public.qr_passes ENABLE TRIGGER qr_passes_issue_guard',
      );
      await admin.query('COMMIT');
      return { pass, visitId };
    } catch (error) {
      await admin.query('ROLLBACK');
      throw error;
    }
  }

  async function consume(
    actor: AuthenticatedUser,
    presentation: QrPassPresentation,
    requestId: string,
    scope: QrPassDeclaredScope = ownScope,
  ): Promise<QrPassConsumeResult> {
    return rls.run(actor, (tx) =>
      service.consume(tx, actor, presentation, scope, requestId),
    );
  }

  it('R-ACC-03/R-ACC-07 · QR y manual concurrentes tienen un solo ganador persistido', async () => {
    const { pass } = await seedPass();

    const [qrResult, manualResult] = await Promise.all([
      consume(
        porterA,
        { kind: 'qr', qrToken: pass.qrToken },
        'req-t31-race-qr',
      ),
      consume(
        porterB,
        { kind: 'manual', manualCode: pass.manualCode },
        'req-t31-race-manual',
      ),
    ]);

    expect([qrResult.kind, manualResult.kind].sort()).toEqual([
      'consumed',
      'rejected',
    ]);
    const consumed = qrResult.kind === 'consumed' ? qrResult : manualResult;
    const rejected = qrResult.kind === 'rejected' ? qrResult : manualResult;
    if (consumed.kind !== 'consumed' || rejected.kind !== 'rejected') {
      throw new Error('La carrera no produjo un ganador y un rechazado');
    }
    expect(rejected).toMatchObject({ reason: 'used' });
    expect(rejected.usedAt).toEqual(consumed.usedAt);
    expect(rejected.validatedByStaffId).toBe(consumed.validatedByStaffId);

    const stored = await admin.query<{
      status: string;
      used_at: Date;
      used_by_staff_id: string;
    }>(
      `SELECT status::text, used_at, used_by_staff_id
       FROM public.qr_passes WHERE id = $1`,
      [pass.passId],
    );
    expect(stored.rows[0]).toMatchObject({
      status: 'usado',
      used_at: consumed.usedAt,
      used_by_staff_id: consumed.validatedByStaffId,
    });
    const events = await admin.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.events
       WHERE entity_type = 'qr_pass' AND entity_id = $1 AND action = 'used'`,
      [pass.passId],
    );
    expect(events.rows[0].n).toBe(1);
  });

  it('R-ACC-03 · dos QR concurrentes también tienen un solo ganador', async () => {
    const { pass } = await seedPass();

    const [first, second] = await Promise.all([
      consume(
        porterA,
        { kind: 'qr', qrToken: pass.qrToken },
        'req-t31-race-qr-a',
      ),
      consume(
        porterB,
        { kind: 'qr', qrToken: pass.qrToken },
        'req-t31-race-qr-b',
      ),
    ]);

    expect([first.kind, second.kind].sort()).toEqual([
      'consumed',
      'rejected',
    ]);
    const consumed = first.kind === 'consumed' ? first : second;
    const rejected = first.kind === 'rejected' ? first : second;
    if (consumed.kind !== 'consumed' || rejected.kind !== 'rejected') {
      throw new Error('La carrera QR/QR no produjo un ganador y un rechazado');
    }
    expect(rejected).toMatchObject({ reason: 'used' });
    expect(rejected.usedAt).toEqual(consumed.usedAt);
    expect(rejected.validatedByStaffId).toBe(consumed.validatedByStaffId);

    const stored = await admin.query<{
      status: string;
      used_at: Date;
      used_by_staff_id: string;
    }>(
      `SELECT status::text, used_at, used_by_staff_id
       FROM public.qr_passes WHERE id = $1`,
      [pass.passId],
    );
    expect(stored.rows[0]).toMatchObject({
      status: 'usado',
      used_at: consumed.usedAt,
      used_by_staff_id: consumed.validatedByStaffId,
    });
    const events = await admin.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.events
       WHERE entity_type = 'qr_pass' AND entity_id = $1 AND action = 'used'`,
      [pass.passId],
    );
    expect(events.rows[0].n).toBe(1);
  });

  it('R-ACC-03/R-ACC-05 · el segundo uso informa al titular del ámbito y no filtra entre ámbitos', async () => {
    const { pass } = await seedPass();
    const first = await consume(
      porterA,
      { kind: 'qr', qrToken: pass.qrToken },
      'req-t31-first-use',
    );
    if (first.kind !== 'consumed') {
      throw new Error('El primer consumo debía ser válido');
    }

    const second = await consume(
      porterB,
      { kind: 'manual', manualCode: pass.manualCode },
      'req-t31-second-use',
    );
    expect(second).toEqual({
      kind: 'rejected',
      reason: 'used',
      requestId: 'req-t31-second-use',
      usedAt: first.usedAt,
      validatedByStaffId: first.validatedByStaffId,
    });

    const otherBuilding = await consume(
      porterA,
      { kind: 'qr', qrToken: pass.qrToken },
      'req-t31-used-other-building',
      {
        buildingId: ids.otherBuilding,
        unitId: ids.otherBuildingUnit,
      },
    );
    expect(otherBuilding).toEqual({
      kind: 'rejected',
      reason: 'building_mismatch',
      requestId: 'req-t31-used-other-building',
    });

    const otherUnit = await consume(
      porterA,
      { kind: 'qr', qrToken: pass.qrToken },
      'req-t31-used-other-unit',
      {
        buildingId: ids.building,
        unitId: ids.otherUnit,
      },
    );
    expect(otherUnit).toEqual({
      kind: 'rejected',
      reason: 'unit_mismatch',
      requestId: 'req-t31-used-other-unit',
    });
  });

  it('RNF-03 · el rechazo de un pase usado responde en menos de 1 s', async () => {
    const { pass } = await seedPass();
    const first = await consume(
      porterA,
      { kind: 'qr', qrToken: pass.qrToken },
      'req-t31-latency-first',
    );
    expect(first.kind).toBe('consumed');

    const startedAt = performance.now();
    const rejected = await consume(
      porterB,
      { kind: 'manual', manualCode: pass.manualCode },
      'req-t31-latency-rejected',
    );
    const elapsedMs = performance.now() - startedAt;

    expect(rejected).toMatchObject({ kind: 'rejected', reason: 'used' });
    expect(elapsedMs).toBeLessThan(1_000);
  });

  it('R-ACC-03 · un fallo inesperado de auditoría revierte el consumo completo', async () => {
    const { pass } = await seedPass();
    const functionSignature =
      'ediflow_private.emit_operational_event(uuid, uuid, uuid, uuid, text, uuid, text, jsonb, uuid, uuid)';
    await admin.query('BEGIN');
    await admin.query('SET LOCAL ROLE ediflow_operational_audit_writer');
    await admin.query(
      `REVOKE EXECUTE ON FUNCTION ${functionSignature} FROM ediflow_app`,
    );
    await admin.query('COMMIT');

    try {
      await expect(
        consume(
          porterA,
          { kind: 'qr', qrToken: pass.qrToken },
          'req-t31-audit-rollback',
        ),
      ).rejects.toThrow(/permission denied/i);

      const stored = await admin.query<{
        status: string;
        used_at: Date | null;
        used_by_staff_id: string | null;
      }>(
        `SELECT status::text, used_at, used_by_staff_id
         FROM public.qr_passes WHERE id = $1`,
        [pass.passId],
      );
      expect(stored.rows[0]).toEqual({
        status: 'emitido',
        used_at: null,
        used_by_staff_id: null,
      });
      const events = await admin.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM public.events
         WHERE entity_type = 'qr_pass' AND entity_id = $1 AND action = 'used'`,
        [pass.passId],
      );
      expect(events.rows[0].n).toBe(0);
    } finally {
      await admin.query('BEGIN');
      await admin.query('SET LOCAL ROLE ediflow_operational_audit_writer');
      await admin.query(
        `GRANT EXECUTE ON FUNCTION ${functionSignature} TO ediflow_app`,
      );
      await admin.query('COMMIT');
    }
  });

  it('P-01 · ediflow_app no lee el validador ni consume por UPDATE directo', async () => {
    const { pass } = await seedPass();
    const beginAsPorter = async (): Promise<void> => {
      await appSql.query('BEGIN');
      await appSql.query(
        `SELECT pg_catalog.set_config('request.jwt.claims', $1, true)`,
        [
          JSON.stringify({
            sub: ids.porterAAuth,
            role: 'authenticated',
            org_id: ids.org,
            app_roles: ['porter'],
          }),
        ],
      );
    };

    try {
      await beginAsPorter();
      await expect(
        appSql.query(
          'SELECT used_by_staff_id FROM public.qr_passes WHERE id = $1',
          [pass.passId],
        ),
      ).rejects.toMatchObject({ code: '42501' });
      await appSql.query('ROLLBACK');

      await beginAsPorter();
      await expect(
        appSql.query(
          `UPDATE public.qr_passes
           SET status = 'usado', used_at = now(), used_by_staff_id = $1
           WHERE id = $2`,
          [ids.porterAStaff, pass.passId],
        ),
      ).rejects.toMatchObject({ code: '42501' });
      await appSql.query('ROLLBACK');

      const stored = await admin.query<{
        status: string;
        used_at: Date | null;
        used_by_staff_id: string | null;
      }>(
        `SELECT status::text, used_at, used_by_staff_id
         FROM public.qr_passes WHERE id = $1`,
        [pass.passId],
      );
      expect(stored.rows[0]).toEqual({
        status: 'emitido',
        used_at: null,
        used_by_staff_id: null,
      });
    } catch (error) {
      await appSql.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  });
});

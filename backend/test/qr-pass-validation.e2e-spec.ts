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
  QrPassDeclaredScope,
  QrPassPresentation,
  QrPassValidationResult,
} from '../src/models/qr-pass.dto.js';
import { AuditService } from '../src/services/audit.service.js';
import {
  deriveQrPassMaterial,
  NodeQrPassEntropy,
  QrPassService,
} from '../src/services/qr-passes.service.js';
import { RlsContextService } from '../src/services/rls-context.service.js';

// T-30 · aceptación por RlsContextService.run + QrPassService.validate +
// PostgreSQL real en base desechable. Cubre lookup por hash, turno, ámbito,
// ventana, estados y convergencia QR/manual sin exponer nonce ni hashes.

const TEST_SECRET = 't30-test-only-secret-no-productivo-0123456789';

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
  porterPerson: randomUUID(),
  porterAccount: randomUUID(),
  porterAuth: randomUUID(),
  noShiftPerson: randomUUID(),
  noShiftAccount: randomUUID(),
  noShiftAuth: randomUUID(),
  porterStaff: randomUUID(),
  otherBuildingStaff: randomUUID(),
  noShiftStaff: randomUUID(),
  porterShift: randomUUID(),
  otherBuildingShift: randomUUID(),
};

const visitIds = {
  current: randomUUID(),
  expired: randomUUID(),
  future: randomUUID(),
  used: randomUUID(),
  revoked: randomUUID(),
};

function material(nonceByte: number) {
  const passId = `00000000-0000-4000-8000-${nonceByte.toString().padStart(12, '0')}`;
  const nonce = Buffer.alloc(16, nonceByte).toString('base64url');
  return {
    passId,
    nonce,
    ...deriveQrPassMaterial(TEST_SECRET, passId, nonce),
  };
}

const passes = {
  current: material(1),
  expired: material(2),
  future: material(3),
  used: material(4),
  revoked: material(5),
};

const porter: AuthenticatedUser = {
  authUserId: ids.porterAuth,
  accountId: ids.porterAccount,
  personId: ids.porterPerson,
  orgId: ids.org,
  roles: ['porter'],
};

const noShiftPorter: AuthenticatedUser = {
  authUserId: ids.noShiftAuth,
  accountId: ids.noShiftAccount,
  personId: ids.noShiftPerson,
  orgId: ids.org,
  roles: ['porter'],
};

const ownScope: QrPassDeclaredScope = {
  buildingId: ids.building,
  unitId: ids.unit,
};

describe('T-30 · R-ACC-04/R-ACC-05/R-ACC-06 · validate', () => {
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
    databaseName = `ediflow_t30_${randomUUID().replaceAll('-', '')}`;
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

    await seedFixtures();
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

  async function seedFixtures(): Promise<void> {
    await admin.query('BEGIN');
    try {
      await admin.query(
        'INSERT INTO public.organizations (id, name) VALUES ($1, $2)',
        [ids.org, `T-30 ${ids.org}`],
      );
      await admin.query(
        `INSERT INTO public.roles (code, name, is_active) VALUES
         ('admin', 'Admin T-30', true),
         ('porter', 'Porter T-30', true),
         ('resident', 'Resident T-30', true)`,
      );
      await admin.query(
        `INSERT INTO public.buildings
         (id, org_id, name, address, is_active) VALUES
         ($1, $3, 'Edificio T-30', 'Fixture', true),
         ($2, $3, 'Otro edificio T-30', 'Fixture', true)`,
        [ids.building, ids.otherBuilding, ids.org],
      );
      await admin.query(
        `INSERT INTO public.units
         (id, org_id, building_id, code, is_active) VALUES
         ($1, $4, $5, 'T30-A', true),
         ($2, $4, $5, 'T30-B', true),
         ($3, $4, $6, 'T30-C', true)`,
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
         ($1, $4, 'Residente T-30', true),
         ($2, $4, 'Porter T-30', true),
         ($3, $4, 'Sin turno T-30', true)`,
        [
          ids.residentPerson,
          ids.porterPerson,
          ids.noShiftPerson,
          ids.org,
        ],
      );
      await admin.query(
        `INSERT INTO public.accounts
         (id, org_id, person_id, auth_user_id, is_active, updated_at) VALUES
         ($1, $2, $3, $4, true, now()),
         ($5, $2, $6, $7, true, now()),
         ($8, $2, $9, $10, true, now())`,
        [
          ids.residentAccount,
          ids.org,
          ids.residentPerson,
          ids.residentAuth,
          ids.porterAccount,
          ids.porterPerson,
          ids.porterAuth,
          ids.noShiftAccount,
          ids.noShiftPerson,
          ids.noShiftAuth,
        ],
      );
      await admin.query(
        `INSERT INTO public.account_roles (org_id, account_id, role_code) VALUES
         ($1, $2, 'resident'), ($1, $3, 'porter'), ($1, $4, 'porter')`,
        [
          ids.org,
          ids.residentAccount,
          ids.porterAccount,
          ids.noShiftAccount,
        ],
      );
      await admin.query(
        `INSERT INTO public.staff
         (id, org_id, building_id, person_id, position, is_active) VALUES
         ($1, $2, $3, $4, 'Portería', true),
         ($5, $2, $6, $4, 'Portería', true),
         ($7, $2, $3, $8, 'Portería', true)`,
        [
          ids.porterStaff,
          ids.org,
          ids.building,
          ids.porterPerson,
          ids.otherBuildingStaff,
          ids.otherBuilding,
          ids.noShiftStaff,
          ids.noShiftPerson,
        ],
      );
      await admin.query(
        `INSERT INTO public.shifts
         (id, org_id, building_id, staff_id, starts_at, ends_at) VALUES
         ($1, $2, $3, $4, now() - interval '1 hour', now() + interval '2 hours'),
         ($5, $2, $6, $7, now() - interval '1 hour', now() + interval '2 hours')`,
        [
          ids.porterShift,
          ids.org,
          ids.building,
          ids.porterStaff,
          ids.otherBuildingShift,
          ids.otherBuilding,
          ids.otherBuildingStaff,
        ],
      );

      await seedVisit(visitIds.current, 'current');
      await seedVisit(visitIds.expired, 'expired');
      await seedVisit(visitIds.future, 'future');
      await seedVisit(visitIds.used, 'current');
      await seedVisit(visitIds.revoked, 'current');

      await admin.query(
        'ALTER TABLE public.qr_passes DISABLE TRIGGER qr_passes_issue_guard',
      );
      await seedPass(passes.current, visitIds.current, 'emitido');
      await seedPass(passes.expired, visitIds.expired, 'vencido');
      await seedPass(passes.future, visitIds.future, 'emitido');
      await seedPass(passes.used, visitIds.used, 'usado');
      await seedPass(passes.revoked, visitIds.revoked, 'revocado');
      await admin.query(
        'ALTER TABLE public.qr_passes ENABLE TRIGGER qr_passes_issue_guard',
      );

      await admin.query('COMMIT');
    } catch (error) {
      await admin.query('ROLLBACK');
      throw error;
    }
  }

  async function seedVisit(
    id: string,
    window: 'current' | 'expired' | 'future',
  ): Promise<void> {
    const windows = {
      current: ["now() - interval '2 hours'", "now() + interval '2 hours'"],
      expired: ["now() - interval '3 hours'", "now() - interval '2 hours'"],
      future: ["now() + interval '1 hour'", "now() + interval '2 hours'"],
    } as const;
    const [validFrom, validTo] = windows[window];
    await admin.query(
      `INSERT INTO public.visits
       (id, org_id, building_id, unit_id, authorized_by_person_id,
        visitor_name, reason, valid_from, valid_to, status)
       VALUES ($1, $2, $3, $4, $5, 'Visitante T-30', 'Fixture T-30',
               ${validFrom}, ${validTo}, 'programada')`,
      [id, ids.org, ids.building, ids.unit, ids.residentPerson],
    );
  }

  async function seedPass(
    pass: ReturnType<typeof material>,
    visitId: string,
    status: 'emitido' | 'usado' | 'vencido' | 'revocado',
  ): Promise<void> {
    await admin.query(
      `INSERT INTO public.qr_passes
       (id, org_id, building_id, unit_id, visit_id, token_hash, nonce,
        manual_code_hash, valid_from, valid_to, used_at, status)
       SELECT $1, v.org_id, v.building_id, v.unit_id, v.id,
              $2, $3, $4, v.valid_from, v.valid_to,
              CASE WHEN $5 = 'usado' THEN now() - interval '30 minutes' ELSE NULL END,
              $5::qr_pass_status
       FROM public.visits v WHERE v.id = $6`,
      [
        pass.passId,
        pass.tokenHash,
        pass.nonce,
        pass.manualCodeHash,
        status,
        visitId,
      ],
    );
  }

  async function validate(
    presentation: QrPassPresentation,
    requestId: string,
    scope: QrPassDeclaredScope = ownScope,
    actor: AuthenticatedUser = porter,
  ): Promise<QrPassValidationResult> {
    return rls.run(actor, (tx) =>
      service.validate(tx, actor, presentation, scope, requestId),
    );
  }

  it('R-ACC-06 · un carácter alterado se rechaza como manipulado', async () => {
    const token = passes.current.qrToken;
    const tampered = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;

    const result = await validate(
      { kind: 'qr', qrToken: tampered },
      'req-t30-tampered',
    );

    expect(result).toMatchObject({
      kind: 'rejected',
      reason: 'tampered',
      requestId: 'req-t30-tampered',
    });
  });

  it('R-ACC-06 · una firma válida obtiene el pase real por hash', async () => {
    const result = await validate(
      { kind: 'qr', qrToken: passes.current.qrToken },
      'req-t30-valid-qr',
    );

    expect(result).toEqual({
      kind: 'valid',
      requestId: 'req-t30-valid-qr',
      passId: passes.current.passId,
      orgId: ids.org,
      buildingId: ids.building,
      unitId: ids.unit,
      visitId: visitIds.current,
      actorPersonId: ids.porterPerson,
    });
  });

  it('R-ACC-04 · un pase vencido se rechaza con expired', async () => {
    const result = await validate(
      { kind: 'qr', qrToken: passes.expired.qrToken },
      'req-t30-expired',
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'expired',
      requestId: 'req-t30-expired',
    });
  });

  it('R-ACC-04 · un pase antes de su ventana se rechaza con not_yet_valid', async () => {
    const result = await validate(
      { kind: 'qr', qrToken: passes.future.qrToken },
      'req-t30-future',
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'not_yet_valid',
      requestId: 'req-t30-future',
    });
  });

  it('R-ACC-03 · un pase consumido devuelve used y la hora del primer uso', async () => {
    const result = await validate(
      { kind: 'qr', qrToken: passes.used.qrToken },
      'req-t30-used',
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'used',
      requestId: 'req-t30-used',
      usedAt: expect.any(Date),
    });
  });

  it('R-ACC-04 · un pase revocado se rechaza con revoked', async () => {
    const result = await validate(
      { kind: 'qr', qrToken: passes.revoked.qrToken },
      'req-t30-revoked',
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'revoked',
      requestId: 'req-t30-revoked',
    });
  });

  it('R-ACC-05 · otro edificio se rechaza con building_mismatch', async () => {
    const result = await validate(
      { kind: 'qr', qrToken: passes.current.qrToken },
      'req-t30-building-mismatch',
      {
        buildingId: ids.otherBuilding,
        unitId: ids.otherBuildingUnit,
      },
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'building_mismatch',
      requestId: 'req-t30-building-mismatch',
    });
  });

  it('R-ACC-05 · otra unidad del mismo edificio se rechaza con unit_mismatch', async () => {
    const result = await validate(
      { kind: 'qr', qrToken: passes.current.qrToken },
      'req-t30-unit-mismatch',
      {
        buildingId: ids.building,
        unitId: ids.otherUnit,
      },
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'unit_mismatch',
      requestId: 'req-t30-unit-mismatch',
    });
  });

  it('RN-16 · portería sin turno vigente recibe no_active_shift', async () => {
    const result = await validate(
      { kind: 'qr', qrToken: passes.current.qrToken },
      'req-t30-no-shift',
      ownScope,
      noShiftPorter,
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'no_active_shift',
      requestId: 'req-t30-no-shift',
    });
  });

  it('R-ACC-07 · un código manual sin seis dígitos es malformed', async () => {
    const result = await validate(
      { kind: 'manual', manualCode: '12345' },
      'req-t30-manual-malformed',
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'malformed',
      requestId: 'req-t30-manual-malformed',
    });
  });

  it('R-ACC-07 · el código manual válido obtiene el mismo pase que el QR', async () => {
    const result = await validate(
      { kind: 'manual', manualCode: passes.current.manualCode },
      'req-t30-valid-manual',
    );

    expect(result).toEqual({
      kind: 'valid',
      requestId: 'req-t30-valid-manual',
      passId: passes.current.passId,
      orgId: ids.org,
      buildingId: ids.building,
      unitId: ids.unit,
      visitId: visitIds.current,
      actorPersonId: ids.porterPerson,
    });
  });

  it('R-ACC-07 · un código manual inexistente devuelve not_found', async () => {
    const result = await validate(
      { kind: 'manual', manualCode: '000000' },
      'req-t30-manual-not-found',
    );

    expect(result).toEqual({
      kind: 'rejected',
      reason: 'not_found',
      requestId: 'req-t30-manual-not-found',
    });
  });

  it('P-01 · inspect_qr_pass es VOLATILE/DEFINER del writer con EXECUTE mínimo', async () => {
    const result = await admin.query<{
      owner: string;
      prosecdef: boolean;
      provolatile: string;
      proconfig: string[] | null;
      app_exec: boolean;
      writer_exec: boolean;
      anon_exec: boolean;
      authenticated_exec: boolean;
      service_role_exec: boolean;
    }>(
      `SELECT pg_catalog.pg_get_userbyid(p.proowner) AS owner,
              p.prosecdef, p.provolatile, p.proconfig,
              has_function_privilege('ediflow_app', p.oid, 'EXECUTE') AS app_exec,
              has_function_privilege('ediflow_qr_pass_writer', p.oid, 'EXECUTE') AS writer_exec,
              has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_exec,
              has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_exec
       FROM pg_catalog.pg_proc p
       JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'ediflow_private'
         AND p.proname = 'inspect_qr_pass'`,
    );

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      owner: 'ediflow_qr_pass_writer',
      prosecdef: true,
      provolatile: 'v',
      app_exec: true,
      writer_exec: true,
      anon_exec: false,
      authenticated_exec: false,
      service_role_exec: false,
    });
    expect(result.rows[0].proconfig).toContain('search_path=pg_catalog, pg_temp');
  });
});

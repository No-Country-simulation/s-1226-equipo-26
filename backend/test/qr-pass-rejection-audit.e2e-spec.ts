import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { Logger } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { parse } from 'dotenv';
import { Client } from 'pg';
import {
  afterAll,
  beforeAll,
  afterEach,
  describe,
  expect,
  it,
  vi,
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

// T-32 (R-ACC-09) sobre el servicio real, RlsContextService y PostgreSQL en
// base desechable: los rechazos identificables dejan evento en la bitácora con
// el ámbito real del pase y el declarado, y los irreconocibles solo dejan un
// log técnico con requestId y categoría, sin token, código, nonce ni hashes.

const TEST_SECRET = 't32-test-only-secret-no-productivo-0123456789';

const ids = {
  org: randomUUID(),
  otherOrg: randomUUID(),
  building: randomUUID(),
  otherBuilding: randomUUID(),
  unit: randomUUID(),
  otherUnit: randomUUID(),
  otherBuildingUnit: randomUUID(),
  residentPerson: randomUUID(),
  porterAPerson: randomUUID(),
  porterBPerson: randomUUID(),
  porterAAccount: randomUUID(),
  porterBAccount: randomUUID(),
  porterAAuth: randomUUID(),
  porterBAuth: randomUUID(),
  porterAStaff: randomUUID(),
  porterBStaff: randomUUID(),
  porterAOtherStaff: randomUUID(),
  porterAShift: randomUUID(),
  porterBShift: randomUUID(),
  porterAOtherShift: randomUUID(),
  foreignPerson: randomUUID(),
  foreignAuth: randomUUID(),
  foreignAccount: randomUUID(),
  foreignBuilding: randomUUID(),
  foreignUnit: randomUUID(),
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

const otherBuildingScope: QrPassDeclaredScope = {
  buildingId: ids.otherBuilding,
  unitId: ids.otherBuildingUnit,
};

const otherUnitScope: QrPassDeclaredScope = {
  buildingId: ids.building,
  unitId: ids.otherUnit,
};

interface EventRow {
  entity_type: string;
  entity_id: string;
  action: string;
  payload: Record<string, unknown>;
  actor_person_id: string;
  org_id: string;
  building_id: string | null;
  unit_id: string | null;
}

interface SeededPass {
  visitId: string;
  passId: string;
  qrToken: string;
  manualCode: string;
  nonce: string;
}

let sequence = 300;
function material() {
  sequence += 1;
  const passId = `00000000-0000-4000-8000-${sequence
    .toString()
    .padStart(12, '0')}`;
  const nonce = Buffer.alloc(16, sequence).toString('base64url');
  return { passId, nonce, ...deriveQrPassMaterial(TEST_SECRET, passId, nonce) };
}

describe('T-32 · R-ACC-09 · rechazos identificables auditados', () => {
  let root: Client;
  let admin: Client;
  let app: PrismaClient;
  let rls: RlsContextService;
  let service: QrPassService;
  let databaseName: string;
  let warnSpy: ReturnType<typeof vi.spyOn>;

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
    databaseName = `ediflow_t32_${randomUUID().replaceAll('-', '')}`;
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

  afterEach(() => {
    warnSpy?.mockRestore();
  });

  afterAll(async () => {
    await app?.$disconnect().catch(() => undefined);
    await admin?.end().catch(() => undefined);
    if (root && databaseName) {
      await root
        .query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`)
        .catch(() => undefined);
    }
    await root?.end().catch(() => undefined);
  });

  async function seedFixtures(): Promise<void> {
    await admin.query(
      `INSERT INTO public.organizations (id, name) VALUES
       ($1, $2), ($3, $4)`,
      [ids.org, `T-32 ${ids.org}`, ids.otherOrg, `T-32 otra ${ids.otherOrg}`],
    );
    await admin.query(
      `INSERT INTO public.roles (code, name, is_active) VALUES
       ('admin', 'Admin T-32', true),
       ('porter', 'Porter T-32', true),
       ('resident', 'Resident T-32', true)`,
    );
    await admin.query(
      `INSERT INTO public.buildings (id, org_id, name, address, is_active)
       VALUES ($1, $3, 'Edificio T-32', 'Fixture', true),
              ($2, $3, 'Otro edificio T-32', 'Fixture', true),
              ($4, $5, 'Edificio ajeno T-32', 'Fixture', true)`,
      [
        ids.building,
        ids.otherBuilding,
        ids.org,
        ids.foreignBuilding,
        ids.otherOrg,
      ],
    );
    await admin.query(
      `INSERT INTO public.units (id, org_id, building_id, code, is_active)
       VALUES ($1, $4, $5, 'T32-A', true),
              ($2, $4, $5, 'T32-B', true),
              ($3, $4, $6, 'T32-C', true)`,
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
      `INSERT INTO public.units (id, org_id, building_id, code, is_active)
       VALUES ($1, $2, $3, 'T32-X', true)`,
      [ids.foreignUnit, ids.otherOrg, ids.foreignBuilding],
    );
    await admin.query(
      `INSERT INTO public.people (id, org_id, full_name, is_active) VALUES
       ($1, $4, 'Residente T-32', true),
       ($2, $4, 'Porter A T-32', true),
       ($3, $4, 'Porter B T-32', true)`,
      [ids.residentPerson, ids.porterAPerson, ids.porterBPerson, ids.org],
    );
    await admin.query(
      `INSERT INTO public.people (id, org_id, full_name, is_active)
       VALUES ($1, $2, 'Ajeno T-32', true)`,
      [ids.foreignPerson, ids.otherOrg],
    );
    await admin.query(
      `INSERT INTO public.accounts
       (id, org_id, person_id, auth_user_id, is_active, updated_at) VALUES
       ($1, $4, $5, $6, true, now()),
       ($2, $4, $7, $8, true, now()),
       ($3, $9, $10, $11, true, now())`,
      [
        ids.porterAAccount,
        ids.porterBAccount,
        ids.foreignAccount,
        ids.org,
        ids.porterAPerson,
        ids.porterAAuth,
        ids.porterBPerson,
        ids.porterBAuth,
        ids.otherOrg,
        ids.foreignPerson,
        ids.foreignAuth,
      ],
    );
    await admin.query(
      `INSERT INTO public.account_roles (org_id, account_id, role_code)
       VALUES ($1, $2, 'porter'), ($1, $3, 'porter'), ($4, $5, 'resident')`,
      [
        ids.org,
        ids.porterAAccount,
        ids.porterBAccount,
        ids.otherOrg,
        ids.foreignAccount,
      ],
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

  // La emisión controlada ya está probada en T-11: aquí se siembra el estado
  // exacto del pase y se suspende solo el guard de emisión.
  async function seedPass(options: {
    window: 'current' | 'future' | 'past';
    status?: 'emitido' | 'revocado';
    org?: string;
  }): Promise<SeededPass> {
    const orgId = options.org ?? ids.org;
    const pass = material();
    const visitId = randomUUID();
    const windows = {
      current: ["now() - interval '1 hour'", "now() + interval '1 hour'"],
      future: ["now() + interval '1 hour'", "now() + interval '2 hours'"],
      past: ["now() - interval '2 hours'", "now() - interval '1 hour'"],
    } as const;
    const [from, to] = windows[options.window];
    const buildingId =
      orgId === ids.org ? ids.building : ids.foreignBuilding;
    const unitId = orgId === ids.org ? ids.unit : ids.foreignUnit;
    const authorId =
      orgId === ids.org ? ids.residentPerson : ids.foreignPerson;

    await admin.query('BEGIN');
    try {
      await admin.query(
        `INSERT INTO public.visits
         (id, org_id, building_id, unit_id, authorized_by_person_id,
          visitor_name, reason, valid_from, valid_to, status)
         VALUES ($1, $2, $3, $4, $5, 'Visitante T-32', 'Fixture T-32',
                 ${from}, ${to}, 'programada')`,
        [visitId, orgId, buildingId, unitId, authorId],
      );
      await admin.query(
        'ALTER TABLE public.qr_passes DISABLE TRIGGER qr_passes_issue_guard',
      );
      await admin.query(
        `INSERT INTO public.qr_passes
         (id, org_id, building_id, unit_id, visit_id, token_hash, nonce,
          manual_code_hash, valid_from, valid_to, status)
         SELECT $1, v.org_id, v.building_id, v.unit_id, v.id,
                $2, $3, $4, v.valid_from, v.valid_to,
                $6::text::public.qr_pass_status
         FROM public.visits v WHERE v.id = $5`,
        [
          pass.passId,
          pass.tokenHash,
          pass.nonce,
          pass.manualCodeHash,
          visitId,
          options.status ?? 'emitido',
        ],
      );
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
      passId: pass.passId,
      qrToken: pass.qrToken,
      manualCode: pass.manualCode,
      nonce: pass.nonce,
    };
  }

  function validate(
    presentation: QrPassPresentation,
    requestId: string,
    scope: QrPassDeclaredScope = ownScope,
    actor: AuthenticatedUser = porterA,
  ): Promise<QrPassValidationResult> {
    return rls.run(actor, (tx) =>
      service.validate(tx, actor, presentation, scope, requestId),
    );
  }

  async function readEvents(passId: string): Promise<EventRow[]> {
    const result = await admin.query<EventRow>(
      `SELECT entity_type, entity_id, action, payload, actor_person_id,
              org_id, building_id, unit_id
       FROM public.events
       WHERE entity_type = 'qr_pass' AND entity_id = $1
       ORDER BY action`,
      [passId],
    );
    return result.rows;
  }

  async function expectRejectionEvent(
    pass: SeededPass,
    reason: string,
    scope: QrPassDeclaredScope,
  ): Promise<void> {
    const events = await readEvents(pass.passId);
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      entity_type: 'qr_pass',
      entity_id: pass.passId,
      action: 'rejected',
      payload: {
        reason,
        declaredBuildingId: scope.buildingId,
        declaredUnitId: scope.unitId,
      },
      actor_person_id: ids.porterAPerson,
      org_id: ids.org,
      building_id: ids.building,
      unit_id: ids.unit,
    });
  }

  it('R-ACC-09 · rechazo entre edificios persiste el evento con el ámbito real del pase (TC-QR-04)', async () => {
    const pass = await seedPass({ window: 'current' });

    const result = await validate(
      { kind: 'qr', qrToken: pass.qrToken },
      'req-t32-building',
      otherBuildingScope,
    );

    expect(result).toMatchObject({
      kind: 'rejected',
      reason: 'building_mismatch',
      requestId: 'req-t32-building',
    });
    await expectRejectionEvent(pass, 'building_mismatch', otherBuildingScope);
  });

  it('R-ACC-09 · rechazo antes de la ventana persiste su motivo (TC-QR-06)', async () => {
    const pass = await seedPass({ window: 'future' });

    const result = await validate(
      { kind: 'qr', qrToken: pass.qrToken },
      'req-t32-not-yet-valid',
    );

    expect(result).toMatchObject({
      kind: 'rejected',
      reason: 'not_yet_valid',
    });
    await expectRejectionEvent(pass, 'not_yet_valid', ownScope);
  });

  it('R-ACC-09 · pase vencido, revocado y de otra unidad dejan su rechazo auditado', async () => {
    const expired = await seedPass({ window: 'past' });
    expect(
      await validate(
        { kind: 'qr', qrToken: expired.qrToken },
        'req-t32-expired',
      ),
    ).toMatchObject({ kind: 'rejected', reason: 'expired' });
    await expectRejectionEvent(expired, 'expired', ownScope);

    const revoked = await seedPass({ window: 'current', status: 'revocado' });
    expect(
      await validate(
        { kind: 'manual', manualCode: revoked.manualCode },
        'req-t32-revoked',
      ),
    ).toMatchObject({ kind: 'rejected', reason: 'revoked' });
    await expectRejectionEvent(revoked, 'revoked', ownScope);

    const otherUnit = await seedPass({ window: 'current' });
    expect(
      await validate(
        { kind: 'qr', qrToken: otherUnit.qrToken },
        'req-t32-unit',
        otherUnitScope,
      ),
    ).toMatchObject({ kind: 'rejected', reason: 'unit_mismatch' });
    await expectRejectionEvent(otherUnit, 'unit_mismatch', otherUnitScope);
  });

  it('R-ACC-09 · el segundo uso y el perdedor de una carrera dejan su rechazo auditado', async () => {
    const pass = await seedPass({ window: 'current' });

    const [first, second] = await Promise.all([
      rls.run(porterA, (tx) =>
        service.consume(
          tx,
          porterA,
          { kind: 'qr', qrToken: pass.qrToken },
          ownScope,
          'req-t32-race-a',
        ),
      ),
      rls.run(porterB, (tx) =>
        service.consume(
          tx,
          porterB,
          { kind: 'manual', manualCode: pass.manualCode },
          ownScope,
          'req-t32-race-b',
        ),
      ),
    ]);

    const kinds = [first.kind, second.kind].sort();
    expect(kinds).toEqual(['consumed', 'rejected']);
    const rejected = first.kind === 'rejected' ? first : second;
    expect(rejected).toMatchObject({ reason: 'used' });

    const events = await readEvents(pass.passId);
    expect(events.map((event) => event.action).sort()).toEqual([
      'rejected',
      'used',
    ]);
    const rejection = events.find((event) => event.action === 'rejected');
    expect(rejection?.payload).toMatchObject({ reason: 'used' });
    expect(rejection?.building_id).toBe(ids.building);
    expect(rejection?.unit_id).toBe(ids.unit);
  });

  it('R-ACC-09 · manipulados, inexistentes y de otra org no generan evento de dominio', async () => {
    warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const tampered = await seedPass({ window: 'current' });
    const foreign = await seedPass({ window: 'current', org: ids.otherOrg });

    const tamperedToken = `${tampered.qrToken.slice(0, -1)}${
      tampered.qrToken.endsWith('A') ? 'B' : 'A'
    }`;
    expect(
      await validate(
        { kind: 'qr', qrToken: tamperedToken },
        'req-t32-tampered',
      ),
    ).toMatchObject({ kind: 'rejected', reason: 'tampered' });

    expect(
      await validate(
        { kind: 'manual', manualCode: '000000' },
        'req-t32-not-found',
      ),
    ).toMatchObject({ kind: 'rejected', reason: 'not_found' });

    expect(
      await validate(
        { kind: 'qr', qrToken: foreign.qrToken },
        'req-t32-foreign',
      ),
    ).toMatchObject({ kind: 'rejected', reason: 'not_found' });

    expect(await readEvents(tampered.passId)).toEqual([]);
    // El pase de otra organización es irreconocible: ni evento ni fuga.
    expect(await readEvents(foreign.passId)).toEqual([]);

    const logged = warnSpy.mock.calls
      .map((args: unknown[]) => args.map(String).join(' '))
      .join('\n');
    expect(logged).toContain('req-t32-tampered');
    expect(logged).toContain('tampered');
    expect(logged).toContain('req-t32-not-found');
    expect(logged).toContain('not_found');
    expect(logged).toContain('req-t32-foreign');
    for (const secret of [
      tampered.qrToken,
      tampered.manualCode,
      tampered.nonce,
      foreign.qrToken,
      foreign.nonce,
    ]) {
      expect(logged).not.toContain(secret);
    }
  });
});

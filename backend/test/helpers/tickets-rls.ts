/**
 * Helper E2E para pruebas SQL/RLS y auditoría operativa de tickets contra
 * PostgreSQL desechable (sin BYPASSRLS en `app`).
 *
 * Qué usar al escribir un test nuevo (API recomendada):
 * 1. `createTicketsRlsTemplate` / `dropTicketsRlsTemplate` en `beforeAll`/`afterAll`
 *    y `withDisposableDatabase(async (admin, app) => ...)` por test.
 * 2. `seedTicketScenario(admin, opts)` para sembrar org, edificio, unidad
 *    (o `unit: null` para área común), actor, ticket/comentario opcionales y
 *    entidades extra. No repitas UUIDs ni llamadas manuales a `seedFixture`.
 * 3. `withVerifiedActor(app, fx.actor, run)` para abrir transacción con claims
 *    JWT y comprobar `ediflow_app`, `bypassrls = false`, RLS activo en
 *    `tickets`/`ticket_comments` y `current_account()`.
 * 4. `expectUnitAccess` / `expectBuildingAccess` para verificar ámbito y
 *    `captureQueryError` para probar rechazos (`42501`, `P0001`, etc.).
 *
 * Notas para mantener el helper sano:
 * - `actor.shift` crea automáticamente el `staff` activo en el edificio del
 *   turno; pasa `actor.staff` explícito solo si pruebas `isActive: false` o
 *   portería sin turno.
 * - Pasa explícito en el test todo valor que define la regla bajo prueba (DAMP);
 *   deja los defaults para ruido (UUIDs, nombres, fechas estándar).
 * - Los `seed*` atómicos y `seedFixture` son piezas internas: úsalos solo
 *   dentro de `extra(seed, ctx)` o en casos sin actor (p. ej. rol `postgres`).
 *
 * @example
 * // 1) Residente con membresía vigente en unidad:
 * const fx = await seedTicketScenario(admin, {
 *   label: 'resident insert unidad',
 *   actor: { role: 'resident', membership: VALID_MEMBERSHIP_WINDOW },
 * });
 * await withVerifiedActor(app, fx.actor, async () => {
 *   await expectUnitAccess(app, fx.orgId, fx.buildingId, fx.unitId, 'resident', true);
 *   // INSERT/SELECT con app...
 * });
 *
 * @example
 * // 2) Área común (`unit: null`, `fx.unitId` se tipa como `null`):
 * const fx = await seedTicketScenario(admin, {
 *   label: 'porter área común',
 *   unit: null,
 *   actor: { role: 'porter', shift: VALID_SHIFT_WINDOW },
 *   ticket: true,
 * });
 * await withVerifiedActor(app, fx.actor, () =>
 *   expectBuildingAccess(app, fx.orgId, fx.buildingId, 'porter', true),
 * );
 *
 * @example
 * // 3) Rechazo con entidades extra (otra unidad / otra persona):
 * const otherUnitId = randomUUID();
 * const fx = await seedTicketScenario(admin, {
 *   label: 'resident sin acceso a otra unidad',
 *   extraUnits: [{ id: otherUnitId, code: 'U-OTHER' }],
 *   actor: { role: 'resident', membership: VALID_MEMBERSHIP_WINDOW },
 * });
 * const { error } = await captureQueryError(() =>
 *   withVerifiedActor(app, fx.actor, () => app.query('INSERT ...', [otherUnitId])),
 * );
 * expect(error).toMatchObject({ code: '42501' });
 */

import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

import { Client } from 'pg';
import { expect } from 'vitest';

import { loadLocalDatabaseConfig } from './e2e-database.js';

export type TicketAppRole = 'admin' | 'resident' | 'porter';

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const DEFAULT_TICKET_DATES = {
  createdAt: '2099-01-02T03:04:05.678Z',
  updatedAt: '2099-01-02T04:05:06.789Z',
  slaDueAt: '2099-01-03T03:04:05.678Z',
  commentCreatedAt: '2099-01-02T04:05:06.789Z',
} as const;

export const VALID_SHIFT_WINDOW = {
  startsAt: '2020-01-01T00:00:00Z',
  endsAt: '2999-01-01T00:00:00Z',
} as const;

export const EXPIRED_SHIFT_WINDOW = {
  startsAt: '2000-01-01T00:00:00Z',
  endsAt: '2001-01-01T00:00:00Z',
} as const;

export const VALID_MEMBERSHIP_WINDOW = {
  validFrom: '2000-01-01',
  validTo: null as string | null,
} as const;

export const EXPIRED_MEMBERSHIP_WINDOW = {
  validFrom: '2000-01-01',
  validTo: '2001-01-01',
} as const;

export interface StoredTicket {
  id: string;
  org_id: string;
  building_id: string;
  unit_id: string;
  created_by_person_id: string;
  assigned_to_person_id: string | null;
  type: string;
  priority: string;
  status: string;
  title: string;
  description: string;
  created_at: Date;
  updated_at: Date;
  sla_due_at: Date;
  resolved_at: Date | null;
}

export interface TicketSeed {
  id: string;
  orgId: string;
  buildingId: string;
  unitId: string | null;
  createdByPersonId: string;
  type: string;
  priority: string;
  status: string;
  title: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  slaDueAt: string;
  resolvedAt?: string | null;
  assignedToPersonId?: string | null;
}

export interface CommentSeed {
  id: string;
  orgId: string;
  buildingId: string;
  unitId: string | null;
  ticketId: string;
  authorPersonId: string;
  content: string;
  createdAt: string;
}

type LocalConfig = ReturnType<typeof loadLocalDatabaseConfig>;

let cachedConfig: LocalConfig | undefined;
let templateDatabaseName: string | undefined;
let templateMigrationCount: number | undefined;

function localConfig(): LocalConfig {
  if (!cachedConfig) {
    const config = loadLocalDatabaseConfig();
    const url = new URL(config.directUrl);
    if (url.hostname !== '127.0.0.1' || url.port !== '54322') {
      throw new Error('Se requiere PostgreSQL real en 127.0.0.1:54322');
    }
    cachedConfig = config;
  }
  return cachedConfig;
}

function databaseUrl(config: LocalConfig, databaseName: string): URL {
  const url = new URL(config.directUrl);
  url.pathname = `/${databaseName}`;
  return url;
}

function maintenanceUrl(config: LocalConfig): URL {
  const url = new URL(config.directUrl);
  url.pathname = '/template1';
  return url;
}

async function withMaintenanceClient<T>(
  run: (root: Client) => Promise<T>,
): Promise<T> {
  const root = new Client({
    connectionString: maintenanceUrl(localConfig()).toString(),
  });
  try {
    await root.connect();
    return await run(root);
  } finally {
    await root.end().catch(() => undefined);
  }
}

function deployMigrations(disposableUrl: string): void {
  const npmCli = process.env.npm_execpath;
  if (!npmCli) {
    throw new Error('Ejecutá este spec con npm run test:e2e');
  }

  const result = spawnSync(process.execPath, [npmCli, 'run', 'db:deploy'], {
    cwd: path.resolve('.'),
    env: {
      ...process.env,
      DIRECT_URL: disposableUrl,
      DATABASE_URL: disposableUrl,
    },
    stdio: 'inherit',
    timeout: 120_000,
  });

  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`db:deploy terminó con código ${result.status}`);
  }
}

async function migrationCount(admin: Client): Promise<number> {
  const result = await admin.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM public."_prisma_migrations"',
  );
  const count = result.rows[0]?.n;
  if (typeof count !== 'number') {
    throw new Error('No se pudo verificar la cadena de migraciones');
  }
  return count;
}

async function assertEmptyTemplate(admin: Client): Promise<void> {
  const result = await admin.query<Record<string, number>>(`
    SELECT
      (SELECT count(*)::int FROM public.organizations) AS organizations,
      (SELECT count(*)::int FROM public.roles) AS roles,
      (SELECT count(*)::int FROM public.buildings) AS buildings,
      (SELECT count(*)::int FROM public.units) AS units,
      (SELECT count(*)::int FROM public.people) AS people,
      (SELECT count(*)::int FROM public.accounts) AS accounts,
      (SELECT count(*)::int FROM public.account_roles) AS account_roles,
      (SELECT count(*)::int FROM public.unit_memberships) AS unit_memberships,
      (SELECT count(*)::int FROM public.staff) AS staff,
      (SELECT count(*)::int FROM public.shifts) AS shifts,
      (SELECT count(*)::int FROM public.tickets) AS tickets,
      (SELECT count(*)::int FROM public.ticket_comments) AS ticket_comments
  `);
  const nonEmpty = Object.entries(result.rows[0] ?? {}).filter(
    ([, count]) => count !== 0,
  );
  if (nonEmpty.length > 0) {
    throw new Error(
      `La plantilla contiene fixtures: ${JSON.stringify(nonEmpty)}`,
    );
  }
}

export async function createTicketsRlsTemplate(): Promise<void> {
  if (templateDatabaseName) {
    throw new Error('La plantilla T-02 ya estaba inicializada');
  }

  const config = localConfig();
  const databaseName = `ediflow_verify_t02_rls_template_${randomUUID().replaceAll('-', '')}`;
  const url = databaseUrl(config, databaseName);
  await withMaintenanceClient(async (root) => {
    await root.query(`CREATE DATABASE "${databaseName}" TEMPLATE template0`);
  });
  templateDatabaseName = databaseName;

  try {
    deployMigrations(url.toString());
    const admin = new Client({ connectionString: url.toString() });
    try {
      await admin.connect();
      const count = await migrationCount(admin);
      if (count === 0) {
        throw new Error('La plantilla no contiene migraciones');
      }
      await assertEmptyTemplate(admin);
      templateMigrationCount = count;
      console.log(
        `Plantilla migrada: ${databaseName}; migraciones=${count}; fixtures=0`,
      );
    } finally {
      await admin.end().catch(() => undefined);
    }
  } catch (error) {
    await dropTicketsRlsTemplate().catch(() => undefined);
    throw error;
  }
}

export async function dropTicketsRlsTemplate(): Promise<void> {
  const databaseName = templateDatabaseName;
  if (!databaseName) {
    return;
  }
  await withMaintenanceClient(async (root) => {
    await root.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
  });
  console.log(`Plantilla eliminada: ${databaseName}`);
  templateDatabaseName = undefined;
  templateMigrationCount = undefined;
}

export async function withDisposableDatabase(
  run: (admin: Client, app: Client) => Promise<void>,
): Promise<void> {
  const config = localConfig();
  const template = templateDatabaseName;
  const expectedMigrations = templateMigrationCount;
  if (!template || expectedMigrations === undefined) {
    throw new Error('La plantilla T-02 no está inicializada');
  }

  const databaseName = `ediflow_verify_t02_rls_${randomUUID().replaceAll('-', '')}`;
  const disposableUrl = databaseUrl(config, databaseName);
  const appUrl = new URL(disposableUrl);
  appUrl.username = 'ediflow_app';
  appUrl.password = encodeURIComponent(config.appPassword);
  let admin: Client | undefined;
  let app: Client | undefined;
  let created = false;

  try {
    // template1 sólo se usa para CREATE/DROP; cada test recibe un clon nuevo.
    await withMaintenanceClient(async (root) => {
      await root.query(
        `CREATE DATABASE "${databaseName}" TEMPLATE "${template}"`,
      );
    });
    created = true;

    admin = new Client({ connectionString: disposableUrl.toString() });
    await admin.connect();
    const actualMigrations = await migrationCount(admin);
    if (actualMigrations !== expectedMigrations) {
      throw new Error(
        `Migraciones en ${databaseName}: ${actualMigrations}; se esperaban ${expectedMigrations}`,
      );
    }
    console.log(
      `Base desechable: ${databaseName}; migraciones=${actualMigrations}`,
    );

    app = new Client({ connectionString: appUrl.toString() });
    await app.connect();
    await run(admin, app);
  } finally {
    await app?.end().catch(() => undefined);
    await admin?.end().catch(() => undefined);
    if (created) {
      await withMaintenanceClient(async (root) => {
        await root.query(`DROP DATABASE "${databaseName}" WITH (FORCE)`);
      });
      console.log(`Base eliminada: ${databaseName}`);
    }
  }
}

export async function inTransaction<T>(
  client: Client,
  run: () => Promise<T>,
): Promise<T> {
  await client.query('BEGIN');
  try {
    const result = await run();
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

export async function seedOrganization(
  admin: Client,
  id: string,
  name: string,
): Promise<void> {
  await admin.query(
    'INSERT INTO public.organizations (id, name) VALUES ($1, $2)',
    [id, name],
  );
}

export async function seedRole(
  admin: Client,
  code: string,
  name: string,
  isActive: boolean,
): Promise<void> {
  await admin.query(
    `INSERT INTO public.roles (code, name, is_active)
     VALUES ($1, $2, $3)`,
    [code, name, isActive],
  );
}

export async function seedBuilding(
  admin: Client,
  id: string,
  orgId: string,
  name: string,
  address: string,
  isActive: boolean,
): Promise<void> {
  await admin.query(
    `INSERT INTO public.buildings
     (id, org_id, name, address, is_active)
     VALUES ($1, $2, $3, $4, $5)`,
    [id, orgId, name, address, isActive],
  );
}

export async function seedUnit(
  admin: Client,
  id: string,
  orgId: string,
  buildingId: string,
  code: string,
  isActive: boolean,
): Promise<void> {
  await admin.query(
    `INSERT INTO public.units
     (id, org_id, building_id, code, is_active)
     VALUES ($1, $2, $3, $4, $5)`,
    [id, orgId, buildingId, code, isActive],
  );
}

export async function seedPerson(
  admin: Client,
  id: string,
  orgId: string,
  fullName: string,
  isActive: boolean,
): Promise<void> {
  await admin.query(
    `INSERT INTO public.people (id, org_id, full_name, is_active)
     VALUES ($1, $2, $3, $4)`,
    [id, orgId, fullName, isActive],
  );
}

export async function seedAccount(
  admin: Client,
  id: string,
  orgId: string,
  personId: string,
  authUserId: string,
): Promise<void> {
  await admin.query(
    `INSERT INTO public.accounts
     (id, org_id, person_id, auth_user_id, is_active, updated_at)
     VALUES ($1, $2, $3, $4, true, now())`,
    [id, orgId, personId, authUserId],
  );
}

export async function seedAccountRole(
  admin: Client,
  orgId: string,
  accountId: string,
  roleCode: string,
): Promise<void> {
  await admin.query(
    `INSERT INTO public.account_roles (org_id, account_id, role_code)
     VALUES ($1, $2, $3)`,
    [orgId, accountId, roleCode],
  );
}

export async function seedMembership(
  admin: Client,
  id: string,
  orgId: string,
  buildingId: string,
  unitId: string,
  personId: string,
  role: string,
  validFrom: string,
  validTo: string | null,
): Promise<void> {
  await admin.query(
    `INSERT INTO public.unit_memberships
     (id, org_id, building_id, unit_id, person_id, role,
      valid_from, valid_to)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [id, orgId, buildingId, unitId, personId, role, validFrom, validTo],
  );
}

export async function seedStaff(
  admin: Client,
  id: string,
  orgId: string,
  buildingId: string,
  personId: string,
  position: string,
  isActive: boolean,
): Promise<void> {
  await admin.query(
    `INSERT INTO public.staff
     (id, org_id, building_id, person_id, position, is_active)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [id, orgId, buildingId, personId, position, isActive],
  );
}

export async function seedShift(
  admin: Client,
  id: string,
  orgId: string,
  buildingId: string,
  staffId: string,
  startsAt: string,
  endsAt: string,
): Promise<void> {
  await admin.query(
    `INSERT INTO public.shifts
     (id, org_id, building_id, staff_id, starts_at, ends_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [id, orgId, buildingId, staffId, startsAt, endsAt],
  );
}

export async function seedTicket(
  admin: Client,
  fixture: TicketSeed,
): Promise<void> {
  await admin.query(
    `INSERT INTO public.tickets
     (id, org_id, building_id, unit_id, created_by_person_id,
      type, priority, status, title, description,
      created_at, updated_at, sla_due_at, resolved_at, assigned_to_person_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [
      fixture.id,
      fixture.orgId,
      fixture.buildingId,
      fixture.unitId,
      fixture.createdByPersonId,
      fixture.type,
      fixture.priority,
      fixture.status,
      fixture.title,
      fixture.description,
      fixture.createdAt,
      fixture.updatedAt,
      fixture.slaDueAt,
      fixture.resolvedAt ?? null,
      fixture.assignedToPersonId ?? null,
    ],
  );
}

export async function seedComment(
  admin: Client,
  fixture: CommentSeed,
): Promise<void> {
  await admin.query(
    `INSERT INTO public.ticket_comments
     (id, org_id, building_id, unit_id, ticket_id,
      author_person_id, content, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      fixture.id,
      fixture.orgId,
      fixture.buildingId,
      fixture.unitId,
      fixture.ticketId,
      fixture.authorPersonId,
      fixture.content,
      fixture.createdAt,
    ],
  );
}

function createSeed(admin: Client) {
  return {
    org: seedOrganization.bind(null, admin),
    role: seedRole.bind(null, admin),
    building: seedBuilding.bind(null, admin),
    unit: seedUnit.bind(null, admin),
    person: seedPerson.bind(null, admin),
    account: seedAccount.bind(null, admin),
    accountRole: seedAccountRole.bind(null, admin),
    membership: seedMembership.bind(null, admin),
    staff: seedStaff.bind(null, admin),
    shift: seedShift.bind(null, admin),
    ticket: seedTicket.bind(null, admin),
    comment: seedComment.bind(null, admin),
  };
}

export type SeedApi = ReturnType<typeof createSeed>;

export async function seedFixture(
  admin: Client,
  run: (seed: SeedApi) => Promise<void>,
): Promise<void> {
  await inTransaction(admin, () => run(createSeed(admin)));
}

export interface AppClaims {
  sub: string;
  orgId: string;
  appRole: TicketAppRole;
}

export interface SeededActor {
  role: TicketAppRole;
  orgId: string;
  personId: string;
  accountId: string;
  authUserId: string;
  staffId?: string;
  shiftId?: string;
  membershipId?: string;
}

export async function withClaims<T>(
  client: Client,
  claims: AppClaims,
  run: () => Promise<T>,
): Promise<T> {
  return inTransaction(client, async () => {
    await client.query(
      `SELECT pg_catalog.set_config('request.jwt.claims', $1, true)`,
      [
        JSON.stringify({
          sub: claims.sub,
          role: 'authenticated',
          org_id: claims.orgId,
          app_roles: [claims.appRole],
        }),
      ],
    );
    return run();
  });
}

export async function expectAppIdentity(
  app: Client,
  expected: {
    accountId?: string;
    personId: string;
    orgId: string;
    appRole: TicketAppRole;
  },
): Promise<void> {
  const result = await app.query<{
    current_user: string;
    session_user: string;
    account_id: string;
    person_id: string;
    org_id: string;
    app_roles: string[];
    bypassrls: boolean;
    tickets_rls: boolean;
    comments_rls: boolean;
  }>(
    `SELECT current_user, session_user,
            a.account_id, a.person_id, a.org_id, a.app_roles,
            r.rolbypassrls AS bypassrls,
            pg_catalog.row_security_active('public.tickets'::regclass) AS tickets_rls,
            pg_catalog.row_security_active('public.ticket_comments'::regclass) AS comments_rls
     FROM ediflow_private.current_account() a
     JOIN pg_catalog.pg_roles r ON r.rolname = current_user`,
  );
  expect(result.rows).toEqual([
    {
      current_user: 'ediflow_app',
      session_user: 'ediflow_app',
      account_id: expected.accountId ?? expect.any(String),
      person_id: expected.personId,
      org_id: expected.orgId,
      app_roles: [expected.appRole],
      bypassrls: false,
      tickets_rls: true,
      comments_rls: true,
    },
  ]);
}

/** Ejecuta `run` en transacción con JWT claims y verifica `ediflow_app`, `bypassrls = false`, RLS activo y `current_account()`. */
export async function withVerifiedActor<T>(
  app: Client,
  actor: SeededActor,
  run: () => Promise<T>,
): Promise<T> {
  return withClaims(
    app,
    { sub: actor.authUserId, orgId: actor.orgId, appRole: actor.role },
    async () => {
      await expectAppIdentity(app, {
        accountId: actor.accountId,
        personId: actor.personId,
        orgId: actor.orgId,
        appRole: actor.role,
      });
      return run();
    },
  );
}

export async function expectBuildingAccess(
  app: Client,
  orgId: string,
  buildingId: string,
  role: TicketAppRole,
  expected: boolean,
): Promise<void> {
  const result = await app.query<{ allowed: boolean }>(
    `SELECT ediflow_private.can_access_building(
       $1::uuid, $2::uuid, $3::text
     ) AS allowed`,
    [orgId, buildingId, role],
  );
  expect(result.rows).toEqual([{ allowed: expected }]);
}

export async function expectUnitAccess(
  app: Client,
  orgId: string,
  buildingId: string,
  unitId: string,
  role: TicketAppRole,
  expected: boolean,
): Promise<void> {
  const result = await app.query<{ allowed: boolean }>(
    `SELECT ediflow_private.can_access_unit(
       $1::uuid, $2::uuid, $3::uuid, $4::text
     ) AS allowed`,
    [orgId, buildingId, unitId, role],
  );
  expect(result.rows).toEqual([{ allowed: expected }]);
}

/** Captura errores esperados de PostgreSQL sin mezclar `try/catch` en el cuerpo del test. */
export async function captureQueryError<T>(
  run: () => Promise<T>,
): Promise<{ error: unknown; value: T | null }> {
  try {
    const value = await run();
    return { error: null, value };
  } catch (error) {
    return { error, value: null };
  }
}

export interface ScenarioActorInput {
  role: TicketAppRole;
  personId?: string;
  accountId?: string;
  authUserId?: string;
  membership?: {
    id?: string;
    unitId?: string;
    role?: string;
    validFrom: string;
    validTo: string | null;
  };
  staff?: {
    id?: string;
    buildingId?: string;
    position?: string;
    isActive?: boolean;
  };
  shift?: {
    id?: string;
    buildingId?: string;
    startsAt: string;
    endsAt: string;
  };
}

export interface ScenarioExtraPerson {
  id: string;
  fullName?: string;
  isActive?: boolean;
  staff?: {
    id?: string;
    buildingId?: string;
    position?: string;
    isActive?: boolean;
  };
}

export interface TicketScenarioOptions<TUnit extends string | null = string | null> {
  label: string;
  orgId?: string;
  buildingId?: string;
  buildingActive?: boolean;
  unit?: TUnit extends null
    ? null
    : { id?: string; code?: string; isActive?: boolean };
  extraBuildings?: Array<{ id: string; isActive?: boolean }>;
  extraUnits?: Array<{ id: string; buildingId?: string; code?: string; isActive?: boolean }>;
  extraPeople?: ScenarioExtraPerson[];
  actor: ScenarioActorInput;
  ticket?: boolean | Partial<Omit<TicketSeed, 'orgId' | 'buildingId'>>;
  comment?: boolean | Partial<Omit<CommentSeed, 'orgId' | 'buildingId'>>;
  extra?: (
    seed: SeedApi,
    ctx: SeededTicketScenario<string | null>,
  ) => Promise<void>;
}

export interface SeededTicketScenario<TUnit extends string | null = string | null> {
  orgId: string;
  buildingId: string;
  unitId: TUnit;
  actor: SeededActor;
  ticketId: string;
  commentId: string;
}

/**
 * Siembra un escenario aislado en una sola transacción: org, edificio, unidad
 * (omitida con `unit: null`), actor con rol/membresía/staff/turno, ticket y
 * comentario opcionales, más `extra(seed, ctx)` para tablas/orgs adicionales.
 */
export async function seedTicketScenario(
  admin: Client,
  options: TicketScenarioOptions<null> & { unit: null },
): Promise<SeededTicketScenario<null>>;
export async function seedTicketScenario(
  admin: Client,
  options: TicketScenarioOptions<string>,
): Promise<SeededTicketScenario<string>>;
export async function seedTicketScenario(
  admin: Client,
  options: TicketScenarioOptions<string | null>,
): Promise<SeededTicketScenario<string | null>>;
export async function seedTicketScenario(
  admin: Client,
  options: TicketScenarioOptions<string | null>,
): Promise<SeededTicketScenario<string | null>> {
  const orgId = options.orgId ?? randomUUID();
  const buildingId = options.buildingId ?? randomUUID();
  const unitOpt = options.unit;
  const unitId = unitOpt === null ? null : (unitOpt?.id ?? randomUUID());
  const personId = options.actor.personId ?? randomUUID();
  const accountId = options.actor.accountId ?? randomUUID();
  const authUserId = options.actor.authUserId ?? randomUUID();
  const staffId =
    options.actor.staff || options.actor.shift
      ? (options.actor.staff?.id ?? randomUUID())
      : undefined;
  const shiftId = options.actor.shift
    ? (options.actor.shift.id ?? randomUUID())
    : undefined;
  const membershipId = options.actor.membership
    ? (options.actor.membership.id ?? randomUUID())
    : undefined;

  const ticketOpt = options.ticket === true ? {} : options.ticket || undefined;
  const ticketId = ticketOpt?.id ?? randomUUID();
  const commentOpt = options.comment === true ? {} : options.comment || undefined;
  const commentId = commentOpt?.id ?? randomUUID();

  const ctx: SeededTicketScenario<string | null> = {
    orgId,
    buildingId,
    unitId,
    actor: {
      role: options.actor.role,
      orgId,
      personId,
      accountId,
      authUserId,
      staffId,
      shiftId,
      membershipId,
    },
    ticketId,
    commentId,
  };

  await seedFixture(admin, async (seed) => {
    await seed.org(orgId, `${options.label} ${orgId}`);
    await seed.role(options.actor.role, `${options.actor.role} ${options.label}`, true);
    await seed.building(
      buildingId,
      orgId,
      `Edificio ${options.label}`,
      'Fixture real',
      options.buildingActive ?? true,
    );
    for (const extraBuilding of options.extraBuildings ?? []) {
      await seed.building(
        extraBuilding.id,
        orgId,
        `Edificio extra ${extraBuilding.id}`,
        'Fixture real',
        extraBuilding.isActive ?? true,
      );
    }
    if (unitId !== null) {
      await seed.unit(
        unitId,
        orgId,
        buildingId,
        unitOpt?.code ?? 'U-01',
        unitOpt?.isActive ?? true,
      );
    }
    for (const [idx, extraUnit] of (options.extraUnits ?? []).entries()) {
      await seed.unit(
        extraUnit.id,
        orgId,
        extraUnit.buildingId ?? buildingId,
        extraUnit.code ?? `U-EX-${idx + 1}`,
        extraUnit.isActive ?? true,
      );
    }
    await seed.person(personId, orgId, `Actor ${options.label}`, true);
    await seed.account(accountId, orgId, personId, authUserId);
    await seed.accountRole(orgId, accountId, options.actor.role);

    for (const extraPerson of options.extraPeople ?? []) {
      await seed.person(
        extraPerson.id,
        orgId,
        extraPerson.fullName ?? `Persona ${extraPerson.id}`,
        extraPerson.isActive ?? true,
      );
      if (extraPerson.staff) {
        await seed.staff(
          extraPerson.staff.id ?? randomUUID(),
          orgId,
          extraPerson.staff.buildingId ?? buildingId,
          extraPerson.id,
          extraPerson.staff.position ?? 'Tecnico',
          extraPerson.staff.isActive ?? true,
        );
      }
    }

    if (options.actor.membership) {
      const targetUnitId = options.actor.membership.unitId ?? unitId;
      if (targetUnitId === null) {
        throw new Error('Membresía requiere una unidad válida');
      }
      await seed.membership(
        membershipId!,
        orgId,
        buildingId,
        targetUnitId,
        personId,
        options.actor.membership.role ?? 'tenant',
        options.actor.membership.validFrom,
        options.actor.membership.validTo,
      );
    }

    if (staffId) {
      const staffBuildingId =
        options.actor.staff?.buildingId ??
        options.actor.shift?.buildingId ??
        buildingId;
      await seed.staff(
        staffId,
        orgId,
        staffBuildingId,
        personId,
        options.actor.staff?.position ?? 'Portero',
        options.actor.staff?.isActive ?? true,
      );
    }

    if (options.actor.shift && shiftId && staffId) {
      await seed.shift(
        shiftId,
        orgId,
        options.actor.shift.buildingId ?? buildingId,
        staffId,
        options.actor.shift.startsAt,
        options.actor.shift.endsAt,
      );
    }

    if (ticketOpt) {
      const createdAt = ticketOpt.createdAt ?? DEFAULT_TICKET_DATES.createdAt;
      await seed.ticket({
        id: ticketId,
        orgId,
        buildingId,
        unitId: ticketOpt.unitId !== undefined ? ticketOpt.unitId : unitId,
        createdByPersonId: ticketOpt.createdByPersonId ?? personId,
        assignedToPersonId: ticketOpt.assignedToPersonId ?? null,
        type: ticketOpt.type ?? 'incidente',
        priority: ticketOpt.priority ?? 'alta',
        status: ticketOpt.status ?? 'abierto',
        title: ticketOpt.title ?? `Ticket ${options.label}`,
        description: ticketOpt.description ?? `Fixture ${options.label}`,
        createdAt,
        updatedAt: ticketOpt.updatedAt ?? createdAt,
        slaDueAt: ticketOpt.slaDueAt ?? DEFAULT_TICKET_DATES.slaDueAt,
        resolvedAt: ticketOpt.resolvedAt ?? null,
      });
    }

    if (commentOpt) {
      await seed.comment({
        id: commentId,
        orgId,
        buildingId,
        unitId:
          commentOpt.unitId !== undefined
            ? commentOpt.unitId
            : (ticketOpt?.unitId !== undefined ? ticketOpt.unitId : unitId),
        ticketId: commentOpt.ticketId ?? ticketId,
        authorPersonId: commentOpt.authorPersonId ?? personId,
        content: commentOpt.content ?? `Comentario ${options.label}`,
        createdAt: commentOpt.createdAt ?? DEFAULT_TICKET_DATES.commentCreatedAt,
      });
    }

    if (options.extra) {
      await options.extra(seed, ctx);
    }
  });

  return ctx;
}

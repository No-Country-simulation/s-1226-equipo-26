import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

import { Client } from 'pg';

import { loadLocalDatabaseConfig } from './e2e-database.js';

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

export async function seedFixture(
  admin: Client,
  run: (seed: ReturnType<typeof createSeed>) => Promise<void>,
): Promise<void> {
  await inTransaction(admin, () => run(createSeed(admin)));
}

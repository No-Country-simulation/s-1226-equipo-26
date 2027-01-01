import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { parse } from 'dotenv';
import { Client } from 'pg';

import { assertLocalDatabase } from '../../src/config/local-database.js';

export const MIGRATIONS_PATH = path.resolve('prisma/migrations');

export interface LocalDatabaseConfig {
  directUrl: string;
  appPassword: string;
}

// Lee .env (como los specs de ED-115), exige la base local y devuelve las
// credenciales de migración y del rol restringido ediflow_app.
export function loadLocalDatabaseConfig(): LocalDatabaseConfig {
  const env = parse(readFileSync('.env'));
  const directUrl = process.env.DIRECT_URL ?? env.DIRECT_URL;
  const appPassword =
    process.env.EDIFLOW_APP_DB_PASSWORD ?? env.EDIFLOW_APP_DB_PASSWORD;

  assertLocalDatabase(directUrl);
  if (!directUrl || !appPassword) {
    throw new Error('Faltan las conexiones locales de prueba');
  }
  return { directUrl, appPassword };
}

export function listMigrationNames(): string[] {
  return readdirSync(MIGRATIONS_PATH, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

export function migrationSql(name: string): string {
  return readFileSync(
    path.join(MIGRATIONS_PATH, name, 'migration.sql'),
    'utf8',
  );
}

export async function applyMigration(
  client: Client,
  name: string,
): Promise<void> {
  try {
    await client.query(migrationSql(name));
  } catch (error) {
    // Si la migración abre su propia transacción y falla a mitad, la
    // conexión queda en transacción abortada: se recupera antes de propagar.
    // Nada llegó a confirmarse, así que el ROLLBACK no altera el estado.
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

export interface MigrationRange {
  // Inclusive: aplica hasta esta migración (nombre <= through).
  through?: string;
  // Exclusivo: aplica solo las migraciones anteriores (nombre < before).
  before?: string;
}

export async function applyMigrations(
  client: Client,
  range: MigrationRange = {},
): Promise<void> {
  for (const name of listMigrationNames()) {
    if (range.before !== undefined && name >= range.before) {
      break;
    }
    if (range.through !== undefined && name > range.through) {
      break;
    }
    await applyMigration(client, name);
  }
}

export interface DisposableDatabase {
  databaseName: string;
  // Conexión admin al cluster local (base template1): crea y borra la base
  // desechable. Los specs la usan solo para operaciones de cluster.
  root: Client;
  // Conexión admin a la base desechable: siembra fixtures y lee tablas.
  admin: Client;
  disposableUrl: string;
  // URL de la base desechable con el rol restringido ediflow_app.
  appConnectionString: string;
}

export interface DisposableDatabaseOptions {
  prefix: string;
  migrations?: MigrationRange;
}

// Crea una base desechable en el cluster local y le aplica la cadena real de
// migraciones (por defecto, todas). El cleanup es dropDisposableDatabase.
export async function createDisposableDatabase(
  options: DisposableDatabaseOptions,
): Promise<DisposableDatabase> {
  const { directUrl, appPassword } = loadLocalDatabaseConfig();

  const maintenanceUrl = new URL(directUrl);
  maintenanceUrl.pathname = '/template1';
  const root = new Client({ connectionString: maintenanceUrl.toString() });
  await root.connect();

  const databaseName = `${options.prefix}_${randomUUID().replaceAll('-', '')}`;
  await root.query(`CREATE DATABASE "${databaseName}" TEMPLATE template0`);

  const disposableUrl = new URL(directUrl);
  disposableUrl.pathname = `/${databaseName}`;

  const admin = new Client({ connectionString: disposableUrl.toString() });
  await admin.connect();

  await applyMigrations(admin, options.migrations);

  const appUrl = new URL(disposableUrl);
  appUrl.username = 'ediflow_app';
  appUrl.password = encodeURIComponent(appPassword);

  return {
    databaseName,
    root,
    admin,
    disposableUrl: disposableUrl.toString(),
    appConnectionString: appUrl.toString(),
  };
}

// Cierra admin, borra la base desechable y cierra root. Tolera arranques
// parciales para poder llamarse directo desde afterAll.
export async function dropDisposableDatabase(
  db:
    | Partial<Pick<DisposableDatabase, 'root' | 'admin' | 'databaseName'>>
    | undefined,
): Promise<void> {
  await db?.admin?.end().catch(() => undefined);
  if (db?.root && db.databaseName) {
    await db.root
      .query(`DROP DATABASE IF EXISTS "${db.databaseName}" WITH (FORCE)`)
      .catch(() => undefined);
  }
  await db?.root?.end().catch(() => undefined);
}

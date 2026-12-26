import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parse } from 'dotenv';
import { Client } from 'pg';

import {
  assertSafeEnvLines,
  buildLocalSetupValues,
  mergeLocalSecretEnvironments,
  parseSetupMode,
  redactSecrets,
  resolveLocalSecrets,
  upsertEnv,
  type LocalSetupValues,
  type SupabaseLocalStatus,
} from '../src/config/local-setup.js';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);
let redactionSecrets: string[] = [];

function readLocalStatus(): SupabaseLocalStatus {
  const cli = path.join(
    repoRoot,
    'node_modules',
    'supabase',
    'dist',
    'supabase.js',
  );
  const result = spawnSync(
    process.execPath,
    [cli, 'status', '-o', 'json'],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
    },
  );

  if (result.error || result.status !== 0) {
    throw new Error(
      'No se pudo leer Supabase local. Ejecutá npm ci y npx supabase start antes del setup.',
    );
  }

  try {
    const parsed: unknown = JSON.parse(result.stdout);
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('format invalid');
    }
    return parsed as SupabaseLocalStatus;
  } catch {
    throw new Error('No se pudo interpretar la salida de supabase status.');
  }
}

function readEnv(target: string, example: string): string {
  return readFileSync(existsSync(target) ? target : example, 'utf8');
}

async function configureDatabase(values: LocalSetupValues): Promise<void> {
  const admin = new Client(values.adminConnection);
  await admin.connect();

  try {
    const role = await admin.query<{
      rolcanlogin: boolean;
      rolsuper: boolean;
      rolbypassrls: boolean;
    }>(
      `SELECT rolcanlogin, rolsuper, rolbypassrls
       FROM pg_catalog.pg_roles
       WHERE rolname = 'ediflow_app'`,
    );
    const row = role.rows[0];

    if (!row) {
      throw new Error(
        'El rol ediflow_app todavía no existe; desde la raíz aplicá npm --prefix backend run db:deploy antes del setup.',
      );
    }
    if (!row.rolcanlogin || row.rolsuper || row.rolbypassrls) {
      throw new Error('El rol ediflow_app no cumple las restricciones esperadas.');
    }

    const literal = await admin.query<{ literal: string }>(
      "SELECT pg_catalog.format('%L', $1::text) AS literal",
      [values.appConnection.password],
    );
    await admin.query(
      `ALTER ROLE ediflow_app WITH LOGIN PASSWORD ${literal.rows[0].literal}`,
    );
  } finally {
    await admin.end();
  }

  const app = new Client(values.appConnection);
  await app.connect();

  try {
    const result = await app.query<{
      username: string;
      rolsuper: boolean;
      rolbypassrls: boolean;
    }>(
      `SELECT r.rolname AS username, r.rolsuper, r.rolbypassrls
       FROM pg_catalog.pg_roles r
       WHERE r.rolname = current_user`,
    );
    const row = result.rows[0];

    if (
      !row ||
      row.username !== 'ediflow_app' ||
      row.rolsuper ||
      row.rolbypassrls
    ) {
      throw new Error('La verificación del rol restringido ediflow_app falló.');
    }
  } finally {
    await app.end();
  }
}

interface PreparedEnvFiles {
  backendPath: string;
  frontendPath: string;
  backendTemp: string;
  frontendTemp: string;
  backendOriginal: string;
  frontendOriginal: string;
}

function cleanupFiles(paths: string[]): void {
  for (const file of paths) {
    if (existsSync(file)) {
      unlinkSync(file);
    }
  }
}

function prepareEnvFiles(
  backendPath: string,
  frontendPath: string,
  backendOriginal: string,
  frontendOriginal: string,
  backendOutput: string,
  frontendOutput: string,
): PreparedEnvFiles {
  const prepared: PreparedEnvFiles = {
    backendPath,
    frontendPath,
    backendTemp: `${backendPath}.setup-${process.pid}.tmp`,
    frontendTemp: `${frontendPath}.setup-${process.pid}.tmp`,
    backendOriginal,
    frontendOriginal,
  };

  try {
    writeFileSync(prepared.backendTemp, backendOutput, {
      encoding: 'utf8',
      mode: 0o600,
    });
    writeFileSync(prepared.frontendTemp, frontendOutput, {
      encoding: 'utf8',
      mode: 0o600,
    });
    return prepared;
  } catch (error) {
    cleanupFiles([prepared.backendTemp, prepared.frontendTemp]);
    throw error;
  }
}

function commitEnvFiles(prepared: PreparedEnvFiles): void {
  let backendRenamed = false;
  let frontendRenamed = false;

  try {
    renameSync(prepared.backendTemp, prepared.backendPath);
    backendRenamed = true;
    renameSync(prepared.frontendTemp, prepared.frontendPath);
    frontendRenamed = true;
    chmodSync(prepared.backendPath, 0o600);
    chmodSync(prepared.frontendPath, 0o600);
  } catch (error) {
    if (backendRenamed) {
      writeFileSync(prepared.backendPath, prepared.backendOriginal, {
        encoding: 'utf8',
        mode: 0o600,
      });
    }
    if (frontendRenamed) {
      writeFileSync(prepared.frontendPath, prepared.frontendOriginal, {
        encoding: 'utf8',
        mode: 0o600,
      });
    }
    throw error;
  } finally {
    cleanupFiles([prepared.backendTemp, prepared.frontendTemp]);
  }
}

async function main(): Promise<void> {
  const mode = parseSetupMode(process.argv.slice(2));
  const status = readLocalStatus();
  redactionSecrets = [
    status.DB_URL,
    status.API_URL,
    status.PUBLISHABLE_KEY ?? '',
    status.ANON_KEY ?? '',
    status.SERVICE_ROLE_KEY ?? '',
    status.SECRET_KEY ?? '',
  ];

  const backendEnvPath = path.join(repoRoot, 'backend', '.env');
  const frontendEnvPath = path.join(repoRoot, 'frontend', '.env.local');
  const backendContent = readEnv(
    backendEnvPath,
    path.join(repoRoot, 'backend', '.env.example'),
  );
  const frontendContent = readEnv(
    frontendEnvPath,
    path.join(repoRoot, 'frontend', '.env.example'),
  );
  assertSafeEnvLines(backendContent, [
    'EDIFLOW_APP_DB_PASSWORD',
    'QR_SECRET',
    'SEED_DEMO_PASSWORD',
  ]);
  const secrets = resolveLocalSecrets(
    mergeLocalSecretEnvironments(parse(backendContent), process.env),
  );
  const values = buildLocalSetupValues(status, mode, secrets);
  assertSafeEnvLines(backendContent, Object.keys(values.backend));
  assertSafeEnvLines(frontendContent, Object.keys(values.frontend));
  redactionSecrets.push(
    secrets.dbPassword,
    secrets.qrSecret,
    secrets.seedDemoPassword,
    values.adminDatabaseUrl,
    values.appDatabaseUrl,
    values.adminConnection.password,
    values.appConnection.password,
    ...Object.values(values.backend),
    ...Object.values(values.frontend),
  );

  const prepared = prepareEnvFiles(
    backendEnvPath,
    frontendEnvPath,
    backendContent,
    frontendContent,
    upsertEnv(backendContent, values.backend),
    upsertEnv(frontendContent, values.frontend),
  );

  try {
    // shortcut: ALTER ROLE y el rename de .env no son una transacción única;
    // si falla el commit, repetir setup para realinear rol y archivos.
    await configureDatabase(values);
    commitEnvFiles(prepared);
  } catch (error) {
    cleanupFiles([prepared.backendTemp, prepared.frontendTemp]);
    throw error;
  }

  console.log(
    `Setup local completo (modo ${mode}). Se verificó ediflow_app y se actualizaron backend/.env y frontend/.env.local.`,
  );
  console.log(
    `Secretos generados en esta corrida: EDIFLOW_APP_DB_PASSWORD=${secrets.generatedDbPassword ? 'sí' : 'no'}, QR_SECRET=${secrets.generatedQrSecret ? 'sí' : 'no'}, SEED_DEMO_PASSWORD=${secrets.generatedSeedDemoPassword ? 'sí' : 'no'}.`,
  );
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(redactSecrets(message, redactionSecrets));
  process.exitCode = 1;
});

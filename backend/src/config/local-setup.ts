import { randomBytes } from 'node:crypto';

import { parse as parseEnv } from 'dotenv';

import { assertLocalDatabase } from './local-database.js';

export type LocalSetupMode = 'docker' | 'host';

export interface SupabaseLocalStatus {
  API_URL: string;
  DB_URL: string;
  PUBLISHABLE_KEY?: string;
  ANON_KEY?: string;
  SERVICE_ROLE_KEY?: string;
  SECRET_KEY?: string;
}

export interface LocalSecrets {
  dbPassword: string;
  qrSecret: string;
  seedDemoPassword: string;
  generatedDbPassword: boolean;
  generatedQrSecret: boolean;
  generatedSeedDemoPassword: boolean;
}

export interface LocalConnection {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
}

export interface LocalSetupValues {
  adminDatabaseUrl: string;
  appDatabaseUrl: string;
  adminConnection: LocalConnection;
  appConnection: LocalConnection;
  backend: Record<string, string>;
  frontend: Record<string, string>;
}

const APP_ROLE = 'ediflow_app';
const SECRET_KEYS = ['EDIFLOW_APP_DB_PASSWORD', 'QR_SECRET', 'SEED_DEMO_PASSWORD'] as const;

export function generateLocalSecret(): string {
  return randomBytes(32).toString('base64url');
}

export function parseSetupMode(argv: string[]): LocalSetupMode {
  if (argv.length === 0) {
    return 'docker';
  }
  if (argv.length === 1 && argv[0] === '--host') {
    return 'host';
  }
  throw new Error('Opción inválida. Usá --host solo para procesos fuera de Docker.');
}

export function mergeLocalSecretEnvironments(
  fileEnv: Record<string, string | undefined>,
  processEnv: Record<string, string | undefined>,
): Record<string, string | undefined> {
  const merged = { ...fileEnv };

  for (const key of SECRET_KEYS) {
    const fromProcess = processEnv[key];
    if (fromProcess === undefined) {
      continue;
    }
    if (fileEnv[key] !== undefined && fileEnv[key] !== fromProcess) {
      throw new Error(
        `${key} difiere entre process.env y backend/.env; unificala antes de ejecutar el setup.`,
      );
    }
    merged[key] = fromProcess;
  }
  return merged;
}

export function resolveLocalSecrets(
  env: Record<string, string | undefined>,
  generate: () => string = generateLocalSecret,
): LocalSecrets {
  const existingDbPassword = env.EDIFLOW_APP_DB_PASSWORD;
  const existingQrSecret = env.QR_SECRET;
  const existingSeedDemoPassword = env.SEED_DEMO_PASSWORD;
  const hasDbPassword = Boolean(existingDbPassword?.trim());
  const hasQrSecret = Boolean(existingQrSecret?.trim());
  const hasSeedDemoPassword = Boolean(existingSeedDemoPassword?.trim());

  if (hasQrSecret && existingQrSecret!.trim().length < 32) {
    throw new Error(
      'QR_SECRET existe pero tiene menos de 32 caracteres; corregilo o borralo antes de repetir el setup.',
    );
  }
  for (const [name, value] of [
    ['EDIFLOW_APP_DB_PASSWORD', existingDbPassword],
    ['QR_SECRET', existingQrSecret],
    ['SEED_DEMO_PASSWORD', existingSeedDemoPassword],
  ] as const) {
    if (value && /[\0\r\n\u2028\u2029]/.test(value)) {
      throw new Error(`${name} contiene caracteres que no se pueden guardar de forma segura.`);
    }
  }

  return {
    dbPassword: hasDbPassword ? existingDbPassword! : generate(),
    qrSecret: hasQrSecret ? existingQrSecret! : generate(),
    seedDemoPassword: hasSeedDemoPassword ? existingSeedDemoPassword! : generate(),
    generatedDbPassword: !hasDbPassword,
    generatedQrSecret: !hasQrSecret,
    generatedSeedDemoPassword: !hasSeedDemoPassword,
  };
}

export function formatGeneratedSecretsSummary(secrets: LocalSecrets): string {
  return `Secretos generados en esta corrida: EDIFLOW_APP_DB_PASSWORD=${secrets.generatedDbPassword ? 'sí' : 'no'}, QR_SECRET=${secrets.generatedQrSecret ? 'sí' : 'no'}, SEED_DEMO_PASSWORD=${secrets.generatedSeedDemoPassword ? 'sí' : 'no'}.`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function serializeEnvValue(value: string): string {
  if (/[\r\n\u2028\u2029]/.test(value)) {
    throw new Error('Las variables de entorno deben ocupar una sola línea.');
  }

  const candidates = [JSON.stringify(value)];
  if (!value.includes("'")) {
    candidates.push(`'${value}'`);
  }
  if (!value.includes('`')) {
    candidates.push(`\`${value}\``);
  }
  if (!value.includes('"')) {
    candidates.push(`"${value}"`);
  }

  for (const candidate of candidates) {
    try {
      if (parseEnv(`KEY=${candidate}`).KEY === value) {
        return candidate;
      }
    } catch {
      // Probamos otra representación compatible con dotenv.
    }
  }
  throw new Error(
    'No se puede guardar el valor sin cambiar sus comillas o backslashes; usá un secreto compatible con dotenv.',
  );
}

function findClosingQuote(raw: string): number {
  const quote = raw[0];
  if (!quote || !['\'', '"', '`'].includes(quote)) {
    return -1;
  }
  for (let index = 1; index < raw.length; index++) {
    if (raw[index] === quote && raw[index - 1] !== '\\') {
      return index;
    }
  }
  return -1;
}

function hasInlineComment(raw: string): boolean {
  const trimmed = raw.trimStart();
  const closing = findClosingQuote(trimmed);
  if (closing >= 0) {
    return trimmed.slice(closing + 1).includes('#');
  }
  return !['\'', '"', '`'].includes(trimmed[0]) && raw.includes('#');
}

export function assertSafeEnvLines(
  content: string,
  keys: readonly string[],
): void {
  const accepted = new Set(keys);

  for (const line of content.split(/\r?\n/)) {
    const match = line.match(
      /^[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*=([^\r\n]*)$/,
    );
    if (!match || !accepted.has(match[1])) {
      continue;
    }

    const [, key, raw] = match;
    const trimmed = raw.trimStart();
    const quote = trimmed[0];
    if (quote && ['\'', '"', '`'].includes(quote)) {
      const closing = findClosingQuote(trimmed);
      const rest = closing >= 0 ? trimmed.slice(closing + 1).trim() : '';
      if (closing < 0 || (rest && !rest.startsWith('#'))) {
        throw new Error(`La línea ${key} tiene una asignación ambigua; correjila antes del setup.`);
      }
      continue;
    }

    if (raw !== raw.trim() || raw.includes('#') || /['"`]/.test(raw)) {
      throw new Error(
        `La línea ${key} tiene un valor sin comillas ambiguo; entrecomillala o codificala antes del setup.`,
      );
    }
  }
}

export function upsertEnv(
  content: string,
  values: Record<string, string>,
): string {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  let result = content;

  for (const [key, value] of Object.entries(values)) {
    assertSafeEnvLines(result, [key]);
    const pattern = new RegExp(
      `^([ \\t]*(?:export[ \\t]+)?${escapeRegExp(key)}[ \\t]*=)([^\\r\\n]*)`,
      'gm',
    );
    let found = false;

    result = result.replace(
      pattern,
      (whole: string, prefix: string, raw: string) => {
        found = true;
        if (parseEnv(whole)[key] === value) {
          return whole;
        }
        if (hasInlineComment(raw)) {
          throw new Error(
            `No se puede actualizar ${key} sin borrar su comentario inline; correjilo manualmente.`,
          );
        }
        return `${prefix}${serializeEnvValue(value)}`;
      },
    );

    if (found) {
      continue;
    }
    if (result.length > 0 && !result.endsWith('\n')) {
      result += eol;
    }
    result += `${key}=${serializeEnvValue(value)}${eol}`;
  }

  return result;
}

function withoutTrailingSlash(value: string): string {
  return value.replace(/\/$/, '');
}

function normalizedHostname(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, '');
}

function verificationHostname(hostname: string): string {
  const normalized = normalizedHostname(hostname);
  return normalized === 'db' || normalized === 'host.docker.internal'
    ? '127.0.0.1'
    : normalized;
}

function modeHostname(hostname: string, mode: LocalSetupMode): string {
  return mode === 'docker'
    ? 'host.docker.internal'
    : verificationHostname(hostname);
}

function localHttpUrl(raw: string): URL {
  const url = new URL(raw);
  const hostname = normalizedHostname(url.hostname);
  const localHosts = [
    '127.0.0.1',
    'localhost',
    '::1',
    'host.docker.internal',
    'db',
  ];

  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !localHosts.includes(hostname) ||
    url.search ||
    url.hash
  ) {
    throw new Error('La URL de Supabase debe ser local y no tener parámetros.');
  }
  return url;
}

function localPostgresUrl(raw: string): { url: URL; password: string } {
  const url = new URL(raw);
  assertLocalDatabase(raw);

  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    url.search ||
    url.hash ||
    url.username !== 'postgres'
  ) {
    throw new Error(
      'DB_URL debe usar postgres, ser local y no tener parámetros de conexión.',
    );
  }

  try {
    return { url, password: decodeURIComponent(url.password) };
  } catch {
    throw new Error('DB_URL contiene una contraseña con codificación inválida.');
  }
}

function connectionFrom(
  url: URL,
  user: string,
  password: string,
): LocalConnection {
  const port = Number(url.port || '5432');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('DB_URL contiene un puerto inválido.');
  }
  return {
    host: verificationHostname(url.hostname),
    port,
    user,
    password,
    database: url.pathname.slice(1),
  };
}

function urlForMode(raw: string, mode: LocalSetupMode): URL {
  const url = new URL(raw);
  url.hostname = modeHostname(url.hostname, mode);
  return url;
}

function appUrl(raw: string, password: string, mode: LocalSetupMode): string {
  const url = urlForMode(raw, mode);
  url.username = APP_ROLE;
  url.password = encodeURIComponent(password);
  return url.toString();
}

export function buildLocalSetupValues(
  status: SupabaseLocalStatus,
  mode: LocalSetupMode,
  secrets: LocalSecrets,
): LocalSetupValues {
  const { url: adminUrl, password: adminPassword } = localPostgresUrl(
    status.DB_URL,
  );
  const apiUrl = localHttpUrl(status.API_URL);
  const serviceRoleKey =
    status.SERVICE_ROLE_KEY?.trim() || status.SECRET_KEY?.trim();
  const frontendKey =
    status.PUBLISHABLE_KEY?.trim() || status.ANON_KEY?.trim();

  if (!serviceRoleKey || !frontendKey) {
    throw new Error('supabase status no devolvió las claves locales requeridas.');
  }

  const directBackendUrl = urlForMode(status.DB_URL, mode);
  const supabaseBackendUrl = urlForMode(status.API_URL, mode);
  const apiVerificationUrl = new URL(status.API_URL);
  apiVerificationUrl.hostname = verificationHostname(apiUrl.hostname);

  return {
    adminDatabaseUrl: status.DB_URL,
    appDatabaseUrl: appUrl(status.DB_URL, secrets.dbPassword, 'host'),
    adminConnection: connectionFrom(adminUrl, 'postgres', adminPassword),
    appConnection: connectionFrom(adminUrl, APP_ROLE, secrets.dbPassword),
    backend: {
      DATABASE_URL: appUrl(status.DB_URL, secrets.dbPassword, mode),
      DIRECT_URL: directBackendUrl.toString(),
      EDIFLOW_APP_DB_PASSWORD: secrets.dbPassword,
      SUPABASE_URL: withoutTrailingSlash(supabaseBackendUrl.toString()),
      SUPABASE_JWT_ISSUER: `${withoutTrailingSlash(apiVerificationUrl.toString())}/auth/v1`,
      SUPABASE_SERVICE_ROLE_KEY: serviceRoleKey,
      QR_SECRET: secrets.qrSecret,
      SEED_DEMO_PASSWORD: secrets.seedDemoPassword,
    },
    frontend: {
      NEXT_PUBLIC_SUPABASE_URL: withoutTrailingSlash(apiVerificationUrl.toString()),
      NEXT_PUBLIC_SUPABASE_ANON_KEY: frontendKey,
    },
  };
}

export function redactSecrets(message: string, secrets: string[]): string {
  let result = message;
  const ordered = secrets
    .filter((secret) => secret.length > 0)
    .sort((a, b) => b.length - a.length);

  for (const secret of ordered) {
    const variants = [secret];
    try {
      variants.push(encodeURIComponent(secret));
    } catch {
      // El valor original ya está incluido.
    }
    for (const variant of new Set(variants)) {
      result = result.split(variant).join('[REDACTED]');
    }
  }
  return result;
}

import { HOSTS_LOCALES } from './local-database.js';

// El endpoint HTTP de Auth no responde en `db`, host solo válido para PostgreSQL.
const AUTH_LOCAL_HOSTS = HOSTS_LOCALES.filter((host) => host !== 'db');

function normalizedHostname(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, '');
}

// Corta la ejecución si SUPABASE_URL no apunta al Auth local de desarrollo.
// Lo usa el helper de seed, que crea usuarios con la service role key.
export function assertLocalAuthUrl(supabaseUrl: string | undefined): void {
  if (!supabaseUrl) {
    throw new Error('SUPABASE_URL no está definida');
  }

  let url: URL;
  try {
    url = new URL(supabaseUrl);
  } catch {
    throw new Error(`SUPABASE_URL no es una URL válida: ${supabaseUrl}`);
  }

  const host = normalizedHostname(url.hostname);

  if (url.search || url.hash) {
    throw new Error('La URL de Supabase Auth no debe tener parámetros.');
  }

  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !AUTH_LOCAL_HOSTS.includes(host)
  ) {
    throw new Error(
      `Solo se ejecuta contra el Auth local (${AUTH_LOCAL_HOSTS.join(', ')}), no contra ${url.hostname}`,
    );
  }
}

export interface SeedAuthAccount {
  /** Nombre de la variable de entorno, ej. `SEED_AUTH_ADMIN_A`. */
  envName: string;
  /** Correo fijo de demo para crear el usuario en Auth local. */
  email: string;
  /** Valor actual de `process.env[envName]` (puede ser `undefined`). */
  envValue: string | undefined;
}

export interface ResolveSeedAuthDeps {
  supabaseUrl: string;
  serviceRoleKey: string;
  seedDemoPassword: string | undefined;
  /** Inyectable para tests; en producción es `createClient` de `@supabase/supabase-js`. */
  createClient?: (url: string, key: string) => unknown;
}

const AUTH_USERS_PAGE_SIZE = 200;

interface AuthAdminApi {
  listUsers: (params: { page: number; perPage: number }) => Promise<{
    data: { users: Array<{ id: string; email?: string }> | null };
    error: Error | null;
  }>;
  createUser: (params: {
    email: string;
    password: string;
    email_confirm: boolean;
  }) => Promise<{
    data: { user: { id: string } | null };
    error: Error | null;
  }>;
}

/**
 * Resuelve el `authUserId` de una cuenta de demo del seed.
 *
 * Si `SEED_AUTH_*` está definida, se respeta tal cual (trim). Si falta, busca
 * el usuario por correo en Supabase Auth local; si no existe lo crea confirmado
 * con `SEED_DEMO_PASSWORD`. Si el usuario ya existe, no se toca su contraseña.
 */
export async function resolveSeedAuthUserId(
  account: SeedAuthAccount,
  deps: ResolveSeedAuthDeps,
): Promise<string> {
  const explicit = account.envValue?.trim();
  if (explicit) {
    return explicit;
  }

  assertLocalAuthUrl(deps.supabaseUrl);

  // Import diferido para que los tests unitarios no carguen el SDK real.
  const { createClient } = deps.createClient
    ? { createClient: deps.createClient }
    : await import('@supabase/supabase-js');

  const client = createClient(deps.supabaseUrl, deps.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  }) as { auth: { admin: AuthAdminApi } };

  let existing: { id: string; email?: string } | undefined;
  for (let page = 1; !existing; page++) {
    const { data, error } = await client.auth.admin.listUsers({
      page,
      perPage: AUTH_USERS_PAGE_SIZE,
    });
    if (error) {
      throw new Error(`Auth local: no se pudo listar usuarios: ${error.message}`);
    }
    const users = data?.users ?? [];
    existing = users.find((u) => u.email === account.email);
    if (users.length < AUTH_USERS_PAGE_SIZE) {
      break;
    }
  }
  if (existing) {
    return existing.id;
  }

  const password = deps.seedDemoPassword?.trim();
  if (!password) {
    throw new Error(
      `SEED_DEMO_PASSWORD no está definida y el usuario ${account.email} no existe en Auth local. ` +
        'Definila en backend/.env o ejecutá npm run setup:local para generarla.',
    );
  }

  const { data: createData, error: createError } = await client.auth.admin.createUser({
    email: account.email,
    password,
    email_confirm: true,
  });
  if (createError || !createData?.user) {
    throw new Error(
      `Auth local: no se pudo crear el usuario ${account.email}: ${createError?.message ?? 'sin datos'}`,
    );
  }

  return createData.user.id;
}

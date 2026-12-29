// Hosts con los que se llega a la base local: el servicio del compose, el host
// y el Supabase CLI visto desde un contenedor.
export const HOSTS_LOCALES: readonly string[] = [
  'db',
  'localhost',
  '127.0.0.1',
  '::1',
  'host.docker.internal',
];

// Corta la ejecución si DATABASE_URL no apunta a la base local de desarrollo.
// Lo usan el seed y los tests de integración, que escriben y borran datos.
export function assertLocalDatabase(databaseUrl: string | undefined): void {
  if (!databaseUrl) {
    throw new Error('DATABASE_URL no está definida');
  }

  const url = new URL(databaseUrl);
  const host = url.hostname.replace(/^\[|\]$/g, '');

  if (!HOSTS_LOCALES.includes(host) || url.pathname !== '/postgres') {
    throw new Error(
      `Solo se ejecuta contra la base local (${HOSTS_LOCALES.join(', ')}), no contra ${url.hostname}`,
    );
  }
}

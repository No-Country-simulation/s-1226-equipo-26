// Variables de entorno de la API. Se validan al arrancar: si falta alguna requerida,
// la API no levanta y el error dice cuáles faltan.

const REQUERIDAS = [
  'DATABASE_URL',
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'QR_SECRET',
] as const;

export interface Env {
  port: number;
  databaseUrl: string;
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
  qrSecret: string;
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const faltantes = REQUERIDAS.filter((nombre) => !source[nombre]?.trim());

  if (faltantes.length > 0) {
    throw new Error(
      `Faltan variables de entorno requeridas: ${faltantes.join(', ')}. ` +
        'Copiá backend/.env.example a backend/.env y completalas.',
    );
  }

  if (source.QR_SECRET!.trim().length < 32) {
    throw new Error('QR_SECRET debe tener al menos 32 caracteres.');
  }

  const port = Number(source.PORT?.trim() || 3001);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      `PORT inválido: "${source.PORT}". Tiene que ser un número entre 1 y 65535.`,
    );
  }

  return {
    port,
    databaseUrl: source.DATABASE_URL!,
    supabaseUrl: source.SUPABASE_URL!,
    supabaseServiceRoleKey: source.SUPABASE_SERVICE_ROLE_KEY!,
    qrSecret: source.QR_SECRET!,
  };
}

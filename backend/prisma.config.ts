import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// Las migraciones usan la conexión directa (DIRECT_URL).
// En Supabase cloud el pooler (DATABASE_URL, puerto 6543) no soporta migraciones.
// En local ambas apuntan al Postgres del Supabase CLI (puerto 54322).
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: process.env.DIRECT_URL ?? process.env.DATABASE_URL,
  },
});

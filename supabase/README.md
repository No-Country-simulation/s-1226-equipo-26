# Supabase local

Configuración del stack local de Supabase (Postgres, Auth, Realtime, Storage, Mailpit y Studio) que levanta el CLI sobre Docker. Se usa con `npm run up` desde la raíz; ver el [README de la raíz](../README.md).

- `config.jsonc`: puertos y servicios del stack local (Postgres `54322`, API `54321`, Studio `54323`, Mailpit `54324`). Es el formato nativo del CLI 3.x.
- `migrations/`: **vacía a propósito.** Prisma es el único dueño del esquema (`backend/prisma/migrations`). No poner SQL acá.

## Regla importante

Nunca correr `supabase db reset` solo: borra el schema `public` y con él las tablas de Prisma. Usar siempre `npm run reset`, que resetea la base, reaplica las migraciones de Prisma y carga el seed.

Producción y preview siguen en Supabase cloud; este directorio solo afecta al entorno local.

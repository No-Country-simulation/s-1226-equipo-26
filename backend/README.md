# EdiFlow — Backend

API de EdiFlow en **NestJS 12 + Prisma 7** sobre **PostgreSQL**. Expone los endpoints que consumen las tres superficies del frontend.

## Levantar

Desde la raíz del repo, con Docker Desktop abierto (ver [README de la raíz](../README.md)):

```bash
cp backend/.env.example backend/.env   # completar las claves con `npx supabase status`
npm run up
```

Listo si `http://localhost:3001/health` responde `{"status":"ok","database":"up"}`.

Al arrancar, el contenedor `api` genera el cliente de Prisma, aplica las migraciones pendientes y levanta en modo watch: los cambios en `src/` se recargan solos.

### Sin Docker para la API (opcional)

Con el stack de Supabase corriendo (`npx supabase start`, desde la raíz):

```bash
cd backend
npm install
npm run db:generate
npm run start:dev
```

En `backend/.env`, `DATABASE_URL` tiene que apuntar a `localhost:54322`.

## Estructura

```
backend/
├── prisma/
│   ├── schema.prisma          Esquema de la base (modelos, relaciones)
│   ├── seed.ts                Datos de prueba
│   └── migrations/            Migraciones de Prisma (se crea con la primera)
├── src/
│   ├── main.ts                Valida las variables de entorno y levanta Nest
│   ├── app.module.ts          Registra todos los controllers y services
│   ├── controllers/           C: reciben la petición HTTP, validan la entrada y responden
│   ├── services/              Lógica de negocio y acceso a la base (PrismaService)
│   ├── models/                M: DTOs y tipos de cada recurso (las tablas viven en prisma/schema.prisma)
│   ├── config/                Variables de entorno y cliente de Supabase (Auth y Storage)
│   └── generated/prisma/      Cliente generado por Prisma (no se commitea)
├── test/                      Tests e2e
├── prisma.config.ts           Configuración de Prisma (migraciones, seed, URL)
├── Dockerfile.dev             Imagen de desarrollo que usa el compose
└── .env.example               Plantilla de variables
```

## Variables de entorno

| Variable | Requerida | Local | Para qué |
| --- | --- | --- | --- |
| `DATABASE_URL` | Sí | `postgresql://postgres:postgres@localhost:54322/postgres` (en el compose se pisa con el host `host.docker.internal`) | Conexión de la app. En deploy: pooler de Supabase, puerto 6543 |
| `DIRECT_URL` | No | Igual que `DATABASE_URL` | Migraciones. En deploy: conexión directa, puerto 5432 |
| `SUPABASE_URL` | Sí | `http://localhost:54321` (Supabase CLI; en el compose se pisa con `host.docker.internal`) | Auth y Storage |
| `SUPABASE_SERVICE_ROLE_KEY` | Sí | Clave local: copiarla de `npx supabase status` | Cliente de servidor. Es secreta: solo backend |
| `PORT` | No | `3001` | Puerto de la API |

Si falta una variable requerida, la API no arranca y el error dice cuál falta.

## Scripts

Dentro del contenedor: `docker compose exec api <comando>`.

| Comando | Qué hace |
| --- | --- |
| `npm run start:dev` | API en modo watch |
| `npm run build` | Genera el cliente de Prisma y compila |
| `npm run lint` | Linter (oxlint) |
| `npm test` | Tests unitarios |
| `npm run test:e2e` | Tests e2e (requiere la base) |
| `npm run db:migrate` | Crea y aplica migraciones (`prisma migrate dev`) |
| `npm run db:deploy` | Aplica migraciones pendientes sin crear nuevas |
| `npm run db:drift` | Falla si la base y `schema.prisma` no coinciden. Correrlo antes de abrir un PR que toque el schema |
| `npm run db:seed` | Ejecuta `prisma/seed.ts` |
| `npm run db:studio` | Abre Prisma Studio |

> Usar estos scripts en lugar de `npx prisma ...`: en Windows `npx prisma migrate` se puede colgar.

## Base de datos

**Prisma es el único dueño del esquema.**

1. Editar `prisma/schema.prisma`.
2. `docker compose exec api npm run db:migrate -- --name agrega_tabla_buildings`
3. Commitear el schema y la carpeta nueva en `prisma/migrations/`.

**RLS:** crear la migración vacía con `npm run db:migrate -- --create-only --name rls_buildings`, escribir el SQL de las políticas y aplicar con `npm run db:migrate`.

**Resetear la base:** `npm run reset` desde la raíz (borra la base, reaplica las migraciones y carga el seed). Nunca correr `supabase db reset` solo: borra las tablas de Prisma.

## Arquitectura: MVC por capas

El código se organiza en carpetas globales por capa. La "vista" de una API es la respuesta JSON, definida por los DTOs de `models/`.

| Capa | Carpeta | Regla |
| --- | --- | --- |
| Controller | `controllers/` | Sin lógica de negocio ni consultas a la base: llama a un service y responde |
| Service | `services/` | Toda la lógica y las consultas con `PrismaService` |
| Model | `models/` | DTOs de entrada y salida, y tipos del recurso |

### Agregar un recurso (ejemplo: buildings)

1. `src/models/building.dto.ts`: DTOs de entrada y salida.
2. `src/services/buildings.service.ts`: lógica, inyectando `PrismaService`.
3. `src/controllers/buildings.controller.ts`: endpoints, inyectando `BuildingsService`.
4. Registrar el controller en `controllers` y el service en `providers` de `app.module.ts`.
5. Tests junto a cada archivo: `buildings.service.spec.ts` y `buildings.controller.spec.ts`.

Para Auth o Storage, inyectar el cliente con `@Inject(SUPABASE_CLIENT)` (de `config/supabase.provider.ts`).

## Problemas frecuentes

| Síntoma | Solución |
| --- | --- |
| La API no arranca: `Faltan variables de entorno requeridas` | Completar `backend/.env` |
| `/health` responde 503 | La base no responde: `npm run status` (Supabase) y `npm run logs` |
| `failed to connect to the docker API` | Abrir Docker Desktop |
| `npm install <paquete>` falla con `edgesOut` | Bug de npm 10: `npm install -g npm@11` |
| `npx prisma migrate` se cuelga | Usar `npm run db:migrate` |
| Puerto 54322 ocupado | Cerrar el otro proceso, o cambiar `db.port` en `supabase/config.jsonc` y el puerto en `DATABASE_URL` |
| `supabase start` o `npx supabase` no se encuentran | `npm install` en la raíz (el CLI es una dependencia del repo) |
| `Cannot find module` después de un pull | `npm run up` (recrea `node_modules` desde la imagen) |

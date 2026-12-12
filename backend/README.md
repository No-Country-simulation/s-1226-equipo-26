# EdiFlow — Backend

API de EdiFlow en **NestJS 12 + Prisma 7** sobre **PostgreSQL (Supabase)**. Expone los endpoints que consumen las tres superficies del frontend (administración, portería y residente).

> **Camino rápido** (con Docker Desktop abierto):
>
> ```bash
> # desde la raíz del repo
> npm install && npm run db:start
>
> # desde backend/
> cp .env.example .env
> npm install
> npm run db:generate
> npm run db:migrate
> npm run start:dev
> ```
>
> Listo si `http://localhost:3000/health` responde `{"status":"ok","database":"up"}`.

---

## Índice

1. [Requisitos](#requisitos)
2. [Inicializar en local, paso a paso](#inicializar-en-local-paso-a-paso)
3. [Estructura de carpetas](#estructura-de-carpetas)
4. [Variables de entorno](#variables-de-entorno)
5. [Scripts](#scripts)
6. [Base de datos y migraciones](#base-de-datos-y-migraciones)
7. [Cómo agregar un módulo nuevo](#cómo-agregar-un-módulo-nuevo)
8. [Tests](#tests)
9. [Problemas frecuentes](#problemas-frecuentes)

---

## Requisitos

| Herramienta | Versión | Para qué |
| --- | --- | --- |
| Node.js | 22 (`nvm use` en la raíz) | Correr la API |
| npm | 11 recomendado | Instalar dependencias (ver [problemas frecuentes](#problemas-frecuentes)) |
| Docker Desktop | Abierto y corriendo | La CLI de Supabase levanta Postgres con Docker |

---

## Inicializar en local, paso a paso

### 1. Levantar la base de datos (desde la raíz del repo)

```bash
npm install          # instala la CLI de Supabase (devDependency de la raíz)
npm run db:start     # la primera vez descarga imágenes de Docker: tarda varios minutos
npm run db:status    # muestra URLs y claves locales
```

Esto levanta el stack completo de Supabase en Docker:

| Servicio | URL local |
| --- | --- |
| Postgres | `postgresql://postgres:postgres@127.0.0.1:54322/postgres` |
| API de Supabase (Auth, Storage) | `http://127.0.0.1:54321` |
| Studio (explorador visual) | `http://127.0.0.1:54323` |
| Mailpit (emails de prueba de Auth) | `http://127.0.0.1:54324` |

### 2. Configurar variables de entorno (desde `backend/`)

```bash
cp .env.example .env
```

Los valores de Postgres ya apuntan al stack local. Completá `SUPABASE_ANON_KEY` y `SUPABASE_JWT_SECRET` con lo que muestra `npm run db:status` en la raíz (`ANON_KEY` y `JWT_SECRET`).

### 3. Instalar dependencias y preparar Prisma

```bash
npm install
npm run db:generate   # genera el cliente tipado en src/generated/prisma
npm run db:migrate    # aplica las migraciones a la base local
npm run db:seed       # (opcional) carga datos de prueba
```

### 4. Levantar la API

```bash
npm run start:dev
```

### 5. Verificar

```bash
curl http://localhost:3000/health
# {"status":"ok","database":"up"}
```

Si responde `503` con `"database":"down"`, la base no está levantada o `DATABASE_URL` está mal.

### Para apagar todo

```bash
# Ctrl+C en la terminal de la API, y desde la raíz:
npm run db:stop
```

---

## Estructura de carpetas

```
backend/
├── prisma/
│   ├── schema.prisma          Esquema de la base: modelos, enums, relaciones
│   ├── seed.ts                Datos de desarrollo y demo
│   └── migrations/            Migraciones generadas por Prisma (se crea con la primera)
├── src/
│   ├── main.ts                Punto de entrada: carga .env y levanta Nest
│   ├── app.module.ts          Módulo raíz: importa PrismaModule, HealthModule y los módulos de features
│   ├── prisma/
│   │   ├── prisma.module.ts   Módulo global: cualquier módulo puede inyectar PrismaService
│   │   └── prisma.service.ts  Cliente de Prisma conectado con @prisma/adapter-pg
│   ├── health/
│   │   ├── health.module.ts
│   │   ├── health.controller.ts       GET /health: estado de la API y de la base
│   │   └── health.controller.spec.ts  Test unitario
│   ├── modules/               Un módulo por feature (vacía por ahora)
│   └── generated/prisma/      Cliente generado por Prisma. NO se commitea ni se edita
├── test/
│   └── app.e2e-spec.ts        Test e2e de /health (requiere la base local)
├── prisma.config.ts           Configuración de Prisma: schema, migraciones, seed y URL de conexión
├── .env.example               Plantilla de variables de entorno
├── nest-cli.json              Configuración de la CLI de Nest
├── tsconfig.json              TypeScript (ESM, nodenext, strict)
├── tsconfig.build.json        TypeScript para el build (solo src/, sin tests)
├── vitest.config.ts           Tests unitarios (*.spec.ts)
├── vitest.config.e2e.ts       Tests e2e (*.e2e-spec.ts)
├── .oxlintrc.json             Linter (oxlint)
└── .prettierrc                Formato (comillas simples, trailing commas)
```

### Qué va en cada lugar

| Si necesitás... | Va en... |
| --- | --- |
| Crear o cambiar una tabla | `prisma/schema.prisma` + `npm run db:migrate` |
| Agregar una política RLS | SQL dentro de una migración de Prisma ([ver abajo](#políticas-rls)) |
| Endpoints de una feature (ej. edificios) | `src/modules/edificios/` |
| Acceder a la base desde un servicio | Inyectar `PrismaService` en el constructor |
| Datos de prueba | `prisma/seed.ts` |

### Decisiones técnicas a tener en cuenta

- **ESM:** el proyecto usa `"type": "module"`. Los imports relativos llevan extensión `.js` aunque el archivo sea `.ts` (`import { X } from './x.js'`).
- **Prisma 7 con driver adapter:** la app se conecta a Postgres con `@prisma/adapter-pg` usando `DATABASE_URL`. Las migraciones usan `DIRECT_URL` (configurado en `prisma.config.ts`).
- **Vitest** en lugar de Jest, y **oxlint** en lugar de ESLint (defaults de Nest 12).

---

## Variables de entorno

Definidas en `.env` (copiado de `.env.example`). `.env` **nunca** se commitea.

| Variable | Local | Deploy (Supabase cloud) | Para qué |
| --- | --- | --- | --- |
| `PORT` | `3000` | Lo asigna Railway | Puerto de la API |
| `DATABASE_URL` | `postgresql://postgres:postgres@127.0.0.1:54322/postgres` | Pooler, puerto `6543`, con `?pgbouncer=true` | Conexión de la app |
| `DIRECT_URL` | Igual que `DATABASE_URL` | Conexión directa, puerto `5432` | Migraciones (el pooler no las soporta) |
| `SUPABASE_URL` | `http://127.0.0.1:54321` | URL del proyecto | Auth y Storage |
| `SUPABASE_ANON_KEY` | `ANON_KEY` de `npm run db:status` | Dashboard de Supabase | Auth |
| `SUPABASE_JWT_SECRET` | `JWT_SECRET` de `npm run db:status` | Dashboard de Supabase | Validar los JWT de los usuarios |

---

## Scripts

| Comando | Qué hace |
| --- | --- |
| `npm run start:dev` | API en modo watch (se reinicia al guardar) |
| `npm run start:debug` | Igual, con el inspector de Node |
| `npm run build` | Genera el cliente de Prisma y compila a `dist/` |
| `npm run start:prod` | Corre el build (`node dist/main`) |
| `npm run lint` | Linter (oxlint) |
| `npm run format` | Formatea con Prettier |
| `npm test` | Tests unitarios |
| `npm run test:watch` | Tests unitarios en modo watch |
| `npm run test:cov` | Tests con cobertura |
| `npm run test:e2e` | Tests e2e (requiere la base local) |
| `npm run db:generate` | Regenera el cliente de Prisma |
| `npm run db:migrate` | Crea y aplica migraciones en local (`prisma migrate dev`) |
| `npm run db:deploy` | Aplica migraciones pendientes sin crear nuevas (deploy) |
| `npm run db:seed` | Ejecuta `prisma/seed.ts` |
| `npm run db:studio` | Abre Prisma Studio para ver los datos |

> Usá estos scripts en lugar de `npx prisma ...`: en Windows detectamos que `npx prisma migrate` se puede colgar.

---

## Base de datos y migraciones

**Regla de oro: Prisma es el único dueño del esquema.** No crees ni modifiques tablas desde Supabase Studio ni con `supabase/migrations`. Si hay dos sistemas de migración, se pisan.

### Flujo para cambiar el esquema

1. Editá `prisma/schema.prisma`.
2. Creá y aplicá la migración con un nombre descriptivo:
   ```bash
   npm run db:migrate -- --name agrega_tabla_edificios
   ```
3. Commiteá el schema **y** la carpeta nueva en `prisma/migrations/`.
4. Tus compañeros, al hacer pull, corren `npm run db:migrate` para aplicarla.

### Políticas RLS

Prisma no maneja RLS en el schema, así que se escribe como SQL dentro de una migración:

```bash
npm run db:migrate -- --create-only --name rls_edificios
# editar prisma/migrations/<timestamp>_rls_edificios/migration.sql y agregar:
#   ALTER TABLE "Building" ENABLE ROW LEVEL SECURITY;
#   CREATE POLICY ... ;
npm run db:migrate
```

> Importante: el usuario `postgres` con el que se conecta Prisma **se saltea RLS**. RLS protege los accesos directos con la clave anon de Supabase, pero en la API el aislamiento por edificio tiene que resolverse también en el código.

### Resetear la base local

```bash
# desde la raíz: borra TODO, incluidas las tablas de Prisma
npx supabase db reset

# desde backend/: vuelve a crear las tablas
npm run db:migrate
npm run db:seed
```

---

## Cómo agregar un módulo nuevo

Ejemplo con `edificios`:

```bash
npx nest g module modules/edificios
npx nest g controller modules/edificios
npx nest g service modules/edificios
```

Nest lo registra solo en `app.module.ts`. Estructura esperada:

```
src/modules/edificios/
├── edificios.module.ts
├── edificios.controller.ts
├── edificios.controller.spec.ts
├── edificios.service.ts
├── edificios.service.spec.ts
└── dto/
    ├── create-edificio.dto.ts
    └── update-edificio.dto.ts
```

Para usar la base, inyectá `PrismaService` (no hace falta importar `PrismaModule`, es global):

```ts
@Injectable()
export class EdificiosService {
  constructor(private readonly prisma: PrismaService) {}
}
```

---

## Tests

| Tipo | Archivos | Comando | Necesita la base |
| --- | --- | --- | --- |
| Unitarios | `src/**/*.spec.ts` | `npm test` | No (se mockea `PrismaService`) |
| e2e | `test/**/*.e2e-spec.ts` | `npm run test:e2e` | Sí (`npm run db:start` en la raíz) |

El test de `src/health/health.controller.spec.ts` sirve de ejemplo para mockear Prisma.

---

## Problemas frecuentes

| Síntoma | Causa | Solución |
| --- | --- | --- |
| `npm install <paquete>` falla con `Cannot read properties of null (reading 'edgesOut')` | Bug de npm 10 | `npm install -g npm@11`, o `npx npm@11 install <paquete>` |
| `npx prisma migrate ...` se queda colgado | Comportamiento de `npx` en Windows | Usar los scripts: `npm run db:migrate` |
| `/health` responde 503 | La base no está levantada | `npm run db:start` en la raíz y revisar `DATABASE_URL` |
| `npm run db:start` falla con `failed to connect to the docker API` | Docker Desktop cerrado | Abrir Docker Desktop y reintentar |
| `Cannot find module '../generated/prisma/client.js'` | No se generó el cliente | `npm run db:generate` |
| El primer `npm run test:e2e` tarda mucho | Arranque en frío de Vitest | Es normal la primera vez; las siguientes tardan segundos |
| Puerto 3000 ocupado | Otro proceso (o el frontend) | `PORT=3001` en `.env` |

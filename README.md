# EdiFlow

Gestión de edificios con tres superficies: administración (desktop), portería (tablet) y residente (PWA mobile). Equipo S-1226-26 de No Country.

## Stack

| Capa | Tecnología |
| --- | --- |
| Frontend | Next.js (App Router) + TypeScript + Tailwind 4 + shadcn/ui |
| Backend | NestJS 12 + Prisma 7 |
| Base de datos | PostgreSQL (en local: Supabase CLI sobre Docker; en deploy: Supabase) |
| Auth / Realtime / Storage | Supabase (en local: Supabase CLI; en deploy: Supabase cloud) |
| Deploy | Vercel (web) + Railway (API) + Supabase (DB) |

## Estructura

```
/
├── backend/             API NestJS + Prisma          → ver backend/README.md
├── frontend/            Next.js                      → ver frontend/README.md
├── supabase/            Config del Supabase CLI (stack local) → ver supabase/README.md
├── docs/                Requerimientos, dominio y modelo de datos → ver docs/README.md
├── qa/                  Plan de pruebas, casos y colecciones → ver qa/README.md
├── docker-compose.yml   Entorno local: api + web (la base la levanta el Supabase CLI)
└── package.json         Atajos del entorno (up, down, reset, status, logs, seed)
```

## Levantar todo en local

El entorno local son dos piezas: el **Supabase CLI** levanta Postgres, Auth, Realtime, Storage, Mailpit y Studio, y **Docker Compose** levanta la API y la web. `npm run up` arranca las dos.

Requisitos: **Docker Desktop abierto** (Docker Compose 2.24 o superior) y **Node.js 22 con npm**. El Supabase CLI viene como dependencia del repo: se usa con `npx supabase ...`, no hace falta instalarlo.

```bash
# 1. Dependencias de la raíz (instala el Supabase CLI)
npm install

# 2. Variables de entorno (una sola vez)
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env.local

# 3. Levantar Supabase, API y web
npm run up            # = supabase start + docker compose up -d --build

# 4. Copiar las claves locales a backend/.env y frontend/.env.local
npx supabase status   # anon key, service_role key y JWT secret

# 5. Migraciones y datos de prueba
npm run reset         # reaplica las migraciones y carga el seed (la API ya aplica las migraciones al arrancar)
```

Después de completar las claves en los `.env`, reiniciar la API y la web (`npm run up` otra vez) para que las lean.

| Servicio | URL | Verificación |
| --- | --- | --- |
| Web | http://localhost:3000 | Portada con links a las tres superficies |
| API | http://localhost:3001/health | `{"status":"ok","database":"up"}` |
| Base | `postgresql://postgres:postgres@localhost:54322/postgres` | Conectarse con cualquier cliente de Postgres |
| Supabase API (Auth, Storage, Realtime) | http://localhost:54321 | `npx supabase status` |
| Studio | http://localhost:54323 | Explorar tablas y usuarios |
| Mailpit | http://localhost:54324 | Bandeja de los mails que envía Auth |

La primera vez tarda varios minutos (descarga las imágenes de Supabase e instala dependencias). Después, el código se recarga solo al guardar.

Verificar con `docker compose ps` (la `api` tiene que figurar como `healthy`) y `npm run status` (stack de Supabase). Si la `api` se reinicia en bucle, ver `npm run logs` (lo más común: falta una variable en `backend/.env`).

### Comandos

| Comando | Qué hace |
| --- | --- |
| `npm run up` | Levanta Supabase y construye y levanta API y web (reinstala dependencias si cambiaron) |
| `npm run down` | Detiene API, web y Supabase (los datos se conservan) |
| `npm run reset` | **Borra la base local**, reaplica las migraciones de Prisma y carga el seed |
| `npm run status` | Estado, URLs y claves del stack de Supabase (`supabase status`) |
| `npm run logs` | Muestra los logs de API y web en vivo |
| `npm run seed` | Carga los datos de prueba en la base |
| `docker compose ps` | Estado y salud de API y web |

> **Nunca correr `supabase db reset` solo.** Borra el schema `public` y con él las tablas de Prisma, y la base queda sin esquema. Usar siempre `npm run reset`, que después reaplica las migraciones y el seed.

### Problemas frecuentes

| Síntoma | Solución |
| --- | --- |
| `failed to connect to the docker API` | Abrir Docker Desktop |
| Puerto 54322 (o 54321, 54323, 54324) ocupado | Cerrar el otro proceso, o cambiar los puertos en `supabase/config.jsonc` y en los `.env` |
| `supabase start` falla porque ya hay un stack corriendo | `npm run down` y volver a `npm run up` |
| La API no conecta a la base | Comprobar `npm run status`; desde el contenedor la base se alcanza por `host.docker.internal:54322` |
| Los mails de Auth no llegan | Se leen en Mailpit: http://localhost:54324 |
| Ver usuarios, tablas o Storage | Studio: http://localhost:54323 |

Guías de cada parte: [backend/README.md](backend/README.md) · [frontend/README.md](frontend/README.md) · [docs/README.md](docs/README.md)

## Reglas de base de datos

- **Prisma es el único dueño del esquema.** Las tablas se crean con migraciones de Prisma (`backend/prisma/migrations`), nunca a mano.
- Las políticas RLS se escriben como SQL dentro de una migración de Prisma.
- La base local es el stack del Supabase CLI: los roles, el schema `auth` y los servicios (Auth, Realtime, Storage) existen igual que en cloud, así que las mismas migraciones corren en los dos lados. `supabase/migrations/` queda vacía a propósito.
- No ejecutar `supabase db reset` directamente: usar `npm run reset`.
- Nunca commitear `.env`. Solo las plantillas `.env.example`.

# EdiFlow

Gestión de edificios con tres superficies: administración (desktop), portería (tablet) y residente (PWA mobile). Equipo S-1226-26 de No Country.

## Stack

| Capa | Tecnología |
| --- | --- |
| Frontend | Next.js (App Router) + TypeScript + Tailwind 4 + shadcn/ui |
| Backend | NestJS 12 + Prisma 7 |
| Base de datos | PostgreSQL en Supabase (en local, con la CLI de Supabase sobre Docker) |
| Auth / Storage | Supabase |
| Deploy | Vercel (web) + Railway (API) + Supabase (DB) |

## Estructura

```
/
├── backend/    API NestJS + Prisma        → ver backend/README.md
├── frontend/   Next.js                    → ver frontend/README.md
├── supabase/   Configuración del stack local de Supabase
├── docs/       Requerimientos, dominio y modelo de datos → ver docs/README.md
├── qa/         Plan de pruebas, casos y colecciones → ver qa/README.md
└── package.json  Scripts de la base local (db:start, db:stop, db:status)
```

## Requisitos

- Node.js 22 (`nvm use` toma la versión de `.nvmrc`)
- npm 11 recomendado. Con npm 10, `npm ci` funciona, pero agregar paquetes al backend (`npm install <paquete>`) puede fallar con `Cannot read properties of null (reading 'edgesOut')`, un bug de npm 10. Actualizar con `npm install -g npm@11`
- Docker Desktop corriendo (la CLI de Supabase levanta el stack con Docker)

## Setup local

```bash
# 1. Base de datos (desde la raíz)
npm install
npm run db:start        # la primera vez descarga las imágenes, tarda unos minutos
npm run db:status       # muestra URLs y claves locales para los .env

# 2. Backend
cd backend
cp .env.example .env
npm install
npm run db:generate
npm run db:migrate
npm run start:dev       # http://localhost:3000/health

# 3. Frontend (en otra terminal)
cd frontend
cp .env.example .env.local
npm install
npm run dev             # http://localhost:3001
```

Guías completas de cada parte, con estructura, variables de entorno, scripts y problemas frecuentes:

- [backend/README.md](backend/README.md)
- [frontend/README.md](frontend/README.md)
- [docs/README.md](docs/README.md)

Studio de Supabase (explorador de la base): `http://localhost:54323`.

## Reglas del equipo

### Ramas

```
feature/* ──PR──► dev ──PR (release)──► main
```

- Todo trabajo sale de `dev` en una rama `feature/<ticket>-<descripcion>` (o `fix/`, `chore/`).
- Los PRs van siempre a `dev`. `main` solo recibe PRs desde `dev` al cerrar un release.
- Commits con [Conventional Commits](https://www.conventionalcommits.org/es/): `feat:`, `fix:`, `chore:`, `docs:`, `test:`.

### Base de datos

- **Prisma es el único dueño del esquema.** Las tablas se crean con migraciones de Prisma (`backend/prisma/migrations`), nunca desde Supabase Studio ni con `supabase/migrations`.
- Las políticas RLS se escriben como SQL dentro de una migración de Prisma (`npm run db:migrate -- --create-only`, editar el SQL y aplicar).
- `npx supabase db reset` borra también las tablas de Prisma: después correr `npm run db:migrate` en `backend/`.
- Nunca commitear `.env`. Solo las plantillas `.env.example`.

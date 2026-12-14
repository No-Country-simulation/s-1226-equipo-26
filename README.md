# EdiFlow

Gestión de edificios con tres superficies: administración (desktop), portería (tablet) y residente (PWA mobile). Equipo S-1226-26 de No Country.

## Stack

| Capa | Tecnología |
| --- | --- |
| Frontend | Next.js (App Router) + TypeScript + Tailwind 4 + shadcn/ui |
| Backend | NestJS 12 + Prisma 7 |
| Base de datos | PostgreSQL (en local: imagen oficial de Supabase en Docker Compose; en deploy: Supabase) |
| Auth / Storage | Supabase (proyecto de desarrollo) |
| Deploy | Vercel (web) + Railway (API) + Supabase (DB) |

## Estructura

```
/
├── backend/             API NestJS + Prisma          → ver backend/README.md
├── frontend/            Next.js                      → ver frontend/README.md
├── docker/db/init/      Script de inicio de la base (extensiones)
├── docs/                Requerimientos, dominio y modelo de datos → ver docs/README.md
├── qa/                  Plan de pruebas, casos y colecciones → ver qa/README.md
├── docker-compose.yml   Entorno local: db + api + web
└── package.json         Atajos para el compose (up, down, reset, logs, seed)
```

## Levantar todo en local

Requisitos: **Docker Desktop abierto** (Docker Compose 2.24 o superior) y **Node.js 22 con npm** para los atajos `npm run ...`. Sin Node, los equivalentes son `docker compose up -d --build --renew-anon-volumes`, `docker compose down`, etc.

```bash
# 1. Variables de entorno (una sola vez)
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env.local
# completar en backend/.env las claves del proyecto Supabase de desarrollo

# 2. Levantar base, API y web
npm run up            # = docker compose up -d --build
```

| Servicio | URL | Verificación |
| --- | --- | --- |
| Web | http://localhost:3000 | Portada con links a las tres superficies |
| API | http://localhost:3001/health | `{"status":"ok","database":"up"}` |
| Base | `postgresql://postgres:postgres@localhost:5432/postgres` | Conectarse con cualquier cliente de Postgres |

La primera vez tarda varios minutos (descarga imágenes e instala dependencias). Después, el código se recarga solo al guardar.

Verificar con `docker compose ps`: `db` y `api` tienen que figurar como `healthy`. Si la `api` se reinicia en bucle, ver `npm run logs` (lo más común: falta una variable en `backend/.env`).

**Puerto 5432 ocupado** (otro Postgres en tu máquina): crear un archivo `.env` en la raíz con `DB_PORT=5433` y volver a `npm run up`.

### Comandos

| Comando | Qué hace |
| --- | --- |
| `npm run up` | Construye y levanta los tres servicios (reinstala dependencias si cambiaron) |
| `npm run down` | Los detiene (los datos se conservan) |
| `npm run reset` | Los detiene y **borra la base** (`docker compose down -v`) |
| `npm run logs` | Muestra los logs en vivo |
| `npm run seed` | Carga los datos de prueba en la base |
| `docker compose ps` | Estado y salud de cada servicio |

Guías de cada parte: [backend/README.md](backend/README.md) · [frontend/README.md](frontend/README.md) · [docs/README.md](docs/README.md)

## Reglas de base de datos

- **Prisma es el único dueño del esquema.** Las tablas se crean con migraciones de Prisma (`backend/prisma/migrations`), nunca a mano.
- Las políticas RLS se escriben como SQL dentro de una migración de Prisma.
- La base local usa la imagen oficial de Supabase: los roles y el schema `auth` existen igual que en cloud, así que las mismas migraciones corren en los dos lados.
- Nunca commitear `.env`. Solo las plantillas `.env.example`.

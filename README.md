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

El entorno local utiliza Supabase CLI para PostgreSQL,
Auth, Realtime, Storage, Mailpit y Studio, y Docker
Compose para la API y la web.

Requisitos: Docker Desktop abierto, Docker Compose
2.24 o superior y Node.js 22 con npm.

### Primera instalación

#### 1. Instalar dependencias

Desde la raíz del repositorio:

```bash
npm ci
```

Crear los archivos de entorno a partir de
`backend/.env.example` y `frontend/.env.example`.

No sobrescribir archivos .env existentes.

#### 2. Levantar Supabase local

```bash
npx supabase start
npx supabase status
```

Completar las claves de Supabase en los archivos
de entorno correspondientes.

Las claves privadas nunca se suben al repositorio.

#### 3. Aplicar las migraciones iniciales

```bash
docker compose build api
docker compose run --rm --no-deps api npm run db:deploy
```

Las migraciones crean el esquema, las políticas RLS
y los roles internos de PostgreSQL.

#### 4. Configurar el usuario restringido

Conectarse a PostgreSQL local:

```bash
docker exec -it supabase_db_ediflow psql -X -h 127.0.0.1 -U postgres -d postgres -W
```

La contraseña administrativa predeterminada del
Supabase local es postgres.

Dentro de psql:

```sql
\password ediflow_app
```

Asignar una contraseña local y confirmarla.

Salir mediante:

```sql
\q
```

Completar backend/.env:

- DATABASE_URL: conexión con ediflow_app.
- DIRECT_URL: conexión administrativa con postgres.
- EDIFLOW_APP_DB_PASSWORD: contraseña local de ediflow_app.
- SUPABASE_URL: URL interna de Supabase.
- SUPABASE_JWT_ISSUER: emisor del JWT.
- SUPABASE_SERVICE_ROLE_KEY: clave privada del backend.

Formato de DATABASE_URL:

postgresql://ediflow_app:PASSWORD@host.docker.internal:54322/postgres

Si la contraseña contiene caracteres reservados,
codificarlos correctamente en la URL.

#### 5. Configurar los usuarios de prueba

Desde Supabase Studio, crear los usuarios Auth de prueba
y copiar sus identificadores a las variables SEED_AUTH_*
de backend/.env.

Los usuarios deben estar confirmados para poder iniciar
sesión mediante email y contraseña.

#### 6. Levantar la aplicación

```bash
npm run up
npm run seed
```

El seed utiliza DIRECT_URL y vincula los usuarios Auth
con las cuentas, personas y roles del dominio.

No utilizar npm run reset para una instalación normal.

#### 7. Verificar el entorno

```bash
docker compose ps
docker compose exec api npm run test
docker compose exec api npm run test:e2e
docker compose exec api npm run db:drift
```

La API debe responder correctamente en:

http://localhost:3001/health

### Arranques posteriores

Una vez configurado el entorno:

```bash
npm run up
```

La API utiliza exclusivamente el rol restringido
ediflow_app para las consultas ordinarias.

Si se reconstruye la base desde cero, comprobar
nuevamente la configuración del rol y los usuarios Auth.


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

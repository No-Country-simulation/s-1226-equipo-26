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
npm --prefix backend ci
```

El setup usa `backend/.env.example` y
`frontend/.env.example` cuando los archivos de entorno
no existen. Si ya existen, conserva su contenido y solo
actualiza las variables locales que le corresponde.

#### 2. Levantar Supabase local

```bash
npx supabase start
```

El setup lee `supabase status` directamente; no hace
falta copiar URLs ni claves a mano. Las claves privadas
nunca se suben al repositorio.

#### 3. Aplicar las migraciones iniciales

```bash
docker compose build api
docker compose run --rm --no-deps api npm run db:deploy
```

Las migraciones crean el esquema, las políticas RLS
y los roles internos de PostgreSQL.

#### 4. Configurar el entorno local

```bash
npm run setup:local
```

El comando genera `EDIFLOW_APP_DB_PASSWORD` y `QR_SECRET`
si faltan, configura el rol `ediflow_app` y comprueba que
pueda conectar sin `BYPASSRLS`. Después actualiza
`backend/.env` y `frontend/.env.local` con las URLs y
claves del stack local, sin imprimir los secretos.

Si ya existen secretos válidos, los conserva. Si
`QR_SECRET` existe pero tiene menos de 32 caracteres, se
detiene para que lo corrijas en vez de rotarlo en silencio.
También se detiene ante valores ambiguos (`#` sin comillas,
espacios externos) o comentarios que no pueda preservar.
Si falla después de modificar el rol, volvé a ejecutarlo
hasta que termine en verde antes de usar la configuración.

Para ejecutar la API y los tests directamente en el host,
usá el modo host:

```bash
npm --prefix backend run setup:local -- --host
```

El modo predeterminado escribe `host.docker.internal` para
los contenedores; `--host` conserva `127.0.0.1`.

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

Si se reconstruye la base desde cero, volvé a aplicar las
migraciones y ejecutá `npm run setup:local`; después revisá
los usuarios Auth de prueba.


### Comandos

| Comando | Qué hace |
| --- | --- |
| `npm run up` | Levanta Supabase y construye y levanta API y web (reinstala dependencias si cambiaron) |
| `npm run down` | Detiene API, web y Supabase (los datos se conservan) |
| `npm run reset` | **Borra la base local**, reaplica las migraciones de Prisma y carga el seed |
| `npm run status` | Estado, URLs y claves del stack de Supabase (`supabase status`) |
| `npm run setup:local` | Genera/configura secretos locales, verifica `ediflow_app` y actualiza los `.env` locales |
| `npm run logs` | Muestra los logs de API y web en vivo |
| `npm run seed` | Carga los datos de prueba en la base |
| `docker compose ps` | Estado y salud de API y web |

> **Nunca correr `supabase db reset` solo.** Borra el schema `public` y con él las tablas de Prisma, y la base queda sin esquema. Usar siempre `npm run reset`, que después reaplica las migraciones y el seed.

### CI y secretos

Este repositorio todavía no tiene workflows de CI; no se
asume un proveedor. El canal depende del entorno:

- **CI efímera con Supabase CLI:** repetir el orden de esta
  guía en modo `--host`. El setup genera los secretos de esa
  corrida y no requiere compartir `EDIFLOW_APP_DB_PASSWORD`
  ni `QR_SECRET`.
- **CI contra cloud o deploy:** cargar `DATABASE_URL`,
  `DIRECT_URL` (solo migraciones; el seed es solo local),
  `SUPABASE_URL`, `SUPABASE_JWT_ISSUER`,
  `SUPABASE_SERVICE_ROLE_KEY` y `QR_SECRET` en el gestor de
  secretos del proveedor que se configure. Nunca en el repo,
  issues o chat. El frontend solo recibe URLs y claves publicables;
  jamás la service-role key.

Si una service-role key se comparte por chat o queda
expuesta, debe revocarse y rotarse en Supabase cloud, y luego
actualizarse en los secretos de API/CI. Este repo no ejecuta
esa rotación externa.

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

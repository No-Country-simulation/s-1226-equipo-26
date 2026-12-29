# EdiFlow — Backend

API de EdiFlow en **NestJS 12 + Prisma 7** sobre **PostgreSQL**. Expone los endpoints que consumen las tres superficies del frontend.

## Levantar

Desde la raíz del repo, con Docker Desktop abierto, seguí la
[guía de primera instalación](../README.md#primera-instalación).
El setup se ejecuta con `npm run setup:local`; para procesos
fuera de Docker, con
`npm --prefix backend run setup:local -- --host`.

Después levantá el stack con `npm run up`. Listo si
`http://localhost:3001/health` responde
`{"status":"ok","database":"up"}`.

Al arrancar, el contenedor `api` genera el cliente de Prisma, aplica las migraciones pendientes y levanta en modo watch: los cambios en `src/` se recargan solos.

### Sin Docker para la API (opcional)

Con el stack de Supabase corriendo (`npx supabase start`, desde la raíz):

```bash
cd backend
npm install
npm run setup:local -- --host
npm run db:generate
npm run start:dev
```

En `backend/.env`, `DATABASE_URL` tiene que apuntar a `127.0.0.1:54322`.
El setup lo genera y verifica antes de reemplazar el archivo.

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

| Variable | Finalidad |
| --- | --- |
| DATABASE_URL | Conexión restringida de la API mediante ediflow_app |
| DIRECT_URL | Conexión administrativa para migraciones y seed |
| EDIFLOW_APP_DB_PASSWORD | Contraseña local del rol restringido y pruebas; la genera `setup:local` si falta |
| SUPABASE_URL | URL del servicio Supabase |
| SUPABASE_JWT_ISSUER | Emisor esperado de los JWT |
| SUPABASE_SERVICE_ROLE_KEY | Clave privada del cliente de servidor |
| QR_SECRET | Secreto HMAC de pases, mínimo 32 caracteres; lo genera `setup:local` si falta |
| PORT | Puerto de la API, por defecto 3001 |
| SEED_AUTH_* | Identificadores Auth de los usuarios de prueba |

La API rechaza el inicio si su conexión principal
no utiliza ediflow_app con RLS activo.

DIRECT_URL no debe utilizarse en servicios de dominio.

La clave service_role de Supabase tampoco debe
utilizarse para evitar las políticas de aislamiento.

Para la primera instalación, seguir el README
principal del repositorio.

Las credenciales reales nunca se versionan.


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


## Autenticación, RBAC y acceso a datos

### Protección de endpoints

AuthGuard y RolesGuard son globales.

Los endpoints protegidos deben declarar sus roles
mediante @Roles().

Las rutas sin roles declarados se deniegan por defecto.

@Public() se reserva para rutas expresamente públicas,
como GET /health.

La identidad se obtiene mediante @CurrentUser().

No aceptar orgId, accountId, personId ni roles del body
como prueba de identidad o autorización.

### Consultas mediante RLS

Los servicios de dominio deben utilizar
RlsContextService para ejecutar operaciones autenticadas.

Todas las consultas de una operación deben utilizar
el cliente tx recibido dentro de la transacción.

Ejemplo:

```typescript
return this.rls.run(user, async (tx) => {
  return tx.building.findMany({
    where: {
      orgId: user.orgId,
      isActive: true,
    },
  });
});
```

No utilizar PrismaService directamente para consultar
recursos protegidos fuera del contexto RLS.

El contexto se establece localmente en la transacción
y se elimina al finalizarla.

### Auditoría administrativa

Las operaciones administrativas deben registrar
su evento mediante AuditService.emit(tx, input)
dentro de la misma transacción del cambio.

El emisor valida identidad, actor, organización,
recurso y acción.

Si la auditoría falla, debe revertirse la operación.

Actualmente están habilitadas las acciones created
y updated para:

- building
- tower
- unit
- person
- unit_membership
- staff
- shift

Los eventos operativos y de sistema requieren
mecanismos específicos de autorización.

### Datos sensibles

Las tablas qr_passes y deliveries tienen permisos
limitados por columna.

No utilizar SELECT * ni consultas Prisma que soliciten
columnas secretas de estas tablas.

Utilizar proyecciones explícitas con select.

Los hashes, nonce y códigos de retiro no deben formar
parte de los DTOs enviados al frontend.

### Límites actuales

Las operaciones de consumo de QR, check-in, check-out,
auditoría operativa, Realtime y Storage requieren
integración específica con los módulos responsables.

No resolver permisos faltantes mediante conexiones
privilegiadas ni deshabilitando RLS.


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

## Administración de Core — ED-114

Los endpoints de Core requieren autenticación mediante
Supabase Auth.

Las operaciones administrativas requieren el rol admin.
Las consultas GET /units y GET /units/:id también admiten
el rol porter, limitado por RLS a los edificios con turno vigente.

| Método | Ruta | Operación |
| --- | --- | --- |
| GET | /buildings | Listar edificios |
| POST | /buildings | Crear edificio |
| GET | /buildings/:id | Consultar edificio |
| PATCH | /buildings/:id | Editar edificio |
| GET | /buildings/:id/towers | Listar torres |
| POST | /buildings/:id/towers | Crear torre |
| GET | /units | Listar unidades (admin y porter) |
| POST | /units | Crear unidad |
| GET | /units/:id | Consultar unidad (admin y porter) |
| PATCH | /units/:id | Editar unidad |
| GET | /people | Listar personas |
| POST | /people | Crear persona |
| GET | /people/:id | Consultar persona |
| PATCH | /people/:id | Editar persona |
| GET | /units/:id/memberships | Listar membresías |
| POST | /units/:id/memberships | Crear membresía |
| PATCH | /units/:id/memberships/:membershipId | Cerrar, reducir o extender vigencia |
| GET | /staff | Listar personal |
| POST | /staff | Crear asignación de personal |
| GET | /staff/:id | Consultar personal |
| PATCH | /staff/:id | Editar personal |
| GET | /staff/:id/shifts | Listar turnos |
| POST | /staff/:id/shifts | Crear turno |
| PATCH | /staff/:id/shifts/:shiftId | Editar turno |

### Reglas de administración

- El sistema está dedicado a una única organización.
- Los edificios no se pueden desactivar.
- Los identificadores y relaciones estructurales son inmutables.
- Las unidades, personas y asignaciones de personal
  admiten desactivación lógica.
- Las membresías conservan su historial de vigencias.
- El final del turno debe ser posterior al inicio.
- No se permite el borrado físico de los recursos.
- Las escrituras administrativas utilizan RLS.
- La auditoría se emite dentro de la misma transacción.
- La vinculación con cuentas de Supabase Auth permanece
  separada del CRUD de personas.
- Portería puede consultar unidades únicamente durante
  un turno vigente en el edificio correspondiente.
- Administración puede extender la vigencia de membresías
  siempre que no exista superposición para la misma
  persona y unidad, independientemente del rol.
- Las membresías vencidas no conceden acceso.
- Las respuestas de membresías y personal incluyen personName.
- Las actualizaciones sin modificaciones efectivas no
  generan eventos de auditoría.

### Documentación OpenAPI

- /docs: documentación de los endpoints implementados.
- /docs-json: contrato JSON de la API implementada.
- /docs-s1: contrato general del Sprint 1.

### Pruebas de Core

Ejecutar desde la raíz del repositorio:

    docker compose exec api npm run test:e2e -- test/core.e2e-spec.ts
    docker compose exec api npm run test:e2e -- test/membership-validity.e2e-spec.ts
    docker compose exec api npm run test:e2e -- test/porter-scope.e2e-spec.ts

Las pruebas de Core utilizan la autenticación simulada
y las políticas RLS reales de PostgreSQL.

## ED-209 — Entregas

### Documentación

- Especificación: [Deliveries](../docs/04-specs/deliveries.md).
- Contrato de integración: [Deliveries API](../docs/04-specs/deliveries-api.md).
- Swagger: http://localhost:3001/docs.
- OpenAPI: http://localhost:3001/docs-json.

### Configuración

- DELIVERY_CODE_SECRET: secreto HMAC de 32 bytes,
  representado mediante 64 caracteres hexadecimales.
- SUPABASE_URL: origen interno de Supabase.
- SUPABASE_PUBLIC_URL: origen accesible desde el navegador.
- SUPABASE_SERVICE_ROLE_KEY: utilizada únicamente por el backend.

En Docker local:

- SUPABASE_URL=http://host.docker.internal:54321
- SUPABASE_PUBLIC_URL=http://127.0.0.1:54321

En producción debe utilizarse un origen público HTTPS.

No versionar secretos reales ni proporcionar la
service role key al frontend.

### Almacenamiento

El módulo utiliza el bucket privado deliveries.

Para provisionar o comprobar el bucket local:

```bash
docker compose exec api node scripts/provision-deliveries-storage.mjs
```

Formatos admitidos: JPEG, PNG y WEBP.
Tamaño máximo: 5 MiB.

Las URLs firmadas tienen una duración de 60 segundos.

### Pruebas

```bash
docker compose exec api npm run test
docker compose exec api npm run test:e2e -- test/deliveries-read.e2e-spec.ts
docker compose exec api npm run test:e2e -- test/deliveries-write.e2e-spec.ts
docker compose exec api npm run test:storage
```

La suite test:storage requiere Supabase local con
el servicio de Storage disponible.

La suite E2E de escritura utiliza mocks para Storage
y para el emisor operativo de auditoría.

La integración real de auditoría depende de los
PR #66 y #69 y debe validarse antes del cierre de ED-209.

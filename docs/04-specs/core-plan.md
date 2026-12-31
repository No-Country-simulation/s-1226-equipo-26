
---
estado: borrador
version: 0.1
fecha: 2026-12-21
---

# Plan técnico — ED-114

## 1. Objetivo

Implementar los endpoints administrativos de Core
de acuerdo con core.md, reutilizando ED-112 y ED-113.

## 2. Arquitectura

- Controllers: recepción HTTP y validación de entradas.
- Services: lógica de negocio y operaciones transaccionales.
- Models: DTOs, tipos de entrada y respuestas.
- RlsContextService: contexto de identidad en PostgreSQL.
- AuditService: emisión de eventos administrativos.
- AuthGuard y RolesGuard: autenticación y autorización.

Todas las operaciones de dominio se ejecutan mediante
el rol restringido ediflow_app.

No utilizar DIRECT_URL ni credenciales privilegiadas
para evitar restricciones RLS.

## 3. Componentes de implementación

### Bloque 1 — Fundamentos y auditoría

- Validadores reutilizables.
- Validación de UUID, fechas y campos obligatorios.
- Paginación, búsqueda y orden estable.
- Mapeo de errores PostgreSQL y Prisma a errores HTTP.
- Incorporación de tower al catálogo de auditoría.
- Nueva migración SQL del emisor administrativo.
- Pruebas de permisos y atomicidad.

### Bloque 2 — Edificios, torres y unidades

- BuildingsController y BuildingsService.
- Gestión de torres mediante rutas dependientes del edificio.
- UnitsController y UnitsService.
- Validación de relaciones entre edificio, torre y unidad.
- Edificios: creación, consulta y edición de nombre
  y dirección, sin desactivación ni borrado.
- Unidades: desactivación lógica, conservando historial.
- Identificadores y relaciones inmutables.

### Bloque 3 — Personas y membresías

- PeopleController y PeopleService.
- Gestión de membresías mediante rutas dependientes de unidad.
- Validación de períodos y superposiciones.
- Cierre de vigencias sin eliminar historial.
- Vinculación con cuentas: pendiente de definición del TL.

### Bloque 4 — Personal y turnos

- StaffController y StaffService.
- Gestión de asignaciones y turnos.
- Validación de intervalos.
- Verificación de revocación de permisos.

## 4. Contratos HTTP

Mantener los contratos definidos en sprint1.openapi.ts,
alineando las decisiones confirmadas con el frontend.

Códigos previstos:

- 200: consulta o actualización correcta.
- 201: creación correcta.
- 400: entrada inválida.
- 401: autenticación ausente o inválida.
- 403: rol no autorizado.
- 404: recurso inexistente o fuera del ámbito visible.
- 409: conflicto de integridad o regla de dominio.

## 5. Estrategia de pruebas

- Tests unitarios de DTOs y servicios.
- Tests E2E de los endpoints administrativos.
- Integración con PostgreSQL utilizando ediflow_app.
- Aislamiento entre ámbitos.
- Validación de membresías y turnos.
- Atomicidad de escritura y auditoría.
- Rechazo de escrituras sin identidad.
- Conservación de las restricciones SQL existentes.

## 6. Entrega

Separar los cambios en PR pequeños:

1. Documentación y planificación.
2. Fundamentos, auditoría y estructura.
3. Personas, membresías, personal y turnos.

Cada bloque debe aprobar sus pruebas antes de integrarse.

## 7. Verificaciones finales

- npm run test
- npm run test:e2e
- npm run lint
- npm run build
- npm run db:drift
- Prisma migrate status
- git diff --check

Conservar las migraciones previamente aplicadas. ED-217
reemplaza el índice units_building_tower_code_unique por
units_building_code_unique mediante una migración nueva.

No modificar las políticas de acceso relacionadas con
el QR sin coordinar con ED-115.

## 8. Decisiones de arquitectura

- El sistema está dedicado a una única organización.
- No se implementa gestión de múltiples organizaciones.
- Se conservan org_id y las restricciones RLS existentes.
- Los edificios no pueden desactivarse.
- Se restringirá la escritura de buildings.is_active
  mediante una nueva migración, conservando el esquema
  y el valor predeterminado existente.
- La vinculación de cuentas permanece pendiente de
  confirmación del TL.

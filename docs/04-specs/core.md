
---
estado: borrador
version: 0.2
fecha: 2026-12-23
---

# SPEC — Core · ED-114

## 1. Identidad

- Área: Core.
- Sprint: 1.
- Issue: #24.
- Rama: feature/ED-114-core-crud.
- HEAD de referencia: a553bb7.
- Dependencias: ED-112 y ED-113.
- Requisitos: RF-03 a RF-07 y RF-13.
- Seguridad transversal: RF-01 y RF-02.

## 2. Comportamiento actual

- El modelo de edificios, torres, unidades, personas,
  membresías, personal y turnos se encuentra implementado.
- Core expone 24 operaciones: 22 exclusivas de administración
  y 2 consultas de unidades compartidas con portería.
- Portería puede consultar unidades de los edificios
  en los que tiene un turno vigente.
- ED-113 proporciona autenticación, RBAC y contexto RLS.
- AuditService admite la emisión administrativa
  para las entidades de Core, incluida tower.
- Las operaciones administrativas se ejecutan con
  el rol restringido ediflow_app.
- Las relaciones estructurales permanecen protegidas.
- Los edificios no admiten desactivación.
- La gestión de cuentas y credenciales permanece
  separada del CRUD administrativo.
- El contrato OpenAPI se encuentra alineado con las
  operaciones implementadas.

## 3. Requisitos y criterios de aceptación

### R-CORE-01 — Gestión de edificios

- Origen: RF-03, RN-01, RN-04, UC-02.
- Comportamiento: administración puede crear, consultar,
  listar y editar los edificios de la organización.
- Criterios:
  - Un administrador crea un edificio válido.
  - Un nombre duplicado devuelve 409.
  - Los datos incompletos devuelven 400.
  - Se pueden modificar el nombre y la dirección.
  - No se permite desactivar edificios.
  - No se permite el borrado físico.
- Estado: vigente.

### R-CORE-02 — Gestión de torres y unidades

- Origen: RF-03, RF-04, RN-02, RN-04, UC-02, UC-03.
- Comportamiento: administración gestiona las torres
  y unidades correspondientes a cada edificio.
- Criterios:
  - Se crea una torre dentro de un edificio autorizado.
  - Se crea una unidad con torre opcional.
  - Se rechazan relaciones con otro edificio.
  - El código de unidad es único dentro del edificio, aunque haya varias torres.
  - No se modifica buildingId ni towerId al editar una unidad.
  - La desactivación lógica de unidades conserva los registros históricos.
    - Portería puede listar y consultar unidades de los edificios
    en los que tiene un turno vigente.
  - La finalización del turno revoca el acceso de portería
    a las unidades del edificio correspondiente.
  - La creación y modificación de unidades son exclusivas
    de administración.
- Estado: vigente.

### R-CORE-03 — Gestión de personas

- Origen: RF-05, RN-04, RN-07, UC-04.
- Comportamiento: administración puede crear, consultar,
  listar, editar y desactivar personas.
- Criterios:
  - Una persona puede existir sin cuenta de usuario.
  - El nombre es obligatorio.
  - Los datos de contacto son opcionales.
  - La desactivación conserva las relaciones históricas.
  - La gestión de cuentas y roles requiere autorización
    específica.
- Estado: vigente.

### R-CORE-04 — Membresías y vigencias

- Origen: RF-06, RN-05, RN-06, UC-05.
- Comportamiento: administración registra las membresías
  de propietarios e inquilinos y sus períodos de vigencia.
- Criterios:
  - Una persona puede tener membresías en distintas unidades.
  - Propietarios e inquilinos diferentes pueden coexistir.
  - Se rechazan períodos inválidos.
  - Los intervalos de vigencia incluyen la fecha de inicio
    y excluyen la fecha de fin.
  - Se rechazan membresías superpuestas de una misma
    persona en la misma unidad, independientemente del rol.
  - Administración puede corregir la fecha de inicio y
    cerrar, reducir, extender o quitar la fecha de fin.
  - Una modificación que provoca una superposición devuelve 409.
  - Una fecha de fin anterior o igual al inicio devuelve 400.
  - Las modificaciones de vigencia conservan el identificador,
    la persona, la unidad y el rol de la membresía.
  - Una membresía vencida no concede acceso.
  - El listado de membresías de una unidad incluye vigentes,
    programadas y finalizadas; conserva el historial.
  - Las respuestas incluyen personId y personName.
- Estado: vigente.

### R-CORE-05 — Personal y turnos

- Origen: RF-07, RN-16, UC-06.
- Comportamiento: administración registra personal,
  asignaciones a edificios y turnos.
- Criterios:
  - Se registra personal asociado a una persona existente.
  - Se rechazan relaciones entre organizaciones diferentes.
  - El fin del turno debe ser posterior al inicio.
  - El acceso de portería depende de un turno vigente.
  - El personal inactivo no obtiene acceso operativo.
  - Las respuestas de personal incluyen personId y personName
    sin incorporar los datos de contacto de la persona.
- Estado: vigente.

### R-CORE-06 — Listados y búsqueda

- Origen: RF-03, RF-04, RF-05, RF-06, RF-07; ED-114.
- Comportamiento: los listados admiten búsqueda,
  paginación y filtros según el contrato correspondiente.
- Criterios:
  - La paginación devuelve items, page, pageSize y total.
  - La búsqueda respeta el ámbito autorizado.
  - Los filtros inválidos devuelven 400.
  - El orden de resultados es estable.
  - Personal se ordena por nombre de persona y luego por ID de
    asignación; editar el cargo no cambia su posición, salvo que
    deje de coincidir con el filtro de búsqueda.
- Estado: vigente.

### R-CORE-07 — Seguridad administrativa

- Origen: RF-01, RF-02, RN-01, RN-03; ED-113.
- Comportamiento: las operaciones administrativas de Core
  son exclusivas de administración, excepto las consultas
  GET /units y GET /units/{id}, que también se permiten
  a portería según su turno vigente.
- Criterios:
  - El sistema está dedicado a una única organización.
  - Un administrador puede gestionar todos sus edificios.
  - Se mantiene el aislamiento por edificio para portería y por unidad para residentes.
  - La identidad y el ámbito autorizado se resuelven desde el contexto de seguridad del backend.
  - Se conserva la protección RLS en PostgreSQL.
- Estado: vigente.

### R-CORE-08 — Auditoría

- Origen: RF-13, RN-18, RN-21; ED-114.
- Comportamiento: cada alta y modificación efectiva queda
  registrada mediante un evento con actor y fecha.
- Criterios:
  - Se emiten acciones created y updated.
  - Las operaciones de torres también son auditadas.
  - Una operación fallida no genera un evento de éxito.
  - Si falla la auditoría, se revierte la modificación.
  - Los registros de auditoría permanecen inmutables.
  - Las solicitudes de actualización que no modifican
    los datos existentes no generan eventos de auditoría.
- Estado: vigente.

## 4. Fuera de alcance

- Generación y consumo de QR: ED-115 y ED-116.
- Implementación del frontend administrativo: ED-107.
- Modificación del mecanismo de autenticación de ED-113.
- Borrado físico de entidades históricas.
- Asignación arbitraria de credenciales y roles.

## 5. Decisiones pendientes y confirmadas

- Confirmado por TL: incorporar tower al emisor de auditoría.
- Confirmado por TL: towerId inmutable en edición de unidades.
- Pendiente de TL: alcance y procedimiento de vinculación
  de personas con cuentas de Supabase Auth.
- Coordinar con ED-115 los cambios relativos al día local.
- Preservar la unicidad de código por edificio y las restricciones de vigencia existentes.
- Confirmado por TL: no se permite desactivar edificios.
- Confirmado por TL: el sistema opera para una única
  organización y no contempla gestión multi-organización.
- Se preservan org_id, las relaciones y las restricciones
  de seguridad como mecanismos internos de integridad.
- Confirmado por TL: portería puede listar y consultar
  unidades de los edificios donde tiene un turno vigente.
- Confirmado por TL: la fecha de fin de una membresía
  puede extenderse siempre que no genere superposiciones.
- ED-217: el código de unidad es único por edificio y se permite
  corregir la fecha de inicio sin superponer vigencias.

## 6. Historial de cambios

| Fecha | Versión | Cambio |
| --- | --- | --- |
| 2026-12-21 | 0.1 | Borrador inicial de Core para revisión de ED-114. |
| 2026-12-23 | 0.2 | Correcciones del PR #63: permisos de portería, extensión de membresías, auditoría efectiva y nombres de personas en las respuestas. |

---
estado: borrador
version: 0.2
fecha: 2026-12-12
alcance: Sprint 1 detallado (Gate G1), Sprint 2 declarado, Sprint 3+ fuera
---

# Documentación de EdiFlow

Índice y convenciones. Si este documento y un archivo de la carpeta discrepan, manda el archivo.

## 1. Qué hay acá y qué no

| Bloque | Contenido | Estado |
| --- | --- | --- |
| `01-requerimientos/` | Visión, interesados, restricciones, RF, RNF, reglas de negocio, casos de uso | Borrador completo para Sprint 1 |
| `02-dominio/` | Contexto y alcance, entidades, modelo de datos con ERD, estados, matriz RLS | Borrador completo para Sprint 1; entidades de S2 declaradas |
| `03-arquitectura/` | Estrategia de solución, bloques, runtime, despliegue, ADR, riesgos | Vacía a propósito. Qué debe ir en cada archivo: [03-arquitectura/README.md](03-arquitectura/README.md) |
| `qa/` | Plan de pruebas, casos de prueba y colecciones Postman | Existe, es de QA. Se enlaza, no se copia |
| `backend/`, `frontend/` | Guías de operación y convenciones de código | Existen. La fuente del esquema es `backend/prisma/schema.prisma` |
| `04-specs/` | Spec viva por área: criterios de aceptación testeables, cada `R-<ÁREA>-<nn>` citando su `RF-xx` | Empieza vacía. Convención y plantilla: [04-specs/README.md](04-specs/README.md) |

Fuera de alcance de todo el proyecto (definido en el Backlog V3): WhatsApp, pagos de gastos comunes, hardware de acceso, app nativa.

## 2. Convenciones

- **Idioma:** contenido en español; tablas, columnas y rutas de API en inglés (`access_events`, `unit_memberships`), igual que el backlog.
- **Archivos:** ASCII, minúsculas, guiones. Sin ñ ni tildes.
- **Identificadores:** `RF-xx` requerimiento funcional, `RNF-xx` no funcional, `RN-xx` regla de negocio, `UC-xx` caso de uso. Los `ED-xxx` son del Backlog V3 y no se renumeran.
- **Diagramas:** Mermaid dentro del `.md`. Nada de imágenes binarias como fuente principal.
- **Esquema:** Prisma implementa, `02-dominio/03-modelo-datos.md` describe. Si cambia uno, cambia el otro en el mismo PR.
- **Estado por documento:** `estado` (borrador / revisión / aprobado), `version`, `fecha`. El Gate G1 exige un ERD *firmado*: sin estado no se puede demostrar.
- **Trazabilidad:** una fila por requerimiento en la tabla de §4. Nada de narrar el ciclo en prosa.
- **Spec vs documentación:** `docs/` dice **qué** hace falta y **por qué**; `04-specs/<área>.md` dice **cómo se comprueba**. Ninguna copia a la otra: la spec cita el `RF-xx`. Los criterios de aceptación existen solo en la spec.

## 3. Actores y superficies

| Actor | Superficie | Ruta | Qué hace |
| --- | --- | --- | --- |
| Administración | Desktop | `/admin` | Edificios, unidades, personas, membresías, personal, reglas, tickets |
| Portería | Tablet | `/porteria` | Validar pases, registrar ingreso/egreso, recibir deliveries |
| Residente (propietario o inquilino) | PWA mobile | `/resident/home` | Preautorizar visitas, ver pases, ver sus deliveries, reservar, crear tickets |
| Sistema | — | — | Emite eventos, notifica, ejecuta jobs de recordatorio |

## 4. Matriz de trazabilidad

Columnas: el `ED` del backlog, el requerimiento, el caso de uso, la entidad principal y el endpoint previsto (ninguno está implementado al 2026-12-12).

### Sprint 1

| ED | RF | UC | Entidad | Endpoint previsto |
| --- | --- | --- | --- | --- |
| ED-106 | RF-01 | UC-01 | — (Supabase Auth) | `POST /auth/session` |
| ED-113, ED-119 | RF-02 | UC-01 | `organizations` | transversal (guard + RLS) |
| ED-107, ED-114 | RF-03 | UC-02 | `buildings` | `/buildings` |
| ED-107, ED-114 | RF-04 | UC-03 | `units` | `/units` |
| ED-107, ED-114 | RF-05 | UC-04 | `people` | `/people` |
| ED-114 | RF-06 | UC-05 | `unit_memberships` | `/units/:id/memberships` |
| ED-114 | RF-07 | UC-06 | `staff`, `shifts` | `/staff` |
| ED-108 | RF-08 | UC-07 | `visits` | `/visits` |
| ED-104, ED-115 | RF-09 | UC-08 | `qr_passes` | `/visits/:id/passes` |
| ED-109, ED-116 | RF-10 | UC-09 | `access_events` | `POST /access-events/check-in` |
| ED-116 | RF-11 | UC-10 | `access_events` | `POST /access-events/:id/check-out` |
| ED-110 | RF-12 | UC-11 | `visits`, `access_events` | `GET /porteria/board` |
| ED-117 | RF-20 | UC-11 | `visits`, `access_events` | `GET /porteria/visits/today` |
| ED-112, ED-310 | RF-13, RF-21 | transversal | `events` | solo escritura interna |

### Sprint 2

| ED | RF | UC | Entidad |
| --- | --- | --- | --- |
| ED-204, ED-205, ED-209 | RF-15 | UC-13 | `deliveries` |
| ED-206, ED-210 | RF-16 | UC-14 | `spaces` |
| ED-208, ED-211, ED-214 | RF-17 | UC-15 | `reservations` |
| ED-207, ED-212, ED-215 | RF-18 | UC-16 | `tickets`, `ticket_comments`, `attachments` |

### Sprint 3

| ED | RF | UC | Entidad |
| --- | --- | --- | --- |
| ED-304, ED-309, ED-314 | RF-14 | UC-12 | `events` (lectura agregada) |
| ED-302, ED-305 | RF-19 | UC-12 | `events` + búsqueda |

### Sin requisito asociado (infraestructura y opcionales)

`ED-101`, `ED-102`, `ED-103`, `ED-111`, `ED-118`, `ED-120`, `ED-121`, `ED-122`, `ED-123` son setup, diseño o pruebas: se cubren con RNF y con `qa/`. Los opcionales (`ED-303`, `ED-306`–`ED-308`, `ED-312`, `ED-313`, `ED-405`) no se documentan hasta que el equipo los active.

## 5. Pendientes que bloquean la redacción

| Pendiente | Dueño | Bloquea |
| --- | --- | --- |
| Decidir opcionales: mudanzas, notificaciones, KPIs | Equipo | Alcance v1 y entidades de S3 |
| Nombre del gate: el PR #2 dice `G0`, el backlog define `G1` | Equipo | Lenguaje de la propuesta |
| Definir ventana de validez del pase QR: global o por edificio | Backend | RN-12 |
| Confirmar si `events` se protege por permisos de rol, trigger, o ambos | Backend | RN-19, modelo de datos |
| Dónde vive la numeración arc42: solo `03-arquitectura/` o todos los bloques | Autor de la propuesta | Nombres de archivo |

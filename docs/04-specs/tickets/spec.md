---
estado: aprobado
version: 1.0
fecha: 2026-12-31
---

# SPEC — TICKETS · especificación de dominio

> **Fuente interina de alcance (ED-212):** aprobada el 2026-12-31 tras ejecutar `T-00` (alineación de `RF-18`, `RF-22`, `RN-03`, `RN-16`, `RN-18`, `RN-27..29`, `UC-16` y `02-dominio/*`) y la revisión final; toma la issue #56 como autoridad de alcance, alineada con ED-217 (#91), ED-213 y la excepción de adjuntos para G2 (dueño/fecha de follow-up por registrar en la issue #56).

## 1. Recorte del área

- **Qué resuelve:** que residentes, portería y administración reporten incidentes, mantenimientos y solicitudes —tanto de una unidad como de áreas comunes del edificio—, que administración asigne un responsable y gestione el ciclo de vida con plazos claros (SLA), y que toda la conversación y cada cambio queden trazados para seguimiento y auditoría.
- **Requisitos que cubre:** RF-18, RF-22 (emisión de eventos de ticket); con RF-02 (ámbitos por rol) y RF-07 (personal del edificio) como dependencias.
- **Fuera de alcance (esta entrega):**
  - **Adjuntos de tickets:** diferidos a follow-up como excepción registrada del Gate G2 (dueño y fecha se fijan al aprobar esta spec). No es criterio de aceptación de ED-212 ni de ED-215 en esta entrega.
  - **Listado, detalle y seguimiento de tickets para Portería:** según el alcance acordado de ED-217 (#91), portería solo crea tickets.
  - Edición de título/descripción/prioridad después de creado, y edición o borrado de comentarios.
  - Estado intermedio de asignación y estado terminal de cierre (el ciclo v1 tiene tres estados: abierto, en curso y resuelto).
  - Restringir a administración a un único edificio activo (requiere un cambio aparte sobre el ámbito de sesión y RF-02).
  - Interfaz visual (ED-207 / ED-208) y validación final de QA (ED-215).

## 2. Actores del área

| Actor | Objetivo en esta área | Qué puede hacer | Qué no puede hacer |
| --- | --- | --- | --- |
| Residente | reportar problemas de su unidad o del área común y seguir su avance | crear tickets para una unidad donde tiene membresía vigente o sin unidad (área común de un edificio donde tiene membresía vigente); ver y listar los tickets de sus unidades vigentes y los que creó (incluso si su membresía venció después); comentar en los tickets que puede ver | ver tickets de otra unidad sin membresía o creados por terceros en área común; asignar o desasignar responsables; cambiar el estado o reabrir tickets |
| Portería | reportar novedades operativas detectadas durante su turno | crear tickets para una unidad del edificio donde tiene turno vigente o sin unidad (área común) | listar tickets, ver el detalle, comentar, asignar responsables, cambiar el estado o reportar en un edificio sin turno vigente |
| Administración | atender, delegar y resolver los tickets de su organización | crear tickets para cualquier unidad o área común de su organización; listar y ver todos los tickets de su organización (con opción de filtrar por edificio); asignar responsable; cambiar estado y reabrir tickets resueltos; comentar | cambiar el tipo de un ticket ya creado; desasignar un responsable ya asignado; asignar a una persona que no sea personal activo del mismo edificio; saltar a una transición no permitida |
| Sistema | conservar trazabilidad íntegra | registrar un evento auditable con actor, fecha y dato mínimo en cada creación, asignación, transición de estado y comentario, de forma inseparable del cambio | omitir el evento de un hecho que sí ocurrió, o permitir modificar/borrar eventos históricos |

## 3. Reglas que esta área no puede romper

Solo IDs y por qué aplican. El texto completo vive en `docs/01-requerimientos/06-reglas-negocio.md`.

- RN-01 — todo ticket pertenece a un edificio y a una organización.
- RN-03 — cada actor opera solo dentro de su ámbito autorizado.
- RN-04 — tickets, comentarios y eventos son historia; no se borran físicamente.
- RN-06 — un residente solo opera sobre unidades con membresía vigente.
- RN-16 — portería solo opera con personal activo y turno vigente en el edificio.
- RN-18 — toda creación, asignación, cambio de estado y comentario emite evento con actor, ámbito y fecha.
- RN-19 — la bitácora de eventos es de solo agregado (no admite modificación ni borrado); esto hace segura la reapertura con actor registrado.
- RN-26 — un único ticket para los tres tipos (`incidente`, `mantenimiento`, `solicitud`); el tipo no cambia tras crearse.
- RN-27 — solo se admiten transiciones válidas de estado; cualquier salto inválido se rechaza.
- RN-28 — el plazo de resolución (SLA) se calcula desde la creación según prioridad, se detiene al resolver y reinicia al reabrir.
- RN-29 — el residente ve los tickets de sus unidades vigentes y siempre los que él mismo creó (incluso si su membresía venció); no ve tickets de otras unidades del mismo edificio.

## 4. Objetivo y criterio de éxito

- **Qué cambia para el usuario:** cualquier reporte de unidad o área común entra por un solo canal con tipo, prioridad y vencimiento calculado; administración lo asigna a personal real del edificio y cada paso (incluidos comentarios y reaperturas) queda registrado con quién lo hizo y cuándo.
- **Criterio de éxito (medible y agnóstico a la tecnología):**
  - El 100 % de las combinaciones de transición de estado (válidas e inválidas) están verificadas con pruebas automatizadas (RNF-21).
  - Cero fugas entre edificios u organizaciones: un residente nunca ve tickets ajenos de otra unidad y portería solo puede crear en su edificio con turno vigente (RNF-02).
  - Cada creación, asignación, cambio de estado y comentario deja exactamente un evento auditable con actor y fecha; si el registro del evento falla, el cambio tampoco se guarda.
- **Cómo sabremos que falló:** aparecen tickets con tipo modificado, transiciones inválidas aceptadas, reaperturas sin actor, responsables que no pertenecen al personal activo del edificio, tickets de área común atados a una unidad falsa, fugas de visibilidad hacia residentes no autorizados o Portería listando/comentando tickets.

## 5. Historias priorizadas

### P1 · Crear y consultar tickets de unidad y de área común — se entrega sola

- **Actor · valor:** Residente, Portería y Administración · reportar cualquier incidente, mantenimiento o solicitud en un único flujo, diferenciando si afecta a una unidad o a un área común.
- **Escenarios:**
  - Dado un residente con membresía vigente en la unidad A · Cuando crea un ticket indicando tipo (`incidente`, `mantenimiento` o `solicitud`), prioridad (`baja`, `media` o `alta`), título, descripción y la unidad A · Entonces el ticket queda registrado en estado `abierto`, con el autor tomado de la sesión y su plazo SLA calculado según la prioridad.
  - Dado un residente con membresía vigente en al menos una unidad del edificio A, portería con turno vigente en A o administración · Cuando crea un ticket sin indicar unidad · Entonces el ticket queda registrado como ticket de área común del edificio A.
  - Dado un residente · Cuando lista tickets o abre un detalle · Entonces ve únicamente los tickets de sus unidades vigentes y los que él mismo creó (incluidos los de área común y tickets propios cuya membresía venció después), filtrables por tipo, estado, prioridad, unidad y responsable; los de otra unidad no aparecen ni son accesibles.
  - Dado un administrador · Cuando lista tickets con o sin filtro por edificio · Entonces ve los tickets de su organización (o solo los del edificio filtrado si pertenece a su organización).
  - Dado un usuario de portería con turno vigente en el edificio A · Cuando crea un ticket para el edificio A (unidad del edificio o área común) · Entonces el ticket se crea correctamente.
  - Dado un usuario de portería · Cuando intenta listar tickets, ver el detalle o crear un ticket en un edificio sin turno vigente · Entonces la operación se rechaza sin devolver datos ni crear el ticket.
  - Dado un residente · Cuando intenta crear un ticket para una unidad donde no tiene membresía vigente · Entonces se rechaza sin crear nada.
  - Dado un ticket ya creado · Cuando se intenta cambiar su tipo · Entonces se rechaza.
  - Dado una entrada inválida o incompleta (tipo, prioridad, título o descripción faltantes o fuera de catálogo) · Cuando se intenta crear el ticket · Entonces se rechaza indicando el campo afectado.

### P1 · Asignar responsable y gestionar transiciones de estado con SLA

- **Actor · valor:** Administración · delegar el trabajo a personal real del edificio y controlar el avance con plazos medibles y sin saltos inconsistentes.
- **Escenarios:**
  - **Transiciones permitidas** (todas exclusivas de Administración; la asignación de responsable es independiente y no cambia el estado):
    - `abierto → en_curso`: cambia el estado.
    - `abierto → resuelto`: cambia el estado, registra la hora de resolución y detiene el SLA (se evalúa contra la hora de resolución).
    - `en_curso → resuelto`: cambia el estado, registra la hora de resolución y detiene el SLA.
    - `resuelto → en_curso` (reapertura): cambia el estado, limpia la hora de resolución y inicia un nuevo plazo SLA desde la reapertura, dejando registrado el actor en la bitácora (respaldado por ser de solo agregado, RN-19).
  - Dado un administrador · Cuando asigna un ticket a una persona que es personal activo del mismo edificio · Entonces el responsable queda guardado y el estado del ticket no cambia.
  - Dado un administrador · Cuando intenta asignar a una persona que no es personal activo de ese edificio (o pertenece a otro edificio u organización), o intenta desasignar dejando el responsable vacío · Entonces se rechaza sin modificar el ticket.
  - Dado un residente o portería · Cuando intenta asignar responsable o cambiar el estado de un ticket · Entonces se rechaza sin modificar el ticket.
  - Dado un ticket en `abierto` · Cuando administración lo pasa directamente a `resuelto` · Entonces queda resuelto con hora de resolución, SLA detenido y evento registrado de forma atómica (no queda a medias).
  - Dado un ticket en `en_curso` o `resuelto` · Cuando se intenta volver a `abierto` · Entonces se rechaza sin modificar el ticket ni emitir evento.
  - Dado un ticket en cualquier estado · Cuando se intenta cambiarlo al mismo estado en que ya está · Entonces se rechaza sin emitir evento duplicado.
  - Dado un ticket creado con prioridad `alta`, `media` o `baja` · Cuando se calcula el vencimiento y el estado del SLA · Entonces el plazo es 24 h (alta), 72 h (media) o 120 h (baja) desde la creación (o plazo completo nuevo desde la reapertura), y el estado derivado al consultar (sin persistirlo) distingue `en_plazo` / `vencido` (solo si ya pasó el vencimiento; en el instante exacto sigue `en_plazo`) y `resuelto_en_plazo` / `resuelto_fuera_de_plazo` (evaluado contra la hora de resolución).

### P2 · Comentar en un ticket visible

- **Actor · valor:** Residente y Administración · mantener el seguimiento dentro del propio ticket con autor y fecha.
- **Escenarios:**
  - Dado un administrador o un residente que puede ver un ticket · Cuando agrega un comentario con contenido no vacío · Entonces el comentario queda guardado con el identificador del autor de la sesión (sin exponer datos personales de terceros) y la fecha, visible en el detalle del ticket en orden cronológico.
  - Dado un residente que no puede ver un ticket · Cuando intenta comentar en él · Entonces se rechaza sin guardar el comentario.
  - Dado un usuario de portería · Cuando intenta comentar en un ticket · Entonces se rechaza sin guardar el comentario.
  - Dado un comentario con contenido vacío o solo espacios · Cuando se intenta enviar · Entonces se rechaza indicando el campo afectado.

### P1 · Trazabilidad auditable de cada hecho del ticket

- **Actor · valor:** Sistema y Administración · reconstruir quién creó, asignó, cambió el estado, reabrió o comentó cada ticket, para la Ficha 360 y auditoría.
- **Escenarios:**
  - Dado la creación de un ticket por residente, portería o administración · Cuando la operación se confirma · Entonces queda un evento de creación con actor, fecha, organización, edificio, unidad (o vacío si es área común), tipo y prioridad.
  - Dado una asignación válida · Cuando se confirma · Entonces queda un evento de asignación con actor, fecha y el responsable asignado.
  - Dado cualquier cambio de estado válido (incluida reapertura `resuelto → en_curso`) · Cuando se confirma · Entonces queda un evento de cambio de estado con actor, fecha, estado anterior y estado nuevo.
  - Dado un comentario agregado · Cuando se confirma · Entonces queda un evento de comentario asociado al ticket con actor, fecha y referencia al comentario.
  - Dado un fallo al registrar el evento de auditoría · Cuando se intenta cualquiera de las operaciones anteriores · Entonces la operación de negocio tampoco se persiste.
  - Dado una operación rechazada (permiso denegado, transición inválida, responsable inválido) · Cuando se rechaza · Entonces no se emite ningún evento.

## 6. Requisitos

| ID | Requisito | Origen | Historia | Estado |
| --- | --- | --- | --- | --- |
| R-TIC-01 | Un único flujo crea y filtra los tres tipos de ticket (`incidente`, `mantenimiento`, `solicitud`) y el tipo es inmutable tras crearse | RF-18 · RN-26 · UC-16 | P1 | implementado |
| R-TIC-02 | Un ticket admite unidad opcional: si no tiene unidad representa un área común del edificio; si tiene unidad debe pertenecer al mismo edificio y organización | RF-18 · RN-01, RN-06 · UC-16 | P1 | implementado |
| R-TIC-03 | La visibilidad respeta ámbitos: administración ve los de su organización (filtrable por edificio); residente ve los de sus unidades vigentes y siempre los que creó (incluso si su membresía venció); portería no lista ni consulta tickets | RF-18, RF-02 · RN-03, RN-06, RN-29 · RNF-02 · UC-16 | P1 | implementado |
| R-TIC-04 | Portería con personal activo y turno vigente puede crear tickets para su edificio (unidad o área común); fuera de turno o en otro edificio se rechaza | RF-18, RF-02, RF-07 · RN-03, RN-16 · UC-16 | P1 | implementado |
| R-TIC-05 | Solo administración asigna responsable, y este debe ser personal y persona activos del mismo edificio del ticket; asignar no cambia el estado y no existe desasignación en el MVP | RF-18, RF-07 · RN-03, RN-27 · UC-16 | P1 | implementado |
| R-TIC-06 | Solo administración cambia el estado mediante las cuatro transiciones válidas (`abierto → en_curso`, `abierto → resuelto`, `en_curso → resuelto`, `resuelto → en_curso`); cualquier otra se rechaza por transición prohibida y la reapertura exige actor registrado | RF-18 · RN-19, RN-27 · RNF-21 · UC-16 | P1 | implementado |
| R-TIC-07 | El SLA se calcula según prioridad (24 h alta, 72 h media, 120 h baja), se detiene al resolver, reinicia con plazo completo al reabrir y deriva estado al consultar sin persistirlo (`en_plazo`, `vencido` si `ahora > vencimiento`, `resuelto_en_plazo`, `resuelto_fuera_de_plazo`) | RF-18 · RN-28 · UC-16 | P1 | implementado |
| R-TIC-08 | Administración y residentes con visibilidad sobre el ticket pueden agregar comentarios no vacíos con identificador del autor de sesión y fecha (sin exponer nombres de terceros), ordenados cronológicamente; no se editan ni borran; portería no comenta | RF-18 · RN-04, RN-29 · UC-16 | P2 | implementado |
| R-TIC-09 | Creación, asignación, cambio de estado y comentario emiten cada uno su evento auditable de solo agregado (con unidad vacía en área común) en la misma operación atómica (si falla el evento, no persiste el cambio) | RF-22 · RN-18, RN-19, RN-21 · UC-16 | P1 | implementado |
| R-TIC-10 | Toda entrada mal formada o fuera de catálogo en creación, filtros, asignación, transición o comentario se rechaza indicando el campo afectado (distinto de una transición prohibida sobre un estado válido) | RF-18 · RNF-19 | P1 | implementado |

## 7. Decisiones a confirmar al aprobar esta spec

| # | Punto | Propuesta escrita en esta spec | Bloquea implementación | Dueño | Estado |
| --- | --- | --- | --- | --- | --- |
| 1 | Alcance de Portería (`ED-217`: #77 cerrada vs #91 abierta) | **Opción B:** solo crea tickets (sin listado, detalle ni comentarios), alineado con el fuera de alcance de la #91. Opción A (ver sus reportes) queda como fase 2 | No (cerrada) | PM | acordada |
| 2 | Ámbito de Administración | **Admin por organización** con filtro opcional por edificio, alineado con RF-02 y `TC-MT-04` aprobado. La issue #56 se alinea a RF-02 | No (cerrada) | PM | acordada |
| 3 | Criterio de responsable | Personal (`staff`) activo del **mismo edificio** (`staff.is_active` y persona activa, sin exigir turno vigente), validado en negocio y reforzado en la capa de datos sin alterar la FK. Personal de otro edificio queda como fase 2 | No (cerrada) | PM / TL | acordada |
| 4 | Excepción de adjuntos (G2) | Diferido a follow-up (estimación 1–1,5 días); registrar dueño y fecha en la issue #56 y en `tasks.md` | No para iniciar, sí para cerrar G2 | PM | pendiente firma |
| 5 | Evento de comentarios | Acción `commented` asociada al ticket con referencia al comentario | No (acordado en revisión) | PM / TL | acordada |
| 6 | Política SLA (`R-TIC-07`) | **Confirmada:** 24/72/120 h según prioridad (`alta`/`media`/`baja`), reapertura reinicia el plazo completo, `now == slaDueAt` es `en_plazo` (`vencido` con `now > slaDueAt`) y `slaState` derivado en lectura | No (cerrada) | PM / TL | acordada |
| 7 | Membresía vencida y autor de comentarios | **Cerradas:** residente siempre ve los tickets que creó (aunque venza su membresía); comentarios devuelven solo el identificador de autor, sin nombre completo | No (cerradas) | Kevin | acordada |

## 8. Historial de cambios (solo se agrega)

| Fecha | Requisito | Antes → después | Motivo | Commit |
| --- | --- | --- | --- | --- |
| 2026-12-30 | `R-TIC-01` a `R-TIC-10` | Creación inicial (borrador) | Issue #56 (ED-212), alineación con ED-217 (#91), ED-213 y excepción de adjuntos para G2 | `835bec1` |
| 2026-12-30 | §7 (`1`, `2`, `3`, `5`) | Pendiente → acordadas | Confirmación de PM: Portería solo crea (B), Admin por organización, `staff` y persona activos en el mismo edificio, y evento `commented` | `835bec1` |
| 2026-12-30 | `R-TIC-03`, `05`, `07`, `08`, `09`, `10`, §7 | Precisiones tras revisión técnica | Membresía vencida conserva propios, solo identificador de autor (sin nombre), sin desasignación, `slaState` y borde `now > slaDueAt`, área común con evento sin unidad | pendiente |
| 2026-12-30 | §7 (`6`) | Pendiente → acordada | Confirmación de SLA: 24/72/120 h según prioridad, reapertura reinicia plazo completo, `now == slaDueAt` es `en_plazo` y `slaState` derivado | pendiente |
| 2026-12-30 | `R-TIC-01` a `R-TIC-10` | `borrador` → `vigente` (spec v1.0 `aprobado`) | Aprobación explícita de Kevin para iniciar implementación desde `T-01` | `2c7a412` |
| 2026-12-31 | `R-TIC-05`, `R-TIC-07` y `T-00` | Fuentes y trazabilidad alineadas; estado: `revisión` → `aprobado` | Corrección de bloqueos, ajustes finales de `RF-22`/`RN-28`/ERD y visto bueno del revisor para iniciar `T-01` | `2898ad6` |
| 2026-12-31 | `R-TIC-01` a `R-TIC-10` | `vigente` → `implementado` (`C-1` a `C-4` / `T-01` a `T-09` completados en backend y OpenAPI; pendiente QA `ED-215` y excepción G2 de adjuntos) | `C-1` (`f6b73f1`, `985f35c`, `3a4de44`, `6f28b15`), `C-2` (`96b9bd1`, `b041ded`), `C-3` (`77f4329`) y `C-4` (este commit). Evidencia: 364/364 unit, 137/137 E2E tickets, 28/28 preservación, build/lint/tsc/`prisma validate` y `db:deploy`/`db:drift` limpios en `ediflow_verify_tickets` (base local principal `postgres` sin migrar). Desviación documentada en `output/issues.md`: `POST /tickets` usa `403` uniforme anti-oráculo | este commit |

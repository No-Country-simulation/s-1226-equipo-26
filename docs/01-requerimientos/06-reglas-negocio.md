---
estado: borrador
version: 0.2
fecha: 2026-12-21
---

# Reglas de negocio

Una RN es una verdad del dominio que se cumple siempre, incluso si nadie la pidió como funcionalidad. Vive en el código del dominio y en el modelo de datos; si el código y esta tabla discrepan, uno de los dos está mal.

## Tenancy y estructura

| ID | Regla | Dónde se hace cumplir |
| --- | --- | --- |
| RN-01 | Toda entidad operativa pertenece a un edificio, y todo edificio a una organización. No hay datos huérfanos de tenant | FK `NOT NULL` + RLS + guard en el endpoint |
| RN-02 | Una unidad pertenece a un solo edificio y su código es único dentro del edificio | `UNIQUE (building_id, code)` |
| RN-03 | Un usuario opera solo sobre datos de su ámbito autorizado: organización para administración (filtrable por edificio), edificios con turno vigente para portería y unidades con membresía vigente para residentes (salvo tickets propios de `RN-29`). El ámbito nunca se amplía mediante parámetros de URL o query | Guard de tenant + RLS + contexto de sesión |
| RN-04 | Ninguna entidad con historia se borra físicamente. La desactivación lógica se admite en las entidades que la contemplan; los edificios no pueden desactivarse | Restricciones de PostgreSQL y validaciones de los servicios |

## Personas y membresías

| ID | Regla | Dónde se hace cumplir |
| --- | --- | --- |
| RN-05 | Una persona puede tener membresías en varias unidades y edificios, con rol propietario o inquilino | `unit_memberships` |
| RN-06 | La membresía tiene vigencia. Fuera de `valid_from`–`valid_to` la persona no opera como residente de esa unidad | Validación en servicio + filtro de consulta |
| RN-07 | Una persona puede existir sin usuario de sistema (ej.: un familiar sin acceso a la app) | `people.auth_user_id` nullable |
| RN-08 | Al vencer una membresía con accesos abiertos, los accesos **no se cortan**: se registran y se señalan en el panel de portería | Decisión propuesta: no se fuerza el egreso. Requiere confirmación del equipo |

## Visitas y pases

| ID | Regla | Dónde se hace cumplir |
| --- | --- | --- |
| RN-09 | Una visita pertenece a una unidad y tiene fecha/hora de validez y motivo obligatorio. Su ventana comienza después del instante de creación; el instante igual o pasado se rechaza | `visits` + validación de servicio |
| RN-10 | Cada fecha de una recurrencia se materializa como una visita independiente con su propio pase y ventana; su estado y cancelación son independientes y nunca se emite un pase de ventana extendida | Servicio de emisión + máquina de estados |
| RN-11 | Un pase es de un solo uso: el primer escaneo válido lo consume de forma atómica | `used_at` con `UPDATE ... WHERE used_at IS NULL` |
| RN-12 | Un pase vale solo dentro de su ventana de validez y se rechaza fuera de ella con el motivo. Hereda la ventana de su visita y solo puede acotarse al emitir; en S1 no existe un tope global ni por edificio adicional | Validación server-side; emisión de pases |
| RN-13 | Un pase pertenece a una visita y a una unidad. Un pase de la unidad A presentado en el edificio B se rechaza aunque la firma sea válida | Validación de tenant en el check-in |
| RN-14 | La validación del pase es siempre server-side. El QR del celular es una representación, no la autoridad | Endpoint `check-in` |
| RN-15 | El código de respaldo (sin cámara) identifica al pase y sigue las mismas reglas que el QR | Mismo servicio de consumo |
| RN-16 | Solo el personal de portería con staff activo y turno vigente en el edificio puede validar pases, registrar ingreso/egreso (quedando registrado quién lo hizo) o crear tickets de su edificio (unidad o área común); no lista, consulta ni comenta tickets | Guard de rol + ámbito de turno + `staff_id` en `access_events` + RLS de `tickets` |
| RN-17 | Una salida cierra el acceso abierto de esa visita. No puede haber dos ingresos abiertos del mismo pase | Verificación de acceso abierto antes de insertar |
| RN-30 | Solo el residente que creó una visita o la administración de su organización puede cancelarla; otro residente de la misma unidad no tiene ese permiso | Política RLS + servicio de visitas |
| RN-31 | Un pase se revoca únicamente como efecto de cancelar su visita; no existe revocación individual. La cancelación revoca todos sus pases `emitido` en el mismo acto | Transición de `visits` + actualización transaccional de `qr_passes` |

## Auditoría

| ID | Regla | Dónde se hace cumplir |
| --- | --- | --- |
| RN-18 | Toda transición relevante de dominio y todo rechazo que identifica un pase emiten un evento con edificio, unidad (nula si aplica, como tickets de área común), actor, tipo de entidad, identificador y fecha. Una presentación irreconocible no emite evento de dominio: deja solo traza técnica sin datos personales (RNF-25) | Servicio de auditoría + registro técnico |
| RN-19 | `events` es append-only: no admite `UPDATE` ni `DELETE` | Permisos de rol en Postgres + trigger que rechaza la operación |
| RN-20 | Corregir un hecho no es editar el evento, es emitir uno nuevo que lo compensa | Diseño de los tipos de evento |
| RN-21 | Un evento siempre tiene actor. Los procesos automáticos usan un actor de sistema explícito, nunca `NULL` | `NOT NULL` + valor de sistema |
| RN-22 | El evento es la fuente del timeline de la Ficha 360: si un hecho no está en `events`, no aparece en la Ficha | Contrato de emisión |

## Deliveries, espacios y tickets

| ID | Regla | Dónde se hace cumplir |
| --- | --- | --- |
| RN-23 | Un delivery pertenece a una unidad y recorre `recibido → notificado → retirado`. El retiro exige código o firma registrada | Máquina de estados + campos de retiro |
| RN-24 | No puede haber dos reservas del mismo espacio con horarios que se solapen | Constraint de exclusión `btree_gist` sobre `(space_id, tsrange)` |
| RN-25 | Las reglas del espacio se validan en el servidor: capacidad, anticipación mínima, duración máxima y plazo de cancelación | Servicio de reservas; el cliente no es autoridad |
| RN-26 | El ticket es uno solo, con tipo incidente, mantenimiento o solicitud. El tipo no cambia después de creado | Enum inmutable + validación de transición |
| RN-27 | Solo hay cuatro transiciones de estado válidas en el ticket (`abierto → en_curso`, `abierto → resuelto`, `en_curso → resuelto`, `resuelto → en_curso`); un salto inválido se rechaza. Solo administración asigna responsable (`staff` y persona activos del mismo edificio, sin desasignación) y cambia estado | Máquina de estados en servicio + trigger `BEFORE UPDATE` |
| RN-28 | El SLA se calcula desde la creación según prioridad (24 h alta, 72 h media, 120 h baja), se detiene al pasar a `resuelto` y se reinicia con plazo completo desde la reapertura. Al consultar deriva sin persistir `en_plazo`/`vencido` (`now == sla_due_at` sigue `en_plazo`; vence con `now > sla_due_at`) y, para tickets resueltos, `resuelto_en_plazo`/`resuelto_fuera_de_plazo` comparando `resolved_at` con `sla_due_at` | Cálculo en dominio + respuesta de lectura (sin persistir estado) |
| RN-29 | Un residente ve los tickets de sus unidades con membresía vigente y siempre los que él mismo creó (incluidos los de área común y aunque su membresía venza después); no ve tickets de otras unidades del mismo edificio | RLS + servicio de tickets |

## Conflictos entre reglas

| Conflicto | Resolución propuesta |
| --- | --- |
| RN-06 (vigencia) contra RN-17 (acceso abierto) | El acceso abierto se cierra aunque la membresía haya vencido: primero la seguridad física, después la elegibilidad |
| RN-04 (no borrar) contra RNF-23 (minimización) | Se anonimiza el dato personal y se conserva el hecho operativo en `events` |
| RN-11 (un solo uso) contra RN-15 (código de respaldo) | El respaldo consume el pase igual que el QR: un hecho, un consumo |

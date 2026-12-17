---
estado: borrador
version: 0.4
fecha: 2026-12-16
---

# Specs — especificación viva por área

Una spec declara el comportamiento observable de un área y **cómo se comprueba**. No es un ticket ni una bitácora: sobrevive al ciclo que la implementa.

Esta guía se lee sin herramientas especiales. Si escribes o revisas una spec, con esto te basta.

## 1. Qué hay en cada carpeta

Tres documentos por área, todos versionados. Se leen en orden y ninguno se salta.

| Documento | Qué contiene | Quién lo escribe | Lo aprueba |
| --- | --- | --- | --- |
| `04-specs/<área>/spec.md` | **El QUÉ y el PORQUÉ.** Qué problema resuelve el área, para qué actores, qué reglas no se pueden romper y qué escenarios deben cumplirse | El dueño del área o el analista | Kevin, antes de planificar |
| `04-specs/<área>/plan.md` | **El CÓMO.** Con qué piezas se construye, dónde vive la regla de negocio y qué contratos cambian | Quien implementa, contra el código real | El dueño técnico |
| `04-specs/<área>/tasks.md` | **En qué orden.** Tareas atómicas por historia, con su criterio de terminado y su estado | Quien implementa | — |

**La constitución** (los principios que ninguna feature puede violar) no se repite aquí: en EdiFlow son los principios verificables `P-01` a `P-06` de `docs/README.md` §2.1 y los ADR aceptados de `03-arquitectura/09-decisiones-adr.md`. El `plan.md` de cada área los recorre uno por uno.

## 2. Por qué tres documentos y no uno

Porque mezclan públicos y se contaminan:

- En `spec.md` un **no técnico** debe leer el negocio completo del área. Si aparece un framework, un endpoint o un nombre de tabla, el documento se corrige: eso lo convierte en notas de implementación.
- En `plan.md` un **dev** necesita lo contrario: rutas reales, archivos y dependencias. Cambia si cambia el código; la spec no.
- En `tasks.md` vive el orden y el avance. Sin él, dos personas trabajan la misma historia o nadie sabe qué falta.

Un requisito implementado distinto de lo acordado casi siempre es una spec ambigua, no un dev distraído. Por eso la spec se escribe cerrada: actores, flujos, reglas y escenarios concretos.

## 3. De dónde sale cada dato: nadie copia a nadie

La spec **cita**; no reescribe lo que ya tiene dueño. Si copias una tabla de entidades o un `RN-xx` completo, aparecen dos verdades y una de las dos miente.

| Dato | Vive en (fuente única) | En la spec o el plan |
| --- | --- | --- |
| Problema de negocio, alcance, glosario | `01-requerimientos/01-vision-objetivos.md` · `02-dominio/01-contexto-alcance.md` §3 | Se cita; la spec declara el **recorte del área** |
| Interesados y actores | `01-requerimientos/02-stakeholders.md` · `docs/README.md` §3 | Se citan; la spec dice **cuáles participan** y con qué objetivo |
| Requerimientos funcionales `RF-xx` | `01-requerimientos/04-rf.md` | Se citan en `Origen:` |
| Requerimientos no funcionales `RNF-xx` | `01-requerimientos/05-rnf.md` | Se citan cuando el `R-*` los materializa |
| Reglas de negocio `RN-xx` (aquí viven los invariantes) | `01-requerimientos/06-reglas-negocio.md` | Se citan por ID; el escenario demuestra que se cumplen y que su violación se rechaza |
| Flujos y pasos `UC-xx` | `01-requerimientos/07-casos-uso.md` | Se cita el UC; la spec añade los escenarios verificables |
| Entidades, estados y transiciones | `02-dominio/02-entidades.md` · `03-modelo-datos.md` · `04-estados.md` | Se citan. La spec **no** describe tablas ni máquinas de estado |
| Arquitectura de la solución y ADR | `03-arquitectura/` | Se cita el ADR que restrinja el área |
| Casos de prueba manuales `TC-xx` | `qa/test-cases/` | Se enlazan: cada `TC-xx` verifica un escenario de la spec |
| Esquema físico | `backend/prisma/schema.prisma` (Prisma implementa, `02-dominio/03-modelo-datos.md` describe) | No aparece en la spec; el plan lo cita |
| Evidencias de ejecución (logs, capturas) | `output/` (no versionado) | Nada: no son documentación |

**En EdiFlow los invariantes son los `RN-xx`.** No se inventan prefijos nuevos: si una regla del área no está en `06-reglas-negocio.md`, primero se escribe ahí y después se cita. Una regla que solo existe en la cabeza del dev no existe.

## 4. Cómo se escribe `spec.md`

Este esqueleto es el único válido en EdiFlow. Dos reglas propias que lo distinguen de cualquier plantilla genérica: los invariantes son los `RN-xx` (no se crean prefijos nuevos) y las carpetas de área no llevan número.

Copia el esqueleto y rellénalo. Lo que no aplique se borra: una sección vacía es una promesa.

```markdown
# SPEC — [ÁREA] · especificación de dominio

## 1. Recorte del área

- **Qué resuelve:** [en dos frases, sin solución técnica]
- **Requisitos que cubre:** RF-xx, RF-xx
- **Fuera de alcance:** [lo que el lector podría esperar y no está aquí]

## 2. Actores del área

| Actor | Objetivo en esta área | Qué puede hacer | Qué no puede hacer |
| --- | --- | --- | --- |
| Portería | validar el ingreso sin frenar la fila | ... | ... |

## 3. Reglas que esta área no puede romper

Solo IDs y una línea de por qué aplican. El texto completo vive en `06-reglas-negocio.md`.

- RN-11 — un pase se consume una sola vez.

## 4. Objetivo y criterio de éxito

- **Qué cambia para el usuario:** [...]
- **Criterio de éxito (medible y agnóstico a la tecnología):** [ej.: el 90 % de los ingresos se valida en menos de 3 s]
- **Cómo sabremos que falló:** [ej.: aparecen accesos abiertos que nadie cierra]

## 5. Historias priorizadas

### P1 · [título] — se entrega sola

- **Actor · valor:** [quién gana qué]
- **Escenarios** (el escenario ES el criterio de aceptación):
  - Dado [estado inicial] · Cuando [acción] · Entonces [resultado observable]
  - Dado [...] · Cuando [el caso que debe rechazarse] · Entonces [cómo se rechaza, con qué motivo]

### P2 · [título]

## 6. Requisitos

| ID | Requisito | Origen | Historia | Estado |
| --- | --- | --- | --- | --- |
| R-ACC-01 | ... | RF-xx · RN-xx · UC-xx | P1 | vigente |

## 7. Preguntas abiertas

| Pregunta | Bloquea | Dueño | Estado |
| --- | --- | --- | --- |
| ... | P2 | Backend | abierta |

## 8. Historial de cambios (solo se agrega)

| Fecha | Requisito | Antes → después | Motivo | Commit |
| --- | --- | --- | --- | --- |
```

**Ejemplo real de la forma** (ilustrativo, no es un requisito nuevo):

```markdown
### P1 · Un pase no se puede usar dos veces

- **Actor · valor:** Portería · que un QR reutilizado no abra la puerta dos veces
- **Escenarios:**
  - Dado un pase vigente sin consumir · Cuando llegan dos escaneos simultáneos · Entonces se registra exactamente un ingreso y el segundo se rechaza indicando la hora y el validador del primero
  - Dado un pase de la unidad A · Cuando se escanea en el edificio B · Entonces se rechaza aunque la firma sea válida
  - Dado un pase ya consumido · Cuando se vuelve a escanear · Entonces se rechaza con el motivo y con quién lo usó primero
```

| ID | Requisito | Origen | Historia | Estado |
| --- | --- | --- | --- | --- |
| R-ACC-02 | el primer escaneo válido consume el pase; los siguientes se rechazan con el motivo y con quién lo usó primero | RF-10 · RN-11, RN-13 · RNF-04 · UC-09 | P1 | vigente |

Su caso de prueba es `TC-QR-01` a `TC-QR-03`. El código de respuesta (`409`, `403`) **no va en la spec**: va en `plan.md`, que es donde se decide el contrato.

## 5. Clarify — antes de planificar

Máximo cinco preguntas **cuya respuesta cambia el plan**. Cada una se responde y su respuesta se escribe en la spec (§7), no se queda en el chat ni en un comentario de issue.

Si una pregunta es de negocio y nadie puede responderla, el área no está lista: no se planifica y no se implementa. Ejemplo abierto hoy: la ventana de validez del pase QR (`RN-12`), que `docs/README.md` §5 deja pendiente para Backend.

## 6. Cómo se escribe `plan.md`

Se escribe **después** de la spec aprobada y **contra el código real**, no contra lo que se recuerda.

1. **Contraste con el código:** qué hace hoy el área, con `archivo:línea`. Si algo de la spec no se puede cumplir porque el código dice otra cosa, se detiene aquí: se corrige la spec o se planifica el cambio, pero no se improvisa durante el desarrollo.
2. **Dónde vive el dominio:** qué carpeta contiene la regla de negocio y qué puede importar. Si el área mete reglas en un controlador, se dice explícitamente y se justifica. Mientras no exista capa de dominio (ADR-001 sigue sin confirmar), el plan declara dónde se concentra la regla dentro del módulo de Nest.
3. **Contratos:** endpoints, payloads, esquema, migraciones y **los códigos de respuesta**.
4. **Chequeo de constitución:** `P-01` a `P-06`, uno por uno, con dónde se comprueba.
5. **Riesgos:** concurrencia, tenancy, datos existentes.

Lo que trasciende el área (estrategia, bloques, despliegue) **no va acá**: se promueve a `03-arquitectura/`.

## 7. Cómo se escribe `tasks.md`

1. **Fases:** fundaciones primero (lo que ninguna historia necesita pero todas usan), luego una fase por historia priorizada, y al final el cierre.
2. **Una tarea = un cambio verificable.** Si no se puede comprobar sola, está mal cortada. Si no cuelga de una historia, es trabajo inventado.
3. **Cada tarea declara:** qué cambia, cómo se comprueba, de qué depende y en qué estado está (`pendiente · en curso · bloqueada · cerrada`).
4. **Al cerrar:** se marca la tarea; al cerrar la feature se actualiza el `Estado` de cada requisito en `spec.md` y su historial.

Si al implementar aparece trabajo no previsto, se añade como tarea: no se cuela en el mismo diff.

## 8. Analyze — antes de escribir código

Cruce de los tres documentos. Cuatro preguntas; si una falla, se corrige antes de implementar:

1. ¿Cada historia tiene al menos un escenario, incluido el caso que debe **rechazarse**?
2. ¿Cada tarea cuelga de una historia y tiene criterio de terminado?
3. ¿Hay algo en el plan que no esté en la spec (inventado) o algo en la spec sin tarea (huérfano)?
4. ¿Algún principio `P-0x` de la constitución se incumple?

## 9. Implementar: test primero

Una tarea a la vez, en el orden de `tasks.md`.

Si la tarea cambia comportamiento, **primero el test**, y el test debe fallar por la razón correcta antes de tocar producción; después, el diff mínimo que lo pone verde. Un test que pasa antes del cambio no demuestra nada: o no prueba el comportamiento o el comportamiento ya existía.

Si el test resulta inimplementable sin reescribirlo, no se reescribe en silencio: se anota el motivo en la tarea y se vuelve a quien aprobó la spec — puede que el escenario fuera ambiguo.

## 10. Checklist antes de aprobar una spec

- [ ] Alguien que no vio el código entiende **qué hace el área, para quién y qué está prohibido**.
- [ ] Cada `R-*` cita su `RF-xx` en la columna `Origen`, y si aplica `RN-xx` / `RNF-xx` / `UC-xx`. Sin origen, se devuelve.
- [ ] Cada historia tiene al menos un escenario, incluido el caso que debe **rechazarse**.
- [ ] Hay criterio de éxito medible y una forma de saber que falló.
- [ ] Las preguntas abiertas están respondidas o marcadas como bloqueantes. Ninguna se asume.
- [ ] Ninguna regla de negocio aparece solo en la spec: está en `06-reglas-negocio.md` y aquí se cita.
- [ ] No hay tablas, endpoints, frameworks, códigos HTTP ni `archivo:línea`.
- [ ] Dos personas no podrían implementar cosas distintas con este texto.

## 11. Reglas

- **Una spec por área, nunca una por petición.** Si un requisito cambia, se edita su spec; no se abre otra. Prohibido forkeár: dos specs con el mismo requisito es peor que ninguna.
- **Los IDs no cambian nunca.** Un requisito retirado queda `obsoleto (motivo)`, no se borra.
- **Los criterios de aceptación existen solo en la spec**, escritos como escenarios. Si aparecen en `01-requerimientos/`, uno de los dos documentos miente.
- **Un cambio de requisito se edita en dos sitios en el mismo acto:** el `RF-xx`/`RN-xx` y la spec. El historial de la spec es **append-only**.
- **El commit cierra la trazabilidad:** su mensaje cita los `R-*` tocados; el diff es la evidencia.
- **Aprobación antes de implementar.** Sin aprobación no hay implementación, y una spec que contradice su `RF-xx` se corrige antes, no durante.
- **`plan.md` no contradice la spec.** Si el código obliga a cambiar el comportamiento acordado, se vuelve a la spec y a quien la aprobó.

## 12. Áreas

| Área | Carpeta | Prefijo | Requisitos de origen | Sprint |
| --- | --- | --- | --- | --- |
| Core | `core/` | `R-CORE-nn` | RF-01 a RF-07 | S1 |
| Accesos | `access/` | `R-ACC-nn` | RF-08 a RF-13, RF-20 | S1 |
| Auditoría | `audit/` | `R-AUD-nn` | RF-13, RF-21 | S1 (transversal) |
| Deliveries | `deliveries/` | `R-DEL-nn` | RF-15, RF-22 | S2 |
| Espacios y reservas | `spaces/` | `R-SPA-nn` | RF-16, RF-17, RF-22 | S2 |
| Tickets | `tickets/` | `R-TIC-nn` | RF-18, RF-22 | S2 |
| Ficha 360 | `ficha-360/` | `R-F360-nn` | RF-14, RF-19 | S3 |

Las áreas son los mismos contextos de `02-dominio/01-contexto-alcance.md` §2, para que una spec se corresponda con un módulo y no con un reparto arbitrario del trabajo. No se numeran: el área ya está fijada y un contador de features solo añade mantenimiento.

**Los RNF no tienen spec propia.** Un RNF con métrica es testeable, así que se implementa como un `R-*` del área que lo sufre, citando el `RNF-xx`: el aislamiento (RNF-02) aparece en `core/` y en `access/`, no en un archivo de RNF.

**Qué se crea y cuándo:** nada hasta que su área arranque. Una spec vacía es una promesa. La primera es la del Gate G1.

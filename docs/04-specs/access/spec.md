# SPEC — ACCESOS · especificación de dominio

## 1. Recorte del área

- **Qué resuelve:** que un residente autorice de antemano la entrada de una visita y que portería, en el momento, compruebe que esa persona es legítima, cuándo vale su autorización y qué pasa cuando no vale — sin llamar al residente por teléfono.
- **Requisitos que cubre:** RF-08, RF-09, RF-10 (validación y rechazo del pase) y RF-13 (transversal).
- **Fuera de alcance:** el registro del ingreso y el egreso como hechos operativos (ED-116), el panel de portería y su precache (ED-110, ED-117), el diseño visual del pase (ED-104, que coordina con esta spec), la autenticación y los roles (ED-113, transversal) y la emisión de pases adicionales sobre una visita ya creada (decisión §7-7).
- **Recurrencia en S1:** cada fecha configurada se materializa como una visita independiente con su propio pase y ciclo de vida (decisión §7-1).

## 2. Actores del área

| Actor | Objetivo en esta área | Qué puede hacer | Qué no puede hacer |
| --- | --- | --- | --- |
| Residente | autorizar una visita y entregarle un pase | preautorizar la visita, ver y compartir sus pases vigentes, acotar la ventana del pase al emitir y cancelar las visitas que creó | autorizar visitas de una unidad donde no tiene membresía vigente; cancelar visitas creadas por otro residente; revocar pases individualmente; ver pases de otra unidad; validar pases |
| Portería | validar la entrada sin frenar la fila | presentar un pase (escaneado o por código manual) y conocer el motivo exacto de un rechazo | emitir o revocar pases; ver el material interno del pase; crear visitas |
| Administración | cortar una autorización comprometida | cancelar una visita programada de su organización | revocar pases individualmente; reemitir un pase revocado o consumido |
| Sistema | dejar rastro verificable | emitir los eventos de las transiciones con actor explícito | omitir el evento de una transición que ocurrió |

## 3. Reglas que esta área no puede romper

- RN-09 — una visita pertenece a una unidad y exige ventana y motivo.
- RN-10 — cada fecha de una recurrencia materializa una visita independiente con su pase; su estado y cancelación son independientes y nunca se emite una ventana extendida.
- RN-11 — un pase se consume una sola vez, de forma atómica.
- RN-12 — un pase vale solo dentro de su ventana; hereda la de su visita, solo puede acotarse al emitir y no tiene un tope global o por edificio adicional en S1.
- RN-13 — un pase vale solo para su edificio y su unidad, aunque sea auténtico.
- RN-14 — la validación es siempre del servidor; el QR del celular es una representación.
- RN-15 — el código manual sigue las mismas reglas que el QR y consume el pase igual.
- RN-16 — solo portería con staff activo y turno vigente en el edificio puede validar pases o registrar accesos.
- RN-30 — solo el residente creador o la administración puede cancelar una visita.
- RN-31 — los pases se revocan únicamente al cancelar su visita; no existe revocación individual.
- RN-18 — toda transición relevante y todo rechazo identificable emiten un evento con edificio, unidad, actor y fecha; lo irreconocible queda solo en registro técnico sin datos personales.
- RN-21 — un evento siempre tiene actor; los automáticos usan un actor de sistema explícito.

## 4. Objetivo y criterio de éxito

- **Qué cambia para el usuario:** la autorización deja de viajar por WhatsApp; el visitante llega con un pase que portería comprueba en segundos, y el residente conserva el control (ventana, cancelación).
- **Criterio de éxito (medible):** los casos TC-ACC-01, TC-ACC-02 y TC-QR-01 a TC-QR-08 de `qa/test-cases/` pasan; todo rechazo de esa lista responde con motivo legible en menos de 1 s; dos escaneos simultáneos del mismo pase producen exactamente un consumo.
- **Cómo sabremos que falló:** portería vuelve a llamar al residente para confirmar visitas ya autorizadas; aparecen rechazos sin motivo o pases que validan fuera de su ventana, edificio o unidad.

## 5. Historias priorizadas

### P1 · Autorizar una visita y entregar su pase — se entrega sola

- **Actor · valor:** Residente · reemplaza la autorización por llamada o mensaje.
- **Escenarios** (TC-ACC-01, TC-ACC-02):
  - Dado un residente con membresía vigente sobre su unidad · Cuando preautoriza una visita con visitante, motivo y ventana · Entonces la visita queda registrada y el pase se emite con la ventana de la visita, con sus dos formas de presentación (QR y código manual), y el hecho queda en la bitácora con actor y fecha.
  - Dado un residente que configura una recurrencia con varias fechas · Cuando preautoriza la visita · Entonces se crea una visita programada independiente por fecha, cada una con su pase y ventana propia; finalizar o cancelar una ocurrencia no cambia las demás (RN-10).
  - Dado un pase vigente · Cuando el residente vuelve a abrirlo desde su listado · Entonces vuelve a ver el mismo QR y el mismo código, sin escribir ni consumir el pase, y puede compartirlos con su visita; el material de un pase de otra unidad o de otro residente no es accesible.
  - Dado un residente sin membresía vigente sobre la unidad · Cuando intenta preautorizar una visita · Entonces se rechaza sin crear nada.

### P1 · Un pase no se usa dos veces

- **Actor · valor:** Portería y residente · un pase reenviado por chat no abre dos veces.
- **Escenarios** (TC-QR-02):
  - Dado un pase vigente sin consumir · Cuando llegan dos presentaciones simultáneas · Entonces se registra exactamente un consumo y la otra se rechaza indicando la hora y quién validó la primera.
  - Dado un pase ya consumido · Cuando se presenta de nuevo · Entonces se rechaza con el motivo y los datos del primer uso.

### P1 · El pase vale solo en su ventana y en su lugar

- **Actor · valor:** Portería · el rechazo dice por qué, en el momento.
- **Escenarios** (IDs según `qa/test-cases/casos-sprint1.csv`, confirmado por QA el 2026-12-19): pase vencido → `TC-QR-01` · antes del inicio de su ventana → `TC-QR-06` · carácter alterado → `TC-QR-03` · emitido para un edificio y presentado en otro → `TC-QR-04` · presentada declarando otra unidad del mismo edificio → `TC-QR-07`:
  - Dado un pase vencido · Cuando se presenta · Entonces se rechaza con mensaje claro.
  - Dado un pase antes del inicio de su ventana · Cuando se presenta · Entonces se rechaza.
  - Dado un pase con un carácter alterado · Cuando se presenta · Entonces se rechaza como manipulado, sin revelar información del pase.
  - Dado un pase emitido para un edificio · Cuando se presenta en otro edificio · Entonces se rechaza aunque sea auténtico.
  - Dado un pase emitido para una unidad · Cuando portería lo presenta declarando otra unidad del mismo edificio · Entonces se rechaza porque el servidor contrasta lo declarado con el pase y el turno, sin confiar en la declaración (RN-13, RN-16).

### P1 · El código manual equivale al QR

- **Actor · valor:** Portería · la fila no se detiene si la cámara no lee.
- **Escenarios** (TC-QR-05):
  - Dado cualquier pase · Cuando se presenta por código manual en lugar de por QR · Entonces el resultado y el motivo son exactamente los mismos, incluido el consumo único: el respaldo consume el pase igual que el QR.
  - Dado un pase ya consumido · Cuando se presenta por código manual · Entonces se rechaza igual que con el QR, con el motivo y los datos del primer uso.

### P1 · Cancelar la visita y revocar sus pases

- **Actor · valor:** Residente creador o administración · cortar una autorización comprometida sin depender de terceras personas.
- **Escenarios** (TC-QR-08, PR #39):
  - Dado un pase vigente · Cuando alguien intenta revocarlo sin cancelar su visita · Entonces se rechaza y el pase conserva su estado.
  - Dado una visita programada con pases pendientes · Cuando el residente creador o administración la cancela · Entonces la visita queda cancelada y todos sus pases emitidos quedan revocados en el mismo acto, cada uno con su evento.
  - Dado una visita creada por otro residente de la misma unidad · Cuando un residente intenta cancelarla · Entonces se rechaza y ni la visita ni sus pases cambian.
  - Dado un pase revocado por la cancelación de su visita · Cuando se presenta dentro de su ventana · Entonces se rechaza con un motivo legible.
  - Dado una cancelación y una presentación simultáneas sobre un pase de la visita · Cuando una de las dos gana · Entonces la otra falla con el motivo correspondiente; nunca quedan ambas aplicadas.
  - Dado una visita cancelada o un pase consumido · Cuando se intenta repetir una transición terminal · Entonces se rechaza.

### P2 · El rechazo identificable queda en la bitácora

- **Actor · valor:** Administración · detectar abuso o confusión sin esperar el reclamo.
- **Escenarios**:
  - Dado una presentación rechazada que identifica al pase (usado, revocado, vencido, o de otro edificio o unidad) · Cuando se rechaza · Entonces el rechazo queda en la bitácora con quién lo presentó y el motivo.
  - Dado una presentación irreconocible (manipulada o con código inexistente) · Cuando se rechaza · Entonces no genera evento de dominio ni revela información; su traza queda solo en el registro técnico del servidor, sin datos personales (RN-18, RNF-25).

## 6. Requisitos

| ID | Requisito | Origen | Historia | Estado |
| --- | --- | --- | --- | --- |
| R-ACC-01 | El residente con membresía vigente preautoriza una visita con visitante, motivo y ventana; el pase hereda la ventana de la visita, solo puede acotarse al emitir y nunca la excede | RF-08 · RN-06, RN-09, RN-12 · UC-07 | P1-1 | vigente |
| R-ACC-02 | El pase se emite con sus dos formas de presentación y el residente puede reconsultar el mismo QR y código y compartirlos mientras el pase esté vigente; el material de otros pases no es accesible | RF-09 · RN-14 · UC-08 | P1-1 | vigente |
| R-ACC-03 | El primer uso válido consume el pase de forma atómica; los siguientes se rechazan con el motivo y con quién lo usó primero | RF-09, RF-10 · RN-11 · RNF-04 · UC-09 | P1-2 | vigente |
| R-ACC-04 | El pase valida solo dentro de su ventana; antes y después se rechaza con motivo legible en menos de 1 s | RF-09, RF-10 · RN-12 · RNF-03 · UC-09 | P1-3 | vigente |
| R-ACC-05 | El pase valida solo para su edificio y su unidad; lo declarado por portería se contrasta con el pase y el turno, y toda discrepancia se rechaza aunque el pase sea auténtico | RF-09, RF-10 · RN-13, RN-16 · UC-09 | P1-3 | vigente |
| R-ACC-06 | El pase manipulado se rechaza sin revelar información del pase | RF-10 · RN-14 · RNF-03 · UC-09 | P1-3 | vigente |
| R-ACC-07 | El código manual produce exactamente el mismo resultado que el QR, incluido el consumo único | RF-09, RF-10 · RN-15 · UC-09 | P1-4 | vigente |
| R-ACC-08 | Solo el residente creador o la administración cancela una visita programada; la cancelación revoca todos sus pases emitidos en el mismo acto; no existe revocación individual y los estados terminales no admiten nuevas transiciones | RF-09, RF-10 · RN-30, RN-31 · 02-dominio/04-estados.md · UC-07, UC-08 | P1-5 | vigente |
| R-ACC-09 | Emisión, consumo, revocación y rechazo identificable quedan en la bitácora con edificio, unidad, actor y fecha, en el mismo acto que el hecho; si el evento no se emite, el hecho se revierte; el rechazo irreconocible no emite evento de dominio y queda solo en registro técnico sin datos personales | RF-13 · RN-18, RN-21 · RNF-25 · UC-07, UC-08, UC-09 | P2-6 | vigente |
| R-ACC-10 | Cada fecha de una recurrencia materializa una visita independiente con su propio pase y ventana; su ciclo de vida y cancelación son por ocurrencia y nunca se emite un pase de ventana extendida | RF-08 · RN-10 · UC-07 | P1-1 | vigente |

## 7. Decisiones y preguntas abiertas

Estas siete decisiones son **propuesta de Kevin (2026-12-18) como default de trabajo**, pendientes de contraste con los responsables de ED-108, ED-104/UC-08, ED-113/ED-110/ED-117 y QA (detalle en `plan.md` §9). Se piden por issue #25 con deadline explícito: si vence el plazo sin objeción quedan confirmadas como decisión de Kevin; si hay objeción, se editan acá y en el RF/RN/UC afectado en el mismo acto. El seguimiento indica dónde se resuelven los detalles técnicos.

| # | Decisión propuesta | Razonamiento | Seguimiento |
| --- | --- | --- | --- |
| 1 | **Recurrencia:** una visita independiente y un pase por fecha. El estado y la cancelación son por ocurrencia; no se define una cancelación de serie en S1. | Una visita con N pases dejaría las fechas siguientes colgadas de una visita `finalizada`. Materializar cada fecha conserva los estados terminales y la entrada/salida única por pase (RF-08, RN-10, UC-07). | Formato de recurrencia y respuesta agregada en `plan.md`; TC-ACC-02 cubre la decisión. |
| 2 | **Ámbito de portería:** validar exige staff activo y turno vigente en el edificio. ED-113 provee el contexto de identidad y ámbito; el servicio de pases no crea otro mecanismo de autenticación. | RN-16 y UC-09 ya fijan esa precondición; duplicar la resolución del turno en cada servicio aumentaría el riesgo de divergencia. | La integración concreta se verifica en `plan.md`. |
| 3 | **Auditoría de rechazos:** los que identifican un pase existente van a `events` con actor y motivo; los manipulados o inexistentes quedan solo en registro técnico sin datos personales. | RN-18 cubre hechos de dominio y RNF-25 prohíbe PII en logs. Así se audita lo identificable sin contaminar la Ficha 360 con presentaciones que no reconocen ninguna entidad. | Incorporar `qr_pass: rejected` al catálogo ejecutable de auditoría al planificar; no se implementa en este commit. |
| 4 | **Reconsulta:** mientras el pase esté vigente se devuelve el mismo QR y código manual; no se entrega el material solo al emitir. | UC-08, R-ACC-02 y el escenario P1-1 ya exigen reconsultar el mismo material; la alternativa contradecía esos contratos. | El mecanismo de recuperación sin almacenar el token en claro se define en `plan.md`. |
| 5 | **Unidad y edificio al validar:** portería los declara al presentar; el servidor los contrasta con el pase y el turno, y nunca confía en lo declarado. | RN-13, RN-16, TC-QR-07 y el escenario de otra unidad exigen detectar la discrepancia; eliminar la declaración haría imposible ese caso. | El momento exacto de la declaración en la tablet se define en ED-104/ED-109 respetando RNF-11 y RNF-13. |
| 6 | **Ventana:** el pase hereda la de su visita y solo puede acotarse al emitir; nunca la excede y S1 no agrega un tope global o por edificio. | RN-09 asigna la ventana a la visita y RN-12 limita el pase a su propia ventana; ningún requisito pide configuración adicional. | Decisión reflejada también en RN-12 y `docs/README.md` §5. |
| 7 | **Emisión adicional:** queda fuera de S1. La emisión inicial ocurre al crear las visitas; no existe revocación ni reemisión individual. | Ningún RF/RN/UC pide pases adicionales; UC-07 emite al crear y UC-08 es solo lectura. Poder reconsultar el mismo material reduce la necesidad de reemplazo. | El contrato borrador se alinea en este commit; un flujo nuevo exigiría editar RF-09/UC-07 y esta spec. |

## 8. Historial de cambios (solo se agrega)

| Fecha | Requisito | Antes → después | Motivo | Commit |
| --- | --- | --- | --- | --- |
| 2026-12-16 | R-ACC-01 a R-ACC-10 | — → borrador inicial | Primer borrador del área de accesos, derivado de ED-115 (#25), RF-08/09/10/13 y las decisiones de arquitectura del 16-12 | a94168e |
| 2026-12-17 | Criterio de éxito, P1-3, P1-5 | TC-QR-01..06 → TC-QR-01..08 | Alineación con TC-QR-07 (otra unidad) y TC-QR-08 (revocado) agregados por QA en PR #39 | 8f9f438 |
| 2026-12-18 | R-ACC-08, P1-5, §7-7 | Residente genérico y revocación individual → solo residente creador/admin cancela; revocación únicamente al cancelar la visita | Decisión de Kevin sobre la respuesta de Marcos en PR #37; se agregan RN-30 y RN-31 | 8d4b3e5 |
| 2026-12-18 | R-ACC-01, R-ACC-02, R-ACC-05, R-ACC-09, R-ACC-10 y §7-1 a §7-7 | Preguntas abiertas → siete decisiones propuestas por Kevin como default (pendientes de contraste, ver §7) | Recurrencia por ocurrencia, turno como ámbito, auditoría diferenciada, reconsulta del mismo material, alcance declarado y contrastado, herencia de ventana y emisión adicional fuera de S1; complementa 8d4b3e5 | 3a0d5e2 |
| 2026-12-19 | §5 P1-3 | Lista de IDs ambigua → IDs explícitos por escenario según el CSV | QA confirmó (2026-12-19) que `casos-sprint1.csv` es la fuente de IDs: `TC-QR-04` = cruce de edificios, `TC-QR-06` = antes del inicio de ventana; la spec cita los IDs del CSV | — |

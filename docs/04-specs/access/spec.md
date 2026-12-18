# SPEC — ACCESOS · especificación de dominio

## 1. Recorte del área

- **Qué resuelve:** que un residente autorice de antemano la entrada de una visita y que portería, en el momento, compruebe que esa persona es legítima, cuándo vale su autorización y qué pasa cuando no vale — sin llamar al residente por teléfono.
- **Requisitos que cubre:** RF-08, RF-09, RF-10 (validación y rechazo del pase) y RF-13 (transversal).
- **Fuera de alcance:** el registro del ingreso y el egreso como hechos operativos (ED-116), el panel de portería y su precache (ED-110, ED-117), el diseño visual del pase (ED-104, que coordina con esta spec), la autenticación y los roles (ED-113, transversal), la emisión de pases adicionales sobre una visita ya creada (ningún caso de uso la pide hoy) y las visitas recurrentes, bloqueadas por la pregunta abierta §7-1.

## 2. Actores del área

| Actor | Objetivo en esta área | Qué puede hacer | Qué no puede hacer |
| --- | --- | --- | --- |
| Residente | autorizar una visita y entregarle un pase | preautorizar la visita, ver y compartir sus pases vigentes, acotar la ventana del pase al emitir y cancelar las visitas que creó | autorizar visitas de una unidad donde no tiene membresía vigente; cancelar visitas creadas por otro residente; revocar pases individualmente; ver pases de otra unidad; validar pases |
| Portería | validar la entrada sin frenar la fila | presentar un pase (escaneado o por código manual) y conocer el motivo exacto de un rechazo | emitir o revocar pases; ver el material interno del pase; crear visitas |
| Administración | cortar una autorización comprometida | cancelar una visita programada de su organización | revocar pases individualmente; reemitir un pase revocado o consumido |
| Sistema | dejar rastro verificable | emitir los eventos de las transiciones con actor explícito | omitir el evento de una transición que ocurrió |

## 3. Reglas que esta área no puede romper

- RN-09 — una visita pertenece a una unidad y exige ventana y motivo.
- RN-10 — una visita recurrente produce un pase por fecha; nunca un pase de ventana extendida.
- RN-11 — un pase se consume una sola vez, de forma atómica.
- RN-12 — un pase vale solo dentro de su ventana; fuera de ella se rechaza con motivo.
- RN-13 — un pase vale solo para su edificio y su unidad, aunque sea auténtico.
- RN-14 — la validación es siempre del servidor; el QR del celular es una representación.
- RN-15 — el código manual sigue las mismas reglas que el QR y consume el pase igual.
- RN-30 — solo el residente creador o la administración puede cancelar una visita.
- RN-31 — los pases se revocan únicamente al cancelar su visita; no existe revocación individual.
- RN-18 — toda transición relevante emite un evento con edificio, unidad, actor y fecha.
- RN-21 — un evento siempre tiene actor; los automáticos usan un actor de sistema explícito.

## 4. Objetivo y criterio de éxito

- **Qué cambia para el usuario:** la autorización deja de viajar por WhatsApp; el visitante llega con un pase que portería comprueba en segundos, y el residente conserva el control (ventana, cancelación).
- **Criterio de éxito (medible):** los casos TC-QR-01 a TC-QR-08 de `qa/test-cases/` pasan; todo rechazo de esa lista responde con motivo legible en menos de 1 s; dos escaneos simultáneos del mismo pase producen exactamente un consumo.
- **Cómo sabremos que falló:** portería vuelve a llamar al residente para confirmar visitas ya autorizadas; aparecen rechazos sin motivo o pases que validan fuera de su ventana, edificio o unidad.

## 5. Historias priorizadas

### P1 · Autorizar una visita y entregar su pase — se entrega sola

- **Actor · valor:** Residente · reemplaza la autorización por llamada o mensaje.
- **Escenarios** (TC-ACC-01):
  - Dado un residente con membresía vigente sobre su unidad · Cuando preautoriza una visita con visitante, motivo y ventana · Entonces la visita queda registrada y el pase se emite con la ventana de la visita, con sus dos formas de presentación (QR y código manual), y el hecho queda en la bitácora con actor y fecha.
  - Dado un pase vigente · Cuando el residente vuelve a abrirlo desde su listado · Entonces vuelve a ver el mismo QR y el mismo código, y puede compartirlos con su visita; el material de un pase de otra unidad o de otro residente no es accesible.
  - Dado un residente sin membresía vigente sobre la unidad · Cuando intenta preautorizar una visita · Entonces se rechaza sin crear nada.

### P1 · Un pase no se usa dos veces

- **Actor · valor:** Portería y residente · un pase reenviado por chat no abre dos veces.
- **Escenarios** (TC-QR-02):
  - Dado un pase vigente sin consumir · Cuando llegan dos presentaciones simultáneas · Entonces se registra exactamente un consumo y la otra se rechaza indicando la hora y quién validó la primera.
  - Dado un pase ya consumido · Cuando se presenta de nuevo · Entonces se rechaza con el motivo y los datos del primer uso.

### P1 · El pase vale solo en su ventana y en su lugar

- **Actor · valor:** Portería · el rechazo dice por qué, en el momento.
- **Escenarios** (TC-QR-01, TC-QR-03, TC-QR-04, TC-QR-06, TC-QR-07):
  - Dado un pase vencido · Cuando se presenta · Entonces se rechaza con mensaje claro.
  - Dado un pase antes del inicio de su ventana · Cuando se presenta · Entonces se rechaza.
  - Dado un pase con un carácter alterado · Cuando se presenta · Entonces se rechaza como manipulado, sin revelar información del pase.
  - Dado un pase emitido para un edificio · Cuando se presenta en otro edificio · Entonces se rechaza aunque sea auténtico.
  - Dado un pase emitido para una unidad · Cuando se presenta declarando otra unidad del mismo edificio · Entonces se rechaza.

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
  - Dado una presentación irreconocible (manipulada o con código inexistente) · Cuando se rechaza · Entonces no genera evento de dominio ni revela información; su traza queda en el registro técnico del servidor. *(Escenario sujeto a la pregunta §7-3.)*

## 6. Requisitos

| ID | Requisito | Origen | Historia | Estado |
| --- | --- | --- | --- | --- |
| R-ACC-01 | El residente con membresía vigente preautoriza una visita con visitante, motivo y ventana; el pase hereda la ventana de la visita y solo puede acotarse al emitir | RF-08 · RN-06, RN-09 · UC-07 | P1-1 | vigente (§7-6) |
| R-ACC-02 | El pase se emite con sus dos formas de presentación y el residente puede reconsultarlas y compartirlas mientras el pase esté vigente; el material de otros pases no es accesible | RF-09 · RN-14 · UC-08 | P1-1 | vigente (§7-4) |
| R-ACC-03 | El primer uso válido consume el pase de forma atómica; los siguientes se rechazan con el motivo y con quién lo usó primero | RF-09, RF-10 · RN-11 · RNF-04 · UC-09 | P1-2 | vigente |
| R-ACC-04 | El pase valida solo dentro de su ventana; antes y después se rechaza con motivo legible en menos de 1 s | RF-09, RF-10 · RN-12 · RNF-03 · UC-09 | P1-3 | vigente |
| R-ACC-05 | El pase valida solo para su edificio y su unidad; en otro alcance se rechaza aunque sea auténtico | RF-09, RF-10 · RN-13 · UC-09 | P1-3 | vigente |
| R-ACC-06 | El pase manipulado se rechaza sin revelar información del pase | RF-10 · RN-14 · RNF-03 · UC-09 | P1-3 | vigente |
| R-ACC-07 | El código manual produce exactamente el mismo resultado que el QR, incluido el consumo único | RF-09, RF-10 · RN-15 · UC-09 | P1-4 | vigente |
| R-ACC-08 | Solo el residente creador o la administración cancela una visita programada; la cancelación revoca todos sus pases emitidos en el mismo acto; no existe revocación individual y los estados terminales no admiten nuevas transiciones | RF-09, RF-10 · RN-30, RN-31 · 02-dominio/04-estados.md · UC-07, UC-08 | P1-5 | vigente |
| R-ACC-09 | Emisión, consumo, revocación y rechazo identificable quedan en la bitácora con edificio, unidad, actor y fecha, en el mismo acto que el hecho; si el evento no se emite, el hecho se revierte; el rechazo irreconocible queda en registro técnico sin datos personales | RF-13 · RN-18, RN-21 · RNF-25 · UC-07, UC-08 | P2-6 | vigente (§7-3) |
| R-ACC-10 | Una visita recurrente produce un pase por cada fecha configurada; nunca un pase de ventana extendida | RF-08 · RN-10 · UC-07 | pendiente | bloqueada (§7-1) |

## 7. Preguntas abiertas

| # | Pregunta | Bloquea | Dueño | Estado |
| --- | --- | --- | --- | --- |
| 1 | Recurrencia: ¿(a) una visita materializada por fecha, (b) una visita con un pase por fecha anotando la excepción en la máquina de estados de la visita, o (c) fuera de S1? La opción (b) hace que el estado de la visita mienta desde la segunda fecha si el panel consulta por estado | R-ACC-10, TC-ACC-02 | Kevin, con Mauro y Marcos | abierta (reunión del 17-12) |
| 2 | ¿El turno vigente del portero es parte del ámbito de portería (capa de aislamiento, ED-113) como propone `02-dominio/05-rls-permisos.md` §2, de modo que la validación del pase no lo duplica? La propuesta citada aún requiere aprobación | La forma en que llega el contexto de portería al servicio | Kevin, con Luciano | abierta (reunión del 17-12) |
| 3 | ¿El rechazo de una presentación irreconocible (manipulada o código inexistente) va al registro técnico sin evento de dominio, como propone el escenario P2-6, o también se bitácora como pidió la auditoría de rechazos? | Escenario final de P2-6 / R-ACC-09 | Kevin, con Marcos | abierta (reunión del 17-12) |
| 4 | Recuperación del pase al reconsultar: propuesta — el material se vuelve a generar idéntico en cada consulta, sin guardarlo en claro ni cifrado reversible; la alternativa es entregarlo solo al emitir y ajustar el contrato. La dirección técnica se formaliza en `plan.md` | Diseño de R-ACC-02 | Kevin, con Mauro, Marcos y Exequiel | abierta (reunión del 17-12) |
| 5 | Al validar, ¿de dónde sale la unidad que portería declara: se selecciona antes de la presentación, o el pase la define y la declaración sobra? Afecta el escenario "pase de una unidad presentado para otra" y al flujo de ED-104/109 | P1-3 (quinto escenario) | Kevin, con Exequiel y Marcos | abierta (reunión del 17-12) |
| 6 | Ventana por defecto del pase (`RN-12`, pendiente en `docs/README.md` §5): ¿hereda por defecto la ventana de la visita (acotable al emitir), o existe un tope máximo fijo global o por edificio? | R-ACC-01 | Kevin, con Mauro y Marcos | abierta (reunión del 17-12) |
| 7 | Emisión adicional: ¿emitir un pase adicional sobre una visita programada ya creada queda fuera de S1 como indica §1, o hace falta en algún flujo? | §1 Fuera de alcance | Kevin, con Marcos y Exequiel | abierta (reunión del 17-12) |

## 8. Historial de cambios (solo se agrega)

| Fecha | Requisito | Antes → después | Motivo | Commit |
| --- | --- | --- | --- | --- |
| 2026-12-16 | R-ACC-01 a R-ACC-10 | — → borrador inicial | Primer borrador del área de accesos, derivado de ED-115 (#25), RF-08/09/10/13 y las decisiones de arquitectura del 16-12 | a94168e |
| 2026-12-17 | Criterio de éxito, P1-3, P1-5 | TC-QR-01..06 → TC-QR-01..08 | Alineación con TC-QR-07 (otra unidad) y TC-QR-08 (revocado) agregados por QA en PR #39 | — |
| 2026-12-18 | R-ACC-08, P1-5, §7-7 | Residente genérico y revocación individual → solo residente creador/admin cancela; revocación únicamente al cancelar la visita | Decisión de Kevin sobre la respuesta de Marcos en PR #37; se agregan RN-30 y RN-31 | — |

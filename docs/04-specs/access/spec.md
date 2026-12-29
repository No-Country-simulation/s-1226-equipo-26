# SPEC — ACCESOS · especificación de dominio

> **Estado del delta ED-116:** implementado en desarrollo con evidencia de T-44 a T-47 y verificación de contrato/regresión dirigida de T-48. C4 certifica PASS sobre OpenAPI servido por HTTP real (`output/ed116-t48-audit-c4.log`) y el cierre ejecuta sus checks en `output/ed116-c10-verify.log`. Los unitarios y los E2E focused están en verde; la suite E2E global no queda certificada por dependencias de seed y limitaciones heredadas del entorno (`output/ed116-t48-regression.log`). `R-ACC-01` a `R-ACC-10` conservan su implementación; `R-ACC-11` y `R-ACC-12` quedan implementados. No se declara aprobación QA ni despliegue: TC-ACC-03/04 requieren ED-109/116, TC-QR sigue su CSV y el E2E tardío permanece bloqueado hasta que ED-110 entregue la lista acotada. El historial §8 registra la evidencia y los commits.

> **Delta ED-117 (aprobado):** incorpora RF-20 y UC-11 para el precache de portería y los escenarios del dataset de demo. Aprobado el 2026-12-26 para redactar `tasks.md` desde `T-49`; no declara implementación, aprobación QA ni despliegue.

## 1. Recorte del área

- **Qué resuelve:** que un residente autorice de antemano la entrada de una visita, que portería compruebe en el momento que esa persona es legítima y que el ingreso y egreso efectivos queden trazados con su autorización y validador — sin llamar al residente por teléfono ni depender de un registro manual.
- **Requisitos que cubre:** RF-08, RF-09, RF-10 (validación y registro del ingreso), RF-11 (registro del egreso), RF-13 (transversal) y RF-20 (precache de visitas del día para portería); con RF-06 (membresía vigente) y RF-07 (turnos) como dependencias indirectas.
- **Fuera de alcance:** el panel de portería en vivo (ED-110), el diseño visual del pase (ED-104, que coordina con esta spec), la autenticación y los roles (ED-113, transversal) y la emisión de pases adicionales sobre una visita ya creada (decisión §7-7).
- **Recurrencia en S1:** cada fecha configurada se materializa como una visita independiente con su propio pase y ciclo de vida (decisión §7-1).

## 2. Actores del área

| Actor | Objetivo en esta área | Qué puede hacer | Qué no puede hacer |
| --- | --- | --- | --- |
| Residente | autorizar una visita y entregarle un pase | preautorizar la visita, ver y compartir sus pases vigentes, acotar la ventana del pase al emitir y cancelar las visitas que creó | autorizar visitas de una unidad donde no tiene membresía vigente; cancelar visitas creadas por otro residente; revocar pases individualmente; ver pases o metadatos de visita de otro residente; validar pases |
| Portería | validar la entrada, dejar trazado quién entra y sale e iniciar la tablet con el contexto de su edificio | presentar un pase (escaneado o por código manual), registrar ingreso y egreso con turno vigente en el edificio, consultar las visitas del día de su edificio y conocer el motivo exacto de un rechazo | emitir o revocar pases; ver el material interno del pase; crear visitas; registrar accesos de otro edificio o sin turno vigente; ver visitas de otro edificio u organización |
| Administración | cortar una autorización comprometida | cancelar una visita programada de su organización | revocar pases individualmente; reemitir un pase revocado o consumido |
| Sistema | dejar rastro verificable | emitir los eventos de las transiciones con actor explícito | omitir el evento de una transición que ocurrió |

## 3. Reglas que esta área no puede romper

- RN-03 — un usuario ve solo datos de los edificios donde tiene rol. El edificio activo no se elige por URL, se resuelve por sesión.
- RN-09 — una visita pertenece a una unidad y exige ventana y motivo; su ventana comienza después del instante de creación y el instante igual o pasado se rechaza.
- RN-10 — cada fecha de una recurrencia materializa una visita independiente con su pase; su estado y cancelación son independientes y nunca se emite una ventana extendida.
- RN-11 — un pase se consume una sola vez, de forma atómica.
- RN-12 — un pase vale solo dentro de su ventana; hereda la de su visita, solo puede acotarse al emitir y no tiene un tope global o por edificio adicional en S1.
- RN-13 — un pase vale solo para su edificio y su unidad, aunque sea auténtico.
- RN-14 — la validación es siempre del servidor; el QR del celular es una representación.
- RN-15 — el código manual sigue las mismas reglas que el QR y consume el pase igual.
- RN-16 — solo portería con staff activo y turno vigente en el edificio puede validar pases o registrar accesos.
- RN-17 — una salida cierra el acceso abierto de esa visita; no puede haber dos ingresos abiertos del mismo pase.
- RN-30 — solo el residente creador o la administración puede cancelar una visita.
- RN-31 — los pases se revocan únicamente al cancelar su visita; no existe revocación individual.
- RN-18 — toda transición relevante y todo rechazo que identifica un pase emiten un evento con edificio, unidad, actor y fecha; lo irreconocible queda solo en registro técnico sin datos personales.
- RN-21 — un evento siempre tiene actor; los automáticos usan un actor de sistema explícito.

## 4. Objetivo y criterio de éxito

- **Qué cambia para el usuario:** la autorización deja de viajar por WhatsApp; el visitante llega con un pase que portería comprueba en segundos, el residente conserva el control (ventana, cancelación) y cada ingreso y egreso efectivo queda trazado con quién lo validó.
- **Criterio de éxito (medible):** en ED-115 quedan probados con tests el servicio interno de consumo (dos presentaciones simultáneas del mismo pase producen exactamente un consumo; todo rechazo responde con motivo legible en menos de 1 s) y la API de emisión, lectura y cancelación. En ED-116 deben probarse el registro atómico de ingreso y egreso, sus rechazos y su trazabilidad. TC-ACC-01 y TC-ACC-02 se cierran con ED-108/ED-104; TC-ACC-03 y TC-ACC-04 se verifican conjuntamente entre ED-109 y ED-116; la actualización del panel corresponde a ED-110. Los TC-QR conservan la asignación vigente en `qa/test-cases/`; esta spec no reasigna responsables.
- **Criterio de éxito ED-117:** portería puede pintar al arrancar la tablet las visitas del día de su edificio con cero registros de otro edificio u organización; repetir la carga del dataset no duplica registros y permite ejecutar los casos de aislamiento y pases.
- **Cómo sabremos que falló:** portería vuelve a llamar al residente para confirmar visitas ya autorizadas; aparecen rechazos sin motivo, pases que validan fuera de su ventana, edificio o unidad, accesos abiertos sin egreso, salidas sin ingreso previo o hechos sin su evento en la bitácora. El precache también falla si omite visitas del día o incluye datos de otro edificio u organización.

## 5. Historias priorizadas

### P1 · Autorizar una visita y entregar su pase — se entrega sola

- **Actor · valor:** Residente · reemplaza la autorización por llamada o mensaje.
- **Escenarios** (TC-ACC-01, TC-ACC-02):
  - Dado un residente con membresía vigente sobre su unidad · Cuando preautoriza una visita con visitante, motivo y ventana · Entonces la visita queda registrada y el pase se emite con la ventana de la visita, con sus dos formas de presentación (QR y código manual), y el hecho queda en la bitácora con actor y fecha.
  - Dado un residente que configura una recurrencia con varias fechas · Cuando preautoriza la visita · Entonces se crea una visita programada independiente por fecha, cada una con su pase y ventana propia; finalizar o cancelar una ocurrencia no cambia las demás (RN-10).
  - Dado un pase vigente · Cuando el residente vuelve a abrirlo desde su listado · Entonces vuelve a ver el mismo QR y el mismo código, sin escribir ni consumir el pase, y puede compartirlos con su visita; ni el material de un pase ni los metadatos de una visita de otro residente son accesibles (solo el creador).
  - Dado un residente sin membresía vigente sobre la unidad · Cuando intenta preautorizar una visita · Entonces se rechaza sin crear nada.
  - Dado una ventana cuyo inicio es igual o anterior al instante de creación · Cuando el residente intenta preautorizar la visita · Entonces se rechaza con el campo afectado y no se crea ninguna visita ni pase.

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

### P1-7 · Registrar la entrada y la salida efectiva — se entrega sola

- **Actor · valor:** Portería · registrar el acceso real sin papel y saber quién validó cada operación.
- **Escenarios** (TC-ACC-03, TC-ACC-04):
  - Dado una visita programada con un pase vigente y portería autorizada en su edificio y unidad · Cuando se presenta el QR o el código manual · Entonces el pase se consume una sola vez, el ingreso queda registrado con fecha, pase, validador y unidad, la visita queda en curso y la bitácora recibe el evento con actor, fecha, edificio, unidad y visitante.
  - Dado una visita con un ingreso abierto · Cuando portería autorizada selecciona ese ingreso y confirma el egreso · Entonces el acceso queda cerrado, la salida queda registrada con fecha y validador, la visita queda finalizada y la bitácora recibe el evento con actor, fecha, edificio y unidad.
  - Dado una visita `en_curso` con un ingreso abierto cuya ventana o día local ya terminó · Cuando portería autorizada selecciona ese ingreso y confirma el egreso · Entonces el acceso se cierra y la visita finaliza; no se inventa un cierre automático (`02-dominio/04-estados.md`).
  - Dado un pase ya consumido o dos presentaciones simultáneas · Cuando portería intenta registrar otro ingreso · Entonces solo existe un ingreso y el segundo se rechaza indicando la hora y quién validó el primero.
  - Dado que no existe un ingreso abierto o que este ya fue cerrado · Cuando portería intenta registrar el egreso · Entonces se rechaza con el mismo `409` genérico, sin revelar existencia ni motivo, sin cerrar otro acceso, sin crear una salida duplicada y sin emitir evento de egreso ni de rechazo (decisión §7-9).
  - Dado un ingreso o egreso cuya trazabilidad no puede completarse · Cuando se intenta confirmar la operación · Entonces no queda un hecho parcial: no se confirma el acceso sin su evento ni el evento sin el acceso.
- Los escenarios de ventana, lugar, código manual y recurrencia de las historias anteriores se aplican sin cambios; finalizar una ocurrencia no modifica las demás (RN-10).
- La membresía vencida del residente no bloquea el cierre de un acceso abierto (resolución RN-06/RN-17).
- Para seleccionar un ingreso abierto fuera de día, la lista de personas dentro debe incluirlo con su nombre de visitante; esa lectura acotada es dependencia bloqueante de ED-110 (§7-8) y no se certifica usando un ID manual.

### P1-8 · Portería recibe el precache de las visitas del día — se entrega sola

- **Actor · valor:** Portería · inicia la tablet con el contexto de su edificio sin esperar a la actualización en vivo.
- **Escenarios** (RF-20 · UC-11):
  - Dado portería con staff activo y turno vigente en un edificio, y visitas cuya ventana se superpone al día local de ese edificio · Cuando la tablet arranca en frío e indica ese edificio · Entonces recibe únicamente las visitas del día de ese edificio y puede pintar el precache de inmediato, sin realizar escrituras ni exponer material de pases.
  - Dado que la solicitud omite el edificio o indica un identificador inválido · Cuando la tablet consulta el precache · Entonces se rechaza indicando el campo afectado, sin asumir ni agregar edificios implícitamente.
  - Dado portería con sesión válida · Cuando solicita el precache de otro edificio de la misma organización, de otra organización, inexistente o de un edificio donde no tiene turno vigente · Entonces se rechaza con el mismo criterio sin revelar si el edificio existe ni exponer visitas ajenas (RF-02, RN-03, RN-16).
  - Dado una visita que no se superpone al día local · Cuando se consulta el precache · Entonces no aparece entre las visitas del día.
  - Dado el arranque en frío sin conexión en vivo · Cuando se consulta el precache · Entonces la tablet dispone del contexto inicial y no depende de una actualización en vivo (UC-11).

### P2 · El rechazo identificable queda en la bitácora

- **Actor · valor:** Administración · detectar abuso o confusión sin esperar el reclamo.
- **Escenarios**:
  - Dado una presentación rechazada que identifica al pase (usado, revocado, vencido, aún no vigente, o de otro edificio o unidad) · Cuando se rechaza · Entonces el rechazo queda en la bitácora con quién lo presentó y el motivo.
  - Dado una presentación irreconocible (manipulada o con código inexistente) · Cuando se rechaza · Entonces no genera evento de dominio ni revela información; su traza queda solo en el registro técnico del servidor, sin datos personales (RN-18, RNF-25).

### P2-9 · El dataset de demo permite repetir las pruebas de accesos

- **Actor · valor:** QA · ejecuta los casos de aislamiento y pases sobre datos ficticios y reproducibles.
- **Escenarios** (ED-117 · TC-MT-01 a 04 · TC-QR-01 a 08):
  - Dado el dataset de demo cargado dos veces · Cuando se comparan los registros · Entonces no hay duplicados y las cinco cuentas fijas entran con su rol.
  - Dado el dataset de demo · Cuando se revisa su estructura · Entonces incluye Torre Andes con dos torres y 60 unidades, un edificio B para pruebas de aislamiento y las cuentas de administración y residente de B; el edificio C permanece en otra organización para verificar el aislamiento entre tenants.
  - Dado un propietario y un inquilino en la misma unidad con vigencias distintas · Cuando se evalúan sus membresías · Entonces cada vigencia se respeta independientemente (RN-06).
  - Dado los casos TC-MT-01 a 04 y TC-QR-01 a 08 · Cuando QA prepara su ejecución · Entonces el dataset contiene datos ficticios suficientes para cada caso, incluidos pases vigentes, vencidos, usados, aún no vigentes y revocados, y ningún registro usa nombres genéricos de prueba (`test`, `prueba` o `asdf`).
  - Dado un usuario de una organización · Cuando intenta acceder a datos de otro edificio u organización · Entonces la operación se rechaza y no se exponen respuestas ni escrituras ajenas (RF-02, RNF-02).

### Diagramas por incremento

#### ED-115 · Flujo principal del pase

**Referencia:** R-ACC-01, R-ACC-03 a R-ACC-07 · TC-QR-02, TC-QR-04 y TC-QR-07. La unidad destino la declara portería independientemente del pase; no se deduce del QR ni significa que otro residente lo comparta. El orden de selección en la tablet queda en §7-5.

```mermaid
flowchart TD
    A[Residente preautoriza visita] --> B[Pase emitido para edificio y unidad]
    B --> C[Visitante presenta QR o código]
    D[Portería declara edificio y unidad destino] --> E[Sistema contrasta pase y declaración]
    C --> E
    E --> F{¿Coinciden edificio y unidad?}
    F -- No --> G[Rechazo legible; pase no consumido]
    F -- Sí --> H{¿Autenticidad, turno, ventana y estado válidos?}
    H -- No --> G
    H -- Sí --> I[Consumo atómico: exactamente un uso]
```

#### Delta ED-116 · Ingreso y egreso efectivos

**Referencia:** P1-7 · R-ACC-11 y R-ACC-12 · TC-ACC-03 y TC-ACC-04. ED-115 consume el pase; este incremento registra el acceso efectivo y su cierre.

```mermaid
sequenceDiagram
    actor P as Portería
    participant S as Sistema
    P->>S: Presenta un pase válido en su ámbito autorizado
    S->>S: Consume el pase una sola vez
    S->>S: Registra el ingreso y abre el acceso
    S->>S: Deja la visita en curso y emite el evento de ingreso
    Note over S: Consumo, ingreso y evento se confirman en el mismo acto
    S-->>P: Confirma el ingreso
    P->>S: Selecciona el ingreso abierto y confirma el egreso
    S->>S: Cierra el acceso y registra la salida
    S->>S: Finaliza la visita y emite el evento de egreso
    Note over S: Cierre, salida y evento se confirman en el mismo acto
    S-->>P: Confirma el egreso
    Note over P,S: Sin ingreso abierto: rechazo genérico, sin salida ni evento (§7-9)
```

#### Delta ED-117 · Precache y dataset de demo

**Referencia:** P1-8 y P2-9 · R-ACC-13 y R-ACC-14. El precache devuelve solo las visitas que se superponen al día local del edificio autorizado; el dataset permite repetir los casos sin duplicados.

```mermaid
flowchart TD
    subgraph Demo[Dataset de demo · R-ACC-14]
        A[Datos ficticios reproducibles] --> B[Cargar de nuevo no crea registros duplicados]
        B --> C[QA prepara aislamiento y casos QR]
    end
    subgraph Precache[Arranque en frío · R-ACC-13]
        D[Portería indica el edificio] --> E{Sistema contrasta rol, turno y ámbito}
        E -- Válido --> F[Visitas que se superponen al día local]
        E -- Inválido o fuera de ámbito --> G[Rechazo uniforme sin datos ajenos]
        F --> H[Sin material de pases ni escrituras]
    end
```

## 6. Requisitos

| ID | Requisito | Origen | Historia | Estado |
| --- | --- | --- | --- | --- |
| R-ACC-01 | El residente con membresía vigente preautoriza una visita con visitante, motivo y ventana que comienza después del instante de creación; el pase hereda la ventana de la visita, solo puede acotarse al emitir y nunca la excede | RF-08 · RN-06, RN-09, RN-12 · UC-07 | P1-1 | implementado |
| R-ACC-02 | El pase se emite con sus dos formas de presentación y el residente puede reconsultar el mismo QR y código y compartirlos mientras el pase esté vigente; para el rol residente, solo el creador lee los metadatos de sus visitas y el material de sus pases: la membresía sobre la unidad no basta | RF-09 · RN-14 · UC-08 | P1-1 | implementado |
| R-ACC-03 | El primer uso válido consume el pase de forma atómica; los siguientes se rechazan con el motivo y con quién lo usó primero. ED-115 lo entrega como servicio interno probado con tests; la presentación pública en portería pertenece a ED-116 | RF-09, RF-10 · RN-11 · RNF-04 · UC-09 | P1-2 | implementado (servicio interno y presentación pública en ED-116) |
| R-ACC-04 | El pase valida solo dentro de su ventana; antes y después se rechaza con motivo legible en menos de 1 s | RF-09, RF-10 · RN-12 · RNF-03 · UC-09 | P1-3 | implementado |
| R-ACC-05 | El pase valida solo para su edificio y su unidad; lo declarado por portería se contrasta con el pase y el turno, y toda discrepancia se rechaza aunque el pase sea auténtico | RF-09, RF-10 · RN-13, RN-16 · UC-09 | P1-3 | implementado |
| R-ACC-06 | El pase manipulado se rechaza sin revelar información del pase | RF-10 · RN-14 · RNF-03 · UC-09 | P1-3 | implementado |
| R-ACC-07 | El código manual produce exactamente el mismo resultado que el QR, incluido el consumo único | RF-09, RF-10 · RN-15 · UC-09 | P1-4 | implementado |
| R-ACC-08 | Solo el residente creador o la administración cancela una visita programada; la cancelación revoca todos sus pases emitidos en el mismo acto; no existe revocación individual y los estados terminales no admiten nuevas transiciones | RF-09, RF-10 · RN-30, RN-31 · 02-dominio/04-estados.md · UC-07, UC-08 | P1-5 | implementado |
| R-ACC-09 | Emisión, consumo, revocación y rechazo identificable quedan en la bitácora con edificio, unidad, actor y fecha, en el mismo acto que el hecho; si el evento no se emite, el hecho se revierte; el rechazo irreconocible no emite evento de dominio y queda solo en registro técnico sin datos personales | RF-13 · RN-18, RN-21 · RNF-25 · UC-07, UC-08, UC-09 | P2-6 | implementado |
| R-ACC-10 | Cada fecha de una recurrencia materializa una visita independiente con su propio pase y ventana; su ciclo de vida y cancelación son por ocurrencia y nunca se emite un pase de ventana extendida | RF-08 · RN-10 · UC-07 | P1-1 | implementado |
| R-ACC-11 | Portería autorizada registra el ingreso efectivo de una visita con pase válido, conservando fecha, pase, validador y unidad, dejando la visita en curso y confirmando el hecho y su evento en el mismo acto | RF-10, RF-13 · RN-11, RN-16, RN-18, RN-21 · UC-09 · 02-dominio/04-estados.md | P1-7 | implementado |
| R-ACC-12 | Portería autorizada registra el egreso y cierra el ingreso abierto de esa ocurrencia, conservando fecha y validador, dejando la visita finalizada y confirmando el hecho y su evento en el mismo acto; no existe egreso sin ingreso abierto | RF-11, RF-13 · RN-16, RN-17, RN-18, RN-21 · UC-10 · 02-dominio/04-estados.md | P1-7 | implementado |
| R-ACC-13 | Portería autorizada indica explícitamente el edificio que opera y obtiene en el arranque en frío las visitas que se superponen al día local de ese edificio; el servidor contrasta el edificio contra el rol y turno vigente, rechaza solicitudes sin edificio válido o fuera de ámbito sin oráculo ni agregación implícita, no expone material de pases y no realiza escrituras | RF-20 · RF-02 · RN-03 · RN-16 · RNF-02 · UC-11 | P1-8 | implementado |
| R-ACC-14 | El entorno de demo de ED-117 proporciona datos ficticios reproducibles, sin duplicados al repetir la carga, con cinco cuentas fijas, membresías de vigencias distintas y pases suficientes para los casos de aislamiento y QR | ED-117 · RF-02 · RF-06 · RF-09 · RN-06 · RNF-02 · RNF-26 · UC-11 | P2-9 | implementado |

## 7. Decisiones y preguntas abiertas

Decisiones de trabajo del área. El plazo de issue #25 cubrió cinco frentes específicos (día local/RLS/auditoría, contrato de ocurrencias, titularidad de lecturas, IDs TC-QR e índice del código manual) y venció el 20/12/2026 23:59 ART sin objeciones: esos frentes quedan como decisión de Kevin (detalle en `plan.md` §9). Las decisiones de esta tabla que no estaban en esa lista —2, 5, 6 y 7, y el alcance exacto de 1, 3 y 4— son decisión de trabajo de Kevin como dueño del área (2026-12-18), no confirmadas por plazo. Constan conformidades parciales previas: Luciano (día local, 19/12) y QA (IDs TC-QR, 19/12). El seguimiento indica dónde se resuelven los detalles técnicos.

| # | Decisión | Razonamiento | Seguimiento |
| --- | --- | --- | --- |
| 1 | **Recurrencia:** una visita independiente y un pase por fecha. El estado y la cancelación son por ocurrencia; no se define una cancelación de serie en S1. | Una visita con N pases dejaría las fechas siguientes colgadas de una visita `finalizada`. Materializar cada fecha conserva los estados terminales y la entrada/salida única por pase (RF-08, RN-10, UC-07). | Formato de recurrencia y respuesta agregada en `plan.md`; TC-ACC-02 cubre la decisión. |
| 2 | **Ámbito de portería:** validar exige staff activo y turno vigente en el edificio. ED-113 provee el contexto de identidad y ámbito; el servicio de pases no crea otro mecanismo de autenticación. | RN-16 y UC-09 ya fijan esa precondición; duplicar la resolución del turno en cada servicio aumentaría el riesgo de divergencia. | La integración concreta se verifica en `plan.md`. |
| 3 | **Auditoría de rechazos:** los que identifican un pase existente van a `events` con actor y motivo; los manipulados o inexistentes quedan solo en registro técnico sin datos personales. | RN-18 cubre hechos de dominio y RNF-25 prohíbe PII en logs. Así se audita lo identificable sin contaminar la Ficha 360 con presentaciones que no reconocen ninguna entidad. | Catálogo ejecutable con `qr_pass: rejected` en tasks T-03; evento de rechazo en T-32. |
| 4 | **Reconsulta:** mientras el pase esté vigente se devuelve el mismo QR y código manual; no se entrega el material solo al emitir. | UC-08, R-ACC-02 y el escenario P1-1 ya exigen reconsultar el mismo material; la alternativa contradecía esos contratos. | El mecanismo de recuperación sin almacenar el token en claro se define en `plan.md`. |
| 5 | **Unidad y edificio al validar:** portería los declara al presentar; el servidor los contrasta con el pase y el turno, y nunca confía en lo declarado. | RN-13, RN-16, TC-QR-07 y el escenario de otra unidad exigen detectar la discrepancia; eliminar la declaración haría imposible ese caso. | El momento exacto de la declaración en la tablet se define en ED-104/ED-109 respetando RNF-11 y RNF-13. |
| 6 | **Ventana:** el pase hereda la de su visita y solo puede acotarse al emitir; nunca la excede y S1 no agrega un tope global o por edificio. | RN-09 asigna la ventana a la visita y RN-12 limita el pase a su propia ventana; ningún requisito pide configuración adicional. | Decisión reflejada también en RN-12 y `docs/README.md` §5. |
| 7 | **Emisión adicional:** queda fuera de S1. La emisión inicial ocurre al crear las visitas; no existe revocación ni reemisión individual. | Ningún RF/RN/UC pide pases adicionales; UC-07 emite al crear y UC-08 es solo lectura. Poder reconsultar el mismo material reduce la necesidad de reemplazo. | El contrato borrador se alinea en tasks T-15; un flujo nuevo exigiría editar RF-09/UC-07 y esta spec. |
| 8 | **Check-out por ingreso abierto:** ED-116 recibe el ingreso abierto seleccionado; escanear el pase para registrar la salida queda fuera de S1. | Kevin eligió el contrato mínimo el 2026-12-23; ED-109/ED-110 obtienen el ingreso desde la lista de personas dentro. Para ingresos fuera de día, ED-110 debe listar solo los abiertos del edificio: es dependencia bloqueante del E2E tardío. UC-10 se editó en el mismo acto. | Contrato de entrada y pruebas en `plan.md` §11; lectura acotada de la lista tardía en ED-110; TC-ACC-04. |
| 9 | **Rechazos de check-out:** no existe `access: rejected`; solo el egreso exitoso emite `access: checked_out`. Un ID que no identifica una entrada abierta accesible, uno ya cerrado o el perdedor de la carrera recibe el mismo `409` genérico, sin revelar existencia ni motivo. | Kevin eligió no ampliar el catálogo el 2026-12-23 y el plan §11.3 aprobado fija el `409` genérico idéntico. RN-18 cubre rechazos que identifican un pase, no comandos de egreso rechazados; UC-10 queda alineada con ese contrato en el mismo acto. | Mapeo de errores y pruebas en `plan.md` §11.3; no se crea acción de auditoría. |
| 10 | **Precache ED-117 (`buildingId` obligatorio y contrastado):** el precache exige que la tablet declare explícitamente el edificio que opera; el servidor **nunca** lo trata como autoridad ni infiere o agrega edificios implícitamente, sino que lo contrasta contra staff activo, turno vigente y aislamiento antes de leer. Hereda el día local y el ámbito de portería ya aprobados. | Kevin eligió la opción 1 el 2026-12-26: la sesión HTTP es stateless (sin `building_id` en el JWT ni estado persistido), así que no se puede inferir el edificio elegido en portería multi-edificio sin añadir persistencia fuera de S1. Mismo principio de alcance declarado y contrastado que §7-5. | Contrato HTTP, validación en el borde y respuesta uniforme ante edificio fuera de ámbito en `plan.md` §12.4. |

## 8. Historial de cambios (solo se agrega)

| Fecha | Requisito | Antes → después | Motivo | Commit |
| --- | --- | --- | --- | --- |
| 2026-12-16 | R-ACC-01 a R-ACC-10 | — → borrador inicial | Primer borrador del área de accesos, derivado de ED-115 (#25), RF-08/09/10/13 y las decisiones de arquitectura del 16-12 | a94168e |
| 2026-12-17 | Criterio de éxito, P1-3, P1-5 | TC-QR-01..06 → TC-QR-01..08 | Alineación con TC-QR-07 (otra unidad) y TC-QR-08 (revocado) agregados por QA en PR #39 | 8f9f438 |
| 2026-12-18 | R-ACC-08, P1-5, §7-7 | Residente genérico y revocación individual → solo residente creador/admin cancela; revocación únicamente al cancelar la visita | Decisión de Kevin sobre la respuesta de Marcos en PR #37; se agregan RN-30 y RN-31 | 8d4b3e5 |
| 2026-12-18 | R-ACC-01, R-ACC-02, R-ACC-05, R-ACC-09, R-ACC-10 y §7-1 a §7-7 | Preguntas abiertas → siete decisiones propuestas por Kevin como default (pendientes de contraste, ver §7) | Recurrencia por ocurrencia, turno como ámbito, auditoría diferenciada, reconsulta del mismo material, alcance declarado y contrastado, herencia de ventana y emisión adicional fuera de S1; complementa 8d4b3e5 | 3a0d5e2 |
| 2026-12-19 | §5 P1-3 | Lista de IDs ambigua → IDs explícitos por escenario según el CSV | QA confirmó (2026-12-19) que `casos-sprint1.csv` es la fuente de IDs: `TC-QR-04` = cruce de edificios, `TC-QR-06` = antes del inicio de ventana; la spec cita los IDs del CSV | — |
| 2026-12-21 | §1, §2, §4, §7, R-ACC-02, R-ACC-03, P1-1 | Alineaciones de titularidad (solo creador), frontera de consumo interno y lista de RF; §7 precisa qué decisiones venían bajo plazo y cuáles son decisión de trabajo del área | Plazo de issue #25 vencido sin objeciones (20/12 23:59 ART); ver §7 y plan §9 | — |
| 2026-12-21 | §5 P2 y §7-7 | Lista de rechazos identificables sin «aún no vigente» y seguimiento OpenAPI en T-14 → la lista incluye el rechazo antes de ventana y OpenAPI pasa a T-15 | Alinear P2 con RN-18/R-ACC-09 y TC-QR-06, y separar la alineación OpenAPI de la reconsulta tras la review de tasks; no confirma decisiones nuevas por plazo | — |
| 2026-12-21 | R-ACC-01 y §5 P1-1 | Ventana sin frontera explícita respecto al instante de creación → inicio estrictamente posterior; el instante igual o pasado se rechaza sin crear nada | Alinear spec con RN-09 y UC-07; aprobada el 2026-12-21 junto con plan v0.6 y tasks v0.3 | — |
| 2026-12-22 | R-ACC-01 a R-ACC-10 | `vigente` → `implementado` en las cinco fases de `tasks.md` | Cierre de la feature: emisión, reconsulta, titularidad, validación, consumo único, cancelación con cascada y rechazos auditables entregados con test de aceptación; R-ACC-03 queda como servicio interno hasta que ED-116 exponga la presentación en portería y QA cierre `TC-QR-01` a `06` | fdb1ae8, 1969760, 510a32f, 07cf2a3, fab18e9, 628c8f2 |
| 2026-12-23 | §1 a §6 y R-ACC-11 a R-ACC-12 | ED-116 fuera de alcance → incremento ED-116 en revisión; R-ACC-01 a R-ACC-10 sin cambios | Incorporar el registro efectivo de ingresos y egresos citando RF-11, RN-17, UC-09 y UC-10, sin duplicar la spec del área ni reasignar los TC-QR | — |
| 2026-12-23 | Delta ED-116 | `en revisión` → `aprobado` por Kevin | Habilita el plan mínimo de R-ACC-11 y R-ACC-12; no autoriza tareas ni implementación antes de aprobar el plan | — |
| 2026-12-23 | Delta ED-116 | `aprobado` → `en revisión` por hallazgos de review independiente | Corregir el gate del trigger, el contrato de check-out, las citas RN-17/RN-18 y el escenario de cierre tardío antes de reaprobar | — |
| 2026-12-23 | P1-7, RN-17/RN-18 y §7-8/9 | Review con hallazgos → correcciones decididas por Kevin: check-out por ingreso abierto, sin `access: rejected`, citas RN alineadas a su fuente y cierre tardío explícito | Resolver contradicciones spec/plan antes de reaprobar; UC-10 editada en el mismo acto | — |
| 2026-12-23 | Delta ED-116 corregido | `en revisión` → `re-aprobado` por Kevin | Re-review independiente sin bloqueos de diseño y validaciones estáticas en verde; habilita aprobar el plan §11, no tasks ni código | — |
| 2026-12-23 | Plan ED-116 §11 | `en revisión` → `aprobado` por Kevin | Habilita redactar tasks desde T-44; R-ACC-11/R-ACC-12 y sus escenarios no cambian | — |
| 2026-12-23 | P1-7 y §7-8 | Se explicita que ED-110 debe listar los ingresos abiertos fuera de día para permitir su selección | Corrección de dependencia previa al primer commit ED-116; no cambia R-ACC-11/R-ACC-12 ni la asignación de TC-QR | — |
| 2026-12-23 | Delta ED-116 · R-ACC-03, R-ACC-11 y R-ACC-12 | R-ACC-11/12: `vigente` → `implementado`; R-ACC-03: servicio interno → servicio + presentación pública | Writer, auditoría operativa, check-in/out y OpenAPI/RLS; regresión dirigida ejecutada (unitarios y E2E focused en verde; E2E global no certificado); límites QA y ED-110 explícitos. Evidencia: `output/ed116-c9-verify.log`, `output/ed116-t48-regression.log`, `output/ed116-t48-spec-verify.log`, `output/ed116-t48-audit-b1.log` y `output/ed116-t48-integrity.log` | 8f8c4f7, 01c62c6, C-10 |
| 2026-12-23 | UC-10, P1-7 y §7-9 | `409` con causa visible → `409` genérico idéntico, sin existencia ni motivo | Alinear el origen con el contrato ya aprobado en `plan.md` §11.3 y con las pruebas HTTP; no cambia el comportamiento implementado | C-10 |
| 2026-12-23 | R-ACC-11/R-ACC-12 · OpenAPI | Banner global que negaba implementación → documento en borrador con estado autoritativo solo para `/access-events` ED-116; las demás etiquetas no certifican implementación | Corregir la contradicción servida sin reetiquetar módulos ajenos. Rojo A7 certificado y verificación B3 independiente; evidencia: `output/ed116-t48-openapi-scope-red.log` y `output/ed116-t48-openapi-scope-green.log` | C-10 |
| 2026-12-23 | R-ACC-11/R-ACC-12 · cierre C-10 | Sin cambio de requisito | C4 PASS con `GET /docs-s1-json` real y 90/90 tests de contrato; ataque3 PASS sin hallazgos (informe inline por denegación de escritura); checks y límites en `output/ed116-c10-verify.log`. Evidencia C4: `output/ed116-t48-audit-c4.log` | C-10 |
| 2026-12-26 | Delta ED-117 · RF-20, R-ACC-13 y R-ACC-14 | ED-117 excluido y sin requisitos → precache y dataset de demo incorporados como delta en revisión | Incorporar RF-20/UC-11 y los escenarios de demo y aislamiento; no declara implementación ni aprobación QA | — |
| 2026-12-26 | Delta ED-117 · P1-8, R-ACC-13 y §7-10 | `buildingId` opcional / propuesta de inferencia por sesión → `buildingId` obligatorio declarado y contrastado contra rol y turno vigente, sin agregación ni inferencia implícita; rechazo uniforme fuera de ámbito o sin turno | Decisión de Kevin (opción 1) sobre `feature/ED-117-seed-precache`: la sesión es stateless y el JWT no lleva `building_id`, alineado con §7-5 y RN-03/RN-16 | — |
| 2026-12-26 | Delta ED-117 · R-ACC-13 y R-ACC-14 | `en revisión` → `aprobado` por Kevin | Aprobados `spec.md` (P1-8/P2-9/§7-10) y `plan.md` §12 (`403` uniforme, `ADMIN_A` org-wide y seed local automatizado con `SEED_DEMO_PASSWORD`); habilita redactar `tasks.md` desde `T-49` | — |
| 2026-12-26 | Delta ED-117 · R-ACC-13 y R-ACC-14 · cierre C-14 | `aprobado` → `implementado` | T-49 a T-52 implementadas: guard de host local Auth + helper `resolveSeedAuthUserId` + `SEED_DEMO_PASSWORD` en setup:local; seed ampliado (unidad 402 con vigencias distintas, turnos renovados, 5 visitas y 5 pases en todos los estados, idempotente en dos corridas); `parseTodayVisitsQuery` estricto + `PorteriaService` + `PorteriaController` + OpenAPI con `buildingId` requerido solo en `getTodayVisits`. Verde: 299/299 unitarios, 26/26 verificaciones de seed en dos corridas, `db:drift` limpio, build/lint/tsc sin errores, escaneo de secretos limpio. E2E HTTP+PostgreSQL real del endpoint pendiente para QA con tokens Auth de portería; TC-MT-01 a 04 y TC-QR-01 a 08 quedan para confirmación de QA. Evidencia: `output/posibles.issues-ed-117.md` | 827e8b9, f684a1a, 132f9d1, a919946, C-14 |
| 2026-12-26 | Delta ED-117 · R-ACC-13 y R-ACC-14 · corrección de evidencia C-14 | 299/299 unitarios y E2E HTTP+DB pendiente → 296/296 unitarios y 11/11 E2E focused (10 HTTP+PostgreSQL + 1 SQL de fronteras); seed 41/41 OK | Las revisiones ETAPA=D de C-11/C-12/C-13 corrigieron pruebas y seed; la aceptación versionada `backend/test/porteria-today.e2e-spec.ts` y `npm run db:seed:verify` actualizan las cifras y el límite anteriores. `db:drift` sin diferencias, build/lint/tsc sin errores; TC-MT-01 a 04 y TC-QR-01 a 08 siguen pendientes de confirmación QA | 040cef0, 79b814a, 391c3f4, C-14 |
| 2026-12-28 | §5 · Diagramas por incremento | Sin diagramas → tres diagramas Mermaid para ED-115, delta ED-116 y delta ED-117 | Clarificar emisión, contraste y consumo; ingreso y egreso; precache y dataset, sin cambiar requisitos ni duplicar reglas de dominio | — |

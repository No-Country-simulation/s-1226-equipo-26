---
estado: borrador
version: 0.3
fecha: 2026-12-21
alcance: UC-01 a UC-11 detallados (Sprint 1); UC-12 a UC-16 solo declarados
---

# Casos de uso

Formato: actor, precondición, flujo principal, excepciones, postcondición y trazabilidad. Cada UC detallado produce al menos un caso de prueba en `qa/test-cases/`.

## Índice

| UC | Nombre | Actor | Sprint |
| --- | --- | --- | --- |
| [UC-01](#uc-01--iniciar-sesión-y-entrar-a-la-superficie-del-rol) | Iniciar sesión y entrar a la superficie del rol | Todos | S1 |
| [UC-02](#uc-02--gestionar-edificios) | Gestionar edificios | Administración | S1 |
| [UC-03](#uc-03--gestionar-unidades) | Gestionar unidades | Administración | S1 |
| [UC-04](#uc-04--gestionar-personas) | Gestionar personas | Administración | S1 |
| [UC-05](#uc-05--gestionar-la-membresía-de-una-persona-en-una-unidad) | Gestionar la membresía de una persona en una unidad | Administración | S1 |
| [UC-06](#uc-06--gestionar-personal-y-turnos) | Gestionar personal y turnos | Administración | S1 |
| [UC-07](#uc-07--preautorizar-una-visita) | Preautorizar una visita | Residente | S1 |
| [UC-08](#uc-08--consultar-pases-y-mostrar-el-qr) | Consultar pases y mostrar el QR | Residente | S1 |
| [UC-09](#uc-09--validar-un-pase-y-registrar-el-ingreso) | Validar un pase y registrar el ingreso | Portería | S1 |
| [UC-10](#uc-10--registrar-el-egreso) | Registrar el egreso | Portería | S1 |
| [UC-11](#uc-11--consultar-el-panel-del-día) | Consultar el panel del día | Portería | S1 |
| UC-12 | Consultar la Ficha 360 y el timeline | Administración | S3 |
| UC-13 | Recibir y retirar un delivery | Portería, Residente | S2 |
| UC-14 | Consultar la disponibilidad de un espacio | Residente, Portería | S2 |
| UC-15 | Reservar un espacio común | Residente | S2 |
| UC-16 | Crear, asignar, comentar y resolver/reabrir un ticket | Residente, Portería (solo crear), Administración | S2 |

---

## UC-01 — Iniciar sesión y entrar a la superficie del rol

- **Actor:** administración, portería o residente.
- **Precondición:** la cuenta existe en Supabase Auth y la persona tiene una membresía o un turno activo.
- **Flujo principal:**
  1. El usuario ingresa correo y contraseña.
  2. Supabase Auth valida y emite el JWT con los claims `sub` y `email`.
  3. El backend resuelve rol y edificios del usuario a partir de `people`, `unit_memberships` y `staff`.
  4. El front redirige a la superficie del rol: `/admin`, `/porteria` o `/app`.
  5. Las consultas siguientes se filtran por el edificio resuelto en sesión.
- **Excepciones:**
  - Contraseña incorrecta: mensaje genérico, sin indicar si el correo existe. No se crea sesión.
  - Usuario sin rol en ningún edificio: sesión válida pero pantalla de "sin acceso asignado", sin datos.
  - Usuario con roles en varios edificios: se le pide elegir edificio activo; el rol se recalcula por edificio.
  - Token expirado en una petición: `401` y vuelta al login.
- **Postcondición:** sesión activa con rol y edificio resueltos; ningún dato fuera de esos edificios es accesible.
- **Trazabilidad:** RF-01, RF-02 · RN-01, RN-03 · ED-106, ED-113 · casos TC-AUTH-01 a TC-AUTH-05, TC-RBAC-01, TC-MT-01 a TC-MT-04.

## UC-02 — Gestionar edificios

- **Actor:** administración.
- **Precondición:** sesión con rol `admin` sobre la organización.
- **Flujo principal:**
  1. Administración abre el listado de edificios de su organización, paginado.
  2. Crea un edificio con nombre, dirección y torres.
  3. El sistema valida y guarda.
  4. Emite el evento de alta con actor y edificio.
- **Excepciones:**
  - Nombre duplicado en la organización: `409` con el motivo.
  - Datos incompletos: `400` con el campo afectado.
  - Intento de desactivar o eliminar un edificio:operación no permitida.
- **Postcondición:** el edificio existe, está disponible para asignar unidades y quedó registrado en `events`.
- **Trazabilidad:** RF-03, RF-13 · RN-01, RN-04 · ED-107, ED-114.

## UC-03 — Gestionar unidades

- **Actor:** administración.
- **Precondición:** el edificio existe y el usuario tiene rol sobre él.
- **Flujo principal:**
  1. Administración elige el edificio y abre el listado de unidades.
  2. Crea una unidad con torre y código.
  3. El sistema verifica que el código no se repita en el edificio y guarda.
  4. Emite el evento de alta con edificio y unidad.
- **Excepciones:**
  - Código repetido en el edificio: `409`.
  - Intento de borrar una unidad con historia: se rechaza y se ofrece desactivar.
- **Postcondición:** la unidad existe, activa, lista para recibir membresías y visitas.
- **Trazabilidad:** RF-04, RF-13 · RN-02, RN-04 · ED-107, ED-114 · casos TC-MT-01, TC-MT-02.

## UC-04 — Gestionar personas

- **Actor:** administración.
- **Precondición:** sesión con rol `admin`.
- **Flujo principal:**
  1. Administración busca por nombre y abre el listado paginado.
  2. Crea una persona con nombre y los datos de contacto que un RF exija.
  3. Opcionalmente la vincula a un usuario de Supabase Auth.
  4. Guarda y emite el evento.
- **Excepciones:**
  - Persona sin usuario: se guarda igual (RN-07); no puede operar la PWA.
  - Usuario de Auth ya vinculado a otra persona: `409`.
- **Postcondición:** la persona existe y puede recibir membresías.
- **Trazabilidad:** RF-05, RF-13 · RN-04, RN-07 · ED-107, ED-114.

## UC-05 — Gestionar la membresía de una persona en una unidad

- **Actor:** administración.
- **Precondición:** existen la persona y la unidad dentro
  del ámbito autorizado de la organización.
- **Flujo principal:**
  1. Administración abre la unidad y agrega una membresía.
  2. Elige la persona, el rol (propietario o inquilino) y la vigencia.
  3. El sistema valida que la persona no tenga otra membresía
     superpuesta en la misma unidad, independientemente del rol.
  4. Guarda la membresía y emite el evento de auditoría.
  5. Administración puede cerrar, reducir o extender su vigencia
     respetando las restricciones de superposición.
- **Excepciones:**
  - Solapamiento de membresías de la misma persona en la misma
    unidad, independientemente del rol: `409`.
  - Fecha de fin anterior o igual al inicio: `400`.
  - Cambio de propietario (venta): se cierra la vigencia anterior
    y se registra una nueva membresía, conservando el historial.
- **Postcondición:** la membresía queda registrada y concede
  acceso a la unidad únicamente mientras esté vigente y se
  cumplan las demás condiciones de autorización.
- **Trazabilidad:** RF-06, RF-13 · RN-05, RN-06 · ED-114.

## UC-06 — Gestionar personal y turnos

- **Actor:** administración.
- **Precondición:** el edificio existe.
- **Flujo principal:**
  1. Administración registra al integrante de portería y lo vincula a un usuario de Auth.
  2. Define sus turnos.
  3. El sistema lo habilita a validar accesos del edificio en su turno.
- **Excepciones:**
  - Personal sin usuario: no puede operar `/porteria`.
  - Turnos sin personal: `400`.
- **Postcondición:** el integrante puede registrar accesos y queda identificado como validador.
- **Trazabilidad:** RF-07 · RN-16 · ED-114 · caso TC-ACC-03.

## UC-07 — Preautorizar una visita

- **Actor:** residente con membresía vigente.
- **Precondición:** sesión con rol `residente` sobre una unidad.
- **Flujo principal:**
  1. El residente abre "Autorizar visita".
  2. Completa nombre del visitante, motivo y ventana; si es recurrente, una lista de fechas (cada una con su ventana); en ambos casos puede acotar la ventana del pase dentro de la ventana de la visita.
  3. El sistema valida y crea una visita independiente sobre su unidad por cada fecha configurada.
  4. El sistema emite el pase QR firmado correspondiente a cada visita y fecha.
  5. El residente ve los pases en su listado y puede compartirlos.
- **Excepciones:**
  - Fecha igual o pasada: `400`.
  - Sin motivo: `400` (RN-09).
  - Recurrencia con más fechas que el máximo permitido por solicitud: se rechaza con el límite en el mensaje.
  - Ventana del pase fuera de la ventana de la visita o invertida: se rechaza con el campo afectado; no se recorta.
  - Membresía vencida: no puede crear visitas sobre esa unidad.
- **Postcondición:** existen las visitas y sus pases están disponibles para portería; cada fecha tiene un ciclo de vida independiente (RN-10).
- **Trazabilidad:** RF-08, RF-09, RF-13 · RN-06, RN-09, RN-10 · ED-108 · casos TC-ACC-01, TC-ACC-02.

## UC-08 — Consultar pases y mostrar el QR

- **Actor:** residente.
- **Precondición:** existe al menos un pase de una visita creada por el residente sobre su unidad.
- **Flujo principal:**
  1. El residente abre "Mis pases".
  2. Ve solo los pases de las visitas que él creó, con estado: vigente, usado, vencido; los de otro residente de la misma unidad no son accesibles.
  3. Abre uno y la PWA muestra el mismo QR y código manual emitidos, con el nombre del visitante y la vigencia visible.
- **Excepciones:**
  - Sin visitas: estado vacío diseñado, no una pantalla en blanco.
  - Intentar abrir un pase o una visita creada por otro residente: `404`, sin datos.
  - Pase usado o vencido: se muestra el estado y no se permite compartirlo como vigente.
- **Postcondición:** ninguna escritura; el pase no se consume por mostrarse.
- **Trazabilidad:** RF-09 · RN-12 · ED-104, ED-108 · caso TC-ACC-01.

## UC-09 — Validar un pase y registrar el ingreso

- **Actor:** portería.
- **Precondición:** sesión de portería en turno sobre el edificio; el visitante presenta el pase.
- **Flujo principal:**
  1. Portería abre el escáner y lee el QR (o ingresa el código manual si la cámara falla).
  2. El backend verifica la firma, la ventana y el estado del pase, y contrasta el edificio y la unidad declarados con el pase y el turno vigente; nunca confía en lo declarado (RN-03, RN-13, RN-16).
  3. Si es válido, el backend consume el pase de forma atómica y crea el registro de ingreso con quién lo validó.
  4. Emite el evento de ingreso con edificio, unidad, visitante y actor.
  5. La tablet confirma en pantalla en tres toques o menos.
- **Excepciones:**
  - QR manipulado: firma inválida, rechazo con motivo.
  - QR vencido: rechazo con la fecha de vencimiento visible.
  - QR ya usado: rechazo indicando quién y cuándo lo usó.
  - Pase de otra unidad u otro edificio: rechazo (RN-13).
  - Dos escaneos simultáneos: exactamente uno gana (RNF-04).
  - Sin red: se bloquea el registro, no se inventa uno local (el modo offline está condicionado a la decisión del opcional `ED-405`).
- **Postcondición:** existe un acceso abierto con hora de ingreso y validador; el pase queda usado.
- **Trazabilidad:** RF-10, RF-13 · RN-11 a RN-17 · ED-109, ED-115, ED-116 · casos TC-ACC-03, TC-QR-01 a TC-QR-03.

## UC-10 — Registrar el egreso

- **Actor:** portería.
- **Precondición:** existe un acceso abierto para esa visita.
- **Flujo principal:**
  1. Portería busca a la persona dentro del edificio y selecciona su ingreso abierto.
  2. Confirma la salida de ese ingreso.
  3. El sistema cierra el acceso, guarda la hora de egreso y emite el evento.
- **Límite S1:** el egreso se inicia desde el ingreso abierto seleccionado; escanear el pase para registrar la salida queda fuera de S1.
- **Excepciones:**
  - Sin acceso abierto o con un ID que no identifica una entrada abierta accesible: `409` genérico idéntico, sin revelar existencia ni motivo.
  - Intento de un segundo egreso del mismo acceso: rechazado con el mismo `409` genérico.
- **Postcondición:** el acceso queda cerrado y la persona deja de figurar como "dentro del edificio".
- **Trazabilidad:** RF-11, RF-13 · RN-17 · ED-116 · caso TC-ACC-04.

## UC-11 — Consultar el panel del día

- **Actor:** portería.
- **Precondición:** sesión de portería sobre el edificio.
- **Flujo principal:**
  1. La tablet abre el panel con las visitas del día y las personas dentro.
  2. El panel se suscribe a los cambios por Supabase Realtime.
  3. Cuando otra tablet registra un acceso, el panel se actualiza sin recargar.
- **Excepciones:**
  - Corte de Realtime: el panel sigue mostrando el último estado y avisa que no está en vivo.
  - Arranque en frío de la tablet: usa el endpoint de precache para pintar de inmediato (RF-20).
- **Postcondición:** ninguna escritura.
- **Trazabilidad:** RF-12, RF-20 · RNF-10 · ED-110, ED-117 · caso TC-ACC-05.

---

## Casos de uso declarados (sin detallar todavía)

Se detallan al inicio del sprint que los implementa. Declararlos ahora fija el alcance y evita que cada uno los imagine distinto.

| UC | Nombre | Actor | Requisitos que lo rigen |
| --- | --- | --- | --- |
| UC-12 | Consultar la Ficha 360 y el timeline de un edificio, unidad o persona, con búsqueda y export | Administración | RF-14, RF-19, RN-22 · ED-304, ED-309, ED-302, ED-305 |
| UC-13 | Recibir un delivery en portería y retirarlo en la unidad | Portería, Residente | RF-15, RF-22, RN-23 · ED-204, ED-205, ED-209 |
| UC-14 | Consultar la disponibilidad de un espacio común por slots | Residente, Portería | RF-16, RN-24 · ED-206, ED-210 |
| UC-15 | Crear y cancelar una reserva respetando las reglas del espacio | Residente | RF-17, RF-22, RN-24, RN-25 · ED-208, ED-211, ED-214 |
| UC-16 | Crear un ticket (unidad o área común), asignarlo, comentarlo y seguirlo hasta resolución/reapertura | Residente, Portería (solo crear), Administración | RF-18, RF-22, RN-26 a RN-29 · ED-207, ED-212, ED-215, ED-217 |

## Por qué no hay UC de auditoría ni de notificaciones

La auditoría es un efecto de los demás casos de uso (RN-18), no una acción del usuario: se documenta en `02-dominio/04-estados.md`. Las notificaciones son opcionales y no están decididas; si se activan, se agrega el UC correspondiente y no antes.

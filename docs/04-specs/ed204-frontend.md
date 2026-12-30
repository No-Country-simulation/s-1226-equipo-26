# ED-204 — Entregas en portería

La pantalla está en `/porteria/deliveries`, accesible con el enlace «Entregas»
de la cabecera de portería. `/porteria` se reserva para accesos/QR (ED-109).
Integra el [contrato ED-209](deliveries-api.md), incorporado a `dev` por el PR #94.

## Comportamiento

- Listado paginado de pendientes y retirados hoy (`picked_up_today`). La búsqueda
  filtra la página visible; no busca páginas que todavía no se han consultado.
- Crear exige edificio y permite `unitId: null`. Solo se ofrecen unidades activas
  de ese edificio; se recorren todas las páginas de Core.
- La foto se adjunta **después** de crear, usando `photo`. Se aceptan JPEG, PNG
  o WebP de hasta 5 MiB. Si falla, «Reintentar foto» conserva el ID y archivo
  de la entrega, sin repetir su creación. «Continuar sin foto» descarta el archivo
  pendiente. Este reintento se conserva durante la sesión de esta pantalla.
- Si la creación responde con un fallo de red o del servidor, se pide cerrar
  el formulario, actualizar la bandeja y comprobar si existe la entrega antes
  de habilitar otro registro. Las escrituras no se reintentan automáticamente.
- Sin unidad, la tarjeta ofrece «Asignar unidad». Notificar y retirar se habilitan
  cuando la entrega tiene unidad. La notificación es in-app.
- El retiro empieza desde la tarjeta elegida, con una confirmación que identifica
  paquete, unidad y persona. Se eliminó el atajo que elegía `items[0]`.
- Las personas se consultan en `pickup-eligible`. No se envían nombres libres.
  Código: JSON `{ method: 'code', personId, code }` de seis dígitos conservando ceros.
  Firma: un solo multipart con `method`, `personId`, `signature` al mismo endpoint.
- Las respuestas 400/409 conservan el formulario y muestran el error. El 429
  explica la espera de 15 minutos. Las personas sin cuenta utilizan firma.
- «Ver adjuntos» consulta metadatos y solicita URL privada al abrir cada imagen.
  La URL se mantiene en memoria, se oculta al vencer y se renueva explícitamente.
- Los diálogos usan `<dialog>` para contener/restaurar el foco. Se bloquean
  envíos duplicados, cierre y cambio de edificio durante escrituras; al cambiar
  de edificio se descartan los formularios, selección, búsqueda y datos anteriores.

## Preparar una prueba real en Compose

Con Docker Desktop abierto, desde la raíz de **esta rama**:

```powershell
npm ci
npm --prefix backend ci
npx supabase start
docker compose build api
docker compose run --rm --no-deps api npm run db:deploy
npm run setup:local
```

Antes de levantar la API, comprueba `backend/.env`: ED-209 necesita
`DELIVERY_CODE_SECRET`, un secreto de 32 bytes expresado en 64 caracteres
hexadecimales. El setup actual no lo genera. Conserva el valor existente si ya
está configurado; para una instalación nueva puedes generar uno con Node:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Copia el resultado en `DELIVERY_CODE_SECRET` de `backend/.env` y no lo publiques.
`SUPABASE_PUBLIC_URL` debe ser accesible desde el navegador (en PC local,
`http://127.0.0.1:54321`). Luego:

```powershell
npm run up
docker compose exec api node scripts/provision-deliveries-storage.mjs
```

El último comando comprueba/provisiona el bucket privado `deliveries`.
Si necesitas renovar los datos demo y los turnos, ejecuta `npm run seed`
**antes** de empezar QA; no lo ejecutes entre crear una entrega y retirarla.
`setup:local` y `seed` no sustituyen `db:deploy`. No se requiere resetear la base.

Abre `http://localhost:3000/porteria/deliveries` con portería y turno vigente.
Para probar el código, el residente autorizado puede consultarlo mediante
`GET /deliveries/:id/pickup-code`; portería no obtiene ese código en sus listados.
Usa entregas distintas para probar los dos métodos de retiro.

## Validación

La suite `qa/e2e/tests/porteria-deliveries.spec.ts` usa Auth y API simuladas
y se ejecuta en escritorio, tablet y móvil mediante el CI existente. Comprueba
los cuerpos HTTP, selección correcta, foto fallida/reintento, asignación,
filtros, elegibilidad, errores y renovación de adjuntos. Las capturas quedan
adjuntas al reporte Playwright. No certifica RLS, Storage real ni dispositivos físicos.

Con Docker y Supabase locales activos se ejecutaron además:

- `npm run test:e2e -- test/deliveries-write.e2e-spec.ts`: **76/76** correctas,
  con una base desechable creada y eliminada por la suite. El Storage de estas
  pruebas HTTP está simulado.
- `npm run test:storage`: **1/1** correcta contra el servicio real, incluyendo
  carga, protección, descarga y eliminación de la imagen de prueba.
- Provisionamiento y comprobación del bucket privado `deliveries`.

Estas verificaciones prueban escritura HTTP y Storage por separado.

Con una web ya levantada, puede ejecutarse desde la raíz:

```powershell
npm --prefix qa/e2e ci
npm --prefix qa/e2e exec -- playwright install chromium
npm --prefix qa/e2e test -- porteria-deliveries.spec.ts
```

Pendiente para cerrar ED-204: validar con QA el ciclo real en Compose (creación,
foto, asignación, aviso al residente, retiro por código y firma, consulta de
adjuntos) y verificar captura/firma en tablet. El PR se mantiene en borrador
hasta completar esa integración real. Docker Desktop no estaba disponible
en la primera revisión; las pruebas locales indicadas se ejecutaron después
de que se habilitara.

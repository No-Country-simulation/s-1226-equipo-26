---
estado: borrador
version: 0.1
fecha: 2026-12-12
nota: las métricas son propuestas y requieren validación del equipo antes de usarse como criterio de aceptación
---

# Requerimientos no funcionales

Cada RNF lleva una **métrica verificable**. Sin métrica no es un RNF, es un deseo. Las cifras marcadas son propuestas: el equipo las confirma o las corrige antes de convertirlas en caso de prueba.

## Seguridad y aislamiento

| ID | Requerimiento | Métrica | ED |
| --- | --- | --- | --- |
| RNF-01 | Todo endpoint exige token válido salvo `/health` y el login | 100 % de las rutas privadas responden `401` sin token. Caso: TC-AUTH-05 | ED-113 |
| RNF-02 | Aislamiento multi-tenant en lectura y escritura | 0 registros de otro edificio en cualquier respuesta. Cubierto por TC-MT-01 a TC-MT-04 | ED-119, ED-411 |
| RNF-03 | El pase QR resiste vencimiento, reutilización y manipulación | QR vencido, reutilizado, alterado o de otra unidad se rechaza en menos de 1 s con motivo legible. Casos: TC-QR-01 a TC-QR-03 | ED-115, ED-120 |
| RNF-04 | El consumo del pase es atómico | Dos escaneos simultáneos del mismo pase producen exactamente un ingreso (`used_at` escrito una vez) | ED-115 |
| RNF-05 | RLS activa en toda tabla con datos de tenant | Ninguna tabla con `building_id` u `organization_id` queda sin política; verificado en la migración | ED-112, ED-113 |
| RNF-06 | Rate limit en la validación de QR | Un mismo origen no supera N intentos por minuto; el exceso responde `429` (N a definir en `ED-406`) | ED-406 |

## Rendimiento

| ID | Requerimiento | Métrica | ED |
| --- | --- | --- | --- |
| RNF-07 | Check-in en portería rápido de punta a punta | p95 ≤ 800 ms desde el escaneo hasta la confirmación en pantalla, con 60 unidades y 30 días de historial sembrados | ED-109, ED-403 |
| RNF-08 | Listados paginados | p95 ≤ 500 ms por página en ABM de unidades, personas y visitas | ED-107, ED-403 |
| RNF-09 | Ficha 360 en una sola consulta | p95 ≤ 1,5 s para el primer bloque con timeline paginado | ED-309, ED-403 |
| RNF-10 | Panel de portería en vivo | Una entrada registrada en otra tablet aparece en menos de 2 s sin recargar | ED-110 |

## Usabilidad y accesibilidad

| ID | Requerimiento | Métrica | ED |
| --- | --- | --- | --- |
| RNF-11 | Check-in en tres toques o menos | Un ingreso completo desde el escaneo: ≤ 3 interacciones | ED-109 |
| RNF-12 | Operable en la tablet de portería | Objetivos táctiles ≥ 44×44 px, contraste ≥ 4,5:1, legible a 1 m | ED-101, ED-401 |
| RNF-13 | Fallback sin cámara | Si el escaneo falla, el ingreso se completa por código manual en ≤ 3 toques más | ED-109, ED-120 |
| RNF-14 | Residente instalable | La PWA de `/resident` se instala y abre sin barra de navegador en Android e iOS | ED-105 |
| RNF-15 | Accesibilidad | Las tres superficies cumplen WCAG 2.1 AA en navegación por teclado, foco visible y contraste | ED-401 |
| RNF-16 | Idioma de la interfaz | 100 % de los textos visibles en español, sin claves de traducción crudas ni placeholders | ED-401 |

## Operación y mantenibilidad

| ID | Requerimiento | Métrica | ED |
| --- | --- | --- | --- |
| RNF-17 | Entorno local reproducible | `npm run up` (Supabase CLI + Compose) deja Supabase, API y web saludables; `/health` responde `{"status":"ok","database":"up"}` en menos de 60 s | ED-111, ED-122 |
| RNF-18 | Paridad local/deploy | El mismo esquema y las mismas migraciones corren en el entorno local (Supabase CLI) y en Supabase cloud sin pasos manuales | ED-408 |
| RNF-19 | Validación de entrada en todas las fronteras | 100 % de los endpoints validan el cuerpo con DTO; una entrada inválida responde `400` con el campo afectado | ED-406 |
| RNF-20 | Errores observables | Todo `5xx` deja traza con identificador de petición; los errores no se silencian ni se devuelven como `200` | ED-406, ED-408 |
| RNF-21 | Reglas críticas con prueba automatizada | Hay test unitario para consumo de pase QR, reglas de reserva, transiciones de estado de ticket y aislamiento por rol | ED-410 |
| RNF-22 | Lint y formato limpios | `npm run lint` sin errores en backend y frontend | ED-111, ED-105 |

## Privacidad y datos

| ID | Requerimiento | Métrica | ED |
| --- | --- | --- | --- |
| RNF-23 | Minimización de datos personales | Se guarda solo lo necesario para operar; sin documento, teléfono ni dirección si no hay un RF que los use | ED-409 |
| RNF-24 | Retención de fotos de deliveries | Política escrita con plazo definido y borrado ejecutable | ED-409 |
| RNF-25 | Sin datos personales en logs | Ningún log de aplicación contiene nombre completo, documento ni teléfono | ED-409 |
| RNF-26 | Datos de demo ficticios | El seed no usa datos de personas reales; es reproducible desde cero | ED-404 |

## Cómo se verifica

Los RNF de seguridad y aislamiento se prueban en `qa/` (Postman + Playwright) y en la revisión de migraciones. Los de rendimiento se miden sobre el entorno Compose con el seed de 60 unidades. Los de usabilidad se verifican en la tablet real de portería: no se certifican por inspección de código.

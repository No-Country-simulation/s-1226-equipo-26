# Acta del Gate G1: cierre del Sprint 1

**Proyecto:** Ediflow · **Equipo:** S-1226-equipo-26
**Estado:** BORRADOR (pendiente ítem 7 y firmas)
**Fecha de verificación:** 2026-12-29 · **Entorno:** local con Docker, rama `dev`, `npm run seed`
**Issue:** #32 (ED-121)

## Resultado

**9 de 11 ítems verificados con evidencia.** Se propone firmar con 1 excepción registrada (ítem 7), según las notas técnicas de ED-121.

## Checklist

| #   | Ítem                                                 | Estado       | Evidencia                                                                                              |
| --- | ---------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------ |
| 1   | Alcance v1 firmado con opcionales decididos          | ✅           | Tabla de decisiones de PM en #28 (ALC-1: ningún opcional en v1)                                        |
| 2   | ERD firmado y `events` append-only                   | ✅           | ED-112 (#22), PR #35                                                                                   |
| 3   | Scaffold web + API con `/health`                     | ✅           | `/health` → `{"status":"ok","database":"up"}`                                                          |
| 4   | Login y navegación de los 3 roles                    | ✅           | ED-106 en #15. TC-AUTH-03 "solo su unidad" se completa con ED-108                                      |
| 5   | TC-MT-01 a 04 aprobados                              | ✅           | Smoke 6/6 en `dev` (#24), PR #79, ED-119 cerrada                                                       |
| 6   | TC-QR-01 a 06 aprobados                              | ✅           | TC-QR-01 a 08: 8/8 en `dev` (#31), PR #95                                                              |
| 7   | Flujo residente → QR → check-in/out de punta a punta | ⚠️ Excepción | API verificada (#26, #31). Falta verificarlo desde la pantalla: depende de ED-108 (#17) y ED-109 (#18) |
| 8   | Eventos de entrada/salida con quién validó           | ✅           | `checked_in`/`checked_out` en `events` con actor y `staff_id` (#26)                                    |
| 9   | Cero bugs Críticos/Altos abiertos                    | ✅           | Bugs #61 y #80 corregidos, re-testeados y cerrados                                                     |
| 10  | `docker compose up` levanta con seed de A y B        | ✅           | `npm run up` + `npm run seed`: Torre Andes (60 unidades), Edificio B y C (otra org), turnos renovados  |
| 11  | Acta con excepciones                                 | ✅           | Este documento                                                                                         |

## Excepciones

| Ítem | Qué falta                                                                                          | Motivo                                                                   | Dueño                    | Fecha compromiso                           |
| ---- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------ | ------------------------------------------ |
| 7    | TC-ACC-03/04 y flujo completo desde la UI (residente crea el pase, portería escanea, check-in/out) | Las pantallas ED-108 y ED-109 no estaban terminadas al cierre del sprint | Por confirmar (Frontend) | Por confirmar (antes de la demo del 05/01) |

## Observaciones abiertas (no bloquean)

1. **REG-4:** `POST /visits` no pide el documento del visitante, y la decisión de PM lo define como obligatorio (#28, #31).
2. **TC-QR-04:** el rechazo por otro edificio es un 403 genérico, sin motivo legible para portería (#31).
3. **Unidades duplicadas:** Torre Andes tiene 2 unidades con código "301", una por torre. Pendiente de definir RN-02.
4. **Setup local:** `QR_SECRET` y `SEED_DEMO_PASSWORD` no están en `backend/.env.example` (#27).
5. **Re-seed:** borra filas de `access_events` de los pases de demo, pero sus eventos quedan en `events` (#26). Solo afecta la base local.

## Firmas

| Rol | Nombre          | Fecha | Firma     |
| --- | --------------- | ----- | --------- |
| PM  | Mauro           |       | Pendiente |
| QA  | Alexander Calle |       | Pendiente |

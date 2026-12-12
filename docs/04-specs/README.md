---
estado: borrador
version: 0.1
fecha: 2026-12-12
---

# Specs — especificación viva por área

Una spec declara el comportamiento observable de un área y **cómo se comprueba**. No es un ticket ni una bitácora: sobrevive al ciclo que la implementa.

## 1. Qué es y qué no

| Una spec es | Una spec no es |
| --- | --- |
| Criterios de aceptación testeables | Una lista de tareas |
| Viva: se edita cuando cambia el requisito | Un documento que se archiva al terminar |
| El origen de los `R-<ÁREA>-<nn>` | Un lugar para pegar código, tests o diagramas |
| El único sitio donde viven los criterios de aceptación | Una copia de `docs/01-requerimientos/` |

**Ubicación:** `docs/04-specs/<área>.md`, versionada. **Una por área, nunca una por petición.** Si un requisito cambia, se edita su spec; no se abre otra.

## 2. Áreas

| Área | Archivo | Prefijo | Requisitos de origen | Sprint |
| --- | --- | --- | --- | --- |
| Core | `core.md` | `R-CORE-nn` | RF-01 a RF-07 | S1 |
| Accesos | `access.md` | `R-ACC-nn` | RF-08 a RF-13, RF-20 | S1 |
| Auditoría | `audit.md` | `R-AUD-nn` | RF-13, RF-21 | S1 (transversal) |
| Deliveries | `deliveries.md` | `R-DEL-nn` | RF-15, RF-22 | S2 |
| Espacios y reservas | `spaces.md` | `R-SPA-nn` | RF-16, RF-17, RF-22 | S2 |
| Tickets | `tickets.md` | `R-TIC-nn` | RF-18, RF-22 | S2 |
| Ficha 360 | `ficha-360.md` | `R-F360-nn` | RF-14, RF-19 | S3 |

Las áreas son los mismos contextos de `02-dominio/01-contexto-alcance.md` §2, para que una spec se corresponda con un módulo y no con un reparto arbitrario del trabajo.

**Los RNF no tienen spec propia.** Un RNF con métrica es testeable, así que se implementa como un `R-*` del área que lo sufre, citando el `RNF-xx`: el aislamiento (RNF-02) aparece en `core.md` y en `access.md`, no en un archivo de RNF.

**Qué se crea y cuándo:** nada hasta que su área arranque. Una spec vacía es una promesa. La primera es la del Gate G1.

## 3. Contenido mínimo de una spec

1. **Identidad:** área, requisitos que toca, rama y HEAD de referencia.
2. **Comportamiento actual**, verificado contra el código con `archivo:línea`, o `SIN VERIFICAR` en lo que no se comprobó. Sin esto no se sabe si el requisito es un cambio o algo ya hecho.
3. **Requisitos**, uno por bloque, con ID estable que no cambia nunca:
   - `Origen:` el `RF-xx` que implementa y, si lo restringen, el `RN-xx` y el `RNF-xx`. **Obligatorio.**
   - `Comportamiento:` una frase observable, sin implementación.
   - `Criterios de aceptación:` casos concretos, bordes incluidos.
   - `Estado:` `vigente` · `implementado · fecha · rama@SHA` · `obsoleto (motivo)`.
4. **Fuera de alcance:** lo que el área no cubre, y lo que hay que respetar sin tocar.
5. **Historial de cambios**, append-only: fecha, requisito, antes → después, motivo, commit.

Campos opcionales que algunas herramientas piden — modo de trabajo, convención de pruebas — se agregan si hacen falta; nunca se quitan los cinco bloques de arriba.

## 4. Ejemplo ilustrativo (no es un requisito acordado)

```markdown
### R-ACC-02 · un pase se consume una sola vez

- **Origen:** RF-10 · RN-11 · RNF-04 → `docs/01-requerimientos/04-rf.md`
- **Comportamiento:** el segundo escaneo de un pase válido se rechaza con el motivo y con quién y cuándo lo usó primero.
- **Criterios de aceptación:** dos escaneos simultáneos del mismo pase producen exactamente un ingreso; el escaneo posterior responde `409` con hora y validador del primer uso; un pase de otra unidad se rechaza aunque la firma sea válida.
- **Estado:** vigente
```

Se ve la forma, no el contenido: lo que se acepte de verdad lo fija el `RF-xx` aprobado, no este ejemplo.

## 5. Reglas

- **Un `R-*` sin origen se devuelve.** La spec traduce a criterio testeable; no inventa negocio ni rellena huecos del backlog.
- **La spec enlaza, no describe:** cita `02-dominio/` (entidades, estados, RLS) y `03-arquitectura/` (ADR). No copia tablas ni diagramas.
- **Los criterios de aceptación existen solo acá.** Si aparecen en `01-requerimientos/`, uno de los dos documentos miente.
- **Un cambio de requisito se edita en los dos sitios en el mismo acto:** el `RF-xx` y la spec. El historial de la spec es append-only.
- **Aprobación antes de implementar:** la spec se aprueba antes de escribir código. Sin aprobación no hay ciclo, y una spec que contradice su `RF-xx` se corrige antes, no durante.

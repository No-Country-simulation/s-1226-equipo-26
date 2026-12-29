---
estado: borrador
version: 0.2
fecha: 2026-12-16
---

# Arquitectura

Carpeta vacía a propósito. Aquí va **solo lo que describe cómo está construido el sistema**, no lo que el sistema debe hacer ni qué significa cada cosa del dominio.

## 1. Qué va acá y qué no

| Va acá | No va acá (ya tiene dueño) |
| --- | --- |
| Cómo se organiza el código y por qué | Qué debe hacer el sistema → `01-requerimientos/04-rf.md` |
| Cómo se habla entre módulos y con el exterior | Cuánto tarda o cuánto resiste → `01-requerimientos/05-rnf.md` |
| Cómo se despliega y qué entornos hay | Entidades, atributos e invariantes → `02-dominio/02-entidades.md` |
| Decisiones técnicas con sus alternativas descartadas | Esquema de tablas → `02-dominio/03-modelo-datos.md` |
| Riesgos técnicos y deuda asumida | Vocabulario del dominio → `02-dominio/01-contexto-alcance.md` §3 |
| Flujos de ejecución de un caso real | Cómo se prueba → `qa/` |
| Reglas que valen para **todos** los módulos: contratos entre módulos, dependencias permitidas, capas de la solución | Cómo se construye **una** feature y dónde vive **su** regla de negocio → `04-specs/<área>/plan.md` |

**Regla de admisión:** un archivo de esta carpeta se escribe cuando el código que describe ya está en `dev` o está por entrar en el sprint en curso. Documentar arquitectura futura produce diagramas que nadie puede contrastar y que envejecen en una semana.

### Relación con `04-specs/<área>/plan.md`

Son dos documentos distintos y no se copian:

| | Esta carpeta | `04-specs/<área>/plan.md` |
| --- | --- | --- |
| Alcance | Toda la solución | Una feature concreta |
| Responde | Cómo está organizado el sistema | Cómo se construye esta feature |
| Se escribe | Cuando el código existe | Antes de implementar |
| Ejemplo | «los módulos de Nest se comunican por servicios, no por acceso directo a repositorios ajenos» | «la regla de expiración vive en `src/access/domain/reserva.ts`» |

Si algo de un `plan.md` termina valiendo para todo el sistema, se promueve aquí y el plan lo cita. Al revés no: esta carpeta no baja al detalle de una feature.

## 2. Archivos previstos

El número es la sección de arc42 que cubren, para no tener que traducir nada.

| Archivo | Responde | Cuándo escribirlo | Dueño |
| --- | --- | --- | --- |
| `04-estrategia-solucion.md` | Qué forma tiene la solución y qué se descartó | Sprint 1, junto con el primer módulo | Backend |
| `05-building-blocks.md` | Qué módulos existen **en toda la solución**, qué expone cada uno y qué puede importar | Cuando los módulos de S1 estén creados | Backend |
| `06-runtime-view.md` | Cómo colaboran los módulos en el flujo de acceso con QR y en la Ficha 360 | Cuando el flujo funcione de punta a punta | Backend |
| `07-despliegue.md` | Entornos, Compose local, Vercel + Railway + Supabase, migraciones | Sprint 4 (`ED-408`) | Backend |
| `08-conceptos-transversales.md` | Auth, tenancy, auditoría, errores, validación compartida, Storage | Al cerrar Sprint 1 | Backend |
| `09-decisiones-adr.md` | Las decisiones con alternativas y consecuencias | Ver §3 | Backend |
| `11-riesgos-deuda.md` | Riesgos técnicos vivos y atajos asumidos | Al cierre de cada sprint | Backend |
| `12-glosario.md` | **No se crea.** El glosario vive en `02-dominio/01-contexto-alcance.md` §3 | — | — |

Si un archivo de esta tabla no se va a escribir, se borra la fila. Una tabla de pendientes que nunca se actualiza es peor que no tenerla.

## 3. Principios que esta carpeta debe respetar

No hay un documento aparte de "constitución". Los principios del proyecto son los verificables `P-01` a `P-06` de `docs/README.md` §2.1 y los ADR aceptados de `09-decisiones-adr.md`. Un `plan.md` de área los recorre antes de implementar; un cambio de arquitectura que los contradiga exige primero un ADR, no un archivo nuevo.

## 4. Decisiones que hay que registrar (ADR)

Un ADR tiene cinco secciones y no más: **contexto, decisión, alternativas consideradas, consecuencias, estado**. Nada de historia ni de narrar el debate.

| ADR | Tema | Estado hoy |
| --- | --- | --- |
| ADR-001 | Arquitectura modular por capas | **No redactado y no confirmado.** `backend/README.md` documenta módulos planos de Nest (`controller` / `service` / `dto`) sin capa de dominio. Si se impone el modelo de cuatro capas, hay que mover lo scaffoldeado. Propuesta: no escribirlo hasta que la lógica de dominio duela de verdad |
| ADR-002 | Prisma como único dueño del esquema y RLS como SQL en migraciones | De hecho ya aplicado en el repo, falta escribirlo |
| ADR-003 | Tenancy: `organization_id` en la raíz y llegada por `building_id`, sin repetir el tenant en tablas operativas | Propuesto en `02-dominio/03-modelo-datos.md` §3.1 |
| ADR-004 | Pase QR: guardar `token_hash` y `nonce`, nunca el token en claro | Propuesto en `02-dominio/03-modelo-datos.md` §3.3 |
| ADR-005 | `events` append-only por trigger en base, porque la API usa un rol que se saltea los permisos | Propuesto en `02-dominio/03-modelo-datos.md` §3.5 |
| ADR-006 | El rol y el edificio se resuelven en el servidor; el JWT solo prueba identidad | Propuesto en `02-dominio/05-rls-permisos.md` §1. Contradice el claim `org_id` pedido en `ED-113` |

Los ADR 003 a 006 están propuestos en un documento de dominio, que no es su lugar. Cuando se confirmen, se promueven a ADR en `09-decisiones-adr.md` y el documento de dominio queda citándolos.

## 5. Formato de un ADR

```markdown
## ADR-002 — Prisma es el dueño del esquema; RLS se escribe como SQL en la migración

**Estado:** aceptado (Sprint 1)

**Contexto:** hay dos sistemas capaces de crear tablas (Prisma y supabase/migrations) y RLS no se declara en el schema de Prisma.

**Decisión:** las tablas se crean solo con migraciones de Prisma. Las políticas RLS se agregan como SQL dentro de una migración con `--create-only`.

**Alternativas:** (1) migraciones de Supabase como fuente, con Prisma introspeccionando; (2) SQL a mano y Prisma sin migraciones. Se descartan porque el equipo ya opera con `npm run db:migrate` y dos fuentes de esquema se pisan.

**Consecuencias:** `npm run db:migrate` es el único comando que cambia la base; `npx supabase db reset` obliga a reaplicar migraciones; el usuario de la API se saltea RLS, así que el aislamiento también se hace en código.
```

# QA — Ediflow

Carpeta de aseguramiento de calidad del equipo S-1226-26.

## Estructura

| Carpeta                 | Contenido                                                         |
| ----------------------- | ----------------------------------------------------------------- |
| `docs/`                 | Plan de pruebas (ED-118) y documentos de QA                       |
| `test-cases/`           | Casos de prueba manuales por sprint (CSV)                         |
| `postman/`              | Colecciones de Postman para probar la API                         |
| `postman/environments/` | Variables de entorno (local, staging). Sin contraseñas reales     |
| `e2e/`                  | Pruebas automatizadas E2E con Playwright (desde Sprint 1, ED-123) |

## Cómo correr las pruebas

Requisito: el entorno levantado desde la raíz del repo con `npm run up` (ver el README principal). Web en http://localhost:3000 y API en http://localhost:3001.

```bash
cd qa/e2e
npm install                        # solo la primera vez
npx playwright install chromium    # solo la primera vez (descarga el navegador)
npm test                           # E2E con Playwright contra la web
npm run report                     # abre el reporte HTML de Playwright
npm run api                        # colección Postman contra la API (entorno compose)
```

| Comando       | Qué prueba                                     | Reporte que genera                                     |
| ------------- | ---------------------------------------------- | ------------------------------------------------------ |
| `npm test`    | Web, con Playwright en desktop, tablet y mobil | `playwright-report/` (HTML) y `test-results/junit.xml` |
| `npm run api` | API, con Newman y la colección de Postman      | `test-results/postman-junit.xml`                       |

- Para probar otra web: `WEB_URL=https://... npm test`.
- Los reportes se generan en cada ejecución y no se versionan (están en `.gitignore`).

## Cómo se reportan los bugs

Los bugs se registran como **Issues** en el GitHub Project del equipo, con la plantilla "Reporte de bug":

- Título: `[Bug] T001 descripción corta` (número correlativo).
- Etiquetas: `bug` + área (`Backend` o `Frontend`) + sprint (`Sprint 1`, `Sprint 2`, …). La severidad se indica en el cuerpo del issue.
- Proyecto: Ediflow Backlog, con Status **Testing**. Nunca dejarlo en la columna del área (regla acordada con PM).
- Enlazado a la historia y al caso de prueba que afecta (ej.: "Relacionado con #12", `TC-AUTH-07`).
- Evidencia (capturas o PDF) **sin tokens, contraseñas ni claves**.
- El dev corrige en una rama `fix/ED-xx-...` con PR a `dev`. QA re-testea y aprueba por comportamiento; la revisión de código y el merge son del Tech Lead.
- Cuando el fix está en `dev`, QA cierra el issue con **Close with comment** (resumen del re-test) y lo mueve a **Done**.

Severidades: **Crítica** (fuga de datos o bloquea un flujo de la demo), **Alta** (función principal falla sin alternativa), **Media** (falla con alternativa), **Baja** (visual o texto).

## Flujo de testing

In progress → In review (Tech Lead) → **Testing (QA)** → Done

1. Cuando el PR se aprueba, la tarea pasa a **Testing**.
2. QA la prueba según sus criterios de aceptación.
3. Si pasa, QA la mueve a **Done** con la evidencia en un comentario.
4. Si falla, la tarea **se queda en Testing** con la etiqueta `bug`, y QA crea el Issue `[Bug] T00X` con la plantilla, enlazado a la tarea.
5. Cuando el dev corrige, QA vuelve a probar (re-test). Si pasa, cierra el Issue del bug, quita la etiqueta `bug` y mueve la tarea a Done.

## Gates

Al cierre de cada sprint QA verifica el gate correspondiente (G0 a G4). El checklist del Gate G1 está en `docs/plan-de-pruebas-v1.pdf`.

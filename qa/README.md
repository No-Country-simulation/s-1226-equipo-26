# QA — Ediflow

Carpeta de aseguramiento de calidad del equipo S-1226-26.

## Estructura

| Carpeta | Contenido |
| --- | --- |
| `docs/` | Plan de pruebas (ED-118) y documentos de QA |
| `test-cases/` | Casos de prueba manuales por sprint (CSV) |
| `postman/` | Colecciones de Postman para probar la API |
| `postman/environments/` | Variables de entorno (local, staging). Sin contraseñas reales |
| `e2e/` | Pruebas automatizadas E2E con Playwright (Sprint 4, ED-410) |

## Cómo se reportan los bugs

Los bugs se registran como **Issues** en el GitHub Project del equipo, con la plantilla "Reporte de bug":

- Título: `[Bug] T001 descripción corta` (número correlativo).
- Etiquetas: `bug`, severidad y sprint.
- Enlazado a la historia que afecta (ej.: "Relacionado con #12").

Severidades: **Crítica** (fuga de datos o bloquea un flujo de la demo), **Alta** (función principal falla sin alternativa), **Media** (falla con alternativa), **Baja** (visual o texto).

## Flujo de un bug

1. QA crea el Issue con pasos, esperado/actual, entorno y evidencia.
2. El dev lo corrige y lo pasa a **In review**.
3. QA vuelve a probar: si pasa, lo mueve a **Done**; si no, lo reabre con un comentario.

## Gates

Al cierre de cada sprint QA verifica el gate correspondiente (G1 a G4). El checklist del Gate G1 está en `docs/plan-de-pruebas-v1.pdf`.

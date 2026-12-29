---
estado: borrador
version: 0.1
fecha: 2026-12-12
fuente: README.md, backend/README.md, frontend/README.md, Ediflow Backlog V3.md
---

# Restricciones

## 1. Técnicas

| Restricción | Consecuencia documental |
| --- | --- |
| Stack fijo: Next.js 16 + NestJS 12 + Prisma 7 + PostgreSQL (Supabase) | No se proponen alternativas de framework en ningún documento |
| Prisma es el único dueño del esquema; RLS se escribe como SQL dentro de una migración de Prisma | El modelo de datos se describe en Prisma, no en SQL suelto |
| El usuario `postgres` con el que conecta Prisma **se saltea RLS** | El aislamiento por edificio se resuelve también en código, no solo en la base. Ver `02-dominio/05-rls-permisos.md` |
| Postgres 16 con `btree_gist` disponible en Compose | Habilita el constraint de exclusión de reservas (RN-12) |
| Supabase CLI + Docker Compose es el entorno local de paridad; Vercel + Railway + Supabase en deploy | Los RNF se verifican contra el entorno local, no contra el deploy |
| Tres superficies en una sola app Next.js con App Router (`/admin`, `/porteria`, `/resident`) | Un caso de uso se documenta una vez y se mapea a la superficie del actor |
| Node.js 22, npm 11 | — |

## 2. De alcance

- **Fuera del proyecto:** WhatsApp, pagos de gastos comunes, hardware de acceso (molinetes, lectores), app nativa iOS/Android.
- **Opcionales que se deciden al inicio y hoy no están decididos:** mudanzas, centro de notificaciones, tablero de KPIs, offline en portería. No se documentan hasta que se activen; si se descartan, se registra el descarte.
- **Cuatro sprints de una semana.** Cada documento que se escriba tiene que servir dentro de ese plazo: nada de artefactos cuyo valor se realice después del Sprint 4.

## 3. De calidad y seguridad

- Sin credenciales, tokens ni datos personales reales en el repositorio. El seed usa datos ficticios (Torre Andes, 2 torres, 60 unidades).
- Validación en las fronteras: DTO con Zod compartido entre front y back (`ED-105`).
- Los errores no se silencian: un rechazo de acceso se responde con código y motivo, y queda en `events` cuando corresponde.

## 4. Del equipo

- Equipo de simulación laboral: Design, Frontend, Backend y QA trabajando en paralelo sobre la misma rama `dev`.
- La documentación se escribe en incrementos por sprint y no bloquea el desarrollo: un caso de uso se documenta antes de implementarlo, no después de todo el sprint.
- Idioma de trabajo: español. Identificadores de código: inglés.

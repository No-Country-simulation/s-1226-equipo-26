# EdiFlow — Frontend

Aplicación web de EdiFlow en **Next.js 16 (App Router) + TypeScript + Tailwind 4 + shadcn/ui**. Una sola app con tres superficies:

| Ruta | Superficie | Dispositivo |
| --- | --- | --- |
| `/admin` | Administración | Desktop |
| `/porteria` | Portería | Tablet |
| `/app/home` | Residente | Mobile (PWA) |
| `/app/visits` | Visitas del residente | Mobile (PWA) |

## Levantar

Desde la raíz del repo, con Docker Desktop abierto, seguí la
[guía de primera instalación](../README.md#primera-instalación):

```bash
npm run setup:local
npm run up
```

El setup genera `frontend/.env.local` con la URL y la clave
publicable del stack local. Abrir `http://localhost:3000`;
los cambios se recargan solos al guardar.

### Sin Docker (opcional)

Requiere el stack de Supabase corriendo (`npx supabase start` desde la raíz).
Desde la raíz, ejecutá antes `npm --prefix backend run setup:local -- --host`.

```bash
cd frontend
npm install
npm run dev
```

## Estructura

```
frontend/
├── public/                     Archivos estáticos
├── src/
│   ├── app/                    Rutas: solo páginas y layouts
│   │   ├── layout.tsx          Layout raíz (lang="es", fuentes, metadata)
│   │   ├── page.tsx            Portada con links a las superficies
│   │   ├── globals.css         Tailwind + tema de shadcn
│   │   ├── admin/              Superficie de administración
│   │   ├── porteria/           Superficie de portería
│   │   └── app/                Superficie del residente
│   ├── features/               Un directorio por feature
│   └── shared/                 Código compartido
│       ├── components/ui/      Componentes de shadcn/ui
│       └── lib/utils.ts        Helper cn()
├── components.json             Configuración de shadcn/ui
├── Dockerfile.dev              Imagen de desarrollo que usa el compose
└── .env.example                Plantilla de variables
```

## Cómo organizar el código

- `app/` solo arma rutas y layouts; la lógica vive en `features/<feature>/` (componentes, hooks y llamadas a la API).
- Una feature no importa de otra: lo común va a `shared/`.
- Imports con alias: `@/features/...`, `@/shared/...`.
- Componentes de UI: `npx shadcn@latest add <componente>` (se instalan en `src/shared/components/ui/`).

## Variables de entorno

| Variable | Local | Para qué |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | `http://localhost:3001` | URL de la API |
| `NEXT_PUBLIC_SUPABASE_URL` | `http://127.0.0.1:54321` (Supabase CLI) | Supabase Auth |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Clave publicable local: la escribe `setup:local` | Supabase Auth |

Todo lo que empieza con `NEXT_PUBLIC_` llega al navegador: nunca poner secretos.

## Scripts

| Comando | Qué hace |
| --- | --- |
| `npm run dev` | Desarrollo en `http://localhost:3000` |
| `npm run build` | Build de producción |
| `npm run lint` | Linter (ESLint) |

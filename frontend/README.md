# EdiFlow — Frontend

Aplicación web de EdiFlow en **Next.js 16 (App Router) + TypeScript + Tailwind 4 + shadcn/ui**. Una sola app con tres superficies, una por rol:

| Ruta | Superficie | Dispositivo objetivo |
| --- | --- | --- |
| `/admin` | Administración | Desktop |
| `/porteria` | Portería | Tablet (botones grandes, alto contraste) |
| `/app` | Residente | Mobile (PWA) |

> **Camino rápido:**
>
> ```bash
> # desde frontend/
> cp .env.example .env.local
> npm install
> npm run dev
> ```
>
> Abrí `http://localhost:3001`. Vas a ver la portada con links a las tres superficies.

---

## Índice

1. [Requisitos](#requisitos)
2. [Inicializar en local, paso a paso](#inicializar-en-local-paso-a-paso)
3. [Estructura de carpetas](#estructura-de-carpetas)
4. [Variables de entorno](#variables-de-entorno)
5. [Scripts](#scripts)
6. [Cómo organizar el código](#cómo-organizar-el-código)
7. [Componentes de UI (shadcn/ui)](#componentes-de-ui-shadcnui)
8. [Problemas frecuentes](#problemas-frecuentes)

---

## Requisitos

| Herramienta | Versión | Para qué |
| --- | --- | --- |
| Node.js | 22 (`nvm use` en la raíz) | Correr Next.js |
| npm | 11 recomendado | Instalar dependencias |
| Backend corriendo | Opcional al principio | Las pantallas que consuman la API lo van a necesitar ([ver backend](../backend/README.md)) |

---

## Inicializar en local, paso a paso

### 1. (Opcional) Levantar base y backend

Las pantallas actuales son placeholders y no llaman a la API. Cuando empiecen a consumirla, antes de levantar el front:

```bash
# desde la raíz
npm run db:start

# desde backend/
npm run start:dev        # API en http://localhost:3000
```

### 2. Configurar variables de entorno (desde `frontend/`)

```bash
cp .env.example .env.local
```

Completá `NEXT_PUBLIC_SUPABASE_ANON_KEY` con el `ANON_KEY` que muestra `npm run db:status` en la raíz.

### 3. Instalar y levantar

```bash
npm install
npm run dev
```

### 4. Verificar

Abrí `http://localhost:3001` y navegá a `/admin`, `/porteria` y `/app`. Cada una muestra su placeholder.

---

## Estructura de carpetas

```
frontend/
├── public/                     Archivos estáticos servidos tal cual (imágenes, íconos PWA)
├── src/
│   ├── app/                    Rutas (App Router). Solo páginas y layouts
│   │   ├── layout.tsx          Layout raíz: <html lang="es">, fuentes, metadata
│   │   ├── page.tsx            Portada con links a las tres superficies
│   │   ├── globals.css         Tailwind 4 + tema de shadcn (variables de color)
│   │   ├── favicon.ico
│   │   ├── admin/page.tsx      Superficie de administración
│   │   ├── porteria/page.tsx   Superficie de portería
│   │   └── app/page.tsx        Superficie del residente
│   ├── features/               Un directorio por feature (vacía por ahora)
│   └── shared/                 Código compartido entre features
│       ├── components/ui/      Componentes de shadcn/ui (button.tsx, ...)
│       └── lib/utils.ts        Helper cn() para combinar clases de Tailwind
├── components.json             Configuración de shadcn/ui (instala en src/shared/)
├── next.config.ts              Configuración de Next.js
├── eslint.config.mjs           Linter (ESLint con reglas de Next)
├── tsconfig.json               TypeScript. Alias: @/* → src/*
└── .env.example                Plantilla de variables de entorno
```

### Qué va en cada lugar

| Si necesitás... | Va en... |
| --- | --- |
| Una pantalla nueva | `src/app/<superficie>/<ruta>/page.tsx`, que importa componentes de `features/` |
| Lógica, componentes o llamadas a la API de una feature | `src/features/<feature>/` |
| Un componente usado por varias features | `src/shared/components/` |
| Un componente base de UI (botón, input, dialog) | `npx shadcn@latest add <componente>` → `src/shared/components/ui/` |
| Un helper genérico | `src/shared/lib/` |
| Un hook compartido | `src/shared/hooks/` |
| Imágenes o íconos estáticos | `public/` |

---

## Variables de entorno

Definidas en `.env.local` (copiado de `.env.example`). `.env.local` **nunca** se commitea.

| Variable | Local | Para qué |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | `http://localhost:3000` | URL del backend |
| `NEXT_PUBLIC_SUPABASE_URL` | `http://127.0.0.1:54321` | Supabase Auth y Storage |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `ANON_KEY` de `npm run db:status` | Clave pública de Supabase |

> Todo lo que empieza con `NEXT_PUBLIC_` termina en el JavaScript del navegador: **nunca** pongas ahí secretos (service role key, JWT secret).

---

## Scripts

| Comando | Qué hace |
| --- | --- |
| `npm run dev` | Servidor de desarrollo en `http://localhost:3001` |
| `npm run build` | Build de producción |
| `npm run start` | Sirve el build en `http://localhost:3001` |
| `npm run lint` | Linter (ESLint) |

El front usa el puerto **3001** para no chocar con la API (3000).

---

## Cómo organizar el código

La estructura es **por feature**: todo lo de una funcionalidad vive junto, en lugar de repartirse en carpetas por tipo.

### Estructura de una feature

Ejemplo con `accesos` (autorizar visitas, QR):

```
src/features/accesos/
├── components/          Componentes propios de la feature
│   ├── autorizar-visita-form.tsx
│   └── qr-visita.tsx
├── hooks/               Hooks propios (ej. useVisitasDelDia)
├── api/                 Llamadas al backend de esta feature
└── types.ts             Tipos de la feature
```

Y la página solo compone:

```tsx
// src/app/app/visitas/page.tsx
import { AutorizarVisitaForm } from "@/features/accesos/components/autorizar-visita-form";

export default function VisitasPage() {
  return <AutorizarVisitaForm />;
}
```

### Reglas

1. **`app/` solo arma rutas y layouts.** Nada de lógica de negocio en `page.tsx`.
2. **Una feature no importa de otra.** Si dos features necesitan lo mismo, se mueve a `shared/`.
3. **Imports con alias:** `@/features/...`, `@/shared/...`, nunca `../../../`.
4. **Nombres de archivo en kebab-case:** `autorizar-visita-form.tsx`.

---

## Componentes de UI (shadcn/ui)

shadcn/ui no es una librería que se instala entera: cada componente se copia al repo y es nuestro para modificarlo.

```bash
npx shadcn@latest add input dialog card
```

Los componentes quedan en `src/shared/components/ui/` (configurado en `components.json`) y se importan así:

```tsx
import { Button } from "@/shared/components/ui/button";
```

Los colores del tema están como variables CSS en `src/app/globals.css`. Los tokens del design system se ajustan ahí.

---

## Problemas frecuentes

| Síntoma | Causa | Solución |
| --- | --- | --- |
| `Port 3001 is in use` | Otro proceso en ese puerto | `npx next dev -p 3002` |
| Las variables de entorno no se leen | Falta el prefijo o no se reinició | Usar `NEXT_PUBLIC_` y reiniciar `npm run dev` |
| `shadcn add` instala en `src/components/` | Se modificó `components.json` | Revisar que los aliases apunten a `@/shared/...` |
| Error de CORS al llamar a la API | El backend no habilitó el origen del front | Se configura en el backend cuando se integre la primera llamada |

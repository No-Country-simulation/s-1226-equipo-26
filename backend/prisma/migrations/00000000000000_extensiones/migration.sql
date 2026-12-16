-- Extensiones que necesita el esquema. Antes las creaba docker/db/init/zz-ediflow.sql.
-- En Supabase las extensiones viven en el schema `extensions`.

-- En Supabase ya existe; se crea por si acaso para que la shadow DB de
-- `prisma migrate dev` (una base vacía) pueda aplicar esta migración.
CREATE SCHEMA IF NOT EXISTS extensions;

-- Necesaria para la restricción de exclusión de reservas (sin solapamientos).
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

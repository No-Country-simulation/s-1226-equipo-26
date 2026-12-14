-- Se ejecuta solo la primera vez que se crea el volumen de la base, después de los
-- scripts propios de la imagen de Supabase (el nombre "zz-" asegura que corra al final).
-- Para volver a ejecutarlo: `npm run reset` y `npm run up`.

-- Necesaria para la restricción de exclusión de reservas (sin solapamientos).
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Paridad con Supabase cloud: allí estas funciones las crea el servicio de Auth,
-- que no corre en local. Las políticas RLS las usan para leer el JWT del usuario.
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
  LANGUAGE sql STABLE
AS $$
  SELECT coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;

CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb
  LANGUAGE sql STABLE
AS $$
  SELECT coalesce(
    nullif(current_setting('request.jwt.claim', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')
  )::jsonb
$$;

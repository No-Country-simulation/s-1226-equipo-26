
BEGIN;

-- ==========================================
-- ED-113: ROL RESTRINGIDO DE APLICACION
-- ==========================================

DO $$
BEGIN

    IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_roles
        WHERE rolname = 'ediflow_app'
    ) THEN

        CREATE ROLE ediflow_app WITH
            LOGIN
            NOSUPERUSER
            NOCREATEDB
            NOCREATEROLE
            NOINHERIT
            NOREPLICATION
            NOBYPASSRLS;

    END IF;

    -- Verificar que el rol no tenga
    -- privilegios administrativos.

    IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_roles
        WHERE rolname = 'ediflow_app'
          AND (
              rolsuper
              OR rolcreatedb
              OR rolcreaterole
              OR rolinherit
              OR rolreplication
              OR rolbypassrls
              OR NOT rolcanlogin
          )
    ) THEN

        RAISE EXCEPTION
            'ediflow_app tiene privilegios incorrectos';

    END IF;

    -- El rol de aplicacion no debe pertenecer
    -- a otros roles de PostgreSQL.

    IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_auth_members m
        JOIN pg_catalog.pg_roles r
            ON r.oid = m.member
        WHERE r.rolname = 'ediflow_app'
    ) THEN

        RAISE EXCEPTION
            'ediflow_app tiene membresias no permitidas';

    END IF;

    -- Permitir conexion a la base actual.

    EXECUTE format(
        'GRANT CONNECT ON DATABASE %I TO ediflow_app',
        current_database()
    );

END;
$$;


-- Permitir acceso al esquema del dominio.

GRANT USAGE ON SCHEMA public
TO ediflow_app;


-- Permiso inicial para comprobar RLS.
-- No se crean politicas de acceso todavia.

GRANT SELECT ON public.buildings
TO ediflow_app;

COMMIT;

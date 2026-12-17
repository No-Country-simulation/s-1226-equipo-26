
BEGIN;

-- =============================================
-- ED-113: FUNCIONES PRIVADAS DE AUTORIZACION
-- =============================================

-- 1. Crear un rol interno sin capacidad de login.

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_roles
        WHERE rolname = 'ediflow_rls_reader'
    ) THEN

        CREATE ROLE ediflow_rls_reader WITH
            NOLOGIN
            NOSUPERUSER
            NOCREATEDB
            NOCREATEROLE
            NOINHERIT
            NOREPLICATION
            NOBYPASSRLS;

    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_roles
        WHERE rolname = 'ediflow_rls_reader'
          AND (
              rolcanlogin
              OR rolsuper
              OR rolcreatedb
              OR rolcreaterole
              OR rolinherit
              OR rolreplication
              OR rolbypassrls
          )
    ) THEN

        RAISE EXCEPTION
            'El rol interno tiene privilegios incorrectos';

    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_auth_members m
        JOIN pg_catalog.pg_roles r
            ON r.oid = m.member
        WHERE r.rolname = 'ediflow_rls_reader'
    ) THEN

        RAISE EXCEPTION
            'El rol interno tiene membresias no permitidas';

    END IF;

    IF pg_has_role(
        'ediflow_app',
        'ediflow_rls_reader',
        'MEMBER'
    ) THEN

        RAISE EXCEPTION
            'La API no puede pertenecer al rol interno';

    END IF;
END;
$$;


-- =============================================
-- 2. CREAR ESQUEMA PRIVADO
-- =============================================

CREATE SCHEMA ediflow_private;

REVOKE ALL ON SCHEMA ediflow_private
FROM PUBLIC, anon, authenticated, service_role;

GRANT USAGE ON SCHEMA ediflow_private
TO ediflow_app;

GRANT USAGE, CREATE ON SCHEMA ediflow_private
TO ediflow_rls_reader;

GRANT USAGE ON SCHEMA public
TO ediflow_rls_reader;


-- =============================================
-- 3. PERMISOS MINIMOS DE LECTURA
-- =============================================

GRANT SELECT (
    id,
    org_id,
    person_id,
    auth_user_id,
    is_active
)
ON public.accounts
TO ediflow_rls_reader;

GRANT SELECT (
    id,
    org_id,
    is_active
)
ON public.people
TO ediflow_rls_reader;

GRANT SELECT (
    org_id,
    account_id,
    role_code
)
ON public.account_roles
TO ediflow_rls_reader;

GRANT SELECT (
    code,
    is_active
)
ON public.roles
TO ediflow_rls_reader;


-- =============================================
-- 4. POLITICAS INTERNAS DE LECTURA
-- =============================================

CREATE POLICY rls_reader_accounts
ON public.accounts
FOR SELECT
TO ediflow_rls_reader
USING (true);

CREATE POLICY rls_reader_people
ON public.people
FOR SELECT
TO ediflow_rls_reader
USING (true);

CREATE POLICY rls_reader_account_roles
ON public.account_roles
FOR SELECT
TO ediflow_rls_reader
USING (true);

CREATE POLICY rls_reader_roles
ON public.roles
FOR SELECT
TO ediflow_rls_reader
USING (true);


-- =============================================
-- 5. CREAR FUNCIONES CON PROPIETARIO DEDICADO
-- =============================================

-- Solo el usuario de migraciones puede asumir
-- temporalmente el rol interno.

GRANT ediflow_rls_reader TO CURRENT_USER
WITH SET TRUE, INHERIT FALSE;

SET LOCAL ROLE ediflow_rls_reader;


-- =============================================
-- 6. OBTENER LA IDENTIDAD ACTUAL
-- =============================================

CREATE FUNCTION ediflow_private.current_account()
RETURNS TABLE (
    account_id uuid,
    person_id uuid,
    org_id uuid,
    app_roles text[]
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_claims jsonb;
    v_auth_user_id uuid;
    v_org_id uuid;
BEGIN

    -- Leer el contexto local de la transaccion.

    v_claims := NULLIF(
        current_setting(
            'request.jwt.claims',
            true
        ),
        ''
    )::jsonb;

    -- Denegar si no existe un contexto valido.

    IF jsonb_typeof(v_claims)
           IS DISTINCT FROM 'object'
       OR (v_claims ->> 'role')
           IS DISTINCT FROM 'authenticated'
       OR jsonb_typeof(v_claims -> 'app_roles')
           IS DISTINCT FROM 'array'
    THEN
        RETURN;
    END IF;

    -- Obtener identidad y organizacion.

    v_auth_user_id :=
        (v_claims ->> 'sub')::uuid;

    v_org_id :=
        (v_claims ->> 'org_id')::uuid;

    IF v_auth_user_id IS NULL
       OR v_org_id IS NULL
    THEN
        RETURN;
    END IF;

    -- Corroborar la identidad y los permisos
    -- vigentes contra la base de datos.

    RETURN QUERY

    SELECT
        a.id,
        a.person_id,
        a.org_id,

        array_agg(
            r.code ORDER BY r.code
        )

    FROM public.accounts a

    INNER JOIN public.people p
        ON p.id = a.person_id
        AND p.org_id = a.org_id

    INNER JOIN public.account_roles ar
        ON ar.account_id = a.id
        AND ar.org_id = a.org_id

    INNER JOIN public.roles r
        ON r.code = ar.role_code

    WHERE a.auth_user_id = v_auth_user_id
        AND a.org_id = v_org_id
        AND a.is_active = true
        AND p.is_active = true
        AND r.is_active = true

        -- Solo roles conocidos por EdiFlow.

        AND r.code IN (
            'admin',
            'porter',
            'resident'
        )

        -- Interseccion de roles del contexto
        -- y roles actualmente activos.

        AND (v_claims -> 'app_roles') ? r.code

    GROUP BY
        a.id,
        a.person_id,
        a.org_id;

EXCEPTION
    WHEN invalid_text_representation THEN

        -- JSON o UUID invalido:
        -- no conceder acceso.

        RETURN;

END;
$$;


-- =============================================
-- 7. COMPROBAR UN ROL VIGENTE
-- =============================================

CREATE FUNCTION ediflow_private.has_role(
    p_role text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE p_role = ANY(a.app_roles)
    );
$$;


-- =============================================
-- 8. RESTRINGIR LA EJECUCION
-- =============================================

REVOKE ALL
ON FUNCTION ediflow_private.current_account()
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL
ON FUNCTION ediflow_private.has_role(text)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE
ON FUNCTION ediflow_private.current_account()
TO ediflow_app;

GRANT EXECUTE
ON FUNCTION ediflow_private.has_role(text)
TO ediflow_app;


-- Recuperar el rol de migraciones.

RESET ROLE;

-- El propietario de las funciones ya no
-- necesita crear objetos en el esquema.

REVOKE CREATE ON SCHEMA ediflow_private
FROM ediflow_rls_reader;

COMMIT;

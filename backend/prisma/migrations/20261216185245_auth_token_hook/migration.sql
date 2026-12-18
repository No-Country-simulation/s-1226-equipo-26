
BEGIN;

-- =============================================
-- ED-113: CUSTOM ACCESS TOKEN HOOK
-- =============================================

-- 1. Permisos mínimos para Supabase Auth.

GRANT USAGE ON SCHEMA public
TO supabase_auth_admin;

GRANT SELECT (
    id,
    org_id,
    person_id,
    auth_user_id,
    is_active
)
ON public.accounts
TO supabase_auth_admin;

GRANT SELECT (
    id,
    org_id,
    is_active
)
ON public.people
TO supabase_auth_admin;

GRANT SELECT (
    org_id,
    account_id,
    role_code
)
ON public.account_roles
TO supabase_auth_admin;

GRANT SELECT (
    code,
    is_active
)
ON public.roles
TO supabase_auth_admin;


-- =============================================
-- 2. POLÍTICAS RLS PARA EL SERVICIO AUTH
-- =============================================

CREATE POLICY auth_hook_read_accounts
ON public.accounts
FOR SELECT
TO supabase_auth_admin
USING (true);

CREATE POLICY auth_hook_read_people
ON public.people
FOR SELECT
TO supabase_auth_admin
USING (true);

CREATE POLICY auth_hook_read_account_roles
ON public.account_roles
FOR SELECT
TO supabase_auth_admin
USING (true);

CREATE POLICY auth_hook_read_roles
ON public.roles
FOR SELECT
TO supabase_auth_admin
USING (true);


-- =============================================
-- 3. FUNCIÓN DE GENERACIÓN DE CLAIMS
-- =============================================

CREATE FUNCTION public.custom_access_token_hook(
    event jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
DECLARE
    v_user_id uuid;
    v_org_id uuid;
    v_roles jsonb;
    v_claims jsonb;
BEGIN

    -- Identidad proporcionada por Supabase Auth.
    v_user_id := (event ->> 'user_id')::uuid;

    v_claims := event -> 'claims';

    IF v_user_id IS NULL
       OR jsonb_typeof(v_claims)
          IS DISTINCT FROM 'object'
    THEN
        RAISE EXCEPTION 'Evento de autenticación inválido';
    END IF;

    -- Eliminar claims anteriores para evitar conservar
    -- permisos que hayan sido revocados.

    v_claims := v_claims
        - 'org_id'
        - 'app_roles';

    -- Obtener organización y roles activos.

    SELECT
        a.org_id,
        jsonb_agg(
            ar.role_code
            ORDER BY ar.role_code
        )
    INTO
        v_org_id,
        v_roles
    FROM public.accounts a

    INNER JOIN public.people p
        ON p.id = a.person_id
        AND p.org_id = a.org_id

    INNER JOIN public.account_roles ar
        ON ar.account_id = a.id
        AND ar.org_id = a.org_id

    INNER JOIN public.roles r
        ON r.code = ar.role_code

    WHERE a.auth_user_id = v_user_id
        AND a.is_active = true
        AND p.is_active = true
        AND r.is_active = true

    GROUP BY a.org_id;

    -- Incorporar la organización si existe
    -- una cuenta habilitada con roles activos.

    IF v_org_id IS NOT NULL THEN

        v_claims := jsonb_set(
            v_claims,
            '{org_id}',
            to_jsonb(v_org_id),
            true
        );

    END IF;

    -- Si no tiene roles activos, devolver
    -- un array vacío en lugar de otorgar permisos.

    v_claims := jsonb_set(
        v_claims,
        '{app_roles}',
        COALESCE(v_roles, '[]'::jsonb),
        true
    );

    -- Mantener los claims originales de Supabase
    -- y devolver el evento actualizado.

    RETURN jsonb_set(
        event,
        '{claims}',
        v_claims,
        true
    );

END;
$$;


-- =============================================
-- 4. PROTEGER LA EJECUCIÓN DEL HOOK
-- =============================================

REVOKE ALL
ON FUNCTION public.custom_access_token_hook(jsonb)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE
ON FUNCTION public.custom_access_token_hook(jsonb)
TO supabase_auth_admin;

COMMIT;

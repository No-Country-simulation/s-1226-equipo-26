
BEGIN;

-- =============================================
-- ED-113: RLS DE ADMINISTRACION E IDENTIDAD
-- =============================================

-- 1. Permiso adicional para resolver las torres
-- correspondientes a las unidades.

GRANT SELECT (tower_id)
ON public.units
TO ediflow_rls_reader;


-- =============================================
-- 2. FUNCION DE AMBITO POR TORRE
-- =============================================

GRANT CREATE ON SCHEMA ediflow_private
TO ediflow_rls_reader;

SET LOCAL ROLE ediflow_rls_reader;

CREATE FUNCTION ediflow_private.can_access_tower(
    p_org_id uuid,
    p_building_id uuid,
    p_tower_id uuid,
    p_role text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE

        WHEN p_role IN ('admin', 'porter') THEN

            ediflow_private.can_access_building(
                p_org_id,
                p_building_id,
                p_role
            )

        WHEN p_role = 'resident' THEN

            EXISTS (
                SELECT 1
                FROM public.units u

                WHERE u.org_id = p_org_id
                  AND u.building_id = p_building_id
                  AND u.tower_id = p_tower_id
                  AND u.is_active = true

                  AND ediflow_private.can_access_unit(
                      u.org_id,
                      u.building_id,
                      u.id,
                      'resident'
                  )
            )

        ELSE false

    END;
$$;

REVOKE ALL
ON FUNCTION ediflow_private.can_access_tower(
    uuid, uuid, uuid, text
)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE
ON FUNCTION ediflow_private.can_access_tower(
    uuid, uuid, uuid, text
)
TO ediflow_app;

RESET ROLE;

REVOKE CREATE ON SCHEMA ediflow_private
FROM ediflow_rls_reader;


-- =============================================
-- 3. PERMISOS DE LECTURA
-- =============================================

GRANT SELECT ON TABLE
    public.organizations,
    public.towers,
    public.people,
    public.accounts,
    public.account_roles,
    public.roles
TO ediflow_app;


-- =============================================
-- 4. ORGANIZATIONS
-- =============================================

CREATE POLICY app_organizations_select
ON public.organizations
FOR SELECT
TO ediflow_app
USING (
    ediflow_private.has_org_role(
        id,
        'admin'
    )
);


-- =============================================
-- 5. TOWERS
-- =============================================

CREATE POLICY app_towers_select
ON public.towers
FOR SELECT
TO ediflow_app
USING (
    is_active = true

    AND (
        ediflow_private.can_access_tower(
            org_id,
            building_id,
            id,
            'admin'
        )

        OR ediflow_private.can_access_tower(
            org_id,
            building_id,
            id,
            'porter'
        )

        OR ediflow_private.can_access_tower(
            org_id,
            building_id,
            id,
            'resident'
        )
    )
);


-- =============================================
-- 6. PEOPLE
-- =============================================

CREATE POLICY app_people_select
ON public.people
FOR SELECT
TO ediflow_app
USING (
    -- El administrador puede consultar las
    -- personas de su organizacion.

    ediflow_private.has_org_role(
        org_id,
        'admin'
    )

    OR

    -- El residente puede consultar
    -- exclusivamente sus propios datos.

    EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a

        WHERE a.org_id = people.org_id
          AND a.person_id = people.id
          AND 'resident' = ANY(a.app_roles)
    )
);


-- =============================================
-- 7. ACCOUNTS
-- =============================================

CREATE POLICY app_accounts_select
ON public.accounts
FOR SELECT
TO ediflow_app
USING (
    -- Administrador: cuentas de su organizacion.

    ediflow_private.has_org_role(
        org_id,
        'admin'
    )

    OR

    -- Otros usuarios: exclusivamente su cuenta.

    EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a

        WHERE a.org_id = accounts.org_id
          AND a.account_id = accounts.id
    )
);


-- =============================================
-- 8. ACCOUNT_ROLES
-- =============================================

CREATE POLICY app_account_roles_select
ON public.account_roles
FOR SELECT
TO ediflow_app
USING (
    -- Administrador: asignaciones de roles
    -- dentro de su organizacion.

    ediflow_private.has_org_role(
        org_id,
        'admin'
    )

    OR

    -- Otros usuarios: sus roles efectivos.

    EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a

        WHERE a.org_id = account_roles.org_id
          AND a.account_id = account_roles.account_id

          AND account_roles.role_code =
              ANY(a.app_roles)
    )
);


-- =============================================
-- 9. ROLES
-- =============================================

CREATE POLICY app_roles_select
ON public.roles
FOR SELECT
TO ediflow_app
USING (
    -- El administrador puede consultar
    -- el catalogo completo de roles.

    ediflow_private.has_role('admin')

    OR

    -- Otros usuarios: sus roles vigentes.

    (
        is_active = true

        AND ediflow_private.has_role(code)
    )
);

COMMIT;

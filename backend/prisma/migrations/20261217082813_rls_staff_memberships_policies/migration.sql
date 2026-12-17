
BEGIN;

-- =============================================
-- ED-113: PERSONAL, TURNOS Y MEMBRESIAS
-- =============================================

-- 1. Permisos de lectura de la aplicacion.

GRANT SELECT ON TABLE
    public.staff,
    public.shifts,
    public.unit_memberships
TO ediflow_app;


-- =============================================
-- 2. POLITICAS RLS PARA STAFF
-- =============================================

CREATE POLICY app_staff_select
ON public.staff
FOR SELECT
TO ediflow_app
USING (
    -- Administrador: personal de su organizacion.

    ediflow_private.has_org_role(
        org_id,
        'admin'
    )

    OR

    -- Porteria: personal activo de edificios
    -- donde tiene un turno vigente.

    (
        is_active = true

        AND ediflow_private.can_access_building(
            org_id,
            building_id,
            'porter'
        )
    )
);


-- =============================================
-- 3. POLITICAS RLS PARA SHIFTS
-- =============================================

CREATE POLICY app_shifts_select
ON public.shifts
FOR SELECT
TO ediflow_app
USING (
    -- Administrador: todos los turnos
    -- de su organizacion.

    ediflow_private.has_org_role(
        org_id,
        'admin'
    )

    OR

    -- Porteria: exclusivamente sus propios
    -- turnos en edificios autorizados.

    (
        ediflow_private.can_access_building(
            org_id,
            building_id,
            'porter'
        )

        AND EXISTS (
            SELECT 1

            FROM public.staff st

            INNER JOIN
                ediflow_private.current_account() a

                ON a.org_id = st.org_id
                AND a.person_id = st.person_id

            WHERE st.id = shifts.staff_id
              AND st.org_id = shifts.org_id
              AND st.building_id = shifts.building_id
              AND st.is_active = true
              AND 'porter' = ANY(a.app_roles)
        )
    )
);


-- =============================================
-- 4. POLITICAS RLS PARA UNIT_MEMBERSHIPS
-- =============================================

CREATE POLICY app_unit_memberships_select
ON public.unit_memberships
FOR SELECT
TO ediflow_app
USING (
    -- Administrador: membresias de su
    -- organizacion, incluyendo historicas.

    ediflow_private.has_org_role(
        org_id,
        'admin'
    )

    OR

    -- Porteria y residentes:
    -- exclusivamente membresias vigentes.

    (
        valid_from <=
            (now() AT TIME ZONE 'UTC')::date

        AND (
            valid_to IS NULL

            OR valid_to >
                (now() AT TIME ZONE 'UTC')::date
        )

        AND (
            ediflow_private.can_access_unit(
                org_id,
                building_id,
                unit_id,
                'porter'
            )

            OR ediflow_private.can_access_unit(
                org_id,
                building_id,
                unit_id,
                'resident'
            )
        )
    )
);


-- =============================================
-- 5. PERMISO MINIMO PARA CONSULTAR NOMBRES
-- =============================================

GRANT SELECT (full_name)
ON public.people
TO ediflow_rls_reader;


-- =============================================
-- 6. FUNCION PRIVADA PARA PORTERIA
-- =============================================

GRANT CREATE ON SCHEMA ediflow_private
TO ediflow_rls_reader;

SET LOCAL ROLE ediflow_rls_reader;

CREATE FUNCTION
    ediflow_private.list_porter_residents()

RETURNS TABLE (
    person_id uuid,
    full_name text,
    building_id uuid,
    unit_id uuid
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$

    SELECT DISTINCT
        p.id,
        p.full_name,
        m.building_id,
        m.unit_id

    FROM ediflow_private.current_account() a

    INNER JOIN public.unit_memberships m
        ON m.org_id = a.org_id

    INNER JOIN public.people p
        ON p.id = m.person_id
        AND p.org_id = m.org_id

    WHERE 'porter' = ANY(a.app_roles)

      AND p.is_active = true

      AND m.valid_from <=
          (now() AT TIME ZONE 'UTC')::date

      AND (
          m.valid_to IS NULL

          OR m.valid_to >
              (now() AT TIME ZONE 'UTC')::date
      )

      AND ediflow_private.can_access_unit(
          m.org_id,
          m.building_id,
          m.unit_id,
          'porter'
      );

$$;


-- =============================================
-- 7. PROTEGER LA FUNCION
-- =============================================

REVOKE ALL
ON FUNCTION
    ediflow_private.list_porter_residents()
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE
ON FUNCTION
    ediflow_private.list_porter_residents()
TO ediflow_app;

RESET ROLE;

REVOKE CREATE ON SCHEMA ediflow_private
FROM ediflow_rls_reader;

COMMIT;

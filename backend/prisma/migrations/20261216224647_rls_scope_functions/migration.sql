
BEGIN;

-- =============================================
-- ED-113: FUNCIONES DE AMBITO Y PRIMERAS RLS
-- =============================================

-- 1. Permisos de lectura para el rol interno.

GRANT SELECT (id, org_id, is_active)
ON public.buildings
TO ediflow_rls_reader;

GRANT SELECT (
    id,
    org_id,
    building_id,
    is_active
)
ON public.units
TO ediflow_rls_reader;

GRANT SELECT (
    id,
    org_id,
    building_id,
    person_id,
    is_active
)
ON public.staff
TO ediflow_rls_reader;

GRANT SELECT (
    org_id,
    building_id,
    staff_id,
    starts_at,
    ends_at
)
ON public.shifts
TO ediflow_rls_reader;

GRANT SELECT (
    org_id,
    building_id,
    unit_id,
    person_id,
    valid_from,
    valid_to
)
ON public.unit_memberships
TO ediflow_rls_reader;


-- =============================================
-- 2. POLITICAS INTERNAS DE LECTURA
-- =============================================

CREATE POLICY rls_reader_buildings
ON public.buildings
FOR SELECT
TO ediflow_rls_reader
USING (true);

CREATE POLICY rls_reader_units
ON public.units
FOR SELECT
TO ediflow_rls_reader
USING (true);

CREATE POLICY rls_reader_staff
ON public.staff
FOR SELECT
TO ediflow_rls_reader
USING (true);

CREATE POLICY rls_reader_shifts
ON public.shifts
FOR SELECT
TO ediflow_rls_reader
USING (true);

CREATE POLICY rls_reader_memberships
ON public.unit_memberships
FOR SELECT
TO ediflow_rls_reader
USING (true);


-- =============================================
-- 3. PREPARAR EL PROPIETARIO DE LAS FUNCIONES
-- =============================================

GRANT CREATE ON SCHEMA ediflow_private
TO ediflow_rls_reader;

SET LOCAL ROLE ediflow_rls_reader;


-- =============================================
-- 4. COMPROBAR ROL DENTRO DE UNA ORGANIZACION
-- =============================================

CREATE FUNCTION ediflow_private.has_org_role(
    p_org_id uuid,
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
        WHERE a.org_id = p_org_id
          AND p_role = ANY(a.app_roles)
    );
$$;


-- =============================================
-- 5. COMPROBAR ACCESO A UN EDIFICIO
-- =============================================

CREATE FUNCTION ediflow_private.can_access_building(
    p_org_id uuid,
    p_building_id uuid,
    p_role text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a

        INNER JOIN public.buildings b
            ON b.org_id = a.org_id

        WHERE a.org_id = p_org_id
          AND b.id = p_building_id
          AND b.is_active = true

          AND p_role = ANY(a.app_roles)

          AND CASE

              -- Administrador de la organizacion.

              WHEN p_role = 'admin' THEN
                  true

              -- Portero con asignacion y turno vigente.

              WHEN p_role = 'porter' THEN
                  EXISTS (
                      SELECT 1
                      FROM public.staff st

                      INNER JOIN public.shifts s
                          ON s.staff_id = st.id
                          AND s.org_id = st.org_id
                          AND s.building_id = st.building_id

                      WHERE st.org_id = a.org_id
                        AND st.building_id = b.id
                        AND st.person_id = a.person_id
                        AND st.is_active = true

                        AND s.starts_at <= now()
                        AND s.ends_at > now()
                  )

              -- Residente con membresia vigente.

              WHEN p_role = 'resident' THEN
                  EXISTS (
                      SELECT 1
                      FROM public.unit_memberships m

                      INNER JOIN public.units u
                          ON u.id = m.unit_id
                          AND u.org_id = m.org_id
                          AND u.building_id = m.building_id

                      WHERE m.org_id = a.org_id
                        AND m.building_id = b.id
                        AND m.person_id = a.person_id

                        AND u.is_active = true

                        AND m.valid_from <=
                            (now() AT TIME ZONE 'UTC')::date

                        AND (
                            m.valid_to IS NULL
                            OR m.valid_to >
                                (now() AT TIME ZONE 'UTC')::date
                        )
                  )

              ELSE false

          END
    );
$$;


-- =============================================
-- 6. COMPROBAR ACCESO A UNA UNIDAD
-- =============================================

CREATE FUNCTION ediflow_private.can_access_unit(
    p_org_id uuid,
    p_building_id uuid,
    p_unit_id uuid,
    p_role text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a

        INNER JOIN public.units u
            ON u.org_id = a.org_id

        WHERE a.org_id = p_org_id
          AND u.building_id = p_building_id
          AND u.id = p_unit_id
          AND u.is_active = true

          AND p_role = ANY(a.app_roles)

          -- El usuario debe poder acceder al edificio.

          AND ediflow_private.can_access_building(
              p_org_id,
              p_building_id,
              p_role
          )

          AND CASE

              WHEN p_role IN ('admin', 'porter') THEN
                  true

              -- El residente solamente puede acceder
              -- a unidades con membresia propia vigente.

              WHEN p_role = 'resident' THEN
                  EXISTS (
                      SELECT 1
                      FROM public.unit_memberships m

                      WHERE m.org_id = a.org_id
                        AND m.building_id = u.building_id
                        AND m.unit_id = u.id
                        AND m.person_id = a.person_id

                        AND m.valid_from <=
                            (now() AT TIME ZONE 'UTC')::date

                        AND (
                            m.valid_to IS NULL
                            OR m.valid_to >
                                (now() AT TIME ZONE 'UTC')::date
                        )
                  )

              ELSE false

          END
    );
$$;


-- =============================================
-- 7. PROTEGER LA EJECUCION DE LAS FUNCIONES
-- =============================================

REVOKE ALL
ON FUNCTION ediflow_private.has_org_role(uuid, text)
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL
ON FUNCTION ediflow_private.can_access_building(
    uuid, uuid, text
)
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL
ON FUNCTION ediflow_private.can_access_unit(
    uuid, uuid, uuid, text
)
FROM PUBLIC, anon, authenticated, service_role;


GRANT EXECUTE
ON FUNCTION ediflow_private.has_org_role(uuid, text)
TO ediflow_app;

GRANT EXECUTE
ON FUNCTION ediflow_private.can_access_building(
    uuid, uuid, text
)
TO ediflow_app;

GRANT EXECUTE
ON FUNCTION ediflow_private.can_access_unit(
    uuid, uuid, uuid, text
)
TO ediflow_app;


-- Recuperar los permisos del rol de migraciones.

RESET ROLE;

REVOKE CREATE ON SCHEMA ediflow_private
FROM ediflow_rls_reader;


-- =============================================
-- 8. PERMISOS DE LECTURA DE LA APLICACION
-- =============================================

GRANT SELECT ON public.buildings
TO ediflow_app;

GRANT SELECT ON public.units
TO ediflow_app;


-- =============================================
-- 9. POLITICA RLS PARA BUILDINGS
-- =============================================

CREATE POLICY app_buildings_select
ON public.buildings
FOR SELECT
TO ediflow_app
USING (
    ediflow_private.can_access_building(
        org_id, id, 'admin'
    )

    OR ediflow_private.can_access_building(
        org_id, id, 'porter'
    )

    OR ediflow_private.can_access_building(
        org_id, id, 'resident'
    )
);


-- =============================================
-- 10. POLITICA RLS PARA UNITS
-- =============================================

CREATE POLICY app_units_select
ON public.units
FOR SELECT
TO ediflow_app
USING (
    ediflow_private.can_access_unit(
        org_id, building_id, id, 'admin'
    )

    OR ediflow_private.can_access_unit(
        org_id, building_id, id, 'porter'
    )

    OR ediflow_private.can_access_unit(
        org_id, building_id, id, 'resident'
    )
);

COMMIT;

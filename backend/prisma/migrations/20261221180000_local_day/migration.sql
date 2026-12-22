BEGIN;

-- ED-115: día local de Argentina para membresías y portería.

GRANT CREATE ON SCHEMA ediflow_private
TO ediflow_rls_reader;

SET LOCAL ROLE ediflow_rls_reader;

CREATE FUNCTION ediflow_private.local_timezone()
RETURNS text
LANGUAGE sql
IMMUTABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT 'America/Argentina/Buenos_Aires'::text;
$$;

CREATE FUNCTION ediflow_private.local_today(
    p_at timestamptz DEFAULT now()
)
RETURNS date
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT (p_at AT TIME ZONE ediflow_private.local_timezone())::date;
$$;

CREATE FUNCTION ediflow_private.local_day_range(
    p_at timestamptz DEFAULT now()
)
RETURNS tstzrange
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT tstzrange(
        ediflow_private.local_today(p_at)::timestamp
            AT TIME ZONE ediflow_private.local_timezone(),
        (ediflow_private.local_today(p_at) + 1)::timestamp
            AT TIME ZONE ediflow_private.local_timezone(),
        '[)'
    );
$$;

CREATE OR REPLACE FUNCTION ediflow_private.can_access_building(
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
                            ediflow_private.local_today()

                        AND (
                            m.valid_to IS NULL
                            OR m.valid_to >
                                ediflow_private.local_today()
                        )
                  )

              ELSE false

          END
    );
$$;

CREATE OR REPLACE FUNCTION ediflow_private.can_access_unit(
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
                            ediflow_private.local_today()

                        AND (
                            m.valid_to IS NULL
                            OR m.valid_to >
                                ediflow_private.local_today()
                        )
                  )

              ELSE false

          END
    );
$$;

CREATE OR REPLACE FUNCTION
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
          ediflow_private.local_today()

      AND (
          m.valid_to IS NULL

          OR m.valid_to >
              ediflow_private.local_today()
      )

      AND ediflow_private.can_access_unit(
          m.org_id,
          m.building_id,
          m.unit_id,
          'porter'
      );

$$;

REVOKE ALL
ON FUNCTION ediflow_private.local_timezone()
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL
ON FUNCTION ediflow_private.local_today(timestamptz)
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL
ON FUNCTION ediflow_private.local_day_range(timestamptz)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE
ON FUNCTION ediflow_private.local_timezone()
TO ediflow_app, ediflow_rls_reader;

GRANT EXECUTE
ON FUNCTION ediflow_private.local_today(timestamptz)
TO ediflow_app, ediflow_rls_reader;

GRANT EXECUTE
ON FUNCTION ediflow_private.local_day_range(timestamptz)
TO ediflow_app, ediflow_rls_reader;

RESET ROLE;

REVOKE CREATE ON SCHEMA ediflow_private
FROM ediflow_rls_reader;

DROP POLICY app_unit_memberships_select
ON public.unit_memberships;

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
            ediflow_private.local_today()

        AND (
            valid_to IS NULL

            OR valid_to >
                ediflow_private.local_today()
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

DROP POLICY app_visits_select
ON public.visits;

CREATE POLICY app_visits_select
ON public.visits
FOR SELECT
TO ediflow_app
USING (
    -- Administrador: visitas de su organizacion,
    -- incluyendo registros historicos.

    ediflow_private.has_org_role(
        org_id,
        'admin'
    )

    OR

    -- Residente: visitas de sus propias unidades.

    ediflow_private.can_access_unit(
        org_id,
        building_id,
        unit_id,
        'resident'
    )

    OR

    -- Porteria: visitas que se superponen
    -- con el dia actual y pertenecen
    -- a una unidad autorizada.

    (
        ediflow_private.can_access_unit(
            org_id,
            building_id,
            unit_id,
            'porter'
        )

        AND valid_from <
            upper(ediflow_private.local_day_range())

        AND valid_to >
            lower(ediflow_private.local_day_range())
    )
);

DROP POLICY app_qr_passes_select
ON public.qr_passes;

CREATE POLICY app_qr_passes_select
ON public.qr_passes
FOR SELECT
TO ediflow_app
USING (
    -- El pase debe pertenecer a una visita
    -- visible para el usuario.

    EXISTS (
        SELECT 1
        FROM public.visits v

        WHERE v.id = qr_passes.visit_id
          AND v.org_id = qr_passes.org_id
          AND v.building_id = qr_passes.building_id
          AND v.unit_id = qr_passes.unit_id
    )

    AND (
        -- Administrador: pases de su organizacion.

        ediflow_private.has_org_role(
            org_id,
            'admin'
        )

        OR

        -- Residente: pases de sus unidades.

        ediflow_private.can_access_unit(
            org_id,
            building_id,
            unit_id,
            'resident'
        )

        OR

        -- Porteria: pases correspondientes
        -- al dia actual en unidades autorizadas.

        (
            ediflow_private.can_access_unit(
                org_id,
                building_id,
                unit_id,
                'porter'
            )

            AND valid_from <
                upper(ediflow_private.local_day_range())

            AND valid_to >
                lower(ediflow_private.local_day_range())
        )
    )
);

COMMIT;

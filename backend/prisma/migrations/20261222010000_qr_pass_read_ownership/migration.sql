BEGIN;

-- ED-115 / T-13 / R-ACC-02: la membresía no basta; el residente solo lee
-- las visitas que creó y los pases de esas visitas. Admin y portería conservan
-- sus ramas y el día local ya migrado.

DROP POLICY app_visits_select
ON public.visits;

CREATE POLICY app_visits_select
ON public.visits
FOR SELECT
TO ediflow_app
USING (
    ediflow_private.has_org_role(
        org_id,
        'admin'
    )

    OR

    (
        ediflow_private.can_access_unit(
            org_id,
            building_id,
            unit_id,
            'resident'
        )

        AND EXISTS (
            SELECT 1
            FROM ediflow_private.current_account() a
            WHERE a.org_id = visits.org_id
              AND a.person_id = visits.authorized_by_person_id
              AND 'resident' = ANY(a.app_roles)
        )
    )

    OR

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
    EXISTS (
        SELECT 1
        FROM public.visits v
        WHERE v.id = qr_passes.visit_id
          AND v.org_id = qr_passes.org_id
          AND v.building_id = qr_passes.building_id
          AND v.unit_id = qr_passes.unit_id
    )

    AND (
        ediflow_private.has_org_role(
            org_id,
            'admin'
        )

        OR

        (
            ediflow_private.can_access_unit(
                org_id,
                building_id,
                unit_id,
                'resident'
            )

            AND EXISTS (
                SELECT 1
                FROM public.visits v
                INNER JOIN ediflow_private.current_account() a
                  ON a.org_id = v.org_id
                 AND a.person_id = v.authorized_by_person_id
                 AND 'resident' = ANY(a.app_roles)
                WHERE v.id = qr_passes.visit_id
                  AND v.org_id = qr_passes.org_id
                  AND v.building_id = qr_passes.building_id
                  AND v.unit_id = qr_passes.unit_id
            )
        )

        OR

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

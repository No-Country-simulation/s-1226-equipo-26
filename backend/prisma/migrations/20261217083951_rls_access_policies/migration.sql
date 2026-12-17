
BEGIN;

-- =============================================
-- ED-113: VISITAS, PASES QR Y EVENTOS DE ACCESO
-- =============================================

-- 1. Permisos de lectura.

GRANT SELECT ON TABLE
    public.visits,
    public.access_events
TO ediflow_app;


-- =============================================
-- 2. PROTEGER COLUMNAS SENSIBLES DE QR PASSES
-- =============================================

REVOKE SELECT ON TABLE public.qr_passes
FROM ediflow_app;

GRANT SELECT (
    id,
    org_id,
    building_id,
    unit_id,
    visit_id,
    valid_from,
    valid_to,
    used_at,
    status
)
ON public.qr_passes
TO ediflow_app;


-- =============================================
-- 3. POLITICAS RLS PARA VISITS
-- =============================================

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
            date_trunc('day', now(), 'UTC')
            + interval '24 hours'

        AND valid_to >
            date_trunc('day', now(), 'UTC')
    )
);


-- =============================================
-- 4. POLITICAS RLS PARA QR PASSES
-- =============================================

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
                date_trunc('day', now(), 'UTC')
                + interval '24 hours'

            AND valid_to >
                date_trunc('day', now(), 'UTC')
        )
    )
);


-- =============================================
-- 5. POLITICAS RLS PARA ACCESS EVENTS
-- =============================================

CREATE POLICY app_access_events_select
ON public.access_events
FOR SELECT
TO ediflow_app
USING (
    -- Administrador: historial de accesos
    -- de toda su organizacion.

    ediflow_private.has_org_role(
        org_id,
        'admin'
    )

    OR

    -- Porteria: registros de los edificios
    -- donde tiene un turno vigente.

    ediflow_private.can_access_building(
        org_id,
        building_id,
        'porter'
    )

    OR

    -- Residente: registros de acceso
    -- correspondientes a sus unidades.

    ediflow_private.can_access_unit(
        org_id,
        building_id,
        unit_id,
        'resident'
    )
);

COMMIT;

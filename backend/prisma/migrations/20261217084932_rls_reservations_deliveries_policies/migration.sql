
BEGIN;

-- =============================================
-- ED-113: ESPACIOS, RESERVAS Y ENTREGAS
-- =============================================

-- 1. Permisos generales de lectura.

GRANT SELECT ON TABLE
    public.spaces,
    public.reservations
TO ediflow_app;


-- =============================================
-- 2. PROTEGER EL HASH DE RETIRO
-- =============================================

REVOKE SELECT ON TABLE public.deliveries
FROM ediflow_app;

GRANT SELECT (
    id,
    org_id,
    building_id,
    unit_id,
    received_by_staff_id,
    picked_up_by_staff_id,
    description,
    carrier,
    tracking_number,
    status,
    received_at,
    notified_at,
    picked_up_at,
    pickup_method
)
ON public.deliveries
TO ediflow_app;


-- =============================================
-- 3. POLITICA RLS PARA SPACES
-- =============================================

CREATE POLICY app_spaces_select
ON public.spaces
FOR SELECT
TO ediflow_app
USING (
    -- Administrador: espacios de su organizacion,
    -- incluyendo espacios inactivos.

    ediflow_private.has_org_role(
        org_id,
        'admin'
    )

    OR

    -- Porteria y residentes: espacios activos
    -- de edificios autorizados.

    (
        is_active = true

        AND (
            ediflow_private.can_access_building(
                org_id,
                building_id,
                'porter'
            )

            OR ediflow_private.can_access_building(
                org_id,
                building_id,
                'resident'
            )
        )
    )
);


-- =============================================
-- 4. POLITICA RLS PARA RESERVATIONS
-- =============================================

CREATE POLICY app_reservations_select
ON public.reservations
FOR SELECT
TO ediflow_app
USING (
    -- Administrador: reservas de su organizacion.

    ediflow_private.has_org_role(
        org_id,
        'admin'
    )

    OR

    -- Porteria: reservas de edificios
    -- donde tiene un turno vigente.

    ediflow_private.can_access_building(
        org_id,
        building_id,
        'porter'
    )

    OR

    -- Residente: reservas de sus propias unidades.

    ediflow_private.can_access_unit(
        org_id,
        building_id,
        unit_id,
        'resident'
    )
);


-- =============================================
-- 5. POLITICA RLS PARA DELIVERIES
-- =============================================

CREATE POLICY app_deliveries_select
ON public.deliveries
FOR SELECT
TO ediflow_app
USING (
    -- Administrador: entregas de su organizacion.

    ediflow_private.has_org_role(
        org_id,
        'admin'
    )

    OR

    -- Porteria: entregas de edificios
    -- donde tiene un turno vigente.

    ediflow_private.can_access_building(
        org_id,
        building_id,
        'porter'
    )

    OR

    -- Residente: entregas correspondientes
    -- exclusivamente a sus unidades.

    ediflow_private.can_access_unit(
        org_id,
        building_id,
        unit_id,
        'resident'
    )
);

COMMIT;

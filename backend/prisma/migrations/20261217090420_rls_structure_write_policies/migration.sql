
BEGIN;

-- =============================================
-- ED-113: ESCRITURAS ADMINISTRATIVAS
-- BUILDINGS, TOWERS Y UNITS
-- =============================================


-- =============================================
-- 1. AJUSTAR LAS POLITICAS DE LECTURA
-- =============================================

-- El administrador necesita consultar tambien
-- los registros inactivos de su organizacion.

ALTER POLICY app_buildings_select
ON public.buildings
USING (
    ediflow_private.has_org_role(
        org_id, 'admin'
    )

    OR ediflow_private.can_access_building(
        org_id, id, 'porter'
    )

    OR ediflow_private.can_access_building(
        org_id, id, 'resident'
    )
);


ALTER POLICY app_towers_select
ON public.towers
USING (
    ediflow_private.has_org_role(
        org_id, 'admin'
    )

    OR (
        is_active = true

        AND (
            ediflow_private.can_access_tower(
                org_id, building_id, id, 'porter'
            )

            OR ediflow_private.can_access_tower(
                org_id, building_id, id, 'resident'
            )
        )
    )
);


ALTER POLICY app_units_select
ON public.units
USING (
    ediflow_private.has_org_role(
        org_id, 'admin'
    )

    OR ediflow_private.can_access_unit(
        org_id, building_id, id, 'porter'
    )

    OR ediflow_private.can_access_unit(
        org_id, building_id, id, 'resident'
    )
);


-- =============================================
-- 2. PERMISOS DE BUILDINGS
-- =============================================

GRANT INSERT (
    id,
    org_id,
    name,
    address,
    is_active
)
ON public.buildings
TO ediflow_app;

GRANT UPDATE (
    name,
    address,
    is_active
)
ON public.buildings
TO ediflow_app;


-- =============================================
-- 3. POLITICA INSERT DE BUILDINGS
-- =============================================

CREATE POLICY app_buildings_insert
ON public.buildings
FOR INSERT
TO ediflow_app
WITH CHECK (
    ediflow_private.has_org_role(
        org_id,
        'admin'
    )
);


-- =============================================
-- 4. POLITICA UPDATE DE BUILDINGS
-- =============================================

CREATE POLICY app_buildings_update
ON public.buildings
FOR UPDATE
TO ediflow_app
USING (
    ediflow_private.has_org_role(
        org_id,
        'admin'
    )
)
WITH CHECK (
    ediflow_private.has_org_role(
        org_id,
        'admin'
    )
);


-- =============================================
-- 5. PERMISOS DE TOWERS
-- =============================================

GRANT INSERT (
    id,
    org_id,
    building_id,
    name,
    is_active
)
ON public.towers
TO ediflow_app;

GRANT UPDATE (
    name,
    is_active
)
ON public.towers
TO ediflow_app;


-- =============================================
-- 6. POLITICA INSERT DE TOWERS
-- =============================================

CREATE POLICY app_towers_insert
ON public.towers
FOR INSERT
TO ediflow_app
WITH CHECK (
    ediflow_private.has_org_role(
        org_id,
        'admin'
    )

    AND ediflow_private.can_access_building(
        org_id,
        building_id,
        'admin'
    )
);


-- =============================================
-- 7. POLITICA UPDATE DE TOWERS
-- =============================================

CREATE POLICY app_towers_update
ON public.towers
FOR UPDATE
TO ediflow_app
USING (
    ediflow_private.has_org_role(
        org_id,
        'admin'
    )
)
WITH CHECK (
    ediflow_private.has_org_role(
        org_id,
        'admin'
    )
);


-- =============================================
-- 8. PERMISOS DE UNITS
-- =============================================

GRANT INSERT (
    id,
    org_id,
    building_id,
    tower_id,
    code,
    is_active
)
ON public.units
TO ediflow_app;

GRANT UPDATE (
    code,
    is_active
)
ON public.units
TO ediflow_app;


-- =============================================
-- 9. POLITICA INSERT DE UNITS
-- =============================================

CREATE POLICY app_units_insert
ON public.units
FOR INSERT
TO ediflow_app
WITH CHECK (
    ediflow_private.has_org_role(
        org_id,
        'admin'
    )

    -- El edificio debe estar activo.

    AND ediflow_private.can_access_building(
        org_id,
        building_id,
        'admin'
    )

    -- Una unidad puede no tener torre.
    -- Si tiene torre, debe pertenecer al
    -- edificio y estar activa.

    AND (
        tower_id IS NULL

        OR EXISTS (
            SELECT 1
            FROM public.towers t

            WHERE t.id = units.tower_id

              AND t.org_id = units.org_id

              AND t.building_id =
                  units.building_id

              AND t.is_active = true
        )
    )
);


-- =============================================
-- 10. POLITICA UPDATE DE UNITS
-- =============================================

CREATE POLICY app_units_update
ON public.units
FOR UPDATE
TO ediflow_app
USING (
    ediflow_private.has_org_role(
        org_id,
        'admin'
    )
)
WITH CHECK (
    ediflow_private.has_org_role(
        org_id,
        'admin'
    )
);


-- =============================================
-- 11. PROHIBIR BORRADO FISICO
-- =============================================

REVOKE DELETE, TRUNCATE
ON TABLE
    public.buildings,
    public.towers,
    public.units
FROM
    PUBLIC,
    anon,
    authenticated,
    ediflow_app;

COMMIT;

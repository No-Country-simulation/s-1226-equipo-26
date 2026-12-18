
BEGIN;

-- =============================================
-- ED-113: ESCRITURAS DE PERSONAS, PERSONAL,
-- TURNOS Y MEMBRESIAS
-- =============================================


-- =============================================
-- 1. PEOPLE
-- =============================================

GRANT INSERT (
    id,
    org_id,
    full_name,
    email,
    phone,
    is_active
)
ON public.people
TO ediflow_app;

GRANT UPDATE (
    full_name,
    email,
    phone,
    is_active
)
ON public.people
TO ediflow_app;


CREATE POLICY app_people_insert
ON public.people
FOR INSERT
TO ediflow_app
WITH CHECK (
    ediflow_private.has_org_role(
        org_id,
        'admin'
    )
);


CREATE POLICY app_people_update
ON public.people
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
-- 2. STAFF
-- =============================================

GRANT INSERT (
    id,
    org_id,
    building_id,
    person_id,
    position,
    is_active
)
ON public.staff
TO ediflow_app;

GRANT UPDATE (
    position,
    is_active
)
ON public.staff
TO ediflow_app;


CREATE POLICY app_staff_insert
ON public.staff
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

    AND EXISTS (
        SELECT 1
        FROM public.people p
        WHERE p.id = staff.person_id
          AND p.org_id = staff.org_id
          AND p.is_active = true
    )
);


CREATE POLICY app_staff_update
ON public.staff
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
-- 3. SHIFTS
-- =============================================

GRANT INSERT (
    id,
    org_id,
    building_id,
    staff_id,
    starts_at,
    ends_at
)
ON public.shifts
TO ediflow_app;

GRANT UPDATE (
    starts_at,
    ends_at
)
ON public.shifts
TO ediflow_app;


CREATE POLICY app_shifts_insert
ON public.shifts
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

    AND EXISTS (
        SELECT 1
        FROM public.staff st

        INNER JOIN public.people p
            ON p.id = st.person_id
            AND p.org_id = st.org_id

        WHERE st.id = shifts.staff_id
          AND st.org_id = shifts.org_id
          AND st.building_id = shifts.building_id
          AND st.is_active = true
          AND p.is_active = true
    )
);


CREATE POLICY app_shifts_update
ON public.shifts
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
-- 4. UNIT MEMBERSHIPS
-- =============================================

GRANT INSERT (
    id,
    org_id,
    building_id,
    unit_id,
    person_id,
    role,
    valid_from,
    valid_to
)
ON public.unit_memberships
TO ediflow_app;

GRANT UPDATE (
    valid_from,
    valid_to
)
ON public.unit_memberships
TO ediflow_app;


CREATE POLICY app_unit_memberships_insert
ON public.unit_memberships
FOR INSERT
TO ediflow_app
WITH CHECK (
    ediflow_private.has_org_role(
        org_id,
        'admin'
    )

    AND ediflow_private.can_access_unit(
        org_id,
        building_id,
        unit_id,
        'admin'
    )

    AND EXISTS (
        SELECT 1
        FROM public.people p

        WHERE p.id = unit_memberships.person_id
          AND p.org_id = unit_memberships.org_id
          AND p.is_active = true
    )
);


CREATE POLICY app_unit_memberships_update
ON public.unit_memberships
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
-- 5. PROHIBIR BORRADO FISICO
-- =============================================

REVOKE DELETE, TRUNCATE
ON TABLE
    public.people,
    public.staff,
    public.shifts,
    public.unit_memberships
FROM
    PUBLIC,
    anon,
    authenticated,
    ediflow_app;


-- =============================================
-- 6. PROTEGER LA GESTION DE IDENTIDADES
-- =============================================

REVOKE INSERT, UPDATE, DELETE, TRUNCATE
ON TABLE
    public.accounts,
    public.account_roles,
    public.roles
FROM
    PUBLIC,
    anon,
    authenticated,
    ediflow_app;

COMMIT;

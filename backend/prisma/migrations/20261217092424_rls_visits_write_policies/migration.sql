
BEGIN;

-- =============================================
-- ED-113: ESCRITURAS Y SEGURIDAD DE VISITAS
-- =============================================

-- 1. Privilegios de escritura.

GRANT INSERT (
    id,
    org_id,
    building_id,
    unit_id,
    authorized_by_person_id,
    visitor_name,
    reason,
    valid_from,
    valid_to,
    recurrence,
    status
)
ON public.visits
TO ediflow_app;

GRANT UPDATE (
    visitor_name,
    reason,
    valid_from,
    valid_to,
    recurrence,
    status
)
ON public.visits
TO ediflow_app;


-- =============================================
-- 2. POLITICA INSERT
-- =============================================

CREATE POLICY app_visits_insert
ON public.visits
FOR INSERT
TO ediflow_app
WITH CHECK (

    status = 'programada'

    -- El autor debe ser la persona autenticada.

    AND EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = visits.org_id
          AND a.person_id =
              visits.authorized_by_person_id
    )

    AND (
        -- Administrador: unidades activas
        -- de su organizacion.

        ediflow_private.can_access_unit(
            org_id,
            building_id,
            unit_id,
            'admin'
        )

        OR

        -- Residente: sus unidades activas.

        ediflow_private.can_access_unit(
            org_id,
            building_id,
            unit_id,
            'resident'
        )
    )
);


-- =============================================
-- 3. POLITICA UPDATE
-- =============================================

CREATE POLICY app_visits_update
ON public.visits
FOR UPDATE
TO ediflow_app

USING (

    status = 'programada'

    AND (
        ediflow_private.has_org_role(
            org_id,
            'admin'
        )

        OR (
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
                  AND a.person_id =
                      visits.authorized_by_person_id
            )
        )
    )
)

WITH CHECK (

    status IN ('programada', 'cancelada')

    AND (
        (
            ediflow_private.has_org_role(
                org_id,
                'admin'
            )

            AND (
                status = 'cancelada'

                OR ediflow_private.can_access_unit(
                    org_id,
                    building_id,
                    unit_id,
                    'admin'
                )
            )
        )

        OR (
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
                  AND a.person_id =
                      visits.authorized_by_person_id
            )
        )
    )
);


-- =============================================
-- 4. PROTEGER TRANSICIONES Y EDICIONES
-- =============================================

CREATE FUNCTION
    ediflow_private.enforce_visit_app_update()

RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$

DECLARE
    details_changed boolean;

BEGIN

    -- Las operaciones internas privilegiadas
    -- tendran sus propios controles.
    -- Este trigger limita las escrituras
    -- ordinarias del rol de aplicacion.

    IF current_user <> 'ediflow_app' THEN
        RETURN NEW;
    END IF;

    IF OLD.status <> 'programada'
       OR NEW.status NOT IN (
           'programada',
           'cancelada'
       )
    THEN
        RAISE EXCEPTION
            'Transicion de visita no autorizada'
        USING ERRCODE = '42501';
    END IF;

    details_changed :=
        NEW.visitor_name IS DISTINCT FROM
            OLD.visitor_name

        OR NEW.reason IS DISTINCT FROM
            OLD.reason

        OR NEW.valid_from IS DISTINCT FROM
            OLD.valid_from

        OR NEW.valid_to IS DISTINCT FROM
            OLD.valid_to

        OR NEW.recurrence IS DISTINCT FROM
            OLD.recurrence;

    -- Una cancelacion no puede modificar
    -- simultaneamente los datos de la visita.

    IF NEW.status = 'cancelada'
       AND details_changed
    THEN
        RAISE EXCEPTION
            'No se permite editar datos al cancelar'
        USING ERRCODE = '42501';
    END IF;

    -- Si ya existen pases, no modificar
    -- los detalles de la visita.

    IF details_changed AND EXISTS (
        SELECT 1
        FROM public.qr_passes q
        WHERE q.visit_id = OLD.id
          AND q.org_id = OLD.org_id
          AND q.building_id = OLD.building_id
          AND q.unit_id = OLD.unit_id
    )
    THEN
        RAISE EXCEPTION
            'La visita ya tiene pases generados'
        USING ERRCODE = '42501';
    END IF;

    RETURN NEW;

END;
$$;


-- =============================================
-- 5. REGISTRAR TRIGGER
-- =============================================

CREATE TRIGGER visits_app_update_guard

BEFORE UPDATE ON public.visits

FOR EACH ROW

EXECUTE FUNCTION
    ediflow_private.enforce_visit_app_update();


REVOKE ALL
ON FUNCTION
    ediflow_private.enforce_visit_app_update()
FROM
    PUBLIC,
    anon,
    authenticated,
    service_role;


-- =============================================
-- 6. PROHIBIR BORRADO FISICO
-- =============================================

REVOKE DELETE, TRUNCATE
ON public.visits
FROM
    PUBLIC,
    anon,
    authenticated,
    ediflow_app;

COMMIT;

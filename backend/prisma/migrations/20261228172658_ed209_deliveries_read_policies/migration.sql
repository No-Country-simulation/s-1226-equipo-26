BEGIN;

-- =============================================
-- ED-209: AUTORIZACION DE DELIVERIES
-- PER-5 Y PERSONAS AUTORIZADAS PARA RETIRAR
-- =============================================


-- =============================================
-- 1. PROTEGER ESCRITURAS DIRECTAS
-- =============================================

REVOKE INSERT, UPDATE, DELETE, TRUNCATE
ON TABLE public.deliveries, public.attachments
FROM PUBLIC, anon, authenticated, ediflow_app;


-- =============================================
-- 2. PERMISOS DE LECTURA DE NUEVAS COLUMNAS
-- =============================================

GRANT SELECT (
    type,
    picked_up_by_person_id,
    picked_up_by_person_name
)
ON public.deliveries
TO ediflow_app;


-- Los datos internos de validacion
-- no se exponen al backend ordinario.

REVOKE SELECT (
    pickup_code_hash,
    pickup_failed_attempts,
    pickup_attempt_window_started_at
)
ON public.deliveries
FROM ediflow_app;


-- =============================================
-- 3. PERMISOS DEL LECTOR INTERNO
-- =============================================

-- El lector ya dispone de acceso
-- a identificadores y vigencia de membresias.

GRANT SELECT (role)
ON public.unit_memberships
TO ediflow_rls_reader;


GRANT SELECT (
    id,
    org_id,
    building_id,
    unit_id,
    status
)
ON public.deliveries
TO ediflow_rls_reader;


-- El lector solo consulta entregas para resolver
-- operaciones autorizadas de porteria.

CREATE POLICY rls_reader_deliveries_pickup
ON public.deliveries

FOR SELECT
TO ediflow_rls_reader

USING (

    unit_id IS NOT NULL

    AND status <> 'retirado'

    AND ediflow_private.can_access_building(
        org_id,
        building_id,
        'porter'
    )

);


-- =============================================
-- 4. PREPARAR FUNCIONES PRIVADAS
-- =============================================

GRANT CREATE ON SCHEMA ediflow_private
TO ediflow_rls_reader;

SET LOCAL ROLE ediflow_rls_reader;


-- =============================================
-- 5. PERSONAS ELEGIBLES DE UNA UNIDAD
-- =============================================

-- Funcion interna.
-- No se concede EXECUTE a ediflow_app.
--
-- REG-7:
-- La persona debe tener membresia vigente.
--
-- PER-5:
-- Si existe un inquilino vigente,
-- los propietarios quedan excluidos.

CREATE FUNCTION ediflow_private.delivery_eligible_people(

    p_org_id uuid,
    p_building_id uuid,
    p_unit_id uuid

)

RETURNS TABLE (

    person_id uuid,
    full_name text

)

LANGUAGE sql

STABLE

SECURITY DEFINER

SET search_path = pg_catalog, pg_temp

AS $$

    WITH local_day AS (

        SELECT (
            now() AT TIME ZONE
                'America/Argentina/Buenos_Aires'
        )::date AS today

    )

    SELECT DISTINCT

        p.id,
        p.full_name

    FROM public.unit_memberships m

    INNER JOIN public.people p

        ON p.id = m.person_id

        AND p.org_id = m.org_id

    INNER JOIN public.units u

        ON u.id = m.unit_id

        AND u.org_id = m.org_id

        AND u.building_id = m.building_id

    INNER JOIN public.buildings b

        ON b.id = u.building_id

        AND b.org_id = u.org_id

    CROSS JOIN local_day d

    WHERE m.org_id = p_org_id

      AND m.building_id = p_building_id

      AND m.unit_id = p_unit_id

      AND p.is_active = true

      AND u.is_active = true

      AND b.is_active = true

      AND m.valid_from <= d.today

      AND (

          m.valid_to IS NULL

          OR m.valid_to > d.today

      )

      AND (

          -- Los inquilinos vigentes
          -- siempre pueden ser elegibles.

          m.role = 'tenant'

          OR

          -- El propietario solo es elegible
          -- cuando no existe un alquiler vigente.

          (

              m.role = 'owner'

              AND NOT EXISTS (

                  SELECT 1

                  FROM public.unit_memberships tenant

                  WHERE tenant.org_id = m.org_id

                    AND tenant.building_id = m.building_id

                    AND tenant.unit_id = m.unit_id

                    AND tenant.role = 'tenant'

                    AND tenant.valid_from <= d.today

                    AND (

                        tenant.valid_to IS NULL

                        OR tenant.valid_to > d.today

                    )

              )

          )

      );

$$;


-- =============================================
-- 6. AUTORIZACION DE LECTURA DEL RESIDENTE
-- =============================================

-- La identidad siempre se obtiene
-- del contexto autenticado.
-- No se recibe un person_id del cliente.

CREATE FUNCTION ediflow_private.can_access_delivery_unit(

    p_org_id uuid,
    p_building_id uuid,
    p_unit_id uuid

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

        INNER JOIN

            ediflow_private.delivery_eligible_people(

                p_org_id,
                p_building_id,
                p_unit_id

            ) eligible

            ON eligible.person_id = a.person_id

        WHERE a.org_id = p_org_id

          AND 'resident' = ANY(a.app_roles)

          AND p_unit_id IS NOT NULL

    );

$$;


-- =============================================
-- 7. CONSULTAR PERSONAS AUTORIZADAS
-- =============================================

-- Porteria solamente recibe identificador
-- y nombre de los residentes elegibles.

CREATE FUNCTION ediflow_private.list_delivery_pickup_eligible(

    p_delivery_id uuid

)

RETURNS TABLE (

    person_id uuid,
    full_name text

)

LANGUAGE plpgsql

STABLE

SECURITY DEFINER

SET search_path = pg_catalog, pg_temp

AS $$

DECLARE

    v_org_id uuid;
    v_building_id uuid;
    v_unit_id uuid;

BEGIN

    SELECT

        d.org_id,
        d.building_id,
        d.unit_id

    INTO

        v_org_id,
        v_building_id,
        v_unit_id

    FROM public.deliveries d

    WHERE d.id = p_delivery_id

      AND d.unit_id IS NOT NULL

      AND d.status <> 'retirado'

      AND ediflow_private.can_access_building(

          d.org_id,
          d.building_id,
          'porter'

      );


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Entrega no accesible'

        USING ERRCODE = '42501';

    END IF;


    RETURN QUERY

    SELECT

        eligible.person_id,
        eligible.full_name

    FROM ediflow_private.delivery_eligible_people(

        v_org_id,
        v_building_id,
        v_unit_id

    ) eligible

    ORDER BY

        eligible.full_name,
        eligible.person_id;

END;

$$;


-- =============================================
-- 8. PROTEGER FUNCIONES PRIVADAS
-- =============================================

REVOKE ALL ON FUNCTION

    ediflow_private.delivery_eligible_people(
        uuid, uuid, uuid
    ),

    ediflow_private.can_access_delivery_unit(
        uuid, uuid, uuid
    ),

    ediflow_private.list_delivery_pickup_eligible(
        uuid
    )

FROM PUBLIC, anon, authenticated, service_role, ediflow_app;


-- Solo las funciones que comprueban al actor
-- se exponen al backend.

GRANT EXECUTE ON FUNCTION

    ediflow_private.can_access_delivery_unit(
        uuid, uuid, uuid
    ),

    ediflow_private.list_delivery_pickup_eligible(
        uuid
    )

TO ediflow_app;


RESET ROLE;


REVOKE CREATE ON SCHEMA ediflow_private
FROM ediflow_rls_reader;


-- =============================================
-- 9. ACTUALIZAR RLS DE DELIVERIES
-- =============================================

ALTER POLICY app_deliveries_select
ON public.deliveries

USING (

    -- Administracion: la organizacion.

    ediflow_private.has_org_role(
        org_id,
        'admin'
    )

    OR

    -- Porteria: edificio con turno vigente.

    ediflow_private.can_access_building(
        org_id,
        building_id,
        'porter'
    )

    OR

    -- Residentes: unidad autorizada
    -- aplicando la prioridad del inquilino.

    (

        unit_id IS NOT NULL

        AND ediflow_private.can_access_delivery_unit(
            org_id,
            building_id,
            unit_id
        )

    )

);

COMMIT;

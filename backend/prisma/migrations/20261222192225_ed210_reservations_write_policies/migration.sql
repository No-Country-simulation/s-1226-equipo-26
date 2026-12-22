BEGIN;

-- =============================================
-- ED-210: SEGURIDAD DE ESCRITURA DE RESERVAS
-- =============================================


-- =============================================
-- 1. PROTEGER CLIENTES DIRECTOS
-- =============================================

REVOKE INSERT, UPDATE, DELETE, TRUNCATE
ON TABLE public.reservations
FROM PUBLIC, anon, authenticated;


-- =============================================
-- 2. PERMISOS MINIMOS DEL BACKEND
-- =============================================

GRANT INSERT (
    id,
    org_id,
    building_id,
    unit_id,
    space_id,
    reserved_by_person_id,
    starts_at,
    ends_at,
    guest_count
)
ON TABLE public.reservations
TO ediflow_app;

-- Solo se permite solicitar un cambio de estado.
-- La fecha de cancelacion se genera en PostgreSQL.

GRANT UPDATE (
    status
)
ON TABLE public.reservations
TO ediflow_app;

REVOKE DELETE, TRUNCATE
ON TABLE public.reservations
FROM ediflow_app;


-- =============================================
-- 3. CREACION DE RESERVAS
-- =============================================

CREATE POLICY app_reservations_insert
ON public.reservations

FOR INSERT
TO ediflow_app

WITH CHECK (

    status = 'confirmada'

    AND cancelled_at IS NULL

    -- El autor debe coincidir con la identidad real.

    AND EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a

        WHERE a.org_id = reservations.org_id
          AND a.person_id =
              reservations.reserved_by_person_id

          AND 'resident' = ANY(a.app_roles)
    )

    -- La unidad debe estar autorizada.

    AND ediflow_private.can_access_unit(
        org_id,
        building_id,
        unit_id,
        'resident'
    )

    -- El espacio debe estar activo y pertenecer
    -- al mismo edificio.

    AND EXISTS (
        SELECT 1
        FROM public.spaces s

        WHERE s.id = reservations.space_id
          AND s.org_id = reservations.org_id
          AND s.building_id = reservations.building_id
          AND s.is_active = true
    )
);


-- =============================================
-- 4. CANCELACION DE RESERVAS
-- =============================================

CREATE POLICY app_reservations_update

ON public.reservations

FOR UPDATE
TO ediflow_app

USING (

    status = 'confirmada'

    AND (

        -- Administrador de la organizacion.

        ediflow_private.has_org_role(
            org_id,
            'admin'
        )

        OR

        -- Residente autor con membresia vigente.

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

                WHERE a.org_id = reservations.org_id
                  AND a.person_id =
                      reservations.reserved_by_person_id

                  AND 'resident' = ANY(a.app_roles)
            )
        )
    )
)

WITH CHECK (

    status = 'cancelada'

    AND cancelled_at IS NOT NULL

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
                FROM ediflow_private.current_account() a

                WHERE a.org_id = reservations.org_id
                  AND a.person_id =
                      reservations.reserved_by_person_id

                  AND 'resident' = ANY(a.app_roles)
            )
        )
    )
);

-- =============================================
-- 5. CONTROLAR TRANSICIONES
-- =============================================

CREATE FUNCTION
    ediflow_private.enforce_reservation_app_update()

RETURNS trigger

LANGUAGE plpgsql
SECURITY INVOKER

SET search_path = pg_catalog, pg_temp

AS $$

BEGIN

    -- Las operaciones internas privilegiadas
    -- conservan sus controles independientes.

    IF current_user <> 'ediflow_app' THEN
        RETURN NEW;
    END IF;

    -- La unica transicion permitida desde
    -- el backend ordinario es:
    -- confirmada -> cancelada.

    IF OLD.status <> 'confirmada'
       OR NEW.status <> 'cancelada'
    THEN

        RAISE EXCEPTION
            'Transicion de reserva no autorizada'

        USING ERRCODE = '42501';

    END IF;

    -- La fecha se genera en la base de datos.
    -- No puede ser enviada por el cliente.

    NEW.cancelled_at := statement_timestamp();

    RETURN NEW;

END;

$$;


-- =============================================
-- 6. REGISTRAR TRIGGER
-- =============================================

CREATE TRIGGER reservations_app_update_guard

BEFORE UPDATE
ON public.reservations

FOR EACH ROW

EXECUTE FUNCTION
    ediflow_private.enforce_reservation_app_update();


REVOKE ALL
ON FUNCTION
    ediflow_private.enforce_reservation_app_update()
FROM PUBLIC, anon, authenticated, service_role;

-- =============================================
-- 7. DISPONIBILIDAD SIN EXPONER RESERVAS AJENAS
-- =============================================

GRANT SELECT (
    id,
    org_id,
    building_id,
    is_active
)
ON TABLE public.spaces
TO ediflow_rls_reader;

GRANT SELECT (
    org_id,
    building_id,
    space_id,
    starts_at,
    ends_at,
    status
)
ON TABLE public.reservations
TO ediflow_rls_reader;


-- =============================================
-- 8. POLITICAS DEL LECTOR INTERNO
-- =============================================

CREATE POLICY rls_reader_spaces_availability
ON public.spaces

FOR SELECT
TO ediflow_rls_reader

USING (

    is_active = true

    AND (

        ediflow_private.can_access_building(
            org_id,
            building_id,
            'admin'
        )

        OR ediflow_private.can_access_building(
            org_id,
            building_id,
            'resident'
        )

        OR ediflow_private.can_access_building(
            org_id,
            building_id,
            'porter'
        )
    )
);


CREATE POLICY rls_reader_reservations_availability
ON public.reservations

FOR SELECT
TO ediflow_rls_reader

USING (

    status <> 'cancelada'

    AND (

        ediflow_private.can_access_building(
            org_id,
            building_id,
            'admin'
        )

        OR ediflow_private.can_access_building(
            org_id,
            building_id,
            'resident'
        )

        OR ediflow_private.can_access_building(
            org_id,
            building_id,
            'porter'
        )
    )
);


-- =============================================
-- 9. FUNCION DE DISPONIBILIDAD
-- =============================================

GRANT CREATE
ON SCHEMA ediflow_private
TO ediflow_rls_reader;

SET LOCAL ROLE ediflow_rls_reader;


CREATE FUNCTION
    ediflow_private.list_space_availability(
        p_space_id uuid,
        p_from timestamptz,
        p_to timestamptz
    )

RETURNS TABLE (
    starts_at timestamptz,
    ends_at timestamptz
)

LANGUAGE plpgsql

STABLE

SECURITY DEFINER

SET search_path = pg_catalog, pg_temp

AS $$

DECLARE

    v_org_id uuid;
    v_building_id uuid;

BEGIN

    -- Validar el intervalo solicitado.

    IF p_from IS NULL
       OR p_to IS NULL
       OR NOT isfinite(p_from)
       OR NOT isfinite(p_to)
    THEN

        RAISE EXCEPTION
            'Intervalo de disponibilidad invalido'

        USING ERRCODE = '22023';

    END IF;

    IF p_to <= p_from
       OR p_to - p_from > interval '62 days'
    THEN

        RAISE EXCEPTION
            'Intervalo de disponibilidad invalido'

        USING ERRCODE = '22023';

    END IF;


    -- Resolver exclusivamente un espacio activo
    -- dentro del ambito autorizado.

    SELECT
        s.org_id,
        s.building_id

    INTO
        v_org_id,
        v_building_id

    FROM public.spaces s

    WHERE s.id = p_space_id
      AND s.is_active = true

      AND (

          ediflow_private.can_access_building(
              s.org_id,
              s.building_id,
              'admin'
          )

          OR ediflow_private.can_access_building(
              s.org_id,
              s.building_id,
              'resident'
          )

          OR ediflow_private.can_access_building(
              s.org_id,
              s.building_id,
              'porter'
          )
      );


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Espacio no accesible'

        USING ERRCODE = '42501';

    END IF;


    -- Devolver solamente las franjas ocupadas.
    -- Recortar al intervalo solicitado.

    RETURN QUERY

    SELECT

        GREATEST(r.starts_at, p_from),

        LEAST(r.ends_at, p_to)

    FROM public.reservations r

    WHERE r.space_id = p_space_id

      AND r.org_id = v_org_id

      AND r.building_id = v_building_id

      AND r.status <> 'cancelada'

      AND r.starts_at < p_to

      AND r.ends_at > p_from

    ORDER BY
        r.starts_at,
        r.ends_at;

END;

$$;


-- =============================================
-- 10. RESTRINGIR LA EJECUCION
-- =============================================

REVOKE ALL

ON FUNCTION
    ediflow_private.list_space_availability(
        uuid,
        timestamptz,
        timestamptz
    )

FROM PUBLIC, anon, authenticated, service_role;


GRANT EXECUTE

ON FUNCTION
    ediflow_private.list_space_availability(
        uuid,
        timestamptz,
        timestamptz
    )

TO ediflow_app;


RESET ROLE;


REVOKE CREATE
ON SCHEMA ediflow_private
FROM ediflow_rls_reader;


COMMIT;

BEGIN;


-- =============================================
-- ED-209: RETIRO SEGURO DE DELIVERIES
-- =============================================

-- Validar que el receptor pueda utilizar el codigo de retiro.

GRANT CREATE
ON SCHEMA ediflow_private
TO ediflow_rls_reader;

SET LOCAL ROLE ediflow_rls_reader;

CREATE FUNCTION ediflow_private.delivery_person_has_account(
    p_person_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1

        FROM public.accounts a

        JOIN public.account_roles ar
          ON ar.org_id = a.org_id
         AND ar.account_id = a.id

        JOIN public.roles r
          ON r.code = ar.role_code

        JOIN public.people p
          ON p.org_id = a.org_id
         AND p.id = a.person_id

        JOIN ediflow_private.current_account() actor
          ON actor.org_id = a.org_id

        WHERE a.person_id = p_person_id
          AND a.is_active = true
          AND p.is_active = true
          AND r.is_active = true
          AND r.code = 'resident'
          AND 'porter' = ANY(actor.app_roles)
    );
$$;

REVOKE ALL
ON FUNCTION ediflow_private.delivery_person_has_account(uuid)
FROM PUBLIC, anon, authenticated, service_role, ediflow_app;

GRANT EXECUTE
ON FUNCTION ediflow_private.delivery_person_has_account(uuid)
TO ediflow_delivery_writer;

RESET ROLE;

REVOKE CREATE
ON SCHEMA ediflow_private
FROM ediflow_rls_reader;

-- =============================================
-- 1. AUTORIZACION DE PERSONAS ELEGIBLES
-- =============================================

SET LOCAL ROLE ediflow_rls_reader;

GRANT EXECUTE ON FUNCTION
    ediflow_private.delivery_eligible_people(
        uuid, uuid, uuid
    )
TO ediflow_delivery_writer;

RESET ROLE;


-- =============================================
-- 2. PERMISOS MINIMOS DE RETIRO
-- =============================================

GRANT SELECT (
    pickup_code_hash,
    pickup_failed_attempts,
    pickup_attempt_window_started_at
)
ON public.deliveries
TO ediflow_delivery_writer;


GRANT UPDATE (
    picked_up_by_staff_id,
    picked_up_by_person_id,
    picked_up_by_person_name,
    picked_up_at,
    pickup_method,
    pickup_failed_attempts,
    pickup_attempt_window_started_at
)
ON public.deliveries
TO ediflow_delivery_writer;


-- =============================================
-- 3. AUTORIZAR ADJUNTO DE FIRMA
-- =============================================

ALTER POLICY delivery_writer_attachments_insert
ON public.attachments

WITH CHECK (

    delivery_id IS NOT NULL

    AND ticket_id IS NULL

    AND kind IN (
        'photo',
        'signature'
    )

    AND bucket = 'deliveries'

    AND EXISTS (

        SELECT 1

        FROM ediflow_private.current_account() a

        WHERE a.org_id = attachments.org_id

          AND a.person_id =
              attachments.uploaded_by_person_id

          AND 'porter' = ANY(a.app_roles)

    )

    AND EXISTS (

        SELECT 1

        FROM public.deliveries d

        WHERE d.id = attachments.delivery_id

          AND d.org_id = attachments.org_id

          AND d.building_id = attachments.building_id

          AND d.unit_id IS NOT DISTINCT FROM
              attachments.unit_id

          AND d.status <> 'retirado'

    )

);


-- =============================================
-- 4. PREPARAR FUNCIONES
-- =============================================

GRANT CREATE ON SCHEMA ediflow_private
TO ediflow_delivery_writer;

SET LOCAL ROLE ediflow_delivery_writer;


-- =============================================
-- 5. VALIDAR IDENTIDAD Y ESTADO DEL RETIRO
-- =============================================

CREATE FUNCTION ediflow_private.delivery_pickup_identity(

    p_delivery_id uuid,

    p_person_id uuid

)

RETURNS TABLE (

    org_id uuid,

    building_id uuid,

    unit_id uuid,

    staff_id uuid,

    pickup_person_id uuid,

    pickup_person_name text,

    actor_person_id uuid

)

LANGUAGE plpgsql

VOLATILE

SECURITY INVOKER

SET search_path = pg_catalog, pg_temp

AS $$

DECLARE

    v_delivery record;

    v_actor record;

    v_name text;

BEGIN

    -- Bloqueo exclusivo para evitar retiros dobles.

    SELECT *

    INTO v_delivery

    FROM ediflow_private.delivery_writer_lock(
        p_delivery_id
    );


    IF v_delivery.unit_id IS NULL

       OR v_delivery.status NOT IN (

           'recibido',

           'notificado'

       )

    THEN

        RAISE EXCEPTION
            'La entrega no admite retiro'

        USING ERRCODE = '55000';

    END IF;


    SELECT *

    INTO v_actor

    FROM ediflow_private.delivery_writer_identity(
        v_delivery.building_id
    );


    -- La persona debe ser miembro elegible.
    -- La regla PER-5 se comprueba nuevamente.

    SELECT e.full_name

    INTO v_name

    FROM ediflow_private.delivery_eligible_people(

        v_delivery.org_id,

        v_delivery.building_id,

        v_delivery.unit_id

    ) e

    WHERE e.person_id = p_person_id;


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Persona no autorizada para retirar'

        USING ERRCODE = '42501';

    END IF;


    RETURN QUERY

    SELECT

        v_delivery.org_id,

        v_delivery.building_id,

        v_delivery.unit_id,

        v_actor.staff_id,

        p_person_id,

        v_name,

        v_actor.person_id;

END;

$$;


-- =============================================
-- 6. RETIRO MEDIANTE CODIGO
-- =============================================

CREATE FUNCTION ediflow_private.pickup_delivery_code(

    p_delivery_id uuid,

    p_person_id uuid,

    p_code_proof text

)

RETURNS text

LANGUAGE plpgsql

VOLATILE

SECURITY DEFINER

SET search_path = pg_catalog, pg_temp

AS $$

DECLARE

    v_identity record;

    v_hash text;

    v_attempts integer;

    v_window timestamptz;

    v_now timestamptz;

BEGIN

    -- Validar portero, estado y residente elegible.
    -- Mantener el bloqueo hasta finalizar la transaccion.

    SELECT *

    INTO v_identity

    FROM ediflow_private.delivery_pickup_identity(

        p_delivery_id,

        p_person_id

    );

    IF NOT ediflow_private.delivery_person_has_account(
        p_person_id
    ) THEN

        RAISE EXCEPTION
            'La persona debe retirar mediante firma'
            USING ERRCODE = '55000';

    END IF;


    IF p_code_proof IS NULL

       OR p_code_proof !~ '^[0-9a-f]{64}$'

    THEN

        RAISE EXCEPTION
            'Formato de credencial invalido'

        USING ERRCODE = '22023';

    END IF;


    SELECT

        d.pickup_code_hash,

        d.pickup_failed_attempts,

        d.pickup_attempt_window_started_at

    INTO

        v_hash,

        v_attempts,

        v_window

    FROM public.deliveries d

    WHERE d.id = p_delivery_id;


    IF v_hash IS NULL THEN

        RAISE EXCEPTION
            'La entrega no dispone de codigo de retiro'

        USING ERRCODE = '55000';

    END IF;


    -- Resolver el tiempo despues de adquirir el bloqueo.

    v_now := clock_timestamp();


    -- Reiniciar la ventana si ya expiro.

    IF v_window IS NULL

       OR v_window + interval '15 minutes' <= v_now

    THEN

        v_attempts := 0;

        v_window := v_now;

    END IF;


    -- Bloquear el metodo tras cinco fallos.

    IF v_attempts >= 5 THEN

        RETURN 'locked';

    END IF;


    -- =========================================
    -- CREDENCIAL INCORRECTA
    -- =========================================

    IF p_code_proof IS DISTINCT FROM v_hash THEN

        v_attempts := v_attempts + 1;


        UPDATE public.deliveries

        SET

            pickup_failed_attempts = v_attempts,

            pickup_attempt_window_started_at =
                v_window

        WHERE id = p_delivery_id;


        -- No lanzar excepcion:
        -- los intentos deben persistirse.

        IF v_attempts >= 5 THEN

            RETURN 'locked';

        END IF;


        RETURN 'invalid_code';

    END IF;


    -- =========================================
    -- CREDENCIAL CORRECTA
    -- =========================================

    UPDATE public.deliveries

    SET

        status = 'retirado',

        picked_up_at = v_now,

        picked_up_by_staff_id =
            v_identity.staff_id,

        picked_up_by_person_id =
            v_identity.pickup_person_id,

        picked_up_by_person_name =
            v_identity.pickup_person_name,

        pickup_method = 'code',

        pickup_failed_attempts = 0,

        pickup_attempt_window_started_at = NULL,

        pickup_code_hash = NULL

    WHERE id = p_delivery_id;


    RETURN 'picked_up';

END;

$$;


-- =============================================
-- 7. RETIRO MEDIANTE FIRMA
-- =============================================

CREATE FUNCTION ediflow_private.pickup_delivery_signature(

    p_delivery_id uuid,

    p_person_id uuid,

    p_attachment_id uuid,

    p_file_name text,

    p_mime_type text,

    p_size_bytes integer

)

RETURNS uuid

LANGUAGE plpgsql

VOLATILE

SECURITY DEFINER

SET search_path = pg_catalog, pg_temp

AS $$

DECLARE

    v_identity record;

    v_storage_path text;

BEGIN

    SELECT *

    INTO v_identity

    FROM ediflow_private.delivery_pickup_identity(

        p_delivery_id,

        p_person_id

    );


    -- Validar metadatos del archivo
    -- previamente cargado por el backend.

    IF p_attachment_id IS NULL

       OR p_file_name IS NULL

       OR btrim(p_file_name) = ''

       OR length(p_file_name) > 255

       OR position('/' IN p_file_name) > 0

       OR position(chr(92) IN p_file_name) > 0

       OR p_mime_type IS NULL

       OR p_mime_type NOT IN (

           'image/png',

           'image/jpeg',

           'image/webp'

       )

       OR p_size_bytes IS NULL

       OR p_size_bytes <= 0

       OR p_size_bytes > 5242880

    THEN

        RAISE EXCEPTION
            'Firma invalida'

        USING ERRCODE = '22023';

    END IF;


    v_storage_path := format(

        '%s/%s/%s/%s',

        v_identity.org_id,

        v_identity.building_id,

        p_delivery_id,

        p_attachment_id

    );


    -- Primero registrar la firma.
    -- Si falla el INSERT, el retiro no se completa.

    INSERT INTO public.attachments (

        id,

        org_id,

        building_id,

        unit_id,

        delivery_id,

        uploaded_by_person_id,

        kind,

        bucket,

        storage_path,

        file_name,

        mime_type,

        size_bytes

    )

    VALUES (

        p_attachment_id,

        v_identity.org_id,

        v_identity.building_id,

        v_identity.unit_id,

        p_delivery_id,

        v_identity.actor_person_id,

        'signature',

        'deliveries',

        v_storage_path,

        btrim(p_file_name),

        p_mime_type,

        p_size_bytes

    );


    -- Completar el retiro en la misma transaccion.

    UPDATE public.deliveries

    SET

        status = 'retirado',

        picked_up_at = clock_timestamp(),

        picked_up_by_staff_id =
            v_identity.staff_id,

        picked_up_by_person_id =
            v_identity.pickup_person_id,

        picked_up_by_person_name =
            v_identity.pickup_person_name,

        pickup_method = 'signature',

        pickup_failed_attempts = 0,

        pickup_attempt_window_started_at = NULL,

        pickup_code_hash = NULL

    WHERE id = p_delivery_id;


    RETURN p_delivery_id;

END;

$$;


-- =============================================
-- 8. RESTRINGIR EJECUCION
-- =============================================

REVOKE ALL ON FUNCTION

    ediflow_private.delivery_pickup_identity(
        uuid, uuid
    ),

    ediflow_private.pickup_delivery_code(
        uuid, uuid, text
    ),

    ediflow_private.pickup_delivery_signature(
        uuid, uuid, uuid, text, text, integer
    )

FROM PUBLIC, anon, authenticated, service_role, ediflow_app;


GRANT EXECUTE ON FUNCTION

    ediflow_private.pickup_delivery_code(
        uuid, uuid, text
    ),

    ediflow_private.pickup_delivery_signature(
        uuid, uuid, uuid, text, text, integer
    )

TO ediflow_app;


RESET ROLE;


REVOKE CREATE ON SCHEMA ediflow_private
FROM ediflow_delivery_writer;

COMMIT;

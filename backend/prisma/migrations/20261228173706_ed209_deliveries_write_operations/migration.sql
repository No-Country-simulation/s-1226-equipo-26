BEGIN;

-- =============================================
-- ED-209: OPERACIONES SEGURAS DE DELIVERIES
-- =============================================


-- =============================================
-- 1. CREAR ROL INTERNO DE ESCRITURA
-- =============================================

DO $$
BEGIN

    IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_roles
        WHERE rolname = 'ediflow_delivery_writer'
    ) THEN

        CREATE ROLE ediflow_delivery_writer
        WITH
            NOLOGIN
            NOSUPERUSER
            NOCREATEDB
            NOCREATEROLE
            NOINHERIT
            NOREPLICATION
            NOBYPASSRLS;

    END IF;


    IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_roles
        WHERE rolname = 'ediflow_delivery_writer'
          AND (
              rolcanlogin
              OR rolsuper
              OR rolcreatedb
              OR rolcreaterole
              OR rolinherit
              OR rolreplication
              OR rolbypassrls
          )
    ) THEN

        RAISE EXCEPTION
            'El rol de escritura posee privilegios incorrectos';

    END IF;


    IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_auth_members m
        JOIN pg_catalog.pg_roles r
          ON r.oid = m.member
        WHERE r.rolname = 'ediflow_delivery_writer'
    ) THEN

        RAISE EXCEPTION
            'El rol de escritura tiene membresias no autorizadas';

    END IF;


    IF pg_catalog.pg_has_role(
        'ediflow_app',
        'ediflow_delivery_writer',
        'MEMBER'
    )

    OR pg_catalog.pg_has_role(
        'anon',
        'ediflow_delivery_writer',
        'MEMBER'
    )

    OR pg_catalog.pg_has_role(
        'authenticated',
        'ediflow_delivery_writer',
        'MEMBER'
    )

    OR pg_catalog.pg_has_role(
        'service_role',
        'ediflow_delivery_writer',
        'MEMBER'
    ) THEN

        RAISE EXCEPTION
            'Un cliente tiene acceso al rol interno';

    END IF;

END;
$$;


-- =============================================
-- 2. PERMISOS DE ESQUEMAS Y FUNCIONES
-- =============================================

GRANT USAGE ON SCHEMA public
TO ediflow_delivery_writer;

GRANT USAGE, CREATE ON SCHEMA ediflow_private
TO ediflow_delivery_writer;


SET LOCAL ROLE ediflow_rls_reader;

GRANT EXECUTE ON FUNCTION
    ediflow_private.current_account(),
    ediflow_private.can_access_building(uuid, uuid, text),
    ediflow_private.can_access_unit(uuid, uuid, uuid, text)
TO ediflow_delivery_writer;

RESET ROLE;


-- =============================================
-- 3. PERMISOS MINIMOS SOBRE TABLAS
-- =============================================

GRANT SELECT (
    id,
    org_id,
    building_id,
    person_id,
    is_active
)
ON public.staff
TO ediflow_delivery_writer;


GRANT SELECT (
    id,
    org_id,
    building_id,
    unit_id,
    status
)
ON public.deliveries
TO ediflow_delivery_writer;


GRANT INSERT (
    id,
    org_id,
    building_id,
    unit_id,
    received_by_staff_id,
    description,
    carrier,
    type,
    tracking_number,
    pickup_code_hash
)
ON public.deliveries
TO ediflow_delivery_writer;


GRANT UPDATE (
    unit_id,
    pickup_code_hash,
    status,
    notified_at
)
ON public.deliveries
TO ediflow_delivery_writer;


GRANT INSERT (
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
ON public.attachments
TO ediflow_delivery_writer;


-- =============================================
-- 4. POLITICAS DEL ESCRITOR INTERNO
-- =============================================

CREATE POLICY delivery_writer_staff_select
ON public.staff

FOR SELECT
TO ediflow_delivery_writer

USING (

    is_active = true

    AND ediflow_private.can_access_building(
        org_id,
        building_id,
        'porter'
    )

);


CREATE POLICY delivery_writer_deliveries_select
ON public.deliveries

FOR SELECT
TO ediflow_delivery_writer

USING (

    ediflow_private.can_access_building(
        org_id,
        building_id,
        'porter'
    )

);


CREATE POLICY delivery_writer_deliveries_insert
ON public.deliveries

FOR INSERT
TO ediflow_delivery_writer

WITH CHECK (

    status = 'recibido'

    AND ediflow_private.can_access_building(
        org_id,
        building_id,
        'porter'
    )

    AND (

        unit_id IS NULL

        OR ediflow_private.can_access_unit(
            org_id,
            building_id,
            unit_id,
            'porter'
        )

    )

    AND (

        (
            unit_id IS NULL
            AND pickup_code_hash IS NULL
        )

        OR

        (
            unit_id IS NOT NULL
            AND pickup_code_hash IS NOT NULL
            AND pickup_code_hash ~ '^[0-9a-f]{64}$'
        )

    )

    AND EXISTS (

        SELECT 1

        FROM public.staff st

        JOIN ediflow_private.current_account() a

          ON a.org_id = st.org_id

         AND a.person_id = st.person_id

        WHERE st.id = deliveries.received_by_staff_id

          AND st.org_id = deliveries.org_id

          AND st.building_id = deliveries.building_id

          AND st.is_active = true

          AND 'porter' = ANY(a.app_roles)

    )

);


CREATE POLICY delivery_writer_deliveries_update
ON public.deliveries

FOR UPDATE
TO ediflow_delivery_writer

USING (

    ediflow_private.can_access_building(
        org_id,
        building_id,
        'porter'
    )

)

WITH CHECK (

    ediflow_private.can_access_building(
        org_id,
        building_id,
        'porter'
    )

);


CREATE POLICY delivery_writer_attachments_insert
ON public.attachments

FOR INSERT
TO ediflow_delivery_writer

WITH CHECK (

    delivery_id IS NOT NULL

    AND ticket_id IS NULL

    AND kind = 'photo'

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
-- 5. PREPARAR FUNCIONES DEL ESCRITOR
-- =============================================

GRANT ediflow_delivery_writer TO CURRENT_USER
WITH SET TRUE, INHERIT FALSE;

SET LOCAL ROLE ediflow_delivery_writer;


-- =============================================
-- 6. RESOLVER IDENTIDAD DE PORTERIA
-- =============================================

CREATE FUNCTION ediflow_private.delivery_writer_identity(
    p_building_id uuid
)

RETURNS TABLE (
    org_id uuid,
    staff_id uuid,
    person_id uuid
)

LANGUAGE plpgsql

STABLE

SECURITY INVOKER

SET search_path = pg_catalog, pg_temp

AS $$

BEGIN

    RETURN QUERY

    SELECT

        a.org_id,
        st.id,
        a.person_id

    FROM ediflow_private.current_account() a

    JOIN public.staff st

      ON st.org_id = a.org_id

     AND st.person_id = a.person_id

    WHERE st.building_id = p_building_id

      AND st.is_active = true

      AND 'porter' = ANY(a.app_roles)

      AND ediflow_private.can_access_building(

          a.org_id,
          p_building_id,
          'porter'

      );


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Porteria no autorizada para el edificio'

        USING ERRCODE = '42501';

    END IF;

END;

$$;


-- =============================================
-- 7. BLOQUEAR ENTREGA AUTORIZADA
-- =============================================

CREATE FUNCTION ediflow_private.delivery_writer_lock(
    p_delivery_id uuid
)

RETURNS TABLE (
    org_id uuid,
    building_id uuid,
    unit_id uuid,
    status public.delivery_status
)

LANGUAGE plpgsql

VOLATILE

SECURITY INVOKER

SET search_path = pg_catalog, pg_temp

AS $$

BEGIN

    RETURN QUERY

    SELECT

        d.org_id,
        d.building_id,
        d.unit_id,
        d.status

    FROM public.deliveries d

    WHERE d.id = p_delivery_id

      AND ediflow_private.can_access_building(

          d.org_id,
          d.building_id,
          'porter'

      )

    FOR UPDATE;


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Entrega no accesible'

        USING ERRCODE = '42501';

    END IF;

END;

$$;


-- =============================================
-- 8. CREAR ENTREGA
-- =============================================

CREATE FUNCTION ediflow_private.create_delivery(

    p_delivery_id uuid,
    p_building_id uuid,
    p_unit_id uuid,
    p_type text,
    p_carrier text,
    p_tracking_number text,
    p_description text,
    p_pickup_code_hash text

)

RETURNS uuid

LANGUAGE plpgsql

VOLATILE

SECURITY DEFINER

SET search_path = pg_catalog, pg_temp

AS $$

DECLARE

    v_actor record;

BEGIN

    SELECT *

    INTO v_actor

    FROM ediflow_private.delivery_writer_identity(
        p_building_id
    );


    IF p_delivery_id IS NULL THEN

        RAISE EXCEPTION
            'Identificador de entrega obligatorio'

        USING ERRCODE = '22023';

    END IF;


    IF p_unit_id IS NOT NULL

       AND NOT ediflow_private.can_access_unit(

           v_actor.org_id,
           p_building_id,
           p_unit_id,
           'porter'

       )
    THEN

        RAISE EXCEPTION
            'Unidad no autorizada'

        USING ERRCODE = '42501';

    END IF;


    -- La prueba criptografica solo existe
    -- cuando la entrega tiene unidad.

    IF (

        p_unit_id IS NULL
        AND p_pickup_code_hash IS NOT NULL

    )

    OR (

        p_unit_id IS NOT NULL

        AND (

            p_pickup_code_hash IS NULL

            OR p_pickup_code_hash !~ '^[0-9a-f]{64}$'

        )

    ) THEN

        RAISE EXCEPTION
            'Credencial de retiro invalida'

        USING ERRCODE = '22023';

    END IF;


    -- Limites de los datos descriptivos.

    IF length(p_type) > 80

       OR length(p_carrier) > 120

       OR length(p_tracking_number) > 120

       OR length(p_description) > 1000

    THEN

        RAISE EXCEPTION
            'Datos de entrega demasiado extensos'

        USING ERRCODE = '22023';

    END IF;


    INSERT INTO public.deliveries (

        id,
        org_id,
        building_id,
        unit_id,
        received_by_staff_id,
        type,
        carrier,
        tracking_number,
        description,
        pickup_code_hash

    )

    VALUES (

        p_delivery_id,
        v_actor.org_id,
        p_building_id,
        p_unit_id,
        v_actor.staff_id,
        NULLIF(btrim(p_type), ''),
        NULLIF(btrim(p_carrier), ''),
        NULLIF(btrim(p_tracking_number), ''),
        NULLIF(btrim(p_description), ''),
        p_pickup_code_hash

    );


    RETURN p_delivery_id;

END;

$$;


-- =============================================
-- 9. ASIGNAR ENTREGA
-- =============================================

CREATE FUNCTION ediflow_private.assign_delivery(

    p_delivery_id uuid,
    p_unit_id uuid,
    p_pickup_code_hash text

)

RETURNS uuid

LANGUAGE plpgsql

VOLATILE

SECURITY DEFINER

SET search_path = pg_catalog, pg_temp

AS $$

DECLARE

    v_delivery record;

BEGIN

    SELECT *

    INTO v_delivery

    FROM ediflow_private.delivery_writer_lock(
        p_delivery_id
    );


    IF v_delivery.status <> 'recibido'

       OR v_delivery.unit_id IS NOT NULL

    THEN

        RAISE EXCEPTION
            'La entrega no admite asignacion'

        USING ERRCODE = '55000';

    END IF;


    IF p_unit_id IS NULL

       OR NOT ediflow_private.can_access_unit(

           v_delivery.org_id,
           v_delivery.building_id,
           p_unit_id,
           'porter'

       )

    THEN

        RAISE EXCEPTION
            'Unidad no autorizada'

        USING ERRCODE = '42501';

    END IF;


    IF p_pickup_code_hash IS NULL

       OR p_pickup_code_hash !~ '^[0-9a-f]{64}$'

    THEN

        RAISE EXCEPTION
            'Credencial de retiro invalida'

        USING ERRCODE = '22023';

    END IF;


    -- El trigger de ED-209 sincroniza
    -- los adjuntos de forma automatica.

    UPDATE public.deliveries

    SET

        unit_id = p_unit_id,

        pickup_code_hash = p_pickup_code_hash

    WHERE id = p_delivery_id;


    RETURN p_delivery_id;

END;

$$;


-- =============================================
-- 10. NOTIFICAR ENTREGA
-- =============================================

CREATE FUNCTION ediflow_private.notify_delivery(

    p_delivery_id uuid

)

RETURNS uuid

LANGUAGE plpgsql

VOLATILE

SECURITY DEFINER

SET search_path = pg_catalog, pg_temp

AS $$

DECLARE

    v_delivery record;

BEGIN

    SELECT *

    INTO v_delivery

    FROM ediflow_private.delivery_writer_lock(
        p_delivery_id
    );


    IF v_delivery.unit_id IS NULL

       OR v_delivery.status <> 'recibido'

    THEN

        RAISE EXCEPTION
            'La entrega no permite notificacion'

        USING ERRCODE = '55000';

    END IF;


    UPDATE public.deliveries

    SET

        status = 'notificado',

        notified_at = statement_timestamp()

    WHERE id = p_delivery_id;


    RETURN p_delivery_id;

END;

$$;


-- =============================================
-- 11. REGISTRAR METADATOS DE FOTOGRAFIA
-- =============================================

CREATE FUNCTION ediflow_private.register_delivery_photo(

    p_delivery_id uuid,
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

    v_delivery record;

    v_actor record;

    v_storage_path text;

BEGIN

    SELECT *

    INTO v_delivery

    FROM ediflow_private.delivery_writer_lock(
        p_delivery_id
    );


    IF v_delivery.status = 'retirado' THEN

        RAISE EXCEPTION
            'No se permiten fotografias posteriores al retiro'

        USING ERRCODE = '55000';

    END IF;


    SELECT *

    INTO v_actor

    FROM ediflow_private.delivery_writer_identity(
        v_delivery.building_id
    );


    IF p_attachment_id IS NULL

       OR p_file_name IS NULL

       OR btrim(p_file_name) = ''

       OR length(p_file_name) > 255

       OR position('/' IN p_file_name) > 0

       OR position(chr(92) IN p_file_name) > 0

       OR p_mime_type IS NULL

       OR p_mime_type NOT IN (

           'image/jpeg',
           'image/png',
           'image/webp'

       )

       OR p_size_bytes IS NULL

       OR p_size_bytes <= 0

       OR p_size_bytes > 5242880

    THEN

        RAISE EXCEPTION
            'Metadatos de fotografia invalidos'

        USING ERRCODE = '22023';

    END IF;


    -- La ruta deriva de los identificadores.
    -- No se acepta una ruta arbitraria del cliente.

    v_storage_path := format(

        '%s/%s/%s/%s',

        v_delivery.org_id,

        v_delivery.building_id,

        p_delivery_id,

        p_attachment_id

    );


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

        v_delivery.org_id,

        v_delivery.building_id,

        v_delivery.unit_id,

        p_delivery_id,

        v_actor.person_id,

        'photo',

        'deliveries',

        v_storage_path,

        btrim(p_file_name),

        p_mime_type,

        p_size_bytes

    );


    RETURN p_attachment_id;

END;

$$;


-- =============================================
-- 12. RESTRINGIR EJECUCION
-- =============================================

REVOKE ALL ON FUNCTION

    ediflow_private.delivery_writer_identity(uuid),

    ediflow_private.delivery_writer_lock(uuid),

    ediflow_private.create_delivery(
        uuid, uuid, uuid,
        text, text, text, text, text
    ),

    ediflow_private.assign_delivery(
        uuid, uuid, text
    ),

    ediflow_private.notify_delivery(uuid),

    ediflow_private.register_delivery_photo(
        uuid, uuid, text, text, integer
    )

FROM PUBLIC, anon, authenticated, service_role, ediflow_app;


-- Exponer solo operaciones controladas.

GRANT EXECUTE ON FUNCTION

    ediflow_private.create_delivery(
        uuid, uuid, uuid,
        text, text, text, text, text
    ),

    ediflow_private.assign_delivery(
        uuid, uuid, text
    ),

    ediflow_private.notify_delivery(uuid),

    ediflow_private.register_delivery_photo(
        uuid, uuid, text, text, integer
    )

TO ediflow_app;


RESET ROLE;


REVOKE CREATE ON SCHEMA ediflow_private
FROM ediflow_delivery_writer;

COMMIT;

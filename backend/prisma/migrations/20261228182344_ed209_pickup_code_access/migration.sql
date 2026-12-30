BEGIN;

-- ED-209: CONSULTA SEGURA DEL CODIGO DE RETIRO.

-- 1. Rol dedicado a comprobar la prueba criptografica.

DO $$
BEGIN

    IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_roles
        WHERE rolname = 'ediflow_delivery_code_reader'
    ) THEN

        CREATE ROLE ediflow_delivery_code_reader WITH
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
        WHERE rolname = 'ediflow_delivery_code_reader'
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
            'El lector de codigos posee privilegios incorrectos';

    END IF;

    IF pg_catalog.pg_has_role(
        'ediflow_app',
        'ediflow_delivery_code_reader',
        'MEMBER'
    ) THEN

        RAISE EXCEPTION
            'La API no puede pertenecer al lector de codigos';

    END IF;

END;
$$;


-- 2. Permisos minimos.

GRANT USAGE
ON SCHEMA public
TO ediflow_delivery_code_reader;

GRANT USAGE, CREATE
ON SCHEMA ediflow_private
TO ediflow_delivery_code_reader;

GRANT SELECT (
    id,
    org_id,
    building_id,
    unit_id,
    status,
    pickup_code_hash
)
ON public.deliveries
TO ediflow_delivery_code_reader;


-- 3. Permitir verificar la identidad del residente.

SET LOCAL ROLE ediflow_rls_reader;

GRANT EXECUTE
ON FUNCTION ediflow_private.current_account()
TO ediflow_delivery_code_reader;

GRANT EXECUTE
ON FUNCTION ediflow_private.can_access_delivery_unit(
    uuid,
    uuid,
    uuid
)
TO ediflow_delivery_code_reader;

RESET ROLE;


-- 4. Politica especifica de lectura.

CREATE POLICY delivery_code_reader_select
ON public.deliveries
FOR SELECT
TO ediflow_delivery_code_reader
USING (

    unit_id IS NOT NULL

    AND status IN (
        'recibido',
        'notificado'
    )

    AND EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = deliveries.org_id
          AND 'resident' = ANY(a.app_roles)
    )

    AND ediflow_private.can_access_delivery_unit(
        org_id,
        building_id,
        unit_id
    )

);


-- 5. Funcion de comprobacion.

GRANT ediflow_delivery_code_reader TO CURRENT_USER
WITH SET TRUE, INHERIT FALSE;

SET LOCAL ROLE ediflow_delivery_code_reader;

CREATE FUNCTION
ediflow_private.matches_delivery_pickup_proof(

    p_delivery_id uuid,

    p_code_proof text

)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$

    SELECT EXISTS (

        SELECT 1
        FROM public.deliveries d

        WHERE d.id = p_delivery_id

          AND d.unit_id IS NOT NULL

          AND d.status IN (
              'recibido',
              'notificado'
          )

          AND p_code_proof ~ '^[0-9a-f]{64}$'

          AND d.pickup_code_hash = p_code_proof

    );

$$;


-- 6. Exposicion restringida.

REVOKE ALL
ON FUNCTION
ediflow_private.matches_delivery_pickup_proof(uuid, text)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE
ON FUNCTION
ediflow_private.matches_delivery_pickup_proof(uuid, text)
TO ediflow_app;

RESET ROLE;


-- 7. El lector no necesita crear objetos.

REVOKE CREATE
ON SCHEMA ediflow_private
FROM ediflow_delivery_code_reader;

COMMIT;

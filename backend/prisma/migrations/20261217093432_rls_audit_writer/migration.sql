
BEGIN;

-- =============================================
-- ED-113: EMISION SEGURA DE AUDITORIA
-- ADMINISTRACION / ED-114
-- =============================================


-- =============================================
-- 1. CREAR ROL INTERNO
-- =============================================

DO $$
BEGIN

    IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_roles
        WHERE rolname = 'ediflow_audit_writer'
    ) THEN

        CREATE ROLE ediflow_audit_writer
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
        WHERE rolname = 'ediflow_audit_writer'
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
            'ediflow_audit_writer tiene privilegios incorrectos';

    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_auth_members m
        JOIN pg_catalog.pg_roles r
            ON r.oid = m.member
        WHERE r.rolname = 'ediflow_audit_writer'
    ) THEN

        RAISE EXCEPTION
            'ediflow_audit_writer tiene membresias no permitidas';

    END IF;

    IF pg_catalog.pg_has_role(
        'ediflow_app',
        'ediflow_audit_writer',
        'MEMBER'
    ) THEN

        RAISE EXCEPTION
            'ediflow_app no debe pertenecer al rol de auditoria';

    END IF;

END;
$$;

-- =============================================
-- 2. PERMISOS MINIMOS
-- =============================================

GRANT USAGE ON SCHEMA public
TO ediflow_audit_writer;

GRANT USAGE, CREATE
ON SCHEMA ediflow_private
TO ediflow_audit_writer;

SET LOCAL ROLE ediflow_rls_reader;

GRANT EXECUTE ON FUNCTION
    ediflow_private.current_account()
TO ediflow_audit_writer;

GRANT EXECUTE ON FUNCTION
    ediflow_private.has_org_role(uuid, text)
TO ediflow_audit_writer;

RESET ROLE;


-- =============================================
-- 3. LECTURA LIMITADA DE RECURSOS
-- =============================================

-- Solo se consultan identificadores para
-- comprobar que el recurso realmente existe.

GRANT SELECT (id, org_id)
ON public.buildings
TO ediflow_audit_writer;

GRANT SELECT (id, org_id, building_id)
ON public.units
TO ediflow_audit_writer;

GRANT SELECT (id, org_id)
ON public.people
TO ediflow_audit_writer;

GRANT SELECT (id, org_id, building_id)
ON public.staff, public.shifts
TO ediflow_audit_writer;

GRANT SELECT (id, org_id, building_id, unit_id)
ON public.unit_memberships
TO ediflow_audit_writer;


-- Crear politicas de lectura para el emisor.

DO $$
DECLARE
    t text;
BEGIN

    FOREACH t IN ARRAY ARRAY[
        'buildings',
        'units',
        'people',
        'staff',
        'shifts',
        'unit_memberships'
    ]
    LOOP

        EXECUTE format(
            'CREATE POLICY %I
             ON public.%I
             FOR SELECT
             TO ediflow_audit_writer
             USING (
                 ediflow_private.has_org_role(
                     org_id, %L
                 )
             )',
            'audit_writer_' || t || '_select',
            t,
            'admin'
        );

    END LOOP;

END;
$$;


-- =============================================
-- 4. PERMITIR INSERCION DE EVENTOS
-- =============================================

GRANT INSERT (
    id,
    org_id,
    building_id,
    unit_id,
    actor_person_id,
    actor_kind,
    entity_type,
    entity_id,
    action,
    payload
)
ON public.events
TO ediflow_audit_writer;


CREATE POLICY audit_writer_events_insert
ON public.events
FOR INSERT
TO ediflow_audit_writer
WITH CHECK (

    actor_kind = 'user'

    AND EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a

        WHERE a.org_id = events.org_id

          AND a.person_id =
              events.actor_person_id

          AND 'admin' = ANY(a.app_roles)
    )

    AND entity_type IN (
        'building',
        'unit',
        'person',
        'staff',
        'shift',
        'unit_membership'
    )

    AND action IN (
        'created',
        'updated'
    )
);


-- =============================================
-- 5. PREPARAR PROPIETARIO DE LA FUNCION
-- =============================================

GRANT ediflow_audit_writer TO CURRENT_USER
WITH SET TRUE, INHERIT FALSE;

SET LOCAL ROLE ediflow_audit_writer;


-- =============================================
-- 6. FUNCION DE EMISION ADMINISTRATIVA
-- =============================================

CREATE FUNCTION ediflow_private.emit_admin_event(
    p_org_id uuid,
    p_building_id uuid,
    p_unit_id uuid,
    p_actor_person_id uuid,
    p_entity_type text,
    p_entity_id uuid,
    p_action text,
    p_payload jsonb
)

RETURNS uuid

LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER

SET search_path = pg_catalog, pg_temp

AS $$

DECLARE

    v_actor_id uuid;
    v_event_id uuid;
    v_resource_ok boolean;

BEGIN

    -- Validar identidad y rol administrativo.

    SELECT a.person_id

    INTO v_actor_id

    FROM ediflow_private.current_account() a

    WHERE a.org_id = p_org_id

      AND a.person_id = p_actor_person_id

      AND 'admin' = ANY(a.app_roles);


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Actor de auditoria no autorizado'

        USING ERRCODE = '42501';

    END IF;


    -- Validar accion.

    IF p_action IS NULL

       OR p_action NOT IN (
           'created',
           'updated'
       )

    THEN

        RAISE EXCEPTION
            'Accion de auditoria no autorizada'

        USING ERRCODE = '42501';

    END IF;


    -- El contrato admite objetos JSON.

    IF p_payload IS NULL

       OR jsonb_typeof(p_payload) <> 'object'

    THEN

        RAISE EXCEPTION
            'El payload debe ser un objeto JSON'

        USING ERRCODE = '22023';

    END IF;


    -- =========================================
    -- VALIDAR RECURSO Y AMBITO
    -- =========================================

    CASE p_entity_type

        WHEN 'building' THEN

            SELECT EXISTS (
                SELECT 1
                FROM public.buildings b

                WHERE b.id = p_entity_id
                  AND b.org_id = p_org_id
                  AND b.id = p_building_id
                  AND p_unit_id IS NULL
            )
            INTO v_resource_ok;


        WHEN 'unit' THEN

            SELECT EXISTS (
                SELECT 1
                FROM public.units u

                WHERE u.id = p_entity_id
                  AND u.org_id = p_org_id
                  AND u.building_id = p_building_id
                  AND u.id = p_unit_id
            )
            INTO v_resource_ok;


        WHEN 'person' THEN

            SELECT EXISTS (
                SELECT 1
                FROM public.people p

                WHERE p.id = p_entity_id
                  AND p.org_id = p_org_id
                  AND p_building_id IS NULL
                  AND p_unit_id IS NULL
            )
            INTO v_resource_ok;


        WHEN 'staff' THEN

            SELECT EXISTS (
                SELECT 1
                FROM public.staff s

                WHERE s.id = p_entity_id
                  AND s.org_id = p_org_id
                  AND s.building_id = p_building_id
                  AND p_unit_id IS NULL
            )
            INTO v_resource_ok;


        WHEN 'shift' THEN

            SELECT EXISTS (
                SELECT 1
                FROM public.shifts s

                WHERE s.id = p_entity_id
                  AND s.org_id = p_org_id
                  AND s.building_id = p_building_id
                  AND p_unit_id IS NULL
            )
            INTO v_resource_ok;


        WHEN 'unit_membership' THEN

            SELECT EXISTS (
                SELECT 1
                FROM public.unit_memberships m

                WHERE m.id = p_entity_id
                  AND m.org_id = p_org_id
                  AND m.building_id = p_building_id
                  AND m.unit_id = p_unit_id
            )
            INTO v_resource_ok;


        ELSE

            RAISE EXCEPTION
                'Entidad de auditoria no autorizada'

            USING ERRCODE = '42501';

    END CASE;


    IF v_resource_ok IS DISTINCT FROM TRUE THEN

        RAISE EXCEPTION
            'Recurso o ambito de auditoria no autorizado'

        USING ERRCODE = '42501';

    END IF;


    -- =========================================
    -- INSERTAR EVENTO
    -- =========================================

    v_event_id := gen_random_uuid();

    INSERT INTO public.events (
        id,
        org_id,
        building_id,
        unit_id,
        actor_person_id,
        actor_kind,
        entity_type,
        entity_id,
        action,
        payload
    )

    VALUES (
        v_event_id,
        p_org_id,
        p_building_id,
        p_unit_id,
        v_actor_id,
        'user',
        p_entity_type,
        p_entity_id,
        p_action,
        p_payload
    );


    RETURN v_event_id;

END;
$$;


-- =============================================
-- 7. PROTEGER LA FUNCION
-- =============================================

REVOKE ALL ON FUNCTION
    ediflow_private.emit_admin_event(
        uuid, uuid, uuid, uuid,
        text, uuid, text, jsonb
    )
FROM PUBLIC, anon, authenticated, service_role;


GRANT EXECUTE ON FUNCTION
    ediflow_private.emit_admin_event(
        uuid, uuid, uuid, uuid,
        text, uuid, text, jsonb
    )
TO ediflow_app;


RESET ROLE;

REVOKE CREATE ON SCHEMA ediflow_private
FROM ediflow_audit_writer;


-- =============================================
-- 8. CONSERVAR AUDITORIA APPEND-ONLY
-- =============================================

REVOKE UPDATE, DELETE, TRUNCATE
ON public.events
FROM ediflow_audit_writer, ediflow_app;

REVOKE INSERT ON public.events
FROM ediflow_app, anon, authenticated, PUBLIC;

COMMIT;

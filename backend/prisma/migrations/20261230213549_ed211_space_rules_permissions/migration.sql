BEGIN;

-- ED-211: Escritura segura de reglas de espacios.

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_roles
        WHERE rolname = 'ediflow_space_rules_writer'
    ) THEN
        CREATE ROLE ediflow_space_rules_writer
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
        WHERE rolname = 'ediflow_space_rules_writer'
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
            'Rol de escritura de espacios inseguro';
    END IF;

    IF pg_catalog.pg_has_role(
        'ediflow_app',
        'ediflow_space_rules_writer',
        'MEMBER'
    ) THEN
        RAISE EXCEPTION
            'ediflow_app no debe pertenecer al escritor de espacios';
    END IF;
END;
$$;

GRANT USAGE ON SCHEMA public
TO ediflow_space_rules_writer;

GRANT USAGE, CREATE ON SCHEMA ediflow_private
TO ediflow_space_rules_writer;

GRANT ediflow_space_rules_writer TO CURRENT_USER
WITH SET TRUE, INHERIT FALSE;


-- Funciones de identidad existentes.

SET LOCAL ROLE ediflow_rls_reader;

GRANT EXECUTE ON FUNCTION
    ediflow_private.current_account()
TO ediflow_space_rules_writer;

GRANT EXECUTE ON FUNCTION
    ediflow_private.has_org_role(uuid, text)
TO ediflow_space_rules_writer;

RESET ROLE;


-- Lectura limitada a identificadores y reglas.

GRANT SELECT (
    id,
    org_id,
    building_id,
    capacity,
    opening_minute,
    closing_minute,
    max_duration_minutes,
    min_advance_minutes,
    max_advance_minutes
)
ON public.spaces
TO ediflow_space_rules_writer;


-- Escritura limitada exclusivamente a las reglas.

GRANT UPDATE (
    capacity,
    opening_minute,
    closing_minute,
    max_duration_minutes,
    min_advance_minutes,
    max_advance_minutes
)
ON public.spaces
TO ediflow_space_rules_writer;


-- El administrador solo accede a su organizacion.

CREATE POLICY space_rules_writer_select
ON public.spaces
FOR SELECT
TO ediflow_space_rules_writer
USING (
    ediflow_private.has_org_role(org_id, 'admin')
);

CREATE POLICY space_rules_writer_update
ON public.spaces
FOR UPDATE
TO ediflow_space_rules_writer
USING (
    ediflow_private.has_org_role(org_id, 'admin')
)
WITH CHECK (
    ediflow_private.has_org_role(org_id, 'admin')
);

-- ED-211: Auditoria de cambios de reglas.

GRANT SELECT (id, org_id, building_id)
ON public.spaces
TO ediflow_audit_writer;

CREATE POLICY audit_writer_space_rules_select
ON public.spaces
FOR SELECT
TO ediflow_audit_writer
USING (
    ediflow_private.has_org_role(org_id, 'admin')
);

CREATE POLICY audit_writer_space_rules_events_insert
ON public.events
FOR INSERT
TO ediflow_audit_writer
WITH CHECK (
    actor_kind = 'user'
    AND entity_type = 'space'
    AND action = 'updated'
    AND building_id IS NOT NULL
    AND unit_id IS NULL

    AND EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = events.org_id
          AND a.person_id = events.actor_person_id
          AND 'admin' = ANY(a.app_roles)
    )
);

GRANT CREATE ON SCHEMA ediflow_private
TO ediflow_audit_writer;

SET LOCAL ROLE ediflow_audit_writer;

CREATE FUNCTION ediflow_private.emit_space_rules_event(
    p_org_id uuid,
    p_building_id uuid,
    p_space_id uuid,
    p_before jsonb,
    p_after jsonb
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
BEGIN
    SELECT a.person_id
    INTO v_actor_id
    FROM ediflow_private.current_account() a
    WHERE a.org_id = p_org_id
      AND 'admin' = ANY(a.app_roles);

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Actor de auditoria no autorizado'
        USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.spaces s
        WHERE s.id = p_space_id
          AND s.org_id = p_org_id
          AND s.building_id = p_building_id
    ) THEN
        RAISE EXCEPTION
            'Espacio de auditoria no autorizado'
        USING ERRCODE = '42501';
    END IF;

    IF jsonb_typeof(p_before) IS DISTINCT FROM 'object'
       OR jsonb_typeof(p_after) IS DISTINCT FROM 'object'
       OR p_before = p_after
    THEN
        RAISE EXCEPTION
            'Cambio de reglas invalido'
        USING ERRCODE = '22023';
    END IF;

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
        NULL,
        v_actor_id,
        'user',
        'space',
        p_space_id,
        'updated',
        jsonb_build_object(
            'before', p_before,
            'after', p_after
        )
    );

    RETURN v_event_id;
END;
$$;


-- Solo el escritor de reglas puede emitir este evento.

REVOKE ALL ON FUNCTION
    ediflow_private.emit_space_rules_event(
        uuid, uuid, uuid, jsonb, jsonb
    )
FROM PUBLIC, anon, authenticated, service_role, ediflow_app;

GRANT EXECUTE ON FUNCTION
    ediflow_private.emit_space_rules_event(
        uuid, uuid, uuid, jsonb, jsonb
    )
TO ediflow_space_rules_writer;

RESET ROLE;

REVOKE CREATE ON SCHEMA ediflow_private
FROM ediflow_audit_writer;

-- ED-211: Actualizacion atomica de reglas.

SET LOCAL ROLE ediflow_space_rules_writer;

CREATE FUNCTION ediflow_private.update_space_rules(
    p_org_id uuid,
    p_space_id uuid,
    p_capacity integer,
    p_opening_minute integer,
    p_closing_minute integer,
    p_max_duration_minutes integer,
    p_min_advance_minutes integer,
    p_max_advance_minutes integer
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_building_id uuid;
    v_before jsonb;
    v_after jsonb;
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = p_org_id
          AND 'admin' = ANY(a.app_roles)
    ) THEN
        RAISE EXCEPTION
            'Configuracion de espacio no autorizada'
        USING ERRCODE = '42501';
    END IF;

    -- Bloquear el espacio durante la actualizacion.
    -- Obtener los valores anteriores desde PostgreSQL.

    SELECT
        s.building_id,
        jsonb_build_object(
            'capacity', s.capacity,
            'openingMinute', s.opening_minute,
            'closingMinute', s.closing_minute,
            'maxDurationMinutes', s.max_duration_minutes,
            'minAdvanceMinutes', s.min_advance_minutes,
            'maxAdvanceMinutes', s.max_advance_minutes
        )
    INTO
        v_building_id,
        v_before
    FROM public.spaces s
    WHERE s.id = p_space_id
      AND s.org_id = p_org_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Espacio no encontrado o no accesible'
        USING ERRCODE = 'P0002';
    END IF;

    v_after := jsonb_build_object(
        'capacity', p_capacity,
        'openingMinute', p_opening_minute,
        'closingMinute', p_closing_minute,
        'maxDurationMinutes', p_max_duration_minutes,
        'minAdvanceMinutes', p_min_advance_minutes,
        'maxAdvanceMinutes', p_max_advance_minutes
    );

    -- Evitar eventos duplicados sin cambios reales.

    IF v_before = v_after THEN
        RETURN v_before;
    END IF;

    -- PostgreSQL aplica las restricciones ED-211.

    UPDATE public.spaces
    SET
        capacity = p_capacity,
        opening_minute = p_opening_minute,
        closing_minute = p_closing_minute,
        max_duration_minutes = p_max_duration_minutes,
        min_advance_minutes = p_min_advance_minutes,
        max_advance_minutes = p_max_advance_minutes
    WHERE id = p_space_id
      AND org_id = p_org_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Actualizacion de reglas no autorizada'
        USING ERRCODE = '42501';
    END IF;

    -- La auditoria forma parte de la misma transaccion.

    BEGIN
        PERFORM ediflow_private.emit_space_rules_event(
            p_org_id,
            v_building_id,
            p_space_id,
            v_before,
            v_after
        );

    EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION
            'Auditoria de reglas no disponible'
        USING ERRCODE = 'P2001';
    END;

    RETURN v_after;
END;
$$;

REVOKE ALL ON FUNCTION
    ediflow_private.update_space_rules(
        uuid, uuid,
        integer, integer, integer,
        integer, integer, integer
    )
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    ediflow_private.update_space_rules(
        uuid, uuid,
        integer, integer, integer,
        integer, integer, integer
    )
TO ediflow_app;

RESET ROLE;

REVOKE CREATE ON SCHEMA ediflow_private
FROM ediflow_space_rules_writer;

COMMIT;

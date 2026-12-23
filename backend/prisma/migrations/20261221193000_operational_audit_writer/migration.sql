BEGIN;

-- ED-115 / T-03: emisor operativo separado del emisor administrativo.

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles
        WHERE rolname = 'ediflow_operational_audit_writer'
    ) THEN
        BEGIN
            CREATE ROLE ediflow_operational_audit_writer
            WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
                 NOINHERIT NOREPLICATION NOBYPASSRLS;
        EXCEPTION WHEN duplicate_object THEN
            -- Los roles son globales al cluster: otra migración
            -- concurrente en otra base desechable pudo crearlo.
            NULL;
        END;
    END IF;

    IF EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles
        WHERE rolname = 'ediflow_operational_audit_writer'
          AND (
              rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole
              OR rolinherit OR rolreplication OR rolbypassrls
          )
    ) THEN
        RAISE EXCEPTION 'ediflow_operational_audit_writer tiene privilegios incorrectos';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_auth_members m
        JOIN pg_catalog.pg_roles r ON r.oid = m.member
        WHERE r.rolname = 'ediflow_operational_audit_writer'
    ) THEN
        RAISE EXCEPTION 'ediflow_operational_audit_writer tiene membresias no permitidas';
    END IF;

    IF pg_catalog.pg_has_role(
        'ediflow_app', 'ediflow_operational_audit_writer', 'MEMBER'
    ) THEN
        RAISE EXCEPTION 'ediflow_app no debe pertenecer al rol de auditoria';
    END IF;
END;
$$;

GRANT USAGE ON SCHEMA public, ediflow_private
TO ediflow_operational_audit_writer;

GRANT CREATE ON SCHEMA ediflow_private
TO ediflow_operational_audit_writer;

SET LOCAL ROLE ediflow_rls_reader;

GRANT EXECUTE ON FUNCTION
    ediflow_private.current_account()
TO ediflow_operational_audit_writer;

GRANT EXECUTE ON FUNCTION
    ediflow_private.can_access_building(uuid, uuid, text)
TO ediflow_operational_audit_writer;

GRANT EXECUTE ON FUNCTION
    ediflow_private.can_access_unit(uuid, uuid, uuid, text)
TO ediflow_operational_audit_writer;

RESET ROLE;

-- Solo las columnas necesarias para validar recurso, ámbito y creador.
GRANT SELECT (
    id, org_id, building_id, unit_id, authorized_by_person_id
)
ON public.visits
TO ediflow_operational_audit_writer;

GRANT SELECT (
    id, org_id, building_id, unit_id, visit_id
)
ON public.qr_passes
TO ediflow_operational_audit_writer;

-- El rol interno no puede login ni ser asumido por la app. La política
-- limita la lectura a la organización autenticada; la función valida el
-- recurso, el creador y el turno antes de devolver cualquier dato.
CREATE POLICY audit_writer_operational_visits_select
ON public.visits
FOR SELECT
TO ediflow_operational_audit_writer
USING (
    EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = visits.org_id
    )
);

CREATE POLICY audit_writer_operational_qr_passes_select
ON public.qr_passes
FOR SELECT
TO ediflow_operational_audit_writer
USING (
    EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = qr_passes.org_id
    )
);

-- El rol operativo solo inserta las columnas del evento; no hereda los
-- permisos del emisor administrativo.
GRANT INSERT (
    id, org_id, building_id, unit_id, actor_person_id, actor_kind,
    entity_type, entity_id, action, payload
)
ON public.events
TO ediflow_operational_audit_writer;

-- La política repetida en la frontera RLS impide escrituras directas con
-- otra identidad, otra organización o un ámbito que no sea el del recurso.
CREATE POLICY audit_writer_operational_events_insert
ON public.events
FOR INSERT
TO ediflow_operational_audit_writer
WITH CHECK (
    actor_kind = 'user'
    AND jsonb_typeof(payload) = 'object'
    AND (
        (
            entity_type = 'visit'
            AND action IN ('created', 'cancelled')
        )
        OR
        (
            entity_type = 'qr_pass'
            AND action IN ('created', 'used', 'revoked', 'rejected')
        )
    )
    AND EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = events.org_id
          AND a.person_id = events.actor_person_id
          AND (
              (
                  'porter' = ANY(a.app_roles)
                  AND entity_type = 'qr_pass'
                  AND action IN ('used', 'rejected')
              )
              OR
              (
                  (
                      'admin' = ANY(a.app_roles)
                      OR 'resident' = ANY(a.app_roles)
                  )
                  AND (
                      (
                          entity_type = 'visit'
                          AND action IN ('created', 'cancelled')
                      )
                      OR
                      (
                          entity_type = 'qr_pass'
                          AND action IN ('created', 'revoked')
                      )
                  )
              )
          )
    )
    AND (
        (
            entity_type = 'visit'
            AND EXISTS (
                SELECT 1
                FROM public.visits v
                WHERE v.id = events.entity_id
                  AND v.org_id = events.org_id
                  AND v.building_id = events.building_id
                  AND v.unit_id = events.unit_id
            )
        )
        OR
        (
            entity_type = 'qr_pass'
            AND EXISTS (
                SELECT 1
                FROM public.qr_passes q
                WHERE q.id = events.entity_id
                  AND q.org_id = events.org_id
                  AND q.building_id = events.building_id
                  AND q.unit_id = events.unit_id
            )
        )
    )
);

GRANT ediflow_operational_audit_writer TO CURRENT_USER
WITH SET TRUE, INHERIT FALSE;

SET LOCAL ROLE ediflow_operational_audit_writer;

CREATE FUNCTION ediflow_private.emit_operational_event(
    p_org_id uuid,
    p_building_id uuid,
    p_unit_id uuid,
    p_actor_person_id uuid,
    p_entity_type text,
    p_entity_id uuid,
    p_action text,
    p_payload jsonb,
    p_declared_building_id uuid DEFAULT NULL,
    p_declared_unit_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_actor_id uuid;
    v_actor_org uuid;
    v_roles text[];
    v_resource_org uuid;
    v_resource_building uuid;
    v_resource_unit uuid;
    v_resource_visit uuid;
    v_resource_author uuid;
    v_event_id uuid;
    v_payload jsonb;
BEGIN
    -- La identidad se corrobora contra current_account; el actor insertado
    -- es el de la cuenta autenticada, no un actor arbitrario del llamador.
    SELECT a.person_id, a.org_id, a.app_roles
    INTO v_actor_id, v_actor_org, v_roles
    FROM ediflow_private.current_account() a
    WHERE a.org_id = p_org_id
      AND a.person_id = p_actor_person_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Actor de auditoria no autorizado'
        USING ERRCODE = '42501';
    END IF;

    IF p_entity_type IS NULL
       OR p_entity_type NOT IN ('visit', 'qr_pass')
    THEN
        RAISE EXCEPTION 'Entidad de auditoria no autorizada'
        USING ERRCODE = '42501';
    END IF;

    IF p_action IS NULL
       OR (
           p_entity_type = 'visit'
           AND p_action NOT IN ('created', 'cancelled')
       )
       OR (
           p_entity_type = 'qr_pass'
           AND p_action NOT IN ('created', 'used', 'revoked', 'rejected')
       )
    THEN
        RAISE EXCEPTION 'Accion de auditoria no autorizada'
        USING ERRCODE = '42501';
    END IF;

    IF p_payload IS NULL
       OR jsonb_typeof(p_payload) <> 'object'
    THEN
        RAISE EXCEPTION 'El payload debe ser un objeto JSON'
        USING ERRCODE = '22023';
    END IF;

    -- Lista blanca de rol y acción. Portería no emite creación ni
    -- revocación; residentes y administración no consumen ni rechazan.
    IF NOT (
        (
            p_entity_type = 'visit'
            AND p_action IN ('created', 'cancelled')
            AND (
                'admin' = ANY(v_roles)
                OR 'resident' = ANY(v_roles)
            )
        )
        OR
        (
            p_entity_type = 'qr_pass'
            AND p_action IN ('created', 'revoked')
            AND (
                'admin' = ANY(v_roles)
                OR 'resident' = ANY(v_roles)
            )
        )
        OR
        (
            p_entity_type = 'qr_pass'
            AND p_action IN ('used', 'rejected')
            AND 'porter' = ANY(v_roles)
        )
    ) THEN
        RAISE EXCEPTION 'Actor de auditoria no autorizado'
        USING ERRCODE = '42501';
    END IF;

    v_payload := p_payload;

    IF p_entity_type = 'visit' THEN
        SELECT v.org_id, v.building_id, v.unit_id,
               v.authorized_by_person_id
        INTO v_resource_org, v_resource_building, v_resource_unit,
             v_resource_author
        FROM public.visits v
        WHERE v.id = p_entity_id
          AND v.org_id = v_actor_org;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
            USING ERRCODE = '42501';
        END IF;
    ELSE
        SELECT q.org_id, q.building_id, q.unit_id, q.visit_id
        INTO v_resource_org, v_resource_building, v_resource_unit,
             v_resource_visit
        FROM public.qr_passes q
        WHERE q.id = p_entity_id
          AND q.org_id = v_actor_org;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
            USING ERRCODE = '42501';
        END IF;

        IF p_action IN ('created', 'revoked') THEN
            SELECT v.authorized_by_person_id
            INTO v_resource_author
            FROM public.visits v
            WHERE v.id = v_resource_visit
              AND v.org_id = v_resource_org
              AND v.building_id = v_resource_building
              AND v.unit_id = v_resource_unit;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                USING ERRCODE = '42501';
            END IF;
        END IF;
    END IF;

    -- Salvo rejected, el ámbito recibido debe ser exactamente el real.
    IF p_action <> 'rejected'
       AND (
           p_building_id IS DISTINCT FROM v_resource_building
           OR p_unit_id IS DISTINCT FROM v_resource_unit
       )
    THEN
        RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
        USING ERRCODE = '42501';
    END IF;

    IF p_entity_type = 'qr_pass'
       AND p_action IN ('used', 'rejected')
    THEN
        IF p_action = 'used' THEN
            IF NOT ediflow_private.can_access_building(
                v_actor_org, v_resource_building, 'porter'
            ) THEN
                RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                USING ERRCODE = '42501';
            END IF;
        ELSE
            -- Excepción entre edificios: el turno se exige en el edificio
            -- declarado, nunca en el edificio real del pase.
            IF p_declared_building_id IS NULL
               OR NOT ediflow_private.can_access_building(
                   v_actor_org, p_declared_building_id, 'porter'
               )
            THEN
                RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                USING ERRCODE = '42501';
            END IF;

            IF p_declared_unit_id IS NOT NULL
               AND NOT ediflow_private.can_access_unit(
                   v_actor_org,
                   p_declared_building_id,
                   p_declared_unit_id,
                   'porter'
               )
            THEN
                RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                USING ERRCODE = '42501';
            END IF;

            -- Los parámetros, no un payload editable, son la fuente del
            -- ámbito declarado que queda en la bitácora.
            v_payload := p_payload || jsonb_build_object(
                'declaredBuildingId', p_declared_building_id,
                'declaredUnitId', p_declared_unit_id
            );
        END IF;
    ELSIF 'resident' = ANY(v_roles)
          AND NOT 'admin' = ANY(v_roles)
    THEN
        IF v_resource_author IS DISTINCT FROM v_actor_id
           OR NOT ediflow_private.can_access_unit(
               v_actor_org, v_resource_building, v_resource_unit, 'resident'
           )
        THEN
            RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
            USING ERRCODE = '42501';
        END IF;
    END IF;

    v_event_id := pg_catalog.gen_random_uuid();

    INSERT INTO public.events (
        id, org_id, building_id, unit_id, actor_person_id, actor_kind,
        entity_type, entity_id, action, payload
    )
    VALUES (
        v_event_id,
        v_resource_org,
        v_resource_building,
        v_resource_unit,
        v_actor_id,
        'user',
        p_entity_type,
        p_entity_id,
        p_action,
        v_payload
    );

    RETURN v_event_id;
END;
$$;

REVOKE ALL ON FUNCTION
    ediflow_private.emit_operational_event(
        uuid, uuid, uuid, uuid, text, uuid, text, jsonb, uuid, uuid
    )
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    ediflow_private.emit_operational_event(
        uuid, uuid, uuid, uuid, text, uuid, text, jsonb, uuid, uuid
    )
TO ediflow_app;

RESET ROLE;

REVOKE CREATE ON SCHEMA ediflow_private
FROM ediflow_operational_audit_writer;

-- La app nunca obtiene INSERT directo; los triggers append-only se conservan.
REVOKE UPDATE, DELETE, TRUNCATE
ON public.events
FROM ediflow_operational_audit_writer, ediflow_app;

REVOKE INSERT ON public.events
FROM ediflow_app, anon, authenticated, PUBLIC;

COMMIT;

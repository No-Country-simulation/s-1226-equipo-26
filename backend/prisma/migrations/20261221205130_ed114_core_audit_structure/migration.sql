BEGIN;

-- ED-114: SEGURIDAD ADMINISTRATIVA Y AUDITORIA DE TORRES

-- 1. Los edificios no pueden desactivarse desde la API.

REVOKE INSERT (is_active)
ON TABLE public.buildings
FROM ediflow_app;

REVOKE UPDATE (is_active)
ON TABLE public.buildings
FROM ediflow_app;

-- 2. Permitir al emisor validar las torres.

GRANT SELECT (id, org_id, building_id)
ON TABLE public.towers
TO ediflow_audit_writer;

CREATE POLICY audit_writer_towers_select
ON public.towers
FOR SELECT
TO ediflow_audit_writer
USING (
    ediflow_private.has_org_role(org_id, 'admin')
);

-- 3. Incorporar tower a los eventos administrativos.

ALTER POLICY audit_writer_events_insert
ON public.events
TO ediflow_audit_writer
WITH CHECK (
    actor_kind = 'user'

    AND EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = events.org_id
          AND a.person_id = events.actor_person_id
          AND 'admin' = ANY(a.app_roles)
    )

    AND entity_type IN (
        'building',
        'tower',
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

-- 4. Actualizar la funcion con su propietario original.

GRANT CREATE
ON SCHEMA ediflow_private
TO ediflow_audit_writer;

SET LOCAL ROLE ediflow_audit_writer;

CREATE OR REPLACE FUNCTION ediflow_private.emit_admin_event(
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


        WHEN 'tower' THEN

            SELECT EXISTS (
                SELECT 1
                FROM public.towers t

                WHERE t.id = p_entity_id
                  AND t.org_id = p_org_id
                  AND t.building_id = p_building_id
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

RESET ROLE;

-- Restablecer los privilegios minimos del emisor.

REVOKE CREATE
ON SCHEMA ediflow_private
FROM ediflow_audit_writer;

COMMIT;

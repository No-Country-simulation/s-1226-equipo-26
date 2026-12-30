-- ED-209: pruebas de auditoria operacional.
-- Requiere fixtures ED-209 y una transaccion externa.


SELECT
    p.proname AS function_name,
    pg_get_userbyid(p.proowner) AS owner,
    p.prosecdef AS security_definer
FROM pg_proc p
JOIN pg_namespace n
    ON n.oid = p.pronamespace
WHERE n.nspname = 'ediflow_private'
  AND p.proname = 'emit_operational_event';


SELECT
    has_column_privilege(
        'ediflow_operational_audit_writer',
        'public.deliveries',
        'status',
        'SELECT'
    ) AS writer_read_status,

    has_column_privilege(
        'ediflow_operational_audit_writer',
        'public.deliveries',
        'pickup_code_hash',
        'SELECT'
    ) AS writer_read_hash,

    has_column_privilege(
        'ediflow_operational_audit_writer',
        'public.deliveries',
        'pickup_failed_attempts',
        'SELECT'
    ) AS writer_read_attempts,

    has_any_column_privilege(
        'ediflow_app',
        'public.events',
        'INSERT'
    ) AS app_direct_insert,

    has_any_column_privilege(
        'ediflow_operational_audit_writer',
        'public.events',
        'UPDATE'
    ) AS writer_direct_update;


SELECT
    has_function_privilege(
        'ediflow_app',
        'ediflow_private.emit_operational_event(uuid,uuid,uuid,uuid,text,uuid,text,jsonb,uuid,uuid)',
        'EXECUTE'
    ) AS app_execute,

    has_function_privilege(
        'authenticated',
        'ediflow_private.emit_operational_event(uuid,uuid,uuid,uuid,text,uuid,text,jsonb,uuid,uuid)',
        'EXECUTE'
    ) AS authenticated_execute;


SELECT
    tablename,
    policyname,
    cmd,
    roles
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('events', 'deliveries')
ORDER BY tablename, policyname;


GRANT ediflow_app TO CURRENT_USER
WITH SET TRUE, INHERIT FALSE;

SET LOCAL ROLE ediflow_app;

DO $lifecycle$
DECLARE
    f jsonb := current_setting('ed209.fixture')::jsonb;

    v_org uuid := (f ->> 'org')::uuid;
    v_building uuid := (f ->> 'building')::uuid;
    v_unit uuid := (f ->> 'unit')::uuid;
    v_tenant uuid := (f ->> 'tenant')::uuid;

    v_actor uuid;
    v_delivery uuid := gen_random_uuid();

    v_created uuid;
    v_assigned uuid;
    v_notified uuid;
    v_picked_up uuid;

    v_proof text := repeat('a', 64);
    v_outcome text;

BEGIN

    PERFORM set_config(
        'request.jwt.claims',
        jsonb_build_object(
            'sub', f ->> 'porterAuth',
            'role', 'authenticated',
            'org_id', v_org,
            'app_roles', jsonb_build_array('porter')
        )::text,
        true
    );

    SELECT person_id
    INTO v_actor
    FROM ediflow_private.current_account();

    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'FAIL: Identidad del portero';
    END IF;

    RAISE NOTICE 'PASS: Identidad real del portero';

    -- 1. Registrar sin unidad.

    PERFORM ediflow_private.create_delivery(
        v_delivery,
        v_building,
        NULL,
        'paquete',
        'Transporte de prueba',
        NULL,
        'ED-209 auditoria',
        NULL
    );

    v_created := ediflow_private.emit_operational_event(
        v_org,
        v_building,
        NULL,
        v_actor,
        'delivery',
        v_delivery,
        'created',
        '{}'::jsonb,
        NULL,
        NULL
    );

    RAISE NOTICE 'PASS: Evento created sin unidad';

    -- 2. Asignar unidad.

    PERFORM ediflow_private.assign_delivery(
        v_delivery,
        v_unit,
        v_proof
    );

    v_assigned := ediflow_private.emit_operational_event(
        v_org,
        v_building,
        v_unit,
        v_actor,
        'delivery',
        v_delivery,
        'assigned',
        '{}'::jsonb,
        NULL,
        NULL
    );

    RAISE NOTICE 'PASS: Evento assigned';

    -- 3. Notificar.

    PERFORM ediflow_private.notify_delivery(
        v_delivery
    );

    v_notified := ediflow_private.emit_operational_event(
        v_org,
        v_building,
        v_unit,
        v_actor,
        'delivery',
        v_delivery,
        'notified',
        '{}'::jsonb,
        NULL,
        NULL
    );

    RAISE NOTICE 'PASS: Evento notified';

    -- 4. Retirar.

    v_outcome := ediflow_private.pickup_delivery_code(
        v_delivery,
        v_tenant,
        v_proof
    );

    IF v_outcome IS DISTINCT FROM 'picked_up' THEN
        RAISE EXCEPTION 'FAIL: Retiro no completado';
    END IF;

    v_picked_up := ediflow_private.emit_operational_event(
        v_org,
        v_building,
        v_unit,
        v_actor,
        'delivery',
        v_delivery,
        'picked_up',
        '{}'::jsonb,
        NULL,
        NULL
    );

    RAISE NOTICE 'PASS: Evento picked_up';

    IF v_created IS NULL
       OR v_assigned IS NULL
       OR v_notified IS NULL
       OR v_picked_up IS NULL
    THEN
        RAISE EXCEPTION 'FAIL: Identificadores de auditoria';
    END IF;

    PERFORM set_config(
        'ed209.audit.fixture',
        jsonb_build_object(
            'delivery', v_delivery,
            'actor', v_actor,
            'created', v_created,
            'assigned', v_assigned,
            'notified', v_notified,
            'picked_up', v_picked_up
        )::text,
        true
    );

END;
$lifecycle$;

RESET ROLE;


DO $verify$
DECLARE
    f jsonb := current_setting('ed209.fixture')::jsonb;

    a jsonb := current_setting('ed209.audit.fixture')::jsonb;

    v_delivery uuid := (a ->> 'delivery')::uuid;
    v_actor uuid := (a ->> 'actor')::uuid;
    v_unit uuid := (f ->> 'unit')::uuid;

BEGIN

    IF (
        SELECT count(*)
        FROM public.events
        WHERE entity_type = 'delivery'
          AND entity_id = v_delivery
    ) <> 4 THEN
        RAISE EXCEPTION 'FAIL: Cantidad de eventos';
    END IF;

    RAISE NOTICE 'PASS: Exactamente cuatro eventos';

    IF NOT EXISTS (
        SELECT 1
        FROM public.events
        WHERE id = (a ->> 'created')::uuid
          AND entity_id = v_delivery
          AND action = 'created'
          AND unit_id IS NULL
    ) THEN
        RAISE EXCEPTION 'FAIL: Evento created modificado';
    END IF;

    RAISE NOTICE 'PASS: Evento created conserva unidad nula';

    IF (
        SELECT count(*)
        FROM public.events
        WHERE entity_type = 'delivery'
          AND entity_id = v_delivery
          AND unit_id = v_unit
          AND action IN (
              'assigned',
              'notified',
              'picked_up'
          )
    ) <> 3 THEN
        RAISE EXCEPTION 'FAIL: Unidad de los eventos';
    END IF;

    RAISE NOTICE 'PASS: Unidad correcta en eventos posteriores';

    IF EXISTS (
        SELECT 1
        FROM public.events
        WHERE entity_type = 'delivery'
          AND entity_id = v_delivery
          AND (
              actor_person_id IS DISTINCT FROM v_actor
              OR actor_kind::text <> 'user'
              OR org_id IS DISTINCT FROM (f ->> 'org')::uuid
              OR building_id IS DISTINCT FROM (f ->> 'building')::uuid
          )
    ) THEN
        RAISE EXCEPTION 'FAIL: Actor o ambito incorrecto';
    END IF;

    RAISE NOTICE 'PASS: Actor y ambito reales';

    IF EXISTS (
        SELECT 1
        FROM public.events
        WHERE entity_type = 'delivery'
          AND entity_id = v_delivery
          AND payload IS DISTINCT FROM '{}'::jsonb
    ) THEN
        RAISE EXCEPTION 'FAIL: Payload no autorizado';
    END IF;

    RAISE NOTICE 'PASS: Eventos sin datos sensibles';

    IF NOT EXISTS (
        SELECT 1
        FROM public.deliveries
        WHERE id = v_delivery
          AND status::text = 'retirado'
          AND unit_id = v_unit
          AND picked_up_by_person_id = (f ->> 'tenant')::uuid
    ) THEN
        RAISE EXCEPTION 'FAIL: Estado final de la entrega';
    END IF;

    RAISE NOTICE 'PASS: Entrega retirada correctamente';

    RAISE NOTICE 'ED-209: CICLO DE AUDITORIA VALIDADO';

END;
$verify$;


SELECT
    action,
    unit_id IS NOT NULL AS has_unit,
    actor_kind,
    payload
FROM public.events
WHERE entity_type = 'delivery'
  AND entity_id = (
      current_setting('ed209.audit.fixture')::jsonb
      ->> 'delivery'
  )::uuid
ORDER BY CASE action
    WHEN 'created' THEN 1
    WHEN 'assigned' THEN 2
    WHEN 'notified' THEN 3
    WHEN 'picked_up' THEN 4
END;


SET LOCAL ROLE ediflow_app;

DO $security$
DECLARE
    f jsonb := current_setting('ed209.fixture')::jsonb;

    a jsonb := current_setting('ed209.audit.fixture')::jsonb;

    v_org uuid := (f ->> 'org')::uuid;
    v_building uuid := (f ->> 'building')::uuid;
    v_unit uuid := (f ->> 'unit')::uuid;
    v_actor uuid := (a ->> 'actor')::uuid;

    v_delivery uuid := gen_random_uuid();
    v_atomic uuid := gen_random_uuid();

    v_other_actor uuid;
    v_event uuid;

    c record;

BEGIN

    PERFORM set_config(
        'request.jwt.claims',
        jsonb_build_object(
            'sub', f ->> 'porterAuth',
            'role', 'authenticated',
            'org_id', v_org,
            'app_roles', jsonb_build_array('porter')
        )::text,
        true
    );

    PERFORM ediflow_private.create_delivery(
        v_delivery,
        v_building,
        v_unit,
        'paquete',
        NULL,
        NULL,
        'ED-209 seguridad auditoria',
        repeat('b', 64)
    );

    RAISE NOTICE 'PASS: Entrega de seguridad preparada';

    -- 1. Actor falso.

    BEGIN

        PERFORM ediflow_private.emit_operational_event(
            v_org,
            v_building,
            v_unit,
            (f ->> 'tenant')::uuid,
            'delivery',
            v_delivery,
            'created',
            '{}'::jsonb,
            NULL,
            NULL
        );

        RAISE EXCEPTION 'FAIL: Actor falso aceptado';

    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'PASS: Actor falso rechazado';
    END;

    -- 2. Unidad incorrecta.

    BEGIN

        PERFORM ediflow_private.emit_operational_event(
            v_org,
            v_building,
            NULL,
            v_actor,
            'delivery',
            v_delivery,
            'created',
            '{}'::jsonb,
            NULL,
            NULL
        );

        RAISE EXCEPTION 'FAIL: Unidad incorrecta aceptada';

    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'PASS: Unidad incorrecta rechazada';
    END;

    -- 3. Edificio incorrecto.

    BEGIN

        PERFORM ediflow_private.emit_operational_event(
            v_org,
            gen_random_uuid(),
            v_unit,
            v_actor,
            'delivery',
            v_delivery,
            'created',
            '{}'::jsonb,
            NULL,
            NULL
        );

        RAISE EXCEPTION 'FAIL: Edificio incorrecto aceptado';

    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'PASS: Edificio incorrecto rechazado';
    END;

    -- 4. Entrega de otra organizacion.

    BEGIN

        PERFORM ediflow_private.emit_operational_event(
            v_org,
            v_building,
            v_unit,
            v_actor,
            'delivery',
            (f ->> 'externalDelivery')::uuid,
            'created',
            '{}'::jsonb,
            NULL,
            NULL
        );

        RAISE EXCEPTION 'FAIL: Entrega externa aceptada';

    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'PASS: Entrega externa rechazada';
    END;

    -- 5. Accion fuera del dominio.

    BEGIN

        PERFORM ediflow_private.emit_operational_event(
            v_org,
            v_building,
            v_unit,
            v_actor,
            'delivery',
            v_delivery,
            'deleted',
            '{}'::jsonb,
            NULL,
            NULL
        );

        RAISE EXCEPTION 'FAIL: Accion invalida aceptada';

    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'PASS: Accion invalida rechazada';
    END;

    -- 6. Estados incompatibles.

    FOR c IN
        SELECT *
        FROM (
            VALUES
                ('notified'),
                ('picked_up')
        ) AS cases(action)
    LOOP

        BEGIN

            PERFORM ediflow_private.emit_operational_event(
                v_org,
                v_building,
                v_unit,
                v_actor,
                'delivery',
                v_delivery,
                c.action,
                '{}'::jsonb,
                NULL,
                NULL
            );

            RAISE EXCEPTION
                'FAIL: Estado incompatible: %',
                c.action;

        EXCEPTION
            WHEN insufficient_privilege THEN
                RAISE NOTICE
                    'PASS: Estado incompatible rechazado: %',
                    c.action;
        END;

    END LOOP;

    -- 7. Payload arbitrario.

    BEGIN

        PERFORM ediflow_private.emit_operational_event(
            v_org,
            v_building,
            v_unit,
            v_actor,
            'delivery',
            v_delivery,
            'created',
            '{"extra":"no autorizado"}'::jsonb,
            NULL,
            NULL
        );

        RAISE EXCEPTION 'FAIL: Payload arbitrario aceptado';

    EXCEPTION
        WHEN invalid_parameter_value THEN
            RAISE NOTICE 'PASS: Payload arbitrario rechazado';
    END;

    -- 8. Ambito declarado ajeno a entregas.

    BEGIN

        PERFORM ediflow_private.emit_operational_event(
            v_org,
            v_building,
            v_unit,
            v_actor,
            'delivery',
            v_delivery,
            'created',
            '{}'::jsonb,
            v_building,
            v_unit
        );

        RAISE EXCEPTION 'FAIL: Ambito declarado aceptado';

    EXCEPTION
        WHEN invalid_parameter_value THEN
            RAISE NOTICE 'PASS: Ambito declarado rechazado';
    END;

    -- 9. Roles sin autorizacion.

    FOR c IN
        SELECT *
        FROM (
            VALUES
                ('Administrador', 'adminAuth', 'admin'),
                ('Residente', 'tenantAuth', 'resident'),
                ('Portero sin turno', 'idlePorterAuth', 'porter')
        ) AS cases(label, auth_key, app_role)
    LOOP

        PERFORM set_config(
            'request.jwt.claims',
            jsonb_build_object(
                'sub', f ->> c.auth_key,
                'role', 'authenticated',
                'org_id', v_org,
                'app_roles',
                jsonb_build_array(c.app_role)
            )::text,
            true
        );

        SELECT person_id
        INTO v_other_actor
        FROM ediflow_private.current_account();

        IF v_other_actor IS NULL THEN
            RAISE EXCEPTION
                'FAIL: Identidad de prueba inexistente: %',
                c.label;
        END IF;

        BEGIN

            PERFORM ediflow_private.emit_operational_event(
                v_org,
                v_building,
                v_unit,
                v_other_actor,
                'delivery',
                v_delivery,
                'created',
                '{}'::jsonb,
                NULL,
                NULL
            );

            RAISE EXCEPTION
                'FAIL: Rol no autorizado aceptado: %',
                c.label;

        EXCEPTION
            WHEN insufficient_privilege THEN
                RAISE NOTICE
                    'PASS: Emision denegada: %',
                    c.label;
        END;

    END LOOP;

    -- 10. Solicitud sin contexto.

    PERFORM set_config(
        'request.jwt.claims',
        '{}',
        true
    );

    BEGIN

        PERFORM ediflow_private.emit_operational_event(
            v_org,
            v_building,
            v_unit,
            v_actor,
            'delivery',
            v_delivery,
            'created',
            '{}'::jsonb,
            NULL,
            NULL
        );

        RAISE EXCEPTION 'FAIL: Emision sin contexto aceptada';

    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'PASS: Emision sin contexto rechazada';
    END;

    -- Recuperar identidad autorizada.

    PERFORM set_config(
        'request.jwt.claims',
        jsonb_build_object(
            'sub', f ->> 'porterAuth',
            'role', 'authenticated',
            'org_id', v_org,
            'app_roles', jsonb_build_array('porter')
        )::text,
        true
    );

    -- 11. Control positivo.

    v_event := ediflow_private.emit_operational_event(
        v_org,
        v_building,
        v_unit,
        v_actor,
        'delivery',
        v_delivery,
        'created',
        '{}'::jsonb,
        NULL,
        NULL
    );

    IF v_event IS NULL THEN
        RAISE EXCEPTION 'FAIL: Control positivo';
    END IF;

    RAISE NOTICE 'PASS: Portero autorizado emite correctamente';

    -- 12. Atomicidad ante un fallo de auditoria.

    BEGIN

        PERFORM ediflow_private.create_delivery(
            v_atomic,
            v_building,
            NULL,
            'paquete',
            NULL,
            NULL,
            'ED-209 rollback auditoria',
            NULL
        );

        PERFORM ediflow_private.emit_operational_event(
            v_org,
            v_building,
            NULL,
            (f ->> 'tenant')::uuid,
            'delivery',
            v_atomic,
            'created',
            '{}'::jsonb,
            NULL,
            NULL
        );

        RAISE EXCEPTION 'FAIL: Auditoria incorrecta aceptada';

    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'PASS: Fallo de auditoria provocado';
    END;

    PERFORM set_config(
        'ed209.audit.security',
        jsonb_build_object(
            'delivery', v_delivery,
            'event', v_event,
            'atomic', v_atomic
        )::text,
        true
    );

END;
$security$;

RESET ROLE;


DO $verify_security$
DECLARE
    s jsonb := current_setting(
        'ed209.audit.security'
    )::jsonb;

BEGIN

    IF (
        SELECT count(*)
        FROM public.events
        WHERE entity_type = 'delivery'
          AND entity_id = (s ->> 'delivery')::uuid
    ) <> 1 THEN

        RAISE EXCEPTION
            'FAIL: Se registraron eventos no autorizados';

    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.events
        WHERE id = (s ->> 'event')::uuid
          AND entity_id = (s ->> 'delivery')::uuid
          AND action = 'created'
    ) THEN

        RAISE EXCEPTION
            'FAIL: Evento autorizado inexistente';

    END IF;

    RAISE NOTICE 'PASS: Solo existe el evento autorizado';

    IF EXISTS (
        SELECT 1
        FROM public.deliveries
        WHERE id = (s ->> 'atomic')::uuid
    ) THEN

        RAISE EXCEPTION
            'FAIL: Entrega persistida sin auditoria';

    END IF;

    RAISE NOTICE 'PASS: Creacion revertida al fallar auditoria';

    IF EXISTS (
        SELECT 1
        FROM public.events
        WHERE entity_type = 'delivery'
          AND entity_id = (s ->> 'atomic')::uuid
    ) THEN

        RAISE EXCEPTION
            'FAIL: Evento persistido tras el rollback';

    END IF;

    RAISE NOTICE 'PASS: No quedaron eventos de la operacion fallida';

    RAISE NOTICE 'ED-209: SEGURIDAD DE AUDITORIA VALIDADA';

END;
$verify_security$;

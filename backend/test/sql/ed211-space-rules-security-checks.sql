BEGIN;

GRANT ediflow_app TO CURRENT_USER
WITH SET TRUE, INHERIT FALSE;


DO $$
DECLARE
    v_profiles jsonb;
    v_org uuid;
    v_person uuid;
    v_building uuid;
    v_unit uuid;
    v_space uuid := gen_random_uuid();
    v_reservation uuid := gen_random_uuid();
    v_reservation_before jsonb;
BEGIN
    SELECT jsonb_object_agg(
        split_part(u.email, '@', 1),
        jsonb_build_object(
            'personId', a.person_id,
            'claims', jsonb_build_object(
                'sub', a.auth_user_id,
                'role', 'authenticated',
                'org_id', a.org_id,
                'app_roles', jsonb_build_array(ar.role_code)
            )
        )
    )
    INTO v_profiles
    FROM public.accounts a
    JOIN auth.users u
        ON u.id = a.auth_user_id
    JOIN public.account_roles ar
        ON ar.account_id = a.id
        AND ar.org_id = a.org_id
    JOIN public.roles r
        ON r.code = ar.role_code
    WHERE a.is_active = true
      AND r.is_active = true
      AND (
          (
              u.email IN (
                  'admin-a@demo.ediflow.local',
                  'admin-c@demo.ediflow.local'
              )
              AND ar.role_code = 'admin'
          )
          OR (
              u.email = 'resident-andes@demo.ediflow.local'
              AND ar.role_code = 'resident'
          )
          OR (
              u.email = 'porter-andes@demo.ediflow.local'
              AND ar.role_code = 'porter'
          )
      );

    IF v_profiles IS NULL OR NOT (
        v_profiles ?& ARRAY[
            'admin-a',
            'admin-c',
            'resident-andes',
            'porter-andes'
        ]
    ) THEN
        RAISE EXCEPTION 'Faltan cuentas de demo';
    END IF;

    v_org :=
        (v_profiles->'admin-a'->'claims'->>'org_id')::uuid;

    v_person :=
        (v_profiles->'resident-andes'->>'personId')::uuid;

    SELECT building_id, unit_id
    INTO v_building, v_unit
    FROM public.unit_memberships
    WHERE org_id = v_org
      AND person_id = v_person
      AND valid_from <= (CURRENT_TIMESTAMP AT TIME ZONE 'America/Argentina/Buenos_Aires')::date
      AND (
          valid_to IS NULL
          OR valid_to > (CURRENT_TIMESTAMP AT TIME ZONE 'America/Argentina/Buenos_Aires')::date
      )
    LIMIT 1;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'No existe una membresia vigente';
    END IF;

    INSERT INTO public.spaces (
        id,
        org_id,
        building_id,
        name,
        capacity,
        min_advance_minutes,
        max_duration_minutes,
        cancellation_limit_minutes
    )
    VALUES (
        v_space,
        v_org,
        v_building,
        'ED211 prueba ' || v_space::text,
        20,
        0,
        180,
        60
    );

    INSERT INTO public.reservations (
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
    VALUES (
        v_reservation,
        v_org,
        v_building,
        v_unit,
        v_space,
        v_person,
        now() + interval '7 days',
        now() + interval '7 days 2 hours',
        12
    )
    RETURNING to_jsonb(reservations)
    INTO v_reservation_before;

    PERFORM set_config(
        'ed211.fixture',
        jsonb_build_object(
            'profiles', v_profiles,
            'orgId', v_org,
            'buildingId', v_building,
            'spaceId', v_space,
            'reservationId', v_reservation,
            'reservationBefore', v_reservation_before
        )::text,
        true
    );

    RAISE NOTICE 'PASS: Espacio y reserva confirmada preparados';
END;
$$;


SET LOCAL ROLE ediflow_app;

DO $$
DECLARE
    v_fixture jsonb :=
        current_setting('ed211.fixture')::jsonb;

    v_profiles jsonb := v_fixture->'profiles';

    v_org uuid := (v_fixture->>'orgId')::uuid;
    v_space uuid := (v_fixture->>'spaceId')::uuid;

    v_other_org uuid :=
        (v_profiles->'admin-c'->'claims'->>'org_id')::uuid;

    v_profile text;
    v_result jsonb;
    v_expected jsonb;
BEGIN
    -- Solicitud sin identidad.

    PERFORM set_config(
        'request.jwt.claims',
        '{}',
        true
    );

    BEGIN
        PERFORM ediflow_private.update_space_rules(
            v_org, v_space,
            5, 480, 600, 60, 1440, 43200
        );

        RAISE EXCEPTION 'Acceso sin contexto permitido';

    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS: Solicitud sin contexto rechazada';
    END;


    -- Residentes y porteros no configuran espacios.

    FOREACH v_profile IN ARRAY ARRAY[
        'resident-andes',
        'porter-andes'
    ]
    LOOP
        PERFORM set_config(
            'request.jwt.claims',
            (v_profiles->v_profile->'claims')::text,
            true
        );

        BEGIN
            PERFORM ediflow_private.update_space_rules(
                v_org, v_space,
                5, 480, 600, 60, 1440, 43200
            );

            RAISE EXCEPTION
                'Rol no autorizado aceptado: %',
                v_profile;

        EXCEPTION WHEN insufficient_privilege THEN
            RAISE NOTICE 'PASS: Rol rechazado: %', v_profile;
        END;
    END LOOP;


    -- Intento de declarar falsamente el rol admin.

    PERFORM set_config(
        'request.jwt.claims',
        jsonb_set(
            v_profiles->'resident-andes'->'claims',
            '{app_roles}',
            '["admin"]'::jsonb
        )::text,
        true
    );

    BEGIN
        PERFORM ediflow_private.update_space_rules(
            v_org, v_space,
            5, 480, 600, 60, 1440, 43200
        );

        RAISE EXCEPTION 'Rol falso aceptado';

    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS: Rol admin falso rechazado';
    END;


    -- Administrador de otra organizacion.

    PERFORM set_config(
        'request.jwt.claims',
        (v_profiles->'admin-c'->'claims')::text,
        true
    );

    BEGIN
        PERFORM ediflow_private.update_space_rules(
            v_org, v_space,
            5, 480, 600, 60, 1440, 43200
        );

        RAISE EXCEPTION 'Administrador externo aceptado';

    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS: Organizacion externa rechazada';
    END;

    BEGIN
        PERFORM ediflow_private.update_space_rules(
            v_other_org, v_space,
            5, 480, 600, 60, 1440, 43200
        );

        RAISE EXCEPTION 'Espacio externo accesible';

    EXCEPTION WHEN no_data_found THEN
        RAISE NOTICE 'PASS: Espacio externo no accesible';
    END;


    -- Administrador autorizado.

    PERFORM set_config(
        'request.jwt.claims',
        (v_profiles->'admin-a'->'claims')::text,
        true
    );

    -- Impedir que se evite el procedimiento seguro.

    BEGIN
        UPDATE public.spaces
        SET capacity = 5
        WHERE id = v_space;

        RAISE EXCEPTION 'Actualizacion directa permitida';

    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS: Actualizacion directa rechazada';
    END;

    v_expected := jsonb_build_object(
        'capacity', 5,
        'openingMinute', 480,
        'closingMinute', 600,
        'maxDurationMinutes', 60,
        'minAdvanceMinutes', 1440,
        'maxAdvanceMinutes', 43200
    );

    v_result := ediflow_private.update_space_rules(
        v_org, v_space,
        5, 480, 600, 60, 1440, 43200
    );

    IF v_result IS DISTINCT FROM v_expected THEN
        RAISE EXCEPTION 'Configuracion devuelta incorrecta';
    END IF;

    RAISE NOTICE 'PASS: Administrador actualiza las reglas';


    -- Repetir exactamente la misma configuracion.

    v_result := ediflow_private.update_space_rules(
        v_org, v_space,
        5, 480, 600, 60, 1440, 43200
    );

    IF v_result IS DISTINCT FROM v_expected THEN
        RAISE EXCEPTION 'Operacion repetida incorrecta';
    END IF;

    RAISE NOTICE 'PASS: Configuracion identica aceptada';


    -- PostgreSQL sigue protegiendo reglas invalidas.

    BEGIN
        PERFORM ediflow_private.update_space_rules(
            v_org, v_space,
            0, 480, 600, 60, 1440, 43200
        );

        RAISE EXCEPTION 'Capacidad invalida aceptada';

    EXCEPTION WHEN check_violation THEN
        RAISE NOTICE 'PASS: Restricciones PostgreSQL activas';
    END;
END;
$$;

RESET ROLE;


DO $$
DECLARE
    v_fixture jsonb :=
        current_setting('ed211.fixture')::jsonb;

    v_space uuid := (v_fixture->>'spaceId')::uuid;

    v_reservation uuid :=
        (v_fixture->>'reservationId')::uuid;

    v_current_reservation jsonb;
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.spaces
        WHERE id = v_space
          AND capacity = 5
          AND max_duration_minutes = 60
          AND opening_minute = 480
          AND closing_minute = 600
    ) THEN
        RAISE EXCEPTION 'Las reglas no fueron actualizadas';
    END IF;

    RAISE NOTICE 'PASS: Reglas almacenadas correctamente';

    IF (
        SELECT COUNT(*)
        FROM public.events
        WHERE entity_type = 'space'
          AND entity_id = v_space
          AND action = 'updated'
    ) <> 1 THEN
        RAISE EXCEPTION 'Cantidad de eventos incorrecta';
    END IF;

    RAISE NOTICE 'PASS: Exactamente un evento de auditoria';

    IF NOT EXISTS (
        SELECT 1
        FROM public.events
        WHERE entity_type = 'space'
          AND entity_id = v_space
          AND action = 'updated'
          AND org_id = (v_fixture->>'orgId')::uuid
          AND building_id = (v_fixture->>'buildingId')::uuid
          AND unit_id IS NULL
          AND actor_kind = 'user'
          AND actor_person_id = (
              v_fixture->'profiles'->'admin-a'->>'personId'
          )::uuid
          AND payload->'before'->>'capacity' = '20'
          AND payload->'after'->>'capacity' = '5'
          AND payload->'before'->>'maxDurationMinutes' = '180'
          AND payload->'after'->>'maxDurationMinutes' = '60'
    ) THEN
        RAISE EXCEPTION 'Evento de auditoria incorrecto';
    END IF;

    RAISE NOTICE 'PASS: Actor, ambito y cambios correctos';

    SELECT to_jsonb(r)
    INTO v_current_reservation
    FROM public.reservations r
    WHERE r.id = v_reservation;

    IF v_current_reservation IS DISTINCT FROM
        v_fixture->'reservationBefore'
    THEN
        RAISE EXCEPTION 'La reserva existente fue modificada';
    END IF;

    RAISE NOTICE 'PASS: Reserva confirmada permanece intacta';
END;
$$;


ALTER POLICY audit_writer_space_rules_events_insert
ON public.events
WITH CHECK (false);

SET LOCAL ROLE ediflow_app;

DO $$
DECLARE
    v_fixture jsonb :=
        current_setting('ed211.fixture')::jsonb;

    v_error text;
BEGIN
    PERFORM set_config(
        'request.jwt.claims',
        (v_fixture->'profiles'->'admin-a'->'claims')::text,
        true
    );

    BEGIN
        PERFORM ediflow_private.update_space_rules(
            (v_fixture->>'orgId')::uuid,
            (v_fixture->>'spaceId')::uuid,
            6, 480, 600, 60, 1440, 43200
        );

        RAISE EXCEPTION 'El cambio se completo sin auditoria';

    EXCEPTION WHEN SQLSTATE 'P2001' THEN
        GET STACKED DIAGNOSTICS
            v_error = MESSAGE_TEXT;

        IF v_error <> 'Auditoria de reglas no disponible' THEN
            RAISE;
        END IF;

        RAISE NOTICE 'PASS: Fallo de auditoria provocado';
    END;
END;
$$;

RESET ROLE;

DO $$
DECLARE
    v_fixture jsonb :=
        current_setting('ed211.fixture')::jsonb;

    v_space uuid := (v_fixture->>'spaceId')::uuid;
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.spaces
        WHERE id = v_space
          AND capacity = 5
    ) THEN
        RAISE EXCEPTION 'Cambio no revertido';
    END IF;

    IF (
        SELECT COUNT(*)
        FROM public.events
        WHERE entity_id = v_space
          AND entity_type = 'space'
    ) <> 1 THEN
        RAISE EXCEPTION 'Eventos incorrectos tras el fallo';
    END IF;

    RAISE NOTICE 'PASS: Cambio revertido al fallar auditoria';

    RAISE NOTICE 'ED-211: SEGURIDAD Y AUDITORIA VALIDADAS';
END;
$$;

ROLLBACK;

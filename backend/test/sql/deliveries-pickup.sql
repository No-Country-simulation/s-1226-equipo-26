BEGIN;

DO $setup$

DECLARE

    v_org uuid := gen_random_uuid();
    v_external_org uuid := gen_random_uuid();

    v_building uuid := gen_random_uuid();
    v_other_building uuid := gen_random_uuid();

    v_unit uuid := gen_random_uuid();
    v_other_unit uuid := gen_random_uuid();
    v_external_unit uuid := gen_random_uuid();

    v_admin uuid := gen_random_uuid();
    v_external_admin uuid := gen_random_uuid();

    v_owner uuid := gen_random_uuid();
    v_tenant uuid := gen_random_uuid();
    v_tenant_no_account uuid := gen_random_uuid();
    v_expired uuid := gen_random_uuid();
    v_other_resident uuid := gen_random_uuid();
    v_porter uuid := gen_random_uuid();
    v_idle_porter uuid := gen_random_uuid();

    v_admin_auth uuid := gen_random_uuid();
    v_external_admin_auth uuid := gen_random_uuid();
    v_owner_auth uuid := gen_random_uuid();
    v_tenant_auth uuid := gen_random_uuid();
    v_expired_auth uuid := gen_random_uuid();
    v_other_resident_auth uuid := gen_random_uuid();
    v_porter_auth uuid := gen_random_uuid();
    v_idle_porter_auth uuid := gen_random_uuid();

    v_staff uuid := gen_random_uuid();
    v_other_staff uuid := gen_random_uuid();

    v_delivery uuid := gen_random_uuid();
    v_unassigned uuid := gen_random_uuid();
    v_other_delivery uuid := gen_random_uuid();
    v_external_delivery uuid := gen_random_uuid();

    v_account uuid;
    v_today date;

    r record;

BEGIN

    RAISE NOTICE 'ETAPA 1: Preparar fixtures';

    v_today := (
        now() AT TIME ZONE
        'America/Argentina/Buenos_Aires'
    )::date;


    -- Organizaciones.

    INSERT INTO public.organizations (
        id,
        name
    )
    VALUES
        (v_org, 'ED209-RLS-' || v_org::text),
        (
            v_external_org,
            'ED209-RLS-' || v_external_org::text
        );


    -- Edificios.

    INSERT INTO public.buildings (
        id,
        org_id,
        name,
        address
    )
    VALUES
        (
            v_building,
            v_org,
            'Edificio autorizado',
            'Direccion de prueba'
        ),
        (
            v_other_building,
            v_org,
            'Edificio no autorizado',
            'Direccion de prueba'
        );


    -- Unidades.

    INSERT INTO public.units (
        id,
        org_id,
        building_id,
        code
    )
    VALUES
        (v_unit, v_org, v_building, '101'),
        (v_other_unit, v_org, v_building, '102'),
        (
            v_external_unit,
            v_org,
            v_other_building,
            '201'
        );


    -- Personas.

    INSERT INTO public.people (
        id,
        org_id,
        full_name
    )
    VALUES
        (v_admin, v_org, 'Administrador'),
        (
            v_external_admin,
            v_external_org,
            'Administrador externo'
        ),
        (v_owner, v_org, 'Propietario'),
        (v_tenant, v_org, 'Inquilino vigente'),
        (
            v_tenant_no_account,
            v_org,
            'Inquilino sin cuenta'
        ),
        (v_expired, v_org, 'Inquilino vencido'),
        (v_other_resident, v_org, 'Otro residente'),
        (v_porter, v_org, 'Portero activo'),
        (v_idle_porter, v_org, 'Portero sin turno');


    -- Cuentas y roles.

    FOR r IN

        SELECT *

        FROM (

            VALUES

                (
                    v_admin,
                    v_org,
                    v_admin_auth,
                    'admin'
                ),

                (
                    v_external_admin,
                    v_external_org,
                    v_external_admin_auth,
                    'admin'
                ),

                (
                    v_owner,
                    v_org,
                    v_owner_auth,
                    'resident'
                ),

                (
                    v_tenant,
                    v_org,
                    v_tenant_auth,
                    'resident'
                ),

                (
                    v_expired,
                    v_org,
                    v_expired_auth,
                    'resident'
                ),

                (
                    v_other_resident,
                    v_org,
                    v_other_resident_auth,
                    'resident'
                ),

                (
                    v_porter,
                    v_org,
                    v_porter_auth,
                    'porter'
                ),

                (
                    v_idle_porter,
                    v_org,
                    v_idle_porter_auth,
                    'porter'
                )

        ) AS actors (
            person_id,
            org_id,
            auth_user_id,
            role_code
        )

    LOOP

        v_account := gen_random_uuid();

        INSERT INTO public.accounts (
            id,
            org_id,
            person_id,
            auth_user_id,
            is_active,
            updated_at
        )
        VALUES (
            v_account,
            r.org_id,
            r.person_id,
            r.auth_user_id,
            true,
            now()
        );


        INSERT INTO public.account_roles (
            org_id,
            account_id,
            role_code
        )
        VALUES (
            r.org_id,
            v_account,
            r.role_code
        );

    END LOOP;


    -- Membresias.

    INSERT INTO public.unit_memberships (
        id,
        org_id,
        building_id,
        unit_id,
        person_id,
        role,
        valid_from,
        valid_to
    )
    VALUES

        (
            gen_random_uuid(),
            v_org,
            v_building,
            v_unit,
            v_owner,
            'owner',
            v_today - 30,
            NULL
        ),

        (
            gen_random_uuid(),
            v_org,
            v_building,
            v_unit,
            v_tenant,
            'tenant',
            v_today - 5,
            NULL
        ),

        (
            gen_random_uuid(),
            v_org,
            v_building,
            v_unit,
            v_tenant_no_account,
            'tenant',
            v_today - 5,
            NULL
        ),

        (
            gen_random_uuid(),
            v_org,
            v_building,
            v_unit,
            v_expired,
            'tenant',
            v_today - 20,
            v_today - 1
        ),

        (
            gen_random_uuid(),
            v_org,
            v_building,
            v_other_unit,
            v_other_resident,
            'owner',
            v_today - 30,
            NULL
        );


    -- Personal de porteria.

    INSERT INTO public.staff (
        id,
        org_id,
        building_id,
        person_id,
        position
    )
    VALUES
        (
            v_staff,
            v_org,
            v_building,
            v_porter,
            'Portero'
        ),
        (
            v_other_staff,
            v_org,
            v_other_building,
            v_idle_porter,
            'Portero'
        );


    -- Unicamente el primer portero
    -- dispone de un turno vigente.

    INSERT INTO public.shifts (
        id,
        org_id,
        building_id,
        staff_id,
        starts_at,
        ends_at
    )
    VALUES (
        gen_random_uuid(),
        v_org,
        v_building,
        v_staff,
        now() - interval '1 hour',
        now() + interval '1 hour'
    );


    -- Entregas.

    INSERT INTO public.deliveries (
        id,
        org_id,
        building_id,
        unit_id,
        received_by_staff_id,
        description
    )
    VALUES

        (
            v_delivery,
            v_org,
            v_building,
            v_unit,
            v_staff,
            'ED209 RLS unidad principal'
        ),

        (
            v_unassigned,
            v_org,
            v_building,
            NULL,
            v_staff,
            'ED209 RLS sin unidad'
        ),

        (
            v_other_delivery,
            v_org,
            v_building,
            v_other_unit,
            v_staff,
            'ED209 RLS otra unidad'
        ),

        (
            v_external_delivery,
            v_org,
            v_other_building,
            v_external_unit,
            v_other_staff,
            'ED209 RLS otro edificio'
        );


    -- Conservar identificadores durante
    -- la transaccion de pruebas.

    PERFORM set_config(

        'ed209.fixture',

        jsonb_build_object(

            'org', v_org,
            'externalOrg', v_external_org,

            'building', v_building,
            'unit', v_unit,

            'owner', v_owner,
            'tenant', v_tenant,

            'tenantNoAccount', v_tenant_no_account,
            'expired', v_expired,

            'adminAuth', v_admin_auth,
            'externalAdminAuth', v_external_admin_auth,
            'ownerAuth', v_owner_auth,
            'tenantAuth', v_tenant_auth,
            'expiredAuth', v_expired_auth,
            'otherResidentAuth', v_other_resident_auth,
            'porterAuth', v_porter_auth,
            'idlePorterAuth', v_idle_porter_auth,

            'delivery', v_delivery,
            'unassigned', v_unassigned,
            'otherDelivery', v_other_delivery,
            'externalDelivery', v_external_delivery

        )::text,

        true

    );

    RAISE NOTICE 'PASS: Fixtures preparados';

END;

$setup$;

GRANT ediflow_app TO CURRENT_USER
WITH SET TRUE, INHERIT FALSE;

SET LOCAL ROLE ediflow_app;

DO $test$
DECLARE

    f jsonb := current_setting('ed209.fixture')::jsonb;

    v_code_delivery uuid := gen_random_uuid();
    v_locked_delivery uuid := gen_random_uuid();
    v_signature_delivery uuid := gen_random_uuid();

    v_signature uuid := gen_random_uuid();

    v_correct_proof text := repeat('a', 64);
    v_wrong_proof text := repeat('b', 64);

    v_result text;

BEGIN

    PERFORM set_config(
        'request.jwt.claims',
        jsonb_build_object(
            'sub', f->>'porterAuth',
            'org_id', f->>'org',
            'role', 'authenticated',
            'app_roles', jsonb_build_array('porter')
        )::text,
        true
    );

    RAISE NOTICE 'ETAPA 1: Preparar entregas';

    PERFORM ediflow_private.create_delivery(
        v_code_delivery,
        (f->>'building')::uuid,
        (f->>'unit')::uuid,
        'paquete',
        NULL,
        NULL,
        'ED209 pickup code test',
        v_correct_proof
    );

    PERFORM ediflow_private.create_delivery(
        v_locked_delivery,
        (f->>'building')::uuid,
        (f->>'unit')::uuid,
        'paquete',
        NULL,
        NULL,
        'ED209 pickup lock test',
        v_correct_proof
    );

    PERFORM ediflow_private.create_delivery(
        v_signature_delivery,
        (f->>'building')::uuid,
        (f->>'unit')::uuid,
        'paquete',
        NULL,
        NULL,
        'ED209 pickup signature test',
        v_correct_proof
    );

    RAISE NOTICE 'PASS: Entregas preparadas';


    RAISE NOTICE 'ETAPA 2: Persona sin cuenta';

    BEGIN

        PERFORM ediflow_private.pickup_delivery_code(
            v_signature_delivery,
            (f->>'tenantNoAccount')::uuid,
            v_correct_proof
        );

        RAISE EXCEPTION
            'FAIL: Persona sin cuenta retiro mediante codigo';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            RAISE NOTICE
                'PASS: Persona sin cuenta debe retirar mediante firma';

    END;


    RAISE NOTICE 'ETAPA 3: Retiro mediante codigo';

    v_result := ediflow_private.pickup_delivery_code(
        v_code_delivery,
        (f->>'tenant')::uuid,
        v_wrong_proof
    );

    IF v_result IS DISTINCT FROM 'invalid_code' THEN

        RAISE EXCEPTION
            'FAIL: Resultado inesperado: %', v_result;

    END IF;

    RAISE NOTICE 'PASS: Codigo incorrecto rechazado';

    v_result := ediflow_private.pickup_delivery_code(
        v_code_delivery,
        (f->>'tenant')::uuid,
        v_correct_proof
    );

    IF v_result IS DISTINCT FROM 'picked_up' THEN

        RAISE EXCEPTION
            'FAIL: El retiro correcto fallo: %', v_result;

    END IF;

    RAISE NOTICE
        'PASS: Retiro correcto sin notificacion previa';


    RAISE NOTICE 'ETAPA 4: Limite de intentos';

    FOR i IN 1..5 LOOP

        v_result := ediflow_private.pickup_delivery_code(
            v_locked_delivery,
            (f->>'tenant')::uuid,
            v_wrong_proof
        );

        IF i < 5 THEN

            IF v_result IS DISTINCT FROM 'invalid_code' THEN

                RAISE EXCEPTION
                    'FAIL: Intento inesperado: %, %',
                    i,
                    v_result;

            END IF;

        ELSE

            IF v_result IS DISTINCT FROM 'locked' THEN

                RAISE EXCEPTION
                    'FAIL: No se bloqueo la entrega';

            END IF;

        END IF;

        RAISE NOTICE 'PASS: Intento %: %', i, v_result;

    END LOOP;

    v_result := ediflow_private.pickup_delivery_code(
        v_locked_delivery,
        (f->>'tenant')::uuid,
        v_correct_proof
    );

    IF v_result IS DISTINCT FROM 'locked' THEN

        RAISE EXCEPTION
            'FAIL: Se permitio retirar durante el bloqueo';

    END IF;

    RAISE NOTICE
        'PASS: Codigo correcto rechazado durante el bloqueo';


    RAISE NOTICE 'ETAPA 5: Firma invalida';

    BEGIN

        PERFORM ediflow_private.pickup_delivery_signature(
            v_signature_delivery,
            (f->>'tenantNoAccount')::uuid,
            v_signature,
            'firma.txt',
            'text/plain',
            1024
        );

        RAISE EXCEPTION
            'FAIL: Se acepto una firma invalida';

    EXCEPTION

        WHEN SQLSTATE '22023' THEN

            RAISE NOTICE 'PASS: Firma invalida rechazada';

    END;

    IF (
        SELECT status
        FROM public.deliveries
        WHERE id = v_signature_delivery
    ) IS DISTINCT FROM 'recibido'::public.delivery_status THEN

        RAISE EXCEPTION
            'FAIL: La firma invalida modifico el estado';

    END IF;

    RAISE NOTICE
        'PASS: Entrega permanece pendiente';


    RAISE NOTICE 'ETAPA 6: Retiro mediante firma';

    PERFORM ediflow_private.notify_delivery(
        v_signature_delivery
    );

    PERFORM ediflow_private.pickup_delivery_signature(
        v_signature_delivery,
        (f->>'tenantNoAccount')::uuid,
        v_signature,
        'firma.png',
        'image/png',
        1024
    );

    RAISE NOTICE
        'PASS: Persona sin cuenta retiro mediante firma';


    RAISE NOTICE 'ETAPA 7: Proteger estados terminales';

    BEGIN

        PERFORM ediflow_private.pickup_delivery_code(
            v_code_delivery,
            (f->>'tenant')::uuid,
            v_correct_proof
        );

        RAISE EXCEPTION
            'FAIL: Se permitio retirar dos veces';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            RAISE NOTICE
                'PASS: Segundo retiro rechazado';

    END;


    PERFORM set_config(
        'ed209.pickup_fixture',
        jsonb_build_object(
            'codeDelivery', v_code_delivery,
            'lockedDelivery', v_locked_delivery,
            'signatureDelivery', v_signature_delivery,
            'signature', v_signature
        )::text,
        true
    );

END;
$test$;

RESET ROLE;


DO $verify$
DECLARE

    f jsonb := current_setting('ed209.fixture')::jsonb;

    p jsonb := current_setting('ed209.pickup_fixture')::jsonb;

BEGIN

    RAISE NOTICE 'ETAPA 8: Verificar datos persistidos';

    IF NOT EXISTS (
        SELECT 1
        FROM public.deliveries d
        WHERE d.id = (p->>'codeDelivery')::uuid
          AND d.status = 'retirado'
          AND d.pickup_method = 'code'
          AND d.picked_up_by_person_id = (f->>'tenant')::uuid
          AND d.picked_up_by_staff_id IS NOT NULL
          AND d.picked_up_by_person_name IS NOT NULL
          AND d.picked_up_at IS NOT NULL
          AND d.notified_at IS NULL
          AND d.pickup_code_hash IS NULL
          AND d.pickup_failed_attempts = 0
          AND d.pickup_attempt_window_started_at IS NULL
    ) THEN

        RAISE EXCEPTION
            'FAIL: Datos incorrectos en retiro mediante codigo';

    END IF;

    RAISE NOTICE
        'PASS: Retiro por codigo registrado correctamente';


    IF NOT EXISTS (
        SELECT 1
        FROM public.deliveries d
        WHERE d.id = (p->>'lockedDelivery')::uuid
          AND d.status = 'recibido'
          AND d.pickup_failed_attempts = 5
          AND d.pickup_attempt_window_started_at IS NOT NULL
    ) THEN

        RAISE EXCEPTION
            'FAIL: Bloqueo no registrado correctamente';

    END IF;

    RAISE NOTICE 'PASS: Intentos fallidos persistidos';


    IF NOT EXISTS (
        SELECT 1
        FROM public.deliveries d
        JOIN public.attachments a
          ON a.delivery_id = d.id
        WHERE d.id = (p->>'signatureDelivery')::uuid
          AND d.status = 'retirado'
          AND d.pickup_method = 'signature'
          AND d.picked_up_by_person_id =
              (f->>'tenantNoAccount')::uuid
          AND d.picked_up_by_person_name IS NOT NULL
          AND d.notified_at IS NOT NULL
          AND d.picked_up_at IS NOT NULL
          AND d.pickup_code_hash IS NULL
          AND a.id = (p->>'signature')::uuid
          AND a.kind = 'signature'
          AND a.org_id = d.org_id
          AND a.building_id = d.building_id
          AND a.unit_id = d.unit_id
    ) THEN

        RAISE EXCEPTION
            'FAIL: Retiro por firma inconsistente';

    END IF;

    RAISE NOTICE
        'PASS: Retiro y adjunto de firma registrados';

    RAISE NOTICE
        'ED-209: PRUEBAS FUNCIONALES DE RETIRO CORRECTAS';

END;
$verify$;



SET LOCAL ROLE ediflow_app;

DO $test$
DECLARE

    f jsonb := current_setting('ed209.fixture')::jsonb;

    p jsonb := current_setting('ed209.pickup_fixture')::jsonb;

    v_actor record;

BEGIN

    RAISE NOTICE 'ETAPA 9: Roles no autorizados';

    FOR v_actor IN
        SELECT *
        FROM (
            VALUES
                (f->>'adminAuth', 'admin', 'Administrador'),
                (f->>'tenantAuth', 'resident', 'Residente'),
                (f->>'idlePorterAuth', 'porter', 'Portero sin turno')
        ) AS actors(auth_id, role_code, actor_name)

    LOOP

        PERFORM set_config(
            'request.jwt.claims',
            jsonb_build_object(
                'sub', v_actor.auth_id,
                'org_id', f->>'org',
                'role', 'authenticated',
                'app_roles', jsonb_build_array(v_actor.role_code)
            )::text,
            true
        );

        BEGIN

            PERFORM ediflow_private.pickup_delivery_code(
                (p->>'lockedDelivery')::uuid,
                (f->>'tenant')::uuid,
                repeat('a', 64)
            );

            RAISE EXCEPTION
                'FAIL: Retiro permitido a %',
                v_actor.actor_name;

        EXCEPTION

            WHEN SQLSTATE '42501' THEN

                RAISE NOTICE
                    'PASS: % no puede registrar el retiro',
                    v_actor.actor_name;

        END;

    END LOOP;


    PERFORM set_config(
        'request.jwt.claims',
        jsonb_build_object(
            'sub', f->>'porterAuth',
            'org_id', f->>'org',
            'role', 'authenticated',
            'app_roles', jsonb_build_array('porter')
        )::text,
        true
    );


    RAISE NOTICE 'ETAPA 10: Regla PER-5 durante el retiro';

    BEGIN

        PERFORM ediflow_private.pickup_delivery_signature(
            (p->>'lockedDelivery')::uuid,
            (f->>'owner')::uuid,
            gen_random_uuid(),
            'firma.png',
            'image/png',
            1024
        );

        RAISE EXCEPTION
            'FAIL: Propietario retiro con inquilino vigente';

    EXCEPTION

        WHEN SQLSTATE '42501' OR SQLSTATE '55000' THEN

            RAISE NOTICE
                'PASS: Propietario con inquilino vigente no puede retirar';

    END;


    RAISE NOTICE 'ETAPA 11: Entrega sin unidad';

    BEGIN

        PERFORM ediflow_private.pickup_delivery_signature(
            (f->>'unassigned')::uuid,
            (f->>'tenant')::uuid,
            gen_random_uuid(),
            'firma.png',
            'image/png',
            1024
        );

        RAISE EXCEPTION
            'FAIL: Se permitio retirar una entrega sin unidad';

    EXCEPTION

        WHEN SQLSTATE '42501' OR SQLSTATE '55000' THEN

            RAISE NOTICE
                'PASS: Entrega sin unidad no puede retirarse';

    END;

END;
$test$;

RESET ROLE;


DO $expire$
DECLARE

    p jsonb := current_setting('ed209.pickup_fixture')::jsonb;

BEGIN

    RAISE NOTICE 'ETAPA 12: Simular vencimiento del bloqueo';

    UPDATE public.deliveries
    SET pickup_attempt_window_started_at =
        clock_timestamp() - interval '16 minutes'
    WHERE id = (p->>'lockedDelivery')::uuid;

    RAISE NOTICE
        'PASS: Ventana de intentos vencida simulada';

END;
$expire$;


SET LOCAL ROLE ediflow_app;

DO $retry$
DECLARE

    f jsonb := current_setting('ed209.fixture')::jsonb;

    p jsonb := current_setting('ed209.pickup_fixture')::jsonb;

    v_result text;

BEGIN

    PERFORM set_config(
        'request.jwt.claims',
        jsonb_build_object(
            'sub', f->>'porterAuth',
            'org_id', f->>'org',
            'role', 'authenticated',
            'app_roles', jsonb_build_array('porter')
        )::text,
        true
    );

    v_result := ediflow_private.pickup_delivery_code(
        (p->>'lockedDelivery')::uuid,
        (f->>'tenant')::uuid,
        repeat('b', 64)
    );

    IF v_result IS DISTINCT FROM 'invalid_code' THEN

        RAISE EXCEPTION
            'FAIL: No se reinicio la ventana: %',
            v_result;

    END IF;

    RAISE NOTICE
        'PASS: Se permiten nuevos intentos despues del vencimiento';

END;
$retry$;

RESET ROLE;


DO $verify$
DECLARE

    p jsonb := current_setting('ed209.pickup_fixture')::jsonb;

BEGIN

    IF NOT EXISTS (
        SELECT 1
        FROM public.deliveries
        WHERE id = (p->>'lockedDelivery')::uuid
          AND pickup_failed_attempts = 1
          AND status = 'recibido'
    ) THEN

        RAISE EXCEPTION
            'FAIL: El contador no se reinicio correctamente';

    END IF;

    RAISE NOTICE 'PASS: Contador reiniciado a un intento';

END;
$verify$;


SET LOCAL ROLE ediflow_app;

DO $finish$
DECLARE

    f jsonb := current_setting('ed209.fixture')::jsonb;

    p jsonb := current_setting('ed209.pickup_fixture')::jsonb;

    v_result text;

BEGIN

    v_result := ediflow_private.pickup_delivery_code(
        (p->>'lockedDelivery')::uuid,
        (f->>'tenant')::uuid,
        repeat('a', 64)
    );

    IF v_result IS DISTINCT FROM 'picked_up' THEN

        RAISE EXCEPTION
            'FAIL: No se pudo retirar despues del bloqueo';

    END IF;

    RAISE NOTICE
        'PASS: Retiro correcto despues del vencimiento del bloqueo';

    RAISE NOTICE
        'ED-209: SEGURIDAD DE RETIRO VALIDADA';

END;
$finish$;

RESET ROLE;

ROLLBACK;

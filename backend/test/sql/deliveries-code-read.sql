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

    v_delivery uuid := gen_random_uuid();

    v_proof text := repeat('a', 64);

    v_actor record;

    v_allowed boolean;

    v_result text;

BEGIN

    RAISE NOTICE 'ETAPA 1: Preparar entrega con prueba';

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

    PERFORM ediflow_private.create_delivery(
        v_delivery,
        (f->>'building')::uuid,
        (f->>'unit')::uuid,
        'paquete',
        NULL,
        NULL,
        'ED209 consulta de codigo',
        v_proof
    );

    RAISE NOTICE 'PASS: Entrega preparada';


    RAISE NOTICE 'ETAPA 2: Validar permisos';

    FOR v_actor IN

        SELECT *
        FROM (
            VALUES

                (
                    f->>'tenantAuth',
                    f->>'org',
                    'resident',
                    'Inquilino vigente',
                    true
                ),

                (
                    f->>'ownerAuth',
                    f->>'org',
                    'resident',
                    'Propietario con inquilino',
                    false
                ),

                (
                    f->>'otherResidentAuth',
                    f->>'org',
                    'resident',
                    'Residente de otra unidad',
                    false
                ),

                (
                    f->>'expiredAuth',
                    f->>'org',
                    'resident',
                    'Inquilino vencido',
                    false
                ),

                (
                    f->>'adminAuth',
                    f->>'org',
                    'admin',
                    'Administrador',
                    false
                ),

                (
                    f->>'porterAuth',
                    f->>'org',
                    'porter',
                    'Portero',
                    false
                ),

                (
                    f->>'externalAdminAuth',
                    f->>'externalOrg',
                    'admin',
                    'Administrador externo',
                    false
                )

        ) AS actors(
            auth_id,
            org_id,
            role_code,
            name,
            expected
        )

    LOOP

        PERFORM set_config(
            'request.jwt.claims',
            jsonb_build_object(
                'sub', v_actor.auth_id,
                'org_id', v_actor.org_id,
                'role', 'authenticated',
                'app_roles',
                    jsonb_build_array(v_actor.role_code)
            )::text,
            true
        );

        v_allowed :=
            ediflow_private.matches_delivery_pickup_proof(
                v_delivery,
                v_proof
            );

        IF v_allowed IS DISTINCT FROM v_actor.expected THEN

            RAISE EXCEPTION
                'FAIL: Permiso inesperado para %',
                v_actor.name;

        END IF;

        RAISE NOTICE
            'PASS: %',
            v_actor.name;

    END LOOP;


    RAISE NOTICE 'ETAPA 3: Pruebas incorrectas';

    PERFORM set_config(
        'request.jwt.claims',
        jsonb_build_object(
            'sub', f->>'tenantAuth',
            'org_id', f->>'org',
            'role', 'authenticated',
            'app_roles', jsonb_build_array('resident')
        )::text,
        true
    );

    IF ediflow_private.matches_delivery_pickup_proof(
        v_delivery,
        repeat('b', 64)
    ) THEN

        RAISE EXCEPTION 'FAIL: Prueba incorrecta aceptada';

    END IF;

    RAISE NOTICE 'PASS: Prueba incorrecta rechazada';


    IF ediflow_private.matches_delivery_pickup_proof(
        (f->>'unassigned')::uuid,
        v_proof
    ) THEN

        RAISE EXCEPTION
            'FAIL: Entrega sin unidad autorizada';

    END IF;

    RAISE NOTICE
        'PASS: Entrega sin unidad rechazada';


    IF ediflow_private.matches_delivery_pickup_proof(
        (f->>'delivery')::uuid,
        v_proof
    ) THEN

        RAISE EXCEPTION
            'FAIL: Entrega sin prueba autorizada';

    END IF;

    RAISE NOTICE
        'PASS: Entrega sin prueba rechazada';


    RAISE NOTICE 'ETAPA 4: Entrega retirada';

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
        v_delivery,
        (f->>'tenant')::uuid,
        v_proof
    );

    IF v_result IS DISTINCT FROM 'picked_up' THEN

        RAISE EXCEPTION
            'FAIL: No se pudo preparar el retiro';

    END IF;

    PERFORM set_config(
        'request.jwt.claims',
        jsonb_build_object(
            'sub', f->>'tenantAuth',
            'org_id', f->>'org',
            'role', 'authenticated',
            'app_roles', jsonb_build_array('resident')
        )::text,
        true
    );

    IF ediflow_private.matches_delivery_pickup_proof(
        v_delivery,
        v_proof
    ) THEN

        RAISE EXCEPTION
            'FAIL: Entrega retirada sigue autorizada';

    END IF;

    RAISE NOTICE
        'PASS: Entrega retirada no permite consultar el codigo';

    RAISE NOTICE
        'ED-209: CONSULTA SEGURA DEL CODIGO VALIDADA';

END;
$test$;

RESET ROLE;

ROLLBACK;

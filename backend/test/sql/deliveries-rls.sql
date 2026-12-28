BEGIN;


-- =============================================
-- ED-209: PRUEBAS DE AUTORIZACION
-- =============================================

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


-- =============================================
-- 2. EJECUTAR CON EL ROL RESTRINGIDO
-- =============================================

GRANT ediflow_app TO CURRENT_USER
WITH SET TRUE, INHERIT FALSE;

SET LOCAL ROLE ediflow_app;


DO $test$

DECLARE

    f jsonb :=
        current_setting('ed209.fixture')::jsonb;

    v_ids uuid[];
    v_expected uuid[];
    v_visible uuid[];

    v_eligible uuid[];

    r record;

BEGIN

    v_ids := ARRAY[

        (f->>'delivery')::uuid,
        (f->>'unassigned')::uuid,
        (f->>'otherDelivery')::uuid,
        (f->>'externalDelivery')::uuid

    ];


    -- =========================================
    -- 3. MATRIZ DE VISIBILIDAD
    -- =========================================

    RAISE NOTICE 'ETAPA 2: Visibilidad por identidad';

    FOR r IN

        SELECT *

        FROM (

            VALUES

                (
                    'Admin autorizado',
                    f->>'adminAuth',
                    f->>'org',
                    'admin',
                    v_ids
                ),

                (
                    'Admin externo',
                    f->>'externalAdminAuth',
                    f->>'externalOrg',
                    'admin',
                    ARRAY[]::uuid[]
                ),

                (
                    'Portero con turno vigente',
                    f->>'porterAuth',
                    f->>'org',
                    'porter',
                    ARRAY[
                        (f->>'delivery')::uuid,
                        (f->>'unassigned')::uuid,
                        (f->>'otherDelivery')::uuid
                    ]
                ),

                (
                    'Portero sin turno',
                    f->>'idlePorterAuth',
                    f->>'org',
                    'porter',
                    ARRAY[]::uuid[]
                ),

                (
                    'Propietario con inquilino',
                    f->>'ownerAuth',
                    f->>'org',
                    'resident',
                    ARRAY[]::uuid[]
                ),

                (
                    'Inquilino vigente',
                    f->>'tenantAuth',
                    f->>'org',
                    'resident',
                    ARRAY[(f->>'delivery')::uuid]
                ),

                (
                    'Inquilino vencido',
                    f->>'expiredAuth',
                    f->>'org',
                    'resident',
                    ARRAY[]::uuid[]
                ),

                (
                    'Residente de otra unidad',
                    f->>'otherResidentAuth',
                    f->>'org',
                    'resident',
                    ARRAY[(f->>'otherDelivery')::uuid]
                )

        ) AS cases (
            label,
            auth_user_id,
            org_id,
            role_code,
            expected_ids
        )

    LOOP

        PERFORM set_config(

            'request.jwt.claims',

            jsonb_build_object(
                'sub', r.auth_user_id,
                'org_id', r.org_id,
                'role', 'authenticated',
                'app_roles', jsonb_build_array(r.role_code)
            )::text,

            true

        );


        SELECT COALESCE(
            array_agg(d.id ORDER BY d.id),
            ARRAY[]::uuid[]
        )

        INTO v_visible

        FROM public.deliveries d

        WHERE d.id = ANY(v_ids);


        SELECT COALESCE(
            array_agg(x.id ORDER BY x.id),
            ARRAY[]::uuid[]
        )

        INTO v_expected

        FROM unnest(r.expected_ids) AS x(id);


        IF v_visible IS DISTINCT FROM v_expected THEN

            RAISE EXCEPTION

                'FAIL: %, esperadas %, visibles %',

                r.label,
                v_expected,
                v_visible;

        END IF;

        RAISE NOTICE 'PASS: %', r.label;

    END LOOP;


    -- =========================================
    -- 4. ELEGIBILIDAD DE RETIRO
    -- =========================================

    RAISE NOTICE 'ETAPA 3: Personas elegibles';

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


    SELECT COALESCE(
        array_agg(e.person_id ORDER BY e.person_id),
        ARRAY[]::uuid[]
    )

    INTO v_eligible

    FROM ediflow_private.list_delivery_pickup_eligible(

        (f->>'delivery')::uuid

    ) e;


    SELECT array_agg(x.id ORDER BY x.id)

    INTO v_expected

    FROM unnest(

        ARRAY[
            (f->>'tenant')::uuid,
            (f->>'tenantNoAccount')::uuid
        ]

    ) AS x(id);


    IF v_eligible IS DISTINCT FROM v_expected THEN

        RAISE EXCEPTION
            'FAIL: Lista de personas elegibles incorrecta';

    END IF;

    RAISE NOTICE
        'PASS: Solo inquilinos vigentes, incluso sin cuenta';


    -- =========================================
    -- 5. ENTREGA SIN ASIGNAR
    -- =========================================

    BEGIN

        PERFORM 1

        FROM ediflow_private.list_delivery_pickup_eligible(

            (f->>'unassigned')::uuid

        );

        RAISE EXCEPTION
            'FAIL: Personas consultadas sin unidad asignada';

    EXCEPTION

        WHEN insufficient_privilege THEN

            RAISE NOTICE
                'PASS: Elegibilidad sin unidad denegada';

    END;


    -- =========================================
    -- 6. OTRO EDIFICIO
    -- =========================================

    BEGIN

        PERFORM 1

        FROM ediflow_private.list_delivery_pickup_eligible(

            (f->>'externalDelivery')::uuid

        );

        RAISE EXCEPTION
            'FAIL: Se consultaron personas de otro edificio';

    EXCEPTION

        WHEN insufficient_privilege THEN

            RAISE NOTICE
                'PASS: Elegibilidad de otro edificio denegada';

    END;


    -- =========================================
    -- 7. PROTEGER DATOS INTERNOS
    -- =========================================

    BEGIN

        PERFORM pickup_code_hash

        FROM public.deliveries

        WHERE id = (f->>'delivery')::uuid;

        RAISE EXCEPTION
            'FAIL: Se pudo consultar el hash';

    EXCEPTION

        WHEN insufficient_privilege THEN

            RAISE NOTICE
                'PASS: Hash protegido';

    END;


    BEGIN

        UPDATE public.deliveries

        SET type = 'otro'

        WHERE id = (f->>'delivery')::uuid;

        RAISE EXCEPTION
            'FAIL: Escritura directa autorizada';

    EXCEPTION

        WHEN insufficient_privilege THEN

            RAISE NOTICE
                'PASS: Escritura directa denegada';

    END;


    -- =========================================
    -- 8. RESIDENTE SIN ACCESO AL SELECTOR
    -- =========================================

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


    BEGIN

        PERFORM 1

        FROM ediflow_private.list_delivery_pickup_eligible(

            (f->>'delivery')::uuid

        );

        RAISE EXCEPTION
            'FAIL: Residente accedio al selector de porteria';

    EXCEPTION

        WHEN insufficient_privilege THEN

            RAISE NOTICE
                'PASS: Selector reservado a porteria';

    END;


    -- =========================================
    -- 9. SIN CONTEXTO
    -- =========================================

    PERFORM set_config(
        'request.jwt.claims',
        '',
        true
    );


    IF EXISTS (

        SELECT 1

        FROM public.deliveries

        WHERE id = ANY(v_ids)

    ) THEN

        RAISE EXCEPTION
            'FAIL: Entregas visibles sin contexto';

    END IF;

    RAISE NOTICE 'PASS: Sin contexto denegado';

END;

$test$;


RESET ROLE;


-- =============================================
-- 10. FINALIZAR MEMBRESIAS DE INQUILINOS
-- =============================================

DO $end_memberships$

DECLARE

    f jsonb :=
        current_setting('ed209.fixture')::jsonb;

BEGIN

    UPDATE public.unit_memberships

    SET valid_to = (

        now() AT TIME ZONE
        'America/Argentina/Buenos_Aires'

    )::date

    WHERE org_id = (f->>'org')::uuid

      AND unit_id = (f->>'unit')::uuid

      AND person_id IN (

          (f->>'tenant')::uuid,

          (f->>'tenantNoAccount')::uuid

      );

END;

$end_memberships$;


SET LOCAL ROLE ediflow_app;


DO $restore_owner$

DECLARE

    f jsonb :=
        current_setting('ed209.fixture')::jsonb;

BEGIN

    RAISE NOTICE
        'ETAPA 4: Recuperacion de permisos del propietario';

    PERFORM set_config(

        'request.jwt.claims',

        jsonb_build_object(

            'sub', f->>'ownerAuth',
            'org_id', f->>'org',
            'role', 'authenticated',
            'app_roles', jsonb_build_array('resident')

        )::text,

        true

    );


    IF NOT EXISTS (

        SELECT 1

        FROM public.deliveries

        WHERE id = (f->>'delivery')::uuid

    ) THEN

        RAISE EXCEPTION
            'FAIL: El propietario no recupero acceso';

    END IF;


    RAISE NOTICE
        'PASS: Propietario recupera acceso al finalizar alquiler';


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


    IF EXISTS (

        SELECT 1

        FROM public.deliveries

        WHERE id = (f->>'delivery')::uuid

    ) THEN

        RAISE EXCEPTION
            'FAIL: El inquilino vencido mantiene acceso';

    END IF;


    RAISE NOTICE
        'PASS: Inquilino pierde acceso al finalizar membresia';


    RAISE NOTICE
        'ED-209: RLS Y PER-5 VALIDADOS';

END;

$restore_owner$;


RESET ROLE;

ROLLBACK;


SELECT COUNT(*) AS remaining_test_deliveries
FROM public.deliveries
WHERE description LIKE 'ED209 RLS%';


SELECT COUNT(*) AS remaining_test_organizations
FROM public.organizations
WHERE name LIKE 'ED209-RLS-%';

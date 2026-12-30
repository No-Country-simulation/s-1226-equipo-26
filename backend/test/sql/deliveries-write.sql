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

-- =============================================
-- ED-209: ESCRITURAS CONTROLADAS
-- =============================================

DO $prepare_writer$

DECLARE

    f jsonb :=
        current_setting('ed209.fixture')::jsonb;

    v_other_building uuid;

    v_other_unit uuid;

BEGIN

    SELECT
        building_id,
        unit_id

    INTO
        v_other_building,
        v_other_unit

    FROM public.deliveries

    WHERE id = (f->>'externalDelivery')::uuid;


    PERFORM set_config(

        'ed209.writer_fixture',

        jsonb_build_object(

            'otherBuilding', v_other_building,

            'otherUnit', v_other_unit,

            'newDelivery', gen_random_uuid(),

            'assignedDelivery', gen_random_uuid(),

            'photo', gen_random_uuid()

        )::text,

        true

    );

END;

$prepare_writer$;


GRANT ediflow_app TO CURRENT_USER
WITH SET TRUE, INHERIT FALSE;

SET LOCAL ROLE ediflow_app;


DO $writer_test$

DECLARE

    f jsonb :=
        current_setting('ed209.fixture')::jsonb;

    w jsonb :=
        current_setting('ed209.writer_fixture')::jsonb;

    v_delivery uuid :=
        (w->>'newDelivery')::uuid;

    v_assigned_delivery uuid :=
        (w->>'assignedDelivery')::uuid;

    v_photo uuid :=
        (w->>'photo')::uuid;

    v_building uuid :=
        (f->>'building')::uuid;

    v_unit uuid :=
        (f->>'unit')::uuid;

    v_hash text := repeat('a', 64);

    v_person uuid;

    r record;

BEGIN

    -- =========================================
    -- 1. ROLES NO AUTORIZADOS
    -- =========================================

    RAISE NOTICE 'ETAPA 1: Roles no autorizados';

    FOR r IN

        SELECT *

        FROM (

            VALUES

                (
                    'Administrador',
                    f->>'adminAuth',
                    'admin'
                ),

                (
                    'Residente',
                    f->>'tenantAuth',
                    'resident'
                ),

                (
                    'Portero sin turno',
                    f->>'idlePorterAuth',
                    'porter'
                )

        ) AS actors (
            label,
            auth_user_id,
            role_code
        )

    LOOP

        PERFORM set_config(

            'request.jwt.claims',

            jsonb_build_object(

                'sub', r.auth_user_id,

                'org_id', f->>'org',

                'role', 'authenticated',

                'app_roles',
                    jsonb_build_array(r.role_code)

            )::text,

            true

        );


        BEGIN

            PERFORM ediflow_private.create_delivery(

                gen_random_uuid(),
                v_building,
                NULL,
                'paquete',
                NULL,
                NULL,
                'ED209 escritura denegada',
                NULL

            );

            RAISE EXCEPTION
                'FAIL: % pudo crear una entrega',
                r.label;

        EXCEPTION

            WHEN insufficient_privilege THEN

                RAISE NOTICE
                    'PASS: % no puede crear entregas',
                    r.label;

        END;


        BEGIN

            PERFORM ediflow_private.assign_delivery(

                (f->>'unassigned')::uuid,

                v_unit,

                v_hash

            );

            RAISE EXCEPTION
                'FAIL: % pudo asignar una entrega',
                r.label;

        EXCEPTION

            WHEN insufficient_privilege THEN

                RAISE NOTICE
                    'PASS: % no puede asignar',
                    r.label;

        END;


        BEGIN

            PERFORM ediflow_private.notify_delivery(

                (f->>'delivery')::uuid

            );

            RAISE EXCEPTION
                'FAIL: % pudo notificar',
                r.label;

        EXCEPTION

            WHEN insufficient_privilege THEN

                RAISE NOTICE
                    'PASS: % no puede notificar',
                    r.label;

        END;


        BEGIN

            PERFORM ediflow_private.register_delivery_photo(

                (f->>'delivery')::uuid,

                gen_random_uuid(),

                'foto.jpg',

                'image/jpeg',

                1024

            );

            RAISE EXCEPTION
                'FAIL: % pudo registrar una foto',
                r.label;

        EXCEPTION

            WHEN insufficient_privilege THEN

                RAISE NOTICE
                    'PASS: % no puede registrar fotos',
                    r.label;

        END;

    END LOOP;


    -- =========================================
    -- 2. PORTERO AUTORIZADO
    -- =========================================

    RAISE NOTICE 'ETAPA 2: Porteria autorizada';

    PERFORM set_config(

        'request.jwt.claims',

        jsonb_build_object(

            'sub', f->>'porterAuth',

            'org_id', f->>'org',

            'role', 'authenticated',

            'app_roles',
                jsonb_build_array('porter')

        )::text,

        true

    );


    SELECT a.person_id

    INTO v_person

    FROM ediflow_private.current_account() a;


    -- =========================================
    -- 3. CREAR ENTREGA SIN UNIDAD
    -- =========================================

    PERFORM ediflow_private.create_delivery(

        v_delivery,

        v_building,

        NULL,

        'paquete',

        'Correo de prueba',

        'ED209-TEST-001',

        'ED209 escritura sin unidad',

        NULL

    );


    IF NOT EXISTS (

        SELECT 1

        FROM public.deliveries

        WHERE id = v_delivery

          AND unit_id IS NULL

          AND status = 'recibido'

    ) THEN

        RAISE EXCEPTION
            'FAIL: Entrega sin unidad incorrecta';

    END IF;

    RAISE NOTICE
        'PASS: Portero registra entrega sin unidad';


    -- =========================================
    -- 4. CREAR ENTREGA ASIGNADA
    -- =========================================

    PERFORM ediflow_private.create_delivery(

        v_assigned_delivery,

        v_building,

        v_unit,

        'paquete',

        NULL,

        NULL,

        'ED209 escritura asignada',

        v_hash

    );


    IF NOT EXISTS (

        SELECT 1

        FROM public.deliveries

        WHERE id = v_assigned_delivery

          AND unit_id = v_unit

          AND status = 'recibido'

    ) THEN

        RAISE EXCEPTION
            'FAIL: Entrega asignada incorrecta';

    END IF;

    RAISE NOTICE
        'PASS: Portero registra entrega asignada';


    -- =========================================
    -- 5. PROTEGER OTROS EDIFICIOS
    -- =========================================

    BEGIN

        PERFORM ediflow_private.create_delivery(

            gen_random_uuid(),

            (w->>'otherBuilding')::uuid,

            NULL,
            'paquete',
            NULL,
            NULL,
            NULL,
            NULL

        );

        RAISE EXCEPTION
            'FAIL: Creacion fuera del edificio permitida';

    EXCEPTION

        WHEN insufficient_privilege THEN

            RAISE NOTICE
                'PASS: Creacion en otro edificio denegada';

    END;


    BEGIN

        PERFORM ediflow_private.create_delivery(

            gen_random_uuid(),

            v_building,

            (w->>'otherUnit')::uuid,

            'paquete',
            NULL,
            NULL,
            NULL,
            v_hash

        );

        RAISE EXCEPTION
            'FAIL: Unidad de otro edificio permitida';

    EXCEPTION

        WHEN insufficient_privilege THEN

            RAISE NOTICE
                'PASS: Unidad de otro edificio denegada';

    END;


    BEGIN

        PERFORM ediflow_private.notify_delivery(

            (f->>'externalDelivery')::uuid

        );

        RAISE EXCEPTION
            'FAIL: Notificacion de otro edificio permitida';

    EXCEPTION

        WHEN insufficient_privilege THEN

            RAISE NOTICE
                'PASS: Notificacion de otro edificio denegada';

    END;


    -- =========================================
    -- 6. PROTEGER CREDENCIAL DE RETIRO
    -- =========================================

    BEGIN

        PERFORM ediflow_private.create_delivery(

            gen_random_uuid(),

            v_building,

            v_unit,

            'paquete',
            NULL,
            NULL,
            NULL,

            '123456'

        );

        RAISE EXCEPTION
            'FAIL: Codigo en texto plano admitido';

    EXCEPTION

        WHEN invalid_parameter_value THEN

            RAISE NOTICE
                'PASS: Codigo en texto plano rechazado';

    END;


    -- =========================================
    -- 7. REGISTRAR FOTOGRAFIA
    -- =========================================

    RAISE NOTICE 'ETAPA 3: Fotografias';

    PERFORM ediflow_private.register_delivery_photo(

        v_delivery,
        v_photo,
        'paquete.jpg',
        'image/jpeg',
        1024

    );


    IF NOT EXISTS (

        SELECT 1

        FROM public.attachments

        WHERE id = v_photo

          AND delivery_id = v_delivery

          AND unit_id IS NULL

          AND bucket = 'deliveries'

          AND kind = 'photo'

          AND uploaded_by_person_id = v_person

          AND storage_path = format(

              '%s/%s/%s/%s',

              f->>'org',

              v_building,

              v_delivery,

              v_photo

          )

    ) THEN

        RAISE EXCEPTION
            'FAIL: Metadatos de fotografia incorrectos';

    END IF;

    RAISE NOTICE
        'PASS: Foto registrada con identidad y ruta reales';


    -- =========================================
    -- 8. RECHAZAR ARCHIVOS INVALIDOS
    -- =========================================

    FOR r IN

        SELECT *

        FROM (

            VALUES

                (
                    'MIME no autorizado',
                    'archivo.exe',
                    'application/octet-stream',
                    1024
                ),

                (
                    'Archivo demasiado grande',
                    'foto.jpg',
                    'image/jpeg',
                    5242881
                ),

                (
                    'Nombre con ruta',
                    '../foto.jpg',
                    'image/jpeg',
                    1024
                ),

                (
                    'Archivo vacio',
                    'foto.jpg',
                    'image/jpeg',
                    0
                )

        ) AS files (
            label,
            file_name,
            mime_type,
            size_bytes
        )

    LOOP

        BEGIN

            PERFORM ediflow_private.register_delivery_photo(

                v_delivery,

                gen_random_uuid(),

                r.file_name,

                r.mime_type,

                r.size_bytes

            );

            RAISE EXCEPTION
                'FAIL: % permitido',
                r.label;

        EXCEPTION

            WHEN invalid_parameter_value THEN

                RAISE NOTICE
                    'PASS: % rechazado',
                    r.label;

        END;

    END LOOP;


    -- =========================================
    -- 9. NOTIFICACION SIN UNIDAD
    -- =========================================

    BEGIN

        PERFORM ediflow_private.notify_delivery(
            v_delivery
        );

        RAISE EXCEPTION
            'FAIL: Notificacion sin unidad permitida';

    EXCEPTION

        WHEN object_not_in_prerequisite_state THEN

            RAISE NOTICE
                'PASS: Notificacion sin unidad rechazada';

    END;


    -- =========================================
    -- 10. ASIGNAR UNIDAD
    -- =========================================

    RAISE NOTICE 'ETAPA 4: Asignacion';

    BEGIN

        PERFORM ediflow_private.assign_delivery(

            v_delivery,

            (w->>'otherUnit')::uuid,

            v_hash

        );

        RAISE EXCEPTION
            'FAIL: Asignacion fuera del edificio permitida';

    EXCEPTION

        WHEN insufficient_privilege THEN

            RAISE NOTICE
                'PASS: Asignacion fuera del edificio denegada';

    END;


    PERFORM ediflow_private.assign_delivery(

        v_delivery,

        v_unit,

        v_hash

    );


    IF NOT EXISTS (

        SELECT 1

        FROM public.deliveries

        WHERE id = v_delivery

          AND unit_id = v_unit

    )

    OR NOT EXISTS (

        SELECT 1

        FROM public.attachments

        WHERE id = v_photo

          AND unit_id = v_unit

    ) THEN

        RAISE EXCEPTION
            'FAIL: Asignacion o sincronizacion incorrecta';

    END IF;

    RAISE NOTICE
        'PASS: Entrega y fotografia asignadas atomicamente';


    BEGIN

        PERFORM ediflow_private.assign_delivery(

            v_delivery,

            v_unit,

            v_hash

        );

        RAISE EXCEPTION
            'FAIL: Reasignacion permitida';

    EXCEPTION

        WHEN object_not_in_prerequisite_state THEN

            RAISE NOTICE
                'PASS: Reasignacion rechazada';

    END;


    -- =========================================
    -- 11. NOTIFICAR ENTREGA
    -- =========================================

    RAISE NOTICE 'ETAPA 5: Notificacion';

    PERFORM ediflow_private.notify_delivery(
        v_delivery
    );


    IF NOT EXISTS (

        SELECT 1

        FROM public.deliveries

        WHERE id = v_delivery

          AND status = 'notificado'

          AND notified_at IS NOT NULL

    ) THEN

        RAISE EXCEPTION
            'FAIL: Notificacion incorrecta';

    END IF;

    RAISE NOTICE
        'PASS: Entrega notificada correctamente';


    BEGIN

        PERFORM ediflow_private.notify_delivery(
            v_delivery
        );

        RAISE EXCEPTION
            'FAIL: Notificacion duplicada permitida';

    EXCEPTION

        WHEN object_not_in_prerequisite_state THEN

            RAISE NOTICE
                'PASS: Notificacion duplicada rechazada';

    END;


    -- =========================================
    -- 12. PROTEGER ESCRITURA DIRECTA
    -- =========================================

    BEGIN

        UPDATE public.deliveries

        SET status = 'retirado'

        WHERE id = v_delivery;

        RAISE EXCEPTION
            'FAIL: Retiro mediante SQL directo permitido';

    EXCEPTION

        WHEN insufficient_privilege THEN

            RAISE NOTICE
                'PASS: Retiro directo denegado';

    END;


    -- =========================================
    -- 13. SIN CONTEXTO
    -- =========================================

    PERFORM set_config(

        'request.jwt.claims',

        '',

        true

    );


    BEGIN

        PERFORM ediflow_private.create_delivery(

            gen_random_uuid(),

            v_building,

            NULL,
            'paquete',
            NULL,
            NULL,
            NULL,
            NULL

        );

        RAISE EXCEPTION
            'FAIL: Escritura sin contexto permitida';

    EXCEPTION

        WHEN insufficient_privilege THEN

            RAISE NOTICE
                'PASS: Escritura sin contexto denegada';

    END;


    RAISE NOTICE
        'ED-209: OPERACIONES DE ESCRITURA VALIDADAS';

END;

$writer_test$;


RESET ROLE;


-- =============================================
-- 14. VERIFICAR CREDENCIAL PERSISTIDA
-- =============================================

DO $verify_hash$

DECLARE

    w jsonb :=
        current_setting('ed209.writer_fixture')::jsonb;

BEGIN

    IF NOT EXISTS (

        SELECT 1

        FROM public.deliveries

        WHERE id = (w->>'newDelivery')::uuid

          AND pickup_code_hash = repeat('a', 64)

    ) THEN

        RAISE EXCEPTION
            'FAIL: Prueba criptografica no registrada';

    END IF;

    RAISE NOTICE
        'PASS: Prueba criptografica registrada al asignar';

END;

$verify_hash$;


ROLLBACK;


SELECT COUNT(*) AS remaining_test_organizations

FROM public.organizations

WHERE name LIKE 'ED209-RLS-%';


SELECT COUNT(*) AS remaining_test_deliveries

FROM public.deliveries

WHERE description LIKE 'ED209 escritura%';

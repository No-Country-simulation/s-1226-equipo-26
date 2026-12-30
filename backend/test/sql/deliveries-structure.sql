BEGIN;


DO $test$
DECLARE

    v_org uuid;
    v_building uuid;
    v_unit uuid;
    v_staff uuid;
    v_staff_person uuid;

    v_delivery uuid := gen_random_uuid();
    v_attachment uuid := gen_random_uuid();

    v_constraint text;

BEGIN

    RAISE NOTICE 'ETAPA 1: Preparar datos';

    SELECT
        st.org_id,
        st.building_id,
        u.id,
        st.id,
        st.person_id

    INTO
        v_org,
        v_building,
        v_unit,
        v_staff,
        v_staff_person

    FROM public.staff st

    JOIN public.units u
        ON u.org_id = st.org_id
       AND u.building_id = st.building_id

    WHERE st.is_active = true
      AND u.is_active = true

    LIMIT 1;

    IF NOT FOUND THEN

        RAISE EXCEPTION
            'FAIL: No se encontraron datos del seed';

    END IF;

    RAISE NOTICE 'PASS: Datos preparados';


    -- =========================================
    -- 2. CREAR ENTREGA SIN UNIDAD
    -- =========================================

    RAISE NOTICE 'ETAPA 2: Entrega sin asignar';

    INSERT INTO public.deliveries (
        id,
        org_id,
        building_id,
        unit_id,
        received_by_staff_id,
        description,
        carrier,
        type
    )
    VALUES (
        v_delivery,
        v_org,
        v_building,
        NULL,
        v_staff,
        'Paquete temporal ED-209',
        'Correo de prueba',
        'paquete'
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
        'PASS: Entrega creada sin unidad';


    -- =========================================
    -- 3. FOTO SIN UNIDAD
    -- =========================================

    RAISE NOTICE 'ETAPA 3: Fotografia sin unidad';

    INSERT INTO public.attachments (
        id,
        org_id,
        building_id,
        unit_id,
        delivery_id,
        uploaded_by_person_id,
        kind,
        bucket,
        storage_path,
        file_name,
        mime_type,
        size_bytes
    )
    VALUES (
        v_attachment,
        v_org,
        v_building,
        NULL,
        v_delivery,
        v_staff_person,
        'photo',
        'deliveries-test',
        'ed209/' || v_attachment::text || '.jpg',
        'paquete.jpg',
        'image/jpeg',
        1024
    );

    RAISE NOTICE
        'PASS: Adjunto registrado sin unidad';


    -- =========================================
    -- 4. RECHAZAR ADJUNTO INCONSISTENTE
    -- =========================================

    RAISE NOTICE 'ETAPA 4: Integridad de adjuntos';

    BEGIN

        UPDATE public.attachments

        SET unit_id = v_unit

        WHERE id = v_attachment;

        RAISE EXCEPTION
            'FAIL: Se permitio una unidad inconsistente';

    EXCEPTION

        WHEN check_violation THEN

            RAISE NOTICE
                'PASS: Unidad incorrecta del adjunto rechazada';

    END;


    -- =========================================
    -- 5. NOTIFICACION SIN UNIDAD
    -- =========================================

    RAISE NOTICE 'ETAPA 5: Notificacion sin unidad';

    BEGIN

        UPDATE public.deliveries

        SET
            status = 'notificado',
            notified_at = now()

        WHERE id = v_delivery;

        RAISE EXCEPTION
            'FAIL: Se notifico una entrega sin unidad';

    EXCEPTION

        WHEN check_violation THEN

            RAISE NOTICE
                'PASS: Notificacion sin unidad rechazada';

    END;


    -- =========================================
    -- 6. RETIRO SIN UNIDAD
    -- =========================================

    RAISE NOTICE 'ETAPA 6: Retiro sin unidad';

    BEGIN

        UPDATE public.deliveries

        SET
            status = 'retirado',
            picked_up_at = now(),
            picked_up_by_staff_id = v_staff,
            picked_up_by_person_id = v_staff_person,
            picked_up_by_person_name = 'Persona de prueba',
            pickup_method = 'code'

        WHERE id = v_delivery;

        RAISE EXCEPTION
            'FAIL: Se retiro una entrega sin unidad';

    EXCEPTION

        WHEN check_violation THEN

            RAISE NOTICE
                'PASS: Retiro sin unidad rechazado';

    END;


    -- =========================================
    -- 7. ASIGNAR UNIDAD
    -- =========================================

    RAISE NOTICE 'ETAPA 7: Asignacion de unidad';

    UPDATE public.deliveries

    SET unit_id = v_unit

    WHERE id = v_delivery;


    IF NOT EXISTS (
        SELECT 1
        FROM public.deliveries
        WHERE id = v_delivery
          AND unit_id = v_unit
          AND status = 'recibido'
    ) THEN

        RAISE EXCEPTION
            'FAIL: Asignacion incorrecta';

    END IF;

    RAISE NOTICE
        'PASS: Unidad asignada';


    -- =========================================
    -- 8. SINCRONIZACION DEL ADJUNTO
    -- =========================================

    RAISE NOTICE 'ETAPA 8: Sincronizacion automatica';

    IF NOT EXISTS (
        SELECT 1
        FROM public.attachments
        WHERE id = v_attachment
          AND delivery_id = v_delivery
          AND unit_id = v_unit
    ) THEN

        RAISE EXCEPTION
            'FAIL: El adjunto no actualizo su unidad';

    END IF;

    RAISE NOTICE
        'PASS: Unidad del adjunto actualizada automaticamente';


    -- =========================================
    -- 9. IMPEDIR DESASIGNACION
    -- =========================================

    RAISE NOTICE 'ETAPA 9: Proteger asignacion';

    BEGIN

        UPDATE public.deliveries

        SET unit_id = NULL

        WHERE id = v_delivery;

        RAISE EXCEPTION
            'FAIL: Se elimino la unidad asignada';

    EXCEPTION

        WHEN check_violation THEN

            RAISE NOTICE
                'PASS: Desasignacion rechazada';

    END;


    -- =========================================
    -- 10. ADJUNTO ASIGNADO SIN UNIDAD
    -- =========================================

    RAISE NOTICE 'ETAPA 10: Proteger unidad del adjunto';

    BEGIN

        UPDATE public.attachments

        SET unit_id = NULL

        WHERE id = v_attachment;

        RAISE EXCEPTION
            'FAIL: Se elimino la unidad del adjunto';

    EXCEPTION

        WHEN check_violation THEN

            RAISE NOTICE
                'PASS: Unidad del adjunto protegida';

    END;


    -- =========================================
    -- 11. NOTIFICACION AUTORIZADA POR ESTADO
    -- =========================================

    RAISE NOTICE 'ETAPA 11: Transicion de notificacion';

    UPDATE public.deliveries

    SET
        status = 'notificado',
        notified_at = now()

    WHERE id = v_delivery;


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
        'PASS: Transicion a notificado permitida';


    -- =========================================
    -- 12. TRANSICION INVERSA
    -- =========================================

    RAISE NOTICE 'ETAPA 12: Proteger estados';

    BEGIN

        UPDATE public.deliveries

        SET
            status = 'recibido',
            notified_at = NULL

        WHERE id = v_delivery;

        RAISE EXCEPTION
            'FAIL: Se permitio volver a recibido';

    EXCEPTION

        WHEN check_violation THEN

            RAISE NOTICE
                'PASS: Transicion inversa rechazada';

    END;


    -- =========================================
    -- 13. RETIRO SIN IDENTIFICAR PERSONA
    -- =========================================

    RAISE NOTICE 'ETAPA 13: Identidad de retiro';

    BEGIN

        UPDATE public.deliveries

        SET
            status = 'retirado',
            picked_up_at = now(),
            picked_up_by_staff_id = v_staff,
            pickup_method = 'code'

        WHERE id = v_delivery;

        RAISE EXCEPTION
            'FAIL: Retiro sin identificar persona permitido';

    EXCEPTION

        WHEN check_violation THEN

            RAISE NOTICE
                'PASS: Retiro sin persona rechazado';

    END;


    -- =========================================
    -- 14. PROTEGER TICKETS
    -- =========================================

    RAISE NOTICE 'ETAPA 14: Integridad de tickets';

    BEGIN

        INSERT INTO public.attachments (
            id,
            org_id,
            building_id,
            unit_id,
            ticket_id,
            uploaded_by_person_id,
            kind,
            bucket,
            storage_path,
            file_name,
            mime_type,
            size_bytes
        )
        VALUES (
            gen_random_uuid(),
            v_org,
            v_building,
            NULL,
            gen_random_uuid(),
            v_staff_person,
            'photo',
            'tickets-test',
            'ed209/ticket-' || gen_random_uuid()::text,
            'ticket.jpg',
            'image/jpeg',
            1024
        );

        RAISE EXCEPTION
            'FAIL: Adjunto de ticket sin unidad permitido';

    EXCEPTION

        WHEN check_violation THEN

            GET STACKED DIAGNOSTICS
                v_constraint = CONSTRAINT_NAME;

            IF v_constraint <> 'attachments_ticket_requires_unit'
            THEN

                RAISE;

            END IF;

            RAISE NOTICE
                'PASS: Los adjuntos de tickets requieren unidad';

    END;


    RAISE NOTICE
        'ED-209: PRUEBAS DE ESTRUCTURA CORRECTAS';

END;
$test$;


-- =============================================
-- 15. VERIFICAR PRIVILEGIOS
-- =============================================

SELECT
    rolname,
    rolcanlogin,
    rolsuper,
    rolinherit,
    rolbypassrls
FROM pg_roles
WHERE rolname = 'ediflow_delivery_integrity';


SELECT

    has_schema_privilege(
        'ediflow_delivery_integrity',
        'ediflow_private',
        'CREATE'
    ) AS integrity_schema_create,

    pg_has_role(
        'ediflow_app',
        'ediflow_delivery_integrity',
        'MEMBER'
    ) AS app_integrity_member,

    has_any_column_privilege(
        'ediflow_app',
        'public.deliveries',
        'INSERT'
    ) AS app_insert_deliveries,

    has_any_column_privilege(
        'ediflow_app',
        'public.deliveries',
        'UPDATE'
    ) AS app_update_deliveries;


ROLLBACK;


SELECT COUNT(*) AS remaining_test_deliveries
FROM public.deliveries
WHERE description = 'Paquete temporal ED-209';


SELECT COUNT(*) AS remaining_test_attachments
FROM public.attachments
WHERE bucket IN (
    'deliveries-test',
    'tickets-test'
);

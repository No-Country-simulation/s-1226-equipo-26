BEGIN;

-- =============================================
-- ED-209: DELIVERIES
-- MODELO E INTEGRIDAD DE DATOS
-- =============================================


-- =============================================
-- 1. ACTUALIZAR RELACION CON ADJUNTOS
-- =============================================

ALTER TABLE public.attachments
DROP CONSTRAINT
    attachments_org_id_building_id_unit_id_delivery_id_fkey;

DROP INDEX
    public.deliveries_org_id_building_id_unit_id_id_key;


-- =============================================
-- 2. PERMITIR ENTREGAS SIN UNIDAD
-- =============================================

ALTER TABLE public.attachments
ALTER COLUMN unit_id DROP NOT NULL;

ALTER TABLE public.deliveries
    ADD COLUMN picked_up_by_person_id UUID,
    ADD COLUMN picked_up_by_person_name TEXT,
    ADD COLUMN pickup_attempt_window_started_at TIMESTAMPTZ(3),
    ADD COLUMN pickup_failed_attempts INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN type TEXT,
    ALTER COLUMN unit_id DROP NOT NULL;


-- =============================================
-- 3. INDICES Y RELACIONES
-- =============================================

CREATE INDEX deliveries_org_id_picked_up_by_person_id_idx
ON public.deliveries (
    org_id,
    picked_up_by_person_id
);

CREATE UNIQUE INDEX deliveries_org_id_building_id_id_key
ON public.deliveries (
    org_id,
    building_id,
    id
);

ALTER TABLE public.deliveries
ADD CONSTRAINT deliveries_org_id_picked_up_by_person_id_fkey
FOREIGN KEY (
    org_id,
    picked_up_by_person_id
)
REFERENCES public.people (
    org_id,
    id
)
ON DELETE RESTRICT
ON UPDATE RESTRICT;

ALTER TABLE public.attachments
ADD CONSTRAINT attachments_org_id_building_id_delivery_id_fkey
FOREIGN KEY (
    org_id,
    building_id,
    delivery_id
)
REFERENCES public.deliveries (
    org_id,
    building_id,
    id
)
ON DELETE RESTRICT
ON UPDATE RESTRICT;


-- =============================================
-- 4. RESTRICCIONES DE DELIVERIES
-- =============================================

-- Las entregas sin unidad deben permanecer
-- recibidas y sin operaciones de retiro.

ALTER TABLE public.deliveries
ADD CONSTRAINT deliveries_unassigned_consistency
CHECK (
    unit_id IS NOT NULL

    OR (
        status = 'recibido'
        AND notified_at IS NULL
        AND picked_up_at IS NULL
        AND picked_up_by_staff_id IS NULL
        AND picked_up_by_person_id IS NULL
        AND picked_up_by_person_name IS NULL
        AND pickup_method IS NULL
        AND pickup_failed_attempts = 0
        AND pickup_attempt_window_started_at IS NULL
    )
);


-- Una entrega retirada identifica
-- a la persona que efectivamente la retiro.

ALTER TABLE public.deliveries
ADD CONSTRAINT deliveries_pickup_person_consistency
CHECK (
    (
        status = 'retirado'
        AND picked_up_by_person_id IS NOT NULL
        AND picked_up_by_person_name IS NOT NULL
        AND btrim(picked_up_by_person_name) <> ''
    )

    OR

    (
        status <> 'retirado'
        AND picked_up_by_person_id IS NULL
        AND picked_up_by_person_name IS NULL
    )
);


-- Una entrega recibida todavia no fue notificada.

ALTER TABLE public.deliveries
ADD CONSTRAINT deliveries_received_notification_consistency
CHECK (
    status <> 'recibido'
    OR notified_at IS NULL
);


-- Los intentos de retiro deben tener
-- una ventana temporal coherente.

ALTER TABLE public.deliveries
ADD CONSTRAINT deliveries_pickup_attempts_consistency
CHECK (
    pickup_failed_attempts >= 0

    AND (
        (
            pickup_failed_attempts = 0
            AND pickup_attempt_window_started_at IS NULL
        )

        OR

        (
            pickup_failed_attempts > 0
            AND pickup_attempt_window_started_at IS NOT NULL
        )
    )
);


ALTER TABLE public.deliveries
ADD CONSTRAINT deliveries_type_not_blank
CHECK (
    type IS NULL
    OR btrim(type) <> ''
);


-- =============================================
-- 5. PROTEGER LOS ADJUNTOS DE TICKETS
-- =============================================

-- Una unidad nula solo se permite
-- en adjuntos vinculados a entregas.

ALTER TABLE public.attachments
ADD CONSTRAINT attachments_ticket_requires_unit
CHECK (
    ticket_id IS NULL
    OR unit_id IS NOT NULL
);


-- =============================================
-- 6. PROTEGER IDENTIFICADORES Y ESTADOS
-- =============================================

CREATE FUNCTION ediflow_private.guard_delivery_structure()
RETURNS trigger

LANGUAGE plpgsql

SET search_path = pg_catalog, pg_temp

AS $$
BEGIN

    IF TG_OP = 'INSERT' THEN

        IF NEW.status <> 'recibido' THEN

            RAISE EXCEPTION
                'Una entrega debe comenzar en recibido'

            USING ERRCODE = '23514';

        END IF;

        RETURN NEW;

    END IF;


    -- Los identificadores y los datos originales
    -- de recepcion son inmutables.

    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.org_id IS DISTINCT FROM OLD.org_id
       OR NEW.building_id IS DISTINCT FROM OLD.building_id
       OR NEW.received_by_staff_id IS DISTINCT FROM OLD.received_by_staff_id
       OR NEW.received_at IS DISTINCT FROM OLD.received_at
    THEN

        RAISE EXCEPTION
            'Los datos originales de recepcion son inmutables'

        USING ERRCODE = '23514';

    END IF;


    -- El retiro es terminal.

    IF OLD.status = 'retirado'
       AND NEW IS DISTINCT FROM OLD
    THEN

        RAISE EXCEPTION
            'Una entrega retirada no puede modificarse'

        USING ERRCODE = '23514';

    END IF;


    -- La unidad solo puede pasar de nula
    -- a una unidad asignada.

    IF NEW.unit_id IS DISTINCT FROM OLD.unit_id THEN

        IF OLD.unit_id IS NOT NULL
           OR NEW.unit_id IS NULL
           OR OLD.status <> 'recibido'
           OR NEW.status <> 'recibido'
        THEN

            RAISE EXCEPTION
                'Asignacion de unidad no permitida'

            USING ERRCODE = '23514';

        END IF;

    END IF;


    -- Proteger las transiciones de estado.

    IF NEW.status IS DISTINCT FROM OLD.status THEN

        IF NOT (
            (
                OLD.status = 'recibido'
                AND NEW.status IN (
                    'notificado',
                    'retirado'
                )
            )

            OR

            (
                OLD.status = 'notificado'
                AND NEW.status = 'retirado'
            )
        ) THEN

            RAISE EXCEPTION
                'Transicion de entrega no permitida'

            USING ERRCODE = '23514';

        END IF;

        IF NEW.unit_id IS NULL THEN

            RAISE EXCEPTION
                'La entrega no tiene unidad asignada'

            USING ERRCODE = '23514';

        END IF;

    END IF;


    -- No modificar una notificacion historica.

    IF OLD.notified_at IS NOT NULL
       AND NEW.notified_at IS DISTINCT FROM OLD.notified_at
    THEN

        RAISE EXCEPTION
            'La fecha de notificacion es inmutable'

        USING ERRCODE = '23514';

    END IF;


    -- El retiro directo no puede simular
    -- una notificacion previa inexistente.

    IF OLD.status = 'recibido'
       AND NEW.status = 'retirado'
       AND NEW.notified_at IS NOT NULL
    THEN

        RAISE EXCEPTION
            'El retiro directo no registra una notificacion'

        USING ERRCODE = '23514';

    END IF;


    RETURN NEW;

END;
$$;


CREATE TRIGGER deliveries_structure_guard
BEFORE INSERT OR UPDATE
ON public.deliveries
FOR EACH ROW
EXECUTE FUNCTION
    ediflow_private.guard_delivery_structure();


REVOKE ALL ON FUNCTION
    ediflow_private.guard_delivery_structure()
FROM PUBLIC, anon, authenticated, ediflow_app;


-- =============================================
-- 7. ROL INTERNO PARA INTEGRIDAD DE ADJUNTOS
-- =============================================

DO $$
BEGIN

    IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_roles
        WHERE rolname = 'ediflow_delivery_integrity'
    ) THEN

        CREATE ROLE ediflow_delivery_integrity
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
        WHERE rolname = 'ediflow_delivery_integrity'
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
            'El rol interno de integridad tiene privilegios incorrectos';

    END IF;


    IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_auth_members m
        JOIN pg_catalog.pg_roles r
          ON r.oid = m.member
        WHERE r.rolname = 'ediflow_delivery_integrity'
    ) THEN

        RAISE EXCEPTION
            'El rol interno tiene membresias no autorizadas';

    END IF;


    IF pg_catalog.pg_has_role(
        'ediflow_app',
        'ediflow_delivery_integrity',
        'MEMBER'
    )

    OR pg_catalog.pg_has_role(
        'anon',
        'ediflow_delivery_integrity',
        'MEMBER'
    )

    OR pg_catalog.pg_has_role(
        'authenticated',
        'ediflow_delivery_integrity',
        'MEMBER'
    ) THEN

        RAISE EXCEPTION
            'Un cliente posee acceso al rol interno de integridad';

    END IF;

END;
$$;


GRANT USAGE ON SCHEMA public
TO ediflow_delivery_integrity;

GRANT USAGE, CREATE ON SCHEMA ediflow_private
TO ediflow_delivery_integrity;


-- Solo identificadores y unidad.

GRANT SELECT (
    id,
    org_id,
    building_id,
    unit_id
)
ON public.deliveries
TO ediflow_delivery_integrity;


-- PostgreSQL requiere privilegio de UPDATE
-- para adquirir un bloqueo FOR SHARE.
-- La politica RLS impide actualizar entregas.

GRANT UPDATE (unit_id)
ON public.deliveries
TO ediflow_delivery_integrity;


GRANT SELECT (
    org_id,
    building_id,
    unit_id,
    delivery_id,
    ticket_id
)
ON public.attachments
TO ediflow_delivery_integrity;

GRANT UPDATE (unit_id)
ON public.attachments
TO ediflow_delivery_integrity;


CREATE POLICY delivery_integrity_deliveries_select
ON public.deliveries
FOR SELECT
TO ediflow_delivery_integrity
USING (true);


CREATE POLICY delivery_integrity_deliveries_lock
ON public.deliveries
FOR UPDATE
TO ediflow_delivery_integrity
USING (true)
WITH CHECK (false);


CREATE POLICY delivery_integrity_attachments_select
ON public.attachments
FOR SELECT
TO ediflow_delivery_integrity
USING (
    delivery_id IS NOT NULL
    AND ticket_id IS NULL
);


CREATE POLICY delivery_integrity_attachments_update
ON public.attachments
FOR UPDATE
TO ediflow_delivery_integrity
USING (
    delivery_id IS NOT NULL
    AND ticket_id IS NULL
)
WITH CHECK (
    delivery_id IS NOT NULL
    AND ticket_id IS NULL
);


GRANT ediflow_delivery_integrity TO CURRENT_USER
WITH SET TRUE, INHERIT FALSE;

SET LOCAL ROLE ediflow_delivery_integrity;


-- =============================================
-- 8. VALIDAR UNIDAD DE LOS ADJUNTOS
-- =============================================

CREATE FUNCTION ediflow_private.guard_delivery_attachment()
RETURNS trigger

LANGUAGE plpgsql
SECURITY DEFINER

SET search_path = pg_catalog, pg_temp

AS $$
DECLARE

    v_unit_id uuid;

BEGIN

    -- Los tickets conservan sus restricciones
    -- y relaciones originales.

    IF TG_OP = 'UPDATE' THEN

        IF OLD.delivery_id IS NOT NULL

           AND (
               NEW.delivery_id IS DISTINCT FROM OLD.delivery_id
               OR NEW.ticket_id IS DISTINCT FROM OLD.ticket_id
               OR NEW.org_id IS DISTINCT FROM OLD.org_id
               OR NEW.building_id IS DISTINCT FROM OLD.building_id
           )
        THEN

            RAISE EXCEPTION
                'No se puede cambiar el origen del adjunto'

            USING ERRCODE = '23514';

        END IF;

    END IF;


    IF NEW.delivery_id IS NULL THEN

        RETURN NEW;

    END IF;


    -- Bloquear la entrega para evitar una carrera
    -- entre una carga y una asignacion.

    SELECT d.unit_id

    INTO v_unit_id

    FROM public.deliveries d

    WHERE d.id = NEW.delivery_id
      AND d.org_id = NEW.org_id
      AND d.building_id = NEW.building_id

    FOR SHARE;


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'La entrega vinculada no existe'

        USING ERRCODE = '23503';

    END IF;


    -- Comparacion segura incluso para valores NULL.

    IF NEW.unit_id IS DISTINCT FROM v_unit_id THEN

        RAISE EXCEPTION
            'La unidad del adjunto no coincide con la entrega'

        USING ERRCODE = '23514';

    END IF;


    RETURN NEW;

END;
$$;


-- =============================================
-- 9. SINCRONIZAR ADJUNTOS AL ASIGNAR
-- =============================================

CREATE FUNCTION ediflow_private.sync_delivery_attachment_unit()
RETURNS trigger

LANGUAGE plpgsql
SECURITY DEFINER

SET search_path = pg_catalog, pg_temp

AS $$
BEGIN

    UPDATE public.attachments

    SET unit_id = NEW.unit_id

    WHERE delivery_id = NEW.id
      AND org_id = NEW.org_id
      AND building_id = NEW.building_id
      AND ticket_id IS NULL;


    RETURN NEW;

END;
$$;


REVOKE ALL ON FUNCTION
    ediflow_private.guard_delivery_attachment(),
    ediflow_private.sync_delivery_attachment_unit()
FROM PUBLIC, anon, authenticated, ediflow_app;


GRANT EXECUTE ON FUNCTION
    ediflow_private.guard_delivery_attachment(),
    ediflow_private.sync_delivery_attachment_unit()
TO SESSION_USER;


RESET ROLE;


CREATE TRIGGER delivery_attachment_scope_guard

BEFORE INSERT OR UPDATE OF
    org_id,
    building_id,
    unit_id,
    ticket_id,
    delivery_id

ON public.attachments

FOR EACH ROW

EXECUTE FUNCTION
    ediflow_private.guard_delivery_attachment();


CREATE TRIGGER delivery_attachment_unit_sync

AFTER UPDATE OF unit_id

ON public.deliveries

FOR EACH ROW

WHEN (
    OLD.unit_id IS DISTINCT FROM NEW.unit_id
)

EXECUTE FUNCTION
    ediflow_private.sync_delivery_attachment_unit();


SET LOCAL ROLE ediflow_delivery_integrity;

REVOKE EXECUTE ON FUNCTION
    ediflow_private.guard_delivery_attachment(),
    ediflow_private.sync_delivery_attachment_unit()
FROM SESSION_USER;

RESET ROLE;


REVOKE CREATE ON SCHEMA ediflow_private
FROM ediflow_delivery_integrity;


-- =============================================
-- 10. LECTURA DE ADJUNTOS SIN UNIDAD
-- =============================================

-- Conservar los permisos existentes de tickets.
-- Para deliveries utilizar comparacion null-safe.

ALTER POLICY app_attachments_select
ON public.attachments

USING (

    (
        ticket_id IS NOT NULL
        AND delivery_id IS NULL

        AND EXISTS (
            SELECT 1
            FROM public.tickets t

            WHERE t.id = attachments.ticket_id
              AND t.org_id = attachments.org_id
              AND t.building_id = attachments.building_id
              AND t.unit_id = attachments.unit_id
        )

        AND (
            ediflow_private.has_org_role(
                org_id,
                'admin'
            )

            OR ediflow_private.can_access_unit(
                org_id,
                building_id,
                unit_id,
                'resident'
            )
        )
    )

    OR

    (
        delivery_id IS NOT NULL
        AND ticket_id IS NULL

        AND EXISTS (
            SELECT 1
            FROM public.deliveries d

            WHERE d.id = attachments.delivery_id
              AND d.org_id = attachments.org_id
              AND d.building_id = attachments.building_id
              AND d.unit_id IS NOT DISTINCT FROM attachments.unit_id
        )

        AND (
            ediflow_private.has_org_role(
                org_id,
                'admin'
            )

            OR ediflow_private.can_access_building(
                org_id,
                building_id,
                'porter'
            )
        )
    )
);

COMMIT;


BEGIN;

-- =============================================
-- ED-113: EMISION Y REVOCACION DE PASES QR
-- =============================================


-- =============================================
-- 1. PRIVILEGIOS DE ESCRITURA
-- =============================================

GRANT INSERT (
    id,
    org_id,
    building_id,
    unit_id,
    visit_id,
    token_hash,
    nonce,
    manual_code_hash,
    valid_from,
    valid_to,
    status
)
ON public.qr_passes
TO ediflow_app;

-- Solo se permite modificar el estado.
-- Las politicas limitan la transicion.

GRANT UPDATE (status)
ON public.qr_passes
TO ediflow_app;


-- =============================================
-- 2. FUNCION DE AUTORIZACION
-- =============================================

CREATE FUNCTION
    ediflow_private.can_manage_visit_pass(
        p_org_id uuid,
        p_building_id uuid,
        p_unit_id uuid,
        p_visit_id uuid,
        p_allow_cancelled boolean
    )

RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$

    SELECT EXISTS (
        SELECT 1

        FROM public.visits v

        WHERE v.id = p_visit_id
          AND v.org_id = p_org_id
          AND v.building_id = p_building_id
          AND v.unit_id = p_unit_id

          AND (
              v.status = 'programada'

              OR (
                  p_allow_cancelled = true
                  AND v.status = 'cancelada'
              )
          )

          AND (
              ediflow_private.has_org_role(
                  v.org_id,
                  'admin'
              )

              OR (
                  ediflow_private.can_access_unit(
                      v.org_id,
                      v.building_id,
                      v.unit_id,
                      'resident'
                  )

                  AND EXISTS (
                      SELECT 1

                      FROM
                          ediflow_private.current_account() a

                      WHERE a.org_id = v.org_id
                        AND a.person_id =
                            v.authorized_by_person_id
                  )
              )
          )
    );

$$;


REVOKE ALL ON FUNCTION
    ediflow_private.can_manage_visit_pass(
        uuid, uuid, uuid, uuid, boolean
    )
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    ediflow_private.can_manage_visit_pass(
        uuid, uuid, uuid, uuid, boolean
    )
TO ediflow_app;


-- =============================================
-- 3. POLITICA INSERT
-- =============================================

CREATE POLICY app_qr_passes_insert
ON public.qr_passes
FOR INSERT
TO ediflow_app

WITH CHECK (

    status = 'emitido'

    AND used_at IS NULL

    AND valid_to > now()

    AND ediflow_private.can_manage_visit_pass(
        org_id,
        building_id,
        unit_id,
        visit_id,
        false
    )

    AND (
        ediflow_private.can_access_unit(
            org_id,
            building_id,
            unit_id,
            'admin'
        )

        OR ediflow_private.can_access_unit(
            org_id,
            building_id,
            unit_id,
            'resident'
        )
    )

    AND EXISTS (
        SELECT 1
        FROM public.visits v

        WHERE v.id = qr_passes.visit_id
          AND v.org_id = qr_passes.org_id
          AND v.building_id = qr_passes.building_id
          AND v.unit_id = qr_passes.unit_id

          AND qr_passes.valid_from >= v.valid_from
          AND qr_passes.valid_to <= v.valid_to
    )
);


-- =============================================
-- 4. POLITICA UPDATE: SOLO REVOCACION
-- =============================================

CREATE POLICY app_qr_passes_update
ON public.qr_passes
FOR UPDATE
TO ediflow_app

USING (

    status = 'emitido'

    AND ediflow_private.can_manage_visit_pass(
        org_id,
        building_id,
        unit_id,
        visit_id,
        true
    )
)

WITH CHECK (

    status = 'revocado'

    AND used_at IS NULL

    AND ediflow_private.can_manage_visit_pass(
        org_id,
        building_id,
        unit_id,
        visit_id,
        true
    )
);


-- =============================================
-- 5. BLOQUEAR LA VISITA DURANTE LA EMISION
-- =============================================

CREATE FUNCTION
    ediflow_private.lock_visit_for_qr_issue()

RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$

DECLARE
    parent_from timestamptz;
    parent_to timestamptz;

BEGIN

    -- Limitar las escrituras ordinarias
    -- del rol de aplicacion.

    IF current_user <> 'ediflow_app' THEN
        RETURN NEW;
    END IF;

    -- Bloquear la visita padre.
    -- La consulta tambien esta sometida a RLS.

    SELECT
        v.valid_from,
        v.valid_to

    INTO
        parent_from,
        parent_to

    FROM public.visits v

    WHERE v.id = NEW.visit_id
      AND v.org_id = NEW.org_id
      AND v.building_id = NEW.building_id
      AND v.unit_id = NEW.unit_id
      AND v.status = 'programada'

    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Visita no disponible para emitir pases'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.valid_from < parent_from

       OR NEW.valid_to > parent_to

       OR NEW.valid_to <= now()

    THEN
        RAISE EXCEPTION
            'Vigencia del pase no autorizada'
        USING ERRCODE = '42501';
    END IF;

    RETURN NEW;

END;
$$;


CREATE TRIGGER qr_passes_issue_guard

BEFORE INSERT ON public.qr_passes

FOR EACH ROW

EXECUTE FUNCTION
    ediflow_private.lock_visit_for_qr_issue();


REVOKE ALL ON FUNCTION
    ediflow_private.lock_visit_for_qr_issue()
FROM PUBLIC, anon, authenticated, service_role;


-- =============================================
-- 6. REVOCAR PASES AL CANCELAR LA VISITA
-- =============================================

CREATE FUNCTION
    ediflow_private.revoke_cancelled_visit_passes()

RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$

BEGIN

    IF current_user = 'ediflow_app' THEN

        UPDATE public.qr_passes

        SET status = 'revocado'

        WHERE visit_id = NEW.id
          AND org_id = NEW.org_id
          AND building_id = NEW.building_id
          AND unit_id = NEW.unit_id
          AND status = 'emitido';

    END IF;

    RETURN NEW;

END;
$$;


CREATE TRIGGER visits_revoke_passes_on_cancel

AFTER UPDATE OF status ON public.visits

FOR EACH ROW

WHEN (
    OLD.status = 'programada'
    AND NEW.status = 'cancelada'
)

EXECUTE FUNCTION
    ediflow_private.revoke_cancelled_visit_passes();


REVOKE ALL ON FUNCTION
    ediflow_private.revoke_cancelled_visit_passes()
FROM PUBLIC, anon, authenticated, service_role;


-- =============================================
-- 7. PROTEGER OPERACIONES SENSIBLES
-- =============================================

REVOKE DELETE, TRUNCATE
ON public.qr_passes
FROM PUBLIC, anon, authenticated, ediflow_app;

-- Los registros de entrada y salida siguen
-- reservados al futuro servicio de acceso.

REVOKE INSERT, UPDATE, DELETE, TRUNCATE
ON public.access_events
FROM PUBLIC, anon, authenticated, ediflow_app;

COMMIT;

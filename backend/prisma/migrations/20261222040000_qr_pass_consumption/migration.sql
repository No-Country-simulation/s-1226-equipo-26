BEGIN;

-- ED-115 / T-31: persistencia del validador y consumo controlado.
-- El backfill solo acepta un access_events 'in' del mismo pase/ámbito y con
-- staff válido. La unicidad (pass_id, direction) hace que la fuente sea única.

ALTER TABLE public.qr_passes
    ADD COLUMN used_by_staff_id uuid;

WITH historical_source AS (
    SELECT q.id, ae.staff_id
    FROM public.qr_passes q
    INNER JOIN public.access_events ae
        ON ae.pass_id = q.id
       AND ae.org_id = q.org_id
       AND ae.building_id = q.building_id
       AND ae.unit_id = q.unit_id
       AND ae.direction = 'in'
    INNER JOIN public.staff st
        ON st.id = ae.staff_id
       AND st.org_id = ae.org_id
       AND st.building_id = ae.building_id
    WHERE q.status = 'usado'
)
UPDATE public.qr_passes q
SET used_by_staff_id = source.staff_id
FROM historical_source source
WHERE q.id = source.id;

DO $$
DECLARE
    v_missing integer;
BEGIN
    SELECT count(*)
    INTO v_missing
    FROM public.qr_passes
    WHERE status = 'usado'
      AND used_by_staff_id IS NULL;

    IF v_missing > 0 THEN
        RAISE EXCEPTION
            'T-31: % pases usados sin access_events.in inequívoco; remediación manual requerida',
            v_missing
            USING ERRCODE = '22023';
    END IF;
END;
$$;

ALTER TABLE public.qr_passes
    ADD CONSTRAINT qr_passes_org_id_building_id_used_by_staff_id_fkey
    FOREIGN KEY (org_id, building_id, used_by_staff_id)
    REFERENCES public.staff(org_id, building_id, id)
    ON DELETE RESTRICT
    ON UPDATE RESTRICT;

-- La app no lee ni escribe el validador directamente. El writer solo lo hace
-- mediante las funciones controladas de esta migración.
REVOKE SELECT (used_by_staff_id)
ON public.qr_passes
FROM ediflow_app;

REVOKE UPDATE (used_at, used_by_staff_id)
ON public.qr_passes
FROM ediflow_app;

GRANT SELECT (used_by_staff_id)
ON public.qr_passes
TO ediflow_qr_pass_writer;

GRANT UPDATE (used_at, used_by_staff_id)
ON public.qr_passes
TO ediflow_qr_pass_writer;

GRANT SELECT (id, org_id, building_id, person_id, is_active)
ON public.staff
TO ediflow_qr_pass_writer;

CREATE POLICY qr_writer_staff_select
ON public.staff
FOR SELECT
TO ediflow_qr_pass_writer
USING (
    EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = staff.org_id
          AND a.person_id = staff.person_id
    )
);

DROP POLICY qr_writer_qr_passes_update ON public.qr_passes;

CREATE POLICY qr_writer_qr_passes_update
ON public.qr_passes
FOR UPDATE
TO ediflow_qr_pass_writer
USING (
    status = 'emitido'
    AND used_at IS NULL
    AND (
        ediflow_private.can_manage_visit_pass(
            org_id, building_id, unit_id, visit_id, true
        )
        OR
        (
            EXISTS (
                SELECT 1
                FROM ediflow_private.current_account() a
                WHERE a.org_id = qr_passes.org_id
                  AND 'porter' = ANY(a.app_roles)
            )
            AND ediflow_private.can_access_building(
                org_id, building_id, 'porter'
            )
        )
    )
)
WITH CHECK (
    (
        status = 'revocado'
        AND used_at IS NULL
        AND used_by_staff_id IS NULL
        AND ediflow_private.can_manage_visit_pass(
            org_id, building_id, unit_id, visit_id, true
        )
    )
    OR
    (
        status = 'usado'
        AND used_at IS NOT NULL
        AND used_by_staff_id IS NOT NULL
        AND used_at >= valid_from
        AND used_at < valid_to
        AND ediflow_private.can_access_building(
            org_id, building_id, 'porter'
        )
        AND EXISTS (
            SELECT 1
            FROM ediflow_private.current_account() a
            INNER JOIN public.staff st
                ON st.org_id = a.org_id
               AND st.person_id = a.person_id
            WHERE a.org_id = qr_passes.org_id
              AND 'porter' = ANY(a.app_roles)
              AND st.id = qr_passes.used_by_staff_id
              AND st.building_id = qr_passes.building_id
              AND st.is_active = true
        )
    )
);

SET LOCAL ROLE ediflow_rls_reader;

GRANT EXECUTE ON FUNCTION
    ediflow_private.can_access_building(uuid, uuid, text)
TO ediflow_qr_pass_writer;

RESET ROLE;

GRANT CREATE ON SCHEMA ediflow_private
TO ediflow_qr_pass_writer;

SET LOCAL ROLE ediflow_qr_pass_writer;

-- Sustituye la firma de T-30: consume necesita lock y used_by_staff_id.
DROP FUNCTION ediflow_private.inspect_qr_pass(text, text, uuid, uuid);

CREATE FUNCTION ediflow_private.inspect_qr_pass(
    p_lookup_kind text,
    p_lookup_hash text,
    p_declared_building_id uuid,
    p_declared_unit_id uuid,
    p_lock boolean
)
RETURNS TABLE (
    result text,
    reason text,
    pass_id uuid,
    org_id uuid,
    building_id uuid,
    unit_id uuid,
    visit_id uuid,
    actor_person_id uuid,
    valid_from timestamptz,
    valid_to timestamptz,
    used_at timestamptz,
    used_by_staff_id uuid,
    status text,
    evaluated_at timestamptz
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_actor_person_id uuid;
    v_actor_org_id uuid;
    v_pass record;
BEGIN
    SELECT a.person_id, a.org_id
    INTO v_actor_person_id, v_actor_org_id
    FROM ediflow_private.current_account() a
    WHERE 'porter' = ANY(a.app_roles)
    LIMIT 1;

    IF v_actor_org_id IS NULL
       OR NOT ediflow_private.can_access_unit(
           v_actor_org_id,
           p_declared_building_id,
           p_declared_unit_id,
           'porter'
       ) THEN
        RETURN QUERY
        SELECT
            'rejected'::text, 'no_active_shift'::text,
            NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid,
            NULL::uuid, NULL::timestamptz, NULL::timestamptz,
            NULL::timestamptz, NULL::uuid, NULL::text, pg_catalog.now();
        RETURN;
    END IF;

    IF p_lookup_kind NOT IN ('qr', 'manual') OR p_lookup_hash IS NULL THEN
        RETURN QUERY
        SELECT
            'rejected'::text, 'not_found'::text,
            NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid,
            NULL::uuid, NULL::timestamptz, NULL::timestamptz,
            NULL::timestamptz, NULL::uuid, NULL::text, pg_catalog.now();
        RETURN;
    END IF;

    SELECT
        p.id, p.org_id, p.building_id, p.unit_id, p.visit_id,
        p.valid_from, p.valid_to, p.used_at, p.used_by_staff_id, p.status
    INTO v_pass
    FROM public.qr_passes p
    WHERE p.org_id = v_actor_org_id
      AND (
          (p_lookup_kind = 'qr' AND p.token_hash = p_lookup_hash)
          OR
          (p_lookup_kind = 'manual' AND p.manual_code_hash = p_lookup_hash)
      )
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN QUERY
        SELECT
            'rejected'::text, 'not_found'::text,
            NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid,
            NULL::uuid, NULL::timestamptz, NULL::timestamptz,
            NULL::timestamptz, NULL::uuid, NULL::text, pg_catalog.now();
        RETURN;
    END IF;

    IF p_lock THEN
        PERFORM ediflow_private.lock_qr_visit(v_pass.org_id, v_pass.visit_id);

        -- VOLATILE + statement nuevo: ve el COMMIT del ganador tras esperar.
        SELECT
            p.id, p.org_id, p.building_id, p.unit_id, p.visit_id,
            p.valid_from, p.valid_to, p.used_at, p.used_by_staff_id, p.status
        INTO v_pass
        FROM public.qr_passes p
        WHERE p.id = v_pass.id
          AND p.org_id = v_actor_org_id;

        IF NOT FOUND THEN
            RETURN QUERY
            SELECT
                'rejected'::text, 'not_found'::text,
                NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid,
                NULL::uuid, NULL::timestamptz, NULL::timestamptz,
                NULL::timestamptz, NULL::uuid, NULL::text, pg_catalog.now();
            RETURN;
        END IF;

        -- El turno también se revalida después de esperar el lock.
        IF NOT ediflow_private.can_access_unit(
            v_actor_org_id,
            p_declared_building_id,
            p_declared_unit_id,
            'porter'
        ) THEN
            RETURN QUERY
            SELECT
                'rejected'::text, 'no_active_shift'::text,
                NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid,
                NULL::uuid, NULL::timestamptz, NULL::timestamptz,
                NULL::timestamptz, NULL::uuid, NULL::text, pg_catalog.now();
            RETURN;
        END IF;
    END IF;

    RETURN QUERY
    SELECT
        'found'::text,
        NULL::text,
        v_pass.id,
        v_pass.org_id,
        v_pass.building_id,
        v_pass.unit_id,
        v_pass.visit_id,
        v_actor_person_id,
        v_pass.valid_from,
        v_pass.valid_to,
        v_pass.used_at,
        v_pass.used_by_staff_id,
        v_pass.status::text,
        pg_catalog.now();
END;
$$;

REVOKE ALL ON FUNCTION
    ediflow_private.inspect_qr_pass(text, text, uuid, uuid, boolean)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    ediflow_private.inspect_qr_pass(text, text, uuid, uuid, boolean)
TO ediflow_app;

CREATE FUNCTION ediflow_private.consume_qr_pass(
    p_pass_id uuid,
    p_declared_building_id uuid,
    p_declared_unit_id uuid
)
RETURNS TABLE (
    pass_id uuid,
    org_id uuid,
    building_id uuid,
    unit_id uuid,
    visit_id uuid,
    actor_person_id uuid,
    used_at timestamptz,
    used_by_staff_id uuid
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_actor_person_id uuid;
    v_actor_org_id uuid;
    v_staff_id uuid;
    v_pass record;
BEGIN
    SELECT a.person_id, a.org_id
    INTO v_actor_person_id, v_actor_org_id
    FROM ediflow_private.current_account() a
    WHERE 'porter' = ANY(a.app_roles)
    LIMIT 1;

    IF v_actor_org_id IS NULL THEN
        RETURN;
    END IF;

    SELECT st.id
    INTO v_staff_id
    FROM public.staff st
    INNER JOIN ediflow_private.current_account() a
        ON a.org_id = st.org_id
       AND a.person_id = st.person_id
    WHERE st.org_id = v_actor_org_id
      AND st.building_id = p_declared_building_id
      AND st.is_active = true
      AND 'porter' = ANY(a.app_roles)
      AND ediflow_private.can_access_building(
          v_actor_org_id, p_declared_building_id, 'porter'
      )
    LIMIT 1;

    IF v_staff_id IS NULL THEN
        RETURN;
    END IF;

    UPDATE public.qr_passes p
    SET
        status = 'usado',
        used_at = pg_catalog.now(),
        used_by_staff_id = v_staff_id
    WHERE p.id = p_pass_id
      AND p.org_id = v_actor_org_id
      AND p.building_id = p_declared_building_id
      AND p.unit_id = p_declared_unit_id
      AND p.status = 'emitido'
      AND p.used_at IS NULL
      AND p.valid_from <= pg_catalog.now()
      AND p.valid_to > pg_catalog.now()
    RETURNING
        p.id, p.org_id, p.building_id, p.unit_id, p.visit_id, p.used_at
    INTO v_pass;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    RETURN QUERY
    SELECT
        v_pass.id,
        v_pass.org_id,
        v_pass.building_id,
        v_pass.unit_id,
        v_pass.visit_id,
        v_actor_person_id,
        v_pass.used_at,
        v_staff_id;
END;
$$;

REVOKE ALL ON FUNCTION
    ediflow_private.consume_qr_pass(uuid, uuid, uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    ediflow_private.consume_qr_pass(uuid, uuid, uuid)
TO ediflow_app;

RESET ROLE;

REVOKE CREATE ON SCHEMA ediflow_private
FROM ediflow_qr_pass_writer;

COMMIT;

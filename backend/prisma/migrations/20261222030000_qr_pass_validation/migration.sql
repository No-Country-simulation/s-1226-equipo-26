BEGIN;

-- ED-115 / T-30: inspección controlada para validate; no escribe ni bloquea.
-- La app entrega solo el hash derivado; la identidad, el turno y la fila real
-- se resuelven dentro de la función. Los hashes nunca se devuelven.

GRANT SELECT (token_hash, manual_code_hash)
ON public.qr_passes
TO ediflow_qr_pass_writer;

GRANT CREATE ON SCHEMA ediflow_private
TO ediflow_qr_pass_writer;

SET LOCAL ROLE ediflow_qr_pass_writer;

CREATE FUNCTION ediflow_private.inspect_qr_pass(
    p_lookup_kind text,
    p_lookup_hash text,
    p_declared_building_id uuid,
    p_declared_unit_id uuid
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
    status text,
    evaluated_at timestamptz
)
LANGUAGE plpgsql
STABLE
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

    -- Autorizar el ámbito declarado antes del lookup evita oráculos de
    -- existencia para portería sin staff activo y turno vigente.
    IF v_actor_org_id IS NULL
       OR NOT ediflow_private.can_access_unit(
           v_actor_org_id,
           p_declared_building_id,
           p_declared_unit_id,
           'porter'
       ) THEN
        RETURN QUERY
        SELECT
            'rejected'::text,
            'no_active_shift'::text,
            NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid,
            NULL::uuid, NULL::timestamptz, NULL::timestamptz,
            NULL::timestamptz, NULL::text, pg_catalog.now();
        RETURN;
    END IF;

    IF p_lookup_kind NOT IN ('qr', 'manual') OR p_lookup_hash IS NULL THEN
        RETURN QUERY
        SELECT
            'rejected'::text,
            'not_found'::text,
            NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid,
            NULL::uuid, NULL::timestamptz, NULL::timestamptz,
            NULL::timestamptz, NULL::text, pg_catalog.now();
        RETURN;
    END IF;

    SELECT
        p.id, p.org_id, p.building_id, p.unit_id, p.visit_id,
        p.valid_from, p.valid_to, p.used_at, p.status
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
            'rejected'::text,
            'not_found'::text,
            NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid,
            NULL::uuid, NULL::timestamptz, NULL::timestamptz,
            NULL::timestamptz, NULL::text, pg_catalog.now();
        RETURN;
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
        v_pass.status::text,
        pg_catalog.now();
END;
$$;

REVOKE ALL ON FUNCTION
    ediflow_private.inspect_qr_pass(text, text, uuid, uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    ediflow_private.inspect_qr_pass(text, text, uuid, uuid)
TO ediflow_app;

RESET ROLE;

REVOKE CREATE ON SCHEMA ediflow_private
FROM ediflow_qr_pass_writer;

COMMIT;

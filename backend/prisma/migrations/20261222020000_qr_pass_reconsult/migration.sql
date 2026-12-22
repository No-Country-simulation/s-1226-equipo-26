BEGIN;

-- ED-115 / T-14 / R-ACC-02: reconsulta controlada del material del titular.
-- La visibilidad (org, creador y membresía) se evalúa antes que estado/ventana.
-- El nonce solo se devuelve en el resultado vigente y nunca a ediflow_app por
-- SELECT directo; el backend reconstruye el material dentro de su propio proceso.

GRANT SELECT (nonce)
ON public.qr_passes
TO ediflow_qr_pass_writer;

GRANT CREATE ON SCHEMA ediflow_private
TO ediflow_qr_pass_writer;

SET LOCAL ROLE ediflow_qr_pass_writer;

CREATE FUNCTION ediflow_private.reconsult_qr_pass(
    p_visit_id uuid,
    p_pass_id uuid
)
RETURNS TABLE (
    result text,
    reason text,
    pass_id uuid,
    org_id uuid,
    building_id uuid,
    unit_id uuid,
    visit_id uuid,
    valid_from timestamptz,
    valid_to timestamptz,
    used_at timestamptz,
    status text,
    nonce text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_pass RECORD;
    v_reason text := NULL;
BEGIN
    -- Un solo predicado resuelve identidad, org, creador, padre y membresía.
    -- No se aceptan org, actor, edificio ni unidad como parámetros.
    SELECT
        p.id,
        p.org_id,
        p.building_id,
        p.unit_id,
        p.visit_id,
        p.valid_from,
        p.valid_to,
        p.used_at,
        p.status,
        p.nonce
    INTO v_pass
    FROM public.qr_passes p
    INNER JOIN public.visits v
      ON v.id = p.visit_id
     AND v.org_id = p.org_id
     AND v.building_id = p.building_id
     AND v.unit_id = p.unit_id
    INNER JOIN ediflow_private.current_account() a
      ON a.org_id = p.org_id
     AND a.person_id = v.authorized_by_person_id
     AND 'resident' = ANY(a.app_roles)
    WHERE p.id = p_pass_id
      AND p.visit_id = p_visit_id
      AND ediflow_private.can_access_unit(
          p.org_id,
          p.building_id,
          p.unit_id,
          'resident'
      );

    IF NOT FOUND THEN
        RETURN QUERY
        SELECT
            'no_visible'::text,
            NULL::text,
            NULL::uuid,
            NULL::uuid,
            NULL::uuid,
            NULL::uuid,
            NULL::uuid,
            NULL::timestamptz,
            NULL::timestamptz,
            NULL::timestamptz,
            NULL::text,
            NULL::text;
        RETURN;
    END IF;

    -- La vigencia usa [valid_from, valid_to). Used/revoked tienen prioridad
    -- sobre la ventana para no convertir un uso previo en un simple vencimiento.
    IF v_pass.status = 'usado' OR v_pass.used_at IS NOT NULL THEN
        v_reason := 'used';
    ELSIF v_pass.status = 'revocado' THEN
        v_reason := 'revoked';
    ELSIF v_pass.status = 'vencido'
          OR v_pass.valid_to <= pg_catalog.now() THEN
        v_reason := 'expired';
    ELSIF v_pass.valid_from > pg_catalog.now() THEN
        v_reason := 'not_yet_valid';
    ELSIF v_pass.status <> 'emitido' THEN
        v_reason := 'expired';
    END IF;

    IF v_reason IS NOT NULL THEN
        RETURN QUERY
        SELECT
            'no_vigente'::text,
            v_reason,
            v_pass.id,
            v_pass.org_id,
            v_pass.building_id,
            v_pass.unit_id,
            v_pass.visit_id,
            v_pass.valid_from,
            v_pass.valid_to,
            v_pass.used_at,
            v_pass.status::text,
            NULL::text;
        RETURN;
    END IF;

    RETURN QUERY
    SELECT
        'vigente'::text,
        NULL::text,
        v_pass.id,
        v_pass.org_id,
        v_pass.building_id,
        v_pass.unit_id,
        v_pass.visit_id,
        v_pass.valid_from,
        v_pass.valid_to,
        v_pass.used_at,
        v_pass.status::text,
        v_pass.nonce;
END;
$$;

REVOKE ALL ON FUNCTION
    ediflow_private.reconsult_qr_pass(uuid, uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    ediflow_private.reconsult_qr_pass(uuid, uuid)
TO ediflow_app;

RESET ROLE;

REVOKE CREATE ON SCHEMA ediflow_private
FROM ediflow_qr_pass_writer;

COMMIT;

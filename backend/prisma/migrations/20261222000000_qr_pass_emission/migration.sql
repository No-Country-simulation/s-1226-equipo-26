BEGIN;

-- ED-115 / T-11: emisión controlada de pases QR.
-- La identidad y el ámbito se derivan dentro de la tx; la función no recibe
-- org, edificio, unidad ni actor. El writer solo escribe mediante esta función.

GRANT CREATE ON SCHEMA ediflow_private
TO ediflow_qr_pass_writer;

SET LOCAL ROLE ediflow_qr_pass_writer;

CREATE FUNCTION ediflow_private.issue_qr_pass(
    p_pass_id uuid,
    p_visit_id uuid,
    p_token_hash text,
    p_nonce text,
    p_manual_code_hash text,
    p_valid_from timestamptz,
    p_valid_to timestamptz
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_account_org uuid;
    v_org_id uuid;
    v_building_id uuid;
    v_unit_id uuid;
    v_inserted_id uuid := NULL;
BEGIN
    -- La org sale de la cuenta autenticada, nunca de un parámetro.
    SELECT a.org_id
    INTO v_account_org
    FROM ediflow_private.current_account() a
    LIMIT 1;

    IF v_account_org IS NULL THEN
        RAISE EXCEPTION 'Emisión QR: identidad no autorizada'
            USING ERRCODE = '42501';
    END IF;

    -- Misma clave/orden de lock que cancelación y consumo. El helper también
    -- rechaza org ajena o padre invisible antes de retener el lock.
    PERFORM ediflow_private.lock_qr_visit(v_account_org, p_visit_id);

    -- El padre se lee bajo el RLS del writer; el dominio de unidad/creador se
    -- corrobora abajo con can_manage_visit_pass.
    SELECT v.org_id, v.building_id, v.unit_id
    INTO v_org_id, v_building_id, v_unit_id
    FROM public.visits v
    WHERE v.id = p_visit_id
      AND v.org_id = v_account_org;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Emisión QR: visita no visible'
            USING ERRCODE = '42501';
    END IF;

    IF NOT ediflow_private.can_manage_visit_pass(
        v_org_id,
        v_building_id,
        v_unit_id,
        p_visit_id,
        false
    ) THEN
        RAISE EXCEPTION 'Emisión QR: ámbito no autorizado'
            USING ERRCODE = '42501';
    END IF;

    -- Sin target: cubre id, token_hash, nonce y (org_id, manual_code_hash).
    -- status usa su default emitido y used_at permanece NULL.
    INSERT INTO public.qr_passes (
        id,
        org_id,
        building_id,
        unit_id,
        visit_id,
        token_hash,
        nonce,
        manual_code_hash,
        valid_from,
        valid_to
    ) VALUES (
        p_pass_id,
        v_org_id,
        v_building_id,
        v_unit_id,
        p_visit_id,
        p_token_hash,
        p_nonce,
        p_manual_code_hash,
        p_valid_from,
        p_valid_to
    )
    ON CONFLICT DO NOTHING
    RETURNING id INTO v_inserted_id;

    RETURN v_inserted_id;
END;
$$;

REVOKE ALL ON FUNCTION
    ediflow_private.issue_qr_pass(
        uuid, uuid, text, text, text, timestamptz, timestamptz
    )
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    ediflow_private.issue_qr_pass(
        uuid, uuid, text, text, text, timestamptz, timestamptz
    )
TO ediflow_app;

RESET ROLE;

REVOKE CREATE ON SCHEMA ediflow_private
FROM ediflow_qr_pass_writer;

-- Solo las columnas que la función inserta. status tiene default y used_at
-- no se escribe; RETURNING id usa el SELECT(id) ya otorgado en T-05.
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
    valid_to
)
ON public.qr_passes
TO ediflow_qr_pass_writer;

-- Mismo dominio aprobado que la política transitoria de la app, pero solo
-- para el writer y su camino controlado.
CREATE POLICY qr_writer_qr_passes_insert
ON public.qr_passes
FOR INSERT
TO ediflow_qr_pass_writer
WITH CHECK (
    status = 'emitido'

    AND used_at IS NULL

    AND valid_to > pg_catalog.now()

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

-- Se cierra el camino directo transitorio de ED-113 tanto a nivel tabla como
-- por columnas. Se conservan SELECT/UPDATE y los demás grants para T-12/T-20/T-31.
REVOKE INSERT ON public.qr_passes
FROM ediflow_app;

REVOKE INSERT (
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
FROM ediflow_app;

DROP POLICY app_qr_passes_insert ON public.qr_passes;

COMMIT;

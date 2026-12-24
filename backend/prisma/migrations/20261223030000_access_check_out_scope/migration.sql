BEGIN;

-- =============================================
-- ED-116 / T-47 / A5 · scope de close_access_entry.
-- Staff ACTIVO del actor define el ámbito del edificio de la entrada:
-- ausente o inactivo → not_found; activo sin turno vigente → no_active_shift.
--
-- Único GRANT: CREATE temporal imprescindible para CREATE OR REPLACE bajo el
-- owner writer. Se revoca en esta misma migración; no hay privilegios finales
-- adicionales ni cambios en la ACL/EXECUTE de la función.
-- =============================================

GRANT CREATE ON SCHEMA ediflow_private
TO ediflow_access_writer;

SET LOCAL ROLE ediflow_access_writer;

CREATE OR REPLACE FUNCTION ediflow_private.close_access_entry(
    p_entry_id uuid
)
RETURNS TABLE (
    result text,
    reason text,
    entry_id uuid,
    exit_id uuid,
    occurred_at timestamptz
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_actor_org_id uuid;
    v_entry record;
    v_pass record;
    v_staff_id uuid;
    v_closed_at timestamptz;
    v_exit_id uuid;
BEGIN
    -- Sanear la marca antes de cualquier lectura bajo RLS: el valor previo de
    -- la sesión del llamador (p. ej. la app) no debe influir en esta función.
    -- SET LOCAL: vale solo dentro de esta transacción; solo el punto interno de
    -- abajo la reactiva ('on') donde la fila nueva del UPDATE debe seguir visible.
    PERFORM pg_catalog.set_config('request.access_closing', 'off', true);

    SELECT a.org_id
    INTO v_actor_org_id
    FROM ediflow_private.current_account() a
    WHERE 'porter' = ANY(a.app_roles)
    LIMIT 1;

    IF v_actor_org_id IS NULL THEN
        RETURN QUERY
        SELECT 'rejected'::text, 'no_active_shift'::text,
               NULL::uuid, NULL::uuid, NULL::timestamptz;
        RETURN;
    END IF;

    -- El predicado inicial (id + org + 'in' + abierta) descarta inexistente,
    -- otra org, out y cerrado. No afirma ausencia de oráculo a nivel building:
    -- ese scope se resuelve debajo con staff ACTIVO y la precedencia de A5.
    SELECT ae.id, ae.org_id, ae.building_id, ae.unit_id, ae.pass_id
    INTO v_entry
    FROM public.access_events ae
    WHERE ae.id = p_entry_id
      AND ae.org_id = v_actor_org_id
      AND ae.direction = 'in'
      AND ae.closed_at IS NULL
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN QUERY
        SELECT 'rejected'::text, 'not_found'::text,
               NULL::uuid, NULL::uuid, NULL::timestamptz;
        RETURN;
    END IF;

    SELECT p.id, p.visit_id
    INTO v_pass
    FROM public.qr_passes p
    WHERE p.id = v_entry.pass_id
      AND p.org_id = v_entry.org_id
      AND p.building_id = v_entry.building_id
      AND p.unit_id = v_entry.unit_id
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN QUERY
        SELECT 'rejected'::text, 'not_found'::text,
               NULL::uuid, NULL::uuid, NULL::timestamptz;
        RETURN;
    END IF;

    -- Staff ACTIVO del actor en el edificio: define el ámbito y será el staff
    -- de la salida, sin alterar el validador de la entrada. Ausente/inactivo
    -- recibe el mismo not_found que un ID que no identifica una entrada abierta.
    SELECT st.id
    INTO v_staff_id
    FROM public.staff st
    INNER JOIN ediflow_private.current_account() a
        ON a.org_id = st.org_id
       AND a.person_id = st.person_id
    WHERE st.org_id = v_actor_org_id
      AND st.building_id = v_entry.building_id
      AND st.is_active = true
    LIMIT 1;

    IF v_staff_id IS NULL THEN
        RETURN QUERY
        SELECT 'rejected'::text, 'not_found'::text,
               NULL::uuid, NULL::uuid, NULL::timestamptz;
        RETURN;
    END IF;

    -- Solo dentro del scope definido por staff activo se exige turno vigente.
    -- Staff activo en otro edificio sin turno allí también recibe no_active_shift.
    IF NOT ediflow_private.can_access_building(
        v_actor_org_id, v_entry.building_id, 'porter'
    ) THEN
        RETURN QUERY
        SELECT 'rejected'::text, 'no_active_shift'::text,
               NULL::uuid, NULL::uuid, NULL::timestamptz;
        RETURN;
    END IF;

    -- Lock compartido de la visita y relectura con el mismo predicado.
    PERFORM ediflow_private.lock_qr_visit(v_entry.org_id, v_pass.visit_id);

    PERFORM 1
    FROM public.access_events ae
    WHERE ae.id = p_entry_id
      AND ae.org_id = v_actor_org_id
      AND ae.direction = 'in'
      AND ae.closed_at IS NULL;

    IF NOT FOUND THEN
        RETURN QUERY
        SELECT 'rejected'::text, 'not_found'::text,
               NULL::uuid, NULL::uuid, NULL::timestamptz;
        RETURN;
    END IF;

    -- Cierre condicional: si afecta cero filas tras el lock, mismo rechazo y
    -- no se inserta salida (plan §11.3).
    UPDATE public.access_events ae
    SET closed_at = pg_catalog.now()
    WHERE ae.id = p_entry_id
      AND ae.org_id = v_actor_org_id
      AND ae.direction = 'in'
      AND ae.closed_at IS NULL
    RETURNING ae.closed_at
    INTO v_closed_at;

    IF NOT FOUND THEN
        RETURN QUERY
        SELECT 'rejected'::text, 'not_found'::text,
               NULL::uuid, NULL::uuid, NULL::timestamptz;
        RETURN;
    END IF;

    -- Salida con el MISMO instante del cierre (misma transacción).
    INSERT INTO public.access_events
        (id, org_id, building_id, unit_id, pass_id, staff_id,
         direction, occurred_at)
    VALUES (
        pg_catalog.gen_random_uuid(),
        v_entry.org_id,
        v_entry.building_id,
        v_entry.unit_id,
        v_entry.pass_id,
        v_staff_id,
        'out',
        v_closed_at
    )
    RETURNING access_events.id
    INTO v_exit_id;

    -- Activación interna de la marca (SET LOCAL): la fila nueva de la visita
    -- (finalizada, quizá fuera de día) debe seguir visible bajo el qual SELECT
    -- del writer, que PostgreSQL evalúa también sobre la fila nueva del UPDATE.
    -- La función la saneó a 'off' al entrar: el valor previo de la sesión del
    -- llamador no influye. Se apaga al terminar la transacción.
    PERFORM pg_catalog.set_config('request.access_closing', 'on', true);

    -- La visita queda finalizada (gate del trigger por rol, mismo lock).
    UPDATE public.visits v
    SET status = 'finalizada'
    WHERE v.id = v_pass.visit_id
      AND v.org_id = v_entry.org_id
      AND v.status = 'en_curso';

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'close_access_entry: la visita no estaba en_curso bajo el lock'
        USING ERRCODE = '22023';
    END IF;

    RETURN QUERY
    SELECT 'closed'::text, NULL::text, p_entry_id, v_exit_id, v_closed_at;
END;
$$;

RESET ROLE;

-- Revoca el único GRANT temporal: no debe quedar CREATE residual para writer.
REVOKE CREATE ON SCHEMA ediflow_private
FROM ediflow_access_writer;

COMMIT;

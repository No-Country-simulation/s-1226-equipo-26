BEGIN;

-- =============================================
-- ED-115 / T-20 / R-ACC-08
-- Cancelar la visita revoca sus pases; no existe revocación individual.
--
-- 1) La revocación deja de ser un UPDATE directo de la app: el único camino
--    es la cascada controlada (SECURITY DEFINER owned by el writer) que se
--    dispara cuando la visita ya quedó 'cancelada'. Se cierra el GRANT
--    transitorio que T-05 conservó hasta T-20 y su política, que admitía
--    revocar con la visita todavía 'programada'.
-- 2) Una visita con un pase usado no se puede cancelar: el hecho ya ocurrió.
--    El guard BEFORE UPDATE lo rechaza bajo el mismo advisory lock que usa el
--    consumo, así que cancelación y consumo no pueden aplicarse ambas.
-- =============================================

REVOKE UPDATE (status)
ON public.qr_passes
FROM ediflow_app;

DROP POLICY app_qr_passes_update
ON public.qr_passes;


-- =============================================
-- La revocación tampoco es válida por el camino del writer con la visita
-- todavía 'programada': solo la cascada de una visita ya 'cancelada'.
-- Se conserva el resto del dominio de T-31 en la misma política.
-- =============================================

DROP POLICY qr_writer_qr_passes_update
ON public.qr_passes;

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
        AND EXISTS (
            SELECT 1
            FROM public.visits v
            WHERE v.id = qr_passes.visit_id
              AND v.org_id = qr_passes.org_id
              AND v.building_id = qr_passes.building_id
              AND v.unit_id = qr_passes.unit_id
              AND v.status = 'cancelada'
        )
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


-- =============================================
-- Guard de actualización de visitas: se conserva default deny, el lock y las
-- transiciones allowlistadas de T-05; se agrega el rechazo de cancelación con
-- pases usados.
-- =============================================

CREATE OR REPLACE FUNCTION
    ediflow_private.enforce_visit_app_update()

RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$

DECLARE
    details_changed boolean;

BEGIN

    -- Default deny: solo la app actualiza visits por este camino.

    IF current_user <> 'ediflow_app' THEN
        RAISE EXCEPTION
            'Rol no autorizado para actualizar visitas'
        USING ERRCODE = '42501';
    END IF;

    -- Misma clave de bloqueo que emisión y consumo.

    PERFORM ediflow_private.lock_qr_visit(OLD.org_id, OLD.id);

    IF OLD.status <> 'programada'
       OR NEW.status NOT IN (
           'programada',
           'cancelada'
       )
    THEN
        RAISE EXCEPTION
            'Transicion de visita no autorizada'
        USING ERRCODE = '42501';
    END IF;

    details_changed :=
        NEW.visitor_name IS DISTINCT FROM
            OLD.visitor_name

        OR NEW.reason IS DISTINCT FROM
            OLD.reason

        OR NEW.valid_from IS DISTINCT FROM
            OLD.valid_from

        OR NEW.valid_to IS DISTINCT FROM
            OLD.valid_to

        OR NEW.recurrence IS DISTINCT FROM
            OLD.recurrence;

    -- Una cancelacion no puede modificar
    -- simultaneamente los datos de la visita.

    IF NEW.status = 'cancelada'
       AND details_changed
    THEN
        RAISE EXCEPTION
            'No se permite editar datos al cancelar'
        USING ERRCODE = '42501';
    END IF;

    -- Si ya existen pases, no modificar
    -- los detalles de la visita.

    IF details_changed AND EXISTS (
        SELECT 1
        FROM public.qr_passes q
        WHERE q.visit_id = OLD.id
          AND q.org_id = OLD.org_id
          AND q.building_id = OLD.building_id
          AND q.unit_id = OLD.unit_id
    )
    THEN
        RAISE EXCEPTION
            'La visita ya tiene pases generados'
        USING ERRCODE = '42501';
    END IF;

    -- T-20: el pase ya consumido no se revierte cancelando su visita.

    IF NEW.status = 'cancelada' AND EXISTS (
        SELECT 1
        FROM public.qr_passes q
        WHERE q.visit_id = OLD.id
          AND q.org_id = OLD.org_id
          AND q.building_id = OLD.building_id
          AND q.unit_id = OLD.unit_id
          AND q.status = 'usado'
    )
    THEN
        RAISE EXCEPTION
            'No se puede cancelar una visita con pases usados'
        USING ERRCODE = '23514';
    END IF;

    RETURN NEW;

END;
$$;

COMMIT;

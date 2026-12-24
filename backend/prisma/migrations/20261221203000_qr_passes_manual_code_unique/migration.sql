BEGIN;

-- ED-115 / T-04 (R-ACC-07, plan §5.2 y §5.4): índice único histórico
-- (org_id, manual_code_hash) sobre TODAS las filas de public.qr_passes,
-- no por edificio ni solo emitidos. Sustituye al índice no único
-- (org_id, building_id, manual_code_hash).
--
-- No borra ni reescribe historial: si existen duplicados, se detiene antes
-- de tocar los índices para remediación manual.

-- Bloquea escrituras concurrentes entre la comprobación y la creación del
-- índice; las lecturas no se bloquean.
LOCK TABLE public.qr_passes IN SHARE ROW EXCLUSIVE MODE;

DO $$
DECLARE
    duplicate_groups integer;
    duplicate_rows integer;
BEGIN
    SELECT count(*), COALESCE(sum(group_size), 0)
    INTO duplicate_groups, duplicate_rows
    FROM (
        SELECT count(*) AS group_size
        FROM public.qr_passes
        GROUP BY org_id, manual_code_hash
        HAVING count(*) > 1
    ) duplicates;

    IF duplicate_groups > 0 THEN
        RAISE EXCEPTION
            'Migración T-04 detenida: public.qr_passes tiene % grupos duplicados (%) en (org_id, manual_code_hash). Se detiene para remediación manual antes de reintentar; esta migración no borra ni reescribe historial. Para localizarlos: SELECT org_id, manual_code_hash, count(*) FROM public.qr_passes GROUP BY org_id, manual_code_hash HAVING count(*) > 1;',
            duplicate_groups,
            duplicate_rows;
    END IF;
END;
$$;

DROP INDEX public.qr_passes_org_id_building_id_manual_code_hash_idx;

CREATE UNIQUE INDEX qr_passes_org_id_manual_code_hash_key
    ON public.qr_passes (org_id, manual_code_hash);

COMMIT;

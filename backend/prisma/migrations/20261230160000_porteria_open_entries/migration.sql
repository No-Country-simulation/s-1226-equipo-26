BEGIN;

-- El rol app ve visitas del día. El lector controlado reutiliza el rol de
-- ED-116 para resolver también la visita en_curso de un ingreso de ayer.
-- No amplía las policies ni entrega presentación, hashes o datos de contacto.
GRANT CREATE ON SCHEMA ediflow_private TO ediflow_access_writer;
GRANT SELECT (visitor_name) ON public.visits TO ediflow_access_writer;
SET LOCAL ROLE ediflow_access_writer;

CREATE FUNCTION ediflow_private.list_open_access_entries(p_building_id uuid)
RETURNS TABLE (
    id uuid,
    org_id uuid,
    building_id uuid,
    unit_id uuid,
    pass_id uuid,
    staff_id uuid,
    occurred_at timestamptz,
    visitor_name text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    actor_org_id uuid;
BEGIN
    SELECT a.org_id INTO actor_org_id
    FROM ediflow_private.current_account() a;

    IF actor_org_id IS NULL OR NOT ediflow_private.can_access_building(
        actor_org_id, p_building_id, 'porter'
    ) THEN
        RETURN;
    END IF;

    RETURN QUERY
    SELECT ae.id, ae.org_id, ae.building_id, ae.unit_id, ae.pass_id,
           ae.staff_id, ae.occurred_at, v.visitor_name
    FROM public.access_events ae
    JOIN public.qr_passes qp
      ON qp.id = ae.pass_id AND qp.org_id = ae.org_id
     AND qp.building_id = ae.building_id AND qp.unit_id = ae.unit_id
    JOIN public.visits v
      ON v.id = qp.visit_id AND v.org_id = qp.org_id
     AND v.building_id = qp.building_id AND v.unit_id = qp.unit_id
    WHERE ae.org_id = actor_org_id
      AND ae.building_id = p_building_id
      AND ae.direction = 'in' AND ae.closed_at IS NULL
    ORDER BY ae.occurred_at ASC, ae.id ASC;
END;
$$;

REVOKE ALL ON FUNCTION ediflow_private.list_open_access_entries(uuid)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION ediflow_private.list_open_access_entries(uuid)
TO ediflow_app;
RESET ROLE;
REVOKE CREATE ON SCHEMA ediflow_private FROM ediflow_access_writer;

COMMIT;

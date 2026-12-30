BEGIN;

-- ED-110: Postgres Changes utiliza el rol authenticated, no ediflow_app.
-- Reutiliza el contexto JWT de EdiFlow y los mismos controles vivos de la API:
-- cuenta, persona, organización, rol, edificio, asignación y turno.
GRANT CREATE ON SCHEMA ediflow_private TO ediflow_rls_reader;
SET LOCAL ROLE ediflow_rls_reader;

CREATE FUNCTION ediflow_private.can_subscribe_porteria(
    p_org_id uuid, p_building_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT ediflow_private.can_access_building(p_org_id, p_building_id, 'porter');
$$;

REVOKE ALL ON FUNCTION ediflow_private.can_subscribe_porteria(uuid, uuid)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION ediflow_private.can_subscribe_porteria(uuid, uuid)
TO authenticated;
RESET ROLE;
REVOKE CREATE ON SCHEMA ediflow_private FROM ediflow_rls_reader;

GRANT USAGE ON SCHEMA ediflow_private TO authenticated;
GRANT SELECT ON public.access_events TO authenticated;
CREATE POLICY realtime_porteria_access_read ON public.access_events
FOR SELECT TO authenticated
USING (ediflow_private.can_subscribe_porteria(org_id, building_id));

-- Solo metadatos de altas/cancelaciones de visitas: nunca payload ni actor.
-- Los accesos actualizan el panel por access_events; no se concede auditoría general.
GRANT SELECT (id, org_id, building_id, entity_type, entity_id, action, occurred_at)
ON public.events TO authenticated;
CREATE POLICY realtime_porteria_visit_read ON public.events
FOR SELECT TO authenticated
USING (
    entity_type = 'visit' AND action IN ('created', 'cancelled')
    AND ediflow_private.can_subscribe_porteria(org_id, building_id)
);

COMMIT;

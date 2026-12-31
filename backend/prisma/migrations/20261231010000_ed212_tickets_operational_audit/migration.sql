BEGIN;

-- =============================================
-- ED-212 / T-03 / R-TIC-09: auditoría operativa de `ticket` para
-- created de admin, resident y porter, assigned/status_changed de admin y
-- commented de admin y resident, en unidad y área común. Extiende
-- ediflow_private.emit_operational_event y audit_writer_operational_events_insert
-- conservando intactos los ramos visit/qr_pass/access de
-- 20261223020000_access_operational_audit y el ramo delivery de
-- 20261230200000_ed209_delivery_operational_audit.
--
-- Alcance deliberado: solo SELECT de las columnas necesarias de tickets y
-- ticket_comments, policy SELECT por organización y ticket·created para admin,
-- resident y porter, ticket·assigned/status_changed para admin y
-- ticket·commented para admin y resident.
-- No se agrega porter·commented ni se concede content u otras columnas.
-- La app sigue sin INSERT directo en events.
--
-- El payload de entrada no es autoridad: para ticket·created se deriva
-- { type, priority } desde la fila real de public.tickets.
-- =============================================

-- =============================================
-- 1. Membresía para reemplazar el emisor bajo SET ROLE y CREATE temporal en
-- el esquema privado (se revoca al final; patrón T-03/T-44).
-- =============================================

GRANT ediflow_operational_audit_writer TO CURRENT_USER
WITH SET TRUE, INHERIT FALSE;

GRANT CREATE ON SCHEMA ediflow_private
TO ediflow_operational_audit_writer;

-- =============================================
-- 2. GRANT y policy SELECT mínimos de tickets y ticket_comments para derivar
-- ticket·created/assigned/status_changed/commented.
-- Solo estas columnas; no se concede ninguna tabla/columna adicional en esta migración.
-- =============================================

GRANT SELECT (
    id, org_id, building_id, unit_id, created_by_person_id, type, priority,
    assigned_to_person_id, status
)
ON public.tickets
TO ediflow_operational_audit_writer;

CREATE POLICY audit_writer_operational_tickets_select
ON public.tickets
FOR SELECT
TO ediflow_operational_audit_writer
USING (
    EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = tickets.org_id
    )
);

GRANT SELECT (
    id, org_id, building_id, unit_id, ticket_id, author_person_id
)
ON public.ticket_comments
TO ediflow_operational_audit_writer;

CREATE POLICY audit_writer_operational_ticket_comments_select
ON public.ticket_comments
FOR SELECT
TO ediflow_operational_audit_writer
USING (
    EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = ticket_comments.org_id
    )
);

-- =============================================
-- 3. Policy INSERT de events extendida a ticket·created para admin, resident y porter,
-- ticket·assigned/status_changed para admin y ticket·commented para admin/resident
-- (DROP + CREATE).
-- Las ramas visit/qr_pass/access quedan idénticas; se añaden los disjuntos
-- ticket con fila real, payload derivado y alcance de unidad o área común según el rol.
-- =============================================

DROP POLICY audit_writer_operational_events_insert ON public.events;

CREATE POLICY audit_writer_operational_events_insert
ON public.events
FOR INSERT
TO ediflow_operational_audit_writer
WITH CHECK (
    actor_kind = 'user'
    AND jsonb_typeof(payload) = 'object'
    AND (
        (
            entity_type = 'visit'
            AND action IN ('created', 'cancelled')
        )
        OR
        (
            entity_type = 'qr_pass'
            AND action IN ('created', 'used', 'revoked', 'rejected')
        )
        OR
        (
            entity_type = 'access'
            AND action IN ('checked_in', 'checked_out')
        )
        OR
        (
            entity_type = 'ticket'
            AND action IN ('created', 'assigned', 'status_changed', 'commented')
        )
    )
    AND EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = events.org_id
          AND a.person_id = events.actor_person_id
          AND (
              (
                  'porter' = ANY(a.app_roles)
                  AND entity_type = 'qr_pass'
                  AND action IN ('used', 'rejected')
              )
              OR
              (
                  'porter' = ANY(a.app_roles)
                  AND entity_type = 'access'
                  AND action IN ('checked_in', 'checked_out')
              )
              OR
              (
                  (
                      'admin' = ANY(a.app_roles)
                      OR 'resident' = ANY(a.app_roles)
                  )
                  AND (
                      (
                          entity_type = 'visit'
                          AND action IN ('created', 'cancelled')
                      )
                      OR
                      (
                          entity_type = 'qr_pass'
                          AND action IN ('created', 'revoked')
                      )
                  )
              )
              OR
              (
                  (
                      'admin' = ANY(a.app_roles)
                      OR 'resident' = ANY(a.app_roles)
                      OR 'porter' = ANY(a.app_roles)
                  )
                  AND entity_type = 'ticket'
                  AND action = 'created'
              )
              OR
              (
                  'admin' = ANY(a.app_roles)
                  AND entity_type = 'ticket'
                  AND action = 'assigned'
              )
              OR
              (
                  'admin' = ANY(a.app_roles)
                  AND entity_type = 'ticket'
                  AND action = 'status_changed'
              )
              OR
              (
                  (
                      'admin' = ANY(a.app_roles)
                      OR 'resident' = ANY(a.app_roles)
                  )
                  AND entity_type = 'ticket'
                  AND action = 'commented'
              )
          )
    )
    AND (
        (
            entity_type = 'visit'
            AND EXISTS (
                SELECT 1
                FROM public.visits v
                WHERE v.id = events.entity_id
                  AND v.org_id = events.org_id
                  AND v.building_id = events.building_id
                  AND v.unit_id = events.unit_id
            )
        )
        OR
        (
            entity_type = 'qr_pass'
            AND EXISTS (
                SELECT 1
                FROM public.qr_passes q
                WHERE q.id = events.entity_id
                  AND q.org_id = events.org_id
                  AND q.building_id = events.building_id
                  AND q.unit_id = events.unit_id
            )
        )
        OR
        (
            entity_type = 'access'
            AND EXISTS (
                SELECT 1
                FROM public.access_events ae
                WHERE ae.id = events.entity_id
                  AND ae.org_id = events.org_id
                  AND ae.building_id = events.building_id
                  AND ae.unit_id = events.unit_id
                  AND (
                      (events.action = 'checked_in' AND ae.direction = 'in')
                      OR
                      (events.action = 'checked_out' AND ae.direction = 'out')
                  )
            )
        )
        OR
        (
            entity_type = 'ticket'
            AND action = 'created'
            AND EXISTS (
                SELECT 1
                FROM public.tickets t
                WHERE t.id = events.entity_id
                  AND t.org_id = events.org_id
                  AND t.building_id = events.building_id
                  AND t.unit_id IS NOT DISTINCT FROM events.unit_id
                  AND events.payload = jsonb_build_object(
                      'type', t.type::text,
                      'priority', t.priority::text
                  )
                  AND EXISTS (
                      SELECT 1
                      FROM ediflow_private.current_account() ticket_actor
                      WHERE ticket_actor.org_id = t.org_id
                        AND ticket_actor.person_id = events.actor_person_id
                        AND (
                            (
                                'admin' = ANY(ticket_actor.app_roles)
                                AND ediflow_private.can_access_building(
                                    t.org_id, t.building_id, 'admin'
                                )
                            )
                            OR
                            (
                                'resident' = ANY(ticket_actor.app_roles)
                                AND t.created_by_person_id = ticket_actor.person_id
                                AND (
                                    CASE
                                        WHEN t.unit_id IS NOT NULL THEN
                                            ediflow_private.can_access_unit(
                                                t.org_id,
                                                t.building_id,
                                                t.unit_id,
                                                'resident'
                                            )
                                        ELSE
                                            ediflow_private.can_access_building(
                                                t.org_id, t.building_id, 'resident'
                                            )
                                    END
                                )
                            )
                            OR
                            (
                                'porter' = ANY(ticket_actor.app_roles)
                                AND t.created_by_person_id = ticket_actor.person_id
                                AND (
                                    CASE
                                        WHEN t.unit_id IS NOT NULL THEN
                                            ediflow_private.can_access_unit(
                                                t.org_id,
                                                t.building_id,
                                                t.unit_id,
                                                'porter'
                                            )
                                        ELSE
                                            ediflow_private.can_access_building(
                                                t.org_id, t.building_id, 'porter'
                                            )
                                    END
                                )
                            )
                        )
                  )
            )
        )
        OR
        (
            entity_type = 'ticket'
            AND action = 'assigned'
            AND EXISTS (
                SELECT 1
                FROM public.tickets t
                WHERE t.id = events.entity_id
                  AND t.org_id = events.org_id
                  AND t.building_id = events.building_id
                  AND t.unit_id IS NOT DISTINCT FROM events.unit_id
                  AND t.assigned_to_person_id IS NOT NULL
                  AND events.payload = jsonb_build_object(
                      'assignedToPersonId', t.assigned_to_person_id
                  )
                  AND EXISTS (
                      SELECT 1
                      FROM ediflow_private.current_account() ticket_actor
                      WHERE ticket_actor.org_id = t.org_id
                        AND ticket_actor.person_id = events.actor_person_id
                        AND 'admin' = ANY(ticket_actor.app_roles)
                        AND ediflow_private.can_access_building(
                            t.org_id, t.building_id, 'admin'
                        )
                  )
            )
        )
        OR
        (
            entity_type = 'ticket'
            AND action = 'status_changed'
            AND EXISTS (
                SELECT 1
                FROM public.tickets t
                WHERE t.id = events.entity_id
                  AND t.org_id = events.org_id
                  AND t.building_id = events.building_id
                  AND t.unit_id IS NOT DISTINCT FROM events.unit_id
                  AND jsonb_typeof(events.payload->'fromStatus') = 'string'
                  AND jsonb_typeof(events.payload->'toStatus') = 'string'
                  AND events.payload->>'fromStatus' IN (
                      'abierto', 'en_curso', 'resuelto'
                  )
                  AND events.payload->>'fromStatus' <> t.status::text
                  AND t.status::text = events.payload->>'toStatus'
                  -- RN-27: solo las cuatro transiciones aprobadas.
                  AND (
                      (
                          events.payload->>'fromStatus' = 'abierto'
                          AND t.status::text IN ('en_curso', 'resuelto')
                      )
                      OR (
                          events.payload->>'fromStatus' = 'en_curso'
                          AND t.status::text = 'resuelto'
                      )
                      OR (
                          events.payload->>'fromStatus' = 'resuelto'
                          AND t.status::text = 'en_curso'
                      )
                  )
                  AND events.payload = jsonb_build_object(
                      'fromStatus', events.payload->>'fromStatus',
                      'toStatus', t.status::text
                  )
                  AND EXISTS (
                      SELECT 1
                      FROM ediflow_private.current_account() ticket_actor
                      WHERE ticket_actor.org_id = t.org_id
                        AND ticket_actor.person_id = events.actor_person_id
                        AND 'admin' = ANY(ticket_actor.app_roles)
                        AND ediflow_private.can_access_building(
                            t.org_id, t.building_id, 'admin'
                        )
                  )
            )
        )
        OR
        (
            entity_type = 'ticket'
            AND action = 'commented'
            AND EXISTS (
                SELECT 1
                FROM public.tickets t
                JOIN public.ticket_comments c
                  ON c.org_id = t.org_id
                 AND c.building_id = t.building_id
                 AND c.ticket_id = t.id
                 AND c.unit_id IS NOT DISTINCT FROM t.unit_id
                WHERE t.id = events.entity_id
                  AND t.org_id = events.org_id
                  AND t.building_id = events.building_id
                  AND t.unit_id IS NOT DISTINCT FROM events.unit_id
                  AND c.author_person_id = events.actor_person_id
                  AND events.payload = jsonb_build_object('commentId', c.id)
                  AND EXISTS (
                      SELECT 1
                      FROM ediflow_private.current_account() ticket_actor
                      WHERE ticket_actor.org_id = t.org_id
                        AND ticket_actor.person_id = events.actor_person_id
                        AND (
                            'admin' = ANY(ticket_actor.app_roles)
                            OR (
                                'resident' = ANY(ticket_actor.app_roles)
                                AND (
                                    (
                                        t.unit_id IS NOT NULL
                                        AND (
                                            t.created_by_person_id = ticket_actor.person_id
                                            OR ediflow_private.can_access_unit(
                                                t.org_id,
                                                t.building_id,
                                                t.unit_id,
                                                'resident'
                                            )
                                        )
                                    )
                                    OR
                                    (
                                        t.unit_id IS NULL
                                        AND t.created_by_person_id = ticket_actor.person_id
                                    )
                                )
                            )
                        )
                  )
            )
        )
    )
);

-- =============================================
-- 4. Emisor operativo extendido (CREATE OR REPLACE bajo SET ROLE; dueño,
-- SECURITY DEFINER, search_path fijo y EXECUTE se conservan y se reafirman).
-- Los allowlists anteriores se conservan; ticket·created admite admin, resident y porter;
-- ticket·assigned/status_changed para admin y ticket·commented para admin/resident.
-- =============================================

SET LOCAL ROLE ediflow_operational_audit_writer;

CREATE OR REPLACE FUNCTION ediflow_private.emit_operational_event(
    p_org_id uuid,
    p_building_id uuid,
    p_unit_id uuid,
    p_actor_person_id uuid,
    p_entity_type text,
    p_entity_id uuid,
    p_action text,
    p_payload jsonb,
    p_declared_building_id uuid DEFAULT NULL,
    p_declared_unit_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_actor_id uuid;
    v_actor_org uuid;
    v_roles text[];
    v_resource_org uuid;
    v_resource_building uuid;
    v_resource_unit uuid;
    v_resource_visit uuid;
    v_resource_author uuid;
    v_resource_assigned_to uuid;
    v_resource_status text;
    v_from_status text;
    v_to_status text;
    v_comment_id uuid;
    v_resource_comment_id uuid;
    v_resource_comment_author uuid;
    v_resource_type text;
    v_resource_priority text;
    v_resource_pass uuid;
    v_visitor_name text;
    v_entry_id uuid;
    v_event_id uuid;
    v_payload jsonb;
BEGIN
    -- La identidad se corrobora contra current_account; el actor insertado
    -- es el de la cuenta autenticada, no un actor arbitrario del llamador.
    SELECT a.person_id, a.org_id, a.app_roles
    INTO v_actor_id, v_actor_org, v_roles
    FROM ediflow_private.current_account() a
    WHERE a.org_id = p_org_id
      AND a.person_id = p_actor_person_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Actor de auditoria no autorizado'
        USING ERRCODE = '42501';
    END IF;

    IF p_entity_type IS NULL
       OR p_entity_type NOT IN ('visit', 'qr_pass', 'access', 'delivery', 'ticket')
    THEN
        RAISE EXCEPTION 'Entidad de auditoria no autorizada'
        USING ERRCODE = '42501';
    END IF;

    IF p_action IS NULL
       OR (
           p_entity_type = 'visit'
           AND p_action NOT IN ('created', 'cancelled')
       )
       OR (
           p_entity_type = 'qr_pass'
           AND p_action NOT IN ('created', 'used', 'revoked', 'rejected')
       )
       OR (
           p_entity_type = 'access'
           AND p_action NOT IN ('checked_in', 'checked_out')
       )
       OR (
           p_entity_type = 'delivery'
           AND p_action NOT IN (
               'created',
               'assigned',
               'notified',
               'picked_up'
           )
       )
       OR (
           p_entity_type = 'ticket'
           AND p_action NOT IN ('created', 'assigned', 'status_changed', 'commented')
       )
    THEN
        RAISE EXCEPTION 'Accion de auditoria no autorizada'
        USING ERRCODE = '42501';
    END IF;

    IF p_payload IS NULL
       OR jsonb_typeof(p_payload) <> 'object'
    THEN
        RAISE EXCEPTION 'El payload debe ser un objeto JSON'
        USING ERRCODE = '22023';
    END IF;

    -- Lista blanca de rol y acción. Portería no emite creación de visits ni
    -- revocación de qr_pass; residentes y administración no consumen,
    -- rechazan ni registran accesos.
    IF NOT (
        (
            p_entity_type = 'visit'
            AND p_action IN ('created', 'cancelled')
            AND (
                'admin' = ANY(v_roles)
                OR 'resident' = ANY(v_roles)
            )
        )
        OR
        (
            p_entity_type = 'qr_pass'
            AND p_action IN ('created', 'revoked')
            AND (
                'admin' = ANY(v_roles)
                OR 'resident' = ANY(v_roles)
            )
        )
        OR
        (
            p_entity_type = 'qr_pass'
            AND p_action IN ('used', 'rejected')
            AND 'porter' = ANY(v_roles)
        )
        OR
        (
            p_entity_type = 'access'
            AND p_action IN ('checked_in', 'checked_out')
            AND 'porter' = ANY(v_roles)
        )
        OR
        (
            p_entity_type = 'delivery'
            AND p_action IN (
                'created',
                'assigned',
                'notified',
                'picked_up'
            )
            AND 'porter' = ANY(v_roles)
        )
        OR
        (
            p_entity_type = 'ticket'
            AND p_action = 'created'
            AND (
                'admin' = ANY(v_roles)
                OR 'resident' = ANY(v_roles)
                OR 'porter' = ANY(v_roles)
            )
        )
        OR
        (
            p_entity_type = 'ticket'
            AND p_action = 'assigned'
            AND 'admin' = ANY(v_roles)
        )
        OR
        (
            p_entity_type = 'ticket'
            AND p_action = 'status_changed'
            AND 'admin' = ANY(v_roles)
        )
        OR
        (
            p_entity_type = 'ticket'
            AND p_action = 'commented'
            AND (
                'admin' = ANY(v_roles)
                OR 'resident' = ANY(v_roles)
            )
        )
    ) THEN
        RAISE EXCEPTION 'Actor de auditoria no autorizado'
        USING ERRCODE = '42501';
    END IF;

    v_payload := p_payload;

    IF p_entity_type = 'visit' THEN
        SELECT v.org_id, v.building_id, v.unit_id,
               v.authorized_by_person_id
        INTO v_resource_org, v_resource_building, v_resource_unit,
             v_resource_author
        FROM public.visits v
        WHERE v.id = p_entity_id
          AND v.org_id = v_actor_org;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
            USING ERRCODE = '42501';
        END IF;
    ELSIF p_entity_type = 'qr_pass' THEN
        SELECT q.org_id, q.building_id, q.unit_id, q.visit_id
        INTO v_resource_org, v_resource_building, v_resource_unit,
             v_resource_visit
        FROM public.qr_passes q
        WHERE q.id = p_entity_id
          AND q.org_id = v_actor_org;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
            USING ERRCODE = '42501';
        END IF;

        IF p_action IN ('created', 'revoked') THEN
            SELECT v.authorized_by_person_id
            INTO v_resource_author
            FROM public.visits v
            WHERE v.id = v_resource_visit
              AND v.org_id = v_resource_org
              AND v.building_id = v_resource_building
              AND v.unit_id = v_resource_unit;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                USING ERRCODE = '42501';
            END IF;
        END IF;
    ELSIF p_entity_type = 'delivery' THEN

        -- ED-209: los eventos no contienen codigo, hash,
        -- firma, fotografia ni datos personales de retiro.

        IF p_payload <> '{}'::jsonb
           OR p_declared_building_id IS NOT NULL
           OR p_declared_unit_id IS NOT NULL
        THEN
            RAISE EXCEPTION
                'Payload de entrega no autorizado'
                USING ERRCODE = '22023';
        END IF;

        SELECT
            d.org_id,
            d.building_id,
            d.unit_id

        INTO
            v_resource_org,
            v_resource_building,
            v_resource_unit

        FROM public.deliveries d

        WHERE d.id = p_entity_id
          AND d.org_id = v_actor_org

          AND (
              (
                  p_action = 'created'
                  AND d.status = 'recibido'
              )
              OR
              (
                  p_action = 'assigned'
                  AND d.status = 'recibido'
                  AND d.unit_id IS NOT NULL
              )
              OR
              (
                  p_action = 'notified'
                  AND d.status = 'notificado'
                  AND d.unit_id IS NOT NULL
              )
              OR
              (
                  p_action = 'picked_up'
                  AND d.status = 'retirado'
                  AND d.unit_id IS NOT NULL
              )
          );

        IF NOT FOUND THEN
            RAISE EXCEPTION
                'Recurso o estado de entrega no autorizado'
                USING ERRCODE = '42501';
        END IF;

        v_payload := '{}'::jsonb;

    ELSIF p_entity_type = 'access' THEN
        -- access (T-45): la entidad es la fila de access_events. El scope se
        -- deriva de ella y el payload de sus relaciones; el payload que envía
        -- la app (vacío) nunca es autoridad. checked_in toma la entrada
        -- ('in'); checked_out toma la salida ('out').
        SELECT ae.org_id, ae.building_id, ae.unit_id, ae.pass_id
        INTO v_resource_org, v_resource_building, v_resource_unit,
             v_resource_pass
        FROM public.access_events ae
        WHERE ae.id = p_entity_id
          AND ae.org_id = v_actor_org
          AND (
              (p_action = 'checked_in' AND ae.direction = 'in')
              OR
              (p_action = 'checked_out' AND ae.direction = 'out')
          );

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
            USING ERRCODE = '42501';
        END IF;

        SELECT q.visit_id
        INTO v_resource_visit
        FROM public.qr_passes q
        WHERE q.id = v_resource_pass
          AND q.org_id = v_resource_org
          AND q.building_id = v_resource_building
          AND q.unit_id = v_resource_unit;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
            USING ERRCODE = '42501';
        END IF;

        IF p_action = 'checked_in' THEN
            SELECT v.visitor_name
            INTO v_visitor_name
            FROM public.visits v
            WHERE v.id = v_resource_visit
              AND v.org_id = v_resource_org
              AND v.building_id = v_resource_building
              AND v.unit_id = v_resource_unit;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                USING ERRCODE = '42501';
            END IF;

            v_payload := jsonb_build_object(
                'visitId', v_resource_visit,
                'passId', v_resource_pass,
                'visitorName', v_visitor_name
            );
        ELSE
            -- checked_out: entityId es la salida; entryId es la entrada 'in'
            -- del mismo pase (única por la restricción (pass_id, direction)).
            SELECT ae.id
            INTO v_entry_id
            FROM public.access_events ae
            WHERE ae.pass_id = v_resource_pass
              AND ae.org_id = v_resource_org
              AND ae.building_id = v_resource_building
              AND ae.unit_id = v_resource_unit
              AND ae.direction = 'in';

            IF NOT FOUND THEN
                RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                USING ERRCODE = '42501';
            END IF;

            v_payload := jsonb_build_object(
                'entryId', v_entry_id,
                'visitId', v_resource_visit,
                'passId', v_resource_pass
            );
        END IF;
    ELSIF p_entity_type = 'ticket' THEN
        SELECT t.org_id, t.building_id, t.unit_id,
               t.created_by_person_id, t.type::text, t.priority::text,
               t.assigned_to_person_id, t.status::text
        INTO v_resource_org, v_resource_building, v_resource_unit,
             v_resource_author, v_resource_type, v_resource_priority,
             v_resource_assigned_to, v_resource_status
        FROM public.tickets t
        WHERE t.id = p_entity_id
          AND t.org_id = v_actor_org;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
            USING ERRCODE = '42501';
        END IF;

        IF p_action = 'status_changed' THEN
            IF jsonb_typeof(p_payload->'fromStatus') = 'string' THEN
                v_from_status := p_payload->>'fromStatus';
            END IF;
            IF jsonb_typeof(p_payload->'toStatus') = 'string' THEN
                v_to_status := p_payload->>'toStatus';
            END IF;
        END IF;

        IF p_action = 'commented' THEN
            IF jsonb_typeof(p_payload->'commentId') IS DISTINCT FROM 'string' THEN
                RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                USING ERRCODE = '42501';
            END IF;

            BEGIN
                v_comment_id := (p_payload->>'commentId')::uuid;
            EXCEPTION
                WHEN invalid_text_representation THEN
                    RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                    USING ERRCODE = '42501';
            END;

            SELECT c.id, c.author_person_id
            INTO v_resource_comment_id, v_resource_comment_author
            FROM public.ticket_comments c
            WHERE c.id = v_comment_id
              AND c.org_id = v_resource_org
              AND c.building_id = v_resource_building
              AND c.ticket_id = p_entity_id
              AND c.unit_id IS NOT DISTINCT FROM v_resource_unit;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                USING ERRCODE = '42501';
            END IF;
        END IF;

        v_payload := jsonb_build_object(
            'type', v_resource_type,
            'priority', v_resource_priority
        );
    END IF;

    -- Salvo rejected, el ámbito recibido debe ser exactamente el real.
    IF p_action <> 'rejected'
       AND (
           p_building_id IS DISTINCT FROM v_resource_building
           OR p_unit_id IS DISTINCT FROM v_resource_unit
       )
    THEN
        RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
        USING ERRCODE = '42501';
    END IF;

    IF p_entity_type = 'qr_pass'
       AND p_action IN ('used', 'rejected')
    THEN
        IF p_action = 'used' THEN
            IF NOT ediflow_private.can_access_building(
                v_actor_org, v_resource_building, 'porter'
            ) THEN
                RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                USING ERRCODE = '42501';
            END IF;
        ELSE
            -- Excepción entre edificios: el turno se exige en el edificio
            -- declarado, nunca en el edificio real del pase.
            IF p_declared_building_id IS NULL
               OR NOT ediflow_private.can_access_building(
                   v_actor_org, p_declared_building_id, 'porter'
               )
            THEN
                RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                USING ERRCODE = '42501';
            END IF;

            IF p_declared_unit_id IS NOT NULL
               AND NOT ediflow_private.can_access_unit(
                   v_actor_org,
                   p_declared_building_id,
                   p_declared_unit_id,
                   'porter'
               )
            THEN
                RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                USING ERRCODE = '42501';
            END IF;

            -- Los parámetros, no un payload editable, son la fuente del
            -- ámbito declarado que queda en la bitácora.
            v_payload := p_payload || jsonb_build_object(
                'declaredBuildingId', p_declared_building_id,
                'declaredUnitId', p_declared_unit_id
            );
        END IF;
    ELSIF p_entity_type IN ('access', 'delivery') THEN
        -- RN-16: turno vigente en el edificio del acceso, igual que en
        -- qr_pass: used; register/close ya lo exigieron en la misma tx.
        IF NOT ediflow_private.can_access_building(
            v_actor_org, v_resource_building, 'porter'
        ) THEN
            RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
            USING ERRCODE = '42501';
        END IF;
    ELSIF p_entity_type = 'ticket'
          AND p_action = 'commented'
    THEN
        IF v_resource_comment_id IS NULL
           OR v_resource_comment_author IS DISTINCT FROM v_actor_id
        THEN
            RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
            USING ERRCODE = '42501';
        END IF;

        IF 'resident' = ANY(v_roles)
           AND NOT 'admin' = ANY(v_roles)
        THEN
            IF v_resource_unit IS NOT NULL THEN
                IF v_resource_author IS DISTINCT FROM v_actor_id
                   AND NOT ediflow_private.can_access_unit(
                       v_actor_org,
                       v_resource_building,
                       v_resource_unit,
                       'resident'
                   )
                THEN
                    RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                    USING ERRCODE = '42501';
                END IF;
            ELSIF v_resource_author IS DISTINCT FROM v_actor_id THEN
                RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                USING ERRCODE = '42501';
            END IF;
        END IF;

        v_payload := jsonb_build_object(
            'commentId', v_resource_comment_id
        );
    ELSIF p_entity_type = 'ticket'
          AND p_action = 'assigned'
    THEN
        IF v_resource_assigned_to IS NULL
           OR (p_payload->'assignedToPersonId') IS NULL
           OR jsonb_typeof(p_payload->'assignedToPersonId') <> 'string'
        THEN
            RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
            USING ERRCODE = '42501';
        END IF;

        BEGIN
            IF (p_payload->>'assignedToPersonId')::uuid
               IS DISTINCT FROM v_resource_assigned_to
            THEN
                RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                USING ERRCODE = '42501';
            END IF;
        EXCEPTION
            WHEN invalid_text_representation THEN
                RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                USING ERRCODE = '42501';
        END;

        IF NOT ediflow_private.can_access_building(
            v_actor_org, v_resource_building, 'admin'
        ) THEN
            RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
            USING ERRCODE = '42501';
        END IF;

        v_payload := jsonb_build_object(
            'assignedToPersonId', v_resource_assigned_to
        );
    ELSIF p_entity_type = 'ticket'
          AND p_action = 'status_changed'
    THEN
        IF v_from_status IS NULL
           OR v_from_status NOT IN ('abierto', 'en_curso', 'resuelto')
           OR v_to_status IS NULL
           OR v_to_status IS DISTINCT FROM v_resource_status
           OR v_from_status IS NOT DISTINCT FROM v_resource_status
           -- RN-27: el par completo debe ser una transicion aprobada.
           OR NOT (
               (
                   v_from_status = 'abierto'
                   AND v_to_status IN ('en_curso', 'resuelto')
               )
               OR (
                   v_from_status = 'en_curso'
                   AND v_to_status = 'resuelto'
               )
               OR (
                   v_from_status = 'resuelto'
                   AND v_to_status = 'en_curso'
               )
           )
        THEN
            RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
            USING ERRCODE = '42501';
        END IF;

        IF NOT ediflow_private.can_access_building(
            v_actor_org, v_resource_building, 'admin'
        ) THEN
            RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
            USING ERRCODE = '42501';
        END IF;

        v_payload := jsonb_build_object(
            'fromStatus', v_from_status,
            'toStatus', v_resource_status
        );
    ELSIF p_entity_type = 'ticket'
          AND p_action = 'created'
    THEN
        IF 'admin' = ANY(v_roles) THEN
            IF NOT ediflow_private.can_access_building(
                v_actor_org, v_resource_building, 'admin'
            ) THEN
                RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                USING ERRCODE = '42501';
            END IF;
        ELSIF 'resident' = ANY(v_roles) THEN
            IF v_resource_author IS DISTINCT FROM v_actor_id THEN
                RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                USING ERRCODE = '42501';
            END IF;

            IF v_resource_unit IS NOT NULL THEN
                IF NOT ediflow_private.can_access_unit(
                    v_actor_org,
                    v_resource_building,
                    v_resource_unit,
                    'resident'
                ) THEN
                    RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                    USING ERRCODE = '42501';
                END IF;
            ELSIF NOT ediflow_private.can_access_building(
                v_actor_org, v_resource_building, 'resident'
            ) THEN
                RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                USING ERRCODE = '42501';
            END IF;
        ELSIF 'porter' = ANY(v_roles) THEN
            IF v_resource_author IS DISTINCT FROM v_actor_id THEN
                RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                USING ERRCODE = '42501';
            END IF;

            IF v_resource_unit IS NOT NULL THEN
                IF NOT ediflow_private.can_access_unit(
                    v_actor_org,
                    v_resource_building,
                    v_resource_unit,
                    'porter'
                ) THEN
                    RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                    USING ERRCODE = '42501';
                END IF;
            ELSIF NOT ediflow_private.can_access_building(
                v_actor_org, v_resource_building, 'porter'
            ) THEN
                RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
                USING ERRCODE = '42501';
            END IF;
        END IF;
    ELSIF 'resident' = ANY(v_roles)
          AND NOT 'admin' = ANY(v_roles)
    THEN
        IF v_resource_author IS DISTINCT FROM v_actor_id
           OR NOT ediflow_private.can_access_unit(
               v_actor_org, v_resource_building, v_resource_unit, 'resident'
           )
        THEN
            RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
            USING ERRCODE = '42501';
        END IF;
    END IF;

    v_event_id := pg_catalog.gen_random_uuid();

    INSERT INTO public.events (
        id, org_id, building_id, unit_id, actor_person_id, actor_kind,
        entity_type, entity_id, action, payload
    )
    VALUES (
        v_event_id,
        v_resource_org,
        v_resource_building,
        v_resource_unit,
        v_actor_id,
        'user',
        p_entity_type,
        p_entity_id,
        p_action,
        v_payload
    );

    RETURN v_event_id;
END;
$$;

REVOKE ALL ON FUNCTION
    ediflow_private.emit_operational_event(
        uuid, uuid, uuid, uuid, text, uuid, text, jsonb, uuid, uuid
    )
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    ediflow_private.emit_operational_event(
        uuid, uuid, uuid, uuid, text, uuid, text, jsonb, uuid, uuid
    )
TO ediflow_app;

RESET ROLE;

-- El rol operativo no conserva CREATE sobre el esquema privado.
REVOKE CREATE ON SCHEMA ediflow_private
FROM ediflow_operational_audit_writer;

COMMIT;

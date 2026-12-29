BEGIN;

-- =============================================
-- ED-116 / T-45 / R-ACC-11, R-ACC-12 (spec §5 P1-7 y §7-9 · plan §11.2/§11.3 ·
-- tasks §11.2): auditoría operativa `access` solo con checked_in/checked_out.
--
-- Extiende el emisor operativo de T-03 (ediflow_private.emit_operational_event)
-- y su policy de INSERT. No crea roles, tablas ni columnas (schema.prisma
-- intacto), no implementa endpoints (T-46/T-47) y no crea `access: rejected`
-- (spec §7-9). La app sigue sin INSERT directo en events.
--
-- Derivación (plan §11.3): la app emite con payload vacío; el emisor deriva
-- scope y payload desde access_events → qr_passes → visits:
--   checked_in  → entityId = entrada ('in')  → {visitId, passId, visitorName}
--   checked_out → entityId = salida  ('out') → {entryId, visitId, passId}
-- Actor/org/building/unit salen de current_account() y de las relaciones;
-- nada de eso se acepta como autoridad del payload.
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
-- 2. GRANTs de columnas mínimos para derivar scope/payload de access.
-- visits gana solo visitor_name (payload de checked_in); access_events solo
-- lo que leen el emisor y su policy. Sin staff_id/occurred_at/closed_at.
-- =============================================

GRANT SELECT (visitor_name)
ON public.visits
TO ediflow_operational_audit_writer;

GRANT SELECT (id, org_id, building_id, unit_id, pass_id, direction)
ON public.access_events
TO ediflow_operational_audit_writer;

-- =============================================
-- 3. Policy SELECT de access_events para el emisor operativo: mismo patrón de
-- organización autenticada que visits/qr_passes en T-03. RLS está ENABLE y
-- FORCE en access_events (migración inicial), así que sin esta policy el
-- emisor no vería ninguna fila.
-- =============================================

CREATE POLICY audit_writer_operational_access_events_select
ON public.access_events
FOR SELECT
TO ediflow_operational_audit_writer
USING (
    EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = access_events.org_id
    )
);

-- =============================================
-- 4. Policy INSERT de events extendida a access (DROP + CREATE, patrón T-13).
-- Las ramas visit/qr_pass quedan idénticas; solo se añaden los disjuntos de
-- access. La fila debe ser una fila real de access_events con el scope exacto
-- y la dirección que corresponde a la acción (checked_in ↔ 'in',
-- checked_out ↔ 'out'), y el actor debe ser la persona de current_account()
-- con rol porter.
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
    )
);

-- =============================================
-- 5. Emisor operativo extendido (CREATE OR REPLACE bajo SET ROLE; dueño,
-- SECURITY DEFINER, search_path fijo y EXECUTE se conservan y se reafirman).
-- Allowlist de access: solo checked_in/checked_out para rol porter; nunca
-- rejected (spec §7-9).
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
       OR p_entity_type NOT IN ('visit', 'qr_pass', 'access')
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

    -- Lista blanca de rol y acción. Portería no emite creación ni
    -- revocación; residentes y administración no consumen, rechazan ni
    -- registran accesos.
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
    ELSE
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
    ELSIF p_entity_type = 'access' THEN
        -- RN-16: turno vigente en el edificio del acceso, igual que en
        -- qr_pass: used; register/close ya lo exigieron en la misma tx.
        IF NOT ediflow_private.can_access_building(
            v_actor_org, v_resource_building, 'porter'
        ) THEN
            RAISE EXCEPTION 'Recurso o ambito de auditoria no autorizado'
            USING ERRCODE = '42501';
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

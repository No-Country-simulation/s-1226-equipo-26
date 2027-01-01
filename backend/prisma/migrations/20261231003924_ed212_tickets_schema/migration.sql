DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.tickets) THEN
    RAISE EXCEPTION 'tickets debe estar vacía antes de migrar ticket_status';
  END IF;
END;
$$;

BEGIN;

ALTER TABLE public.tickets
    ALTER COLUMN status DROP DEFAULT;

ALTER TYPE public.ticket_status RENAME TO ticket_status_old;

CREATE TYPE public.ticket_status AS ENUM ('abierto', 'en_curso', 'resuelto');

ALTER TABLE public.tickets
    ALTER COLUMN status TYPE public.ticket_status
    USING status::text::public.ticket_status;

ALTER TABLE public.tickets
    ALTER COLUMN status SET DEFAULT 'abierto';

DROP TYPE public.ticket_status_old;

ALTER TABLE public.tickets
    DROP COLUMN closed_at;

ALTER TABLE public.tickets
    ALTER COLUMN unit_id DROP NOT NULL;

ALTER TABLE public.tickets
    ADD CONSTRAINT tickets_org_id_building_id_fkey
    FOREIGN KEY (org_id, building_id)
    REFERENCES public.buildings (org_id, id)
    ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE UNIQUE INDEX "tickets_org_id_building_id_id_key"
    ON public.tickets ("org_id", "building_id", "id");

ALTER TABLE public.ticket_comments
    ALTER COLUMN unit_id DROP NOT NULL;

ALTER TABLE public.ticket_comments
    DROP CONSTRAINT ticket_comments_org_id_building_id_unit_id_ticket_id_fkey;

ALTER TABLE public.ticket_comments
    ADD CONSTRAINT ticket_comments_org_id_building_id_ticket_id_fkey
    FOREIGN KEY (org_id, building_id, ticket_id)
    REFERENCES public.tickets (org_id, building_id, id)
    ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE FUNCTION public.prevent_ticket_comment_unit_mismatch()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.tickets t
    WHERE t.org_id = NEW.org_id
      AND t.building_id = NEW.building_id
      AND t.id = NEW.ticket_id
      AND NEW.unit_id IS DISTINCT FROM t.unit_id
  ) THEN
    RAISE EXCEPTION 'unit_id del comentario no coincide con el ticket padre';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ticket_comments_unit_coherence
  BEFORE INSERT ON public.ticket_comments
  FOR EACH ROW EXECUTE FUNCTION public.prevent_ticket_comment_unit_mismatch();

DROP POLICY app_tickets_select ON public.tickets;

CREATE POLICY app_tickets_select
ON public.tickets
FOR SELECT
TO ediflow_app
USING (
    ediflow_private.has_org_role(
        org_id,
        'admin'
    )
    OR ediflow_private.can_access_unit(
        org_id,
        building_id,
        unit_id,
        'resident'
    )
    OR (
        ediflow_private.has_org_role(
            org_id,
            'resident'
        )
        AND EXISTS (
            SELECT 1
            FROM ediflow_private.current_account() a
            WHERE a.org_id = tickets.org_id
              AND a.person_id = tickets.created_by_person_id
        )
    )
);

GRANT INSERT (
    id,
    org_id,
    building_id,
    unit_id,
    created_by_person_id,
    type,
    priority,
    status,
    title,
    description,
    created_at,
    updated_at,
    sla_due_at
)
ON TABLE public.tickets
TO ediflow_app;

CREATE POLICY app_tickets_insert
ON public.tickets
FOR INSERT
TO ediflow_app
WITH CHECK (
    status = 'abierto'
    AND assigned_to_person_id IS NULL
    AND resolved_at IS NULL
    AND EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = tickets.org_id
          AND a.person_id = tickets.created_by_person_id
    )
    AND EXISTS (
        SELECT 1
        FROM public.buildings b
        WHERE b.org_id = tickets.org_id
          AND b.id = tickets.building_id
          AND b.is_active = true
    )
    AND (
        (
            unit_id IS NOT NULL
            AND (
                ediflow_private.can_access_unit(
                    org_id,
                    building_id,
                    unit_id,
                    'porter'
                )
                OR ediflow_private.can_access_unit(
                    org_id,
                    building_id,
                    unit_id,
                    'resident'
                )
                OR ediflow_private.can_access_building(
                    org_id,
                    building_id,
                    'admin'
                )
            )
        )
        OR (
            unit_id IS NULL
            AND (
                ediflow_private.can_access_building(
                    org_id,
                    building_id,
                    'resident'
                )
                OR ediflow_private.can_access_building(
                    org_id,
                    building_id,
                    'porter'
                )
                OR ediflow_private.can_access_building(
                    org_id,
                    building_id,
                    'admin'
                )
            )
        )
    )
);

GRANT UPDATE (
    status,
    assigned_to_person_id,
    resolved_at,
    sla_due_at,
    updated_at
)
ON TABLE public.tickets
TO ediflow_app;

CREATE POLICY app_tickets_update
ON public.tickets
FOR UPDATE
TO ediflow_app
USING (
    ediflow_private.has_org_role(
        org_id,
        'admin'
    )
)
WITH CHECK (
    ediflow_private.has_org_role(
        org_id,
        'admin'
    )
);

CREATE FUNCTION ediflow_private.enforce_ticket_app_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
BEGIN
    IF current_user <> 'ediflow_app' THEN
        RAISE EXCEPTION 'Rol no autorizado para actualizar tickets'
            USING ERRCODE = '42501';
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status
       AND NOT (
           (
               OLD.status = 'abierto'
               AND NEW.status IN ('en_curso', 'resuelto')
           )
           OR (
               OLD.status = 'en_curso'
               AND NEW.status = 'resuelto'
           )
           OR (
               OLD.status = 'resuelto'
               AND NEW.status = 'en_curso'
           )
       )
    THEN
        RAISE EXCEPTION 'Transicion de ticket no autorizada'
            USING ERRCODE = '42501';
    END IF;

    IF NEW.status = 'resuelto' AND NEW.resolved_at IS NULL THEN
        RAISE EXCEPTION 'Ticket resuelto requiere resolved_at'
            USING ERRCODE = '42501';
    END IF;

    IF NEW.status <> 'resuelto' AND NEW.resolved_at IS NOT NULL THEN
        RAISE EXCEPTION 'Ticket no resuelto requiere resolved_at NULL'
            USING ERRCODE = '42501';
    END IF;

    IF OLD.assigned_to_person_id IS NOT NULL
       AND NEW.assigned_to_person_id IS NULL
    THEN
        RAISE EXCEPTION 'Desasignacion de ticket no permitida'
            USING ERRCODE = '42501';
    END IF;

    IF NEW.assigned_to_person_id IS NOT NULL
       AND NEW.assigned_to_person_id IS DISTINCT FROM OLD.assigned_to_person_id
       AND NOT EXISTS (
           SELECT 1
           FROM public.staff s
           JOIN public.people p
             ON p.org_id = s.org_id AND p.id = s.person_id
           WHERE s.org_id = NEW.org_id
             AND s.building_id = NEW.building_id
             AND s.person_id = NEW.assigned_to_person_id
             AND s.is_active = true
             AND p.is_active = true
       )
    THEN
        RAISE EXCEPTION 'Responsable de ticket no valido'
            USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER tickets_app_update_guard
    BEFORE UPDATE ON public.tickets
    FOR EACH ROW
    EXECUTE FUNCTION ediflow_private.enforce_ticket_app_update();

GRANT INSERT (
    id,
    org_id,
    building_id,
    unit_id,
    ticket_id,
    author_person_id,
    content,
    created_at
)
ON TABLE public.ticket_comments
TO ediflow_app;

CREATE POLICY app_ticket_comments_insert
ON public.ticket_comments
FOR INSERT
TO ediflow_app
WITH CHECK (
    (
        ediflow_private.has_org_role(
            ticket_comments.org_id,
            'resident'
        )
        OR ediflow_private.has_org_role(
            ticket_comments.org_id,
            'admin'
        )
    )
    AND EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = ticket_comments.org_id
          AND a.person_id = ticket_comments.author_person_id
    )
    AND EXISTS (
        SELECT 1
        FROM public.tickets t
        WHERE t.org_id = ticket_comments.org_id
          AND t.building_id = ticket_comments.building_id
          AND t.id = ticket_comments.ticket_id
    )
);

DROP POLICY app_ticket_comments_select ON public.ticket_comments;

CREATE POLICY app_ticket_comments_select
ON public.ticket_comments
FOR SELECT
TO ediflow_app
USING (
    EXISTS (
        SELECT 1
        FROM public.tickets t
        WHERE t.org_id = ticket_comments.org_id
          AND t.building_id = ticket_comments.building_id
          AND t.id = ticket_comments.ticket_id
    )
);

COMMIT;

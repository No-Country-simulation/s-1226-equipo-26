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

COMMIT;

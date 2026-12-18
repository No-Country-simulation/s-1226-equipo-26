
BEGIN;

-- =============================================
-- ED-113: TICKETS, COMENTARIOS Y ADJUNTOS
-- =============================================

-- 1. Permisos de lectura de la aplicacion.

GRANT SELECT ON TABLE
    public.tickets,
    public.ticket_comments,
    public.attachments
TO ediflow_app;


-- =============================================
-- 2. POLITICA RLS PARA TICKETS
-- =============================================

CREATE POLICY app_tickets_select
ON public.tickets
FOR SELECT
TO ediflow_app
USING (
    -- Administrador: todos los tickets
    -- de su organizacion.

    ediflow_private.has_org_role(
        org_id,
        'admin'
    )

    OR

    -- Residente: tickets de sus unidades.

    ediflow_private.can_access_unit(
        org_id,
        building_id,
        unit_id,
        'resident'
    )
);


-- =============================================
-- 3. POLITICA RLS PARA TICKET COMMENTS
-- =============================================

CREATE POLICY app_ticket_comments_select
ON public.ticket_comments
FOR SELECT
TO ediflow_app
USING (
    -- El comentario debe pertenecer
    -- a un ticket visible para el usuario.

    EXISTS (
        SELECT 1
        FROM public.tickets t

        WHERE t.id = ticket_comments.ticket_id

          AND t.org_id =
              ticket_comments.org_id

          AND t.building_id =
              ticket_comments.building_id

          AND t.unit_id =
              ticket_comments.unit_id
    )
);


-- =============================================
-- 4. POLITICA RLS PARA ATTACHMENTS
-- =============================================

CREATE POLICY app_attachments_select
ON public.attachments
FOR SELECT
TO ediflow_app
USING (

    -- =========================================
    -- ADJUNTOS VINCULADOS A TICKETS
    -- =========================================

    (
        ticket_id IS NOT NULL

        AND delivery_id IS NULL

        AND EXISTS (
            SELECT 1
            FROM public.tickets t

            WHERE t.id = attachments.ticket_id

              AND t.org_id =
                  attachments.org_id

              AND t.building_id =
                  attachments.building_id

              AND t.unit_id =
                  attachments.unit_id
        )

        AND (
            ediflow_private.has_org_role(
                org_id,
                'admin'
            )

            OR

            ediflow_private.can_access_unit(
                org_id,
                building_id,
                unit_id,
                'resident'
            )
        )
    )

    OR

    -- =========================================
    -- ADJUNTOS VINCULADOS A ENTREGAS
    -- =========================================

    (
        delivery_id IS NOT NULL

        AND ticket_id IS NULL

        AND EXISTS (
            SELECT 1
            FROM public.deliveries d

            WHERE d.id = attachments.delivery_id

              AND d.org_id =
                  attachments.org_id

              AND d.building_id =
                  attachments.building_id

              AND d.unit_id =
                  attachments.unit_id
        )

        AND (
            ediflow_private.has_org_role(
                org_id,
                'admin'
            )

            OR

            ediflow_private.can_access_building(
                org_id,
                building_id,
                'porter'
            )
        )
    )
);

COMMIT;

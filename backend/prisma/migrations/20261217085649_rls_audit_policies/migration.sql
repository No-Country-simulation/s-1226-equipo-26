
BEGIN;

-- =============================================
-- ED-113: POLITICAS RLS DE AUDITORIA
-- =============================================

-- 1. Permisos de lectura de la aplicacion.

GRANT SELECT ON public.events
TO ediflow_app;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE
ON public.events
FROM ediflow_app;


-- =============================================
-- 2. POLITICA DE LECTURA ADMINISTRATIVA
-- =============================================

CREATE POLICY app_events_select
ON public.events
FOR SELECT
TO ediflow_app
USING (
    ediflow_private.has_org_role(
        org_id,
        'admin'
    )
);


-- =============================================
-- 3. PERMISOS MINIMOS DEL ROL INTERNO
-- =============================================

-- No concedemos acceso al payload.

GRANT SELECT (
    id,
    org_id,
    building_id,
    unit_id,
    entity_type,
    entity_id,
    action,
    occurred_at
)
ON public.events
TO ediflow_rls_reader;


-- =============================================
-- 4. POLITICA INTERNA DE LECTURA
-- =============================================

CREATE POLICY rls_reader_events
ON public.events
FOR SELECT
TO ediflow_rls_reader
USING (
    building_id IS NOT NULL

    AND (
        (
            entity_type = 'access'

            AND action IN (
                'checked_in',
                'checked_out'
            )
        )

        OR

        (
            entity_type = 'delivery'

            AND action IN (
                'created',
                'notified',
                'picked_up'
            )
        )
    )
);


-- =============================================
-- 5. PREPARAR PROPIETARIO DE LA FUNCION
-- =============================================

GRANT CREATE ON SCHEMA ediflow_private
TO ediflow_rls_reader;

SET LOCAL ROLE ediflow_rls_reader;


-- =============================================
-- 6. FUNCION DE EVENTOS OPERATIVOS
-- =============================================

CREATE FUNCTION
    ediflow_private.list_porter_events()

RETURNS TABLE (
    id uuid,
    org_id uuid,
    building_id uuid,
    unit_id uuid,
    entity_type text,
    entity_id uuid,
    action text,
    occurred_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$

    SELECT
        e.id,
        e.org_id,
        e.building_id,
        e.unit_id,
        e.entity_type,
        e.entity_id,
        e.action,
        e.occurred_at

    FROM public.events e

    WHERE e.building_id IS NOT NULL

      AND ediflow_private.can_access_building(
          e.org_id,
          e.building_id,
          'porter'
      )

      AND (
          (
              e.entity_type = 'access'

              AND e.action IN (
                  'checked_in',
                  'checked_out'
              )
          )

          OR

          (
              e.entity_type = 'delivery'

              AND e.action IN (
                  'created',
                  'notified',
                  'picked_up'
              )
          )
      );

$$;


-- =============================================
-- 7. PROTEGER LA EJECUCION
-- =============================================

REVOKE ALL
ON FUNCTION
    ediflow_private.list_porter_events()
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE
ON FUNCTION
    ediflow_private.list_porter_events()
TO ediflow_app;

RESET ROLE;

REVOKE CREATE ON SCHEMA ediflow_private
FROM ediflow_rls_reader;


-- =============================================
-- 8. CONSERVAR AUDITORIA APPEND-ONLY
-- =============================================

REVOKE UPDATE, DELETE, TRUNCATE
ON public.events
FROM
    PUBLIC,
    anon,
    authenticated,
    service_role,
    ediflow_app,
    ediflow_rls_reader;

COMMIT;

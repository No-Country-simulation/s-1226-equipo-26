BEGIN;

-- =============================================
-- ED-116 / T-44 / R-ACC-11, R-ACC-12 (plan §11.2/§11.3, tasks §11.2)
-- Writer controlado de accesos y transiciones de visita.
--
-- No crea tablas ni columnas (schema.prisma intacto); no implementa la
-- auditoría access (T-45) ni endpoints (T-46/T-47).
-- =============================================

-- =============================================
-- 1. ROL ediflow_access_writer
-- Mismo patrón de T-05: NOLOGIN/NOINHERIT/NOBYPASSRLS, sin membresías, y solo
-- el usuario de migración puede asumirlo. El rol es global al cluster: la
-- creación tolera que otra base desechable concurrente ya lo haya creado.
-- =============================================

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles
        WHERE rolname = 'ediflow_access_writer'
    ) THEN
        BEGIN
            CREATE ROLE ediflow_access_writer
            WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
                 NOINHERIT NOREPLICATION NOBYPASSRLS;
        EXCEPTION WHEN duplicate_object THEN
            NULL;
        END;
    END IF;

    IF EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles
        WHERE rolname = 'ediflow_access_writer'
          AND (
              rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole
              OR rolinherit OR rolreplication OR rolbypassrls
          )
    ) THEN
        RAISE EXCEPTION
            'ediflow_access_writer tiene privilegios incorrectos';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_auth_members m
        JOIN pg_catalog.pg_roles r ON r.oid = m.member
        WHERE r.rolname = 'ediflow_access_writer'
    ) THEN
        RAISE EXCEPTION
            'ediflow_access_writer tiene membresias no permitidas';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_auth_members m
        JOIN pg_catalog.pg_roles r ON r.oid = m.member
        WHERE m.roleid = (
            SELECT oid FROM pg_catalog.pg_roles
            WHERE rolname = 'ediflow_access_writer'
        )
          AND r.rolname <> CURRENT_USER
    ) THEN
        RAISE EXCEPTION
            'ediflow_access_writer solo puede ser asumido por el usuario de migracion';
    END IF;

    IF pg_catalog.pg_has_role(
        'ediflow_app', 'ediflow_access_writer', 'MEMBER'
    ) OR pg_catalog.pg_has_role(
        'ediflow_app', 'ediflow_access_writer', 'SET'
    ) THEN
        RAISE EXCEPTION
            'ediflow_app no debe poder asumir el rol de accesos';
    END IF;
END;
$$;

GRANT USAGE ON SCHEMA public, ediflow_private
TO ediflow_access_writer;

-- Temporal: permite crear las funciones bajo SET ROLE; se revoca al final.
GRANT CREATE ON SCHEMA ediflow_private
TO ediflow_access_writer;

-- Solo el usuario de migración puede hacer SET ROLE sobre el writer.
GRANT ediflow_access_writer TO CURRENT_USER
WITH SET TRUE, INHERIT FALSE;

-- =============================================
-- 2. EXECUTE de identidad, ámbito, día local y lock compartido.
-- current_account/can_access_building/local_* son owned by ediflow_rls_reader
-- (los de día son SECURITY INVOKER: las policies del writer los invocan como
-- writer, así que necesitan EXECUTE directo). lock_qr_visit es owned by el
-- usuario de migración.
-- =============================================

SET LOCAL ROLE ediflow_rls_reader;

GRANT EXECUTE ON FUNCTION
    ediflow_private.current_account()
TO ediflow_access_writer;

GRANT EXECUTE ON FUNCTION
    ediflow_private.can_access_building(uuid, uuid, text)
TO ediflow_access_writer;

GRANT EXECUTE ON FUNCTION
    ediflow_private.local_timezone()
TO ediflow_access_writer;

GRANT EXECUTE ON FUNCTION
    ediflow_private.local_today(timestamptz)
TO ediflow_access_writer;

GRANT EXECUTE ON FUNCTION
    ediflow_private.local_day_range(timestamptz)
TO ediflow_access_writer;

RESET ROLE;

GRANT EXECUTE ON FUNCTION
    ediflow_private.lock_qr_visit(uuid, uuid)
TO ediflow_access_writer;

-- =============================================
-- 3. GRANTs de columnas mínimos del writer.
-- Solo lo que sus funciones controladas y policies necesitan. UPDATE de
-- visits solo por columna (status); UPDATE de access_events solo por columna
-- (closed_at), nunca a nivel tabla. Sin DELETE en ninguna tabla.
-- =============================================

GRANT SELECT (id, org_id, building_id, unit_id, status, valid_from, valid_to)
ON public.visits
TO ediflow_access_writer;

GRANT UPDATE (status)
ON public.visits
TO ediflow_access_writer;

GRANT SELECT (id, org_id, building_id, unit_id, visit_id, status,
              valid_from, valid_to, used_at, used_by_staff_id)
ON public.qr_passes
TO ediflow_access_writer;

GRANT SELECT (id, org_id, building_id, unit_id, pass_id, staff_id,
              direction, occurred_at, closed_at)
ON public.access_events
TO ediflow_access_writer;

GRANT INSERT (id, org_id, building_id, unit_id, pass_id, staff_id,
              direction, occurred_at)
ON public.access_events
TO ediflow_access_writer;

GRANT UPDATE (closed_at)
ON public.access_events
TO ediflow_access_writer;

GRANT SELECT (id, org_id, building_id, person_id, is_active)
ON public.staff
TO ediflow_access_writer;

-- =============================================
-- 4. Políticas RLS propias del writer.
-- Actor/org siempre desde current_account(); nunca desde parámetros.
-- =============================================

-- visits SELECT: día local vigente (incluida programada) o en_curso.
-- lock_qr_visit es SECURITY INVOKER: dentro de las funciones del writer la
-- visita debe ser visible bajo el RLS del writer, también para el cierre
-- tardío de una visita en_curso fuera de día.
-- La última rama existe porque PostgreSQL evalúa el qual SELECT también sobre
-- la fila NUEVA de un UPDATE: sin ella, el cierre tardío (fila finalizada fuera
-- de día) fallaría con 42501 aunque la policy UPDATE lo permitiera. La marca NO
-- es secreto ni autorización: cualquier sesión puede settar
-- request.access_closing y el valor persiste entre transacciones. Por eso AMBAS
-- funciones la sanean a 'off' con SET LOCAL al entrar (antes de cualquier
-- lectura bajo RLS), de modo que el valor previo de la sesión del llamador no
-- influye en ellas; solo close_access_entry la reactiva a 'on' en el punto
-- interno donde la fila nueva del UPDATE debe seguir visible. Fuera de las
-- funciones la rama solo afecta lecturas con current_user = writer, alcanzables
-- por estas funciones (la app no puede SET ROLE writer) o por el usuario de
-- migración (BYPASSRLS). El ámbito (org) se exige siempre.
CREATE POLICY access_writer_visits_select
ON public.visits
FOR SELECT
TO ediflow_access_writer
USING (
    EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = visits.org_id
    )
    AND (
        status = 'en_curso'
        OR (
            valid_from < upper(ediflow_private.local_day_range())
            AND valid_to > lower(ediflow_private.local_day_range())
        )
        OR pg_catalog.current_setting('request.access_closing', true) = 'on'
    )
);

-- visits UPDATE: mismo dominio de lectura sobre la fila vieja; la fila nueva
-- solo puede quedar en_curso o finalizada. El gate fino de transiciones lo
-- pone el trigger (abajo): la policy es necesaria pero no lo saltea.
CREATE POLICY access_writer_visits_update
ON public.visits
FOR UPDATE
TO ediflow_access_writer
USING (
    EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = visits.org_id
    )
    AND (
        status = 'en_curso'
        OR (
            valid_from < upper(ediflow_private.local_day_range())
            AND valid_to > lower(ediflow_private.local_day_range())
        )
    )
)
WITH CHECK (
    EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = visits.org_id
    )
    AND status IN ('en_curso', 'finalizada')
);

-- qr_passes SELECT: día vigente o pase de una visita en_curso (derivación
-- entrada → pase → visita del cierre tardío).
CREATE POLICY access_writer_qr_passes_select
ON public.qr_passes
FOR SELECT
TO ediflow_access_writer
USING (
    EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = qr_passes.org_id
    )
    AND (
        (
            valid_from < upper(ediflow_private.local_day_range())
            AND valid_to > lower(ediflow_private.local_day_range())
        )
        OR EXISTS (
            SELECT 1
            FROM public.visits v
            WHERE v.id = qr_passes.visit_id
              AND v.org_id = qr_passes.org_id
              AND v.building_id = qr_passes.building_id
              AND v.unit_id = qr_passes.unit_id
              AND v.status = 'en_curso'
        )
    )
);

-- staff SELECT: solo el staff propio del actor (derivación del staff actual).
CREATE POLICY access_writer_staff_select
ON public.staff
FOR SELECT
TO ediflow_access_writer
USING (
    EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = staff.org_id
          AND a.person_id = staff.person_id
    )
);

-- access_events SELECT: solo la propia org (mismo patrón ED-115 de
-- qr_writer_qr_passes_select). PostgreSQL evalúa el qual SELECT también sobre
-- la fila NUEVA de un UPDATE y sobre las filas de RETURNING: exigir aquí
-- closed_at IS NULL haría fallar el cierre controlado con 42501 aunque la
-- policy UPDATE lo permitiera. Las restricciones de estado viven en las
-- policies INSERT/UPDATE de abajo; el rechazo genérico de IDs inexistente,
-- ajeno, out o cerrado lo fija el predicado id + org + direction='in' +
-- closed_at IS NULL de close_access_entry (lectura y UPDATE), no esta policy.
CREATE POLICY access_writer_access_events_select
ON public.access_events
FOR SELECT
TO ediflow_access_writer
USING (
    EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = access_events.org_id
    )
);

-- access_events INSERT: filas derivadas de un pase y un staff reales del
-- scope, siempre con closed_at NULL (el cierre es UPDATE, no INSERT).
CREATE POLICY access_writer_access_events_insert
ON public.access_events
FOR INSERT
TO ediflow_access_writer
WITH CHECK (
    EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = access_events.org_id
    )
    AND direction IN ('in', 'out')
    AND closed_at IS NULL
    AND EXISTS (
        SELECT 1
        FROM public.qr_passes q
        WHERE q.id = access_events.pass_id
          AND q.org_id = access_events.org_id
          AND q.building_id = access_events.building_id
          AND q.unit_id = access_events.unit_id
    )
    AND EXISTS (
        SELECT 1
        FROM public.staff st
        WHERE st.id = access_events.staff_id
          AND st.org_id = access_events.org_id
          AND st.building_id = access_events.building_id
          AND st.is_active = true
    )
);

-- access_events UPDATE: solo el cierre controlado de una entrada abierta.
CREATE POLICY access_writer_access_events_update
ON public.access_events
FOR UPDATE
TO ediflow_access_writer
USING (
    EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = access_events.org_id
    )
    AND direction = 'in'
    AND closed_at IS NULL
)
WITH CHECK (
    EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = access_events.org_id
    )
    AND direction = 'in'
    AND closed_at IS NOT NULL
    AND closed_at >= occurred_at
);

-- =============================================
-- 5. Guard de actualización de visits: gate explícito por rol.
--
-- - ediflow_app: comportamiento ED-115/T-20 INtacto (transiciones
--   programada→programada/cancelada, details_changed, edición con pases y
--   guard de cancelación con pase usado), con los mismos mensajes y códigos.
-- - ediflow_access_writer: únicamente programada→en_curso y
--   en_curso→finalizada, sin editar datos de la visita.
-- - Cualquier otro current_user (postgres/seed incluido): 42501.
--
-- Ambos roles toman la misma clave de lock_qr_visit que emisión, consumo,
-- cancelación y las funciones de acceso.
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

    -- Default deny: solo la app y el writer de accesos actualizan visits por
    -- este camino. Cualquier otro rol (postgres/seed incluido) se rechaza.

    IF current_user <> 'ediflow_app'
       AND current_user <> 'ediflow_access_writer' THEN
        RAISE EXCEPTION
            'Rol no autorizado para actualizar visitas'
        USING ERRCODE = '42501';
    END IF;

    -- Misma clave de bloqueo que emisión, consumo, cancelación y accesos.

    PERFORM ediflow_private.lock_qr_visit(OLD.org_id, OLD.id);

    IF current_user = 'ediflow_access_writer' THEN

        -- Gate del writer: solo las dos transiciones de acceso y sin editar
        -- datos de la visita (plan §11.2).

        IF NOT (
            (OLD.status = 'programada' AND NEW.status = 'en_curso')
            OR
            (OLD.status = 'en_curso' AND NEW.status = 'finalizada')
        ) THEN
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

        IF details_changed THEN
            RAISE EXCEPTION
                'No se permite editar datos en la transicion de acceso'
            USING ERRCODE = '42501';
        END IF;

        RETURN NEW;
    END IF;

    -- Rama de la app: comportamiento ED-115/T-20 intacto.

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

-- =============================================
-- 6. Función controlada de entrada (R-ACC-11).
-- SECURITY DEFINER owned by el writer: quien la ejecuta es ediflow_app, pero
-- dentro current_user es el writer y aplican sus GRANT/RLS. Deriva actor, org,
-- scope, staff y tiempos en SQL desde current_account() y las relaciones;
-- revalida bajo el lock compartido lock_qr_visit. El staff de la entrada es el
-- del pase consumido (used_by_staff_id, plan §5.4).
-- =============================================

SET LOCAL ROLE ediflow_access_writer;

CREATE FUNCTION ediflow_private.register_access_entry(
    p_pass_id uuid
)
RETURNS TABLE (
    result text,
    reason text,
    entry_id uuid,
    occurred_at timestamptz
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_actor_org_id uuid;
    v_pass record;
    v_visit record;
    v_entry_id uuid;
    v_occurred_at timestamptz;
BEGIN
    -- Sanear la marca antes de cualquier lectura bajo RLS: el valor previo de
    -- la sesión del llamador (p. ej. la app) no debe influir en esta función.
    -- SET LOCAL: vale solo dentro de esta transacción.
    PERFORM pg_catalog.set_config('request.access_closing', 'off', true);

    -- Actor desde la identidad verificada, nunca desde parámetros: solo
    -- portería puede registrar accesos (RN-16).
    SELECT a.org_id
    INTO v_actor_org_id
    FROM ediflow_private.current_account() a
    WHERE 'porter' = ANY(a.app_roles)
    LIMIT 1;

    IF v_actor_org_id IS NULL THEN
        RETURN QUERY
        SELECT 'rejected'::text, 'no_active_shift'::text,
               NULL::uuid, NULL::timestamptz;
        RETURN;
    END IF;

    -- Pase real visible bajo el RLS del writer y de la org del actor.
    SELECT p.id, p.org_id, p.building_id, p.unit_id, p.visit_id,
           p.status, p.used_by_staff_id
    INTO v_pass
    FROM public.qr_passes p
    WHERE p.id = p_pass_id
      AND p.org_id = v_actor_org_id
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN QUERY
        SELECT 'rejected'::text, 'not_found'::text,
               NULL::uuid, NULL::timestamptz;
        RETURN;
    END IF;

    -- RN-16: staff activo y turno vigente en el edificio del pase.
    IF NOT ediflow_private.can_access_building(
        v_actor_org_id, v_pass.building_id, 'porter'
    ) THEN
        RETURN QUERY
        SELECT 'rejected'::text, 'no_active_shift'::text,
               NULL::uuid, NULL::timestamptz;
        RETURN;
    END IF;

    -- Lock compartido de la visita padre y revalidación bajo lock.
    PERFORM ediflow_private.lock_qr_visit(v_pass.org_id, v_pass.visit_id);

    SELECT p.id, p.org_id, p.building_id, p.unit_id, p.visit_id,
           p.status, p.used_by_staff_id
    INTO v_pass
    FROM public.qr_passes p
    WHERE p.id = v_pass.id
      AND p.org_id = v_actor_org_id;

    IF NOT FOUND
       OR v_pass.status <> 'usado'
       OR v_pass.used_by_staff_id IS NULL THEN
        RETURN QUERY
        SELECT 'rejected'::text, 'not_found'::text,
               NULL::uuid, NULL::timestamptz;
        RETURN;
    END IF;

    SELECT v.id, v.status
    INTO v_visit
    FROM public.visits v
    WHERE v.id = v_pass.visit_id
      AND v.org_id = v_actor_org_id;

    IF NOT FOUND OR v_visit.status <> 'programada' THEN
        RETURN QUERY
        SELECT 'rejected'::text, 'not_found'::text,
               NULL::uuid, NULL::timestamptz;
        RETURN;
    END IF;

    -- Transición controlada programada → en_curso: el trigger aplica el gate
    -- por rol bajo el mismo lock.
    UPDATE public.visits v
    SET status = 'en_curso'
    WHERE v.id = v_pass.visit_id
      AND v.org_id = v_actor_org_id
      AND v.status = 'programada';

    IF NOT FOUND THEN
        -- Bajo el lock no debería poder pasar: error inesperado, revierte todo.
        RAISE EXCEPTION
            'register_access_entry: la visita cambio de estado bajo el lock'
        USING ERRCODE = '22023';
    END IF;

    -- Entrada derivada del pase consumido: scope del pase, staff del consumo
    -- e instante de la transacción.
    INSERT INTO public.access_events
        (id, org_id, building_id, unit_id, pass_id, staff_id,
         direction, occurred_at)
    VALUES (
        pg_catalog.gen_random_uuid(),
        v_pass.org_id,
        v_pass.building_id,
        v_pass.unit_id,
        v_pass.id,
        v_pass.used_by_staff_id,
        'in',
        pg_catalog.now()
    )
    RETURNING access_events.id, access_events.occurred_at
    INTO v_entry_id, v_occurred_at;

    RETURN QUERY
    SELECT 'registered'::text, NULL::text, v_entry_id, v_occurred_at;
END;
$$;

REVOKE ALL ON FUNCTION
    ediflow_private.register_access_entry(uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    ediflow_private.register_access_entry(uuid)
TO ediflow_app;

RESET ROLE;

-- =============================================
-- 7. Función controlada de cierre (R-ACC-12).
-- Busca exactamente id + direction='in' + closed_at IS NULL dentro del scope
-- autorizado: inexistente, ajeno, fila out o ya cerrada no coinciden y
-- reciben el mismo rechazo genérico, sin escrituras ni oráculo. Relee con el
-- mismo predicado tras el lock compartido: el perdedor de la carrera recibe
-- ese mismo rechazo. Cierre y salida usan el mismo instante de transacción;
-- la salida guarda el staff actual sin alterar el validador de la entrada.
-- =============================================

SET LOCAL ROLE ediflow_access_writer;

CREATE FUNCTION ediflow_private.close_access_entry(
    p_entry_id uuid
)
RETURNS TABLE (
    result text,
    reason text,
    entry_id uuid,
    exit_id uuid,
    occurred_at timestamptz
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_actor_org_id uuid;
    v_entry record;
    v_pass record;
    v_staff_id uuid;
    v_closed_at timestamptz;
    v_exit_id uuid;
BEGIN
    -- Sanear la marca antes de cualquier lectura bajo RLS: el valor previo de
    -- la sesión del llamador (p. ej. la app) no debe influir en esta función.
    -- SET LOCAL: vale solo dentro de esta transacción; solo el punto interno de
    -- abajo la reactiva ('on') donde la fila nueva del UPDATE debe seguir visible.
    PERFORM pg_catalog.set_config('request.access_closing', 'off', true);

    SELECT a.org_id
    INTO v_actor_org_id
    FROM ediflow_private.current_account() a
    WHERE 'porter' = ANY(a.app_roles)
    LIMIT 1;

    IF v_actor_org_id IS NULL THEN
        RETURN QUERY
        SELECT 'rejected'::text, 'no_active_shift'::text,
               NULL::uuid, NULL::uuid, NULL::timestamptz;
        RETURN;
    END IF;

    -- El predicado (id + org + 'in' + abierta) fija el mismo rechazo para
    -- inexistente, ajeno, out y cerrado: sin oráculo de existencia.
    SELECT ae.id, ae.org_id, ae.building_id, ae.unit_id, ae.pass_id
    INTO v_entry
    FROM public.access_events ae
    WHERE ae.id = p_entry_id
      AND ae.org_id = v_actor_org_id
      AND ae.direction = 'in'
      AND ae.closed_at IS NULL
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN QUERY
        SELECT 'rejected'::text, 'not_found'::text,
               NULL::uuid, NULL::uuid, NULL::timestamptz;
        RETURN;
    END IF;

    SELECT p.id, p.visit_id
    INTO v_pass
    FROM public.qr_passes p
    WHERE p.id = v_entry.pass_id
      AND p.org_id = v_entry.org_id
      AND p.building_id = v_entry.building_id
      AND p.unit_id = v_entry.unit_id
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN QUERY
        SELECT 'rejected'::text, 'not_found'::text,
               NULL::uuid, NULL::uuid, NULL::timestamptz;
        RETURN;
    END IF;

    -- RN-16: staff activo y turno vigente en el edificio de la entrada.
    IF NOT ediflow_private.can_access_building(
        v_actor_org_id, v_entry.building_id, 'porter'
    ) THEN
        RETURN QUERY
        SELECT 'rejected'::text, 'no_active_shift'::text,
               NULL::uuid, NULL::uuid, NULL::timestamptz;
        RETURN;
    END IF;

    -- Staff actual del actor en ese edificio: la salida lo guarda sin
    -- alterar el validador de la entrada.
    SELECT st.id
    INTO v_staff_id
    FROM public.staff st
    INNER JOIN ediflow_private.current_account() a
        ON a.org_id = st.org_id
       AND a.person_id = st.person_id
    WHERE st.org_id = v_actor_org_id
      AND st.building_id = v_entry.building_id
      AND st.is_active = true
    LIMIT 1;

    IF v_staff_id IS NULL THEN
        RETURN QUERY
        SELECT 'rejected'::text, 'no_active_shift'::text,
               NULL::uuid, NULL::uuid, NULL::timestamptz;
        RETURN;
    END IF;

    -- Lock compartido de la visita y relectura con el mismo predicado.
    PERFORM ediflow_private.lock_qr_visit(v_entry.org_id, v_pass.visit_id);

    PERFORM 1
    FROM public.access_events ae
    WHERE ae.id = p_entry_id
      AND ae.org_id = v_actor_org_id
      AND ae.direction = 'in'
      AND ae.closed_at IS NULL;

    IF NOT FOUND THEN
        RETURN QUERY
        SELECT 'rejected'::text, 'not_found'::text,
               NULL::uuid, NULL::uuid, NULL::timestamptz;
        RETURN;
    END IF;

    -- Cierre condicional: si afecta cero filas tras el lock, mismo rechazo y
    -- no se inserta salida (plan §11.3).
    UPDATE public.access_events ae
    SET closed_at = pg_catalog.now()
    WHERE ae.id = p_entry_id
      AND ae.org_id = v_actor_org_id
      AND ae.direction = 'in'
      AND ae.closed_at IS NULL
    RETURNING ae.closed_at
    INTO v_closed_at;

    IF NOT FOUND THEN
        RETURN QUERY
        SELECT 'rejected'::text, 'not_found'::text,
               NULL::uuid, NULL::uuid, NULL::timestamptz;
        RETURN;
    END IF;

    -- Salida con el MISMO instante del cierre (misma transacción).
    INSERT INTO public.access_events
        (id, org_id, building_id, unit_id, pass_id, staff_id,
         direction, occurred_at)
    VALUES (
        pg_catalog.gen_random_uuid(),
        v_entry.org_id,
        v_entry.building_id,
        v_entry.unit_id,
        v_entry.pass_id,
        v_staff_id,
        'out',
        v_closed_at
    )
    RETURNING access_events.id
    INTO v_exit_id;

    -- Activación interna de la marca (SET LOCAL): la fila nueva de la visita
    -- (finalizada, quizá fuera de día) debe seguir visible bajo el qual SELECT
    -- del writer, que PostgreSQL evalúa también sobre la fila nueva del UPDATE.
    -- La función la saneó a 'off' al entrar: el valor previo de la sesión del
    -- llamador no influye. Se apaga al terminar la transacción.
    PERFORM pg_catalog.set_config('request.access_closing', 'on', true);

    -- La visita queda finalizada (gate del trigger por rol, mismo lock).
    UPDATE public.visits v
    SET status = 'finalizada'
    WHERE v.id = v_pass.visit_id
      AND v.org_id = v_entry.org_id
      AND v.status = 'en_curso';

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'close_access_entry: la visita no estaba en_curso bajo el lock'
        USING ERRCODE = '22023';
    END IF;

    RETURN QUERY
    SELECT 'closed'::text, NULL::text, p_entry_id, v_exit_id, v_closed_at;
END;
$$;

REVOKE ALL ON FUNCTION
    ediflow_private.close_access_entry(uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    ediflow_private.close_access_entry(uuid)
TO ediflow_app;

RESET ROLE;

-- El writer no conserva CREATE sobre el esquema privado.
REVOKE CREATE ON SCHEMA ediflow_private
FROM ediflow_access_writer;

COMMIT;

BEGIN;

-- =============================================
-- ED-115 / T-05 (R-ACC-03, R-ACC-06, R-ACC-07; plan §5.4)
-- Rol dedicado de escritura QR, guards default deny y advisory lock.
--
-- Decisiones de Kevin (2026-12-21) que esta migración implementa:
-- 1) T-05 solo crea el rol/base de permisos y endurece guards. Se
--    CONSERVAN temporalmente los GRANT directos de ED-113 sobre
--    qr_passes (INSERT y UPDATE(status) de ediflow_app) y el
--    INSERT/UPDATE de visits de la app hasta T-11/T-20/T-31; no se
--    revocan aquí. No se crean funciones de emisión/recuperación/
--    consumo ni used_by_staff_id.
-- 2) Default deny real en los guards, sin excepción para postgres/seed
--    ni para roles no declarados. Los fixtures históricos que lo
--    necesiten usan un setup privilegiado SOLO en tests.
-- 3) lock_visit_for_qr_issue y enforce_visit_app_update siguen
--    SECURITY INVOKER con allowlist; revoke_cancelled_visit_passes
--    pasa a SECURITY DEFINER owned by ediflow_qr_pass_writer, sin
--    depender de current_user y con search_path fijo.
-- 4) El bloqueo de la visita padre usa pg_advisory_xact_lock con clave
--    derivable de (org_id, visit_id) mediante ediflow_private.
--    lock_qr_visit(p_org_id uuid, p_visit_id uuid): la misma clave y
--    orden para emisión, cancelación y consumo (T-11/T-20/T-31).
--    PostgreSQL exige UPDATE incluso para FOR KEY SHARE, así que el
--    writer no usa row locks sobre visits (no tiene UPDATE).
-- 5) El writer no recibe UPDATE sobre visits ni membresía de
--    ediflow_app; solo el CURRENT_USER de migración puede SET ROLE
--    sobre él (GRANT ... WITH SET TRUE, INHERIT FALSE).
-- =============================================


-- =============================================
-- 1. ROL ediflow_qr_pass_writer
-- =============================================

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles
        WHERE rolname = 'ediflow_qr_pass_writer'
    ) THEN
        BEGIN
            CREATE ROLE ediflow_qr_pass_writer
            WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
                 NOINHERIT NOREPLICATION NOBYPASSRLS;
        EXCEPTION WHEN duplicate_object THEN
            -- Los roles son globales al cluster: otra migración
            -- concurrente en otra base desechable pudo crearlo.
            NULL;
        END;
    END IF;

    IF EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles
        WHERE rolname = 'ediflow_qr_pass_writer'
          AND (
              rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole
              OR rolinherit OR rolreplication OR rolbypassrls
          )
    ) THEN
        RAISE EXCEPTION
            'ediflow_qr_pass_writer tiene privilegios incorrectos';
    END IF;

    -- El writer no pertenece a ningún otro rol: no hereda permisos
    -- de nadie.
    IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_auth_members m
        JOIN pg_catalog.pg_roles r ON r.oid = m.member
        WHERE r.rolname = 'ediflow_qr_pass_writer'
    ) THEN
        RAISE EXCEPTION
            'ediflow_qr_pass_writer tiene membresias no permitidas';
    END IF;

    -- Solo el CURRENT_USER de migración puede asumir el writer.
    IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_auth_members m
        JOIN pg_catalog.pg_roles r ON r.oid = m.member
        WHERE m.roleid = (
            SELECT oid FROM pg_catalog.pg_roles
            WHERE rolname = 'ediflow_qr_pass_writer'
        )
          AND r.rolname <> CURRENT_USER
    ) THEN
        RAISE EXCEPTION
            'ediflow_qr_pass_writer solo puede ser asumido por el usuario de migracion';
    END IF;

    IF pg_catalog.pg_has_role(
        'ediflow_app', 'ediflow_qr_pass_writer', 'MEMBER'
    ) OR pg_catalog.pg_has_role(
        'ediflow_app', 'ediflow_qr_pass_writer', 'SET'
    ) THEN
        RAISE EXCEPTION
            'ediflow_app no debe poder asumir el rol QR writer';
    END IF;
END;
$$;


-- =============================================
-- 2. USAGE MÍNIMO DE ESQUEMAS
-- =============================================

GRANT USAGE ON SCHEMA public, ediflow_private
TO ediflow_qr_pass_writer;

-- Temporal: permite al writer autorar sus funciones bajo SET ROLE.
-- Se revoca al final de esta migración (decisión 5).
GRANT CREATE ON SCHEMA ediflow_private
TO ediflow_qr_pass_writer;


-- =============================================
-- 3. EXECUTE DE IDENTIDAD Y ÁMBITO
-- Las políticas y guards del writer invocan estos helpers; el actor y
-- la org salen siempre de current_account(), nunca de parámetros
-- arbitrarios del llamador.
-- =============================================

SET LOCAL ROLE ediflow_rls_reader;

GRANT EXECUTE ON FUNCTION
    ediflow_private.current_account()
TO ediflow_qr_pass_writer;

GRANT EXECUTE ON FUNCTION
    ediflow_private.has_org_role(uuid, text)
TO ediflow_qr_pass_writer;

GRANT EXECUTE ON FUNCTION
    ediflow_private.can_access_unit(uuid, uuid, uuid, text)
TO ediflow_qr_pass_writer;

RESET ROLE;

-- can_manage_visit_pass es owned por el usuario de migración.
GRANT EXECUTE ON FUNCTION
    ediflow_private.can_manage_visit_pass(uuid, uuid, uuid, uuid, boolean)
TO ediflow_qr_pass_writer;


-- =============================================
-- 4. GRANTs DE COLUMNAS DEL WRITER (mínimos)
--
-- PRINCIPIO (revisión pre-auditoría): producción otorga al writer SOLO lo
-- que sus funciones controladas EXISTENTES necesitan. Hoy solo existe la
-- cascada revoke_cancelled_visit_passes (SECURITY DEFINER owned by el
-- writer), que requiere SELECT de validación + UPDATE(status). No se
-- otorguan permisos especulativos para funciones inexistentes (decisión 5).
--
-- FRONTERA EXPLÍCITA — cada tarea futura amplía estos GRANT en SU propia
-- migración, junto con su función controlada y con justificación:
-- - T-11 (emisión): GRANT INSERT de las 11 columnas del pase + política
--   INSERT (mismo dominio que la transitoria de la app). El allowlist del
--   guard de emisión ya incluye al writer para ese día.
-- - T-14 (reconsulta): GRANT SELECT(nonce) — el nonce viaja solo dentro del
--   backend (plan §5.2.4).
-- - T-30 (validación): GRANT SELECT(token_hash, manual_code_hash) para el
--   lookup de la fila real por hash (plan §5.2.2-3).
-- - T-31 (consumo): columna used_by_staff_id + GRANT UPDATE(used_at,
--   used_by_staff_id) + extensión de la política qr_writer_qr_passes_update
--   (hoy solo admite emitido→revocado) para emitido→usado; y GRANT EXECUTE
--   en can_access_building(uuid,uuid,text) SI su función valida el turno de
--   portería llamándolo directamente (hoy can_access_unit lo envuelve como
--   SECURITY DEFINER de ediflow_rls_reader, así que no hace falta ahora).
--   Los helpers de día (local_today/local_day_range) se invocan internamente
--   por esos helpers DEFINER como ediflow_rls_reader: tampoco requieren
--   GRANT directo salvo que una función futura los llame directamente.
--
-- La restricción PERMANENTE de no leer nonce/token_hash/manual_code_hash ni
-- actualizar used_at es de ediflow_app (sección 11), NO del writer: el
-- writer es NOLOGIN/NOINHERIT y solo es asumible por el usuario de migración
-- o por sus propias funciones controladas, así que sus lecturas quedan
-- contenidas en el camino controlado.
--
-- - visits: solo lectura de las columnas que validan padre, ámbito y
--   creador. NUNCA UPDATE sobre visits (decisión 3/5).
-- - qr_passes: lectura de columnas operativas y UPDATE solo de status para
--   la cascada. SIN INSERT directo en T-05 (ver frontera arriba).
-- =============================================

GRANT SELECT (
    id, org_id, building_id, unit_id, authorized_by_person_id,
    status, valid_from, valid_to
)
ON public.visits
TO ediflow_qr_pass_writer;

GRANT SELECT (
    id, org_id, building_id, unit_id, visit_id,
    status, valid_from, valid_to, used_at
)
ON public.qr_passes
TO ediflow_qr_pass_writer;

GRANT UPDATE (status)
ON public.qr_passes
TO ediflow_qr_pass_writer;


-- =============================================
-- 5. POLÍTICAS RLS PROPIAS DEL WRITER
-- Actor/org desde current_account(); bajo FORCE RLS el writer solo
-- ejercita su camino base. Línea base T-05: SELECT de validación +
-- UPDATE de la cascada. T-11 agregará la política INSERT con su función
-- de emisión; T-31 extenderá la UPDATE (emitido→usado con used_at/
-- used_by_staff_id) con su función de consumo. Ver frontera en sección 4.
-- =============================================

CREATE POLICY qr_writer_visits_select
ON public.visits
FOR SELECT
TO ediflow_qr_pass_writer
USING (
    EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = visits.org_id
    )
);

CREATE POLICY qr_writer_qr_passes_select
ON public.qr_passes
FOR SELECT
TO ediflow_qr_pass_writer
USING (
    EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = qr_passes.org_id
    )
);

-- Solo revocación de emitidos (la cascada al cancelar); mismo dominio
-- que la política transitoria de la app. T-31 extenderá el WITH CHECK
-- para el consumo (emitido→usado con used_at/used_by_staff_id).
CREATE POLICY qr_writer_qr_passes_update
ON public.qr_passes
FOR UPDATE
TO ediflow_qr_pass_writer
USING (
    status = 'emitido'

    AND ediflow_private.can_manage_visit_pass(
        org_id,
        building_id,
        unit_id,
        visit_id,
        true
    )
)
WITH CHECK (
    status = 'revocado'

    AND used_at IS NULL

    AND ediflow_private.can_manage_visit_pass(
        org_id,
        building_id,
        unit_id,
        visit_id,
        true
    )
);


-- =============================================
-- 6. SOLO EL USUARIO DE MIGRACIÓN PUEDE SET ROLE AL WRITER
-- =============================================

GRANT ediflow_qr_pass_writer TO CURRENT_USER
WITH SET TRUE, INHERIT FALSE;


-- =============================================
-- 7. HELPER DE ADVISORY LOCK COMPARTIDO (con validación anti-DoS)
-- ediflow_private.lock_qr_visit(p_org_id uuid, p_visit_id uuid)
--
-- Validación ANTES de adquirir el lock (hallazgo de seguridad pre-auditoría):
-- un llamador con EXECUTE (ediflow_app) no puede retener locks con UUIDs
-- arbitrarios. Se exige, en orden:
-- 1) p_org_id y p_visit_id no nulos (22023).
-- 2) Identidad: current_account() debe devolver la cuenta autenticada y su
--    org debe ser p_org_id (42501). Sin claims o con org ajena se rechaza:
--    nadie elige identidad ni ámbito arbitrario.
-- 3) Ámbito: el padre debe existir y ser VISIBLE bajo el RLS del invocador
--    (SELECT sobre public.visits). Inexistente e invisible comparten mensaje
--    (42501): no hay oráculo de existencia.
-- Recién entonces se adquiere el lock.
-- Clave (inalterada): hashtextextended(p_org_id::text || ':' || p_visit_id::text, 0)
-- -> pg_advisory_xact_lock(bigint). La misma clave y orden debe usarla
-- emisión (T-11), cancelación (T-20) y consumo (T-31). Una colisión de hash
-- solo serializa de más; no rompe correctitud.
-- Límite declarado: un llamador autorizado aún puede retener locks de varias
-- visitas VISIBLES de su org dentro de una misma transacción (mismo alcance
-- que sus escrituras normales); el helper no limita el número de claves.
-- =============================================

CREATE OR REPLACE FUNCTION
    ediflow_private.lock_qr_visit(
        p_org_id uuid,
        p_visit_id uuid
    )

RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    -- 1) Argumentos obligatorios.
    IF p_org_id IS NULL OR p_visit_id IS NULL THEN
        RAISE EXCEPTION
            'Lock QR: org y visita obligatorios'
        USING ERRCODE = '22023';
    END IF;

    -- 2) Identidad: la cuenta autenticada y solo su propia org.
    IF NOT EXISTS (
        SELECT 1
        FROM ediflow_private.current_account() a
        WHERE a.org_id = p_org_id
    ) THEN
        RAISE EXCEPTION
            'Lock QR: organizacion no autorizada'
        USING ERRCODE = '42501';
    END IF;

    -- 3) Ámbito: el padre debe existir y ser visible bajo el RLS del
    -- invocador (mismo mensaje para inexistente e invisible: sin oráculo).
    IF NOT EXISTS (
        SELECT 1
        FROM public.visits v
        WHERE v.id = p_visit_id
          AND v.org_id = p_org_id
    ) THEN
        RAISE EXCEPTION
            'Lock QR: visita no visible'
        USING ERRCODE = '42501';
    END IF;

    -- Clave inalterada: misma para emisión, cancelación y consumo.
    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(
            p_org_id::text || ':' || p_visit_id::text,
            0
        )
    );
END;
$$;

REVOKE ALL ON FUNCTION
    ediflow_private.lock_qr_visit(uuid, uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    ediflow_private.lock_qr_visit(uuid, uuid)
TO ediflow_app, ediflow_qr_pass_writer;


-- =============================================
-- 8. GUARD DE EMISIÓN: default deny + lock + validación
-- Allowlist: ediflow_app (GRANT transitorio) y ediflow_qr_pass_writer.
-- La entrada del writer queda preparada para la función controlada de
-- emisión de T-11 (T-05 no otorgua INSERT al writer: ver sección 4).
-- Cualquier otro rol - incluido postgres/seed - se rechaza (decisión 2).
-- =============================================

CREATE OR REPLACE FUNCTION
    ediflow_private.lock_visit_for_qr_issue()

RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$

DECLARE
    parent_from timestamptz;
    parent_to timestamptz;

BEGIN

    -- Default deny: solo los roles declarados emiten por este camino.

    IF current_user <> 'ediflow_app'
       AND current_user <> 'ediflow_qr_pass_writer'
    THEN
        RAISE EXCEPTION
            'Rol no autorizado para emitir pases'
        USING ERRCODE = '42501';
    END IF;

    -- Bloqueo cooperativo de la visita padre por (org_id, visit_id):
    -- la misma clave que usan cancelación y consumo. No se usa row
    -- lock porque el writer no tiene UPDATE sobre visits.

    PERFORM ediflow_private.lock_qr_visit(NEW.org_id, NEW.visit_id);

    -- La consulta sigue sujeta a RLS del rol invocador.

    SELECT
        v.valid_from,
        v.valid_to

    INTO
        parent_from,
        parent_to

    FROM public.visits v

    WHERE v.id = NEW.visit_id
      AND v.org_id = NEW.org_id
      AND v.building_id = NEW.building_id
      AND v.unit_id = NEW.unit_id
      AND v.status = 'programada';

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Visita no disponible para emitir pases'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.valid_from < parent_from

       OR NEW.valid_to > parent_to

       OR NEW.valid_to <= now()

    THEN
        RAISE EXCEPTION
            'Vigencia del pase no autorizada'
        USING ERRCODE = '42501';
    END IF;

    RETURN NEW;

END;
$$;

REVOKE ALL ON FUNCTION
    ediflow_private.lock_visit_for_qr_issue()
FROM PUBLIC, anon, authenticated, service_role;


-- =============================================
-- 9. GUARD DE ACTUALIZACIÓN DE VISITS: default deny (solo app)
-- Allowlist: solo ediflow_app. El writer no tiene UPDATE sobre
-- visits y los roles no declarados (incluido postgres/seed) se
-- rechazan aquí aunque tuvieran grant (decisión 2).
-- Toda escritura allowlistada toma el mismo advisory lock que
-- emisión/consumo: equivale al row lock FOR UPDATE del guard
-- anterior, pero sin exigir UPDATE al writer, y hace que
-- cancelación, edición y emisión/consumo cooperen (decisión 4).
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

    -- Default deny: solo la app actualiza visits por este camino.

    IF current_user <> 'ediflow_app' THEN
        RAISE EXCEPTION
            'Rol no autorizado para actualizar visitas'
        USING ERRCODE = '42501';
    END IF;

    -- Misma clave de bloqueo que emisión y consumo.

    PERFORM ediflow_private.lock_qr_visit(OLD.org_id, OLD.id);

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

    RETURN NEW;

END;
$$;

REVOKE ALL ON FUNCTION
    ediflow_private.enforce_visit_app_update()
FROM PUBLIC, anon, authenticated, service_role;


-- =============================================
-- 10. CASCADA DE REVOCACIÓN: SECURITY DEFINER owned by el writer
-- No depende de current_user: se ejecuta con el dueño (el writer).
-- El guard BEFORE (enforce_visit_app_update) ya rechazó a todo rol
-- no declarado, así que la cascada solo se dispara por
-- cancelaciones de la app. Revoca solo status='emitido' en el scope
-- exacto (org/edificio/unidad/visita) de la visita cancelada.
-- =============================================

ALTER FUNCTION
    ediflow_private.revoke_cancelled_visit_passes()
OWNER TO ediflow_qr_pass_writer;

SET LOCAL ROLE ediflow_qr_pass_writer;

CREATE OR REPLACE FUNCTION
    ediflow_private.revoke_cancelled_visit_passes()

RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$

BEGIN

    UPDATE public.qr_passes

    SET status = 'revocado'

    WHERE visit_id = NEW.id
      AND org_id = NEW.org_id
      AND building_id = NEW.building_id
      AND unit_id = NEW.unit_id
      AND status = 'emitido';

    RETURN NEW;

END;
$$;

REVOKE ALL ON FUNCTION
    ediflow_private.revoke_cancelled_visit_passes()
FROM PUBLIC, anon, authenticated, service_role;

RESET ROLE;

-- El writer no conserva CREATE sobre el esquema privado (decisión 5).
REVOKE CREATE ON SCHEMA ediflow_private
FROM ediflow_qr_pass_writer;


-- =============================================
-- 11. GRANTs TRANSITORIOS DE LA APP (NO SE TOCAN)
-- Por decisión expresa (2026-12-21) se conservan hasta T-11/T-20/T-31:
-- - ediflow_app: INSERT (11 columnas) y UPDATE(status) sobre
--   public.qr_passes; INSERT/UPDATE de columnas sobre public.visits.
-- La app sigue sin SELECT de nonce/token_hash/manual_code_hash ni
-- UPDATE de used_at. Esta migración no revoca ni amplía esos GRANT.
-- =============================================

COMMIT;

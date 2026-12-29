import { randomUUID } from 'node:crypto';

import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createDisposableDatabase,
  dropDisposableDatabase,
  type DisposableDatabase,
} from './helpers/e2e-database.js';

// T-44 · ED-116 · R-ACC-11/R-ACC-12 (spec §5 P1-7 · plan §11.2/§11.3 · tasks §11.2):
// writer controlado de accesos y transiciones de visita.
//
// La suite atraviesa la frontera SQL real como ediflow_app sobre PostgreSQL
// desechable con createDisposableDatabase y la cadena completa de migraciones.
// El único camino de escritura previsto es el de las funciones controladas
// ediflow_private.register_access_entry(p_pass_id uuid) y
// ediflow_private.close_access_entry(p_entry_id uuid), SECURITY DEFINER owned by
// ediflow_access_writer, con el lock compartido lock_qr_visit y el trigger de
// visits con gate por rol. Contrato de resultado que fija este test (vocabulario
// alineado con inspect_qr_pass de T-30 y el mapeo HTTP de plan §11.3):
// - register_access_entry → (result, reason, entry_id, occurred_at);
//   result 'registered' (reason NULL) o 'rejected' con reason 'no_active_shift'.
// - close_access_entry → (result, reason, entry_id, exit_id, occurred_at);
//   result 'closed' (reason NULL) o 'rejected' con reason 'not_found'
//   (inexistente, ajeno, fila out o ya cerrada: el mismo rechazo, sin oráculo)
//   o 'no_active_shift'. occurred_at es el instante único del cierre, idéntico
//   al closed_at de la entrada y al occurred_at de la fila out.
//
// Rojo esperado ANTES de la migración T-44 (causal, no de infraestructura):
// el rol ediflow_access_writer y las dos funciones no existen, y el trigger
// vigente (T-20) rechaza a todo current_user <> 'ediflow_app'. Los casos de
// regresión de guards ED-115 (app/postgres) y de escritura directa de la app
// ya pasan en rojo: son controles que deben seguir verdes tras el reemplazo
// del trigger por rol. Las escrituras del test leen de vuelta con admin
// después del COMMIT; los seeds reutilizan los patrones de T-05/T-31 (visitas
// por INSERT directo, pases con el guard de emisión suspendido solo dentro de
// la transacción de setup y access_events por INSERT directo de admin, que
// tiene BYPASSRLS en este cluster).

const WRITER = 'ediflow_access_writer';
const HOUR_MS = 3_600_000;

const ids = {
  org: randomUUID(),
  otherOrg: randomUUID(),
  building: randomUUID(),
  otherOrgBuilding: randomUUID(),
  unit: randomUUID(),
  otherOrgUnit: randomUUID(),
  residentPerson: randomUUID(),
  residentAccount: randomUUID(),
  residentAuth: randomUUID(),
  porterAPerson: randomUUID(),
  porterAAccount: randomUUID(),
  porterAAuth: randomUUID(),
  porterAStaff: randomUUID(),
  porterAShift: randomUUID(),
  porterBPerson: randomUUID(),
  porterBAccount: randomUUID(),
  porterBAuth: randomUUID(),
  porterBStaff: randomUUID(),
  porterBShift: randomUUID(),
  porterCPerson: randomUUID(),
  porterCAccount: randomUUID(),
  porterCAuth: randomUUID(),
  porterCStaff: randomUUID(),
  porterCShift: randomUUID(),
  otherOrgPerson: randomUUID(),
  otherOrgAccount: randomUUID(),
  otherOrgAuth: randomUUID(),
  otherOrgStaff: randomUUID(),
  membership: randomUUID(),
};

interface Claims {
  sub: string;
  orgId: string;
  roles: string[];
}

const residentClaims: Claims = {
  sub: ids.residentAuth,
  orgId: ids.org,
  roles: ['resident'],
};

const porterAClaims: Claims = {
  sub: ids.porterAAuth,
  orgId: ids.org,
  roles: ['porter'],
};

const porterBClaims: Claims = {
  sub: ids.porterBAuth,
  orgId: ids.org,
  roles: ['porter'],
};

// Porter con staff activo en el edificio pero SIN turno vigente (turno vencido):
// ejercita el rechazo por RN-16 sin turno.
const porterCClaims: Claims = {
  sub: ids.porterCAuth,
  orgId: ids.org,
  roles: ['porter'],
};

function claimsJson(claims: Claims): string {
  return JSON.stringify({
    sub: claims.sub,
    role: 'authenticated',
    org_id: claims.orgId,
    app_roles: claims.roles,
  });
}

// Ventanas relativas a now(), deterministas respecto del día local
// (America/Argentina/Buenos_Aires):
// - 'today' siempre solapa el día local vigente (contiene now()).
// - 'outside' queda siempre antes del día local vigente (>= 46 h en el pasado).
// - 'tomorrow' empieza siempre después del día local vigente (>= 26 h a futuro).
function windowIso(kind: 'today' | 'outside' | 'tomorrow'): {
  from: string;
  to: string;
} {
  const now = Date.now();
  if (kind === 'today') {
    return {
      from: new Date(now - HOUR_MS).toISOString(),
      to: new Date(now + 2 * HOUR_MS).toISOString(),
    };
  }
  if (kind === 'outside') {
    return {
      from: new Date(now - 50 * HOUR_MS).toISOString(),
      to: new Date(now - 46 * HOUR_MS).toISOString(),
    };
  }
  return {
    from: new Date(now + 26 * HOUR_MS).toISOString(),
    to: new Date(now + 30 * HOUR_MS).toISOString(),
  };
}

interface RegisterRow {
  result: string;
  reason: string | null;
  entry_id: string | null;
  occurred_at: Date | null;
}

interface CloseRow {
  result: string;
  reason: string | null;
  entry_id: string | null;
  exit_id: string | null;
  occurred_at: Date | null;
}

interface AccessEventRow {
  id: string;
  org_id: string;
  building_id: string;
  unit_id: string;
  pass_id: string;
  staff_id: string;
  direction: string;
  occurred_at: Date;
  closed_at: Date | null;
}

describe('T-44 · R-ACC-11/R-ACC-12 · writer controlado de accesos y transiciones', () => {
  let db: DisposableDatabase | undefined;
  let admin: Client;
  let app: Client;
  let appB: Client;

  beforeAll(async () => {
    db = await createDisposableDatabase({ prefix: 'ediflow_t44' });
    admin = db.admin;

    app = new Client({ connectionString: db.appConnectionString });
    await app.connect();
    appB = new Client({ connectionString: db.appConnectionString });
    await appB.connect();

    await seedBaseFixtures();
  }, 180_000);

  afterAll(async () => {
    await app?.end().catch(() => undefined);
    await appB?.end().catch(() => undefined);
    await dropDisposableDatabase(db);
  });

  async function seedBaseFixtures(): Promise<void> {
    await admin.query(
      `INSERT INTO public.organizations (id, name) VALUES
       ($1, $2), ($3, $4)`,
      [ids.org, `T-44 ${ids.org}`, ids.otherOrg, `T-44 other ${ids.otherOrg}`],
    );
    await admin.query(
      `INSERT INTO public.roles (code, name, is_active) VALUES
       ('admin', 'Admin T-44', true),
       ('porter', 'Porter T-44', true),
       ('resident', 'Resident T-44', true)`,
    );
    await admin.query(
      `INSERT INTO public.buildings
       (id, org_id, name, address, is_active) VALUES
       ($1, $3, 'Edificio T-44', 'Fixture', true),
       ($2, $4, 'Edificio otra org T-44', 'Fixture', true)`,
      [ids.building, ids.otherOrgBuilding, ids.org, ids.otherOrg],
    );
    await admin.query(
      `INSERT INTO public.units
       (id, org_id, building_id, code, is_active) VALUES
       ($1, $3, $5, 'T44-A', true),
       ($2, $4, $6, 'T44-B', true)`,
      [
        ids.unit,
        ids.otherOrgUnit,
        ids.org,
        ids.otherOrg,
        ids.building,
        ids.otherOrgBuilding,
      ],
    );
    await admin.query(
      `INSERT INTO public.people (id, org_id, full_name, is_active) VALUES
       ($1, $5, 'Residente T-44', true),
       ($2, $5, 'Porter A T-44', true),
       ($3, $5, 'Porter B T-44', true),
       ($4, $5, 'Porter C T-44', true),
       ($6, $7, 'Porter otra org T-44', true)`,
      [
        ids.residentPerson,
        ids.porterAPerson,
        ids.porterBPerson,
        ids.porterCPerson,
        ids.org,
        ids.otherOrgPerson,
        ids.otherOrg,
      ],
    );
    await admin.query(
      `INSERT INTO public.accounts
       (id, org_id, person_id, auth_user_id, is_active, updated_at) VALUES
       ($1, $2, $3, $4, true, now()),
       ($5, $2, $6, $7, true, now()),
       ($8, $2, $9, $10, true, now()),
       ($11, $2, $12, $13, true, now()),
       ($14, $15, $16, $17, true, now())`,
      [
        ids.residentAccount,
        ids.org,
        ids.residentPerson,
        ids.residentAuth,
        ids.porterAAccount,
        ids.porterAPerson,
        ids.porterAAuth,
        ids.porterBAccount,
        ids.porterBPerson,
        ids.porterBAuth,
        ids.porterCAccount,
        ids.porterCPerson,
        ids.porterCAuth,
        ids.otherOrgAccount,
        ids.otherOrg,
        ids.otherOrgPerson,
        ids.otherOrgAuth,
      ],
    );
    await admin.query(
      `INSERT INTO public.account_roles (org_id, account_id, role_code) VALUES
       ($1, $2, 'resident'),
       ($1, $3, 'porter'),
       ($1, $4, 'porter'),
       ($1, $5, 'porter'),
       ($6, $7, 'porter')`,
      [
        ids.org,
        ids.residentAccount,
        ids.porterAAccount,
        ids.porterBAccount,
        ids.porterCAccount,
        ids.otherOrg,
        ids.otherOrgAccount,
      ],
    );
    await admin.query(
      `INSERT INTO public.staff
       (id, org_id, building_id, person_id, position, is_active) VALUES
       ($1, $5, $6, $2, 'Portería', true),
       ($3, $5, $6, $4, 'Portería', true),
       ($7, $5, $6, $8, 'Portería', true),
       ($9, $10, $11, $12, 'Portería', true)`,
      [
        ids.porterAStaff,
        ids.porterAPerson,
        ids.porterBStaff,
        ids.porterBPerson,
        ids.org,
        ids.building,
        ids.porterCStaff,
        ids.porterCPerson,
        ids.otherOrgStaff,
        ids.otherOrg,
        ids.otherOrgBuilding,
        ids.otherOrgPerson,
      ],
    );
    await admin.query(
      `INSERT INTO public.shifts
       (id, org_id, building_id, staff_id, starts_at, ends_at) VALUES
       ($1, $4, $5, $2, now() - interval '1 hour', now() + interval '2 hours'),
       ($3, $4, $5, $6, now() - interval '1 hour', now() + interval '2 hours'),
       ($7, $4, $5, $8, now() - interval '3 hours', now() - interval '1 hour')`,
      [
        ids.porterAShift,
        ids.porterAStaff,
        ids.porterBShift,
        ids.org,
        ids.building,
        ids.porterBStaff,
        ids.porterCShift,
        ids.porterCStaff,
      ],
    );
    await admin.query(
      `INSERT INTO public.unit_memberships
       (id, org_id, building_id, unit_id, person_id, role, valid_from, valid_to)
       VALUES ($1, $2, $3, $4, $5, 'tenant', current_date - 1, NULL)`,
      [ids.membership, ids.org, ids.building, ids.unit, ids.residentPerson],
    );
  }

  interface SeedVisitOptions {
    orgId?: string;
    buildingId?: string;
    unitId?: string;
    personId?: string;
    status?: string;
    window?: 'today' | 'outside' | 'tomorrow';
  }

  // INSERT de visits no tiene guard (solo UPDATE): admin siembra cualquier
  // estado, igual que en T-05.
  async function seedVisit(
    id: string,
    options: SeedVisitOptions = {},
  ): Promise<void> {
    const window = windowIso(options.window ?? 'today');
    await admin.query(
      `INSERT INTO public.visits
       (id, org_id, building_id, unit_id, authorized_by_person_id,
        visitor_name, reason, valid_from, valid_to, status)
       VALUES ($1, $2, $3, $4, $5, 'Visitante T-44', 'Fixture T-44',
               $6::timestamptz, $7::timestamptz, $8::visit_status)`,
      [
        id,
        options.orgId ?? ids.org,
        options.buildingId ?? ids.building,
        options.unitId ?? ids.unit,
        options.personId ?? ids.residentPerson,
        window.from,
        window.to,
        options.status ?? 'programada',
      ],
    );
  }

  // Setup privilegiado documentado (decisión Kevin 2026-12-21, T-05): el guard
  // de emisión es default deny también para postgres. El DISABLE solo vive
  // dentro de la transacción de setup; si el seed falla, el ROLLBACK revierte
  // todo, incluido el DISABLE (DDL transaccional).
  async function seedPass(
    id: string,
    visitId: string,
    options: {
      status?: 'emitido' | 'usado' | 'revocado';
      usedAt?: Date | null;
      usedByStaffId?: string | null;
    } = {},
  ): Promise<void> {
    await admin.query('BEGIN');
    try {
      await admin.query(
        'ALTER TABLE public.qr_passes DISABLE TRIGGER qr_passes_issue_guard',
      );
      await admin.query(
        `INSERT INTO public.qr_passes
         (id, org_id, building_id, unit_id, visit_id, token_hash, nonce,
          manual_code_hash, valid_from, valid_to, used_at, status,
          used_by_staff_id)
         SELECT $1, v.org_id, v.building_id, v.unit_id, v.id,
                $2, $3, $4, v.valid_from, v.valid_to, $5, $6::qr_pass_status, $7
         FROM public.visits v WHERE v.id = $8`,
        [
          id,
          `t44-token-${id}`,
          `t44-nonce-${id}`,
          `t44-manual-${id}`,
          options.usedAt ?? null,
          options.status ?? 'emitido',
          options.usedByStaffId ?? null,
          visitId,
        ],
      );
      await admin.query(
        'ALTER TABLE public.qr_passes ENABLE TRIGGER qr_passes_issue_guard',
      );
      await admin.query('COMMIT');
    } catch (error) {
      await admin.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  // access_events no tiene triggers; admin (BYPASSRLS en este cluster) siembra
  // las filas históricas que el escenario necesita.
  async function seedEntry(
    id: string,
    passId: string,
    options: {
      staffId: string;
      direction?: 'in' | 'out';
      occurredAt: Date;
      closedAt?: Date | null;
    },
  ): Promise<void> {
    await admin.query(
      `INSERT INTO public.access_events
       (id, org_id, building_id, unit_id, pass_id, staff_id, direction,
        occurred_at, closed_at)
       SELECT $1, q.org_id, q.building_id, q.unit_id, q.id, $2,
              $3::access_direction, $4::timestamptz, $5::timestamptz
       FROM public.qr_passes q WHERE q.id = $6`,
      [
        id,
        options.staffId,
        options.direction ?? 'in',
        options.occurredAt,
        options.closedAt ?? null,
        passId,
      ],
    );
  }

  async function setClaims(client: Client, claims: Claims): Promise<void> {
    await client.query(
      `SELECT pg_catalog.set_config('request.jwt.claims', $1, true)`,
      [claimsJson(claims)],
    );
  }

  async function asApp<T>(
    claims: Claims,
    fn: (client: Client) => Promise<T>,
    client: Client = app,
  ): Promise<T> {
    await client.query('BEGIN');
    try {
      await setClaims(client, claims);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  // Ejerce el rol writer directamente (SET LOCAL ROLE lo asume el usuario de
  // migración, único autorizado). Solo para pruebas de políticas del rol y del gate
  // del trigger; el camino productivo se ejercita como app sobre las funciones.
  async function asWriter<T>(
    claims: Claims,
    fn: (client: Client) => Promise<T>,
  ): Promise<T> {
    await admin.query('BEGIN');
    try {
      await setClaims(admin, claims);
      await admin.query(`SET LOCAL ROLE ${WRITER}`);
      const result = await fn(admin);
      await admin.query('COMMIT');
      return result;
    } catch (error) {
      await admin.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  async function callRegister(
    client: Client,
    passId: string,
  ): Promise<RegisterRow> {
    const result = await client.query<RegisterRow>(
      'SELECT * FROM ediflow_private.register_access_entry($1::uuid)',
      [passId],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error('register_access_entry no devolvió fila de resultado');
    }
    return row;
  }

  async function callClose(client: Client, entryId: string): Promise<CloseRow> {
    const result = await client.query<CloseRow>(
      'SELECT * FROM ediflow_private.close_access_entry($1::uuid)',
      [entryId],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error('close_access_entry no devolvió fila de resultado');
    }
    return row;
  }

  async function visitStatus(id: string): Promise<string | null> {
    const result = await admin.query<{ status: string }>(
      'SELECT status::text AS status FROM public.visits WHERE id = $1',
      [id],
    );
    return result.rows[0]?.status ?? null;
  }

  async function accessEventRow(id: string): Promise<AccessEventRow | null> {
    const result = await admin.query<AccessEventRow>(
      `SELECT id, org_id, building_id, unit_id, pass_id, staff_id,
              direction::text AS direction, occurred_at, closed_at
       FROM public.access_events WHERE id = $1`,
      [id],
    );
    return result.rows[0] ?? null;
  }

  async function accessEventsOfPass(passId: string): Promise<AccessEventRow[]> {
    const result = await admin.query<AccessEventRow>(
      `SELECT id, org_id, building_id, unit_id, pass_id, staff_id,
              direction::text AS direction, occurred_at, closed_at
       FROM public.access_events WHERE pass_id = $1 ORDER BY direction`,
      [passId],
    );
    return result.rows;
  }

  async function countAccessEvents(): Promise<number> {
    const result = await admin.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM public.access_events',
    );
    return result.rows[0]?.n ?? 0;
  }

  // -----------------------------------------------
  // Catálogo: rol, funciones, grants, lock y trigger
  // -----------------------------------------------

  it('Catálogo · ediflow_access_writer es NOLOGIN/NOINHERIT/NOBYPASSRLS, sin membresías, y la app no puede asumirlo', async () => {
    const role = await admin.query<{
      rolcanlogin: boolean;
      rolsuper: boolean;
      rolcreatedb: boolean;
      rolcreaterole: boolean;
      rolinherit: boolean;
      rolreplication: boolean;
      rolbypassrls: boolean;
    }>(
      `SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole,
              rolinherit, rolreplication, rolbypassrls
       FROM pg_catalog.pg_roles WHERE rolname = $1`,
      [WRITER],
    );

    expect(role.rows).toHaveLength(1);
    expect(role.rows[0]).toEqual({
      rolcanlogin: false,
      rolsuper: false,
      rolcreatedb: false,
      rolcreaterole: false,
      rolinherit: false,
      rolreplication: false,
      rolbypassrls: false,
    });

    const memberships = await admin.query<{
      writer_member_of_something: boolean;
      app_member: boolean;
      app_can_set: boolean;
      other_can_set: boolean;
    }>(
      `SELECT
         EXISTS (
           SELECT 1 FROM pg_catalog.pg_auth_members m
           JOIN pg_catalog.pg_roles r ON r.oid = m.member
           WHERE r.rolname = $1
         ) AS writer_member_of_something,
         pg_catalog.pg_has_role('ediflow_app', $1, 'MEMBER') AS app_member,
         pg_catalog.pg_has_role('ediflow_app', $1, 'SET') AS app_can_set,
         EXISTS (
           SELECT 1 FROM pg_catalog.pg_auth_members m
           JOIN pg_catalog.pg_roles r ON r.oid = m.member
           WHERE m.roleid = (SELECT oid FROM pg_catalog.pg_roles
                             WHERE rolname = $1)
             AND r.rolname <> current_user
         ) AS other_can_set`,
      [WRITER],
    );

    expect(memberships.rows[0]).toEqual({
      writer_member_of_something: false,
      app_member: false,
      app_can_set: false,
      other_can_set: false,
    });

    await expect(app.query(`SET ROLE ${WRITER}`)).rejects.toMatchObject({
      code: '42501',
    });
  });

  it('Catálogo · register_access_entry y close_access_entry son SECURITY DEFINER owned by el writer, VOLATILE, con search_path fijo y EXECUTE solo para la app', async () => {
    const result = await admin.query<{
      proname: string;
      owner: string;
      prosecdef: boolean;
      provolatile: string;
      proconfig: string[] | null;
      app_exec: boolean;
      anon_exec: boolean;
      authenticated_exec: boolean;
      service_role_exec: boolean;
      qr_writer_exec: boolean;
      audit_writer_exec: boolean;
    }>(
      `SELECT p.proname,
              pg_catalog.pg_get_userbyid(p.proowner) AS owner,
              p.prosecdef, p.provolatile, p.proconfig,
              has_function_privilege('ediflow_app', p.oid, 'EXECUTE') AS app_exec,
              has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_exec,
              has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_exec,
              has_function_privilege('ediflow_qr_pass_writer', p.oid, 'EXECUTE') AS qr_writer_exec,
              has_function_privilege('ediflow_operational_audit_writer', p.oid, 'EXECUTE') AS audit_writer_exec
       FROM pg_catalog.pg_proc p
       JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'ediflow_private'
         AND p.proname IN ('register_access_entry', 'close_access_entry')
       ORDER BY p.proname`,
    );

    expect(result.rows.map((row) => row.proname)).toEqual([
      'close_access_entry',
      'register_access_entry',
    ]);

    for (const fn of result.rows) {
      expect(fn.owner).toBe(WRITER);
      expect(fn.prosecdef).toBe(true);
      // VOLATILE: tras esperar el lock compartido, la relectura debe ver el
      // COMMIT del ganador (carrera de doble cierre).
      expect(fn.provolatile).toBe('v');
      expect(fn.proconfig).toContain('search_path=pg_catalog, pg_temp');
      expect(fn.app_exec).toBe(true);
      expect(fn.anon_exec).toBe(false);
      expect(fn.authenticated_exec).toBe(false);
      expect(fn.service_role_exec).toBe(false);
      // No se reutilizan los writers QR o administrativo.
      expect(fn.qr_writer_exec).toBe(false);
      expect(fn.audit_writer_exec).toBe(false);
    }
  });

  it('Catálogo · el writer recibe EXECUTE del lock compartido lock_qr_visit y la app lo conserva', async () => {
    const result = await admin.query<{
      writer_exec: boolean;
      app_exec: boolean;
    }>(
      `SELECT has_function_privilege($1, 'ediflow_private.lock_qr_visit(uuid, uuid)', 'EXECUTE') AS writer_exec,
              has_function_privilege('ediflow_app', 'ediflow_private.lock_qr_visit(uuid, uuid)', 'EXECUTE') AS app_exec`,
      [WRITER],
    );

    expect(result.rows[0]).toEqual({ writer_exec: true, app_exec: true });
  });

  it('Catálogo · GRANT UPDATE(closed_at) solo por columna para el writer, sin DELETE, y la app sin escritura directa sobre access_events', async () => {
    const columns = await admin.query<{
      privilege_type: string;
      column_name: string;
    }>(
      `SELECT privilege_type, column_name
       FROM information_schema.column_privileges
       WHERE grantee = $1 AND table_schema = 'public'
         AND table_name = 'access_events'
         AND privilege_type IN ('UPDATE', 'DELETE')
       ORDER BY privilege_type, column_name`,
      [WRITER],
    );

    expect(columns.rows).toEqual([
      { privilege_type: 'UPDATE', column_name: 'closed_at' },
    ]);

    const table = await admin.query<{
      writer_update: boolean;
      writer_delete: boolean;
      app_insert: boolean;
      app_update: boolean;
      app_delete: boolean;
    }>(
      `SELECT has_table_privilege($1, 'public.access_events', 'UPDATE') AS writer_update,
              has_table_privilege($1, 'public.access_events', 'DELETE') AS writer_delete,
              has_table_privilege('ediflow_app', 'public.access_events', 'INSERT') AS app_insert,
              has_table_privilege('ediflow_app', 'public.access_events', 'UPDATE') AS app_update,
              has_table_privilege('ediflow_app', 'public.access_events', 'DELETE') AS app_delete`,
      [WRITER],
    );

    expect(table.rows[0]).toEqual({
      writer_update: false,
      writer_delete: false,
      app_insert: false,
      app_update: false,
      app_delete: false,
    });
  });

  it('Catálogo · visits_app_update_guard sigue habilitado sobre enforce_visit_app_update', async () => {
    const result = await admin.query<{
      tgname: string;
      tgenabled: string;
      proname: string;
    }>(
      `SELECT t.tgname, t.tgenabled, p.proname
       FROM pg_catalog.pg_trigger t
       JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
       JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
       WHERE NOT t.tgisinternal
         AND c.relname = 'visits'
         AND t.tgname = 'visits_app_update_guard'`,
    );

    expect(result.rows).toEqual([
      {
        tgname: 'visits_app_update_guard',
        tgenabled: 'O',
        proname: 'enforce_visit_app_update',
      },
    ]);
  });

  // -----------------------------------------------
  // R-ACC-11 · entrada
  // -----------------------------------------------

  it('R-ACC-11 · register_access_entry registra la entrada con el validador del pase y deja la visita en_curso', async () => {
    const visitId = randomUUID();
    const passId = randomUUID();
    const usedAt = new Date(Date.now() - 30 * 60_000);
    await seedVisit(visitId, { status: 'programada', window: 'today' });
    await seedPass(passId, visitId, {
      status: 'usado',
      usedAt,
      usedByStaffId: ids.porterAStaff,
    });

    const row = await asApp(porterAClaims, (client) =>
      callRegister(client, passId),
    );

    expect(row.result).toBe('registered');
    expect(row.reason).toBeNull();
    if (!row.entry_id || !row.occurred_at) {
      throw new Error(
        'La entrada registrada debe devolver entry_id y occurred_at',
      );
    }

    const entry = await accessEventRow(row.entry_id);
    if (!entry) {
      throw new Error('La entrada debe quedar persistida tras el COMMIT');
    }
    expect(entry).toMatchObject({
      org_id: ids.org,
      building_id: ids.building,
      unit_id: ids.unit,
      pass_id: passId,
      staff_id: ids.porterAStaff,
      direction: 'in',
      closed_at: null,
    });
    expect(entry.occurred_at.getTime()).toBe(row.occurred_at.getTime());
    expect(await visitStatus(visitId)).toBe('en_curso');
  });

  it('R-ACC-11 · register_access_entry sin turno vigente rechaza con no_active_shift y sin escrituras', async () => {
    const visitId = randomUUID();
    const passId = randomUUID();
    await seedVisit(visitId, { status: 'programada', window: 'today' });
    await seedPass(passId, visitId, {
      status: 'usado',
      usedAt: new Date(Date.now() - 30 * 60_000),
      usedByStaffId: ids.porterAStaff,
    });
    const before = await countAccessEvents();

    const row = await asApp(porterCClaims, (client) =>
      callRegister(client, passId),
    );

    expect(row).toMatchObject({
      result: 'rejected',
      reason: 'no_active_shift',
      entry_id: null,
      occurred_at: null,
    });
    expect(await countAccessEvents()).toBe(before);
    expect(await accessEventsOfPass(passId)).toHaveLength(0);
    expect(await visitStatus(visitId)).toBe('programada');
  });

  // -----------------------------------------------
  // R-ACC-12 · cierre
  // -----------------------------------------------

  it('R-ACC-12 · close_access_entry cierra la entrada, inserta la salida con el mismo instante y finaliza la visita', async () => {
    const visitId = randomUUID();
    const passId = randomUUID();
    const entryId = randomUUID();
    const occurredAt = new Date(Date.now() - 30 * 60_000);
    await seedVisit(visitId, { status: 'en_curso', window: 'today' });
    await seedPass(passId, visitId, {
      status: 'usado',
      usedAt: occurredAt,
      usedByStaffId: ids.porterAStaff,
    });
    await seedEntry(entryId, passId, {
      staffId: ids.porterAStaff,
      occurredAt,
    });

    const row = await asApp(porterAClaims, (client) =>
      callClose(client, entryId),
    );

    expect(row.result).toBe('closed');
    expect(row.reason).toBeNull();
    expect(row.entry_id).toBe(entryId);
    if (!row.exit_id || !row.occurred_at) {
      throw new Error(
        'El cierre debe devolver exit_id y el instante de cierre',
      );
    }

    const entry = await accessEventRow(entryId);
    const exit = await accessEventRow(row.exit_id);
    if (!entry || !exit || !entry.closed_at) {
      throw new Error('Deben persistir la entrada cerrada y la fila out');
    }
    // El instante del cierre es único: closed_at de la entrada, occurred_at de
    // la salida y el devuelto por la función son el mismo valor.
    expect(entry.closed_at.getTime()).toBe(row.occurred_at.getTime());
    expect(exit.occurred_at.getTime()).toBe(entry.closed_at.getTime());
    expect(entry.occurred_at.getTime()).toBe(occurredAt.getTime());
    expect(exit).toMatchObject({
      org_id: ids.org,
      building_id: ids.building,
      unit_id: ids.unit,
      pass_id: passId,
      staff_id: ids.porterAStaff,
      direction: 'out',
      closed_at: null,
    });
    expect(await visitStatus(visitId)).toBe('finalizada');
    expect(await accessEventsOfPass(passId)).toHaveLength(2);
  });

  it('R-ACC-12 · close_access_entry con ID inexistente recibe el rechazo genérico sin mutaciones', async () => {
    const before = await countAccessEvents();

    const row = await asApp(porterAClaims, (client) =>
      callClose(client, randomUUID()),
    );

    expect(row).toMatchObject({
      result: 'rejected',
      reason: 'not_found',
      entry_id: null,
      exit_id: null,
      occurred_at: null,
    });
    expect(await countAccessEvents()).toBe(before);
  });

  it('R-ACC-12 · close_access_entry con ID de otra organización recibe el mismo rechazo, sin fuga ni mutaciones', async () => {
    const visitId = randomUUID();
    const passId = randomUUID();
    const entryId = randomUUID();
    const occurredAt = new Date(Date.now() - 30 * 60_000);
    await seedVisit(visitId, {
      orgId: ids.otherOrg,
      buildingId: ids.otherOrgBuilding,
      unitId: ids.otherOrgUnit,
      personId: ids.otherOrgPerson,
      status: 'en_curso',
      window: 'today',
    });
    await seedPass(passId, visitId, {
      status: 'usado',
      usedAt: occurredAt,
      usedByStaffId: ids.otherOrgStaff,
    });
    await seedEntry(entryId, passId, {
      staffId: ids.otherOrgStaff,
      occurredAt,
    });
    const before = await countAccessEvents();

    const row = await asApp(porterAClaims, (client) =>
      callClose(client, entryId),
    );

    // Mismo rechazo que el ID inexistente: no hay oráculo entre organizaciones.
    expect(row).toMatchObject({
      result: 'rejected',
      reason: 'not_found',
      entry_id: null,
      exit_id: null,
    });
    expect(await countAccessEvents()).toBe(before);
    expect((await accessEventRow(entryId))?.closed_at).toBeNull();
    expect(await accessEventsOfPass(passId)).toHaveLength(1);
  });

  it('R-ACC-12 · close_access_entry con ID de una fila out recibe el mismo rechazo, sin 23514 ni mutaciones', async () => {
    // Estado realista: entrada ya cerrada, salida ya registrada, visita
    // finalizada. Un cierre ingenuo sobre la fila out violaría el CHECK
    // access_events_valid_closure (23514): el contrato exige rechazo tipado.
    const visitId = randomUUID();
    const passId = randomUUID();
    const entryId = randomUUID();
    const exitId = randomUUID();
    const occurredAt = new Date(Date.now() - 30 * 60_000);
    const closedAt = new Date(Date.now() - 10 * 60_000);
    await seedVisit(visitId, { status: 'finalizada', window: 'today' });
    await seedPass(passId, visitId, {
      status: 'usado',
      usedAt: occurredAt,
      usedByStaffId: ids.porterAStaff,
    });
    await seedEntry(entryId, passId, {
      staffId: ids.porterAStaff,
      occurredAt,
      closedAt,
    });
    await seedEntry(exitId, passId, {
      staffId: ids.porterAStaff,
      direction: 'out',
      occurredAt: closedAt,
    });
    const before = await countAccessEvents();

    const row = await asApp(porterAClaims, (client) =>
      callClose(client, exitId),
    );

    expect(row).toMatchObject({
      result: 'rejected',
      reason: 'not_found',
      entry_id: null,
      exit_id: null,
    });
    expect(await countAccessEvents()).toBe(before);
    expect((await accessEventRow(exitId))?.closed_at).toBeNull();
    expect((await accessEventRow(entryId))?.closed_at?.getTime()).toBe(
      closedAt.getTime(),
    );
    expect(await visitStatus(visitId)).toBe('finalizada');
  });

  it('R-ACC-12 · close_access_entry con ID ya cerrado recibe el mismo rechazo, sin segunda salida ni 23505', async () => {
    // Un segundo cierre ingenuo insertaría otra fila out del mismo pase y
    // violaría el índice único (pass_id, direction) con 23505.
    const visitId = randomUUID();
    const passId = randomUUID();
    const entryId = randomUUID();
    const exitId = randomUUID();
    const occurredAt = new Date(Date.now() - 30 * 60_000);
    const closedAt = new Date(Date.now() - 10 * 60_000);
    await seedVisit(visitId, { status: 'finalizada', window: 'today' });
    await seedPass(passId, visitId, {
      status: 'usado',
      usedAt: occurredAt,
      usedByStaffId: ids.porterAStaff,
    });
    await seedEntry(entryId, passId, {
      staffId: ids.porterAStaff,
      occurredAt,
      closedAt,
    });
    await seedEntry(exitId, passId, {
      staffId: ids.porterAStaff,
      direction: 'out',
      occurredAt: closedAt,
    });
    const before = await countAccessEvents();

    const row = await asApp(porterAClaims, (client) =>
      callClose(client, entryId),
    );

    expect(row).toMatchObject({
      result: 'rejected',
      reason: 'not_found',
      entry_id: null,
      exit_id: null,
    });
    expect(await countAccessEvents()).toBe(before);
    expect(await accessEventsOfPass(passId)).toHaveLength(2);
    expect((await accessEventRow(entryId))?.closed_at?.getTime()).toBe(
      closedAt.getTime(),
    );
    expect(await visitStatus(visitId)).toBe('finalizada');
  });

  it('R-ACC-12 · doble cierre concurrente tiene un solo ganador y una sola salida', async () => {
    const visitId = randomUUID();
    const passId = randomUUID();
    const entryId = randomUUID();
    const occurredAt = new Date(Date.now() - 30 * 60_000);
    await seedVisit(visitId, { status: 'en_curso', window: 'today' });
    await seedPass(passId, visitId, {
      status: 'usado',
      usedAt: occurredAt,
      usedByStaffId: ids.porterAStaff,
    });
    await seedEntry(entryId, passId, {
      staffId: ids.porterAStaff,
      occurredAt,
    });

    const [first, second] = await Promise.all([
      asApp(porterAClaims, (client) => callClose(client, entryId), app),
      asApp(porterBClaims, (client) => callClose(client, entryId), appB),
    ]);

    expect([first.result, second.result].sort()).toEqual([
      'closed',
      'rejected',
    ]);
    const rejected = first.result === 'rejected' ? first : second;
    expect(rejected).toMatchObject({ reason: 'not_found', exit_id: null });

    const events = await accessEventsOfPass(passId);
    expect(events).toHaveLength(2);
    const entry = events.find((event) => event.direction === 'in');
    const exit = events.find((event) => event.direction === 'out');
    if (!entry || !exit || !entry.closed_at) {
      throw new Error('Debe existir una entrada cerrada y una sola salida');
    }
    expect(exit.occurred_at.getTime()).toBe(entry.closed_at.getTime());
    expect(await visitStatus(visitId)).toBe('finalizada');
  });

  it('R-ACC-12 · cierre tardío después de valid_to y del día local con turno vigente cierra y finaliza', async () => {
    // Ventana de ayer (outside): ni la visita ni el pase solapan el día local
    // vigente. Solo el turno del porter es actual. La policy SELECT del writer
    // debe permitir resolver la visita en_curso fuera de día porque
    // lock_qr_visit es SECURITY INVOKER.
    const visitId = randomUUID();
    const passId = randomUUID();
    const entryId = randomUUID();
    const occurredAt = new Date(Date.now() - 48 * HOUR_MS);
    await seedVisit(visitId, { status: 'en_curso', window: 'outside' });
    await seedPass(passId, visitId, {
      status: 'usado',
      usedAt: occurredAt,
      usedByStaffId: ids.porterAStaff,
    });
    await seedEntry(entryId, passId, {
      staffId: ids.porterAStaff,
      occurredAt,
    });

    const row = await asApp(porterAClaims, (client) =>
      callClose(client, entryId),
    );

    expect(row.result).toBe('closed');
    expect(row.reason).toBeNull();
    if (!row.exit_id || !row.occurred_at) {
      throw new Error('El cierre tardío debe devolver exit_id e instante');
    }
    const entry = await accessEventRow(entryId);
    const exit = await accessEventRow(row.exit_id);
    if (!entry || !exit || !entry.closed_at) {
      throw new Error('Deben persistir la entrada cerrada y la salida tardía');
    }
    // No se reescribe el instante del ingreso original.
    expect(entry.occurred_at.getTime()).toBe(occurredAt.getTime());
    expect(exit.occurred_at.getTime()).toBe(entry.closed_at.getTime());
    expect(await visitStatus(visitId)).toBe('finalizada');
  });

  it('R-ACC-12 · close_access_entry sin turno vigente rechaza con no_active_shift y sin mutaciones', async () => {
    const visitId = randomUUID();
    const passId = randomUUID();
    const entryId = randomUUID();
    const occurredAt = new Date(Date.now() - 30 * 60_000);
    await seedVisit(visitId, { status: 'en_curso', window: 'today' });
    await seedPass(passId, visitId, {
      status: 'usado',
      usedAt: occurredAt,
      usedByStaffId: ids.porterAStaff,
    });
    await seedEntry(entryId, passId, {
      staffId: ids.porterAStaff,
      occurredAt,
    });
    const before = await countAccessEvents();

    const row = await asApp(porterCClaims, (client) =>
      callClose(client, entryId),
    );

    expect(row).toMatchObject({
      result: 'rejected',
      reason: 'no_active_shift',
      entry_id: null,
      exit_id: null,
    });
    expect(await countAccessEvents()).toBe(before);
    expect((await accessEventRow(entryId))?.closed_at).toBeNull();
    expect(await accessEventsOfPass(passId)).toHaveLength(1);
    expect(await visitStatus(visitId)).toBe('en_curso');
  });

  // -----------------------------------------------
  // Trigger por rol sobre visits
  // -----------------------------------------------

  it('P-01 · la app no puede llevar una visita programada a en_curso por UPDATE directo (42501)', async () => {
    const visitId = randomUUID();
    await seedVisit(visitId, { status: 'programada', window: 'today' });

    await expect(
      asApp(residentClaims, (client) =>
        client.query('UPDATE public.visits SET status = $1 WHERE id = $2', [
          'en_curso',
          visitId,
        ]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await visitStatus(visitId)).toBe('programada');
  });

  it('P-01 · la app no puede llevar una visita programada a finalizada por UPDATE directo (42501)', async () => {
    const visitId = randomUUID();
    await seedVisit(visitId, { status: 'programada', window: 'today' });

    await expect(
      asApp(residentClaims, (client) =>
        client.query('UPDATE public.visits SET status = $1 WHERE id = $2', [
          'finalizada',
          visitId,
        ]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await visitStatus(visitId)).toBe('programada');
  });

  it('P-01 · el writer no puede llevar programada a finalizada por UPDATE directo (fuera de allowlist, 42501)', async () => {
    // La visita tiene su pase consumido: es exactamente la fila que el camino
    // legítimo de entrada transicionaría, así que el UPDATE llega al trigger.
    const visitId = randomUUID();
    const passId = randomUUID();
    await seedVisit(visitId, { status: 'programada', window: 'today' });
    await seedPass(passId, visitId, {
      status: 'usado',
      usedAt: new Date(Date.now() - 30 * 60_000),
      usedByStaffId: ids.porterAStaff,
    });

    await expect(
      asWriter(porterAClaims, (client) =>
        client.query('UPDATE public.visits SET status = $1 WHERE id = $2', [
          'finalizada',
          visitId,
        ]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await visitStatus(visitId)).toBe('programada');
  });

  it('P-01 · el writer no puede llevar en_curso a cancelada por UPDATE directo (fuera de allowlist, 42501)', async () => {
    const visitId = randomUUID();
    const passId = randomUUID();
    const entryId = randomUUID();
    const occurredAt = new Date(Date.now() - 30 * 60_000);
    await seedVisit(visitId, { status: 'en_curso', window: 'today' });
    await seedPass(passId, visitId, {
      status: 'usado',
      usedAt: occurredAt,
      usedByStaffId: ids.porterAStaff,
    });
    await seedEntry(entryId, passId, {
      staffId: ids.porterAStaff,
      occurredAt,
    });

    await expect(
      asWriter(porterAClaims, (client) =>
        client.query('UPDATE public.visits SET status = $1 WHERE id = $2', [
          'cancelada',
          visitId,
        ]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await visitStatus(visitId)).toBe('en_curso');
    expect((await accessEventRow(entryId))?.closed_at).toBeNull();
  });

  it('P-01 · postgres/seed sigue rechazado por el trigger de visits (42501)', async () => {
    const visitId = randomUUID();
    await seedVisit(visitId, { status: 'programada', window: 'today' });

    await expect(
      admin.query('UPDATE public.visits SET status = $1 WHERE id = $2', [
        'en_curso',
        visitId,
      ]),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await visitStatus(visitId)).toBe('programada');
  });

  // -----------------------------------------------
  // Regresión de guards ED-115 (deben seguir verdes)
  // -----------------------------------------------

  it('Regresión ED-115 · cancelar editando datos a la vez sigue rechazado (42501)', async () => {
    const visitId = randomUUID();
    await seedVisit(visitId, { status: 'programada', window: 'today' });

    await expect(
      asApp(residentClaims, (client) =>
        client.query(
          'UPDATE public.visits SET status = $1, reason = $2 WHERE id = $3',
          ['cancelada', 'cambio indebido', visitId],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await visitStatus(visitId)).toBe('programada');
  });

  it('Regresión ED-115 · editar datos de una visita con pases sigue rechazado (42501)', async () => {
    const visitId = randomUUID();
    const passId = randomUUID();
    await seedVisit(visitId, { status: 'programada', window: 'today' });
    await seedPass(passId, visitId, { status: 'emitido' });

    await expect(
      asApp(residentClaims, (client) =>
        client.query('UPDATE public.visits SET reason = $1 WHERE id = $2', [
          'cambio indebido',
          visitId,
        ]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    const stored = await admin.query<{ reason: string }>(
      'SELECT reason FROM public.visits WHERE id = $1',
      [visitId],
    );
    expect(stored.rows[0]?.reason).toBe('Fixture T-44');
  });

  it('Regresión T-20 · cancelar una visita con pase usado sigue rechazado con 23514', async () => {
    const visitId = randomUUID();
    const passId = randomUUID();
    await seedVisit(visitId, { status: 'programada', window: 'today' });
    await seedPass(passId, visitId, {
      status: 'usado',
      usedAt: new Date(Date.now() - 30 * 60_000),
      usedByStaffId: ids.porterAStaff,
    });

    await expect(
      asApp(residentClaims, (client) =>
        client.query('UPDATE public.visits SET status = $1 WHERE id = $2', [
          'cancelada',
          visitId,
        ]),
      ),
    ).rejects.toMatchObject({ code: '23514' });
    expect(await visitStatus(visitId)).toBe('programada');
  });

  it('Regresión ED-115 · editar datos de una visita sin pases sigue permitido (control)', async () => {
    const visitId = randomUUID();
    await seedVisit(visitId, { status: 'programada', window: 'today' });

    await asApp(residentClaims, (client) =>
      client.query('UPDATE public.visits SET reason = $1 WHERE id = $2', [
        'reason editado T-44',
        visitId,
      ]),
    );

    const stored = await admin.query<{ reason: string }>(
      'SELECT reason FROM public.visits WHERE id = $1',
      [visitId],
    );
    expect(stored.rows[0]?.reason).toBe('reason editado T-44');
  });

  // -----------------------------------------------
  // Escrituras directas sobre access_events
  // -----------------------------------------------

  it('P-01 · la app sigue sin INSERT directo sobre access_events (42501)', async () => {
    await expect(
      asApp(porterAClaims, (client) =>
        client.query(
          `INSERT INTO public.access_events
           (id, org_id, building_id, unit_id, pass_id, staff_id, direction)
           VALUES ($1, $2, $3, $4, $5, $6, 'in')`,
          [
            randomUUID(),
            ids.org,
            ids.building,
            ids.unit,
            randomUUID(),
            ids.porterAStaff,
          ],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('P-01 · la app sigue sin UPDATE directo sobre access_events (42501)', async () => {
    const visitId = randomUUID();
    const passId = randomUUID();
    const entryId = randomUUID();
    const occurredAt = new Date(Date.now() - 30 * 60_000);
    await seedVisit(visitId, { status: 'en_curso', window: 'today' });
    await seedPass(passId, visitId, {
      status: 'usado',
      usedAt: occurredAt,
      usedByStaffId: ids.porterAStaff,
    });
    await seedEntry(entryId, passId, {
      staffId: ids.porterAStaff,
      occurredAt,
    });

    await expect(
      asApp(porterAClaims, (client) =>
        client.query(
          'UPDATE public.access_events SET closed_at = now() WHERE id = $1',
          [entryId],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    expect((await accessEventRow(entryId))?.closed_at).toBeNull();
  });

  it('P-01 · el writer no puede actualizar columnas distintas de closed_at en access_events (42501)', async () => {
    const visitId = randomUUID();
    const passId = randomUUID();
    const entryId = randomUUID();
    const occurredAt = new Date(Date.now() - 30 * 60_000);
    await seedVisit(visitId, { status: 'en_curso', window: 'today' });
    await seedPass(passId, visitId, {
      status: 'usado',
      usedAt: occurredAt,
      usedByStaffId: ids.porterAStaff,
    });
    await seedEntry(entryId, passId, {
      staffId: ids.porterAStaff,
      occurredAt,
    });

    await expect(
      asWriter(porterAClaims, (client) =>
        client.query(
          'UPDATE public.access_events SET occurred_at = now() WHERE id = $1',
          [entryId],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      asWriter(porterAClaims, (client) =>
        client.query(
          'UPDATE public.access_events SET staff_id = $1 WHERE id = $2',
          [ids.porterBStaff, entryId],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });

    const entry = await accessEventRow(entryId);
    expect(entry?.occurred_at.getTime()).toBe(occurredAt.getTime());
    expect(entry?.staff_id).toBe(ids.porterAStaff);
  });

  // -----------------------------------------------
  // Policy SELECT del writer sobre visits
  // -----------------------------------------------

  it('R-ACC-11/R-ACC-12 · la policy SELECT del writer ve el día vigente (incluida programada) y fuera de día solo en_curso', async () => {
    const todayProgramada = randomUUID();
    const outsideEnCurso = randomUUID();
    const tomorrowProgramada = randomUUID();
    const outsideFinalizada = randomUUID();
    const otherOrgVisit = randomUUID();
    await seedVisit(todayProgramada, { status: 'programada', window: 'today' });
    await seedVisit(outsideEnCurso, { status: 'en_curso', window: 'outside' });
    await seedVisit(tomorrowProgramada, {
      status: 'programada',
      window: 'tomorrow',
    });
    await seedVisit(outsideFinalizada, {
      status: 'finalizada',
      window: 'outside',
    });
    await seedVisit(otherOrgVisit, {
      orgId: ids.otherOrg,
      buildingId: ids.otherOrgBuilding,
      unitId: ids.otherOrgUnit,
      personId: ids.otherOrgPerson,
      status: 'programada',
      window: 'today',
    });

    // lock_qr_visit es SECURITY INVOKER: dentro de las funciones del writer la
    // visita debe ser visible bajo el RLS del writer. Esta lectura directa con
    // SET ROLE fija la matriz exacta de la policy.
    const visible = await asWriter(porterAClaims, async (client) => {
      const result = await client.query<{ id: string }>(
        'SELECT id FROM public.visits WHERE id = ANY($1::uuid[])',
        [
          [
            todayProgramada,
            outsideEnCurso,
            tomorrowProgramada,
            outsideFinalizada,
            otherOrgVisit,
          ],
        ],
      );
      return result.rows.map((row) => row.id).sort();
    });

    expect(visible).toEqual([todayProgramada, outsideEnCurso].sort());
  });

  // -----------------------------------------------
  // H1 (ataque 1, output/ed116-t44-attack1.log) · influencia observable del
  // GUC request.access_closing controlado por el llamador sobre el
  // comportamiento de las SECURITY DEFINER del writer.
  //
  // Los diferenciales siembran un estado INCONSISTENTE solo semeable por admin
  // (visita fuera de día + pase con ventana de hoy): prueban el MECANISMO de
  // influencia de sesión sobre la RLS del writer dentro de las funciones, NO la
  // explotabilidad con datos consistentes (con datos consistentes el pase no es
  // visible para el writer y el comando rechaza antes del lock, con o sin GUC).
  // No se presenta como exploit alcanzable por la app.
  // -----------------------------------------------

  // Outcome de un comando ejecutado como app: fila de resultado o error tipado.
  type Outcome<T> =
    | { kind: 'row'; row: T }
    | { kind: 'error'; code?: string; message?: string };

  async function runComoApp<T>(
    claims: Claims,
    command: (client: Client) => Promise<T>,
  ): Promise<Outcome<T>> {
    try {
      const row = await asApp(claims, command);
      return { kind: 'row', row };
    } catch (error) {
      const e = error as { code?: string; message?: string };
      return { kind: 'error', code: e.code, message: e.message };
    }
  }

  // Ejecuta el mismo comando como app dos veces sobre el MISMO estado sembrado:
  // sin GUC previo y con GUC de SESIÓN controlado por el llamador (SET a nivel
  // de sesión: persiste entre transacciones, sonda G1 del atacante; se resetea
  // en finally). Captura el estado persistido después de CADA corrida.
  async function diferencialGuc<T, S>(
    claims: Claims,
    command: (client: Client) => Promise<T>,
    captureState: () => Promise<S>,
  ): Promise<{
    sinGuc: Outcome<T>;
    estadoSinGuc: S;
    conGuc: Outcome<T>;
    estadoConGuc: S;
  }> {
    const sinGuc = await runComoApp(claims, command);
    const estadoSinGuc = await captureState();
    await app.query("SET request.access_closing = 'on'");
    try {
      const conGuc = await runComoApp(claims, command);
      const estadoConGuc = await captureState();
      return { sinGuc, estadoSinGuc, conGuc, estadoConGuc };
    } finally {
      await app.query('RESET request.access_closing');
    }
  }

  // Convierte un pase sembrado con seedPass en el estado inconsistente solo-
  // admin de los diferenciales H1: ventana de HOY (visible para el writer por
  // solape de día) sobre una visita fuera de día, y usado por el staff del
  // porter. Un solo UPDATE de admin sobre el pase ya sembrado: no hay trigger
  // de UPDATE en qr_passes (solo qr_passes_issue_guard, BEFORE INSERT) y los
  // CHECK (período, usado_en_período) se satisfacen con used_at dentro de la
  // ventana de hoy. No duplica el INSERT de seedPass.
  async function makePassHoyUsado(
    passId: string,
    usedAt: Date,
  ): Promise<void> {
    const today = windowIso('today');
    await admin.query(
      `UPDATE public.qr_passes
       SET valid_from = $2::timestamptz, valid_to = $3::timestamptz,
           status = 'usado', used_at = $4::timestamptz, used_by_staff_id = $5
       WHERE id = $1`,
      [passId, today.from, today.to, usedAt, ids.porterAStaff],
    );
  }

  // Línea base fijada de los diferenciales H1 (anti falso-verde): sin GUC del
  // llamador el comando debe fallar por la causa esperada en el lock compartido
  // (la visita no es visible bajo la RLS del writer) y sin escrituras. Si el
  // seed quedara roto y ambos lados fallaran igual por una causa ajena, esta
  // línea base seguiría en rojo en lugar de pasar en verde.
  const H1_BASELINE_LOCK = {
    kind: 'error' as const,
    code: '42501',
    message: 'Lock QR: visita no visible',
  };

  it('H1 register · el mismo register como app se comporta igual con y sin GUC request.access_closing previo del llamador', async () => {
    // Seed admin-only (ver nota de la sección): visita fuera de día programada
    // + pase usado con ventana de hoy. Sin GUC el pase es visible (solape de
    // día) pero la visita no lo es para el writer: el comando debe morir en el
    // lock compartido con 42501 y sin escrituras.
    const visitId = randomUUID();
    const passId = randomUUID();
    await seedVisit(visitId, { status: 'programada', window: 'outside' });
    await seedPass(passId, visitId);
    await makePassHoyUsado(passId, new Date(Date.now() - 30 * 60_000));

    const stateAfter = async () => ({
      visita: await visitStatus(visitId),
      eventosDelPase: (await accessEventsOfPass(passId)).length,
      pase: (
        await admin.query<{ s: string }>(
          'SELECT status::text AS s FROM public.qr_passes WHERE id = $1',
          [passId],
        )
      ).rows[0]?.s,
    });

    const { sinGuc, estadoSinGuc, conGuc, estadoConGuc } =
      await diferencialGuc(
        porterAClaims,
        (client) => callRegister(client, passId),
        stateAfter,
      );

    // Línea base fijada: causa esperada + ausencia de escrituras.
    expect(sinGuc).toEqual(H1_BASELINE_LOCK);
    expect(estadoSinGuc).toEqual({
      visita: 'programada',
      eventosDelPase: 0,
      pase: 'usado',
    });
    // El GUC previo del llamador no puede cambiar resultado ni estado.
    expect(conGuc).toEqual(sinGuc);
    expect(estadoConGuc).toEqual(estadoSinGuc);
  });

  it('H1 close · el mismo close como app se comporta igual con y sin GUC request.access_closing previo del llamador', async () => {
    // Mismo mecanismo por la misma policy (access_writer_visits_select con la
    // rama del GUC): entrada abierta + pase visible (ventana de hoy) + visita
    // fuera de día programada (invisible para el writer sin GUC). Sin GUC el
    // close muere en el lock compartido con 42501 y sin escrituras; con el GUC
    // del llamador la visita se vuelve visible, el flujo cierra la entrada e
    // inserta la salida, y el UPDATE de visits no encuentra la visita en_curso
    // (22023) revirtiendo todo: mismo estado persistido, distinto error.
    const visitId = randomUUID();
    const passId = randomUUID();
    const entryId = randomUUID();
    await seedVisit(visitId, { status: 'programada', window: 'outside' });
    await seedPass(passId, visitId);
    await makePassHoyUsado(passId, new Date(Date.now() - 30 * 60_000));
    await seedEntry(entryId, passId, {
      staffId: ids.porterAStaff,
      occurredAt: new Date(Date.now() - 30 * 60_000),
    });

    const stateAfter = async () => ({
      visita: await visitStatus(visitId),
      eventosDelPase: (await accessEventsOfPass(passId)).length,
      pase: (
        await admin.query<{ s: string }>(
          'SELECT status::text AS s FROM public.qr_passes WHERE id = $1',
          [passId],
        )
      ).rows[0]?.s,
      entradaCerrada: Boolean((await accessEventRow(entryId))?.closed_at),
    });

    const { sinGuc, estadoSinGuc, conGuc, estadoConGuc } =
      await diferencialGuc(
        porterAClaims,
        (client) => callClose(client, entryId),
        stateAfter,
      );

    // Línea base fijada: 42501 en el lock + entrada sigue abierta + sin salida.
    expect(sinGuc).toEqual(H1_BASELINE_LOCK);
    expect(estadoSinGuc).toEqual({
      visita: 'programada',
      eventosDelPase: 1,
      pase: 'usado',
      entradaCerrada: false,
    });
    // El GUC previo del llamador no puede cambiar resultado ni estado.
    expect(conGuc).toEqual(sinGuc);
    expect(estadoConGuc).toEqual(estadoSinGuc);
  });

  it('H1 control · el cierre tardío legítimo sigue cerrando con GUC request.access_closing previo del llamador', async () => {
    const visitId = randomUUID();
    const passId = randomUUID();
    const entryId = randomUUID();
    const occurredAt = new Date(Date.now() - 48 * HOUR_MS);
    await seedVisit(visitId, { status: 'en_curso', window: 'outside' });
    await seedPass(passId, visitId, {
      status: 'usado',
      usedAt: occurredAt,
      usedByStaffId: ids.porterAStaff,
    });
    await seedEntry(entryId, passId, {
      staffId: ids.porterAStaff,
      occurredAt,
    });

    await app.query("SET request.access_closing = 'on'");
    try {
      const row = await asApp(porterAClaims, (client) =>
        callClose(client, entryId),
      );
      expect(row.result).toBe('closed');
      expect(row.reason).toBeNull();
      expect(row.entry_id).toBe(entryId);
      if (!row.exit_id || !row.occurred_at) {
        throw new Error('El cierre tardío debe devolver exit_id e instante');
      }
      const entry = await accessEventRow(entryId);
      const exit = await accessEventRow(row.exit_id);
      if (!entry || !exit || !entry.closed_at) {
        throw new Error('Deben persistir la entrada cerrada y la fila out');
      }
      expect(exit.direction).toBe('out');
      expect(exit.occurred_at.getTime()).toBe(entry.closed_at.getTime());
      expect(row.occurred_at.getTime()).toBe(entry.closed_at.getTime());
      expect(await visitStatus(visitId)).toBe('finalizada');
    } finally {
      await app.query('RESET request.access_closing');
    }
  });
});

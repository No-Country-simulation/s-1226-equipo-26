import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { parse } from 'dotenv';
import { Client } from 'pg';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from 'vitest';

import { assertLocalDatabase } from '../src/config/local-database.js';

// T-05/T-11 (R-ACC-03, R-ACC-06, R-ACC-07; plan §5.4): rol dedicado
// ediflow_qr_pass_writer, guards default deny sin excepción para
// postgres/seed, helper de advisory lock lock_qr_visit(org_id, visit_id),
// cascada de revocación y emisión controlada SECURITY DEFINER owned by el
// writer. T-11 revocó el INSERT directo transitorio de ediflow_app sobre
// qr_passes; conserva los demás grants para T-12/T-20/T-31.
//
// Frontera actual de permisos del writer: SELECTs de validación, UPDATE(status)
// de la cascada y los 10 INSERT de columnas + política INSERT que necesita
// issue_qr_pass. T-14 (SELECT nonce), T-30 (SELECT token_hash/manual_code_hash)
// y T-31 (SELECT de staff/used_by_staff_id, UPDATE used_at/used_by_staff_id,
// EXECUTE can_access_building + extensión de la política UPDATE) ampliaron esos
// permisos en sus propias migraciones. La restricción
// permanente de no leer nonce/hashes ni actualizar used_at es de ediflow_app,
// no del writer. Los guards de emisión se ejercitan bajo el writer con sus
// permisos productivos; los helpers transaccionales solo hacen ROLLBACK y no
// agregan GRANT ni políticas permisivas de fixture.

const WRITER = 'ediflow_qr_pass_writer';
const ROGUE = 'ediflow_t05_rogue';

const ids = {
  org: randomUUID(),
  otherOrg: randomUUID(),
  building: randomUUID(),
  otherBuilding: randomUUID(),
  scopeBuilding: randomUUID(),
  unit: randomUUID(),
  otherUnit: randomUUID(),
  scopeUnit: randomUUID(),
  residentPerson: randomUUID(),
  residentAccount: randomUUID(),
  residentAuth: randomUUID(),
  adminPerson: randomUUID(),
  adminAccount: randomUUID(),
  adminAuth: randomUUID(),
  otherPerson: randomUUID(),
  otherAccount: randomUUID(),
  otherAuth: randomUUID(),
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

const adminClaims: Claims = {
  sub: ids.adminAuth,
  orgId: ids.org,
  roles: ['admin'],
};

const migrationsPath = path.resolve('prisma/migrations');

function claimsJson(claims: Claims): string {
  return JSON.stringify({
    sub: claims.sub,
    role: 'authenticated',
    org_id: claims.orgId,
    app_roles: claims.roles,
  });
}

describe('T-05 · rol QR writer, guards default deny y advisory lock', () => {
  let root: Client;
  let admin: Client;
  let app: Client;
  let databaseName: string;
  let disposableUrl: string;
  let appConnectionString: string;

  beforeAll(async () => {
    const env = parse(readFileSync('.env'));
    const directUrl = process.env.DIRECT_URL ?? env.DIRECT_URL;
    const password =
      process.env.EDIFLOW_APP_DB_PASSWORD ??
      env.EDIFLOW_APP_DB_PASSWORD;

    assertLocalDatabase(directUrl);
    if (!directUrl || !password) {
      throw new Error('Faltan las conexiones locales de prueba');
    }

    root = new Client({ connectionString: directUrl });
    await root.connect();

    databaseName = `ediflow_t05_${randomUUID().replaceAll('-', '')}`;
    await root.query(`CREATE DATABASE "${databaseName}"`);

    const url = new URL(directUrl);
    url.pathname = `/${databaseName}`;
    disposableUrl = url.toString();

    admin = new Client({ connectionString: disposableUrl });
    await admin.connect();

    for (const migration of readdirSync(migrationsPath, {
      withFileTypes: true,
    })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()) {
      await admin.query(
        readFileSync(
          path.join(migrationsPath, migration, 'migration.sql'),
          'utf8',
        ),
      );
    }

    const appUrl = new URL(disposableUrl);
    appUrl.username = 'ediflow_app';
    appUrl.password = encodeURIComponent(password);
    appConnectionString = appUrl.toString();
    app = new Client({ connectionString: appConnectionString });
    await app.connect();

    // Rol no declarado para probar el default deny de los guards. Se crea a
    // nivel de cluster (los roles son globales) y se elimina en afterAll.
    // postgres no es superuser en este cluster: necesita membresía explícita
    // para poder hacer SET ROLE sobre el rol de fixture.
    await admin.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = '${ROGUE}'
        ) THEN
          CREATE ROLE ${ROGUE} WITH NOLOGIN NOSUPERUSER NOCREATEDB
            NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
        END IF;
      END;
      $$;
    `);
    await admin.query(`GRANT ${ROGUE} TO CURRENT_USER`);

    // Grants y políticas permisivas SOLO en esta base desechable: sirven
    // únicamente para llegar hasta el guard y probar que el guard (no los
    // grants ni RLS) rechaza a un rol no declarado. No son producción.
    await admin.query(`
      GRANT USAGE ON SCHEMA public TO ${ROGUE};
      GRANT SELECT, INSERT, UPDATE ON public.qr_passes TO ${ROGUE};
      GRANT SELECT, UPDATE ON public.visits TO ${ROGUE};
      CREATE POLICY t05_rogue_fixture_qr_passes ON public.qr_passes
        FOR ALL TO ${ROGUE} USING (true) WITH CHECK (true);
      CREATE POLICY t05_rogue_fixture_visits ON public.visits
        FOR ALL TO ${ROGUE} USING (true) WITH CHECK (true);
    `);

    await seedBaseFixtures();
  }, 120_000);

  afterAll(async () => {
    await app?.end().catch(() => undefined);
    await admin?.end().catch(() => undefined);

    if (root && databaseName) {
      await root
        .query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`)
        .catch(() => undefined);
    }
    if (root) {
      await root
        .query(`DROP ROLE IF EXISTS ${ROGUE}`)
        .catch(() => undefined);
      await root.end().catch(() => undefined);
    }
  });

  async function seedBaseFixtures(): Promise<void> {
    await admin.query(
      `INSERT INTO public.organizations (id, name) VALUES
       ($1, $2), ($3, $4)`,
      [ids.org, `T-05 ${ids.org}`, ids.otherOrg, `T-05 other ${ids.otherOrg}`],
    );
    await admin.query(
      `INSERT INTO public.roles (code, name, is_active) VALUES
       ('admin', 'Admin T-05', true),
       ('porter', 'Porter T-05', true),
       ('resident', 'Resident T-05', true)`,
    );
    await admin.query(
      `INSERT INTO public.buildings
       (id, org_id, name, address, is_active) VALUES
       ($1, $3, 'Edificio T-05', 'Fixture', true),
       ($2, $4, 'Edificio otra org', 'Fixture', true),
       ($5, $3, 'Edificio sin membresia', 'Fixture', true)`,
      [ids.building, ids.otherBuilding, ids.org, ids.otherOrg, ids.scopeBuilding],
    );
    await admin.query(
      `INSERT INTO public.units
       (id, org_id, building_id, code, is_active) VALUES
       ($1, $3, $5, 'T05-A', true),
       ($2, $4, $6, 'T05-B', true),
       ($7, $3, $8, 'T05-SIN-MEMBRESIA', true)`,
      [
        ids.unit,
        ids.otherUnit,
        ids.org,
        ids.otherOrg,
        ids.building,
        ids.otherBuilding,
        ids.scopeUnit,
        ids.scopeBuilding,
      ],
    );
    await admin.query(
      `INSERT INTO public.people (id, org_id, full_name, is_active) VALUES
       ($1, $4, 'Residente T-05', true),
       ($2, $4, 'Admin T-05', true),
       ($3, $5, 'Otra org T-05', true)`,
      [
        ids.residentPerson,
        ids.adminPerson,
        ids.otherPerson,
        ids.org,
        ids.otherOrg,
      ],
    );
    await admin.query(
      `INSERT INTO public.accounts
       (id, org_id, person_id, auth_user_id, is_active, updated_at) VALUES
       ($1, $4, $5, $6, true, now()),
       ($2, $4, $7, $8, true, now()),
       ($3, $9, $10, $11, true, now())`,
      [
        ids.residentAccount,
        ids.adminAccount,
        ids.otherAccount,
        ids.org,
        ids.residentPerson,
        ids.residentAuth,
        ids.adminPerson,
        ids.adminAuth,
        ids.otherOrg,
        ids.otherPerson,
        ids.otherAuth,
      ],
    );
    await admin.query(
      `INSERT INTO public.account_roles
       (org_id, account_id, role_code) VALUES
       ($1, $2, 'resident'), ($1, $3, 'admin'), ($4, $5, 'resident')`,
      [
        ids.org,
        ids.residentAccount,
        ids.adminAccount,
        ids.otherOrg,
        ids.otherAccount,
      ],
    );
    await admin.query(
      `INSERT INTO public.unit_memberships
       (id, org_id, building_id, unit_id, person_id, role, valid_from, valid_to)
       VALUES ($1, $2, $3, $4, $5, 'tenant', current_date - 1, NULL)`,
      [
        ids.membership,
        ids.org,
        ids.building,
        ids.unit,
        ids.residentPerson,
      ],
    );
  }

  async function seedVisit(
    id: string,
    orgId: string,
    buildingId: string,
    unitId: string,
    personId: string,
    status = 'programada',
  ): Promise<void> {
    // INSERT de visits no tiene guard (solo UPDATE); postgres puede sembrar.
    await admin.query(
      `INSERT INTO public.visits
       (id, org_id, building_id, unit_id, authorized_by_person_id,
        visitor_name, reason, valid_from, valid_to, status)
       VALUES ($1, $2, $3, $4, $5, 'Visita T-05', 'Fixture T-05',
               now() - interval '1 hour', now() + interval '2 hours',
               $6::visit_status)`,
      [id, orgId, buildingId, unitId, personId, status],
    );
  }

  // Setup privilegiado documentado (decisión Kevin 2026-12-21, T-05): los
  // guards de producción son default deny y rechazan también a postgres/seed.
  // Los fixtures históricos de pases se siembran como superusuario con el
  // trigger de emisión deshabilitado SOLO dentro de una transacción de setup:
  // si el seed falla, el ROLLBACK revierte también el DISABLE (DDL
  // transaccional) y todo lo sembrado a medias; el trigger nunca queda
  // deshabilitado. No debilita aserciones: los caminos de app y writer se
  // ejercitan con los triggers activos.
  async function withIssueGuardSuspended<T>(
    fn: () => Promise<T>,
  ): Promise<T> {
    await admin.query('BEGIN');
    try {
      await admin.query(
        'ALTER TABLE public.qr_passes DISABLE TRIGGER qr_passes_issue_guard',
      );
      const result = await fn();
      await admin.query(
        'ALTER TABLE public.qr_passes ENABLE TRIGGER qr_passes_issue_guard',
      );
      await admin.query('COMMIT');
      return result;
    } catch (error) {
      await admin.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  async function seedPass(
    id: string,
    visitId: string,
    status: 'emitido' | 'usado' | 'revocado',
    usedAt: Date | null = null,
  ): Promise<void> {
    await admin.query(
      `INSERT INTO public.qr_passes
       (id, org_id, building_id, unit_id, visit_id, token_hash, nonce,
        manual_code_hash, valid_from, valid_to, used_at, status)
       SELECT $1, v.org_id, v.building_id, v.unit_id, v.id,
              $2, $3, $4, v.valid_from, v.valid_to, $5, $6::qr_pass_status
       FROM public.visits v WHERE v.id = $7`,
      [
        id,
        `t05-token-${id}`,
        `t05-nonce-${id}`,
        `t05-manual-${id}`,
        usedAt,
        status,
        visitId,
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
  ): Promise<T> {
    await app.query('BEGIN');
    try {
      await setClaims(app, claims);
      const result = await fn(app);
      await app.query('COMMIT');
      return result;
    } catch (error) {
      await app.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  // Ejerce el camino del writer reales: SET LOCAL ROLE lo asume el usuario
  // de migración (postgres en esta base desechable), único rol autorizado a
  // hacer SET ROLE sobre ediflow_qr_pass_writer.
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

  async function asRogue<T>(
    fn: (client: Client) => Promise<T>,
  ): Promise<T> {
    await admin.query('BEGIN');
    try {
      await admin.query(`SET LOCAL ROLE ${ROGUE}`);
      const result = await fn(admin);
      await admin.query('COMMIT');
      return result;
    } catch (error) {
      await admin.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  // Ejercita el guard con los permisos productivos de T-11 y revierte la
  // escritura al terminar. No otorga GRANT ni crea políticas de fixture.
  async function asWriterWithRollback<T>(
    claims: Claims,
    fn: (client: Client) => Promise<T>,
  ): Promise<T> {
    await admin.query('BEGIN');
    try {
      await setClaims(admin, claims);
      await admin.query(`SET LOCAL ROLE ${WRITER}`);
      const result = await fn(admin);
      await admin.query('ROLLBACK');
      return result;
    } catch (error) {
      await admin.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  function insertPassSql(
    passId: string,
    visitId: string,
    orgId: string,
    buildingId: string,
    unitId: string,
    validFrom: string,
    validTo: string,
  ): { text: string; values: unknown[] } {
    return {
      // Las 10 columnas del GRANT productivo de T-11; status usa su default
      // 'emitido' y used_at permanece NULL.
      text: `INSERT INTO public.qr_passes
             (id, org_id, building_id, unit_id, visit_id, token_hash, nonce,
              manual_code_hash, valid_from, valid_to)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
                     $9::timestamptz, $10::timestamptz)`,
      values: [
        passId,
        orgId,
        buildingId,
        unitId,
        visitId,
        `t05-token-${passId}`,
        `t05-nonce-${passId}`,
        `t05-manual-${passId}`,
        validFrom,
        validTo,
      ],
    };
  }

  async function passRow(id: string): Promise<{
    status: string;
    used: boolean;
  } | null> {
    const result = await admin.query<{
      status: string;
      used: boolean;
    }>(
      `SELECT status::text AS status, used_at IS NOT NULL AS used
       FROM public.qr_passes WHERE id = $1`,
      [id],
    );
    return result.rows[0] ?? null;
  }

  async function visitStatus(id: string): Promise<string | null> {
    const result = await admin.query<{ status: string }>(
      'SELECT status::text AS status FROM public.visits WHERE id = $1',
      [id],
    );
    return result.rows[0]?.status ?? null;
  }

  // -----------------------------------------------
  // Catálogo: rol, funciones, privileges y políticas
  // -----------------------------------------------

  it('crea ediflow_qr_pass_writer con atributos restringidos y sin membresías indebidas', async () => {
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
  });

  it('la app no puede hacer SET ROLE sobre el writer', async () => {
    await expect(
      app.query(`SET ROLE ${WRITER}`),
    ).rejects.toThrow(/permission denied to set role/i);
  });

  it('registra lock_qr_visit(uuid, uuid) INVOKER VOLATILE con search_path fijo y EXECUTE solo para app y writer', async () => {
    const result = await admin.query<{
      owner: string;
      prosecdef: boolean;
      provolatile: string;
      proconfig: string[] | null;
      args: string;
      app_exec: boolean;
      writer_exec: boolean;
      anon_exec: boolean;
      authenticated_exec: boolean;
      service_role_exec: boolean;
    }>(
      `SELECT pg_catalog.pg_get_userbyid(p.proowner) AS owner,
              p.prosecdef, p.provolatile, p.proconfig,
              pg_catalog.pg_get_function_arguments(p.oid) AS args,
              has_function_privilege('ediflow_app', p.oid, 'EXECUTE') AS app_exec,
              has_function_privilege($1, p.oid, 'EXECUTE') AS writer_exec,
              has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_exec,
              has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_exec
       FROM pg_catalog.pg_proc p
       JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'ediflow_private' AND p.proname = 'lock_qr_visit'`,
      [WRITER],
    );

    expect(result.rows).toHaveLength(1);
    const fn = result.rows[0];
    expect(fn.args).toBe('p_org_id uuid, p_visit_id uuid');
    expect(fn.prosecdef).toBe(false);
    expect(fn.provolatile).toBe('v');
    expect(fn.proconfig).toContain('search_path=pg_catalog, pg_temp');
    expect(fn.app_exec).toBe(true);
    expect(fn.writer_exec).toBe(true);
    expect(fn.anon_exec).toBe(false);
    expect(fn.authenticated_exec).toBe(false);
    expect(fn.service_role_exec).toBe(false);
  });

  it('mantiene los guards INVOKER con search_path fijo y la cascada SECURITY DEFINER owned by el writer', async () => {
    const result = await admin.query<{
      proname: string;
      owner: string;
      prosecdef: boolean;
      proconfig: string[] | null;
      anon_exec: boolean;
      authenticated_exec: boolean;
      service_role_exec: boolean;
    }>(
      `SELECT p.proname,
              pg_catalog.pg_get_userbyid(p.proowner) AS owner,
              p.prosecdef, p.proconfig,
              has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_exec,
              has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_exec
       FROM pg_catalog.pg_proc p
       JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'ediflow_private'
         AND p.proname IN (
           'lock_visit_for_qr_issue',
           'enforce_visit_app_update',
           'revoke_cancelled_visit_passes'
         )
       ORDER BY p.proname`,
    );

    expect(result.rows).toHaveLength(3);
    const byName = new Map(result.rows.map((row) => [row.proname, row]));

    for (const name of [
      'lock_visit_for_qr_issue',
      'enforce_visit_app_update',
    ]) {
      const fn = byName.get(name);
      expect(fn, `falta el guard ${name}`).toBeDefined();
      expect(fn?.prosecdef).toBe(false);
      expect(fn?.proconfig).toContain('search_path=pg_catalog, pg_temp');
      expect(fn?.anon_exec).toBe(false);
      expect(fn?.authenticated_exec).toBe(false);
      expect(fn?.service_role_exec).toBe(false);
    }

    const cascade = byName.get('revoke_cancelled_visit_passes');
    expect(cascade).toBeDefined();
    expect(cascade?.prosecdef).toBe(true);
    expect(cascade?.owner).toBe(WRITER);
    expect(cascade?.proconfig).toContain('search_path=pg_catalog, pg_temp');
    expect(cascade?.anon_exec).toBe(false);
    expect(cascade?.authenticated_exec).toBe(false);
    expect(cascade?.service_role_exec).toBe(false);
  });

  it('conserva los tres triggers con sus nombres y habilitados', async () => {
    const result = await admin.query<{
      tgname: string;
      relname: string;
      tgenabled: string;
      proname: string;
    }>(
      `SELECT t.tgname, c.relname, t.tgenabled, p.proname
       FROM pg_catalog.pg_trigger t
       JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
       JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
       WHERE NOT t.tgisinternal
         AND c.relname IN ('visits', 'qr_passes')
       ORDER BY t.tgname`,
    );

    expect(result.rows).toEqual([
      {
        tgname: 'qr_passes_issue_guard',
        relname: 'qr_passes',
        tgenabled: 'O',
        proname: 'lock_visit_for_qr_issue',
      },
      {
        tgname: 'visits_app_update_guard',
        relname: 'visits',
        tgenabled: 'O',
        proname: 'enforce_visit_app_update',
      },
      {
        tgname: 'visits_revoke_passes_on_cancel',
        relname: 'visits',
        tgenabled: 'O',
        proname: 'revoke_cancelled_visit_passes',
      },
    ]);
  });

  it('otorga al writer solo los permisos de sus funciones controladas: emisión, consumo y cascada, sin UPDATE/DELETE sobre visits', async () => {
    const tablePrivs = await admin.query<{
      visits_update: boolean;
      visits_delete: boolean;
      passes_delete: boolean;
    }>(
      `SELECT
         has_table_privilege($1, 'public.visits', 'UPDATE') AS visits_update,
         has_table_privilege($1, 'public.visits', 'DELETE') AS visits_delete,
         has_table_privilege($1, 'public.qr_passes', 'DELETE') AS passes_delete`,
      [WRITER],
    );
    expect(tablePrivs.rows[0]).toEqual({
      visits_update: false,
      visits_delete: false,
      passes_delete: false,
    });

    const columnPrivs = await admin.query<{
      table_name: string;
      privilege_type: string;
      column_name: string;
    }>(
      `SELECT table_name, privilege_type, column_name
       FROM information_schema.column_privileges
       WHERE grantee = $1 AND table_schema = 'public'
         AND table_name IN ('visits', 'qr_passes', 'staff')
       ORDER BY table_name, privilege_type, column_name`,
      [WRITER],
    );

    // T-05 otorgó UPDATE(status) para la cascada; T-31 añadió used_at y
    // used_by_staff_id solo para el camino controlado de consumo.
    const updates = columnPrivs.rows.filter(
      (row) => row.privilege_type === 'UPDATE',
    );
    expect(updates).toEqual([
      {
        table_name: 'qr_passes',
        privilege_type: 'UPDATE',
        column_name: 'status',
      },
      {
        table_name: 'qr_passes',
        privilege_type: 'UPDATE',
        column_name: 'used_at',
      },
      {
        table_name: 'qr_passes',
        privilege_type: 'UPDATE',
        column_name: 'used_by_staff_id',
      },
    ]);

    // Lectura mínima del writer: T-14 agregó nonce; T-30 agregó los hashes de
    // lookup; T-31 agregó used_by_staff_id para informar el primer consumo.
    // La restricción permanente de no leer nonce/hashes es de ediflow_app
    // (test aparte), NO del writer.
    const selects = columnPrivs.rows
      .filter((row) => row.privilege_type === 'SELECT')
      .map((row) => `${row.table_name}.${row.column_name}`)
      .sort();
    expect(selects).toEqual(
      [
        'qr_passes.building_id',
        'qr_passes.id',
        'qr_passes.manual_code_hash',
        'qr_passes.nonce',
        'qr_passes.org_id',
        'qr_passes.status',
        'qr_passes.token_hash',
        'qr_passes.unit_id',
        'qr_passes.used_at',
        'qr_passes.used_by_staff_id',
        'qr_passes.valid_from',
        'qr_passes.valid_to',
        'qr_passes.visit_id',
        'staff.building_id',
        'staff.id',
        'staff.is_active',
        'staff.org_id',
        'staff.person_id',
        'visits.authorized_by_person_id',
        'visits.building_id',
        'visits.id',
        'visits.org_id',
        'visits.status',
        'visits.unit_id',
        'visits.valid_from',
        'visits.valid_to',
      ].sort(),
    );

    const functionPrivs = await admin.query<{
      can_access_building: boolean;
    }>(
      `SELECT has_function_privilege(
         $1,
         'ediflow_private.can_access_building(uuid, uuid, text)',
         'EXECUTE'
       ) AS can_access_building`,
      [WRITER],
    );
    expect(functionPrivs.rows[0]).toEqual({ can_access_building: true });

    // T-11: issue_qr_pass inserta estas 10 columnas. status usa su default y
    // used_at queda NULL; no se otorga INSERT de ninguna otra columna/tabla.
    const inserts = columnPrivs.rows
      .filter((row) => row.privilege_type === 'INSERT')
      .map((row) => `${row.table_name}.${row.column_name}`)
      .sort();
    expect(inserts).toEqual(
      [
        'qr_passes.id',
        'qr_passes.org_id',
        'qr_passes.building_id',
        'qr_passes.unit_id',
        'qr_passes.visit_id',
        'qr_passes.token_hash',
        'qr_passes.nonce',
        'qr_passes.manual_code_hash',
        'qr_passes.valid_from',
        'qr_passes.valid_to',
      ].sort(),
    );
  });

  it('crea las políticas RLS propias del writer con actor/org desde current_account()', async () => {
    const result = await admin.query<{
      tablename: string;
      policyname: string;
      cmd: string;
    }>(
      `SELECT tablename, policyname, cmd
       FROM pg_catalog.pg_policies
       WHERE schemaname = 'public'
         AND $1 = ANY(roles)
       ORDER BY tablename, policyname`,
      [WRITER],
    );

    // T-05/T-11: lecturas, cascada y emisión; T-31 añadió consumo y la
    // lectura del staff autenticado. No hay políticas permisivas de fixture.
    expect(result.rows).toEqual([
      {
        tablename: 'qr_passes',
        policyname: 'qr_writer_qr_passes_insert',
        cmd: 'INSERT',
      },
      {
        tablename: 'qr_passes',
        policyname: 'qr_writer_qr_passes_select',
        cmd: 'SELECT',
      },
      {
        tablename: 'qr_passes',
        policyname: 'qr_writer_qr_passes_update',
        cmd: 'UPDATE',
      },
      {
        tablename: 'staff',
        policyname: 'qr_writer_staff_select',
        cmd: 'SELECT',
      },
      {
        tablename: 'visits',
        policyname: 'qr_writer_visits_select',
        cmd: 'SELECT',
      },
    ]);
  });

  it('revoca el INSERT QR transitorio de la app y sigue sin exponer nonce/hashes ni UPDATE de used_at', async () => {
    const result = await admin.query<{
      table_name: string;
      privilege_type: string;
      column_name: string;
    }>(
      `SELECT table_name, privilege_type, column_name
       FROM information_schema.column_privileges
       WHERE grantee = 'ediflow_app' AND table_schema = 'public'
         AND table_name IN ('visits', 'qr_passes')
       ORDER BY table_name, privilege_type, column_name`,
    );

    const columns = (table: string, privilege: string): string[] =>
      result.rows
        .filter(
          (row) =>
            row.table_name === table && row.privilege_type === privilege,
        )
        .map((row) => row.column_name)
        .sort();

    // T-11 revocó los 11 column-grants transitorios de ED-113; la emisión
    // solo ocurre mediante issue_qr_pass. T-20 revocó el UPDATE(status): la
    // revocación solo ocurre por la cascada controlada al cancelar la visita.
    expect(columns('qr_passes', 'INSERT')).toEqual([]);
    expect(columns('qr_passes', 'UPDATE')).toEqual([]);
    expect(columns('visits', 'INSERT')).toEqual(
      [
        'id',
        'org_id',
        'building_id',
        'unit_id',
        'authorized_by_person_id',
        'visitor_name',
        'reason',
        'valid_from',
        'valid_to',
        'recurrence',
        'status',
      ].sort(),
    );
    expect(columns('visits', 'UPDATE')).toEqual(
      [
        'visitor_name',
        'reason',
        'valid_from',
        'valid_to',
        'recurrence',
        'status',
      ].sort(),
    );

    // La app sigue sin SELECT de nonce/hashes ni UPDATE de used_at.
    expect(columns('qr_passes', 'SELECT')).not.toContain('nonce');
    expect(columns('qr_passes', 'SELECT')).not.toContain('token_hash');
    expect(columns('qr_passes', 'SELECT')).not.toContain('manual_code_hash');
    expect(columns('qr_passes', 'UPDATE')).not.toContain('used_at');
  });

  // -----------------------------------------------
  // Default deny de roles no declarados
  // -----------------------------------------------

  it('rechaza INSERT de pases de postgres: el guard no tiene excepción para seed', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );
    const passId = randomUUID();
    const insert = insertPassSql(
      passId,
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      new Date(Date.now() + 30 * 60_000).toISOString(),
      new Date(Date.now() + 90 * 60_000).toISOString(),
    );

    await expect(admin.query(insert.text, insert.values)).rejects.toThrow(
      'Rol no autorizado para emitir pases',
    );
    expect(await passRow(passId)).toBeNull();
  });

  it('rechaza UPDATE de visits de postgres: enforce no tiene excepción para seed', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );

    await expect(
      admin.query(
        'UPDATE public.visits SET reason = $1 WHERE id = $2',
        ['intento seed', visitId],
      ),
    ).rejects.toThrow('Rol no autorizado para actualizar visitas');

    expect(await visitStatus(visitId)).toBe('programada');
  });

  it('rechaza en el guard a un rol no declarado aunque tenga grants y política permisiva de fixture', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );

    const passId = randomUUID();
    const insert = insertPassSql(
      passId,
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      new Date(Date.now() + 30 * 60_000).toISOString(),
      new Date(Date.now() + 90 * 60_000).toISOString(),
    );

    await expect(
      asRogue((client) => client.query(insert.text, insert.values)),
    ).rejects.toThrow('Rol no autorizado para emitir pases');
    expect(await passRow(passId)).toBeNull();

    await expect(
      asRogue((client) =>
        client.query(
          'UPDATE public.visits SET reason = $1 WHERE id = $2',
          ['intento rogue', visitId],
        ),
      ),
    ).rejects.toThrow('Rol no autorizado para actualizar visitas');
    expect(await visitStatus(visitId)).toBe('programada');
  });

  it('el writer no puede actualizar visits: ni grant ni camino', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );

    await expect(
      asWriter(residentClaims, (client) =>
        client.query(
          'UPDATE public.visits SET reason = $1 WHERE id = $2',
          ['intento writer', visitId],
        ),
      ),
    ).rejects.toThrow(/permission denied/i);
    expect(await visitStatus(visitId)).toBe('programada');
  });

  // -----------------------------------------------
  // Guard de emisión (lock_visit_for_qr_issue)
  // -----------------------------------------------

  it('T-11 revoca el INSERT directo de la app; el writer emite un pase válido con el guard activo', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );
    const passId = randomUUID();
    const insert = insertPassSql(
      passId,
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      new Date(Date.now() + 30 * 60_000).toISOString(),
      new Date(Date.now() + 90 * 60_000).toISOString(),
    );

    await expect(
      asApp(residentClaims, (client) =>
        client.query(insert.text, insert.values),
      ),
    ).rejects.toThrow(/permission denied for table qr_passes/i);
    expect(await passRow(passId)).toBeNull();

    await asWriter(residentClaims, (client) =>
      client.query(insert.text, insert.values),
    );

    expect(await passRow(passId)).toEqual({ status: 'emitido', used: false });
  });

  it('T-11 revoca el INSERT directo de la app; el guard rechaza bajo el writer una ventana fuera de la del padre', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );
    const passId = randomUUID();
    const insert = insertPassSql(
      passId,
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      new Date(Date.now() + 30 * 60_000).toISOString(),
      new Date(Date.now() + 3 * 60 * 60_000).toISOString(),
    );

    await expect(
      asApp(residentClaims, (client) =>
        client.query(insert.text, insert.values),
      ),
    ).rejects.toThrow(/permission denied for table qr_passes/i);
    await expect(
      asWriterWithRollback(residentClaims, (client) =>
        client.query(insert.text, insert.values),
      ),
    ).rejects.toThrow('Vigencia del pase no autorizada');
    expect(await passRow(passId)).toBeNull();
  });

  // Ramas del guard de ventana: valid_from < parent_from y valid_to <= now(),
  // ejercitadas bajo el writer con sus permisos productivos. El padre siembra
  // ventana now-1h .. now+2h; la app ya no tiene INSERT directo desde T-11.

  it('T-11 revoca el INSERT directo de la app; el guard rechaza bajo el writer un pase que empieza antes que el padre (valid_from < parent_from)', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );
    const passId = randomUUID();
    const insert = insertPassSql(
      passId,
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      new Date(Date.now() - 2 * 60 * 60_000).toISOString(),
      new Date(Date.now() + 60 * 60_000).toISOString(),
    );

    await expect(
      asApp(residentClaims, (client) =>
        client.query(insert.text, insert.values),
      ),
    ).rejects.toThrow(/permission denied for table qr_passes/i);
    await expect(
      asWriterWithRollback(residentClaims, (client) =>
        client.query(insert.text, insert.values),
      ),
    ).rejects.toThrow('Vigencia del pase no autorizada');
    expect(await passRow(passId)).toBeNull();
  });

  it('T-11 revoca el INSERT directo de la app; el guard rechaza bajo el writer un pase ya vencido (valid_to <= now())', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );
    const passId = randomUUID();
    const insert = insertPassSql(
      passId,
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      new Date(Date.now() - 30 * 60_000).toISOString(),
      new Date(Date.now() - 10 * 60_000).toISOString(),
    );

    await expect(
      asApp(residentClaims, (client) =>
        client.query(insert.text, insert.values),
      ),
    ).rejects.toThrow(/permission denied for table qr_passes/i);
    await expect(
      asWriterWithRollback(residentClaims, (client) =>
        client.query(insert.text, insert.values),
      ),
    ).rejects.toThrow('Vigencia del pase no autorizada');
    expect(await passRow(passId)).toBeNull();
  });

  it('el guard rechaza bajo el writer un pase que empieza antes que el padre (valid_from < parent_from)', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );
    const passId = randomUUID();
    const insert = insertPassSql(
      passId,
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      new Date(Date.now() - 2 * 60 * 60_000).toISOString(),
      new Date(Date.now() + 60 * 60_000).toISOString(),
    );

    await expect(
      asWriterWithRollback(residentClaims, (client) =>
        client.query(insert.text, insert.values),
      ),
    ).rejects.toThrow('Vigencia del pase no autorizada');
    expect(await passRow(passId)).toBeNull();
  });

  it('el guard rechaza bajo el writer un pase ya vencido (valid_to <= now())', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );
    const passId = randomUUID();
    const insert = insertPassSql(
      passId,
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      new Date(Date.now() - 30 * 60_000).toISOString(),
      new Date(Date.now() - 10 * 60_000).toISOString(),
    );

    await expect(
      asWriterWithRollback(residentClaims, (client) =>
        client.query(insert.text, insert.values),
      ),
    ).rejects.toThrow('Vigencia del pase no autorizada');
    expect(await passRow(passId)).toBeNull();
  });

  it('T-11 revoca el INSERT directo de la app; el guard rechaza bajo el writer una visita cancelada', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
      'cancelada',
    );
    const passId = randomUUID();
    const insert = insertPassSql(
      passId,
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      new Date(Date.now() + 30 * 60_000).toISOString(),
      new Date(Date.now() + 90 * 60_000).toISOString(),
    );

    await expect(
      asApp(residentClaims, (client) =>
        client.query(insert.text, insert.values),
      ),
    ).rejects.toThrow(/permission denied for table qr_passes/i);
    await expect(
      asWriterWithRollback(residentClaims, (client) =>
        client.query(insert.text, insert.values),
      ),
    ).rejects.toThrow('Visita no disponible para emitir pases');
    expect(await passRow(passId)).toBeNull();
  });

  // El guard se ejercita bajo el writer con los permisos productivos de T-11;
  // asWriterWithRollback no agrega GRANT ni políticas permisivas de fixture.

  it('el guard de emisión acepta bajo el writer un pase válido (INSERT productivo; la fila se revierte con ROLLBACK)', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );
    const passId = randomUUID();
    const insert = insertPassSql(
      passId,
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      new Date(Date.now() + 30 * 60_000).toISOString(),
      new Date(Date.now() + 90 * 60_000).toISOString(),
    );

    const stored = await asWriterWithRollback(
      residentClaims,
      async (client) => {
        await client.query(insert.text, insert.values);
        const readBack = await client.query<{ status: string }>(
          'SELECT status::text AS status FROM public.qr_passes WHERE id = $1',
          [passId],
        );
        return readBack.rows[0]?.status ?? null;
      },
    );

    expect(stored).toBe('emitido');
    // La escritura se revirtió con ROLLBACK: no quedó la fila, se conservan
    // exactamente los permisos productivos y el trigger sigue habilitado.
    expect(await passRow(passId)).toBeNull();
    const residue = await admin.query<{
      grants: number;
      policies: number;
      trigger_enabled: string;
    }>(
      `SELECT
         (SELECT count(*)::int FROM information_schema.column_privileges
           WHERE grantee = $1 AND table_schema = 'public'
             AND table_name = 'qr_passes' AND privilege_type = 'INSERT') AS grants,
         (SELECT count(*)::int FROM pg_catalog.pg_policies
           WHERE schemaname = 'public' AND $1 = ANY(roles)) AS policies,
         (SELECT tgenabled FROM pg_catalog.pg_trigger
           WHERE tgname = 'qr_passes_issue_guard') AS trigger_enabled`,
      [WRITER],
    );
    // Baseline productivo tras T-31: 10 INSERT y 5 políticas. Un GRANT/política
    // residual de fixture elevaría estos conteos y haría fallar el test.
    expect(residue.rows[0]).toEqual({
      grants: 10,
      policies: 5,
      trigger_enabled: 'O',
    });
  });

  it('withIssueGuardSuspended revierte todo el seed si falla a mitad (atomicidad)', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );
    const passId = randomUUID();

    await expect(
      withIssueGuardSuspended(async () => {
        await seedPass(passId, visitId, 'emitido');
        throw new Error('fallo de seed simulado');
      }),
    ).rejects.toThrow('fallo de seed simulado');

    // Con el helper transaccional el ROLLBACK revierte también el primer
    // pase sembrado a medias y el DISABLE del trigger.
    expect(await passRow(passId)).toBeNull();
    const trigger = await admin.query<{ tgenabled: string }>(
      `SELECT tgenabled FROM pg_catalog.pg_trigger
       WHERE tgname = 'qr_passes_issue_guard'`,
    );
    expect(trigger.rows[0]?.tgenabled).toBe('O');
  });

  it('los helpers transaccionales no dejan residuos tras éxito ni tras fallo', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );

    // Éxito con INSERT productivo del writer (se revierte con ROLLBACK).
    const passOk = randomUUID();
    const insertOk = insertPassSql(
      passOk,
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      new Date(Date.now() + 30 * 60_000).toISOString(),
      new Date(Date.now() + 90 * 60_000).toISOString(),
    );
    await asWriterWithRollback(residentClaims, (client) =>
      client.query(insertOk.text, insertOk.values),
    );

    // Fallo en el guard con INSERT productivo (también se revierte).
    const passBad = randomUUID();
    const insertBad = insertPassSql(
      passBad,
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      new Date(Date.now() + 30 * 60_000).toISOString(),
      new Date(Date.now() + 3 * 60 * 60_000).toISOString(),
    );
    await expect(
      asWriterWithRollback(residentClaims, (client) =>
        client.query(insertBad.text, insertBad.values),
      ),
    ).rejects.toThrow('Vigencia del pase no autorizada');

    // Fallo dentro de withIssueGuardSuspended.
    await expect(
      withIssueGuardSuspended(async () => {
        throw new Error('fallo de seed simulado');
      }),
    ).rejects.toThrow('fallo de seed simulado');

    // Ausencia de residuos: ni filas ni trigger deshabilitado; los conteos
    // deben ser exactamente el baseline productivo, sin GRANT/política extra.
    expect(await passRow(passOk)).toBeNull();
    expect(await passRow(passBad)).toBeNull();
    const residue = await admin.query<{
      grants: number;
      policies: number;
      trigger_enabled: string;
    }>(
      `SELECT
         (SELECT count(*)::int FROM information_schema.column_privileges
           WHERE grantee = $1 AND table_schema = 'public'
             AND table_name = 'qr_passes' AND privilege_type = 'INSERT') AS grants,
         (SELECT count(*)::int FROM pg_catalog.pg_policies
           WHERE schemaname = 'public' AND $1 = ANY(roles)) AS policies,
         (SELECT tgenabled FROM pg_catalog.pg_trigger
           WHERE tgname = 'qr_passes_issue_guard') AS trigger_enabled`,
      [WRITER],
    );
    // Baseline productivo tras T-31: 10 INSERT y 5 políticas. Un GRANT/política
    // residual de fixture elevaría estos conteos y haría fallar el test.
    expect(residue.rows[0]).toEqual({
      grants: 10,
      policies: 5,
      trigger_enabled: 'O',
    });
  });

  it('el guard valida también bajo el writer: ventana fuera del padre', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );
    const passId = randomUUID();
    const insert = insertPassSql(
      passId,
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      new Date(Date.now() + 30 * 60_000).toISOString(),
      new Date(Date.now() + 3 * 60 * 60_000).toISOString(),
    );

    await expect(
      asWriterWithRollback(residentClaims, (client) =>
        client.query(insert.text, insert.values),
      ),
    ).rejects.toThrow('Vigencia del pase no autorizada');
    expect(await passRow(passId)).toBeNull();
  });

  it('el guard valida también bajo el writer: padre no programada', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
      'cancelada',
    );
    const passId = randomUUID();
    const insert = insertPassSql(
      passId,
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      new Date(Date.now() + 30 * 60_000).toISOString(),
      new Date(Date.now() + 90 * 60_000).toISOString(),
    );

    await expect(
      asWriterWithRollback(residentClaims, (client) =>
        client.query(insert.text, insert.values),
      ),
    ).rejects.toThrow('Visita no disponible para emitir pases');
    expect(await passRow(passId)).toBeNull();
  });

  it('el guard rechaza bajo el writer una visita de otra org: actor/org desde current_account()', async () => {
    const foreignVisitId = randomUUID();
    await seedVisit(
      foreignVisitId,
      ids.otherOrg,
      ids.otherBuilding,
      ids.otherUnit,
      ids.otherPerson,
    );
    const passId = randomUUID();
    const insert = insertPassSql(
      passId,
      foreignVisitId,
      ids.otherOrg,
      ids.otherBuilding,
      ids.otherUnit,
      new Date(Date.now() + 30 * 60_000).toISOString(),
      new Date(Date.now() + 90 * 60_000).toISOString(),
    );

    await expect(
      asWriterWithRollback(residentClaims, (client) =>
        client.query(insert.text, insert.values),
      ),
    ).rejects.toThrow('Lock QR: organizacion no autorizada');
    expect(await passRow(passId)).toBeNull();
  });

  // -----------------------------------------------
  // Guard de actualización (enforce_visit_app_update)
  // -----------------------------------------------

  it('la app cancela una visita programada propia', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );

    await asApp(residentClaims, (client) =>
      client.query('UPDATE public.visits SET status = $1 WHERE id = $2', [
        'cancelada',
        visitId,
      ]),
    );

    expect(await visitStatus(visitId)).toBe('cancelada');
  });

  it('enforce rechaza la transición programada a en_curso (ED-116 la agregará en su migración)', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );

    await expect(
      asApp(residentClaims, (client) =>
        client.query(
          'UPDATE public.visits SET status = $1 WHERE id = $2',
          ['en_curso', visitId],
        ),
      ),
    ).rejects.toThrow('Transicion de visita no autorizada');
    expect(await visitStatus(visitId)).toBe('programada');
  });

  it('enforce rechaza cancelar editando datos a la vez', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );

    await expect(
      asApp(residentClaims, (client) =>
        client.query(
          'UPDATE public.visits SET status = $1, reason = $2 WHERE id = $3',
          ['cancelada', 'cambio indebido', visitId],
        ),
      ),
    ).rejects.toThrow('No se permite editar datos al cancelar');
    expect(await visitStatus(visitId)).toBe('programada');
  });

  it('enforce rechaza editar datos de una visita que ya tiene pases', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );
    await withIssueGuardSuspended(() =>
      seedPass(randomUUID(), visitId, 'emitido'),
    );

    await expect(
      asApp(residentClaims, (client) =>
        client.query(
          'UPDATE public.visits SET reason = $1 WHERE id = $2',
          ['cambio indebido', visitId],
        ),
      ),
    ).rejects.toThrow('La visita ya tiene pases generados');
  });

  it('enforce permite editar datos de una visita sin pases', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );

    await asApp(residentClaims, (client) =>
      client.query(
        'UPDATE public.visits SET reason = $1 WHERE id = $2',
        ['reason editado', visitId],
      ),
    );

    const result = await admin.query<{ reason: string }>(
      'SELECT reason FROM public.visits WHERE id = $1',
      [visitId],
    );
    expect(result.rows[0].reason).toBe('reason editado');
  });

  // -----------------------------------------------
  // Cascada de revocación al cancelar
  // -----------------------------------------------

  it('la cascada revoca solo los pases emitido del scope exacto cuando la app cancela', async () => {
    const visitId = randomUUID();
    const otherVisitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );
    await seedVisit(
      otherVisitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );

    const passEmitido = randomUUID();
    const passRevocado = randomUUID();
    const passOtroScope = randomUUID();
    await withIssueGuardSuspended(async () => {
      await seedPass(passEmitido, visitId, 'emitido');
      await seedPass(passRevocado, visitId, 'revocado');
      await seedPass(passOtroScope, otherVisitId, 'emitido');
    });

    await asApp(residentClaims, (client) =>
      client.query('UPDATE public.visits SET status = $1 WHERE id = $2', [
        'cancelada',
        visitId,
      ]),
    );

    expect(await visitStatus(visitId)).toBe('cancelada');
    expect(await passRow(passEmitido)).toEqual({
      status: 'revocado',
      used: false,
    });
    expect(await passRow(passRevocado)).toEqual({
      status: 'revocado',
      used: false,
    });
    // Scope exacto: la otra visita de la misma org no se toca.
    expect(await passRow(passOtroScope)).toEqual({
      status: 'emitido',
      used: false,
    });
  });

  // T-20: el pase ya consumido no se revierte cancelando su visita.
  it('la app no puede cancelar una visita con un pase usado', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );
    const passUsado = randomUUID();
    await withIssueGuardSuspended(async () => {
      await seedPass(passUsado, visitId, 'usado', new Date());
    });

    await expect(
      asApp(residentClaims, (client) =>
        client.query('UPDATE public.visits SET status = $1 WHERE id = $2', [
          'cancelada',
          visitId,
        ]),
      ),
    ).rejects.toThrow('No se puede cancelar una visita con pases usados');

    expect(await visitStatus(visitId)).toBe('programada');
    expect(await passRow(passUsado)).toEqual({ status: 'usado', used: true });
  });

  // Este GRANT UPDATE(status) existe porque la función controlada YA existente
  // (la cascada revoke_cancelled_visit_passes, SECURITY DEFINER owned by el
  // writer) lo necesita para ejecutarse; el test verifica que ese Grant y su
  // política funcionan bajo FORCE RLS. Es independiente del INSERT de emisión
  // agregado por T-11 y no lo amplía. T-20 exige que la visita ya esté
  // cancelada: nunca hay revocación individual por el camino del writer.
  it('el writer no revoca un pase si su visita sigue programada', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );
    const passEmitido = randomUUID();
    const passUsado = randomUUID();
    await withIssueGuardSuspended(async () => {
      await seedPass(passEmitido, visitId, 'emitido');
      await seedPass(passUsado, visitId, 'usado', new Date());
    });

    await expect(
      asWriter(residentClaims, (client) =>
        client.query(
          'UPDATE public.qr_passes SET status = $1 WHERE id = ANY($2::uuid[])',
          ['revocado', [passEmitido, passUsado]],
        ),
      ),
    ).rejects.toThrow(/row-level security/i);

    expect(await passRow(passEmitido)).toEqual({
      status: 'emitido',
      used: false,
    });
    // La política USING solo admite emitido: el usado ni siquiera se alcanza.
    expect(await passRow(passUsado)).toEqual({ status: 'usado', used: true });
  });

  async function newAppClient(): Promise<Client> {
    const client = new Client({ connectionString: appConnectionString });
    await client.connect();
    return client;
  }

  async function beginAsApp(client: Client, claims: Claims): Promise<void> {
    await client.query('BEGIN');
    await setClaims(client, claims);
  }

  // -----------------------------------------------
  // Validación del helper de lock (anti-DoS)
  // lock_qr_visit debe validar identidad (current_account, org propia) y
  // existencia/visibilidad del padre bajo RLS ANTES de adquirir el lock:
  // nadie puede retener locks con UUIDs arbitrarios, de otra org,
  // inexistentes o fuera de su scope visible.
  // -----------------------------------------------

  it('la app no puede tomar el lock con una org ajena aunque sus claims sean válidos', async () => {
    const foreignVisitId = randomUUID();
    await seedVisit(
      foreignVisitId,
      ids.otherOrg,
      ids.otherBuilding,
      ids.otherUnit,
      ids.otherPerson,
    );

    await expect(
      asApp(residentClaims, (client) =>
        client.query('SELECT ediflow_private.lock_qr_visit($1, $2)', [
          ids.otherOrg,
          foreignVisitId,
        ]),
      ),
    ).rejects.toThrow('Lock QR: organizacion no autorizada');
  });

  it('la app no puede tomar el lock de una visita inexistente de su org', async () => {
    await expect(
      asApp(residentClaims, (client) =>
        client.query('SELECT ediflow_private.lock_qr_visit($1, $2)', [
          ids.org,
          randomUUID(),
        ]),
      ),
    ).rejects.toThrow('Lock QR: visita no visible');
  });

  it('la app no puede tomar el lock de una visita de su org fuera de su scope visible', async () => {
    // Misma org, pero unidad sin membresía del residente: RLS la oculta.
    const scopeVisitId = randomUUID();
    await seedVisit(
      scopeVisitId,
      ids.org,
      ids.scopeBuilding,
      ids.scopeUnit,
      ids.residentPerson,
    );

    await expect(
      asApp(residentClaims, (client) =>
        client.query('SELECT ediflow_private.lock_qr_visit($1, $2)', [
          ids.org,
          scopeVisitId,
        ]),
      ),
    ).rejects.toThrow('Lock QR: visita no visible');
  });

  it('la app no puede tomar el lock sin claims autenticados', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );

    await app.query('BEGIN');
    try {
      await expect(
        app.query('SELECT ediflow_private.lock_qr_visit($1, $2)', [
          ids.org,
          visitId,
        ]),
      ).rejects.toThrow('Lock QR: organizacion no autorizada');
    } finally {
      await app.query('ROLLBACK').catch(() => undefined);
    }
  });

  it('el helper rechaza p_org_id nulo', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );

    await expect(
      asApp(residentClaims, (client) =>
        client.query('SELECT ediflow_private.lock_qr_visit(NULL, $1)', [
          visitId,
        ]),
      ),
    ).rejects.toThrow('Lock QR: org y visita obligatorios');
  });

  it('el helper rechaza p_visit_id nulo', async () => {
    await expect(
      asApp(residentClaims, (client) =>
        client.query('SELECT ediflow_private.lock_qr_visit($1, NULL)', [
          ids.org,
        ]),
      ),
    ).rejects.toThrow('Lock QR: org y visita obligatorios');
  });

  it('el writer puede tomar el lock de una visita visible de su org', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );

    await asWriter(residentClaims, (client) =>
      client.query('SELECT ediflow_private.lock_qr_visit($1, $2)', [
        ids.org,
        visitId,
      ]),
    );
  });

  it('el writer no puede tomar el lock de una org ajena', async () => {
    const foreignVisitId = randomUUID();
    await seedVisit(
      foreignVisitId,
      ids.otherOrg,
      ids.otherBuilding,
      ids.otherUnit,
      ids.otherPerson,
    );

    await expect(
      asWriter(residentClaims, (client) =>
        client.query('SELECT ediflow_private.lock_qr_visit($1, $2)', [
          ids.otherOrg,
          foreignVisitId,
        ]),
      ),
    ).rejects.toThrow('Lock QR: organizacion no autorizada');
  });

  // -----------------------------------------------
  // Advisory lock lock_qr_visit
  // -----------------------------------------------

  it('lock_qr_visit serializa por (org_id, visit_id) con claims válidos, no bloquea otras visitas y libera al fin de la tx', async () => {
    // Tras la validación anti-DoS el helper exige claims y padre visible:
    // las claves se toman con conexiones reales de la app y visitas
    // sembradas. La propiedad "la org es parte de la clave" ahora la
    // garantiza el propio chequeo de org (nadie puede tomar la clave de
    // otra org: ver tests anti-DoS).
    const visitId = randomUUID();
    const otherVisitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );
    await seedVisit(
      otherVisitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );

    const lockA = await newAppClient();
    const lockB = await newAppClient();

    try {
      await beginAsApp(lockA, residentClaims);
      await lockA.query('SELECT ediflow_private.lock_qr_visit($1, $2)', [
        ids.org,
        visitId,
      ]);

      // Misma clave: bloquea hasta que la otra tx termine.
      await beginAsApp(lockB, residentClaims);
      await lockB.query(`SET LOCAL lock_timeout = '400ms'`);
      await expect(
        lockB.query('SELECT ediflow_private.lock_qr_visit($1, $2)', [
          ids.org,
          visitId,
        ]),
      ).rejects.toThrow(/lock timeout/);
      await lockB.query('ROLLBACK');

      // Otra visita de la misma org: no bloquea.
      await beginAsApp(lockB, residentClaims);
      await lockB.query(`SET LOCAL lock_timeout = '400ms'`);
      await lockB.query('SELECT ediflow_private.lock_qr_visit($1, $2)', [
        ids.org,
        otherVisitId,
      ]);
      await lockB.query('ROLLBACK');

      await lockA.query('COMMIT');

      // Liberado al confirmar: la misma clave vuelve a adquirirse.
      await beginAsApp(lockB, residentClaims);
      await lockB.query(`SET LOCAL lock_timeout = '400ms'`);
      await lockB.query('SELECT ediflow_private.lock_qr_visit($1, $2)', [
        ids.org,
        visitId,
      ]);
      await lockB.query('ROLLBACK');
    } finally {
      await lockA.end().catch(() => undefined);
      await lockB.end().catch(() => undefined);
    }
  });

  it('enforce toma el mismo lock antes de una transición: la cancelación coopera con la emisión', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );

    const lockA = await newAppClient();
    try {
      await beginAsApp(lockA, residentClaims);
      await lockA.query('SELECT ediflow_private.lock_qr_visit($1, $2)', [
        ids.org,
        visitId,
      ]);

      await app.query('BEGIN');
      try {
        await setClaims(app, residentClaims);
        await app.query(`SET LOCAL lock_timeout = '400ms'`);
        await expect(
          app.query(
            'UPDATE public.visits SET status = $1 WHERE id = $2',
            ['cancelada', visitId],
          ),
        ).rejects.toThrow(/lock timeout/);
      } finally {
        await app.query('ROLLBACK').catch(() => undefined);
      }
    } finally {
      await lockA.query('COMMIT').catch(() => undefined);
      await lockA.end().catch(() => undefined);
    }

    // Sin el lock ajeno, la misma cancelación pasa.
    await asApp(residentClaims, (client) =>
      client.query('UPDATE public.visits SET status = $1 WHERE id = $2', [
        'cancelada',
        visitId,
      ]),
    );
    expect(await visitStatus(visitId)).toBe('cancelada');
  });

  it('el guard de emisión del writer toma el mismo lock: no se emite mientras la app mantiene la visita', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );

    const lockA = await newAppClient();
    const passId = randomUUID();
    const insert = insertPassSql(
      passId,
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      new Date(Date.now() + 30 * 60_000).toISOString(),
      new Date(Date.now() + 90 * 60_000).toISOString(),
    );

    try {
      await beginAsApp(lockA, residentClaims);
      await lockA.query('SELECT ediflow_private.lock_qr_visit($1, $2)', [
        ids.org,
        visitId,
      ]);

      await expect(
        asWriter(residentClaims, async (client) => {
          await client.query(`SET LOCAL lock_timeout = '400ms'`);
          await client.query(insert.text, insert.values);
        }),
      ).rejects.toThrow(/lock timeout/);
    } finally {
      await lockA.query('COMMIT').catch(() => undefined);
      await lockA.end().catch(() => undefined);
    }

    expect(await passRow(passId)).toBeNull();

    // Sin el lock ajeno, la misma emisión del writer pasa.
    await asWriter(residentClaims, (client) =>
      client.query(insert.text, insert.values),
    );
    expect(await passRow(passId)).toEqual({ status: 'emitido', used: false });
  });

  // -----------------------------------------------
  // RLS del writer y secretos de la app
  // -----------------------------------------------

  it('el writer solo lee filas de la org de current_account()', async () => {
    const myVisitId = randomUUID();
    const foreignVisitId = randomUUID();
    await seedVisit(
      myVisitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );
    await seedVisit(
      foreignVisitId,
      ids.otherOrg,
      ids.otherBuilding,
      ids.otherUnit,
      ids.otherPerson,
    );
    const myPassId = randomUUID();
    const foreignPassId = randomUUID();
    await withIssueGuardSuspended(async () => {
      await seedPass(myPassId, myVisitId, 'emitido');
      await seedPass(foreignPassId, foreignVisitId, 'emitido');
    });

    const visible = await asWriter(residentClaims, (client) =>
      client.query<{ id: string }>(
        `SELECT id::text AS id FROM public.qr_passes
         WHERE visit_id = ANY($1::uuid[]) ORDER BY id`,
        [[myVisitId, foreignVisitId]],
      ),
    );
    expect(visible.rows.map((row) => row.id)).toEqual([myPassId]);

    const visibleVisits = await asWriter(residentClaims, (client) =>
      client.query<{ id: string }>(
        `SELECT id::text AS id FROM public.visits
         WHERE id = ANY($1::uuid[]) ORDER BY id`,
        [[myVisitId, foreignVisitId]],
      ),
    );
    expect(visibleVisits.rows.map((row) => row.id)).toEqual([myVisitId]);
  });

  // La restricción de no leer nonce/hashes es permanente para ediflow_app
  // (test siguiente), NO para el writer: T-14/T-30 ampliarán sus SELECT en
  // sus migraciones. El estado actual del writer queda fijado como línea base
  // en el test de catálogo de privilegios.
  it('la app sigue sin leer nonce/hashes ni actualizar used_at directamente', async () => {
    const visitId = randomUUID();
    await seedVisit(
      visitId,
      ids.org,
      ids.building,
      ids.unit,
      ids.residentPerson,
    );
    const passId = randomUUID();
    await withIssueGuardSuspended(() => seedPass(passId, visitId, 'emitido'));

    await expect(
      asApp(adminClaims, (client) =>
        client.query('SELECT nonce FROM public.qr_passes LIMIT 1'),
      ),
    ).rejects.toThrow(/permission denied/i);

    await expect(
      asApp(adminClaims, (client) =>
        client.query(
          'UPDATE public.qr_passes SET used_at = now() WHERE id = $1',
          [passId],
        ),
      ),
    ).rejects.toThrow(/permission denied/i);

    expect(await passRow(passId)).toEqual({ status: 'emitido', used: false });
  });
});

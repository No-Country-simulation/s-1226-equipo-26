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

const ids = {
  org: randomUUID(),
  building: randomUUID(),
  unit: randomUUID(),
  residentPerson: randomUUID(),
  residentAccount: randomUUID(),
  residentAuth: randomUUID(),
  porterPerson: randomUUID(),
  porterAccount: randomUUID(),
  porterAuth: randomUUID(),
  staff: randomUUID(),
  shift: randomUUID(),
  membershipYesterday: randomUUID(),
  membershipToday: randomUUID(),
  membershipTomorrow: randomUUID(),
  visitYesterday: randomUUID(),
  visitEarly: randomUUID(),
  visitNoon: randomUUID(),
  visitLate: randomUUID(),
  visitTomorrow: randomUUID(),
};

const visitIds = [
  ids.visitYesterday,
  ids.visitEarly,
  ids.visitNoon,
  ids.visitLate,
  ids.visitTomorrow,
];

// Cadena real de migraciones (incluida T-05) aplicada sobre base desechable.
const migrationsPath = path.resolve('prisma/migrations');

describe('Día local de Argentina (integration)', () => {
  let root: Client;
  let admin: Client;
  let app: Client;
  let seeded = false;
  let databaseName: string;
  let disposableUrl: string;

  beforeAll(async () => {
    const env = parse(readFileSync('.env'));
    const directUrl = process.env.DIRECT_URL ?? env.DIRECT_URL;

    assertLocalDatabase(directUrl);

    if (!directUrl) {
      throw new Error('DIRECT_URL no configurada');
    }

    const url = new URL(directUrl);

    // Esta prueba utiliza exclusivamente Supabase local.
    const expectedPort = process.env.EDIFLOW_TEST_DB_PORT ?? '54322';
    if (url.port !== expectedPort) {
      throw new Error('Puerto de Supabase local incorrecto');
    }

    const password =
      process.env.EDIFLOW_APP_DB_PASSWORD ?? env.EDIFLOW_APP_DB_PASSWORD;

    if (!password) {
      throw new Error('Falta EDIFLOW_APP_DB_PASSWORD');
    }

    // Base desechable con cleanup: la cadena real de migraciones
    // (incluida T-05) se aplica aquí; la base principal no se toca.
    root = new Client({ connectionString: directUrl });
    await root.connect();

    databaseName = `ediflow_t02_${randomUUID().replaceAll(/-/g, "")}`;
    await root.query(`CREATE DATABASE "${databaseName}"`);

    const disposable = new URL(directUrl);
    disposable.pathname = `/${databaseName}`;
    disposableUrl = disposable.toString();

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
          path.join(migrationsPath, migration, "migration.sql"),
          "utf8",
        ),
      );
    }

    // Conectar realmente con el rol restringido sobre la base desechable.
    const appUrl = new URL(disposableUrl);
    appUrl.username = 'ediflow_app';
    appUrl.password = encodeURIComponent(password);
    app = new Client({ connectionString: appUrl.toString() });
    await app.connect();
  }, 120_000);

  afterAll(async () => {
    await app?.end().catch(() => undefined);
    await admin?.end().catch(() => undefined);

    // Cleanup: la base desechable se elimina completa (fixtures incluidos).
    if (root && databaseName) {
      await root
        .query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`)
        .catch(() => undefined);
    }
    await root?.end().catch(() => undefined);
  });

  async function seedPolicyFixtures(): Promise<void> {
    if (seeded) {
      return;
    }

    const dateResult = await app.query<{
      today: string;
      yesterday_start: Date;
      today_start: Date;
      tomorrow_start: Date;
    }>(
      `SELECT
         ediflow_private.local_today()::text AS today,
         ((ediflow_private.local_today() - 1)::timestamp
           AT TIME ZONE ediflow_private.local_timezone()) AS yesterday_start,
         (ediflow_private.local_today()::timestamp
           AT TIME ZONE ediflow_private.local_timezone()) AS today_start,
         ((ediflow_private.local_today() + 1)::timestamp
           AT TIME ZONE ediflow_private.local_timezone()) AS tomorrow_start`,
    );
    const dates = dateResult.rows[0];

    await admin.query('BEGIN');

    try {
      await admin.query(
        'INSERT INTO public.organizations (id, name) VALUES ($1, $2)',
        [ids.org, `T-02 ${ids.org}`],
      );
      await admin.query(
        `INSERT INTO public.buildings
         (id, org_id, name, address, is_active)
         VALUES ($1, $2, 'Edificio T-02', 'Fixture', true)`,
        [ids.building, ids.org],
      );
      await admin.query(
        `INSERT INTO public.units
         (id, org_id, building_id, code, is_active)
         VALUES ($1, $2, $3, $4, true)`,
        [ids.unit, ids.org, ids.building, `T02-${ids.unit}`],
      );
      await admin.query(
        `INSERT INTO public.people
         (id, org_id, full_name, is_active)
         VALUES
           ($1, $2, 'Residente T-02', true),
           ($3, $2, 'Porter T-02', true)`,
        [ids.residentPerson, ids.org, ids.porterPerson],
      );
      await admin.query(
        `INSERT INTO public.accounts
         (id, org_id, person_id, auth_user_id, is_active, updated_at)
         VALUES
           ($1, $2, $3, $4, true, now()),
           ($5, $2, $6, $7, true, now())`,
        [
          ids.residentAccount,
          ids.org,
          ids.residentPerson,
          ids.residentAuth,
          ids.porterAccount,
          ids.porterPerson,
          ids.porterAuth,
        ],
      );

      const roleState = await admin.query<{
        code: string;
        is_active: boolean;
      }>(
        `SELECT code, is_active FROM public.roles
         WHERE code = ANY($1::text[])`,
        [['porter', 'resident']],
      );

      for (const role of roleState.rows) {
        if (!role.is_active) {
          throw new Error(`El rol ${role.code} está inactivo`);
        }
      }

      // En base desechable los roles se siembran aquí (el seed de Prisma no
      // corre); ON CONFLICT los hace idempotentes.
      await admin.query(
        `INSERT INTO public.roles (code, name, is_active)
         VALUES
           ('porter', 'Porter T-02', true),
           ('resident', 'Resident T-02', true)
         ON CONFLICT (code) DO NOTHING`,
      );

      await admin.query(
        `INSERT INTO public.account_roles
         (org_id, account_id, role_code)
         VALUES
           ($1, $2, 'resident'),
           ($1, $3, 'porter')`,
        [ids.org, ids.residentAccount, ids.porterAccount],
      );
      await admin.query(
        `INSERT INTO public.staff
         (id, org_id, building_id, person_id, position, is_active)
         VALUES ($1, $2, $3, $4, 'Porter T-02', true)`,
        [ids.staff, ids.org, ids.building, ids.porterPerson],
      );
      await admin.query(
        `INSERT INTO public.shifts
         (id, org_id, building_id, staff_id, starts_at, ends_at)
         VALUES ($1, $2, $3, $4, now() - interval '1 hour', now() + interval '1 hour')`,
        [ids.shift, ids.org, ids.building, ids.staff],
      );

      await admin.query(
        `INSERT INTO public.unit_memberships
         (id, org_id, building_id, unit_id, person_id, role, valid_from, valid_to)
         VALUES
           ($1, $2, $3, $4, $5, 'tenant',
            $8::date - 1,
            $8::date),
           ($6, $2, $3, $4, $5, 'tenant',
            $8::date,
            $8::date + 1),
           ($7, $2, $3, $4, $5, 'tenant',
            $8::date + 1,
            $8::date + 2)`,
        [
          ids.membershipYesterday,
          ids.org,
          ids.building,
          ids.unit,
          ids.residentPerson,
          ids.membershipToday,
          ids.membershipTomorrow,
          dates.today,
        ],
      );

      await admin.query(
        `WITH fixture_rows AS (
           SELECT $1::uuid AS id,
                  $10::timestamptz + interval '12 hours' AS valid_from,
                  $10::timestamptz + interval '13 hours' AS valid_to
           UNION ALL
           SELECT $2::uuid, $11::timestamptz + interval '1 hour', $11::timestamptz + interval '2 hours'
           UNION ALL
           SELECT $3::uuid, $11::timestamptz + interval '12 hours', $11::timestamptz + interval '13 hours'
           UNION ALL
           SELECT $4::uuid, $11::timestamptz + interval '23 hours', $11::timestamptz + interval '23 hours 30 minutes'
           UNION ALL
           SELECT $5::uuid, $12::timestamptz + interval '12 hours', $12::timestamptz + interval '13 hours'
         )
         INSERT INTO public.visits
         (id, org_id, building_id, unit_id, authorized_by_person_id,
          visitor_name, reason, valid_from, valid_to, status)
         SELECT id, $6, $7, $8, $9, 'Visita ' || id::text,
                'Fixture T-02', valid_from, valid_to, 'programada'
         FROM fixture_rows`,
        [
          ids.visitYesterday,
          ids.visitEarly,
          ids.visitNoon,
          ids.visitLate,
          ids.visitTomorrow,
          ids.org,
          ids.building,
          ids.unit,
          ids.residentPerson,
          dates.yesterday_start,
          dates.today_start,
          dates.tomorrow_start,
        ],
      );

      // Setup privilegiada documentado (decisión Kevin 2026-12-21, T-05): el
      // guard de emisión es default deny y rechaza también a postgres. Los
      // pases históricos se siembran con el trigger deshabilitado SOLO dentro
      // de esta transacción de setup; si algo falla, el ROLLBACK externo
      // revierte el DISABLE (DDL transaccional) y el trigger nunca queda
      // deshabilitado. Las aserciones de T-02 no cambian.
      await admin.query(
        'ALTER TABLE public.qr_passes DISABLE TRIGGER qr_passes_issue_guard',
      );
      try {
        await admin.query(
          `INSERT INTO public.qr_passes
           (id, org_id, building_id, unit_id, visit_id, token_hash,
            nonce, manual_code_hash, valid_from, valid_to, used_at, status)
           SELECT v.id, v.org_id, v.building_id, v.unit_id, v.id,
                  'fixture-token-' || v.id::text,
                  'fixture-nonce-' || v.id::text,
                  'fixture-manual-' || v.id::text,
                  v.valid_from, v.valid_to, NULL, 'emitido'
           FROM public.visits v
           WHERE v.org_id = $1 AND v.id = ANY($2::uuid[])`,
          [ids.org, visitIds],
        );
      } finally {
        // Si el seed falló, la transacción quedó abortada y el ROLLBACK
        // externo ya revierte el DISABLE; el catch solo evita enmascarar
        // el error original en ese camino.
        await admin
          .query(
            'ALTER TABLE public.qr_passes ENABLE TRIGGER qr_passes_issue_guard',
          )
          .catch(() => undefined);
      }

      await admin.query('COMMIT');
      seeded = true;
    } catch (error) {
      await admin.query('ROLLBACK');
      throw error;
    }
  }

  async function withClaims<T>(
    authUserId: string,
    roles: string[],
    operation: () => Promise<T>,
  ): Promise<T> {
    await app.query('BEGIN');

    try {
      const claims = JSON.stringify({
        sub: authUserId,
        role: 'authenticated',
        org_id: ids.org,
        app_roles: roles,
      });

      await app.query(
        `SELECT pg_catalog.set_config(
           'request.jwt.claims', $1, true
         )`,
        [claims],
      );

      const result = await operation();
      await app.query('COMMIT');
      return result;
    } catch (error) {
      await app.query('ROLLBACK');
      throw error;
    }
  }

  it('registra los helpers y limita EXECUTE a los roles autorizados', async () => {
    const result = await app.query<{
      proname: string;
      app_execute: boolean;
      reader_execute: boolean;
      anon_execute: boolean;
      authenticated_execute: boolean;
      service_role_execute: boolean;
    }>(
      `SELECT p.proname,
              has_function_privilege('ediflow_app', p.oid, 'EXECUTE') AS app_execute,
              has_function_privilege('ediflow_rls_reader', p.oid, 'EXECUTE') AS reader_execute,
              has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute,
              has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_execute
       FROM pg_catalog.pg_proc p
       INNER JOIN pg_catalog.pg_namespace n
         ON n.oid = p.pronamespace
       WHERE n.nspname = 'ediflow_private'
         AND p.proname IN ('local_timezone', 'local_today', 'local_day_range')
       ORDER BY p.proname`,
    );

    expect(result.rows).toEqual([
      {
        proname: 'local_day_range',
        app_execute: true,
        reader_execute: true,
        anon_execute: false,
        authenticated_execute: false,
        service_role_execute: false,
      },
      {
        proname: 'local_timezone',
        app_execute: true,
        reader_execute: true,
        anon_execute: false,
        authenticated_execute: false,
        service_role_execute: false,
      },
      {
        proname: 'local_today',
        app_execute: true,
        reader_execute: true,
        anon_execute: false,
        authenticated_execute: false,
        service_role_execute: false,
      },
    ]);
  });

  it('calcula las fronteras ART con p_at fijo', async () => {
    const result = await app.query<{
      timezone: string;
      before_day: string;
      boundary_day: string;
      before_lower: boolean;
      before_upper: boolean;
      boundary_lower: boolean;
      boundary_upper: boolean;
    }>(
      `SELECT
         ediflow_private.local_timezone() AS timezone,
         ediflow_private.local_today('2026-12-21T02:59:00Z'::timestamptz)::text AS before_day,
         ediflow_private.local_today('2026-12-21T03:00:00Z'::timestamptz)::text AS boundary_day,
         lower(ediflow_private.local_day_range('2026-12-21T02:59:00Z'::timestamptz)) =
           '2026-12-20T03:00:00Z'::timestamptz AS before_lower,
         upper(ediflow_private.local_day_range('2026-12-21T02:59:00Z'::timestamptz)) =
           '2026-12-21T03:00:00Z'::timestamptz AS before_upper,
         lower(ediflow_private.local_day_range('2026-12-21T03:00:00Z'::timestamptz)) =
           '2026-12-21T03:00:00Z'::timestamptz AS boundary_lower,
         upper(ediflow_private.local_day_range('2026-12-21T03:00:00Z'::timestamptz)) =
           '2026-12-22T03:00:00Z'::timestamptz AS boundary_upper`,
    );

    expect(result.rows[0]).toEqual({
      timezone: 'America/Argentina/Buenos_Aires',
      before_day: '2026-12-20',
      boundary_day: '2026-12-21',
      before_lower: true,
      before_upper: true,
      boundary_lower: true,
      boundary_upper: true,
    });
  });

  it('muestra solo la membresía vigente según local_today', async () => {
    await seedPolicyFixtures();

    const visible = await withClaims(
      ids.residentAuth,
      ['resident'],
      async () => {
        const result = await app.query<{ id: string }>(
          `SELECT id::text AS id
           FROM public.unit_memberships
           WHERE org_id = $1
           ORDER BY valid_from`,
          [ids.org],
        );
        return result.rows.map((row) => row.id);
      },
    );

    expect(visible).toEqual([ids.membershipToday]);
  });

  it('lista solo residentes con membresía vigente para portería', async () => {
    await seedPolicyFixtures();

    const residents = await withClaims(
      ids.porterAuth,
      ['porter'],
      async () => {
        const result = await app.query<{
          person_id: string;
          unit_id: string;
        }>(
          `SELECT person_id::text, unit_id::text
           FROM ediflow_private.list_porter_residents()`,
        );
        return result.rows;
      },
    );

    expect(residents).toEqual([
      {
        person_id: ids.residentPerson,
        unit_id: ids.unit,
      },
    ]);
  });

  it('filtra visitas y pases de portería por el día local', async () => {
    await seedPolicyFixtures();

    const visible = await withClaims(
      ids.porterAuth,
      ['porter'],
      async () => {
        const visits = await app.query<{ id: string }>(
          `SELECT id::text AS id FROM public.visits
           WHERE org_id = $1 ORDER BY valid_from`,
          [ids.org],
        );
        const passes = await app.query<{ id: string }>(
          `SELECT id::text AS id FROM public.qr_passes
           WHERE org_id = $1 ORDER BY valid_from`,
          [ids.org],
        );

        return {
          visits: visits.rows.map((row) => row.id),
          passes: passes.rows.map((row) => row.id),
        };
      },
    );

    const expectedToday = [
      ids.visitEarly,
      ids.visitNoon,
      ids.visitLate,
    ].sort();

    expect(visible.visits.sort()).toEqual(expectedToday);
    expect(visible.passes.sort()).toEqual(expectedToday);
  });
});

import { randomUUID } from 'node:crypto';

import { Client } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  createDisposableDatabase,
  dropDisposableDatabase,
  migrationSql,
} from './helpers/e2e-database.js';

const CONSUMPTION_MIGRATION = '20261222040000_qr_pass_consumption';

async function withPreMigrationDatabase(
  run: (admin: Client) => Promise<void>,
): Promise<void> {
  const db = await createDisposableDatabase({
    prefix: 'ediflow_t31_migration',
    migrations: { before: CONSUMPTION_MIGRATION },
  });
  try {
    await run(db.admin);
  } finally {
    await dropDisposableDatabase(db);
  }
}

async function seedUsedPass(admin: Client, withSource: boolean) {
  const ids = {
    org: randomUUID(),
    building: randomUUID(),
    unit: randomUUID(),
    resident: randomUUID(),
    porter: randomUUID(),
    staff: randomUUID(),
    visit: randomUUID(),
    pass: randomUUID(),
    access: randomUUID(),
  };

  await admin.query('BEGIN');
  try {
    await admin.query(
      'INSERT INTO public.organizations (id, name) VALUES ($1, $2)',
      [ids.org, `T-31 migration ${ids.org}`],
    );
    await admin.query(
      `INSERT INTO public.buildings
       (id, org_id, name, address, is_active)
       VALUES ($1, $2, 'Migration', 'Fixture', true)`,
      [ids.building, ids.org],
    );
    await admin.query(
      `INSERT INTO public.units
       (id, org_id, building_id, code, is_active)
       VALUES ($1, $2, $3, 'MIG-A', true)`,
      [ids.unit, ids.org, ids.building],
    );
    await admin.query(
      `INSERT INTO public.people (id, org_id, full_name, is_active) VALUES
       ($1, $3, 'Residente migración', true),
       ($2, $3, 'Porter migración', true)`,
      [ids.resident, ids.porter, ids.org],
    );
    await admin.query(
      `INSERT INTO public.staff
       (id, org_id, building_id, person_id, position, is_active)
       VALUES ($1, $2, $3, $4, 'Portería', true)`,
      [ids.staff, ids.org, ids.building, ids.porter],
    );
    await admin.query(
      `INSERT INTO public.visits
       (id, org_id, building_id, unit_id, authorized_by_person_id,
        visitor_name, reason, valid_from, valid_to, status)
       VALUES ($1, $2, $3, $4, $5, 'Visitante', 'Migración',
               now() - interval '2 hours', now() + interval '2 hours',
               'programada')`,
      [ids.visit, ids.org, ids.building, ids.unit, ids.resident],
    );
    await admin.query(
      'ALTER TABLE public.qr_passes DISABLE TRIGGER qr_passes_issue_guard',
    );
    await admin.query(
      `INSERT INTO public.qr_passes
       (id, org_id, building_id, unit_id, visit_id, token_hash, nonce,
        manual_code_hash, valid_from, valid_to, used_at, status)
       SELECT $1, v.org_id, v.building_id, v.unit_id, v.id,
              $2, $3, $4, v.valid_from, v.valid_to,
              now() - interval '30 minutes', 'usado'
       FROM public.visits v WHERE v.id = $5`,
      [
        ids.pass,
        `token-${ids.pass}`,
        `nonce-${ids.pass}`,
        `manual-${ids.pass}`,
        ids.visit,
      ],
    );
    await admin.query(
      'ALTER TABLE public.qr_passes ENABLE TRIGGER qr_passes_issue_guard',
    );

    if (withSource) {
      await admin.query(
        `INSERT INTO public.access_events
         (id, org_id, building_id, unit_id, pass_id, staff_id,
          direction, occurred_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'in',
                 now() - interval '30 minutes')`,
        [
          ids.access,
          ids.org,
          ids.building,
          ids.unit,
          ids.pass,
          ids.staff,
        ],
      );
    }

    await admin.query('COMMIT');
    return ids;
  } catch (error) {
    await admin.query('ROLLBACK');
    throw error;
  }
}

describe('T-31 · migración used_by_staff_id y backfill', () => {
  it('backfill · con access_events.in inequívoco persiste el staff histórico', async () => {
    await withPreMigrationDatabase(async (admin) => {
      const ids = await seedUsedPass(admin, true);

      await admin.query(migrationSql(CONSUMPTION_MIGRATION));

      const stored = await admin.query<{ used_by_staff_id: string }>(
        'SELECT used_by_staff_id FROM public.qr_passes WHERE id = $1',
        [ids.pass],
      );
      expect(stored.rows[0].used_by_staff_id).toBe(ids.staff);
    });
  }, 60_000);

  it('backfill · sin fuente histórica aborta y revierte toda la migración', async () => {
    await withPreMigrationDatabase(async (admin) => {
      await seedUsedPass(admin, false);

      await expect(
        admin.query(migrationSql(CONSUMPTION_MIGRATION)),
      ).rejects.toMatchObject({
        code: '22023',
        message: expect.stringMatching(/sin access_events\.in inequívoco/),
      });
      await admin.query('ROLLBACK');

      const column = await admin.query<{ n: number }>(
        `SELECT count(*)::int AS n
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = 'qr_passes'
           AND column_name = 'used_by_staff_id'`,
      );
      expect(column.rows[0].n).toBe(0);
    });
  }, 60_000);
});

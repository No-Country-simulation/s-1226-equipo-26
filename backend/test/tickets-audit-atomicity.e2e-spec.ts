import { randomUUID } from 'node:crypto';

import { type Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createTicketsRlsTemplate,
  dropTicketsRlsTemplate,
  inTransaction,
  seedFixture,
  withDisposableDatabase,
} from './helpers/tickets-rls.js';

const CREATED_AT = '2099-01-02T03:04:05.678Z';
const UPDATED_AT = '2099-01-02T04:05:06.789Z';
const SLA_DUE_AT = '2099-01-03T03:04:05.678Z';
const COMMENT_CREATED_AT = '2099-01-02T05:06:07.890Z';

interface AdminFixture {
  orgId: string;
  buildingId: string;
  unitId: string;
  personId: string;
  accountId: string;
  authUserId: string;
  ticketId: string;
}

interface SeedOptions {
  ticket?: boolean;
  responsible?: {
    personId: string;
    staffId: string;
  };
}

function createAdminFixture(): AdminFixture {
  return {
    orgId: randomUUID(),
    buildingId: randomUUID(),
    unitId: randomUUID(),
    personId: randomUUID(),
    accountId: randomUUID(),
    authUserId: randomUUID(),
    ticketId: randomUUID(),
  };
}

async function seedAdminFixture(
  admin: Client,
  fixture: AdminFixture,
  options: SeedOptions = {},
): Promise<void> {
  const responsible = options.responsible;
  const withTicket = options.ticket ?? false;
  await seedFixture(admin, async (seed) => {
    await seed.org(fixture.orgId, `T-03 atomicity ${fixture.orgId}`);
    await seed.role('admin', 'Admin atomicity T-03', true);
    await seed.building(
      fixture.buildingId,
      fixture.orgId,
      'Edificio T-03 atomicity',
      'Fixture real',
      true,
    );
    await seed.unit(
      fixture.unitId,
      fixture.orgId,
      fixture.buildingId,
      'T03-ATOMIC',
      true,
    );
    await seed.person(
      fixture.personId,
      fixture.orgId,
      'Admin atomicity T-03',
      true,
    );
    await seed.account(
      fixture.accountId,
      fixture.orgId,
      fixture.personId,
      fixture.authUserId,
    );
    await seed.accountRole(fixture.orgId, fixture.accountId, 'admin');

    if (responsible) {
      await seed.person(
        responsible.personId,
        fixture.orgId,
        'Responsable atomicity T-03',
        true,
      );
      await seed.staff(
        responsible.staffId,
        fixture.orgId,
        fixture.buildingId,
        responsible.personId,
        'Tecnico',
        true,
      );
    }

    if (withTicket) {
      await seed.ticket({
        id: fixture.ticketId,
        orgId: fixture.orgId,
        buildingId: fixture.buildingId,
        unitId: fixture.unitId,
        createdByPersonId: fixture.personId,
        assignedToPersonId: null,
        type: 'incidente',
        priority: 'alta',
        status: 'abierto',
        title: 'Ticket atomicity T-03',
        description: 'Fixture real para rollback de auditoría',
        createdAt: CREATED_AT,
        updatedAt: CREATED_AT,
        slaDueAt: SLA_DUE_AT,
        resolvedAt: null,
      });
    }
  });
}

async function inAdminTransaction<T>(
  app: Client,
  fixture: AdminFixture,
  run: () => Promise<T>,
): Promise<T> {
  return inTransaction(app, async () => {
    await app.query(
      `SELECT pg_catalog.set_config('request.jwt.claims', $1, true)`,
      [
        JSON.stringify({
          sub: fixture.authUserId,
          role: 'authenticated',
          org_id: fixture.orgId,
          app_roles: ['admin'],
        }),
      ],
    );

    const context = await app.query<{
      current_user: string;
      session_user: string;
      person_id: string;
      org_id: string;
      app_roles: string[];
      bypassrls: boolean;
      tickets_rls: boolean;
      comments_rls: boolean;
    }>(
      `SELECT current_user, session_user,
              a.person_id, a.org_id, a.app_roles,
              r.rolbypassrls AS bypassrls,
              pg_catalog.row_security_active('public.tickets'::regclass) AS tickets_rls,
              pg_catalog.row_security_active('public.ticket_comments'::regclass) AS comments_rls
       FROM ediflow_private.current_account() a
       JOIN pg_catalog.pg_roles r ON r.rolname = current_user`,
    );
    expect(context.rows).toEqual([
      {
        current_user: 'ediflow_app',
        session_user: 'ediflow_app',
        person_id: fixture.personId,
        org_id: fixture.orgId,
        app_roles: ['admin'],
        bypassrls: false,
        tickets_rls: true,
        comments_rls: true,
      },
    ]);

    return run();
  });
}

function differentUnitId(realUnitId: string): string {
  let candidate = randomUUID();
  while (candidate === realUnitId) {
    candidate = randomUUID();
  }
  return candidate;
}

async function emitWithFalseUnit(
  app: Client,
  fixture: AdminFixture,
  action: 'created' | 'assigned' | 'status_changed' | 'commented',
  payload: Record<string, unknown>,
): Promise<void> {
  const falseUnitId = differentUnitId(fixture.unitId);
  expect(falseUnitId).not.toBe(fixture.unitId);
  await app.query(
    `SELECT ediflow_private.emit_operational_event(
       $1::uuid, $2::uuid, $3::uuid, $4::uuid,
       'ticket'::text, $5::uuid, $6::text,
       $7::jsonb, NULL::uuid, NULL::uuid
     ) AS id`,
    [
      fixture.orgId,
      fixture.buildingId,
      falseUnitId,
      fixture.personId,
      fixture.ticketId,
      action,
      JSON.stringify(payload),
    ],
  );
}

async function captureError(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error('La emisión con unidad falsa no fue rechazada');
}

function expectScopeError(error: unknown, action: string): void {
  expect(error).toMatchObject({
    code: '42501',
    message: 'Recurso o ambito de auditoria no autorizado',
  });
  const sqlError = error as { code?: string; message?: string };
  console.log(
    `ATOMICITY_SCOPE ${action} ${JSON.stringify({
      code: sqlError.code ?? null,
      message: sqlError.message ?? null,
    })}`,
  );
}

async function expectTicketCount(
  client: Client,
  ticketId: string,
  expected: number,
): Promise<void> {
  const result = await client.query<{ count: number }>(
    `SELECT count(*)::int AS count
     FROM public.tickets
     WHERE id = $1`,
    [ticketId],
  );
  expect(result.rows).toEqual([{ count: expected }]);
}

async function expectCommentCount(
  client: Client,
  commentId: string,
  expected: number,
): Promise<void> {
  const result = await client.query<{ count: number }>(
    `SELECT count(*)::int AS count
     FROM public.ticket_comments
     WHERE id = $1`,
    [commentId],
  );
  expect(result.rows).toEqual([{ count: expected }]);
}

async function expectNoTicketEvents(
  admin: Client,
  ticketId: string,
): Promise<void> {
  const result = await admin.query<{ count: number }>(
    `SELECT count(*)::int AS count
     FROM public.events
     WHERE entity_type = 'ticket'
       AND entity_id = $1`,
    [ticketId],
  );
  expect(result.rows).toEqual([{ count: 0 }]);
}

describe('T-03 · R-TIC-09 · atomicidad de escritura y auditoría', () => {
  beforeAll(createTicketsRlsTemplate, 180_000);
  afterAll(dropTicketsRlsTemplate, 180_000);

  it('R-TIC-09 · created hace ROLLBACK del ticket cuando falla el scope de auditoría', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fixture = createAdminFixture();
      await seedAdminFixture(admin, fixture);

      const error = await captureError(() =>
        inAdminTransaction(app, fixture, async () => {
          const inserted = await app.query(
            `INSERT INTO public.tickets (
               id, org_id, building_id, unit_id, created_by_person_id,
               type, priority, status, title, description,
               created_at, updated_at, sla_due_at
             ) VALUES (
               $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13
             )`,
            [
              fixture.ticketId,
              fixture.orgId,
              fixture.buildingId,
              fixture.unitId,
              fixture.personId,
              'incidente',
              'alta',
              'abierto',
              'Ticket atomicity created',
              'INSERT válido antes de forzar el scope',
              CREATED_AT,
              CREATED_AT,
              SLA_DUE_AT,
            ],
          );
          expect(inserted.rowCount).toBe(1);
          await expectTicketCount(app, fixture.ticketId, 1);

          await emitWithFalseUnit(app, fixture, 'created', {});
        }),
      );

      expectScopeError(error, 'created');
      await expectTicketCount(admin, fixture.ticketId, 0);
      await expectNoTicketEvents(admin, fixture.ticketId);
    });
  }, 180_000);

  it('R-TIC-09 · assigned hace ROLLBACK del responsable y updated_at cuando falla el scope', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fixture = createAdminFixture();
      const responsiblePersonId = randomUUID();
      const responsibleStaffId = randomUUID();
      await seedAdminFixture(admin, fixture, {
        ticket: true,
        responsible: {
          personId: responsiblePersonId,
          staffId: responsibleStaffId,
        },
      });

      const error = await captureError(() =>
        inAdminTransaction(app, fixture, async () => {
          const updated = await app.query(
            `UPDATE public.tickets
             SET assigned_to_person_id = $2,
                 updated_at = $3
             WHERE id = $1`,
            [fixture.ticketId, responsiblePersonId, UPDATED_AT],
          );
          expect(updated.rowCount).toBe(1);

          const visible = await app.query<{
            assigned_to_person_id: string;
            updated_at: Date;
          }>(
            `SELECT assigned_to_person_id::text, updated_at
             FROM public.tickets
             WHERE id = $1`,
            [fixture.ticketId],
          );
          expect(visible.rows).toEqual([
            {
              assigned_to_person_id: responsiblePersonId,
              updated_at: new Date(UPDATED_AT),
            },
          ]);

          await emitWithFalseUnit(app, fixture, 'assigned', {
            assignedToPersonId: responsiblePersonId,
          });
        }),
      );

      expectScopeError(error, 'assigned');
      const stored = await admin.query<{
        assigned_to_person_id: string | null;
        updated_at: Date;
      }>(
        `SELECT assigned_to_person_id::text, updated_at
         FROM public.tickets
         WHERE id = $1`,
        [fixture.ticketId],
      );
      expect(stored.rows).toEqual([
        {
          assigned_to_person_id: null,
          updated_at: new Date(CREATED_AT),
        },
      ]);
      await expectNoTicketEvents(admin, fixture.ticketId);
    });
  }, 180_000);

  it('R-TIC-09 · status_changed hace ROLLBACK del estado y timestamps cuando falla el scope', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fixture = createAdminFixture();
      await seedAdminFixture(admin, fixture, { ticket: true });

      const error = await captureError(() =>
        inAdminTransaction(app, fixture, async () => {
          const updated = await app.query(
            `UPDATE public.tickets
             SET status = 'en_curso',
                 updated_at = $2
             WHERE id = $1`,
            [fixture.ticketId, UPDATED_AT],
          );
          expect(updated.rowCount).toBe(1);

          const visible = await app.query<{
            status: string;
            updated_at: Date;
            resolved_at: Date | null;
          }>(
            `SELECT status::text, updated_at, resolved_at
             FROM public.tickets
             WHERE id = $1`,
            [fixture.ticketId],
          );
          expect(visible.rows).toEqual([
            {
              status: 'en_curso',
              updated_at: new Date(UPDATED_AT),
              resolved_at: null,
            },
          ]);

          await emitWithFalseUnit(app, fixture, 'status_changed', {
            fromStatus: 'abierto',
            toStatus: 'en_curso',
          });
        }),
      );

      expectScopeError(error, 'status_changed');
      const stored = await admin.query<{
        status: string;
        updated_at: Date;
        resolved_at: Date | null;
      }>(
        `SELECT status::text, updated_at, resolved_at
         FROM public.tickets
         WHERE id = $1`,
        [fixture.ticketId],
      );
      expect(stored.rows).toEqual([
        {
          status: 'abierto',
          updated_at: new Date(CREATED_AT),
          resolved_at: null,
        },
      ]);
      await expectNoTicketEvents(admin, fixture.ticketId);
    });
  }, 180_000);

  it('R-TIC-09 · commented hace ROLLBACK del comentario cuando falla el scope', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fixture = createAdminFixture();
      const commentId = randomUUID();
      await seedAdminFixture(admin, fixture, { ticket: true });

      const error = await captureError(() =>
        inAdminTransaction(app, fixture, async () => {
          const inserted = await app.query(
            `INSERT INTO public.ticket_comments (
               id, org_id, building_id, unit_id, ticket_id,
               author_person_id, content, created_at
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              commentId,
              fixture.orgId,
              fixture.buildingId,
              fixture.unitId,
              fixture.ticketId,
              fixture.personId,
              'Comentario válido antes de forzar el scope',
              COMMENT_CREATED_AT,
            ],
          );
          expect(inserted.rowCount).toBe(1);
          await expectCommentCount(app, commentId, 1);

          await emitWithFalseUnit(app, fixture, 'commented', { commentId });
        }),
      );

      expectScopeError(error, 'commented');
      await expectTicketCount(admin, fixture.ticketId, 1);
      await expectCommentCount(admin, commentId, 0);
      await expectNoTicketEvents(admin, fixture.ticketId);
    });
  }, 180_000);
});

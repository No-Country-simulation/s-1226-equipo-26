import { randomUUID } from 'node:crypto';

import { type Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  captureQueryError,
  createTicketsRlsTemplate,
  DEFAULT_TICKET_DATES,
  dropTicketsRlsTemplate,
  seedTicketScenario,
  withDisposableDatabase,
  withVerifiedActor,
  type SeededTicketScenario,
} from './helpers/tickets-rls.js';

const { createdAt: CREATED_AT, updatedAt: UPDATED_AT, slaDueAt: SLA_DUE_AT } =
  DEFAULT_TICKET_DATES;
const COMMENT_CREATED_AT = '2099-01-02T05:06:07.890Z';

function differentUnitId(realUnitId: string): string {
  let candidate = randomUUID();
  while (candidate === realUnitId) {
    candidate = randomUUID();
  }
  return candidate;
}

async function emitWithFalseUnit(
  app: Client,
  fx: SeededTicketScenario<string>,
  action: 'created' | 'assigned' | 'status_changed' | 'commented',
  payload: Record<string, unknown>,
): Promise<void> {
  const falseUnitId = differentUnitId(fx.unitId);
  expect(falseUnitId).not.toBe(fx.unitId);
  await app.query(
    `SELECT ediflow_private.emit_operational_event(
       $1::uuid, $2::uuid, $3::uuid, $4::uuid,
       'ticket'::text, $5::uuid, $6::text,
       $7::jsonb, NULL::uuid, NULL::uuid
     ) AS id`,
    [
      fx.orgId,
      fx.buildingId,
      falseUnitId,
      fx.actor.personId,
      fx.ticketId,
      action,
      JSON.stringify(payload),
    ],
  );
}

function expectScopeError(error: unknown, action: string): void {
  expect(error, `La emisión ${action} con unidad falsa no fue rechazada`).toMatchObject({
    code: '42501',
    message: 'Recurso o ambito de auditoria no autorizado',
  });
}

async function expectRowCount(
  client: Client,
  table: 'public.tickets' | 'public.ticket_comments',
  id: string,
  expected: number,
): Promise<void> {
  const result = await client.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM ${table} WHERE id = $1`,
    [id],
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
      const fx = await seedTicketScenario(admin, {
        label: 'T-03 atomicity created',
        actor: { role: 'admin' },
      });

      const { error } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          const inserted = await app.query(
            `INSERT INTO public.tickets (
               id, org_id, building_id, unit_id, created_by_person_id,
               type, priority, status, title, description,
               created_at, updated_at, sla_due_at
             ) VALUES (
               $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13
             )`,
            [
              fx.ticketId,
              fx.orgId,
              fx.buildingId,
              fx.unitId,
              fx.actor.personId,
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
          await expectRowCount(app, 'public.tickets', fx.ticketId, 1);

          await emitWithFalseUnit(app, fx, 'created', {});
        }),
      );

      expectScopeError(error, 'created');
      await expectRowCount(admin, 'public.tickets', fx.ticketId, 0);
      await expectNoTicketEvents(admin, fx.ticketId);
    });
  }, 180_000);

  it('R-TIC-09 · assigned hace ROLLBACK del responsable y updated_at cuando falla el scope', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const responsiblePersonId = randomUUID();
      const fx = await seedTicketScenario(admin, {
        label: 'T-03 atomicity assigned',
        actor: { role: 'admin' },
        extraPeople: [{ id: responsiblePersonId, staff: { isActive: true } }],
        ticket: true,
      });

      const { error } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          const updated = await app.query(
            `UPDATE public.tickets
             SET assigned_to_person_id = $2,
                 updated_at = $3
             WHERE id = $1`,
            [fx.ticketId, responsiblePersonId, UPDATED_AT],
          );
          expect(updated.rowCount).toBe(1);

          const visible = await app.query<{
            assigned_to_person_id: string;
            updated_at: Date;
          }>(
            `SELECT assigned_to_person_id::text, updated_at
             FROM public.tickets
             WHERE id = $1`,
            [fx.ticketId],
          );
          expect(visible.rows).toEqual([
            {
              assigned_to_person_id: responsiblePersonId,
              updated_at: new Date(UPDATED_AT),
            },
          ]);

          await emitWithFalseUnit(app, fx, 'assigned', {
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
        [fx.ticketId],
      );
      expect(stored.rows).toEqual([
        {
          assigned_to_person_id: null,
          updated_at: new Date(CREATED_AT),
        },
      ]);
      await expectNoTicketEvents(admin, fx.ticketId);
    });
  }, 180_000);

  it('R-TIC-09 · status_changed hace ROLLBACK del estado y timestamps cuando falla el scope', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-03 atomicity status_changed',
        actor: { role: 'admin' },
        ticket: true,
      });

      const { error } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          const updated = await app.query(
            `UPDATE public.tickets
             SET status = 'en_curso',
                 updated_at = $2
             WHERE id = $1`,
            [fx.ticketId, UPDATED_AT],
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
            [fx.ticketId],
          );
          expect(visible.rows).toEqual([
            {
              status: 'en_curso',
              updated_at: new Date(UPDATED_AT),
              resolved_at: null,
            },
          ]);

          await emitWithFalseUnit(app, fx, 'status_changed', {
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
        [fx.ticketId],
      );
      expect(stored.rows).toEqual([
        {
          status: 'abierto',
          updated_at: new Date(CREATED_AT),
          resolved_at: null,
        },
      ]);
      await expectNoTicketEvents(admin, fx.ticketId);
    });
  }, 180_000);

  it('R-TIC-09 · commented hace ROLLBACK del comentario cuando falla el scope', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-03 atomicity commented',
        actor: { role: 'admin' },
        ticket: true,
      });

      const { error } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          const inserted = await app.query(
            `INSERT INTO public.ticket_comments (
               id, org_id, building_id, unit_id, ticket_id,
               author_person_id, content, created_at
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              fx.commentId,
              fx.orgId,
              fx.buildingId,
              fx.unitId,
              fx.ticketId,
              fx.actor.personId,
              'Comentario válido antes de forzar el scope',
              COMMENT_CREATED_AT,
            ],
          );
          expect(inserted.rowCount).toBe(1);
          await expectRowCount(app, 'public.ticket_comments', fx.commentId, 1);

          await emitWithFalseUnit(app, fx, 'commented', {
            commentId: fx.commentId,
          });
        }),
      );

      expectScopeError(error, 'commented');
      await expectRowCount(admin, 'public.tickets', fx.ticketId, 1);
      await expectRowCount(admin, 'public.ticket_comments', fx.commentId, 0);
      await expectNoTicketEvents(admin, fx.ticketId);
    });
  }, 180_000);
});

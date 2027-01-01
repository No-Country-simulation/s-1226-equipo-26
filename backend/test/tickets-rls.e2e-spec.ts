import { randomUUID } from 'node:crypto';

import { type Client, type QueryResult } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  captureQueryError,
  createTicketsRlsTemplate,
  DEFAULT_TICKET_DATES,
  dropTicketsRlsTemplate,
  expectBuildingAccess,
  expectUnitAccess,
  EXPIRED_MEMBERSHIP_WINDOW,
  EXPIRED_SHIFT_WINDOW,
  seedFixture,
  seedTicketScenario,
  VALID_MEMBERSHIP_WINDOW,
  VALID_SHIFT_WINDOW,
  withDisposableDatabase,
  withVerifiedActor,
  type StoredTicket,
} from './helpers/tickets-rls.js';

const {
  createdAt: CREATED_AT,
  updatedAt: UPDATED_AT,
  slaDueAt: SLA_DUE_AT,
  commentCreatedAt: COMMENT_CREATED_AT,
} = DEFAULT_TICKET_DATES;

const INSERT_TICKET_SQL = `
  INSERT INTO public.tickets
    (id, org_id, building_id, unit_id, created_by_person_id,
     type, priority, status, title, description,
     created_at, updated_at, sla_due_at)
  VALUES
    ($1, $2, $3, $4, $5,
     'incidente', 'alta', 'abierto', $6, $7, $8, $9, $10)
`;

const INSERT_COMMENT_SQL = `
  INSERT INTO public.ticket_comments
    (id, org_id, building_id, unit_id, ticket_id,
     author_person_id, content, created_at)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
`;

interface TicketStateRow {
  status: string;
  assigned_to_person_id: string | null;
  created_at: Date;
  updated_at: Date;
  sla_due_at: Date;
  resolved_at: Date | null;
}

function expectWriteWithoutReturning(
  result: QueryResult,
  command: 'INSERT' | 'UPDATE',
): void {
  expect({
    command: result.command,
    rowCount: result.rowCount,
    rows: result.rows,
  }).toEqual({ command, rowCount: 1, rows: [] });
}

async function readTicket(
  client: Client,
  ticketId: string,
): Promise<Array<Omit<StoredTicket, 'unit_id'> & { unit_id: string | null }>> {
  const result = await client.query<
    Omit<StoredTicket, 'unit_id'> & { unit_id: string | null }
  >(
    `SELECT id, org_id, building_id, unit_id, created_by_person_id,
            assigned_to_person_id, type::text AS type,
            priority::text AS priority, status::text AS status,
            title, description, created_at, updated_at, sla_due_at,
            resolved_at
     FROM public.tickets
     WHERE id = $1`,
    [ticketId],
  );
  return result.rows;
}

async function readTicketState(
  client: Client,
  ticketId: string,
): Promise<TicketStateRow[]> {
  const result = await client.query<TicketStateRow>(
    `SELECT status::text AS status, assigned_to_person_id,
            created_at, updated_at, sla_due_at, resolved_at
     FROM public.tickets
     WHERE id = $1`,
    [ticketId],
  );
  return result.rows;
}

async function countRows(
  client: Client,
  table: 'public.tickets' | 'public.ticket_comments',
  id: string,
): Promise<number> {
  const result = await client.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM ${table} WHERE id = $1`,
    [id],
  );
  return result.rows[0]?.n ?? -1;
}

describe('T-02 · R-TIC-02/R-TIC-03/R-TIC-04/R-TIC-08 · grants y RLS de tickets', () => {
  beforeAll(createTicketsRlsTemplate, 180_000);
  afterAll(dropTicketsRlsTemplate, 180_000);

  it('R-TIC-04 · porter con staff activo y turno vigente inserta en su unidad sin RETURNING y admin lee lo persistido', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 RLS porter unit',
        actor: { role: 'porter', shift: VALID_SHIFT_WINDOW },
      });

      const insert = await withVerifiedActor(app, fx.actor, async () => {
        await expectUnitAccess(app, fx.orgId, fx.buildingId, fx.unitId, 'porter', true);
        return app.query(INSERT_TICKET_SQL, [
          fx.ticketId,
          fx.orgId,
          fx.buildingId,
          fx.unitId,
          fx.actor.personId,
          'Ruido en unidad T-02',
          'ticket real para R-TIC-04',
          CREATED_AT,
          CREATED_AT,
          SLA_DUE_AT,
        ]);
      });

      expectWriteWithoutReturning(insert, 'INSERT');
      // La conexión admin sólo verifica después del COMMIT: porter no tiene SELECT.
      // assigned_to_person_id y resolved_at se omiten en el INSERT y deben quedar NULL.
      expect(await readTicket(admin, fx.ticketId)).toEqual([
        {
          id: fx.ticketId,
          org_id: fx.orgId,
          building_id: fx.buildingId,
          unit_id: fx.unitId,
          created_by_person_id: fx.actor.personId,
          assigned_to_person_id: null,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ruido en unidad T-02',
          description: 'ticket real para R-TIC-04',
          created_at: new Date(CREATED_AT),
          updated_at: new Date(CREATED_AT),
          sla_due_at: new Date(SLA_DUE_AT),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-03 · resident con membresía vencida lee por app_tickets_select el ticket que él creó', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 resident propio',
        actor: { role: 'resident', membership: EXPIRED_MEMBERSHIP_WINDOW },
        ticket: { priority: 'media', slaDueAt: '2099-01-05T03:04:05.678Z' },
      });

      await withVerifiedActor(app, fx.actor, async () => {
        await expectUnitAccess(app, fx.orgId, fx.buildingId, fx.unitId, 'resident', false);
        const selected = await app.query<{
          id: string;
          org_id: string;
          building_id: string;
          unit_id: string;
          created_by_person_id: string;
          status: string;
        }>(
          `SELECT id, org_id, building_id, unit_id,
                  created_by_person_id, status::text AS status
           FROM public.tickets
           WHERE id = $1`,
          [fx.ticketId],
        );
        expect(selected.rows).toEqual([
          {
            id: fx.ticketId,
            org_id: fx.orgId,
            building_id: fx.buildingId,
            unit_id: fx.unitId,
            created_by_person_id: fx.actor.personId,
            status: 'abierto',
          },
        ]);
      });
    });
  }, 180_000);

  it('R-TIC-03 · preservación · porter no lee por SELECT ni siquiera un ticket creado por él', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 porter sin select',
        actor: { role: 'porter', shift: VALID_SHIFT_WINDOW },
        ticket: { type: 'mantenimiento' },
      });

      await withVerifiedActor(app, fx.actor, async () => {
        await expectUnitAccess(app, fx.orgId, fx.buildingId, fx.unitId, 'porter', true);
        const selected = await app.query<{ id: string }>(
          'SELECT id FROM public.tickets WHERE id = $1',
          [fx.ticketId],
        );
        expect(selected.rows).toEqual([]);
      });
    });
  }, 180_000);

  it('R-TIC-02 · resident con membresía vigente inserta un ticket en su unidad como ediflow_app sin RETURNING y admin lee lo persistido', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 resident insert',
        actor: { role: 'resident', membership: VALID_MEMBERSHIP_WINDOW },
      });

      const insert = await withVerifiedActor(app, fx.actor, async () => {
        await expectUnitAccess(app, fx.orgId, fx.buildingId, fx.unitId, 'resident', true);
        return app.query(INSERT_TICKET_SQL, [
          fx.ticketId,
          fx.orgId,
          fx.buildingId,
          fx.unitId,
          fx.actor.personId,
          'Ticket resident con membresía vigente',
          'Debe persistir sin RETURNING',
          CREATED_AT,
          CREATED_AT,
          SLA_DUE_AT,
        ]);
      });

      expectWriteWithoutReturning(insert, 'INSERT');
      expect(await readTicket(admin, fx.ticketId)).toEqual([
        {
          id: fx.ticketId,
          org_id: fx.orgId,
          building_id: fx.buildingId,
          unit_id: fx.unitId,
          created_by_person_id: fx.actor.personId,
          assigned_to_person_id: null,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket resident con membresía vigente',
          description: 'Debe persistir sin RETURNING',
          created_at: new Date(CREATED_AT),
          updated_at: new Date(CREATED_AT),
          sla_due_at: new Date(SLA_DUE_AT),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-02 · preservación · resident sin membresía en otra unidad no puede insertar allí', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const otherUnitId = randomUUID();
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 resident otra unidad',
        extraUnits: [{ id: otherUnitId, code: 'T02-OTHER' }],
        actor: { role: 'resident', membership: VALID_MEMBERSHIP_WINDOW },
      });

      const { error } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          await expectUnitAccess(app, fx.orgId, fx.buildingId, fx.unitId, 'resident', true);
          await expectUnitAccess(app, fx.orgId, fx.buildingId, otherUnitId, 'resident', false);
          await app.query(INSERT_TICKET_SQL, [
            fx.ticketId,
            fx.orgId,
            fx.buildingId,
            otherUnitId,
            fx.actor.personId,
            'Intento en unidad ajena',
            'Debe rechazarse sin persistir',
            CREATED_AT,
            CREATED_AT,
            SLA_DUE_AT,
          ]);
        }),
      );

      expect.soft(error).toMatchObject({ code: '42501' });
      expect.soft(await countRows(admin, 'public.tickets', fx.ticketId)).toBe(0);
    });
  }, 180_000);

  it('R-TIC-02 · resident con membresía vigente en al menos una unidad del edificio inserta área común con unit_id NULL y admin la lee persistida', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 resident área común',
        actor: { role: 'resident', membership: VALID_MEMBERSHIP_WINDOW },
      });

      const insert = await withVerifiedActor(app, fx.actor, async () => {
        await expectBuildingAccess(app, fx.orgId, fx.buildingId, 'resident', true);
        return app.query(INSERT_TICKET_SQL, [
          fx.ticketId,
          fx.orgId,
          fx.buildingId,
          null,
          fx.actor.personId,
          'Ticket resident de área común',
          'Debe persistir con unit_id NULL',
          CREATED_AT,
          CREATED_AT,
          SLA_DUE_AT,
        ]);
      });

      expectWriteWithoutReturning(insert, 'INSERT');
      expect(await readTicket(admin, fx.ticketId)).toEqual([
        expect.objectContaining({
          id: fx.ticketId,
          org_id: fx.orgId,
          building_id: fx.buildingId,
          unit_id: null,
          created_by_person_id: fx.actor.personId,
          assigned_to_person_id: null,
          status: 'abierto',
          created_at: new Date(CREATED_AT),
          updated_at: new Date(CREATED_AT),
          sla_due_at: new Date(SLA_DUE_AT),
          resolved_at: null,
        }),
      ]);
    });
  }, 180_000);

  it('R-TIC-02 · preservación · resident sin membresía vigente en ninguna unidad del edificio no puede insertar área común allí', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 área común sin acceso',
        actor: { role: 'resident', membership: EXPIRED_MEMBERSHIP_WINDOW },
      });

      const { error } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          await expectBuildingAccess(app, fx.orgId, fx.buildingId, 'resident', false);
          await app.query(INSERT_TICKET_SQL, [
            fx.ticketId,
            fx.orgId,
            fx.buildingId,
            null,
            fx.actor.personId,
            'Intento de área común sin membresía',
            'Debe rechazarse sin persistir',
            CREATED_AT,
            CREATED_AT,
            SLA_DUE_AT,
          ]);
        }),
      );

      expect.soft(error).toMatchObject({ code: '42501' });
      expect.soft(await countRows(admin, 'public.tickets', fx.ticketId)).toBe(0);
    });
  }, 180_000);

  it('R-TIC-04 · porter con staff activo y turno vigente inserta área común en su edificio y admin la lee persistida', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 porter área común',
        unit: null,
        actor: { role: 'porter', shift: VALID_SHIFT_WINDOW },
      });

      const insert = await withVerifiedActor(app, fx.actor, async () => {
        await expectBuildingAccess(app, fx.orgId, fx.buildingId, 'porter', true);
        return app.query(INSERT_TICKET_SQL, [
          fx.ticketId,
          fx.orgId,
          fx.buildingId,
          null,
          fx.actor.personId,
          'Ticket porter de área común',
          'Debe persistir con unit_id NULL',
          CREATED_AT,
          CREATED_AT,
          SLA_DUE_AT,
        ]);
      });

      expectWriteWithoutReturning(insert, 'INSERT');
      expect(await readTicket(admin, fx.ticketId)).toEqual([
        expect.objectContaining({
          id: fx.ticketId,
          org_id: fx.orgId,
          building_id: fx.buildingId,
          unit_id: null,
          created_by_person_id: fx.actor.personId,
          assigned_to_person_id: null,
          status: 'abierto',
          created_at: new Date(CREATED_AT),
          updated_at: new Date(CREATED_AT),
          sla_due_at: new Date(SLA_DUE_AT),
          resolved_at: null,
        }),
      ]);
    });
  }, 180_000);

  it('R-TIC-04 · preservación · porter con staff activo pero sin turno vigente no puede insertar área común', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 porter sin turno área común',
        unit: null,
        actor: { role: 'porter', shift: EXPIRED_SHIFT_WINDOW },
      });

      const { error } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          await expectBuildingAccess(app, fx.orgId, fx.buildingId, 'porter', false);
          await app.query(INSERT_TICKET_SQL, [
            fx.ticketId,
            fx.orgId,
            fx.buildingId,
            null,
            fx.actor.personId,
            'Intento de área común sin turno',
            'Debe rechazarse sin persistir',
            CREATED_AT,
            CREATED_AT,
            SLA_DUE_AT,
          ]);
        }),
      );

      expect.soft(error).toMatchObject({ code: '42501' });
      expect.soft(await countRows(admin, 'public.tickets', fx.ticketId)).toBe(0);
    });
  }, 180_000);

  it('R-TIC-03 · preservación · admin lee tickets de su organización pero no de otra', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgBId = randomUUID();
      const buildingBId = randomUUID();
      const unitBId = randomUUID();
      const otherPersonId = randomUUID();
      const ticketBId = randomUUID();

      const fx = await seedTicketScenario(admin, {
        label: 'T-02 admin org A',
        actor: { role: 'admin' },
        ticket: true,
        extra: async (seed) => {
          await seed.org(orgBId, `T-02 admin org B ${orgBId}`);
          await seed.building(buildingBId, orgBId, 'Edificio admin B', 'Fixture real', true);
          await seed.unit(unitBId, orgBId, buildingBId, 'ADMIN-B', true);
          await seed.person(otherPersonId, orgBId, 'Autor org B T-02', true);
          await seed.ticket({
            id: ticketBId,
            orgId: orgBId,
            buildingId: buildingBId,
            unitId: unitBId,
            createdByPersonId: otherPersonId,
            type: 'incidente',
            priority: 'alta',
            status: 'abierto',
            title: 'Ticket admin org B',
            description: 'No visible para admin A',
            createdAt: CREATED_AT,
            updatedAt: CREATED_AT,
            slaDueAt: SLA_DUE_AT,
          });
        },
      });

      await withVerifiedActor(app, fx.actor, async () => {
        const ownOrg = await app.query<{
          id: string;
          org_id: string;
          building_id: string;
          unit_id: string;
          created_by_person_id: string;
          status: string;
        }>(
          `SELECT id, org_id, building_id, unit_id,
                  created_by_person_id, status::text AS status
           FROM public.tickets
           WHERE id = $1`,
          [fx.ticketId],
        );
        expect(ownOrg.rows).toEqual([
          {
            id: fx.ticketId,
            org_id: fx.orgId,
            building_id: fx.buildingId,
            unit_id: fx.unitId,
            created_by_person_id: fx.actor.personId,
            status: 'abierto',
          },
        ]);

        const otherOrg = await app.query<{ id: string }>(
          'SELECT id FROM public.tickets WHERE id = $1',
          [ticketBId],
        );
        expect(otherOrg.rows).toEqual([]);
      });
    });
  }, 180_000);

  it('R-TIC-03 · admin inserta un ticket en una unidad activa de su organización como ediflow_app sin RETURNING y admin de fixture lee lo persistido', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 admin insert unidad',
        actor: { role: 'admin' },
      });

      const insert = await withVerifiedActor(app, fx.actor, async () => {
        await expectBuildingAccess(app, fx.orgId, fx.buildingId, 'admin', true);
        return app.query(INSERT_TICKET_SQL, [
          fx.ticketId,
          fx.orgId,
          fx.buildingId,
          fx.unitId,
          fx.actor.personId,
          'Ticket admin en unidad',
          'Debe persistir sin RETURNING',
          CREATED_AT,
          CREATED_AT,
          SLA_DUE_AT,
        ]);
      });

      expectWriteWithoutReturning(insert, 'INSERT');
      expect(await readTicket(admin, fx.ticketId)).toEqual([
        {
          id: fx.ticketId,
          org_id: fx.orgId,
          building_id: fx.buildingId,
          unit_id: fx.unitId,
          created_by_person_id: fx.actor.personId,
          assigned_to_person_id: null,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket admin en unidad',
          description: 'Debe persistir sin RETURNING',
          created_at: new Date(CREATED_AT),
          updated_at: new Date(CREATED_AT),
          sla_due_at: new Date(SLA_DUE_AT),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-03 · admin inserta área común en un edificio activo de su org como ediflow_app sin RETURNING y fixture admin lee lo persistido', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 admin área común',
        unit: null,
        actor: { role: 'admin' },
      });

      const insert = await withVerifiedActor(app, fx.actor, async () => {
        await expectBuildingAccess(app, fx.orgId, fx.buildingId, 'admin', true);
        return app.query(INSERT_TICKET_SQL, [
          fx.ticketId,
          fx.orgId,
          fx.buildingId,
          null,
          fx.actor.personId,
          'Ticket admin de área común',
          'Debe persistir con unit_id NULL',
          CREATED_AT,
          CREATED_AT,
          SLA_DUE_AT,
        ]);
      });

      expectWriteWithoutReturning(insert, 'INSERT');
      expect(await readTicket(admin, fx.ticketId)).toEqual([
        expect.objectContaining({
          id: fx.ticketId,
          org_id: fx.orgId,
          building_id: fx.buildingId,
          unit_id: null,
          created_by_person_id: fx.actor.personId,
          assigned_to_person_id: null,
          status: 'abierto',
          created_at: new Date(CREATED_AT),
          updated_at: new Date(CREATED_AT),
          sla_due_at: new Date(SLA_DUE_AT),
          resolved_at: null,
        }),
      ]);
    });
  }, 180_000);

  it('R-TIC-03 · preservación · admin de org A no inserta área común en edificio de org B', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgBId = randomUUID();
      const buildingBId = randomUUID();
      const authorBPersonId = randomUUID();

      const fx = await seedTicketScenario(admin, {
        label: 'T-02 admin org cruzada',
        unit: null,
        actor: { role: 'admin' },
        extra: async (seed) => {
          await seed.org(orgBId, `T-02 admin B ${orgBId}`);
          await seed.building(buildingBId, orgBId, 'Edificio org B T-02', 'Fixture real', true);
          await seed.person(authorBPersonId, orgBId, 'Autor válido org B T-02', true);
        },
      });

      const { error } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          await expectBuildingAccess(app, orgBId, buildingBId, 'admin', false);
          await app.query(INSERT_TICKET_SQL, [
            fx.ticketId,
            orgBId,
            buildingBId,
            null,
            authorBPersonId,
            'Intento admin A en org B',
            'Autor válido en org B; debe rechazarse',
            CREATED_AT,
            CREATED_AT,
            SLA_DUE_AT,
          ]);
        }),
      );

      expect.soft(error).toMatchObject({ code: '42501' });
      expect.soft(await countRows(admin, 'public.tickets', fx.ticketId)).toBe(0);
    });
  }, 180_000);

  it('R-TIC-03 · preservación · admin no inserta área común en edificio propio con is_active=false', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 admin edificio inactivo',
        buildingActive: false,
        unit: null,
        actor: { role: 'admin' },
      });

      const { error } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          await expectBuildingAccess(app, fx.orgId, fx.buildingId, 'admin', false);
          await app.query(INSERT_TICKET_SQL, [
            fx.ticketId,
            fx.orgId,
            fx.buildingId,
            null,
            fx.actor.personId,
            'Intento en edificio inactivo',
            'Debe rechazarse sin persistir',
            CREATED_AT,
            CREATED_AT,
            SLA_DUE_AT,
          ]);
        }),
      );

      expect.soft(error).toMatchObject({ code: '42501' });
      expect.soft(await countRows(admin, 'public.tickets', fx.ticketId)).toBe(0);
    });
  }, 180_000);

  it('R-TIC-08 · resident con acceso vigente inserta un comentario en un ticket visible y puede leerlo por app_ticket_comments_select', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const ticketAuthorId = randomUUID();
      const content = 'Comentario resident T-02';
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 resident comment',
        extraPeople: [{ id: ticketAuthorId }],
        actor: { role: 'resident', membership: VALID_MEMBERSHIP_WINDOW },
        ticket: { createdByPersonId: ticketAuthorId },
      });

      const insert = await withVerifiedActor(app, fx.actor, async () => {
        await expectUnitAccess(app, fx.orgId, fx.buildingId, fx.unitId, 'resident', true);
        const visibleTicket = await app.query<{ id: string }>(
          'SELECT id FROM public.tickets WHERE id = $1',
          [fx.ticketId],
        );
        expect(visibleTicket.rows).toEqual([{ id: fx.ticketId }]);

        return app.query(INSERT_COMMENT_SQL, [
          fx.commentId,
          fx.orgId,
          fx.buildingId,
          fx.unitId,
          fx.ticketId,
          fx.actor.personId,
          content,
          COMMENT_CREATED_AT,
        ]);
      });

      expectWriteWithoutReturning(insert, 'INSERT');

      const selected = await withVerifiedActor(app, fx.actor, () =>
        app.query<{
          id: string;
          ticket_id: string;
          author_person_id: string;
          content: string;
          created_at: Date;
        }>(
          `SELECT id, ticket_id, author_person_id, content, created_at
           FROM public.ticket_comments
           WHERE id = $1`,
          [fx.commentId],
        ),
      );
      expect(selected.rows).toEqual([
        {
          id: fx.commentId,
          ticket_id: fx.ticketId,
          author_person_id: fx.actor.personId,
          content,
          created_at: new Date(COMMENT_CREATED_AT),
        },
      ]);

      const persisted = await admin.query<{ n: number }>(
        `SELECT count(*)::int AS n
         FROM public.ticket_comments
         WHERE id = $1 AND author_person_id = $2 AND created_at = $3`,
        [fx.commentId, fx.actor.personId, COMMENT_CREATED_AT],
      );
      expect(persisted.rows).toEqual([{ n: 1 }]);
    });
  }, 180_000);

  it('R-TIC-08 · preservación · porter no puede INSERTar comentario', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 porter comment insert',
        actor: { role: 'porter', shift: VALID_SHIFT_WINDOW },
        ticket: true,
      });

      const { error } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          await expectUnitAccess(app, fx.orgId, fx.buildingId, fx.unitId, 'porter', true);
          await app.query(INSERT_COMMENT_SQL, [
            fx.commentId,
            fx.orgId,
            fx.buildingId,
            fx.unitId,
            fx.ticketId,
            fx.actor.personId,
            'Intento comment porter',
            COMMENT_CREATED_AT,
          ]);
        }),
      );

      expect.soft(error).toMatchObject({ code: '42501' });
      expect.soft(await countRows(admin, 'public.ticket_comments', fx.commentId)).toBe(0);
    });
  }, 180_000);

  it('R-TIC-08 · preservación · porter no lee comentarios ni siquiera en ticket y comentario propios', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 porter comment select',
        actor: { role: 'porter', shift: VALID_SHIFT_WINDOW },
        ticket: true,
        comment: true,
      });
      expect(await countRows(admin, 'public.ticket_comments', fx.commentId)).toBe(1);

      await withVerifiedActor(app, fx.actor, async () => {
        await expectUnitAccess(app, fx.orgId, fx.buildingId, fx.unitId, 'porter', true);
        const selected = await app.query<{ id: string }>(
          'SELECT id FROM public.ticket_comments WHERE id = $1',
          [fx.commentId],
        );
        expect(selected.rows).toEqual([]);
      });
    });
  }, 180_000);

  it('R-TIC-08 · resident inserta y lee comentario de área común en su propio ticket visible', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const content = 'Comentario resident de área común';
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 resident comment área común',
        actor: { role: 'resident', membership: VALID_MEMBERSHIP_WINDOW },
      });

      const ticketInsert = await withVerifiedActor(app, fx.actor, async () => {
        await expectBuildingAccess(app, fx.orgId, fx.buildingId, 'resident', true);
        return app.query(INSERT_TICKET_SQL, [
          fx.ticketId,
          fx.orgId,
          fx.buildingId,
          null,
          fx.actor.personId,
          'Ticket propio de área común',
          'Fixture para comentario NULL',
          CREATED_AT,
          CREATED_AT,
          SLA_DUE_AT,
        ]);
      });
      expectWriteWithoutReturning(ticketInsert, 'INSERT');

      const storedTicket = await admin.query<{ unit_id: string | null }>(
        'SELECT unit_id FROM public.tickets WHERE id = $1',
        [fx.ticketId],
      );
      expect(storedTicket.rows).toEqual([{ unit_id: null }]);

      const commentInsert = await withVerifiedActor(app, fx.actor, async () => {
        const visibleTicket = await app.query<{ id: string }>(
          'SELECT id FROM public.tickets WHERE id = $1',
          [fx.ticketId],
        );
        expect(visibleTicket.rows).toEqual([{ id: fx.ticketId }]);

        return app.query(INSERT_COMMENT_SQL, [
          fx.commentId,
          fx.orgId,
          fx.buildingId,
          null,
          fx.ticketId,
          fx.actor.personId,
          content,
          COMMENT_CREATED_AT,
        ]);
      });
      expectWriteWithoutReturning(commentInsert, 'INSERT');

      const persisted = await admin.query<{ n: number }>(
        `SELECT count(*)::int AS n
         FROM public.ticket_comments
         WHERE id = $1 AND author_person_id = $2
           AND created_at = $3 AND unit_id IS NULL`,
        [fx.commentId, fx.actor.personId, COMMENT_CREATED_AT],
      );
      expect(persisted.rows).toEqual([{ n: 1 }]);

      const selected = await withVerifiedActor(app, fx.actor, () =>
        app.query<{
          id: string;
          ticket_id: string;
          unit_id: string | null;
          author_person_id: string;
          content: string;
          created_at: Date;
        }>(
          `SELECT id, ticket_id, unit_id, author_person_id, content, created_at
           FROM public.ticket_comments
           WHERE id = $1`,
          [fx.commentId],
        ),
      );
      expect(selected.rows).toEqual([
        {
          id: fx.commentId,
          ticket_id: fx.ticketId,
          unit_id: null,
          author_person_id: fx.actor.personId,
          content,
          created_at: new Date(COMMENT_CREATED_AT),
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-08 · preservación · resident no inserta comentario en ticket de unidad fuera de su alcance', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const otherUnitId = randomUUID();
      const ticketAuthorId = randomUUID();
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 resident comment fuera alcance',
        extraUnits: [{ id: otherUnitId, code: 'COMMENT-OTHER' }],
        extraPeople: [{ id: ticketAuthorId }],
        actor: { role: 'resident', membership: VALID_MEMBERSHIP_WINDOW },
        ticket: { unitId: otherUnitId, createdByPersonId: ticketAuthorId },
      });

      const { error } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          await expectUnitAccess(app, fx.orgId, fx.buildingId, otherUnitId, 'resident', false);
          const visibleTicket = await app.query<{ id: string }>(
            'SELECT id FROM public.tickets WHERE id = $1',
            [fx.ticketId],
          );
          expect(visibleTicket.rows).toEqual([]);

          await app.query(INSERT_COMMENT_SQL, [
            fx.commentId,
            fx.orgId,
            fx.buildingId,
            otherUnitId,
            fx.ticketId,
            fx.actor.personId,
            'Comentario fuera de alcance',
            COMMENT_CREATED_AT,
          ]);
        }),
      );

      expect.soft(error).toMatchObject({ code: '42501' });
      expect.soft(await countRows(admin, 'public.ticket_comments', fx.commentId)).toBe(0);
    });
  }, 180_000);

  it('R-TIC-08 · preservación · trigger rechaza comentario con unit_id B en ticket visible de unidad A', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const unitBId = randomUUID();
      const ticketAuthorId = randomUUID();
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 resident comment trigger',
        extraUnits: [{ id: unitBId, code: 'COMMENT-B' }],
        extraPeople: [{ id: ticketAuthorId }],
        actor: { role: 'resident', membership: VALID_MEMBERSHIP_WINDOW },
        ticket: { createdByPersonId: ticketAuthorId },
      });

      const { error } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          await expectUnitAccess(app, fx.orgId, fx.buildingId, fx.unitId, 'resident', true);
          const visibleTicket = await app.query<{ id: string }>(
            'SELECT id FROM public.tickets WHERE id = $1',
            [fx.ticketId],
          );
          expect(visibleTicket.rows).toEqual([{ id: fx.ticketId }]);

          await app.query(INSERT_COMMENT_SQL, [
            fx.commentId,
            fx.orgId,
            fx.buildingId,
            unitBId,
            fx.ticketId,
            fx.actor.personId,
            'Comentario con unidad incorrecta',
            COMMENT_CREATED_AT,
          ]);
        }),
      );

      expect.soft(error).toMatchObject({
        code: 'P0001',
        message: 'unit_id del comentario no coincide con el ticket padre',
      });
      expect.soft(await countRows(admin, 'public.ticket_comments', fx.commentId)).toBe(0);
    });
  }, 180_000);

  it('R-TIC-08 · preservación · resident lee comentarios de su unidad vigente pero no de unidad ajena', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const unitBId = randomUUID();
      const authorId = randomUUID();
      const ticketBId = randomUUID();
      const commentBId = randomUUID();
      const createdAtB = '2099-01-02T04:06:07.890Z';

      const fx = await seedTicketScenario(admin, {
        label: 'T-02 resident comment select units',
        extraUnits: [{ id: unitBId, code: 'COMMENT-SELECT-B' }],
        extraPeople: [{ id: authorId }],
        actor: { role: 'resident', membership: VALID_MEMBERSHIP_WINDOW },
        ticket: { createdByPersonId: authorId },
        comment: { authorPersonId: authorId, content: 'Comentario unidad A' },
        extra: async (seed, ctx) => {
          await seed.ticket({
            id: ticketBId,
            orgId: ctx.orgId,
            buildingId: ctx.buildingId,
            unitId: unitBId,
            createdByPersonId: authorId,
            type: 'incidente',
            priority: 'alta',
            status: 'abierto',
            title: 'Ticket comentario unidad B',
            description: 'Fixture para SELECT de comentarios',
            createdAt: CREATED_AT,
            updatedAt: CREATED_AT,
            slaDueAt: SLA_DUE_AT,
          });
          await seed.comment({
            id: commentBId,
            orgId: ctx.orgId,
            buildingId: ctx.buildingId,
            unitId: unitBId,
            ticketId: ticketBId,
            authorPersonId: authorId,
            content: 'Comentario unidad B',
            createdAt: createdAtB,
          });
        },
      });

      const seeded = await admin.query<{ n: number }>(
        `SELECT count(*)::int AS n
         FROM public.ticket_comments
         WHERE id = ANY($1::uuid[])`,
        [[fx.commentId, commentBId]],
      );
      expect(seeded.rows).toEqual([{ n: 2 }]);

      await withVerifiedActor(app, fx.actor, async () => {
        await expectUnitAccess(app, fx.orgId, fx.buildingId, fx.unitId, 'resident', true);
        await expectUnitAccess(app, fx.orgId, fx.buildingId, unitBId, 'resident', false);

        const own = await app.query<{
          id: string;
          ticket_id: string;
          unit_id: string;
          author_person_id: string;
          content: string;
          created_at: Date;
        }>(
          `SELECT id, ticket_id, unit_id, author_person_id, content, created_at
           FROM public.ticket_comments
           WHERE id = $1`,
          [fx.commentId],
        );
        expect(own.rows).toEqual([
          {
            id: fx.commentId,
            ticket_id: fx.ticketId,
            unit_id: fx.unitId,
            author_person_id: authorId,
            content: 'Comentario unidad A',
            created_at: new Date(COMMENT_CREATED_AT),
          },
        ]);

        const other = await app.query<{ id: string }>(
          'SELECT id FROM public.ticket_comments WHERE id = $1',
          [commentBId],
        );
        expect(other.rows).toEqual([]);
      });
    });
  }, 180_000);

  it('R-TIC-08 · admin inserta y lee un comentario en un ticket de su org como ediflow_app', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const content = 'Comentario admin T-02';
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 admin comment',
        actor: { role: 'admin' },
        ticket: true,
      });

      const insert = await withVerifiedActor(app, fx.actor, async () => {
        await expectBuildingAccess(app, fx.orgId, fx.buildingId, 'admin', true);
        const visibleTicket = await app.query<{ id: string }>(
          'SELECT id FROM public.tickets WHERE id = $1',
          [fx.ticketId],
        );
        expect(visibleTicket.rows).toEqual([{ id: fx.ticketId }]);

        return app.query(INSERT_COMMENT_SQL, [
          fx.commentId,
          fx.orgId,
          fx.buildingId,
          fx.unitId,
          fx.ticketId,
          fx.actor.personId,
          content,
          COMMENT_CREATED_AT,
        ]);
      });

      expectWriteWithoutReturning(insert, 'INSERT');

      const selected = await withVerifiedActor(app, fx.actor, () =>
        app.query<{
          id: string;
          ticket_id: string;
          unit_id: string;
          author_person_id: string;
          content: string;
          created_at: Date;
        }>(
          `SELECT id, ticket_id, unit_id, author_person_id, content, created_at
           FROM public.ticket_comments
           WHERE id = $1`,
          [fx.commentId],
        ),
      );
      expect(selected.rows).toEqual([
        {
          id: fx.commentId,
          ticket_id: fx.ticketId,
          unit_id: fx.unitId,
          author_person_id: fx.actor.personId,
          content,
          created_at: new Date(COMMENT_CREATED_AT),
        },
      ]);

      const persisted = await admin.query<{ n: number }>(
        `SELECT count(*)::int AS n
         FROM public.ticket_comments
         WHERE id = $1 AND author_person_id = $2 AND created_at = $3`,
        [fx.commentId, fx.actor.personId, COMMENT_CREATED_AT],
      );
      expect(persisted.rows).toEqual([{ n: 1 }]);
    });
  }, 180_000);

  it('R-TIC-06 · admin actualiza un ticket abierto a en_curso como ediflow_app sin RETURNING y fixture admin lee lo persistido', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 admin update',
        actor: { role: 'admin' },
        ticket: { status: 'abierto' },
      });

      const update = await withVerifiedActor(app, fx.actor, async () => {
        const visible = await app.query<{
          id: string;
          status: string;
          resolved_at: Date | null;
        }>(
          'SELECT id, status::text AS status, resolved_at FROM public.tickets WHERE id = $1',
          [fx.ticketId],
        );
        expect(visible.rows).toEqual([
          { id: fx.ticketId, status: 'abierto', resolved_at: null },
        ]);

        return app.query(
          `UPDATE public.tickets
           SET status = 'en_curso', updated_at = $2, sla_due_at = $3
           WHERE id = $1`,
          [fx.ticketId, UPDATED_AT, SLA_DUE_AT],
        );
      });

      expectWriteWithoutReturning(update, 'UPDATE');
      expect(await readTicketState(admin, fx.ticketId)).toEqual([
        {
          status: 'en_curso',
          assigned_to_person_id: null,
          created_at: new Date(CREATED_AT),
          updated_at: new Date(UPDATED_AT),
          sla_due_at: new Date(SLA_DUE_AT),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-06 · preservación · resident no puede UPDATEar un ticket abierto a en_curso', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 resident update',
        actor: { role: 'resident', membership: VALID_MEMBERSHIP_WINDOW },
        ticket: { status: 'abierto' },
      });

      const { error, value } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          const visible = await app.query<{ id: string }>(
            'SELECT id FROM public.tickets WHERE id = $1',
            [fx.ticketId],
          );
          expect(visible.rows).toEqual([{ id: fx.ticketId }]);

          const result = await app.query(
            `UPDATE public.tickets
             SET status = 'en_curso', updated_at = $2, sla_due_at = $3
             WHERE id = $1`,
            [fx.ticketId, UPDATED_AT, SLA_DUE_AT],
          );
          return result.rowCount;
        }),
      );

      if (error !== null) {
        expect.soft(error).toMatchObject({ code: '42501' });
        expect.soft(value).toBeNull();
      } else {
        expect.soft(value).toBe(0);
      }
      expect.soft(await readTicketState(admin, fx.ticketId)).toEqual([
        {
          status: 'abierto',
          assigned_to_person_id: null,
          created_at: new Date(CREATED_AT),
          updated_at: new Date(CREATED_AT),
          sla_due_at: new Date(SLA_DUE_AT),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-06 · preservación · porter no puede UPDATEar un ticket abierto a en_curso', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 porter update',
        actor: { role: 'porter', shift: VALID_SHIFT_WINDOW },
        ticket: { status: 'abierto' },
      });

      const { error, value } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          await expectUnitAccess(app, fx.orgId, fx.buildingId, fx.unitId, 'porter', true);
          const result = await app.query(
            `UPDATE public.tickets
             SET status = 'en_curso', updated_at = $2, sla_due_at = $3
             WHERE id = $1`,
            [fx.ticketId, UPDATED_AT, SLA_DUE_AT],
          );
          return result.rowCount;
        }),
      );

      if (error !== null) {
        expect.soft(error).toMatchObject({ code: '42501' });
        expect.soft(value).toBeNull();
      } else {
        expect.soft(value).toBe(0);
      }
      expect.soft(await readTicketState(admin, fx.ticketId)).toEqual([
        {
          status: 'abierto',
          assigned_to_person_id: null,
          created_at: new Date(CREATED_AT),
          updated_at: new Date(CREATED_AT),
          sla_due_at: new Date(SLA_DUE_AT),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-08 · preservación · admin no puede UPDATEar content de ticket_comments', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const content = 'Comentario original admin';
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 admin comment update',
        actor: { role: 'admin' },
        ticket: true,
        comment: { content },
      });

      const { error } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          const visible = await app.query<{ id: string; content: string }>(
            'SELECT id, content FROM public.ticket_comments WHERE id = $1',
            [fx.commentId],
          );
          expect(visible.rows).toEqual([{ id: fx.commentId, content }]);

          await app.query(
            'UPDATE public.ticket_comments SET content = $2 WHERE id = $1',
            [fx.commentId, 'Contenido modificado prohibido'],
          );
        }),
      );

      expect.soft(error).toMatchObject({ code: '42501' });
      const stored = await admin.query<{ content: string }>(
        'SELECT content FROM public.ticket_comments WHERE id = $1',
        [fx.commentId],
      );
      expect.soft(stored.rows).toEqual([{ content }]);
    });
  }, 180_000);

  it('R-TIC-08 · preservación · admin no puede DELETEar ticket_comments', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const content = 'Comentario para DELETE admin';
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 admin comment delete',
        actor: { role: 'admin' },
        ticket: true,
        comment: { content },
      });

      const { error } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          const visible = await app.query<{ id: string }>(
            'SELECT id FROM public.ticket_comments WHERE id = $1',
            [fx.commentId],
          );
          expect(visible.rows).toEqual([{ id: fx.commentId }]);

          await app.query('DELETE FROM public.ticket_comments WHERE id = $1', [
            fx.commentId,
          ]);
        }),
      );

      expect.soft(error).toMatchObject({ code: '42501' });
      const stored = await admin.query<{ n: number; content: string | null }>(
        `SELECT count(*)::int AS n, min(content) AS content
         FROM public.ticket_comments
         WHERE id = $1`,
        [fx.commentId],
      );
      expect.soft(stored.rows).toEqual([{ n: 1, content }]);
    });
  }, 180_000);

  it('R-TIC-06 · default-deny · current_user distinto de ediflow_app es rechazado por tickets_app_update_guard con 42501', async () => {
    await withDisposableDatabase(async (admin) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const ticketId = randomUUID();

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 update default-deny ${orgId}`);
        await seed.building(buildingId, orgId, 'Edificio default-deny', 'Fixture real', true);
        await seed.unit(unitId, orgId, buildingId, 'UPDATE-DEFAULT-DENY', true);
        await seed.person(personId, orgId, 'Autor default-deny', true);
        await seed.ticket({
          id: ticketId,
          orgId,
          buildingId,
          unitId,
          createdByPersonId: personId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket update default-deny',
          description: 'Fixture para UPDATE con current_user no permitido',
          createdAt: CREATED_AT,
          updatedAt: CREATED_AT,
          slaDueAt: SLA_DUE_AT,
        });
      });

      const identity = await admin.query<{ current_user: string }>(
        'SELECT current_user',
      );
      expect(identity.rows).toEqual([{ current_user: 'postgres' }]);

      const { error, value } = await captureQueryError(async () => {
        const result = await admin.query(
          `UPDATE public.tickets
           SET status = 'en_curso', updated_at = $2, sla_due_at = $3
           WHERE id = $1`,
          [ticketId, UPDATED_AT, SLA_DUE_AT],
        );
        return result.rowCount;
      });

      expect.soft(error).toMatchObject({
        code: '42501',
        message: 'Rol no autorizado para actualizar tickets',
      });
      expect.soft(value).toBeNull();
      expect.soft(await readTicketState(admin, ticketId)).toEqual([
        {
          status: 'abierto',
          assigned_to_person_id: null,
          created_at: new Date(CREATED_AT),
          updated_at: new Date(CREATED_AT),
          sla_due_at: new Date(SLA_DUE_AT),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-06 · preservación · ediflow_app con claims admin no puede DELETEar tickets', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 admin ticket delete',
        actor: { role: 'admin' },
        ticket: true,
      });

      const { error } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          const visible = await app.query<{ id: string }>(
            'SELECT id FROM public.tickets WHERE id = $1',
            [fx.ticketId],
          );
          expect(visible.rows).toEqual([{ id: fx.ticketId }]);

          await app.query('DELETE FROM public.tickets WHERE id = $1', [
            fx.ticketId,
          ]);
        }),
      );

      expect.soft(error).toMatchObject({ code: '42501' });
      expect.soft(await countRows(admin, 'public.tickets', fx.ticketId)).toBe(1);
    });
  }, 180_000);

  it('R-TIC-06 · admin como ediflow_app no puede hacer la transición inválida en_curso → abierto', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 invalid transition',
        actor: { role: 'admin' },
        ticket: { status: 'en_curso' },
      });

      const { error, value } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          const visible = await app.query<{
            id: string;
            status: string;
            resolved_at: Date | null;
          }>(
            'SELECT id, status::text AS status, resolved_at FROM public.tickets WHERE id = $1',
            [fx.ticketId],
          );
          expect(visible.rows).toEqual([
            { id: fx.ticketId, status: 'en_curso', resolved_at: null },
          ]);

          const result = await app.query(
            `UPDATE public.tickets
             SET status = 'abierto', updated_at = $2, sla_due_at = $3
             WHERE id = $1`,
            [fx.ticketId, UPDATED_AT, SLA_DUE_AT],
          );
          return result.rowCount;
        }),
      );

      expect.soft(error).toMatchObject({ code: '42501' });
      expect.soft(value).toBeNull();
      expect.soft(await readTicketState(admin, fx.ticketId)).toEqual([
        {
          status: 'en_curso',
          assigned_to_person_id: null,
          created_at: new Date(CREATED_AT),
          updated_at: new Date(CREATED_AT),
          sla_due_at: new Date(SLA_DUE_AT),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-01 · preservación · admin como app no puede cambiar type de un ticket', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const title = 'Ticket type immutable';
      const description = 'Contenido original del ticket';
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 admin type update',
        actor: { role: 'admin' },
        ticket: { title, description },
      });

      const { error } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          const visible = await app.query<{ id: string }>(
            'SELECT id FROM public.tickets WHERE id = $1',
            [fx.ticketId],
          );
          expect(visible.rows).toEqual([{ id: fx.ticketId }]);

          await app.query(
            `UPDATE public.tickets
             SET type = 'mantenimiento', updated_at = $2
             WHERE id = $1`,
            [fx.ticketId, UPDATED_AT],
          );
        }),
      );

      expect.soft(error).toMatchObject({ code: '42501' });
      expect.soft(await readTicket(admin, fx.ticketId)).toEqual([
        expect.objectContaining({
          type: 'incidente',
          title,
          description,
          status: 'abierto',
          created_at: new Date(CREATED_AT),
          updated_at: new Date(CREATED_AT),
          sla_due_at: new Date(SLA_DUE_AT),
          resolved_at: null,
        }),
      ]);
    });
  }, 180_000);

  it('R-TIC-06 · admin como ediflow_app puede hacer abierto → resuelto con resolved_at, updated_at y sla_due_at explícitos y fixture admin lee lo persistido', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const resolvedAt = UPDATED_AT;
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 open resolved',
        actor: { role: 'admin' },
        ticket: { status: 'abierto' },
      });

      const update = await withVerifiedActor(app, fx.actor, async () => {
        const visible = await app.query<{
          id: string;
          status: string;
          resolved_at: Date | null;
        }>(
          'SELECT id, status::text AS status, resolved_at FROM public.tickets WHERE id = $1',
          [fx.ticketId],
        );
        expect(visible.rows).toEqual([
          { id: fx.ticketId, status: 'abierto', resolved_at: null },
        ]);

        return app.query(
          `UPDATE public.tickets
           SET status = 'resuelto', resolved_at = $2,
               updated_at = $3, sla_due_at = $4
           WHERE id = $1`,
          [fx.ticketId, resolvedAt, UPDATED_AT, SLA_DUE_AT],
        );
      });

      expectWriteWithoutReturning(update, 'UPDATE');
      expect(await readTicketState(admin, fx.ticketId)).toEqual([
        {
          status: 'resuelto',
          assigned_to_person_id: null,
          created_at: new Date(CREATED_AT),
          updated_at: new Date(UPDATED_AT),
          sla_due_at: new Date(SLA_DUE_AT),
          resolved_at: new Date(resolvedAt),
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-06 · preservación · abierto → resuelto sin resolved_at es rechazado con 42501 y fila intacta', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 open resolved missing',
        actor: { role: 'admin' },
        ticket: { status: 'abierto' },
      });

      const { error, value } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          const result = await app.query(
            `UPDATE public.tickets
             SET status = 'resuelto', updated_at = $2, sla_due_at = $3
             WHERE id = $1`,
            [fx.ticketId, UPDATED_AT, SLA_DUE_AT],
          );
          return result.rowCount;
        }),
      );

      expect.soft(error).toMatchObject({ code: '42501' });
      expect.soft(value).toBeNull();
      expect.soft(await readTicketState(admin, fx.ticketId)).toEqual([
        {
          status: 'abierto',
          assigned_to_person_id: null,
          created_at: new Date(CREATED_AT),
          updated_at: new Date(CREATED_AT),
          sla_due_at: new Date(SLA_DUE_AT),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-06 · admin como ediflow_app puede hacer en_curso → resuelto con resolved_at, updated_at y sla_due_at explícitos y fixture admin lee lo persistido', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const resolvedAt = UPDATED_AT;
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 en_curso resolved',
        actor: { role: 'admin' },
        ticket: { status: 'en_curso' },
      });

      const update = await withVerifiedActor(app, fx.actor, async () => {
        const visible = await app.query<{
          id: string;
          status: string;
          resolved_at: Date | null;
        }>(
          'SELECT id, status::text AS status, resolved_at FROM public.tickets WHERE id = $1',
          [fx.ticketId],
        );
        expect(visible.rows).toEqual([
          { id: fx.ticketId, status: 'en_curso', resolved_at: null },
        ]);

        return app.query(
          `UPDATE public.tickets
           SET status = 'resuelto', resolved_at = $2,
               updated_at = $3, sla_due_at = $4
           WHERE id = $1`,
          [fx.ticketId, resolvedAt, UPDATED_AT, SLA_DUE_AT],
        );
      });

      expectWriteWithoutReturning(update, 'UPDATE');
      expect(await readTicketState(admin, fx.ticketId)).toEqual([
        {
          status: 'resuelto',
          assigned_to_person_id: null,
          created_at: new Date(CREATED_AT),
          updated_at: new Date(UPDATED_AT),
          sla_due_at: new Date(SLA_DUE_AT),
          resolved_at: new Date(resolvedAt),
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-06 · preservación · en_curso → resuelto sin resolved_at es rechazado con 42501 y fila intacta', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 en_curso resolved missing',
        actor: { role: 'admin' },
        ticket: { status: 'en_curso' },
      });

      const { error, value } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          const result = await app.query(
            `UPDATE public.tickets
             SET status = 'resuelto', updated_at = $2, sla_due_at = $3
             WHERE id = $1`,
            [fx.ticketId, UPDATED_AT, SLA_DUE_AT],
          );
          return result.rowCount;
        }),
      );

      expect.soft(error).toMatchObject({ code: '42501' });
      expect.soft(value).toBeNull();
      expect.soft(await readTicketState(admin, fx.ticketId)).toEqual([
        {
          status: 'en_curso',
          assigned_to_person_id: null,
          created_at: new Date(CREATED_AT),
          updated_at: new Date(CREATED_AT),
          sla_due_at: new Date(SLA_DUE_AT),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-06 · admin como ediflow_app puede reabrir resuelto → en_curso limpiando resolved_at con updated_at y sla_due_at explícitos y fixture admin lee lo persistido', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const resolvedAt = UPDATED_AT;
      const reopenedAt = '2099-01-02T05:06:07.890Z';
      const newSlaDueAt = '2099-01-04T03:04:05.678Z';
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 reopen',
        actor: { role: 'admin' },
        ticket: {
          status: 'resuelto',
          updatedAt: resolvedAt,
          resolvedAt,
        },
      });

      const update = await withVerifiedActor(app, fx.actor, async () => {
        const visible = await app.query<{
          id: string;
          status: string;
          resolved_at: Date | null;
        }>(
          'SELECT id, status::text AS status, resolved_at FROM public.tickets WHERE id = $1',
          [fx.ticketId],
        );
        expect(visible.rows).toEqual([
          {
            id: fx.ticketId,
            status: 'resuelto',
            resolved_at: new Date(resolvedAt),
          },
        ]);

        return app.query(
          `UPDATE public.tickets
           SET status = 'en_curso', resolved_at = NULL,
               updated_at = $2, sla_due_at = $3
           WHERE id = $1`,
          [fx.ticketId, reopenedAt, newSlaDueAt],
        );
      });

      expectWriteWithoutReturning(update, 'UPDATE');
      expect(await readTicketState(admin, fx.ticketId)).toEqual([
        {
          status: 'en_curso',
          assigned_to_person_id: null,
          created_at: new Date(CREATED_AT),
          updated_at: new Date(reopenedAt),
          sla_due_at: new Date(newSlaDueAt),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-06 · preservación · resuelto → en_curso conservando resolved_at residual es rechazado con 42501 y fila intacta', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const resolvedAt = UPDATED_AT;
      const reopenedAt = '2099-01-02T05:06:07.890Z';
      const newSlaDueAt = '2099-01-04T03:04:05.678Z';
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 reopen residual',
        actor: { role: 'admin' },
        ticket: {
          status: 'resuelto',
          updatedAt: resolvedAt,
          resolvedAt,
        },
      });

      const { error, value } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          const result = await app.query(
            `UPDATE public.tickets
             SET status = 'en_curso', updated_at = $2, sla_due_at = $3
             WHERE id = $1`,
            [fx.ticketId, reopenedAt, newSlaDueAt],
          );
          return result.rowCount;
        }),
      );

      expect.soft(error).toMatchObject({ code: '42501' });
      expect.soft(value).toBeNull();
      expect.soft(await readTicketState(admin, fx.ticketId)).toEqual([
        {
          status: 'resuelto',
          assigned_to_person_id: null,
          created_at: new Date(CREATED_AT),
          updated_at: new Date(resolvedAt),
          sla_due_at: new Date(SLA_DUE_AT),
          resolved_at: new Date(resolvedAt),
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-05 · admin como app rechaza responsable inválido: staff inactivo, persona inactiva, staff activo de otro edificio o persona activa sin fila de staff con 42501 y ticket sin cambios', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const otherBuildingId = randomUUID();
      const inactiveStaffPersonId = randomUUID();
      const inactivePersonId = randomUUID();
      const otherBuildingPersonId = randomUUID();
      const personWithoutStaffId = randomUUID();
      const updatedAt = '2099-01-02T05:06:07.890Z';
      const newSlaDueAt = '2099-01-04T03:04:05.678Z';

      const cases = [
        {
          name: 'staff inactivo',
          ticketId: randomUUID(),
          targetPersonId: inactiveStaffPersonId,
        },
        {
          name: 'persona inactiva',
          ticketId: randomUUID(),
          targetPersonId: inactivePersonId,
        },
        {
          name: 'staff activo de otro edificio',
          ticketId: randomUUID(),
          targetPersonId: otherBuildingPersonId,
        },
        {
          name: 'persona activa de la org sin fila de staff',
          ticketId: randomUUID(),
          targetPersonId: personWithoutStaffId,
        },
      ];

      const fx = await seedTicketScenario(admin, {
        label: 'T-02 responsable inválido',
        extraBuildings: [{ id: otherBuildingId }],
        extraPeople: [
          { id: inactiveStaffPersonId, staff: { isActive: false } },
          { id: inactivePersonId, isActive: false, staff: { isActive: true } },
          {
            id: otherBuildingPersonId,
            staff: { buildingId: otherBuildingId, isActive: true },
          },
          { id: personWithoutStaffId },
        ],
        actor: { role: 'admin' },
        extra: async (seed, ctx) => {
          for (const testCase of cases) {
            await seed.ticket({
              id: testCase.ticketId,
              orgId: ctx.orgId,
              buildingId: ctx.buildingId,
              unitId: ctx.unitId,
              createdByPersonId: ctx.actor.personId,
              type: 'incidente',
              priority: 'alta',
              status: 'abierto',
              title: `Ticket con ${testCase.name}`,
              description: `Responsable inválido: ${testCase.name}`,
              createdAt: CREATED_AT,
              updatedAt: CREATED_AT,
              slaDueAt: SLA_DUE_AT,
            });
          }
        },
      });

      const withoutStaff = await admin.query<{
        is_active: boolean;
        staff_rows: number;
      }>(
        `SELECT p.is_active, count(s.id)::int AS staff_rows
         FROM public.people p
         LEFT JOIN public.staff s
           ON s.org_id = p.org_id AND s.person_id = p.id
         WHERE p.org_id = $1 AND p.id = $2
         GROUP BY p.is_active`,
        [fx.orgId, personWithoutStaffId],
      );
      expect(withoutStaff.rows).toEqual([{ is_active: true, staff_rows: 0 }]);

      const originalRow: TicketStateRow = {
        status: 'abierto',
        assigned_to_person_id: null,
        created_at: new Date(CREATED_AT),
        updated_at: new Date(CREATED_AT),
        sla_due_at: new Date(SLA_DUE_AT),
        resolved_at: null,
      };

      for (const testCase of cases) {
        let initial: TicketStateRow[] = [];
        const { error, value } = await captureQueryError(() =>
          withVerifiedActor(app, fx.actor, async () => {
            initial = await readTicketState(app, testCase.ticketId);
            const result = await app.query(
              `UPDATE public.tickets
               SET assigned_to_person_id = $2, updated_at = $3, sla_due_at = $4
               WHERE id = $1`,
              [testCase.ticketId, testCase.targetPersonId, updatedAt, newSlaDueAt],
            );
            return result.rowCount;
          }),
        );

        const stored = await readTicketState(admin, testCase.ticketId);
        expect.soft({
          subcase: testCase.name,
          errorCode: (error as { code?: string } | null)?.code ?? null,
          rowCount: value,
        }).toEqual({
          subcase: testCase.name,
          errorCode: '42501',
          rowCount: null,
        });
        expect.soft({
          subcase: testCase.name,
          initial,
          stored,
        }).toEqual({
          subcase: testCase.name,
          initial: [originalRow],
          stored: [originalRow],
        });
      }
    });
  }, 180_000);

  it('R-TIC-05 · preservación · admin asigna staff y persona activos del mismo edificio sin cambiar estado ni resolved_at', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const targetPersonId = randomUUID();
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 asignacion valida',
        extraPeople: [{ id: targetPersonId, staff: { isActive: true } }],
        actor: { role: 'admin' },
        ticket: true,
      });

      const update = await withVerifiedActor(app, fx.actor, async () => {
        const visible = await readTicketState(app, fx.ticketId);
        expect(visible).toEqual([
          {
            status: 'abierto',
            assigned_to_person_id: null,
            created_at: new Date(CREATED_AT),
            updated_at: new Date(CREATED_AT),
            sla_due_at: new Date(SLA_DUE_AT),
            resolved_at: null,
          },
        ]);

        return app.query(
          `UPDATE public.tickets
           SET assigned_to_person_id = $2
           WHERE id = $1`,
          [fx.ticketId, targetPersonId],
        );
      });

      expectWriteWithoutReturning(update, 'UPDATE');
      expect(await readTicketState(admin, fx.ticketId)).toEqual([
        {
          status: 'abierto',
          assigned_to_person_id: targetPersonId,
          created_at: new Date(CREATED_AT),
          updated_at: new Date(CREATED_AT),
          sla_due_at: new Date(SLA_DUE_AT),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-05 · preservación · staff desactivado después no bloquea cambio de estado si assigned_to_person_id no cambia', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const targetPersonId = randomUUID();
      const staffId = randomUUID();
      const updatedAt = '2099-01-02T05:06:07.890Z';
      const newSlaDueAt = '2099-01-04T03:04:05.678Z';

      const fx = await seedTicketScenario(admin, {
        label: 'T-02 staff desactivado después',
        extraPeople: [
          { id: targetPersonId, staff: { id: staffId, isActive: true } },
        ],
        actor: { role: 'admin' },
        ticket: { assignedToPersonId: targetPersonId },
      });

      const deactivated = await admin.query(
        'UPDATE public.staff SET is_active = false WHERE id = $1 AND org_id = $2',
        [staffId, fx.orgId],
      );
      expect(deactivated.rowCount).toBe(1);

      const update = await withVerifiedActor(app, fx.actor, () =>
        app.query(
          `UPDATE public.tickets
           SET status = 'en_curso', updated_at = $2, sla_due_at = $3
           WHERE id = $1`,
          [fx.ticketId, updatedAt, newSlaDueAt],
        ),
      );

      expectWriteWithoutReturning(update, 'UPDATE');
      expect(await readTicketState(admin, fx.ticketId)).toEqual([
        {
          status: 'en_curso',
          assigned_to_person_id: targetPersonId,
          created_at: new Date(CREATED_AT),
          updated_at: new Date(updatedAt),
          sla_due_at: new Date(newSlaDueAt),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-05 · admin como ediflow_app no puede desasignar un ticket poniendo assigned_to_person_id=NULL', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const targetPersonId = randomUUID();
      const updatedAt = '2099-01-02T05:06:07.890Z';
      const newSlaDueAt = '2099-01-04T03:04:05.678Z';

      const fx = await seedTicketScenario(admin, {
        label: 'T-02 desasignacion',
        extraPeople: [{ id: targetPersonId, staff: { isActive: true } }],
        actor: { role: 'admin' },
        ticket: { assignedToPersonId: targetPersonId },
      });

      const originalRow: TicketStateRow = {
        status: 'abierto',
        assigned_to_person_id: targetPersonId,
        created_at: new Date(CREATED_AT),
        updated_at: new Date(CREATED_AT),
        sla_due_at: new Date(SLA_DUE_AT),
        resolved_at: null,
      };

      const { error, value } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          expect(await readTicketState(app, fx.ticketId)).toEqual([originalRow]);
          const result = await app.query(
            `UPDATE public.tickets
             SET assigned_to_person_id = NULL, updated_at = $2, sla_due_at = $3
             WHERE id = $1`,
            [fx.ticketId, updatedAt, newSlaDueAt],
          );
          return result.rowCount;
        }),
      );

      expect.soft(error).toMatchObject({ code: '42501' });
      expect.soft(value).toBeNull();
      expect.soft(await readTicketState(admin, fx.ticketId)).toEqual([originalRow]);
    });
  }, 180_000);

  it('R-TIC-03 · preservación · resident con membresía vigente lee un ticket de su unidad y 0 filas de otra unidad', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const unitBId = randomUUID();
      const authorId = randomUUID();
      const ticketBId = randomUUID();

      const fx = await seedTicketScenario(admin, {
        label: 'T-02 resident ticket select units',
        extraUnits: [{ id: unitBId, code: 'TICKET-SELECT-B' }],
        extraPeople: [{ id: authorId }],
        actor: { role: 'resident', membership: VALID_MEMBERSHIP_WINDOW },
        ticket: { createdByPersonId: authorId },
        extra: async (seed, ctx) => {
          await seed.ticket({
            id: ticketBId,
            orgId: ctx.orgId,
            buildingId: ctx.buildingId,
            unitId: unitBId,
            createdByPersonId: authorId,
            type: 'incidente',
            priority: 'alta',
            status: 'abierto',
            title: 'Ticket de unidad B',
            description: 'Fuera del alcance de la membresía del resident',
            createdAt: CREATED_AT,
            updatedAt: CREATED_AT,
            slaDueAt: SLA_DUE_AT,
          });
        },
      });

      const seeded = await admin.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM public.tickets WHERE id = ANY($1::uuid[])',
        [[fx.ticketId, ticketBId]],
      );
      expect(seeded.rows).toEqual([{ n: 2 }]);

      await withVerifiedActor(app, fx.actor, async () => {
        await expectUnitAccess(app, fx.orgId, fx.buildingId, fx.unitId, 'resident', true);
        await expectUnitAccess(app, fx.orgId, fx.buildingId, unitBId, 'resident', false);

        const own = await app.query<{
          id: string;
          unit_id: string;
          status: string;
          created_by_person_id: string;
        }>(
          `SELECT id, unit_id, status::text AS status, created_by_person_id
           FROM public.tickets
           WHERE id = $1`,
          [fx.ticketId],
        );
        expect(own.rows).toEqual([
          {
            id: fx.ticketId,
            unit_id: fx.unitId,
            status: 'abierto',
            created_by_person_id: authorId,
          },
        ]);

        const other = await app.query<{ id: string }>(
          'SELECT id FROM public.tickets WHERE id = $1',
          [ticketBId],
        );
        expect(other.rows).toEqual([]);
      });
    });
  }, 180_000);

  it('R-TIC-04 · preservación · porter con staff activo pero sin turno vigente no puede insertar en su unidad', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-02 porter sin turno unidad',
        actor: { role: 'porter', staff: { isActive: true } },
      });

      const { error, value } = await captureQueryError(() =>
        withVerifiedActor(app, fx.actor, async () => {
          await expectUnitAccess(app, fx.orgId, fx.buildingId, fx.unitId, 'porter', false);
          const result = await app.query(INSERT_TICKET_SQL, [
            fx.ticketId,
            fx.orgId,
            fx.buildingId,
            fx.unitId,
            fx.actor.personId,
            'Intento en unidad sin turno',
            'Debe rechazarse sin persistir',
            CREATED_AT,
            CREATED_AT,
            SLA_DUE_AT,
          ]);
          return result.rowCount;
        }),
      );

      expect.soft(error).toMatchObject({ code: '42501' });
      expect.soft(value).toBeNull();
      expect.soft(await countRows(admin, 'public.tickets', fx.ticketId)).toBe(0);
    });
  }, 180_000);

  it('R-TIC-05 · preservación · admin reasigna de responsable A a B activos del mismo edificio sin cambiar estado', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const personAId = randomUUID();
      const personBId = randomUUID();

      const fx = await seedTicketScenario(admin, {
        label: 'T-02 reasignacion Admin',
        extraPeople: [
          { id: personAId, staff: { position: 'Tecnico A', isActive: true } },
          { id: personBId, staff: { position: 'Tecnico B', isActive: true } },
        ],
        actor: { role: 'admin' },
        ticket: { assignedToPersonId: personAId },
      });

      const originalRow: TicketStateRow = {
        status: 'abierto',
        assigned_to_person_id: personAId,
        created_at: new Date(CREATED_AT),
        updated_at: new Date(CREATED_AT),
        sla_due_at: new Date(SLA_DUE_AT),
        resolved_at: null,
      };

      const update = await withVerifiedActor(app, fx.actor, async () => {
        expect(await readTicketState(app, fx.ticketId)).toEqual([originalRow]);
        return app.query(
          `UPDATE public.tickets
           SET assigned_to_person_id = $2
           WHERE id = $1`,
          [fx.ticketId, personBId],
        );
      });

      expectWriteWithoutReturning(update, 'UPDATE');
      expect(await readTicketState(admin, fx.ticketId)).toEqual([
        { ...originalRow, assigned_to_person_id: personBId },
      ]);
    });
  }, 180_000);

  it('R-TIC-02/R-TIC-05/R-TIC-06 · preservación · contrato INSERT admin con cuatro subcasos rechazados con 42501 y count=0', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const otherPersonId = randomUUID();
      const responsiblePersonId = randomUUID();
      const rlsMessage =
        'new row violates row-level security policy for table "tickets"';
      const privilegeMessage = 'permission denied for table tickets';

      const fx = await seedTicketScenario(admin, {
        label: 'T-02 contrato INSERT admin',
        extraPeople: [
          { id: otherPersonId },
          { id: responsiblePersonId, staff: { isActive: true } },
        ],
        actor: { role: 'admin' },
      });

      await withVerifiedActor(app, fx.actor, () =>
        expectBuildingAccess(app, fx.orgId, fx.buildingId, 'admin', true),
      );

      const cases = [
        {
          subcase: 'status en_curso',
          expectedMessage: rlsMessage,
          sql: `INSERT INTO public.tickets
                (id, org_id, building_id, unit_id, created_by_person_id,
                 type, priority, status, title, description,
                 created_at, updated_at, sla_due_at)
                VALUES
                ($1, $2, $3, $4, $5,
                 'incidente', 'alta', 'en_curso', $6, $7, $8, $9, $10)`,
          params: [
            randomUUID(),
            fx.orgId,
            fx.buildingId,
            fx.unitId,
            fx.actor.personId,
            'Intento status en_curso',
            'Debe rechazarse por la invariante de estado',
            CREATED_AT,
            CREATED_AT,
            SLA_DUE_AT,
          ],
        },
        {
          subcase: 'created_by otra persona valida',
          expectedMessage: rlsMessage,
          sql: INSERT_TICKET_SQL,
          params: [
            randomUUID(),
            fx.orgId,
            fx.buildingId,
            fx.unitId,
            otherPersonId,
            'Intento created_by ajeno',
            'Debe rechazarse por autor distinto del actor',
            CREATED_AT,
            CREATED_AT,
            SLA_DUE_AT,
          ],
        },
        {
          subcase: 'assigned_to_person_id no nulo',
          expectedMessage: privilegeMessage,
          sql: `INSERT INTO public.tickets
                (id, org_id, building_id, unit_id, created_by_person_id,
                 assigned_to_person_id, type, priority, status, title,
                 description, created_at, updated_at, sla_due_at)
                VALUES
                ($1, $2, $3, $4, $5, $6,
                 'incidente', 'alta', 'abierto', $7, $8, $9, $10, $11)`,
          params: [
            randomUUID(),
            fx.orgId,
            fx.buildingId,
            fx.unitId,
            fx.actor.personId,
            responsiblePersonId,
            'Intento assigned_to_person_id',
            'Debe rechazarse por privilegio de columna',
            CREATED_AT,
            CREATED_AT,
            SLA_DUE_AT,
          ],
        },
        {
          subcase: 'resolved_at no nulo',
          expectedMessage: privilegeMessage,
          sql: `INSERT INTO public.tickets
                (id, org_id, building_id, unit_id, created_by_person_id,
                 type, priority, status, title, description,
                 created_at, updated_at, sla_due_at, resolved_at)
                VALUES
                ($1, $2, $3, $4, $5,
                 'incidente', 'alta', 'abierto', $6, $7, $8, $9, $10, $11)`,
          params: [
            randomUUID(),
            fx.orgId,
            fx.buildingId,
            fx.unitId,
            fx.actor.personId,
            'Intento resolved_at',
            'Debe rechazarse por privilegio de columna',
            CREATED_AT,
            CREATED_AT,
            SLA_DUE_AT,
            UPDATED_AT,
          ],
        },
      ];

      for (const testCase of cases) {
        const ticketId = testCase.params[0]!;
        const { error, value } = await captureQueryError(() =>
          withVerifiedActor(app, fx.actor, async () => {
            const result = await app.query(testCase.sql, testCase.params);
            return result.rowCount;
          }),
        );
        const sqlError = error as { code?: string; message?: string } | null;
        expect.soft({
          subcase: testCase.subcase,
          errorCode: sqlError?.code ?? null,
          errorMessage: sqlError?.message ?? null,
          rowCount: value,
          adminCount: await countRows(admin, 'public.tickets', ticketId),
        }).toEqual({
          subcase: testCase.subcase,
          errorCode: '42501',
          errorMessage: testCase.expectedMessage,
          rowCount: null,
          adminCount: 0,
        });
      }
    });
  }, 180_000);
});

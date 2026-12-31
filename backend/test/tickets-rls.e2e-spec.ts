import { randomUUID } from 'node:crypto';

import { type Client, type QueryResult } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createTicketsRlsTemplate,
  dropTicketsRlsTemplate,
  inTransaction,
  seedFixture,
  withDisposableDatabase,
  type StoredTicket,
} from './helpers/tickets-rls.js';

describe('T-02 · R-TIC-02/R-TIC-03/R-TIC-04/R-TIC-08 · grants y RLS de tickets', () => {
  beforeAll(createTicketsRlsTemplate, 180_000);
  afterAll(dropTicketsRlsTemplate, 180_000);

  it('R-TIC-04 · porter con staff activo y turno vigente inserta en su unidad sin RETURNING y admin lee lo persistido', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const staffId = randomUUID();
      const shiftId = randomUUID();
      const ticketId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const updatedAt = '2099-01-02T03:04:05.678Z';
      const slaDueAt = '2099-01-03T03:04:05.678Z';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 RLS ${orgId}`);
        await seed.role('porter', 'Porter T-02', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'T02-A', true);
        await seed.person(personId, orgId, 'Porter T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'porter');
        await seed.staff(staffId, orgId, buildingId, personId, 'Portero', true);
        await seed.shift(
          shiftId,
          orgId,
          buildingId,
          staffId,
          '2020-01-01T00:00:00Z',
          '2999-01-01T00:00:00Z',
        );
      });

      const restricted = await app.query<{
        current_user: string;
        session_user: string;
        bypassrls: boolean;
        rls: boolean;
      }>(`
        SELECT current_user, session_user,
               r.rolbypassrls AS bypassrls,
               pg_catalog.row_security_active('public.tickets'::regclass) AS rls
        FROM pg_catalog.pg_roles r
        WHERE r.rolname = current_user
      `);
      expect(restricted.rows).toEqual([
        {
          current_user: 'ediflow_app',
          session_user: 'ediflow_app',
          bypassrls: false,
          rls: true,
        },
      ]);

      const insert = await withClaims(
        app,
        { sub: authUserId, orgId, appRole: 'porter' },
        async (): Promise<QueryResult> => {
          const actor = await app.query<{
            account_id: string;
            person_id: string;
            org_id: string;
            app_roles: string[];
          }>(
            `SELECT account_id, person_id, org_id, app_roles
             FROM ediflow_private.current_account()`,
          );
          expect(actor.rows).toEqual([
            {
              account_id: accountId,
              person_id: personId,
              org_id: orgId,
              app_roles: ['porter'],
            },
          ]);

          const access = await app.query<{ allowed: boolean }>(
            `SELECT ediflow_private.can_access_unit(
               $1::uuid, $2::uuid, $3::uuid, 'porter'
             ) AS allowed`,
            [orgId, buildingId, unitId],
          );
          expect(access.rows).toEqual([{ allowed: true }]);

          return app
            .query(
              `INSERT INTO public.tickets
               (id, org_id, building_id, unit_id, created_by_person_id,
                type, priority, status, title, description,
                created_at, updated_at, sla_due_at)
               VALUES
               ($1, $2, $3, $4, $5,
                'incidente', 'alta', 'abierto', $6, $7, $8, $9, $10)`,
              [
                ticketId,
                orgId,
                buildingId,
                unitId,
                personId,
                'Ruido en unidad T-02',
                'ticket real para R-TIC-04',
                createdAt,
                updatedAt,
                slaDueAt,
              ],
            )
            .catch((error: unknown) => {
              const sqlError = error as { code?: unknown; message?: unknown };
              console.error('INSERT porter SQLSTATE:', sqlError);
              throw error;
            });
        },
      );

      expect({
        command: insert.command,
        rowCount: insert.rowCount,
        rows: insert.rows,
      }).toEqual({ command: 'INSERT', rowCount: 1, rows: [] });

      // La conexión admin sólo verifica después del COMMIT: porter no tiene SELECT.
      // assigned_to_person_id y resolved_at se omiten en el INSERT y deben quedar NULL.
      const stored = await admin.query<StoredTicket>(
        `SELECT id, org_id, building_id, unit_id, created_by_person_id,
                assigned_to_person_id, type::text AS type,
                priority::text AS priority, status::text AS status,
                title, description, created_at, updated_at, sla_due_at,
                resolved_at
         FROM public.tickets
         WHERE id = $1`,
        [ticketId],
      );
      expect(stored.rows).toEqual([
        {
          id: ticketId,
          org_id: orgId,
          building_id: buildingId,
          unit_id: unitId,
          created_by_person_id: personId,
          assigned_to_person_id: null,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ruido en unidad T-02',
          description: 'ticket real para R-TIC-04',
          created_at: new Date(createdAt),
          updated_at: new Date(updatedAt),
          sla_due_at: new Date(slaDueAt),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  async function withClaims<T>(
    client: Client,
    claims: {
      sub: string;
      orgId: string;
      appRole: 'resident' | 'porter' | 'admin';
    },
    run: () => Promise<T>,
  ): Promise<T> {
    return inTransaction(client, async () => {
      await client.query(
        `SELECT pg_catalog.set_config('request.jwt.claims', $1, true)`,
        [
          JSON.stringify({
            sub: claims.sub,
            role: 'authenticated',
            org_id: claims.orgId,
            app_roles: [claims.appRole],
          }),
        ],
      );
      return run();
    });
  }

  it('R-TIC-03 · resident con membresía vencida lee por app_tickets_select el ticket que él creó', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const membershipId = randomUUID();
      const ticketId = randomUUID();

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 resident propio ${orgId}`);
        await seed.role('resident', 'Resident T-02', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio resident T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'T02-RESIDENT', true);
        await seed.person(personId, orgId, 'Resident T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'resident');
        await seed.membership(
          membershipId,
          orgId,
          buildingId,
          unitId,
          personId,
          'tenant',
          '2000-01-01',
          '2001-01-01',
        );
        await seed.ticket({
          id: ticketId,
          orgId: orgId,
          buildingId: buildingId,
          unitId: unitId,
          createdByPersonId: personId,
          type: 'incidente',
          priority: 'media',
          status: 'abierto',
          title: 'Ticket propio con membresía vencida',
          description: 'Debe seguir siendo visible para su autor',
          createdAt: '2099-01-02T03:04:05.678Z',
          updatedAt: '2099-01-02T03:04:05.678Z',
          slaDueAt: '2099-01-05T03:04:05.678Z',
        });
      });

      await withClaims(
        app,
        { sub: authUserId, orgId, appRole: 'resident' },
        async () => {
          const identity = await app.query<{
            current_user: string;
            session_user: string;
            person_id: string;
            org_id: string;
            app_roles: string[];
            rls: boolean;
          }>(`
            SELECT current_user, session_user,
                   a.person_id, a.org_id, a.app_roles,
                   pg_catalog.row_security_active('public.tickets'::regclass) AS rls
            FROM ediflow_private.current_account() a
          `);
          expect(identity.rows).toEqual([
            {
              current_user: 'ediflow_app',
              session_user: 'ediflow_app',
              person_id: personId,
              org_id: orgId,
              app_roles: ['resident'],
              rls: true,
            },
          ]);

          const access = await app.query<{ allowed: boolean }>(
            `SELECT ediflow_private.can_access_unit(
               $1::uuid, $2::uuid, $3::uuid, 'resident'
             ) AS allowed`,
            [orgId, buildingId, unitId],
          );
          expect(access.rows).toEqual([{ allowed: false }]);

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
            [ticketId],
          );
          expect(selected.rows).toEqual([
            {
              id: ticketId,
              org_id: orgId,
              building_id: buildingId,
              unit_id: unitId,
              created_by_person_id: personId,
              status: 'abierto',
            },
          ]);
        },
      );
    });
  }, 180_000);

  it('R-TIC-03 · preservación · porter no lee por SELECT ni siquiera un ticket creado por él', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const staffId = randomUUID();
      const shiftId = randomUUID();
      const ticketId = randomUUID();

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 porter sin select ${orgId}`);
        await seed.role('porter', 'Porter T-02 preservation', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio porter T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'T02-PORTER', true);
        await seed.person(personId, orgId, 'Porter sin SELECT T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'porter');
        await seed.staff(staffId, orgId, buildingId, personId, 'Portero', true);
        await seed.shift(
          shiftId,
          orgId,
          buildingId,
          staffId,
          '2020-01-01T00:00:00Z',
          '2999-01-01T00:00:00Z',
        );
        await seed.ticket({
          id: ticketId,
          orgId: orgId,
          buildingId: buildingId,
          unitId: unitId,
          createdByPersonId: personId,
          type: 'mantenimiento',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket propio de porter',
          description: 'No debe ser legible por porter',
          createdAt: '2099-01-02T03:04:05.678Z',
          updatedAt: '2099-01-02T03:04:05.678Z',
          slaDueAt: '2099-01-03T03:04:05.678Z',
        });
      });

      await withClaims(
        app,
        { sub: authUserId, orgId, appRole: 'porter' },
        async () => {
          const identity = await app.query<{
            current_user: string;
            session_user: string;
            person_id: string;
            org_id: string;
            app_roles: string[];
            rls: boolean;
          }>(`
            SELECT current_user, session_user,
                   a.person_id, a.org_id, a.app_roles,
                   pg_catalog.row_security_active('public.tickets'::regclass) AS rls
            FROM ediflow_private.current_account() a
          `);
          expect(identity.rows).toEqual([
            {
              current_user: 'ediflow_app',
              session_user: 'ediflow_app',
              person_id: personId,
              org_id: orgId,
              app_roles: ['porter'],
              rls: true,
            },
          ]);

          const access = await app.query<{ allowed: boolean }>(
            `SELECT ediflow_private.can_access_unit(
               $1::uuid, $2::uuid, $3::uuid, 'porter'
             ) AS allowed`,
            [orgId, buildingId, unitId],
          );
          expect(access.rows).toEqual([{ allowed: true }]);

          const selected = await app.query<{
            id: string;
            created_by_person_id: string;
          }>(
            `SELECT id, created_by_person_id
             FROM public.tickets
             WHERE id = $1`,
            [ticketId],
          );
          expect(selected.rows).toEqual([]);
        },
      );
    });
  }, 180_000);

  it('R-TIC-02 · resident con membresía vigente inserta un ticket en su unidad como ediflow_app sin RETURNING y admin lee lo persistido', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const membershipId = randomUUID();
      const ticketId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const updatedAt = '2099-01-02T03:04:05.678Z';
      const slaDueAt = '2099-01-03T03:04:05.678Z';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 resident insert ${orgId}`);
        await seed.role('resident', 'Resident T-02 insert', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio resident insert T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'T02-RESIDENT-INSERT', true);
        await seed.person(personId, orgId, 'Resident insert T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'resident');
        await seed.membership(
          membershipId,
          orgId,
          buildingId,
          unitId,
          personId,
          'tenant',
          '2000-01-01',
          null,
        );
      });

      const insert = await withClaims(
        app,
        { sub: authUserId, orgId, appRole: 'resident' },
        async () => {
          const identity = await app.query<{
            current_user: string;
            session_user: string;
            person_id: string;
            org_id: string;
            app_roles: string[];
            rls: boolean;
          }>(`
            SELECT current_user, session_user,
                   a.person_id, a.org_id, a.app_roles,
                   pg_catalog.row_security_active('public.tickets'::regclass) AS rls
            FROM ediflow_private.current_account() a
          `);
          expect(identity.rows).toEqual([
            {
              current_user: 'ediflow_app',
              session_user: 'ediflow_app',
              person_id: personId,
              org_id: orgId,
              app_roles: ['resident'],
              rls: true,
            },
          ]);

          const access = await app.query<{ allowed: boolean }>(
            `SELECT ediflow_private.can_access_unit(
               $1::uuid, $2::uuid, $3::uuid, 'resident'
             ) AS allowed`,
            [orgId, buildingId, unitId],
          );
          expect(access.rows).toEqual([{ allowed: true }]);

          return app
            .query(
              `INSERT INTO public.tickets
             (id, org_id, building_id, unit_id, created_by_person_id,
              type, priority, status, title, description,
              created_at, updated_at, sla_due_at)
             VALUES
             ($1, $2, $3, $4, $5,
              'incidente', 'alta', 'abierto', $6, $7, $8, $9, $10)`,
              [
                ticketId,
                orgId,
                buildingId,
                unitId,
                personId,
                'Ticket resident con membresía vigente',
                'Debe persistir sin RETURNING',
                createdAt,
                updatedAt,
                slaDueAt,
              ],
            )
            .catch((error: unknown) => {
              const sqlError = error as { code?: unknown; message?: unknown };
              console.error('INSERT resident SQLSTATE:', sqlError);
              throw error;
            });
        },
      );

      expect({
        command: insert.command,
        rowCount: insert.rowCount,
        rows: insert.rows,
      }).toEqual({ command: 'INSERT', rowCount: 1, rows: [] });

      const stored = await admin.query<StoredTicket>(
        `SELECT id, org_id, building_id, unit_id, created_by_person_id,
                assigned_to_person_id, type::text AS type,
                priority::text AS priority, status::text AS status,
                title, description, created_at, updated_at, sla_due_at,
                resolved_at
         FROM public.tickets
         WHERE id = $1`,
        [ticketId],
      );
      expect(stored.rows).toEqual([
        {
          id: ticketId,
          org_id: orgId,
          building_id: buildingId,
          unit_id: unitId,
          created_by_person_id: personId,
          assigned_to_person_id: null,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket resident con membresía vigente',
          description: 'Debe persistir sin RETURNING',
          created_at: new Date(createdAt),
          updated_at: new Date(updatedAt),
          sla_due_at: new Date(slaDueAt),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-02 · preservación · resident sin membresía en otra unidad no puede insertar allí', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const ownUnitId = randomUUID();
      const otherUnitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const membershipId = randomUUID();
      const ticketId = randomUUID();

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 resident otra unidad ${orgId}`);
        await seed.role('resident', 'Resident T-02 otra unidad', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio dos unidades T-02',
          'Fixture real',
          true,
        );
        await seed.unit(ownUnitId, orgId, buildingId, 'T02-OWN', true);
        await seed.unit(otherUnitId, orgId, buildingId, 'T02-OTHER', true);
        await seed.person(personId, orgId, 'Resident otra unidad T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'resident');
        await seed.membership(
          membershipId,
          orgId,
          buildingId,
          ownUnitId,
          personId,
          'tenant',
          '2000-01-01',
          null,
        );
      });

      let insertError: unknown = null;
      try {
        await withClaims(
          app,
          { sub: authUserId, orgId, appRole: 'resident' },
          async () => {
            const identity = await app.query<{
              current_user: string;
              session_user: string;
              person_id: string;
              org_id: string;
              app_roles: string[];
              rls: boolean;
            }>(`
              SELECT current_user, session_user,
                     a.person_id, a.org_id, a.app_roles,
                     pg_catalog.row_security_active('public.tickets'::regclass) AS rls
              FROM ediflow_private.current_account() a
            `);
            expect(identity.rows).toEqual([
              {
                current_user: 'ediflow_app',
                session_user: 'ediflow_app',
                person_id: personId,
                org_id: orgId,
                app_roles: ['resident'],
                rls: true,
              },
            ]);

            const ownAccess = await app.query<{ allowed: boolean }>(
              `SELECT ediflow_private.can_access_unit(
                 $1::uuid, $2::uuid, $3::uuid, 'resident'
               ) AS allowed`,
              [orgId, buildingId, ownUnitId],
            );
            expect(ownAccess.rows).toEqual([{ allowed: true }]);

            const otherAccess = await app.query<{ allowed: boolean }>(
              `SELECT ediflow_private.can_access_unit(
                 $1::uuid, $2::uuid, $3::uuid, 'resident'
               ) AS allowed`,
              [orgId, buildingId, otherUnitId],
            );
            expect(otherAccess.rows).toEqual([{ allowed: false }]);

            await app.query(
              `INSERT INTO public.tickets
               (id, org_id, building_id, unit_id, created_by_person_id,
                type, priority, status, title, description,
                created_at, updated_at, sla_due_at)
               VALUES
               ($1, $2, $3, $4, $5,
                'incidente', 'alta', 'abierto', $6, $7,
                '2099-01-02T03:04:05.678Z',
                '2099-01-02T03:04:05.678Z',
                '2099-01-03T03:04:05.678Z')`,
              [
                ticketId,
                orgId,
                buildingId,
                otherUnitId,
                personId,
                'Intento en unidad ajena',
                'Debe rechazarse sin persistir',
              ],
            );
          },
        );
      } catch (error) {
        insertError = error;
      }

      expect.soft(insertError).toMatchObject({ code: '42501' });
      const stored = await admin.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM public.tickets WHERE id = $1',
        [ticketId],
      );
      expect.soft(stored.rows[0]?.n).toBe(0);
    });
  }, 180_000);

  it('R-TIC-02 · resident con membresía vigente en al menos una unidad del edificio inserta área común con unit_id NULL y admin la lee persistida', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const membershipId = randomUUID();
      const ticketId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const updatedAt = '2099-01-02T03:04:05.678Z';
      const slaDueAt = '2099-01-03T03:04:05.678Z';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 resident área común ${orgId}`);
        await seed.role('resident', 'Resident T-02 área común', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio área común T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'T02-AREA-COMUN', true);
        await seed.person(personId, orgId, 'Resident área común T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'resident');
        await seed.membership(
          membershipId,
          orgId,
          buildingId,
          unitId,
          personId,
          'tenant',
          '2000-01-01',
          null,
        );
      });

      const insert = await withClaims(
        app,
        { sub: authUserId, orgId, appRole: 'resident' },
        async () => {
          const identity = await app.query<{
            current_user: string;
            session_user: string;
            person_id: string;
            org_id: string;
            app_roles: string[];
            rls: boolean;
          }>(`
            SELECT current_user, session_user,
                   a.person_id, a.org_id, a.app_roles,
                   pg_catalog.row_security_active('public.tickets'::regclass) AS rls
            FROM ediflow_private.current_account() a
          `);
          expect(identity.rows).toEqual([
            {
              current_user: 'ediflow_app',
              session_user: 'ediflow_app',
              person_id: personId,
              org_id: orgId,
              app_roles: ['resident'],
              rls: true,
            },
          ]);

          const access = await app.query<{ allowed: boolean }>(
            `SELECT ediflow_private.can_access_building(
               $1::uuid, $2::uuid, 'resident'
             ) AS allowed`,
            [orgId, buildingId],
          );
          expect(access.rows).toEqual([{ allowed: true }]);

          return app
            .query(
              `INSERT INTO public.tickets
             (id, org_id, building_id, unit_id, created_by_person_id,
              type, priority, status, title, description,
              created_at, updated_at, sla_due_at)
             VALUES
             ($1, $2, $3, NULL, $4,
              'incidente', 'alta', 'abierto', $5, $6, $7, $8, $9)`,
              [
                ticketId,
                orgId,
                buildingId,
                personId,
                'Ticket resident de área común',
                'Debe persistir con unit_id NULL',
                createdAt,
                updatedAt,
                slaDueAt,
              ],
            )
            .catch((error: unknown) => {
              const sqlError = error as { code?: unknown; message?: unknown };
              console.error('INSERT resident área común SQLSTATE:', sqlError);
              throw error;
            });
        },
      );

      expect({
        command: insert.command,
        rowCount: insert.rowCount,
        rows: insert.rows,
      }).toEqual({ command: 'INSERT', rowCount: 1, rows: [] });

      const stored = await admin.query<{
        id: string;
        org_id: string;
        building_id: string;
        unit_id: string | null;
        created_by_person_id: string;
        assigned_to_person_id: string | null;
        status: string;
        created_at: Date;
        updated_at: Date;
        sla_due_at: Date;
        resolved_at: Date | null;
      }>(
        `SELECT id, org_id, building_id, unit_id, created_by_person_id,
                assigned_to_person_id, status::text AS status,
                created_at, updated_at, sla_due_at, resolved_at
         FROM public.tickets
         WHERE id = $1`,
        [ticketId],
      );
      expect(stored.rows).toEqual([
        {
          id: ticketId,
          org_id: orgId,
          building_id: buildingId,
          unit_id: null,
          created_by_person_id: personId,
          assigned_to_person_id: null,
          status: 'abierto',
          created_at: new Date(createdAt),
          updated_at: new Date(updatedAt),
          sla_due_at: new Date(slaDueAt),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-02 · preservación · resident sin membresía vigente en ninguna unidad del edificio no puede insertar área común allí', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const membershipId = randomUUID();
      const ticketId = randomUUID();

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 área común sin acceso ${orgId}`);
        await seed.role('resident', 'Resident T-02 sin área común', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio sin membresía vigente T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'T02-NO-AREA-COMUN', true);
        await seed.person(
          personId,
          orgId,
          'Resident sin área común T-02',
          true,
        );
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'resident');
        await seed.membership(
          membershipId,
          orgId,
          buildingId,
          unitId,
          personId,
          'tenant',
          '2000-01-01',
          '2001-01-01',
        );
      });

      let insertError: unknown = null;
      try {
        await withClaims(
          app,
          { sub: authUserId, orgId, appRole: 'resident' },
          async () => {
            const identity = await app.query<{
              current_user: string;
              session_user: string;
              person_id: string;
              org_id: string;
              app_roles: string[];
              rls: boolean;
            }>(`
              SELECT current_user, session_user,
                     a.person_id, a.org_id, a.app_roles,
                     pg_catalog.row_security_active('public.tickets'::regclass) AS rls
              FROM ediflow_private.current_account() a
            `);
            expect(identity.rows).toEqual([
              {
                current_user: 'ediflow_app',
                session_user: 'ediflow_app',
                person_id: personId,
                org_id: orgId,
                app_roles: ['resident'],
                rls: true,
              },
            ]);

            const access = await app.query<{ allowed: boolean }>(
              `SELECT ediflow_private.can_access_building(
                 $1::uuid, $2::uuid, 'resident'
               ) AS allowed`,
              [orgId, buildingId],
            );
            expect(access.rows).toEqual([{ allowed: false }]);

            await app.query(
              `INSERT INTO public.tickets
               (id, org_id, building_id, unit_id, created_by_person_id,
                type, priority, status, title, description,
                created_at, updated_at, sla_due_at)
               VALUES
               ($1, $2, $3, NULL, $4,
                'incidente', 'alta', 'abierto', $5, $6,
                '2099-01-02T03:04:05.678Z',
                '2099-01-02T03:04:05.678Z',
                '2099-01-03T03:04:05.678Z')`,
              [
                ticketId,
                orgId,
                buildingId,
                personId,
                'Intento de área común sin membresía',
                'Debe rechazarse sin persistir',
              ],
            );
          },
        );
      } catch (error) {
        insertError = error;
      }

      expect.soft(insertError).toMatchObject({ code: '42501' });
      const stored = await admin.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM public.tickets WHERE id = $1',
        [ticketId],
      );
      expect.soft(stored.rows[0]?.n).toBe(0);
    });
  }, 180_000);

  it('R-TIC-04 · porter con staff activo y turno vigente inserta área común en su edificio y admin la lee persistida', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const staffId = randomUUID();
      const shiftId = randomUUID();
      const ticketId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const updatedAt = '2099-01-02T03:04:05.678Z';
      const slaDueAt = '2099-01-03T03:04:05.678Z';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 porter área común ${orgId}`);
        await seed.role('porter', 'Porter T-02 área común', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio porter área común T-02',
          'Fixture real',
          true,
        );
        await seed.person(personId, orgId, 'Porter área común T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'porter');
        await seed.staff(staffId, orgId, buildingId, personId, 'Portero', true);
        await seed.shift(
          shiftId,
          orgId,
          buildingId,
          staffId,
          '2020-01-01T00:00:00Z',
          '2999-01-01T00:00:00Z',
        );
      });

      const insert = await withClaims(
        app,
        { sub: authUserId, orgId, appRole: 'porter' },
        async () => {
          const identity = await app.query<{
            current_user: string;
            session_user: string;
            person_id: string;
            org_id: string;
            app_roles: string[];
            rls: boolean;
          }>(`
            SELECT current_user, session_user,
                   a.person_id, a.org_id, a.app_roles,
                   pg_catalog.row_security_active('public.tickets'::regclass) AS rls
            FROM ediflow_private.current_account() a
          `);
          expect(identity.rows).toEqual([
            {
              current_user: 'ediflow_app',
              session_user: 'ediflow_app',
              person_id: personId,
              org_id: orgId,
              app_roles: ['porter'],
              rls: true,
            },
          ]);

          const access = await app.query<{ allowed: boolean }>(
            `SELECT ediflow_private.can_access_building(
               $1::uuid, $2::uuid, 'porter'
             ) AS allowed`,
            [orgId, buildingId],
          );
          expect(access.rows).toEqual([{ allowed: true }]);

          return app
            .query(
              `INSERT INTO public.tickets
             (id, org_id, building_id, unit_id, created_by_person_id,
              type, priority, status, title, description,
              created_at, updated_at, sla_due_at)
             VALUES
             ($1, $2, $3, NULL, $4,
              'incidente', 'alta', 'abierto', $5, $6, $7, $8, $9)`,
              [
                ticketId,
                orgId,
                buildingId,
                personId,
                'Ticket porter de área común',
                'Debe persistir con unit_id NULL',
                createdAt,
                updatedAt,
                slaDueAt,
              ],
            )
            .catch((error: unknown) => {
              const sqlError = error as { code?: unknown; message?: unknown };
              console.error('INSERT porter área común SQLSTATE:', sqlError);
              throw error;
            });
        },
      );

      expect({
        command: insert.command,
        rowCount: insert.rowCount,
        rows: insert.rows,
      }).toEqual({ command: 'INSERT', rowCount: 1, rows: [] });

      const stored = await admin.query<{
        id: string;
        org_id: string;
        building_id: string;
        unit_id: string | null;
        created_by_person_id: string;
        assigned_to_person_id: string | null;
        status: string;
        created_at: Date;
        updated_at: Date;
        sla_due_at: Date;
        resolved_at: Date | null;
      }>(
        `SELECT id, org_id, building_id, unit_id, created_by_person_id,
                assigned_to_person_id, status::text AS status,
                created_at, updated_at, sla_due_at, resolved_at
         FROM public.tickets
         WHERE id = $1`,
        [ticketId],
      );
      expect(stored.rows).toEqual([
        {
          id: ticketId,
          org_id: orgId,
          building_id: buildingId,
          unit_id: null,
          created_by_person_id: personId,
          assigned_to_person_id: null,
          status: 'abierto',
          created_at: new Date(createdAt),
          updated_at: new Date(updatedAt),
          sla_due_at: new Date(slaDueAt),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-04 · preservación · porter con staff activo pero sin turno vigente no puede insertar área común', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const staffId = randomUUID();
      const shiftId = randomUUID();
      const ticketId = randomUUID();

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 porter sin turno área común ${orgId}`);
        await seed.role('porter', 'Porter T-02 sin turno', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio porter sin turno T-02',
          'Fixture real',
          true,
        );
        await seed.person(personId, orgId, 'Porter sin turno T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'porter');
        await seed.staff(staffId, orgId, buildingId, personId, 'Portero', true);
        await seed.shift(
          shiftId,
          orgId,
          buildingId,
          staffId,
          '2000-01-01T00:00:00Z',
          '2001-01-01T00:00:00Z',
        );
      });

      let insertError: unknown = null;
      try {
        await withClaims(
          app,
          { sub: authUserId, orgId, appRole: 'porter' },
          async () => {
            const identity = await app.query<{
              current_user: string;
              session_user: string;
              person_id: string;
              org_id: string;
              app_roles: string[];
              rls: boolean;
            }>(`
              SELECT current_user, session_user,
                     a.person_id, a.org_id, a.app_roles,
                     pg_catalog.row_security_active('public.tickets'::regclass) AS rls
              FROM ediflow_private.current_account() a
            `);
            expect(identity.rows).toEqual([
              {
                current_user: 'ediflow_app',
                session_user: 'ediflow_app',
                person_id: personId,
                org_id: orgId,
                app_roles: ['porter'],
                rls: true,
              },
            ]);

            const access = await app.query<{ allowed: boolean }>(
              `SELECT ediflow_private.can_access_building(
                 $1::uuid, $2::uuid, 'porter'
               ) AS allowed`,
              [orgId, buildingId],
            );
            expect(access.rows).toEqual([{ allowed: false }]);

            await app.query(
              `INSERT INTO public.tickets
               (id, org_id, building_id, unit_id, created_by_person_id,
                type, priority, status, title, description,
                created_at, updated_at, sla_due_at)
               VALUES
               ($1, $2, $3, NULL, $4,
                'incidente', 'alta', 'abierto', $5, $6,
                '2099-01-02T03:04:05.678Z',
                '2099-01-02T03:04:05.678Z',
                '2099-01-03T03:04:05.678Z')`,
              [
                ticketId,
                orgId,
                buildingId,
                personId,
                'Intento de área común sin turno',
                'Debe rechazarse sin persistir',
              ],
            );
          },
        );
      } catch (error) {
        insertError = error;
      }

      expect.soft(insertError).toMatchObject({ code: '42501' });
      const stored = await admin.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM public.tickets WHERE id = $1',
        [ticketId],
      );
      expect.soft(stored.rows[0]?.n).toBe(0);
    });
  }, 180_000);

  it('R-TIC-03 · preservación · admin lee tickets de su organización pero no de otra', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgAId = randomUUID();
      const orgBId = randomUUID();
      const buildingAId = randomUUID();
      const buildingBId = randomUUID();
      const unitAId = randomUUID();
      const unitBId = randomUUID();
      const adminPersonId = randomUUID();
      const otherPersonId = randomUUID();
      const adminAccountId = randomUUID();
      const adminAuthUserId = randomUUID();
      const ticketAId = randomUUID();
      const ticketBId = randomUUID();

      await seedFixture(admin, async (seed) => {
        await seed.org(orgAId, `T-02 admin org A ${orgAId}`);
        await seed.org(orgBId, `T-02 admin org B ${orgBId}`);
        await seed.role('admin', 'Admin T-02', true);
        await seed.building(
          buildingAId,
          orgAId,
          'Edificio admin A',
          'Fixture real',
          true,
        );
        await seed.building(
          buildingBId,
          orgBId,
          'Edificio admin B',
          'Fixture real',
          true,
        );
        await seed.unit(unitAId, orgAId, buildingAId, 'ADMIN-A', true);
        await seed.unit(unitBId, orgBId, buildingBId, 'ADMIN-B', true);
        await seed.person(adminPersonId, orgAId, 'Admin org A T-02', true);
        await seed.person(otherPersonId, orgBId, 'Autor org B T-02', true);
        await seed.account(
          adminAccountId,
          orgAId,
          adminPersonId,
          adminAuthUserId,
        );
        await seed.accountRole(orgAId, adminAccountId, 'admin');
        await seed.ticket({
          id: ticketAId,
          orgId: orgAId,
          buildingId: buildingAId,
          unitId: unitAId,
          createdByPersonId: adminPersonId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket admin org A',
          description: 'Visible para admin A',
          createdAt: '2099-01-02T03:04:05.678Z',
          updatedAt: '2099-01-02T03:04:05.678Z',
          slaDueAt: '2099-01-03T03:04:05.678Z',
        });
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
          createdAt: '2099-01-02T03:04:05.678Z',
          updatedAt: '2099-01-02T03:04:05.678Z',
          slaDueAt: '2099-01-03T03:04:05.678Z',
        });
      });

      await withClaims(
        app,
        { sub: adminAuthUserId, orgId: orgAId, appRole: 'admin' },
        async () => {
          const identity = await app.query<{
            current_user: string;
            session_user: string;
            person_id: string;
            org_id: string;
            app_roles: string[];
            rls: boolean;
          }>(`
            SELECT current_user, session_user,
                   a.person_id, a.org_id, a.app_roles,
                   pg_catalog.row_security_active('public.tickets'::regclass) AS rls
            FROM ediflow_private.current_account() a
          `);
          expect(identity.rows).toEqual([
            {
              current_user: 'ediflow_app',
              session_user: 'ediflow_app',
              person_id: adminPersonId,
              org_id: orgAId,
              app_roles: ['admin'],
              rls: true,
            },
          ]);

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
            [ticketAId],
          );
          expect(ownOrg.rows).toEqual([
            {
              id: ticketAId,
              org_id: orgAId,
              building_id: buildingAId,
              unit_id: unitAId,
              created_by_person_id: adminPersonId,
              status: 'abierto',
            },
          ]);

          const otherOrg = await app.query<{ id: string }>(
            'SELECT id FROM public.tickets WHERE id = $1',
            [ticketBId],
          );
          expect(otherOrg.rows).toEqual([]);
        },
      );
    });
  }, 180_000);

  it('R-TIC-03 · admin inserta un ticket en una unidad activa de su organización como ediflow_app sin RETURNING y admin de fixture lee lo persistido', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const ticketId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const updatedAt = '2099-01-02T03:04:05.678Z';
      const slaDueAt = '2099-01-03T03:04:05.678Z';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 admin insert ${orgId}`);
        await seed.role('admin', 'Admin T-02 insert', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio admin insert T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'ADMIN-INSERT', true);
        await seed.person(personId, orgId, 'Admin insert T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'admin');
      });

      const insert = await withClaims(
        app,
        { sub: authUserId, orgId, appRole: 'admin' },
        async () => {
          const identity = await app.query<{
            current_user: string;
            session_user: string;
            person_id: string;
            org_id: string;
            app_roles: string[];
            rls: boolean;
          }>(`
            SELECT current_user, session_user,
                   a.person_id, a.org_id, a.app_roles,
                   pg_catalog.row_security_active('public.tickets'::regclass) AS rls
            FROM ediflow_private.current_account() a
          `);
          expect(identity.rows).toEqual([
            {
              current_user: 'ediflow_app',
              session_user: 'ediflow_app',
              person_id: personId,
              org_id: orgId,
              app_roles: ['admin'],
              rls: true,
            },
          ]);

          const access = await app.query<{ allowed: boolean }>(
            `SELECT ediflow_private.can_access_building(
               $1::uuid, $2::uuid, 'admin'
             ) AS allowed`,
            [orgId, buildingId],
          );
          expect(access.rows).toEqual([{ allowed: true }]);

          return app
            .query(
              `INSERT INTO public.tickets
             (id, org_id, building_id, unit_id, created_by_person_id,
              type, priority, status, title, description,
              created_at, updated_at, sla_due_at)
             VALUES
             ($1, $2, $3, $4, $5,
              'incidente', 'alta', 'abierto', $6, $7, $8, $9, $10)`,
              [
                ticketId,
                orgId,
                buildingId,
                unitId,
                personId,
                'Ticket admin en unidad',
                'Debe persistir sin RETURNING',
                createdAt,
                updatedAt,
                slaDueAt,
              ],
            )
            .catch((error: unknown) => {
              const sqlError = error as { code?: unknown; message?: unknown };
              console.error('INSERT admin unidad SQLSTATE:', sqlError);
              throw error;
            });
        },
      );

      expect({
        command: insert.command,
        rowCount: insert.rowCount,
        rows: insert.rows,
      }).toEqual({ command: 'INSERT', rowCount: 1, rows: [] });

      const stored = await admin.query<StoredTicket>(
        `SELECT id, org_id, building_id, unit_id, created_by_person_id,
                assigned_to_person_id, type::text AS type,
                priority::text AS priority, status::text AS status,
                title, description, created_at, updated_at, sla_due_at,
                resolved_at
         FROM public.tickets
         WHERE id = $1`,
        [ticketId],
      );
      expect(stored.rows).toEqual([
        {
          id: ticketId,
          org_id: orgId,
          building_id: buildingId,
          unit_id: unitId,
          created_by_person_id: personId,
          assigned_to_person_id: null,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket admin en unidad',
          description: 'Debe persistir sin RETURNING',
          created_at: new Date(createdAt),
          updated_at: new Date(updatedAt),
          sla_due_at: new Date(slaDueAt),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-03 · admin inserta área común en un edificio activo de su org como ediflow_app sin RETURNING y fixture admin lee lo persistido', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const ticketId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const updatedAt = '2099-01-02T03:04:05.678Z';
      const slaDueAt = '2099-01-03T03:04:05.678Z';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 admin área común ${orgId}`);
        await seed.role('admin', 'Admin T-02 área común', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio admin área común T-02',
          'Fixture real',
          true,
        );
        await seed.person(personId, orgId, 'Admin área común T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'admin');
      });

      const insert = await withClaims(
        app,
        { sub: authUserId, orgId, appRole: 'admin' },
        async () => {
          const identity = await app.query<{
            current_user: string;
            session_user: string;
            person_id: string;
            org_id: string;
            app_roles: string[];
            rls: boolean;
          }>(`
            SELECT current_user, session_user,
                   a.person_id, a.org_id, a.app_roles,
                   pg_catalog.row_security_active('public.tickets'::regclass) AS rls
            FROM ediflow_private.current_account() a
          `);
          expect(identity.rows).toEqual([
            {
              current_user: 'ediflow_app',
              session_user: 'ediflow_app',
              person_id: personId,
              org_id: orgId,
              app_roles: ['admin'],
              rls: true,
            },
          ]);

          const access = await app.query<{ allowed: boolean }>(
            `SELECT ediflow_private.can_access_building(
               $1::uuid, $2::uuid, 'admin'
             ) AS allowed`,
            [orgId, buildingId],
          );
          expect(access.rows).toEqual([{ allowed: true }]);

          return app
            .query(
              `INSERT INTO public.tickets
             (id, org_id, building_id, unit_id, created_by_person_id,
              type, priority, status, title, description,
              created_at, updated_at, sla_due_at)
             VALUES
             ($1, $2, $3, NULL, $4,
              'incidente', 'alta', 'abierto', $5, $6, $7, $8, $9)`,
              [
                ticketId,
                orgId,
                buildingId,
                personId,
                'Ticket admin de área común',
                'Debe persistir con unit_id NULL',
                createdAt,
                updatedAt,
                slaDueAt,
              ],
            )
            .catch((error: unknown) => {
              const sqlError = error as { code?: unknown; message?: unknown };
              console.error('INSERT admin área común SQLSTATE:', sqlError);
              throw error;
            });
        },
      );

      expect({
        command: insert.command,
        rowCount: insert.rowCount,
        rows: insert.rows,
      }).toEqual({ command: 'INSERT', rowCount: 1, rows: [] });

      const stored = await admin.query<{
        id: string;
        org_id: string;
        building_id: string;
        unit_id: string | null;
        created_by_person_id: string;
        assigned_to_person_id: string | null;
        status: string;
        created_at: Date;
        updated_at: Date;
        sla_due_at: Date;
        resolved_at: Date | null;
      }>(
        `SELECT id, org_id, building_id, unit_id, created_by_person_id,
                assigned_to_person_id, status::text AS status,
                created_at, updated_at, sla_due_at, resolved_at
         FROM public.tickets
         WHERE id = $1`,
        [ticketId],
      );
      expect(stored.rows).toEqual([
        {
          id: ticketId,
          org_id: orgId,
          building_id: buildingId,
          unit_id: null,
          created_by_person_id: personId,
          assigned_to_person_id: null,
          status: 'abierto',
          created_at: new Date(createdAt),
          updated_at: new Date(updatedAt),
          sla_due_at: new Date(slaDueAt),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-03 · preservación · admin de org A no inserta área común en edificio de org B', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgAId = randomUUID();
      const orgBId = randomUUID();
      const buildingBId = randomUUID();
      const adminPersonId = randomUUID();
      const authorBPersonId = randomUUID();
      const adminAccountId = randomUUID();
      const adminAuthUserId = randomUUID();
      const ticketId = randomUUID();

      await seedFixture(admin, async (seed) => {
        await seed.org(orgAId, `T-02 admin A ${orgAId}`);
        await seed.org(orgBId, `T-02 admin B ${orgBId}`);
        await seed.role('admin', 'Admin T-02 org cruzada', true);
        await seed.building(
          buildingBId,
          orgBId,
          'Edificio org B T-02',
          'Fixture real',
          true,
        );
        await seed.person(adminPersonId, orgAId, 'Admin org A T-02', true);
        await seed.person(
          authorBPersonId,
          orgBId,
          'Autor válido org B T-02',
          true,
        );
        await seed.account(
          adminAccountId,
          orgAId,
          adminPersonId,
          adminAuthUserId,
        );
        await seed.accountRole(orgAId, adminAccountId, 'admin');
      });

      let insertError: unknown = null;
      try {
        await withClaims(
          app,
          { sub: adminAuthUserId, orgId: orgAId, appRole: 'admin' },
          async () => {
            const identity = await app.query<{
              current_user: string;
              session_user: string;
              person_id: string;
              org_id: string;
              app_roles: string[];
              rls: boolean;
            }>(`
              SELECT current_user, session_user,
                     a.person_id, a.org_id, a.app_roles,
                     pg_catalog.row_security_active('public.tickets'::regclass) AS rls
              FROM ediflow_private.current_account() a
            `);
            expect(identity.rows).toEqual([
              {
                current_user: 'ediflow_app',
                session_user: 'ediflow_app',
                person_id: adminPersonId,
                org_id: orgAId,
                app_roles: ['admin'],
                rls: true,
              },
            ]);

            const access = await app.query<{ allowed: boolean }>(
              `SELECT ediflow_private.can_access_building(
                 $1::uuid, $2::uuid, 'admin'
               ) AS allowed`,
              [orgBId, buildingBId],
            );
            expect(access.rows).toEqual([{ allowed: false }]);

            await app.query(
              `INSERT INTO public.tickets
               (id, org_id, building_id, unit_id, created_by_person_id,
                type, priority, status, title, description,
                created_at, updated_at, sla_due_at)
               VALUES
               ($1, $2, $3, NULL, $4,
                'incidente', 'alta', 'abierto', $5, $6,
                '2099-01-02T03:04:05.678Z',
                '2099-01-02T03:04:05.678Z',
                '2099-01-03T03:04:05.678Z')`,
              [
                ticketId,
                orgBId,
                buildingBId,
                authorBPersonId,
                'Intento admin A en org B',
                'Autor válido en org B; debe rechazarse',
              ],
            );
          },
        );
      } catch (error) {
        insertError = error;
      }

      expect.soft(insertError).toMatchObject({ code: '42501' });
      const stored = await admin.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM public.tickets WHERE id = $1',
        [ticketId],
      );
      expect.soft(stored.rows[0]?.n).toBe(0);
    });
  }, 180_000);

  it('R-TIC-03 · preservación · admin no inserta área común en edificio propio con is_active=false', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const ticketId = randomUUID();

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 admin edificio inactivo ${orgId}`);
        await seed.role('admin', 'Admin T-02 edificio inactivo', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio inactivo T-02',
          'Fixture real',
          false,
        );
        await seed.person(
          personId,
          orgId,
          'Admin edificio inactivo T-02',
          true,
        );
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'admin');
      });

      let insertError: unknown = null;
      try {
        await withClaims(
          app,
          { sub: authUserId, orgId, appRole: 'admin' },
          async () => {
            const identity = await app.query<{
              current_user: string;
              session_user: string;
              person_id: string;
              org_id: string;
              app_roles: string[];
              rls: boolean;
            }>(`
              SELECT current_user, session_user,
                     a.person_id, a.org_id, a.app_roles,
                     pg_catalog.row_security_active('public.tickets'::regclass) AS rls
              FROM ediflow_private.current_account() a
            `);
            expect(identity.rows).toEqual([
              {
                current_user: 'ediflow_app',
                session_user: 'ediflow_app',
                person_id: personId,
                org_id: orgId,
                app_roles: ['admin'],
                rls: true,
              },
            ]);

            const access = await app.query<{ allowed: boolean }>(
              `SELECT ediflow_private.can_access_building(
                 $1::uuid, $2::uuid, 'admin'
               ) AS allowed`,
              [orgId, buildingId],
            );
            expect(access.rows).toEqual([{ allowed: false }]);

            await app.query(
              `INSERT INTO public.tickets
               (id, org_id, building_id, unit_id, created_by_person_id,
                type, priority, status, title, description,
                created_at, updated_at, sla_due_at)
               VALUES
               ($1, $2, $3, NULL, $4,
                'incidente', 'alta', 'abierto', $5, $6,
                '2099-01-02T03:04:05.678Z',
                '2099-01-02T03:04:05.678Z',
                '2099-01-03T03:04:05.678Z')`,
              [
                ticketId,
                orgId,
                buildingId,
                personId,
                'Intento en edificio inactivo',
                'Debe rechazarse sin persistir',
              ],
            );
          },
        );
      } catch (error) {
        insertError = error;
      }

      expect.soft(insertError).toMatchObject({ code: '42501' });
      const stored = await admin.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM public.tickets WHERE id = $1',
        [ticketId],
      );
      expect.soft(stored.rows[0]?.n).toBe(0);
    });
  }, 180_000);

  it('R-TIC-08 · resident con acceso vigente inserta un comentario en un ticket visible y puede leerlo por app_ticket_comments_select', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const membershipId = randomUUID();
      const ticketAuthorId = randomUUID();
      const ticketId = randomUUID();
      const commentId = randomUUID();
      const createdAt = '2099-01-02T04:05:06.789Z';
      const content = 'Comentario resident T-02';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 resident comment ${orgId}`);
        await seed.role('resident', 'Resident T-02 comment', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio resident comment T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'RESIDENT-COMMENT', true);
        await seed.person(personId, orgId, 'Resident comment T-02', true);
        await seed.person(
          ticketAuthorId,
          orgId,
          'Autor ticket resident T-02',
          true,
        );
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'resident');
        await seed.membership(
          membershipId,
          orgId,
          buildingId,
          unitId,
          personId,
          'tenant',
          '2000-01-01',
          null,
        );
        await seed.ticket({
          id: ticketId,
          orgId: orgId,
          buildingId: buildingId,
          unitId: unitId,
          createdByPersonId: ticketAuthorId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket visible resident',
          description: 'Fixture para comentario',
          createdAt: '2099-01-02T03:04:05.678Z',
          updatedAt: '2099-01-02T03:04:05.678Z',
          slaDueAt: '2099-01-03T03:04:05.678Z',
        });
      });

      const claims = { sub: authUserId, orgId, appRole: 'resident' as const };
      const insert = await withClaims(app, claims, async () => {
        const identity = await app.query<{
          current_user: string;
          session_user: string;
          person_id: string;
          org_id: string;
          app_roles: string[];
          rls: boolean;
        }>(`
          SELECT current_user, session_user,
                 a.person_id, a.org_id, a.app_roles,
                 pg_catalog.row_security_active('public.tickets'::regclass) AS rls
          FROM ediflow_private.current_account() a
        `);
        expect(identity.rows).toEqual([
          {
            current_user: 'ediflow_app',
            session_user: 'ediflow_app',
            person_id: personId,
            org_id: orgId,
            app_roles: ['resident'],
            rls: true,
          },
        ]);

        const access = await app.query<{ allowed: boolean }>(
          `SELECT ediflow_private.can_access_unit(
             $1::uuid, $2::uuid, $3::uuid, 'resident'
           ) AS allowed`,
          [orgId, buildingId, unitId],
        );
        expect(access.rows).toEqual([{ allowed: true }]);

        const visibleTicket = await app.query<{ id: string }>(
          'SELECT id FROM public.tickets WHERE id = $1',
          [ticketId],
        );
        expect(visibleTicket.rows).toEqual([{ id: ticketId }]);

        return app
          .query(
            `INSERT INTO public.ticket_comments
           (id, org_id, building_id, unit_id, ticket_id,
            author_person_id, content, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              commentId,
              orgId,
              buildingId,
              unitId,
              ticketId,
              personId,
              content,
              createdAt,
            ],
          )
          .catch((error: unknown) => {
            const sqlError = error as { code?: unknown; message?: unknown };
            console.error('INSERT comment resident SQLSTATE:', sqlError);
            throw error;
          });
      });

      expect({
        command: insert.command,
        rowCount: insert.rowCount,
        rows: insert.rows,
      }).toEqual({ command: 'INSERT', rowCount: 1, rows: [] });

      const selected = await withClaims(app, claims, async () =>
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
          [commentId],
        ),
      );
      expect(selected.rows).toEqual([
        {
          id: commentId,
          ticket_id: ticketId,
          author_person_id: personId,
          content,
          created_at: new Date(createdAt),
        },
      ]);

      const persisted = await admin.query<{ n: number }>(
        `SELECT count(*)::int AS n
         FROM public.ticket_comments
         WHERE id = $1 AND author_person_id = $2 AND created_at = $3`,
        [commentId, personId, createdAt],
      );
      expect(persisted.rows).toEqual([{ n: 1 }]);
    });
  }, 180_000);

  it('R-TIC-08 · preservación · porter no puede INSERTar comentario', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const staffId = randomUUID();
      const shiftId = randomUUID();
      const ticketId = randomUUID();
      const commentId = randomUUID();

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 porter comment insert ${orgId}`);
        await seed.role('porter', 'Porter T-02 comment insert', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio porter comment T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'PORTER-COMMENT', true);
        await seed.person(personId, orgId, 'Porter comment T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'porter');
        await seed.staff(staffId, orgId, buildingId, personId, 'Portero', true);
        await seed.shift(
          shiftId,
          orgId,
          buildingId,
          staffId,
          '2020-01-01T00:00:00Z',
          '2999-01-01T00:00:00Z',
        );
        await seed.ticket({
          id: ticketId,
          orgId: orgId,
          buildingId: buildingId,
          unitId: unitId,
          createdByPersonId: personId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket porter comment',
          description: 'Fixture para rechazo de comentario',
          createdAt: '2099-01-02T03:04:05.678Z',
          updatedAt: '2099-01-02T03:04:05.678Z',
          slaDueAt: '2099-01-03T03:04:05.678Z',
        });
      });

      let insertError: unknown = null;
      try {
        await withClaims(
          app,
          { sub: authUserId, orgId, appRole: 'porter' },
          async () => {
            const identity = await app.query<{
              current_user: string;
              session_user: string;
              person_id: string;
              org_id: string;
              app_roles: string[];
              rls: boolean;
            }>(`
              SELECT current_user, session_user,
                     a.person_id, a.org_id, a.app_roles,
                     pg_catalog.row_security_active('public.tickets'::regclass) AS rls
              FROM ediflow_private.current_account() a
            `);
            expect(identity.rows).toEqual([
              {
                current_user: 'ediflow_app',
                session_user: 'ediflow_app',
                person_id: personId,
                org_id: orgId,
                app_roles: ['porter'],
                rls: true,
              },
            ]);

            const access = await app.query<{ allowed: boolean }>(
              `SELECT ediflow_private.can_access_unit(
                 $1::uuid, $2::uuid, $3::uuid, 'porter'
               ) AS allowed`,
              [orgId, buildingId, unitId],
            );
            expect(access.rows).toEqual([{ allowed: true }]);

            await app.query(
              `INSERT INTO public.ticket_comments
               (id, org_id, building_id, unit_id, ticket_id,
                author_person_id, content, created_at)
               VALUES
               ($1, $2, $3, $4, $5, $6, 'Intento comment porter',
                '2099-01-02T04:05:06.789Z')`,
              [commentId, orgId, buildingId, unitId, ticketId, personId],
            );
          },
        );
      } catch (error) {
        insertError = error;
      }

      expect.soft(insertError).toMatchObject({ code: '42501' });
      const stored = await admin.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM public.ticket_comments WHERE id = $1',
        [commentId],
      );
      expect.soft(stored.rows[0]?.n).toBe(0);
    });
  }, 180_000);

  it('R-TIC-08 · preservación · porter no lee comentarios ni siquiera en ticket y comentario propios', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const staffId = randomUUID();
      const shiftId = randomUUID();
      const ticketId = randomUUID();
      const commentId = randomUUID();

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 porter comment select ${orgId}`);
        await seed.role('porter', 'Porter T-02 comment select', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio porter comment select T-02',
          'Fixture real',
          true,
        );
        await seed.unit(
          unitId,
          orgId,
          buildingId,
          'PORTER-COMMENT-SELECT',
          true,
        );
        await seed.person(personId, orgId, 'Porter comment select T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'porter');
        await seed.staff(staffId, orgId, buildingId, personId, 'Portero', true);
        await seed.shift(
          shiftId,
          orgId,
          buildingId,
          staffId,
          '2020-01-01T00:00:00Z',
          '2999-01-01T00:00:00Z',
        );
        await seed.ticket({
          id: ticketId,
          orgId: orgId,
          buildingId: buildingId,
          unitId: unitId,
          createdByPersonId: personId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket propio porter',
          description: 'Fixture para SELECT de comentario',
          createdAt: '2099-01-02T03:04:05.678Z',
          updatedAt: '2099-01-02T03:04:05.678Z',
          slaDueAt: '2099-01-03T03:04:05.678Z',
        });
        await seed.comment({
          id: commentId,
          orgId: orgId,
          buildingId: buildingId,
          unitId: unitId,
          ticketId: ticketId,
          authorPersonId: personId,
          content: 'Comentario propio sembrado',
          createdAt: '2099-01-02T04:05:06.789Z',
        });
      });

      const seeded = await admin.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM public.ticket_comments WHERE id = $1',
        [commentId],
      );
      expect(seeded.rows).toEqual([{ n: 1 }]);

      await withClaims(
        app,
        { sub: authUserId, orgId, appRole: 'porter' },
        async () => {
          const identity = await app.query<{
            current_user: string;
            session_user: string;
            person_id: string;
            org_id: string;
            app_roles: string[];
            rls: boolean;
          }>(`
            SELECT current_user, session_user,
                   a.person_id, a.org_id, a.app_roles,
                   pg_catalog.row_security_active('public.tickets'::regclass) AS rls
            FROM ediflow_private.current_account() a
          `);
          expect(identity.rows).toEqual([
            {
              current_user: 'ediflow_app',
              session_user: 'ediflow_app',
              person_id: personId,
              org_id: orgId,
              app_roles: ['porter'],
              rls: true,
            },
          ]);

          const access = await app.query<{ allowed: boolean }>(
            `SELECT ediflow_private.can_access_unit(
               $1::uuid, $2::uuid, $3::uuid, 'porter'
             ) AS allowed`,
            [orgId, buildingId, unitId],
          );
          expect(access.rows).toEqual([{ allowed: true }]);

          const selected = await app.query<{ id: string }>(
            'SELECT id FROM public.ticket_comments WHERE id = $1',
            [commentId],
          );
          expect(selected.rows).toEqual([]);
        },
      );
    });
  }, 180_000);

  it('R-TIC-08 · resident inserta y lee comentario de área común en su propio ticket visible', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const membershipId = randomUUID();
      const ticketId = randomUUID();
      const commentId = randomUUID();
      const ticketCreatedAt = '2099-01-02T03:04:05.678Z';
      const commentCreatedAt = '2099-01-02T04:05:06.789Z';
      const content = 'Comentario resident de área común';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 resident comment área común ${orgId}`);
        await seed.role('resident', 'Resident T-02 comment área común', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio comment área común T-02',
          'Fixture real',
          true,
        );
        await seed.unit(
          unitId,
          orgId,
          buildingId,
          'RESIDENT-AREA-COMMENT',
          true,
        );
        await seed.person(
          personId,
          orgId,
          'Resident comment área común T-02',
          true,
        );
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'resident');
        await seed.membership(
          membershipId,
          orgId,
          buildingId,
          unitId,
          personId,
          'tenant',
          '2000-01-01',
          null,
        );
      });

      const claims = { sub: authUserId, orgId, appRole: 'resident' as const };
      const ticketInsert = await withClaims(app, claims, async () => {
        const identity = await app.query<{
          current_user: string;
          session_user: string;
          person_id: string;
          org_id: string;
          app_roles: string[];
          rls: boolean;
        }>(`
          SELECT current_user, session_user,
                 a.person_id, a.org_id, a.app_roles,
                 pg_catalog.row_security_active('public.tickets'::regclass) AS rls
          FROM ediflow_private.current_account() a
        `);
        expect(identity.rows).toEqual([
          {
            current_user: 'ediflow_app',
            session_user: 'ediflow_app',
            person_id: personId,
            org_id: orgId,
            app_roles: ['resident'],
            rls: true,
          },
        ]);

        const access = await app.query<{ allowed: boolean }>(
          `SELECT ediflow_private.can_access_building(
             $1::uuid, $2::uuid, 'resident'
           ) AS allowed`,
          [orgId, buildingId],
        );
        expect(access.rows).toEqual([{ allowed: true }]);

        return app.query(
          `INSERT INTO public.tickets
           (id, org_id, building_id, unit_id, created_by_person_id,
            type, priority, status, title, description,
            created_at, updated_at, sla_due_at)
           VALUES
           ($1, $2, $3, NULL, $4,
            'incidente', 'alta', 'abierto', 'Ticket propio de área común',
            'Fixture para comentario NULL', $5, $5, $6)`,
          [
            ticketId,
            orgId,
            buildingId,
            personId,
            ticketCreatedAt,
            '2099-01-03T03:04:05.678Z',
          ],
        );
      });
      expect({
        command: ticketInsert.command,
        rowCount: ticketInsert.rowCount,
        rows: ticketInsert.rows,
      }).toEqual({ command: 'INSERT', rowCount: 1, rows: [] });

      const storedTicket = await admin.query<{ unit_id: string | null }>(
        'SELECT unit_id FROM public.tickets WHERE id = $1',
        [ticketId],
      );
      expect(storedTicket.rows).toEqual([{ unit_id: null }]);

      const commentInsert = await withClaims(app, claims, async () => {
        const visibleTicket = await app.query<{ id: string }>(
          'SELECT id FROM public.tickets WHERE id = $1',
          [ticketId],
        );
        expect(visibleTicket.rows).toEqual([{ id: ticketId }]);

        return app.query(
          `INSERT INTO public.ticket_comments
           (id, org_id, building_id, unit_id, ticket_id,
            author_person_id, content, created_at)
           VALUES ($1, $2, $3, NULL, $4, $5, $6, $7)`,
          [
            commentId,
            orgId,
            buildingId,
            ticketId,
            personId,
            content,
            commentCreatedAt,
          ],
        );
      });
      expect({
        command: commentInsert.command,
        rowCount: commentInsert.rowCount,
        rows: commentInsert.rows,
      }).toEqual({ command: 'INSERT', rowCount: 1, rows: [] });

      const persisted = await admin.query<{ n: number }>(
        `SELECT count(*)::int AS n
         FROM public.ticket_comments
         WHERE id = $1 AND author_person_id = $2
           AND created_at = $3 AND unit_id IS NULL`,
        [commentId, personId, commentCreatedAt],
      );
      expect(persisted.rows).toEqual([{ n: 1 }]);

      const selected = await withClaims(app, claims, async () =>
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
          [commentId],
        ),
      );
      expect(selected.rows).toEqual([
        {
          id: commentId,
          ticket_id: ticketId,
          unit_id: null,
          author_person_id: personId,
          content,
          created_at: new Date(commentCreatedAt),
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-08 · preservación · resident no inserta comentario en ticket de unidad fuera de su alcance', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const ownUnitId = randomUUID();
      const otherUnitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const membershipId = randomUUID();
      const ticketAuthorId = randomUUID();
      const ticketId = randomUUID();
      const commentId = randomUUID();

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 resident comment fuera alcance ${orgId}`);
        await seed.role(
          'resident',
          'Resident T-02 comment fuera alcance',
          true,
        );
        await seed.building(
          buildingId,
          orgId,
          'Edificio comment fuera alcance T-02',
          'Fixture real',
          true,
        );
        await seed.unit(ownUnitId, orgId, buildingId, 'COMMENT-OWN', true);
        await seed.unit(otherUnitId, orgId, buildingId, 'COMMENT-OTHER', true);
        await seed.person(
          personId,
          orgId,
          'Resident comment fuera alcance T-02',
          true,
        );
        await seed.person(
          ticketAuthorId,
          orgId,
          'Autor ticket fuera alcance T-02',
          true,
        );
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'resident');
        await seed.membership(
          membershipId,
          orgId,
          buildingId,
          ownUnitId,
          personId,
          'tenant',
          '2000-01-01',
          null,
        );
        await seed.ticket({
          id: ticketId,
          orgId: orgId,
          buildingId: buildingId,
          unitId: otherUnitId,
          createdByPersonId: ticketAuthorId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket fuera de alcance',
          description: 'Fixture para rechazo RLS',
          createdAt: '2099-01-02T03:04:05.678Z',
          updatedAt: '2099-01-02T03:04:05.678Z',
          slaDueAt: '2099-01-03T03:04:05.678Z',
        });
      });

      let insertError: unknown = null;
      try {
        await withClaims(
          app,
          { sub: authUserId, orgId, appRole: 'resident' },
          async () => {
            const access = await app.query<{ allowed: boolean }>(
              `SELECT ediflow_private.can_access_unit(
                 $1::uuid, $2::uuid, $3::uuid, 'resident'
               ) AS allowed`,
              [orgId, buildingId, otherUnitId],
            );
            expect(access.rows).toEqual([{ allowed: false }]);

            const visibleTicket = await app.query<{ id: string }>(
              'SELECT id FROM public.tickets WHERE id = $1',
              [ticketId],
            );
            expect(visibleTicket.rows).toEqual([]);

            await app.query(
              `INSERT INTO public.ticket_comments
               (id, org_id, building_id, unit_id, ticket_id,
                author_person_id, content, created_at)
               VALUES
               ($1, $2, $3, $4, $5, $6, 'Comentario fuera de alcance',
                '2099-01-02T04:05:06.789Z')`,
              [commentId, orgId, buildingId, otherUnitId, ticketId, personId],
            );
          },
        );
      } catch (error) {
        insertError = error;
      }

      expect.soft(insertError).toMatchObject({ code: '42501' });
      const stored = await admin.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM public.ticket_comments WHERE id = $1',
        [commentId],
      );
      expect.soft(stored.rows[0]?.n).toBe(0);
    });
  }, 180_000);

  it('R-TIC-08 · preservación · trigger rechaza comentario con unit_id B en ticket visible de unidad A', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitAId = randomUUID();
      const unitBId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const membershipId = randomUUID();
      const ticketAuthorId = randomUUID();
      const ticketId = randomUUID();
      const commentId = randomUUID();

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 resident comment trigger ${orgId}`);
        await seed.role('resident', 'Resident T-02 comment trigger', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio comment trigger T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitAId, orgId, buildingId, 'COMMENT-A', true);
        await seed.unit(unitBId, orgId, buildingId, 'COMMENT-B', true);
        await seed.person(
          personId,
          orgId,
          'Resident comment trigger T-02',
          true,
        );
        await seed.person(
          ticketAuthorId,
          orgId,
          'Autor ticket trigger T-02',
          true,
        );
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'resident');
        await seed.membership(
          membershipId,
          orgId,
          buildingId,
          unitAId,
          personId,
          'tenant',
          '2000-01-01',
          null,
        );
        await seed.ticket({
          id: ticketId,
          orgId: orgId,
          buildingId: buildingId,
          unitId: unitAId,
          createdByPersonId: ticketAuthorId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket visible unidad A',
          description: 'Fixture para trigger de coherencia',
          createdAt: '2099-01-02T03:04:05.678Z',
          updatedAt: '2099-01-02T03:04:05.678Z',
          slaDueAt: '2099-01-03T03:04:05.678Z',
        });
      });

      let insertError: unknown = null;
      try {
        await withClaims(
          app,
          { sub: authUserId, orgId, appRole: 'resident' },
          async () => {
            const access = await app.query<{ allowed: boolean }>(
              `SELECT ediflow_private.can_access_unit(
                 $1::uuid, $2::uuid, $3::uuid, 'resident'
               ) AS allowed`,
              [orgId, buildingId, unitAId],
            );
            expect(access.rows).toEqual([{ allowed: true }]);

            const visibleTicket = await app.query<{ id: string }>(
              'SELECT id FROM public.tickets WHERE id = $1',
              [ticketId],
            );
            expect(visibleTicket.rows).toEqual([{ id: ticketId }]);

            await app.query(
              `INSERT INTO public.ticket_comments
               (id, org_id, building_id, unit_id, ticket_id,
                author_person_id, content, created_at)
               VALUES
               ($1, $2, $3, $4, $5, $6, 'Comentario con unidad incorrecta',
                '2099-01-02T04:05:06.789Z')`,
              [commentId, orgId, buildingId, unitBId, ticketId, personId],
            );
          },
        );
      } catch (error) {
        insertError = error;
      }

      expect.soft(insertError).toMatchObject({
        code: 'P0001',
        message: 'unit_id del comentario no coincide con el ticket padre',
      });
      const stored = await admin.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM public.ticket_comments WHERE id = $1',
        [commentId],
      );
      expect.soft(stored.rows[0]?.n).toBe(0);
    });
  }, 180_000);

  it('R-TIC-08 · preservación · resident lee comentarios de su unidad vigente pero no de unidad ajena', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitAId = randomUUID();
      const unitBId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const membershipId = randomUUID();
      const authorId = randomUUID();
      const ticketAId = randomUUID();
      const ticketBId = randomUUID();
      const commentAId = randomUUID();
      const commentBId = randomUUID();
      const createdAtA = '2099-01-02T04:05:06.789Z';
      const createdAtB = '2099-01-02T04:06:07.890Z';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 resident comment select units ${orgId}`);
        await seed.role('resident', 'Resident T-02 comment select units', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio comment select units T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitAId, orgId, buildingId, 'COMMENT-SELECT-A', true);
        await seed.unit(unitBId, orgId, buildingId, 'COMMENT-SELECT-B', true);
        await seed.person(
          personId,
          orgId,
          'Resident comment select units T-02',
          true,
        );
        await seed.person(
          authorId,
          orgId,
          'Autor comentarios select units T-02',
          true,
        );
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'resident');
        await seed.membership(
          membershipId,
          orgId,
          buildingId,
          unitAId,
          personId,
          'tenant',
          '2000-01-01',
          null,
        );
        await seed.ticket({
          id: ticketAId,
          orgId: orgId,
          buildingId: buildingId,
          unitId: unitAId,
          createdByPersonId: authorId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket comentario unidad A',
          description: 'Fixture para SELECT de comentarios',
          createdAt: '2099-01-02T03:04:05.678Z',
          updatedAt: '2099-01-02T03:04:05.678Z',
          slaDueAt: '2099-01-03T03:04:05.678Z',
        });
        await seed.ticket({
          id: ticketBId,
          orgId: orgId,
          buildingId: buildingId,
          unitId: unitBId,
          createdByPersonId: authorId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket comentario unidad B',
          description: 'Fixture para SELECT de comentarios',
          createdAt: '2099-01-02T03:04:05.678Z',
          updatedAt: '2099-01-02T03:04:05.678Z',
          slaDueAt: '2099-01-03T03:04:05.678Z',
        });
        await seed.comment({
          id: commentAId,
          orgId: orgId,
          buildingId: buildingId,
          unitId: unitAId,
          ticketId: ticketAId,
          authorPersonId: authorId,
          content: 'Comentario unidad A',
          createdAt: createdAtA,
        });
        await seed.comment({
          id: commentBId,
          orgId: orgId,
          buildingId: buildingId,
          unitId: unitBId,
          ticketId: ticketBId,
          authorPersonId: authorId,
          content: 'Comentario unidad B',
          createdAt: createdAtB,
        });
      });

      const seeded = await admin.query<{ n: number }>(
        `SELECT count(*)::int AS n
         FROM public.ticket_comments
         WHERE id = ANY($1::uuid[])`,
        [[commentAId, commentBId]],
      );
      expect(seeded.rows).toEqual([{ n: 2 }]);

      await withClaims(
        app,
        { sub: authUserId, orgId, appRole: 'resident' },
        async () => {
          const identity = await app.query<{
            current_user: string;
            session_user: string;
            person_id: string;
            org_id: string;
            app_roles: string[];
            rls: boolean;
          }>(`
            SELECT current_user, session_user,
                   a.person_id, a.org_id, a.app_roles,
                   pg_catalog.row_security_active('public.ticket_comments'::regclass) AS rls
            FROM ediflow_private.current_account() a
          `);
          expect(identity.rows).toEqual([
            {
              current_user: 'ediflow_app',
              session_user: 'ediflow_app',
              person_id: personId,
              org_id: orgId,
              app_roles: ['resident'],
              rls: true,
            },
          ]);

          const access = await app.query<{
            own_unit: boolean;
            other_unit: boolean;
          }>(
            `SELECT
               ediflow_private.can_access_unit(
                 $1::uuid, $2::uuid, $3::uuid, 'resident'
               ) AS own_unit,
               ediflow_private.can_access_unit(
                 $1::uuid, $2::uuid, $4::uuid, 'resident'
               ) AS other_unit`,
            [orgId, buildingId, unitAId, unitBId],
          );
          expect(access.rows).toEqual([{ own_unit: true, other_unit: false }]);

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
            [commentAId],
          );
          expect(own.rows).toEqual([
            {
              id: commentAId,
              ticket_id: ticketAId,
              unit_id: unitAId,
              author_person_id: authorId,
              content: 'Comentario unidad A',
              created_at: new Date(createdAtA),
            },
          ]);

          const other = await app.query<{ id: string }>(
            'SELECT id FROM public.ticket_comments WHERE id = $1',
            [commentBId],
          );
          expect(other.rows).toEqual([]);
        },
      );
    });
  }, 180_000);

  it('R-TIC-08 · admin inserta y lee un comentario en un ticket de su org como ediflow_app', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const ticketId = randomUUID();
      const commentId = randomUUID();
      const createdAt = '2099-01-02T04:05:06.789Z';
      const content = 'Comentario admin T-02';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 admin comment ${orgId}`);
        await seed.role('admin', 'Admin T-02 comment', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio admin comment T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'ADMIN-COMMENT', true);
        await seed.person(personId, orgId, 'Admin comment T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'admin');
        await seed.ticket({
          id: ticketId,
          orgId: orgId,
          buildingId: buildingId,
          unitId: unitId,
          createdByPersonId: personId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket visible admin',
          description: 'Fixture para comentario admin',
          createdAt: '2099-01-02T03:04:05.678Z',
          updatedAt: '2099-01-02T03:04:05.678Z',
          slaDueAt: '2099-01-03T03:04:05.678Z',
        });
      });

      const claims = { sub: authUserId, orgId, appRole: 'admin' as const };
      const insert = await withClaims(app, claims, async () => {
        const identity = await app.query<{
          current_user: string;
          session_user: string;
          person_id: string;
          org_id: string;
          app_roles: string[];
          rls: boolean;
        }>(`
          SELECT current_user, session_user,
                 a.person_id, a.org_id, a.app_roles,
                 pg_catalog.row_security_active('public.ticket_comments'::regclass) AS rls
          FROM ediflow_private.current_account() a
        `);
        expect(identity.rows).toEqual([
          {
            current_user: 'ediflow_app',
            session_user: 'ediflow_app',
            person_id: personId,
            org_id: orgId,
            app_roles: ['admin'],
            rls: true,
          },
        ]);

        const access = await app.query<{ allowed: boolean }>(
          `SELECT ediflow_private.can_access_building(
             $1::uuid, $2::uuid, 'admin'
           ) AS allowed`,
          [orgId, buildingId],
        );
        expect(access.rows).toEqual([{ allowed: true }]);

        const visibleTicket = await app.query<{ id: string }>(
          'SELECT id FROM public.tickets WHERE id = $1',
          [ticketId],
        );
        expect(visibleTicket.rows).toEqual([{ id: ticketId }]);

        return app
          .query(
            `INSERT INTO public.ticket_comments
           (id, org_id, building_id, unit_id, ticket_id,
            author_person_id, content, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              commentId,
              orgId,
              buildingId,
              unitId,
              ticketId,
              personId,
              content,
              createdAt,
            ],
          )
          .catch((error: unknown) => {
            const sqlError = error as { code?: unknown; message?: unknown };
            console.error('INSERT comment admin SQLSTATE:', sqlError);
            throw error;
          });
      });

      expect({
        command: insert.command,
        rowCount: insert.rowCount,
        rows: insert.rows,
      }).toEqual({ command: 'INSERT', rowCount: 1, rows: [] });

      const selected = await withClaims(app, claims, async () =>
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
          [commentId],
        ),
      );
      expect(selected.rows).toEqual([
        {
          id: commentId,
          ticket_id: ticketId,
          unit_id: unitId,
          author_person_id: personId,
          content,
          created_at: new Date(createdAt),
        },
      ]);

      const persisted = await admin.query<{ n: number }>(
        `SELECT count(*)::int AS n
         FROM public.ticket_comments
         WHERE id = $1 AND author_person_id = $2 AND created_at = $3`,
        [commentId, personId, createdAt],
      );
      expect(persisted.rows).toEqual([{ n: 1 }]);
    });
  }, 180_000);

  it('R-TIC-06 · admin actualiza un ticket abierto a en_curso como ediflow_app sin RETURNING y fixture admin lee lo persistido', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const ticketId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const updatedAt = '2099-01-02T04:05:06.789Z';
      const slaDueAt = '2099-01-03T03:04:05.678Z';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 admin update ${orgId}`);
        await seed.role('admin', 'Admin T-02 update', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio admin update T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'ADMIN-UPDATE', true);
        await seed.person(personId, orgId, 'Admin update T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'admin');
        await seed.ticket({
          id: ticketId,
          orgId,
          buildingId,
          unitId,
          createdByPersonId: personId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket admin update',
          description: 'Fixture para UPDATE admin',
          createdAt,
          updatedAt: createdAt,
          slaDueAt,
        });
      });

      const update = await withClaims(
        app,
        { sub: authUserId, orgId, appRole: 'admin' },
        async () => {
          const identity = await app.query<{
            current_user: string;
            session_user: string;
            person_id: string;
            org_id: string;
            app_roles: string[];
            bypassrls: boolean;
            rls: boolean;
          }>(`
            SELECT current_user, session_user,
                   a.person_id, a.org_id, a.app_roles,
                   r.rolbypassrls AS bypassrls,
                   pg_catalog.row_security_active('public.tickets'::regclass) AS rls
            FROM ediflow_private.current_account() a
            JOIN pg_catalog.pg_roles r ON r.rolname = current_user
          `);
          expect(identity.rows).toEqual([
            {
              current_user: 'ediflow_app',
              session_user: 'ediflow_app',
              person_id: personId,
              org_id: orgId,
              app_roles: ['admin'],
              bypassrls: false,
              rls: true,
            },
          ]);

          const visibleTicket = await app.query<{
            id: string;
            status: string;
            resolved_at: Date | null;
          }>(
            `SELECT id, status::text AS status, resolved_at
             FROM public.tickets
             WHERE id = $1`,
            [ticketId],
          );
          expect(visibleTicket.rows).toEqual([
            { id: ticketId, status: 'abierto', resolved_at: null },
          ]);

          return app
            .query(
              `UPDATE public.tickets
               SET status = 'en_curso', updated_at = $2, sla_due_at = $3
               WHERE id = $1`,
              [ticketId, updatedAt, slaDueAt],
            )
            .catch((error: unknown) => {
              const sqlError = error as { code?: unknown; message?: unknown };
              console.error('UPDATE ticket admin SQLSTATE:', sqlError);
              throw error;
            });
        },
      );

      expect({
        command: update.command,
        rowCount: update.rowCount,
        rows: update.rows,
      }).toEqual({ command: 'UPDATE', rowCount: 1, rows: [] });

      const stored = await admin.query<{
        status: string;
        updated_at: Date;
        sla_due_at: Date;
        resolved_at: Date | null;
      }>(
        `SELECT status::text AS status, updated_at, sla_due_at, resolved_at
         FROM public.tickets
         WHERE id = $1`,
        [ticketId],
      );
      expect(stored.rows).toEqual([
        {
          status: 'en_curso',
          updated_at: new Date(updatedAt),
          sla_due_at: new Date(slaDueAt),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-06 · preservación · resident no puede UPDATEar un ticket abierto a en_curso', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const membershipId = randomUUID();
      const ticketId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const updatedAt = '2099-01-02T04:05:06.789Z';
      const slaDueAt = '2099-01-03T03:04:05.678Z';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 resident update ${orgId}`);
        await seed.role('resident', 'Resident T-02 update', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio resident update T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'RESIDENT-UPDATE', true);
        await seed.person(personId, orgId, 'Resident update T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'resident');
        await seed.membership(
          membershipId,
          orgId,
          buildingId,
          unitId,
          personId,
          'tenant',
          '2000-01-01',
          null,
        );
        await seed.ticket({
          id: ticketId,
          orgId,
          buildingId,
          unitId,
          createdByPersonId: personId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket resident update',
          description: 'Fixture para UPDATE resident rechazado',
          createdAt,
          updatedAt: createdAt,
          slaDueAt,
        });
      });

      let updateError: unknown = null;
      let updateRowCount: number | null = null;
      try {
        await withClaims(
          app,
          { sub: authUserId, orgId, appRole: 'resident' },
          async () => {
            const identity = await app.query<{
              current_user: string;
              app_roles: string[];
              bypassrls: boolean;
            }>(`
              SELECT current_user, a.app_roles, r.rolbypassrls AS bypassrls
              FROM ediflow_private.current_account() a
              JOIN pg_catalog.pg_roles r ON r.rolname = current_user
            `);
            expect(identity.rows).toEqual([
              {
                current_user: 'ediflow_app',
                app_roles: ['resident'],
                bypassrls: false,
              },
            ]);

            const visibleTicket = await app.query<{ id: string }>(
              'SELECT id FROM public.tickets WHERE id = $1',
              [ticketId],
            );
            expect(visibleTicket.rows).toEqual([{ id: ticketId }]);

            const result = await app.query(
              `UPDATE public.tickets
               SET status = 'en_curso', updated_at = $2, sla_due_at = $3
               WHERE id = $1`,
              [ticketId, updatedAt, slaDueAt],
            );
            updateRowCount = result.rowCount;
          },
        );
      } catch (error) {
        updateError = error;
      }

      if (updateError !== null) {
        expect.soft(updateError).toMatchObject({ code: '42501' });
        expect.soft(updateRowCount).toBeNull();
      } else {
        expect.soft(updateRowCount).toBe(0);
      }
      const stored = await admin.query<{
        status: string;
        updated_at: Date;
        sla_due_at: Date;
        resolved_at: Date | null;
      }>(
        `SELECT status::text AS status, updated_at, sla_due_at, resolved_at
         FROM public.tickets
         WHERE id = $1`,
        [ticketId],
      );
      expect.soft(stored.rows).toHaveLength(1);
      expect.soft(stored.rows).toEqual([
        {
          status: 'abierto',
          updated_at: new Date(createdAt),
          sla_due_at: new Date(slaDueAt),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-06 · preservación · porter no puede UPDATEar un ticket abierto a en_curso', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const staffId = randomUUID();
      const shiftId = randomUUID();
      const ticketId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const updatedAt = '2099-01-02T04:05:06.789Z';
      const slaDueAt = '2099-01-03T03:04:05.678Z';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 porter update ${orgId}`);
        await seed.role('porter', 'Porter T-02 update', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio porter update T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'PORTER-UPDATE', true);
        await seed.person(personId, orgId, 'Porter update T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'porter');
        await seed.staff(staffId, orgId, buildingId, personId, 'Portero', true);
        await seed.shift(
          shiftId,
          orgId,
          buildingId,
          staffId,
          '2020-01-01T00:00:00Z',
          '2999-01-01T00:00:00Z',
        );
        await seed.ticket({
          id: ticketId,
          orgId,
          buildingId,
          unitId,
          createdByPersonId: personId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket porter update',
          description: 'Fixture para UPDATE porter rechazado',
          createdAt,
          updatedAt: createdAt,
          slaDueAt,
        });
      });

      let updateError: unknown = null;
      let updateRowCount: number | null = null;
      try {
        await withClaims(
          app,
          { sub: authUserId, orgId, appRole: 'porter' },
          async () => {
            const identity = await app.query<{
              current_user: string;
              app_roles: string[];
              bypassrls: boolean;
            }>(`
              SELECT current_user, a.app_roles, r.rolbypassrls AS bypassrls
              FROM ediflow_private.current_account() a
              JOIN pg_catalog.pg_roles r ON r.rolname = current_user
            `);
            expect(identity.rows).toEqual([
              {
                current_user: 'ediflow_app',
                app_roles: ['porter'],
                bypassrls: false,
              },
            ]);

            const access = await app.query<{ allowed: boolean }>(
              `SELECT ediflow_private.can_access_unit(
                 $1::uuid, $2::uuid, $3::uuid, 'porter'
               ) AS allowed`,
              [orgId, buildingId, unitId],
            );
            expect(access.rows).toEqual([{ allowed: true }]);

            const result = await app.query(
              `UPDATE public.tickets
               SET status = 'en_curso', updated_at = $2, sla_due_at = $3
               WHERE id = $1`,
              [ticketId, updatedAt, slaDueAt],
            );
            updateRowCount = result.rowCount;
          },
        );
      } catch (error) {
        updateError = error;
      }

      if (updateError !== null) {
        expect.soft(updateError).toMatchObject({ code: '42501' });
        expect.soft(updateRowCount).toBeNull();
      } else {
        expect.soft(updateRowCount).toBe(0);
      }
      const stored = await admin.query<{
        status: string;
        updated_at: Date;
        sla_due_at: Date;
        resolved_at: Date | null;
      }>(
        `SELECT status::text AS status, updated_at, sla_due_at, resolved_at
         FROM public.tickets
         WHERE id = $1`,
        [ticketId],
      );
      expect.soft(stored.rows).toHaveLength(1);
      expect.soft(stored.rows).toEqual([
        {
          status: 'abierto',
          updated_at: new Date(createdAt),
          sla_due_at: new Date(slaDueAt),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-08 · preservación · admin no puede UPDATEar content de ticket_comments', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const ticketId = randomUUID();
      const commentId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const commentCreatedAt = '2099-01-02T04:05:06.789Z';
      const slaDueAt = '2099-01-03T03:04:05.678Z';
      const content = 'Comentario original admin';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 admin comment update ${orgId}`);
        await seed.role('admin', 'Admin T-02 comment update', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio admin comment update T-02',
          'Fixture real',
          true,
        );
        await seed.unit(
          unitId,
          orgId,
          buildingId,
          'ADMIN-COMMENT-UPDATE',
          true,
        );
        await seed.person(personId, orgId, 'Admin comment update T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'admin');
        await seed.ticket({
          id: ticketId,
          orgId,
          buildingId,
          unitId,
          createdByPersonId: personId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket comment update',
          description: 'Fixture para UPDATE de comentario rechazado',
          createdAt,
          updatedAt: createdAt,
          slaDueAt,
        });
        await seed.comment({
          id: commentId,
          orgId,
          buildingId,
          unitId,
          ticketId,
          authorPersonId: personId,
          content,
          createdAt: commentCreatedAt,
        });
      });

      let updateError: unknown = null;
      try {
        await withClaims(
          app,
          { sub: authUserId, orgId, appRole: 'admin' },
          async () => {
            const identity = await app.query<{
              current_user: string;
              app_roles: string[];
              bypassrls: boolean;
            }>(`
              SELECT current_user, a.app_roles, r.rolbypassrls AS bypassrls
              FROM ediflow_private.current_account() a
              JOIN pg_catalog.pg_roles r ON r.rolname = current_user
            `);
            expect(identity.rows).toEqual([
              {
                current_user: 'ediflow_app',
                app_roles: ['admin'],
                bypassrls: false,
              },
            ]);

            const visibleComment = await app.query<{
              id: string;
              content: string;
            }>('SELECT id, content FROM public.ticket_comments WHERE id = $1', [
              commentId,
            ]);
            expect(visibleComment.rows).toEqual([{ id: commentId, content }]);

            await app.query(
              `UPDATE public.ticket_comments
               SET content = $2
               WHERE id = $1`,
              [commentId, 'Contenido modificado prohibido'],
            );
          },
        );
      } catch (error) {
        updateError = error;
      }

      expect.soft(updateError).toMatchObject({ code: '42501' });
      const stored = await admin.query<{ content: string }>(
        'SELECT content FROM public.ticket_comments WHERE id = $1',
        [commentId],
      );
      expect.soft(stored.rows).toEqual([{ content }]);
    });
  }, 180_000);

  it('R-TIC-08 · preservación · admin no puede DELETEar ticket_comments', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const ticketId = randomUUID();
      const commentId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const commentCreatedAt = '2099-01-02T04:05:06.789Z';
      const slaDueAt = '2099-01-03T03:04:05.678Z';
      const content = 'Comentario para DELETE admin';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 admin comment delete ${orgId}`);
        await seed.role('admin', 'Admin T-02 comment delete', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio admin comment delete T-02',
          'Fixture real',
          true,
        );
        await seed.unit(
          unitId,
          orgId,
          buildingId,
          'ADMIN-COMMENT-DELETE',
          true,
        );
        await seed.person(personId, orgId, 'Admin comment delete T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'admin');
        await seed.ticket({
          id: ticketId,
          orgId,
          buildingId,
          unitId,
          createdByPersonId: personId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket comment delete',
          description: 'Fixture para DELETE de comentario rechazado',
          createdAt,
          updatedAt: createdAt,
          slaDueAt,
        });
        await seed.comment({
          id: commentId,
          orgId,
          buildingId,
          unitId,
          ticketId,
          authorPersonId: personId,
          content,
          createdAt: commentCreatedAt,
        });
      });

      let deleteError: unknown = null;
      try {
        await withClaims(
          app,
          { sub: authUserId, orgId, appRole: 'admin' },
          async () => {
            const identity = await app.query<{
              current_user: string;
              app_roles: string[];
              bypassrls: boolean;
            }>(`
              SELECT current_user, a.app_roles, r.rolbypassrls AS bypassrls
              FROM ediflow_private.current_account() a
              JOIN pg_catalog.pg_roles r ON r.rolname = current_user
            `);
            expect(identity.rows).toEqual([
              {
                current_user: 'ediflow_app',
                app_roles: ['admin'],
                bypassrls: false,
              },
            ]);

            const visibleComment = await app.query<{ id: string }>(
              'SELECT id FROM public.ticket_comments WHERE id = $1',
              [commentId],
            );
            expect(visibleComment.rows).toEqual([{ id: commentId }]);

            await app.query(
              'DELETE FROM public.ticket_comments WHERE id = $1',
              [commentId],
            );
          },
        );
      } catch (error) {
        deleteError = error;
      }

      expect.soft(deleteError).toMatchObject({ code: '42501' });
      const stored = await admin.query<{ n: number; content: string | null }>(
        `SELECT count(*)::int AS n, min(content) AS content
         FROM public.ticket_comments
         WHERE id = $1`,
        [commentId],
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
      const createdAt = '2099-01-02T03:04:05.678Z';
      const updatedAt = '2099-01-02T04:05:06.789Z';
      const slaDueAt = '2099-01-03T03:04:05.678Z';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 update default-deny ${orgId}`);
        await seed.building(
          buildingId,
          orgId,
          'Edificio update default-deny T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'UPDATE-DEFAULT-DENY', true);
        await seed.person(
          personId,
          orgId,
          'Autor update default-deny T-02',
          true,
        );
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
          createdAt,
          updatedAt: createdAt,
          slaDueAt,
        });
      });

      const identity = await admin.query<{ current_user: string }>(
        'SELECT current_user',
      );
      expect(identity.rows).toEqual([{ current_user: 'postgres' }]);

      let updateError: unknown = null;
      let updateRowCount: number | null = null;
      try {
        const result = await admin.query(
          `UPDATE public.tickets
           SET status = 'en_curso', updated_at = $2, sla_due_at = $3
           WHERE id = $1`,
          [ticketId, updatedAt, slaDueAt],
        );
        updateRowCount = result.rowCount;
      } catch (error) {
        updateError = error;
      }

      const stored = await admin.query<{
        status: string;
        updated_at: Date;
        sla_due_at: Date;
        resolved_at: Date | null;
      }>(
        `SELECT status::text AS status, updated_at, sla_due_at, resolved_at
         FROM public.tickets
         WHERE id = $1`,
        [ticketId],
      );

      expect.soft(updateError).toMatchObject({
        code: '42501',
        message: 'Rol no autorizado para actualizar tickets',
      });
      expect.soft(updateRowCount).toBeNull();
      expect.soft(stored.rows).toHaveLength(1);
      expect.soft(stored.rows).toEqual([
        {
          status: 'abierto',
          updated_at: new Date(createdAt),
          sla_due_at: new Date(slaDueAt),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-06 · preservación · ediflow_app con claims admin no puede DELETEar tickets', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const ticketId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const slaDueAt = '2099-01-03T03:04:05.678Z';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 admin ticket delete ${orgId}`);
        await seed.role('admin', 'Admin T-02 ticket delete', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio admin ticket delete T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'ADMIN-TICKET-DELETE', true);
        await seed.person(personId, orgId, 'Admin ticket delete T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'admin');
        await seed.ticket({
          id: ticketId,
          orgId,
          buildingId,
          unitId,
          createdByPersonId: personId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket admin delete',
          description: 'Fixture para DELETE de ticket rechazado',
          createdAt,
          updatedAt: createdAt,
          slaDueAt,
        });
      });

      let deleteError: unknown = null;
      try {
        await withClaims(
          app,
          { sub: authUserId, orgId, appRole: 'admin' },
          async () => {
            const identity = await app.query<{
              current_user: string;
              app_roles: string[];
              bypassrls: boolean;
            }>(`
              SELECT current_user, a.app_roles, r.rolbypassrls AS bypassrls
              FROM ediflow_private.current_account() a
              JOIN pg_catalog.pg_roles r ON r.rolname = current_user
            `);
            expect(identity.rows).toEqual([
              {
                current_user: 'ediflow_app',
                app_roles: ['admin'],
                bypassrls: false,
              },
            ]);

            const visibleTicket = await app.query<{ id: string }>(
              'SELECT id FROM public.tickets WHERE id = $1',
              [ticketId],
            );
            expect(visibleTicket.rows).toEqual([{ id: ticketId }]);

            await app.query('DELETE FROM public.tickets WHERE id = $1', [
              ticketId,
            ]);
          },
        );
      } catch (error) {
        deleteError = error;
      }

      expect.soft(deleteError).toMatchObject({ code: '42501' });
      const stored = await admin.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM public.tickets WHERE id = $1',
        [ticketId],
      );
      expect.soft(stored.rows).toEqual([{ n: 1 }]);
    });
  }, 180_000);

  it('R-TIC-06 · admin como ediflow_app no puede hacer la transición inválida en_curso → abierto', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const ticketId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const updatedAt = '2099-01-02T04:05:06.789Z';
      const slaDueAt = '2099-01-03T03:04:05.678Z';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 invalid transition ${orgId}`);
        await seed.role('admin', 'Admin T-02 invalid transition', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio invalid transition T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'INVALID-TRANSITION', true);
        await seed.person(
          personId,
          orgId,
          'Admin invalid transition T-02',
          true,
        );
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'admin');
        await seed.ticket({
          id: ticketId,
          orgId,
          buildingId,
          unitId,
          createdByPersonId: personId,
          type: 'incidente',
          priority: 'alta',
          status: 'en_curso',
          title: 'Ticket en_curso para transición inválida',
          description: 'Sembrado por INSERT admin para en_curso → abierto',
          createdAt,
          updatedAt: createdAt,
          slaDueAt,
        });
      });

      let updateError: unknown = null;
      let updateRowCount: number | null = null;
      try {
        await withClaims(
          app,
          { sub: authUserId, orgId, appRole: 'admin' },
          async () => {
            const identity = await app.query<{
              current_user: string;
              app_roles: string[];
              bypassrls: boolean;
            }>(`
              SELECT current_user, a.app_roles, r.rolbypassrls AS bypassrls
              FROM ediflow_private.current_account() a
              JOIN pg_catalog.pg_roles r ON r.rolname = current_user
            `);
            expect(identity.rows).toEqual([
              {
                current_user: 'ediflow_app',
                app_roles: ['admin'],
                bypassrls: false,
              },
            ]);

            const visibleTicket = await app.query<{
              id: string;
              status: string;
              resolved_at: Date | null;
            }>(
              `SELECT id, status::text AS status, resolved_at
               FROM public.tickets
               WHERE id = $1`,
              [ticketId],
            );
            expect(visibleTicket.rows).toEqual([
              { id: ticketId, status: 'en_curso', resolved_at: null },
            ]);

            const result = await app.query(
              `UPDATE public.tickets
               SET status = 'abierto', updated_at = $2, sla_due_at = $3
               WHERE id = $1`,
              [ticketId, updatedAt, slaDueAt],
            );
            updateRowCount = result.rowCount;
          },
        );
      } catch (error) {
        updateError = error;
      }

      const stored = await admin.query<{
        status: string;
        created_at: Date;
        updated_at: Date;
        sla_due_at: Date;
        resolved_at: Date | null;
      }>(
        `SELECT status::text AS status, created_at, updated_at,
                sla_due_at, resolved_at
         FROM public.tickets
         WHERE id = $1`,
        [ticketId],
      );

      expect.soft(updateError).toMatchObject({ code: '42501' });
      expect.soft(updateRowCount).toBeNull();
      expect.soft(stored.rows).toHaveLength(1);
      expect.soft(stored.rows).toEqual([
        {
          status: 'en_curso',
          created_at: new Date(createdAt),
          updated_at: new Date(createdAt),
          sla_due_at: new Date(slaDueAt),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-01 · preservación · admin como app no puede cambiar type de un ticket', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const ticketId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const updatedAt = '2099-01-02T04:05:06.789Z';
      const slaDueAt = '2099-01-03T03:04:05.678Z';
      const title = 'Ticket type immutable';
      const description = 'Contenido original del ticket';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 admin type update ${orgId}`);
        await seed.role('admin', 'Admin T-02 type update', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio admin type update T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'ADMIN-TYPE-UPDATE', true);
        await seed.person(personId, orgId, 'Admin type update T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'admin');
        await seed.ticket({
          id: ticketId,
          orgId,
          buildingId,
          unitId,
          createdByPersonId: personId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title,
          description,
          createdAt,
          updatedAt: createdAt,
          slaDueAt,
        });
      });

      let updateError: unknown = null;
      try {
        await withClaims(
          app,
          { sub: authUserId, orgId, appRole: 'admin' },
          async () => {
            const identity = await app.query<{
              current_user: string;
              app_roles: string[];
              bypassrls: boolean;
            }>(`
              SELECT current_user, a.app_roles, r.rolbypassrls AS bypassrls
              FROM ediflow_private.current_account() a
              JOIN pg_catalog.pg_roles r ON r.rolname = current_user
            `);
            expect(identity.rows).toEqual([
              {
                current_user: 'ediflow_app',
                app_roles: ['admin'],
                bypassrls: false,
              },
            ]);

            const visibleTicket = await app.query<{ id: string }>(
              'SELECT id FROM public.tickets WHERE id = $1',
              [ticketId],
            );
            expect(visibleTicket.rows).toEqual([{ id: ticketId }]);

            await app.query(
              `UPDATE public.tickets
               SET type = 'mantenimiento', updated_at = $2
               WHERE id = $1`,
              [ticketId, updatedAt],
            );
          },
        );
      } catch (error) {
        updateError = error;
      }

      expect.soft(updateError).toMatchObject({ code: '42501' });
      const stored = await admin.query<{
        type: string;
        title: string;
        description: string;
        status: string;
        created_at: Date;
        updated_at: Date;
        sla_due_at: Date;
        resolved_at: Date | null;
      }>(
        `SELECT type::text AS type, title, description, status::text AS status,
                created_at, updated_at, sla_due_at, resolved_at
         FROM public.tickets
         WHERE id = $1`,
        [ticketId],
      );
      expect.soft(stored.rows).toHaveLength(1);
      expect.soft(stored.rows).toEqual([
        {
          type: 'incidente',
          title,
          description,
          status: 'abierto',
          created_at: new Date(createdAt),
          updated_at: new Date(createdAt),
          sla_due_at: new Date(slaDueAt),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-06 · admin como ediflow_app puede hacer abierto → resuelto con resolved_at, updated_at y sla_due_at explícitos y fixture admin lee lo persistido', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const ticketId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const resolvedAt = '2099-01-02T04:05:06.789Z';
      const updatedAt = '2099-01-02T04:05:06.789Z';
      const slaDueAt = '2099-01-03T03:04:05.678Z';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 open resolved ${orgId}`);
        await seed.role('admin', 'Admin T-02 open resolved', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio open resolved T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'OPEN-RESOLVED', true);
        await seed.person(personId, orgId, 'Admin open resolved T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'admin');
        await seed.ticket({
          id: ticketId,
          orgId,
          buildingId,
          unitId,
          createdByPersonId: personId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket abierto para resolver',
          description: 'Sembrado por INSERT admin para abierto → resuelto',
          createdAt,
          updatedAt: createdAt,
          slaDueAt,
        });
      });

      const update = await withClaims(
        app,
        { sub: authUserId, orgId, appRole: 'admin' },
        async () => {
          const identity = await app.query<{
            current_user: string;
            app_roles: string[];
            bypassrls: boolean;
          }>(`
            SELECT current_user, a.app_roles, r.rolbypassrls AS bypassrls
            FROM ediflow_private.current_account() a
            JOIN pg_catalog.pg_roles r ON r.rolname = current_user
          `);
          expect(identity.rows).toEqual([
            {
              current_user: 'ediflow_app',
              app_roles: ['admin'],
              bypassrls: false,
            },
          ]);

          const visibleTicket = await app.query<{
            id: string;
            status: string;
            resolved_at: Date | null;
          }>(
            `SELECT id, status::text AS status, resolved_at
             FROM public.tickets
             WHERE id = $1`,
            [ticketId],
          );
          expect(visibleTicket.rows).toEqual([
            { id: ticketId, status: 'abierto', resolved_at: null },
          ]);

          return app
            .query(
              `UPDATE public.tickets
               SET status = 'resuelto', resolved_at = $2,
                   updated_at = $3, sla_due_at = $4
               WHERE id = $1`,
              [ticketId, resolvedAt, updatedAt, slaDueAt],
            )
            .catch((error: unknown) => {
              const sqlError = error as { code?: unknown; message?: unknown };
              console.error('UPDATE abierto-resuelto SQLSTATE:', sqlError);
              throw error;
            });
        },
      );

      expect({
        command: update.command,
        rowCount: update.rowCount,
        rows: update.rows,
      }).toEqual({ command: 'UPDATE', rowCount: 1, rows: [] });

      const stored = await admin.query<{
        status: string;
        created_at: Date;
        updated_at: Date;
        sla_due_at: Date;
        resolved_at: Date | null;
      }>(
        `SELECT status::text AS status, created_at, updated_at,
                sla_due_at, resolved_at
         FROM public.tickets
         WHERE id = $1`,
        [ticketId],
      );
      expect(stored.rows).toEqual([
        {
          status: 'resuelto',
          created_at: new Date(createdAt),
          updated_at: new Date(updatedAt),
          sla_due_at: new Date(slaDueAt),
          resolved_at: new Date(resolvedAt),
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-06 · preservación · abierto → resuelto sin resolved_at es rechazado con 42501 y fila intacta', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const ticketId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const updatedAt = '2099-01-02T04:05:06.789Z';
      const slaDueAt = '2099-01-03T03:04:05.678Z';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 open resolved missing timestamp ${orgId}`);
        await seed.role(
          'admin',
          'Admin T-02 open resolved missing timestamp',
          true,
        );
        await seed.building(
          buildingId,
          orgId,
          'Edificio open resolved missing timestamp T-02',
          'Fixture real',
          true,
        );
        await seed.unit(
          unitId,
          orgId,
          buildingId,
          'OPEN-RESOLVED-MISSING',
          true,
        );
        await seed.person(
          personId,
          orgId,
          'Admin open resolved missing timestamp T-02',
          true,
        );
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'admin');
        await seed.ticket({
          id: ticketId,
          orgId,
          buildingId,
          unitId,
          createdByPersonId: personId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket resolver sin resolved_at',
          description: 'Control de consistencia al resolver',
          createdAt,
          updatedAt: createdAt,
          slaDueAt,
        });
      });

      let updateError: unknown = null;
      let updateRowCount: number | null = null;
      try {
        await withClaims(
          app,
          { sub: authUserId, orgId, appRole: 'admin' },
          async () => {
            const identity = await app.query<{
              current_user: string;
              app_roles: string[];
              bypassrls: boolean;
            }>(`
              SELECT current_user, a.app_roles, r.rolbypassrls AS bypassrls
              FROM ediflow_private.current_account() a
              JOIN pg_catalog.pg_roles r ON r.rolname = current_user
            `);
            expect(identity.rows).toEqual([
              {
                current_user: 'ediflow_app',
                app_roles: ['admin'],
                bypassrls: false,
              },
            ]);

            const visibleTicket = await app.query<{
              id: string;
              status: string;
              resolved_at: Date | null;
            }>(
              `SELECT id, status::text AS status, resolved_at
               FROM public.tickets
               WHERE id = $1`,
              [ticketId],
            );
            expect(visibleTicket.rows).toEqual([
              { id: ticketId, status: 'abierto', resolved_at: null },
            ]);

            const result = await app.query(
              `UPDATE public.tickets
               SET status = 'resuelto', updated_at = $2, sla_due_at = $3
               WHERE id = $1`,
              [ticketId, updatedAt, slaDueAt],
            );
            updateRowCount = result.rowCount;
          },
        );
      } catch (error) {
        updateError = error;
      }

      const stored = await admin.query<{
        status: string;
        created_at: Date;
        updated_at: Date;
        sla_due_at: Date;
        resolved_at: Date | null;
      }>(
        `SELECT status::text AS status, created_at, updated_at,
                sla_due_at, resolved_at
         FROM public.tickets
         WHERE id = $1`,
        [ticketId],
      );

      expect.soft(updateError).toMatchObject({ code: '42501' });
      expect.soft(updateRowCount).toBeNull();
      expect.soft(stored.rows).toHaveLength(1);
      expect.soft(stored.rows).toEqual([
        {
          status: 'abierto',
          created_at: new Date(createdAt),
          updated_at: new Date(createdAt),
          sla_due_at: new Date(slaDueAt),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-06 · admin como ediflow_app puede hacer en_curso → resuelto con resolved_at, updated_at y sla_due_at explícitos y fixture admin lee lo persistido', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const ticketId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const resolvedAt = '2099-01-02T04:05:06.789Z';
      const updatedAt = '2099-01-02T04:05:06.789Z';
      const slaDueAt = '2099-01-03T03:04:05.678Z';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 en curso resolved ${orgId}`);
        await seed.role('admin', 'Admin T-02 en curso resolved', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio en curso resolved T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'EN-CURSO-RESOLVED', true);
        await seed.person(
          personId,
          orgId,
          'Admin en curso resolved T-02',
          true,
        );
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'admin');
        await seed.ticket({
          id: ticketId,
          orgId,
          buildingId,
          unitId,
          createdByPersonId: personId,
          type: 'incidente',
          priority: 'alta',
          status: 'en_curso',
          title: 'Ticket en_curso para resolver',
          description: 'Sembrado por INSERT admin para en_curso → resuelto',
          createdAt,
          updatedAt: createdAt,
          slaDueAt,
        });
      });

      const update = await withClaims(
        app,
        { sub: authUserId, orgId, appRole: 'admin' },
        async () => {
          const identity = await app.query<{
            current_user: string;
            app_roles: string[];
            bypassrls: boolean;
          }>(`
            SELECT current_user, a.app_roles, r.rolbypassrls AS bypassrls
            FROM ediflow_private.current_account() a
            JOIN pg_catalog.pg_roles r ON r.rolname = current_user
          `);
          expect(identity.rows).toEqual([
            {
              current_user: 'ediflow_app',
              app_roles: ['admin'],
              bypassrls: false,
            },
          ]);

          const visibleTicket = await app.query<{
            id: string;
            status: string;
            resolved_at: Date | null;
          }>(
            `SELECT id, status::text AS status, resolved_at
             FROM public.tickets
             WHERE id = $1`,
            [ticketId],
          );
          expect(visibleTicket.rows).toEqual([
            { id: ticketId, status: 'en_curso', resolved_at: null },
          ]);

          return app
            .query(
              `UPDATE public.tickets
               SET status = 'resuelto', resolved_at = $2,
                   updated_at = $3, sla_due_at = $4
               WHERE id = $1`,
              [ticketId, resolvedAt, updatedAt, slaDueAt],
            )
            .catch((error: unknown) => {
              const sqlError = error as { code?: unknown; message?: unknown };
              console.error('UPDATE en_curso-resuelto SQLSTATE:', sqlError);
              throw error;
            });
        },
      );

      expect({
        command: update.command,
        rowCount: update.rowCount,
        rows: update.rows,
      }).toEqual({ command: 'UPDATE', rowCount: 1, rows: [] });

      const stored = await admin.query<{
        status: string;
        created_at: Date;
        updated_at: Date;
        sla_due_at: Date;
        resolved_at: Date | null;
      }>(
        `SELECT status::text AS status, created_at, updated_at,
                sla_due_at, resolved_at
         FROM public.tickets
         WHERE id = $1`,
        [ticketId],
      );
      expect(stored.rows).toEqual([
        {
          status: 'resuelto',
          created_at: new Date(createdAt),
          updated_at: new Date(updatedAt),
          sla_due_at: new Date(slaDueAt),
          resolved_at: new Date(resolvedAt),
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-06 · preservación · en_curso → resuelto sin resolved_at es rechazado con 42501 y fila intacta', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const ticketId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const updatedAt = '2099-01-02T04:05:06.789Z';
      const slaDueAt = '2099-01-03T03:04:05.678Z';

      await seedFixture(admin, async (seed) => {
        await seed.org(
          orgId,
          `T-02 en curso resolved missing timestamp ${orgId}`,
        );
        await seed.role(
          'admin',
          'Admin T-02 en curso resolved missing timestamp',
          true,
        );
        await seed.building(
          buildingId,
          orgId,
          'Edificio en curso resolved missing timestamp T-02',
          'Fixture real',
          true,
        );
        await seed.unit(
          unitId,
          orgId,
          buildingId,
          'EN-CURSO-RESOLVED-MISSING',
          true,
        );
        await seed.person(
          personId,
          orgId,
          'Admin en curso resolved missing timestamp T-02',
          true,
        );
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'admin');
        await seed.ticket({
          id: ticketId,
          orgId,
          buildingId,
          unitId,
          createdByPersonId: personId,
          type: 'incidente',
          priority: 'alta',
          status: 'en_curso',
          title: 'Ticket en_curso resolver sin resolved_at',
          description: 'Control de consistencia al resolver desde en_curso',
          createdAt,
          updatedAt: createdAt,
          slaDueAt,
        });
      });

      let updateError: unknown = null;
      let updateRowCount: number | null = null;
      try {
        await withClaims(
          app,
          { sub: authUserId, orgId, appRole: 'admin' },
          async () => {
            const identity = await app.query<{
              current_user: string;
              app_roles: string[];
              bypassrls: boolean;
            }>(`
              SELECT current_user, a.app_roles, r.rolbypassrls AS bypassrls
              FROM ediflow_private.current_account() a
              JOIN pg_catalog.pg_roles r ON r.rolname = current_user
            `);
            expect(identity.rows).toEqual([
              {
                current_user: 'ediflow_app',
                app_roles: ['admin'],
                bypassrls: false,
              },
            ]);

            const visibleTicket = await app.query<{
              id: string;
              status: string;
              resolved_at: Date | null;
            }>(
              `SELECT id, status::text AS status, resolved_at
               FROM public.tickets
               WHERE id = $1`,
              [ticketId],
            );
            expect(visibleTicket.rows).toEqual([
              { id: ticketId, status: 'en_curso', resolved_at: null },
            ]);

            const result = await app.query(
              `UPDATE public.tickets
               SET status = 'resuelto', updated_at = $2, sla_due_at = $3
               WHERE id = $1`,
              [ticketId, updatedAt, slaDueAt],
            );
            updateRowCount = result.rowCount;
          },
        );
      } catch (error) {
        updateError = error;
      }

      const stored = await admin.query<{
        status: string;
        created_at: Date;
        updated_at: Date;
        sla_due_at: Date;
        resolved_at: Date | null;
      }>(
        `SELECT status::text AS status, created_at, updated_at,
                sla_due_at, resolved_at
         FROM public.tickets
         WHERE id = $1`,
        [ticketId],
      );

      expect.soft(updateError).toMatchObject({ code: '42501' });
      expect.soft(updateRowCount).toBeNull();
      expect.soft(stored.rows).toHaveLength(1);
      expect.soft(stored.rows).toEqual([
        {
          status: 'en_curso',
          created_at: new Date(createdAt),
          updated_at: new Date(createdAt),
          sla_due_at: new Date(slaDueAt),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-06 · admin como ediflow_app puede reabrir resuelto → en_curso limpiando resolved_at con updated_at y sla_due_at explícitos y fixture admin lee lo persistido', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const ticketId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const resolvedAt = '2099-01-02T04:05:06.789Z';
      const updatedAt = '2099-01-02T05:06:07.890Z';
      const initialSlaDueAt = '2099-01-03T03:04:05.678Z';
      const slaDueAt = '2099-01-04T03:04:05.678Z';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 reopen ${orgId}`);
        await seed.role('admin', 'Admin T-02 reopen', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio reopen T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'REOPEN', true);
        await seed.person(personId, orgId, 'Admin reopen T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'admin');
        await seed.ticket({
          id: ticketId,
          orgId,
          buildingId,
          unitId,
          createdByPersonId: personId,
          type: 'incidente',
          priority: 'alta',
          status: 'resuelto',
          title: 'Ticket resuelto para reabrir',
          description:
            'Sembrado por INSERT admin con resolved_at para reapertura',
          createdAt,
          updatedAt: resolvedAt,
          slaDueAt: initialSlaDueAt,
          resolvedAt,
        });
      });

      const update = await withClaims(
        app,
        { sub: authUserId, orgId, appRole: 'admin' },
        async () => {
          const identity = await app.query<{
            current_user: string;
            app_roles: string[];
            bypassrls: boolean;
          }>(`
            SELECT current_user, a.app_roles, r.rolbypassrls AS bypassrls
            FROM ediflow_private.current_account() a
            JOIN pg_catalog.pg_roles r ON r.rolname = current_user
          `);
          expect(identity.rows).toEqual([
            {
              current_user: 'ediflow_app',
              app_roles: ['admin'],
              bypassrls: false,
            },
          ]);

          const visibleTicket = await app.query<{
            id: string;
            status: string;
            resolved_at: Date | null;
          }>(
            `SELECT id, status::text AS status, resolved_at
             FROM public.tickets
             WHERE id = $1`,
            [ticketId],
          );
          expect(visibleTicket.rows).toEqual([
            {
              id: ticketId,
              status: 'resuelto',
              resolved_at: new Date(resolvedAt),
            },
          ]);

          return app
            .query(
              `UPDATE public.tickets
               SET status = 'en_curso', resolved_at = NULL,
                   updated_at = $2, sla_due_at = $3
               WHERE id = $1`,
              [ticketId, updatedAt, slaDueAt],
            )
            .catch((error: unknown) => {
              const sqlError = error as { code?: unknown; message?: unknown };
              console.error('UPDATE resuelto-en_curso SQLSTATE:', sqlError);
              throw error;
            });
        },
      );

      expect({
        command: update.command,
        rowCount: update.rowCount,
        rows: update.rows,
      }).toEqual({ command: 'UPDATE', rowCount: 1, rows: [] });

      const stored = await admin.query<{
        status: string;
        created_at: Date;
        updated_at: Date;
        sla_due_at: Date;
        resolved_at: Date | null;
      }>(
        `SELECT status::text AS status, created_at, updated_at,
                sla_due_at, resolved_at
         FROM public.tickets
         WHERE id = $1`,
        [ticketId],
      );
      expect(stored.rows).toEqual([
        {
          status: 'en_curso',
          created_at: new Date(createdAt),
          updated_at: new Date(updatedAt),
          sla_due_at: new Date(slaDueAt),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-06 · preservación · resuelto → en_curso conservando resolved_at residual es rechazado con 42501 y fila intacta', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const ticketId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const resolvedAt = '2099-01-02T04:05:06.789Z';
      const updatedAt = '2099-01-02T05:06:07.890Z';
      const initialSlaDueAt = '2099-01-03T03:04:05.678Z';
      const slaDueAt = '2099-01-04T03:04:05.678Z';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 reopen residual ${orgId}`);
        await seed.role('admin', 'Admin T-02 reopen residual', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio reopen residual T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'REOPEN-RESIDUAL', true);
        await seed.person(personId, orgId, 'Admin reopen residual T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'admin');
        await seed.ticket({
          id: ticketId,
          orgId,
          buildingId,
          unitId,
          createdByPersonId: personId,
          type: 'incidente',
          priority: 'alta',
          status: 'resuelto',
          title: 'Ticket reabrir con resolved_at residual',
          description: 'Control de consistencia simétrica al reabrir',
          createdAt,
          updatedAt: resolvedAt,
          slaDueAt: initialSlaDueAt,
          resolvedAt,
        });
      });

      let updateError: unknown = null;
      let updateRowCount: number | null = null;
      try {
        await withClaims(
          app,
          { sub: authUserId, orgId, appRole: 'admin' },
          async () => {
            const identity = await app.query<{
              current_user: string;
              app_roles: string[];
              bypassrls: boolean;
            }>(`
              SELECT current_user, a.app_roles, r.rolbypassrls AS bypassrls
              FROM ediflow_private.current_account() a
              JOIN pg_catalog.pg_roles r ON r.rolname = current_user
            `);
            expect(identity.rows).toEqual([
              {
                current_user: 'ediflow_app',
                app_roles: ['admin'],
                bypassrls: false,
              },
            ]);

            const visibleTicket = await app.query<{
              id: string;
              status: string;
              resolved_at: Date | null;
            }>(
              `SELECT id, status::text AS status, resolved_at
               FROM public.tickets
               WHERE id = $1`,
              [ticketId],
            );
            expect(visibleTicket.rows).toEqual([
              {
                id: ticketId,
                status: 'resuelto',
                resolved_at: new Date(resolvedAt),
              },
            ]);

            const result = await app.query(
              `UPDATE public.tickets
               SET status = 'en_curso', updated_at = $2, sla_due_at = $3
               WHERE id = $1`,
              [ticketId, updatedAt, slaDueAt],
            );
            updateRowCount = result.rowCount;
          },
        );
      } catch (error) {
        updateError = error;
      }

      const stored = await admin.query<{
        status: string;
        created_at: Date;
        updated_at: Date;
        sla_due_at: Date;
        resolved_at: Date | null;
      }>(
        `SELECT status::text AS status, created_at, updated_at,
                sla_due_at, resolved_at
         FROM public.tickets
         WHERE id = $1`,
        [ticketId],
      );

      expect.soft(updateError).toMatchObject({ code: '42501' });
      expect.soft(updateRowCount).toBeNull();
      expect.soft(stored.rows).toHaveLength(1);
      expect.soft(stored.rows).toEqual([
        {
          status: 'resuelto',
          created_at: new Date(createdAt),
          updated_at: new Date(resolvedAt),
          sla_due_at: new Date(initialSlaDueAt),
          resolved_at: new Date(resolvedAt),
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-05 · admin como app rechaza responsable inválido: staff inactivo, persona inactiva, staff activo de otro edificio o persona activa sin fila de staff con 42501 y ticket sin cambios', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const otherBuildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const inactiveStaffPersonId = randomUUID();
      const inactiveStaffId = randomUUID();
      const inactivePersonId = randomUUID();
      const inactivePersonStaffId = randomUUID();
      const otherBuildingPersonId = randomUUID();
      const otherBuildingStaffId = randomUUID();
      const personWithoutStaffId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const updatedAt = '2099-01-02T05:06:07.890Z';
      const initialSlaDueAt = '2099-01-03T03:04:05.678Z';
      const slaDueAt = '2099-01-04T03:04:05.678Z';
      const cases = [
        {
          name: 'staff inactivo',
          ticketId: randomUUID(),
          targetPersonId: inactiveStaffPersonId,
          title: 'Ticket con staff inactivo',
        },
        {
          name: 'persona inactiva',
          ticketId: randomUUID(),
          targetPersonId: inactivePersonId,
          title: 'Ticket con persona inactiva',
        },
        {
          name: 'staff activo de otro edificio',
          ticketId: randomUUID(),
          targetPersonId: otherBuildingPersonId,
          title: 'Ticket con staff de otro edificio',
        },
        {
          name: 'persona activa de la org sin fila de staff',
          ticketId: randomUUID(),
          targetPersonId: personWithoutStaffId,
          title: 'Ticket con persona activa sin staff',
        },
      ];

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 responsable inválido ${orgId}`);
        await seed.role('admin', 'Admin T-02 responsable inválido', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio responsable inválido T-02',
          'Fixture real',
          true,
        );
        await seed.building(
          otherBuildingId,
          orgId,
          'Edificio otro responsable T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'RESPONSABLE', true);
        await seed.person(personId, orgId, 'Admin responsable T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'admin');

        await seed.person(
          inactiveStaffPersonId,
          orgId,
          'Persona activa con staff inactivo',
          true,
        );
        await seed.staff(
          inactiveStaffId,
          orgId,
          buildingId,
          inactiveStaffPersonId,
          'Tecnico',
          false,
        );
        await seed.person(
          inactivePersonId,
          orgId,
          'Persona inactiva con staff activo',
          false,
        );
        await seed.staff(
          inactivePersonStaffId,
          orgId,
          buildingId,
          inactivePersonId,
          'Tecnico',
          true,
        );
        await seed.person(
          otherBuildingPersonId,
          orgId,
          'Persona activa de otro edificio',
          true,
        );
        await seed.staff(
          otherBuildingStaffId,
          orgId,
          otherBuildingId,
          otherBuildingPersonId,
          'Tecnico',
          true,
        );
        await seed.person(
          personWithoutStaffId,
          orgId,
          'Persona activa de la org sin fila de staff',
          true,
        );

        for (const testCase of cases) {
          await seed.ticket({
            id: testCase.ticketId,
            orgId,
            buildingId,
            unitId,
            createdByPersonId: personId,
            type: 'incidente',
            priority: 'alta',
            status: 'abierto',
            title: testCase.title,
            description: `Responsable inválido: ${testCase.name}`,
            createdAt,
            updatedAt: createdAt,
            slaDueAt: initialSlaDueAt,
          });
        }
      });

      const claims = { sub: authUserId, orgId, appRole: 'admin' as const };
      await withClaims(app, claims, async () => {
        const identity = await app.query<{
          current_user: string;
          app_roles: string[];
          bypassrls: boolean;
        }>(`
          SELECT current_user, a.app_roles, r.rolbypassrls AS bypassrls
          FROM ediflow_private.current_account() a
          JOIN pg_catalog.pg_roles r ON r.rolname = current_user
        `);
        expect(identity.rows).toEqual([
          {
            current_user: 'ediflow_app',
            app_roles: ['admin'],
            bypassrls: false,
          },
        ]);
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
        [orgId, personWithoutStaffId],
      );
      expect(withoutStaff.rows).toEqual([{ is_active: true, staff_rows: 0 }]);

      type TicketRow = {
        status: string;
        assigned_to_person_id: string | null;
        created_at: Date;
        updated_at: Date;
        sla_due_at: Date;
        resolved_at: Date | null;
      };

      const runAttempt = async (testCase: (typeof cases)[number]) => {
        let error: unknown = null;
        let rowCount: number | null = null;
        let initial: TicketRow[] = [];
        try {
          await withClaims(app, claims, async () => {
            const visible = await app.query<TicketRow>(
              `SELECT status::text AS status, assigned_to_person_id,
                      created_at, updated_at, sla_due_at, resolved_at
               FROM public.tickets
               WHERE id = $1`,
              [testCase.ticketId],
            );
            initial = visible.rows;
            const result = await app.query(
              `UPDATE public.tickets
               SET assigned_to_person_id = $2, updated_at = $3, sla_due_at = $4
               WHERE id = $1`,
              [testCase.ticketId, testCase.targetPersonId, updatedAt, slaDueAt],
            );
            rowCount = result.rowCount;
          });
        } catch (caught) {
          error = caught;
        }

        const stored = await admin.query<TicketRow>(
          `SELECT status::text AS status, assigned_to_person_id,
                  created_at, updated_at, sla_due_at, resolved_at
           FROM public.tickets
           WHERE id = $1`,
          [testCase.ticketId],
        );
        return { error, rowCount, initial, stored: stored.rows };
      };

      for (const testCase of cases) {
        const outcome = await runAttempt(testCase);
        const originalRow = {
          status: 'abierto',
          assigned_to_person_id: null,
          created_at: new Date(createdAt),
          updated_at: new Date(createdAt),
          sla_due_at: new Date(initialSlaDueAt),
          resolved_at: null,
        };
        const errorCode =
          (outcome.error as { code?: string } | null)?.code ?? null;

        const errorObservation = {
          subcase: testCase.name,
          errorCode,
          rowCount: outcome.rowCount,
        };
        expect.soft(errorObservation).toEqual({
          subcase: testCase.name,
          errorCode: '42501',
          rowCount: null,
        });
        const rowsObservation = {
          subcase: testCase.name,
          initial: outcome.initial,
          stored: outcome.stored,
        };
        expect.soft(rowsObservation).toEqual({
          subcase: testCase.name,
          initial: [originalRow],
          stored: [originalRow],
        });
      }
    });
  }, 180_000);

  it('R-TIC-05 · preservación · admin asigna staff y persona activos del mismo edificio sin cambiar estado ni resolved_at', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const targetPersonId = randomUUID();
      const staffId = randomUUID();
      const ticketId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const slaDueAt = '2099-01-03T03:04:05.678Z';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 asignacion valida ${orgId}`);
        await seed.role('admin', 'Admin T-02 asignacion valida', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio asignacion valida T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'ASSIGN-VALID', true);
        await seed.person(
          personId,
          orgId,
          'Admin asignacion valida T-02',
          true,
        );
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'admin');
        await seed.person(
          targetPersonId,
          orgId,
          'Responsable activo mismo edificio',
          true,
        );
        await seed.staff(
          staffId,
          orgId,
          buildingId,
          targetPersonId,
          'Tecnico',
          true,
        );
        await seed.ticket({
          id: ticketId,
          orgId,
          buildingId,
          unitId,
          createdByPersonId: personId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket para asignacion valida',
          description: 'Control de responsable activo del mismo edificio',
          createdAt,
          updatedAt: createdAt,
          slaDueAt,
        });
      });

      const update = await withClaims(
        app,
        { sub: authUserId, orgId, appRole: 'admin' },
        async () => {
          const identity = await app.query<{
            current_user: string;
            app_roles: string[];
            bypassrls: boolean;
          }>(`
            SELECT current_user, a.app_roles, r.rolbypassrls AS bypassrls
            FROM ediflow_private.current_account() a
            JOIN pg_catalog.pg_roles r ON r.rolname = current_user
          `);
          expect(identity.rows).toEqual([
            {
              current_user: 'ediflow_app',
              app_roles: ['admin'],
              bypassrls: false,
            },
          ]);

          const visible = await app.query<{
            id: string;
            status: string;
            assigned_to_person_id: string | null;
            resolved_at: Date | null;
          }>(
            `SELECT id, status::text AS status, assigned_to_person_id, resolved_at
             FROM public.tickets
             WHERE id = $1`,
            [ticketId],
          );
          expect(visible.rows).toEqual([
            {
              id: ticketId,
              status: 'abierto',
              assigned_to_person_id: null,
              resolved_at: null,
            },
          ]);

          return app.query(
            `UPDATE public.tickets
             SET assigned_to_person_id = $2
             WHERE id = $1`,
            [ticketId, targetPersonId],
          );
        },
      );

      expect({
        command: update.command,
        rowCount: update.rowCount,
        rows: update.rows,
      }).toEqual({ command: 'UPDATE', rowCount: 1, rows: [] });

      const stored = await admin.query<{
        status: string;
        assigned_to_person_id: string | null;
        created_at: Date;
        updated_at: Date;
        sla_due_at: Date;
        resolved_at: Date | null;
      }>(
        `SELECT status::text AS status, assigned_to_person_id,
                created_at, updated_at, sla_due_at, resolved_at
         FROM public.tickets
         WHERE id = $1`,
        [ticketId],
      );
      expect(stored.rows).toEqual([
        {
          status: 'abierto',
          assigned_to_person_id: targetPersonId,
          created_at: new Date(createdAt),
          updated_at: new Date(createdAt),
          sla_due_at: new Date(slaDueAt),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-05 · preservación · staff desactivado después no bloquea cambio de estado si assigned_to_person_id no cambia', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const targetPersonId = randomUUID();
      const staffId = randomUUID();
      const ticketId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const updatedAt = '2099-01-02T05:06:07.890Z';
      const initialSlaDueAt = '2099-01-03T03:04:05.678Z';
      const slaDueAt = '2099-01-04T03:04:05.678Z';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 staff desactivado después ${orgId}`);
        await seed.role('admin', 'Admin T-02 staff desactivado después', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio staff desactivado después T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'ASSIGN-UNCHANGED', true);
        await seed.person(
          personId,
          orgId,
          'Admin staff desactivado después T-02',
          true,
        );
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'admin');
        await seed.person(
          targetPersonId,
          orgId,
          'Responsable que se desactiva después',
          true,
        );
        await seed.staff(
          staffId,
          orgId,
          buildingId,
          targetPersonId,
          'Tecnico',
          true,
        );
        await seed.ticket({
          id: ticketId,
          orgId,
          buildingId,
          unitId,
          createdByPersonId: personId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket ya asignado antes de desactivar staff',
          description: 'El responsable no cambia durante la transición',
          createdAt,
          updatedAt: createdAt,
          slaDueAt: initialSlaDueAt,
          assignedToPersonId: targetPersonId,
        });
      });

      const deactivated = await admin.query(
        `UPDATE public.staff
         SET is_active = false
         WHERE id = $1 AND org_id = $2`,
        [staffId, orgId],
      );
      expect(deactivated.rowCount).toBe(1);
      const staffState = await admin.query<{ is_active: boolean }>(
        'SELECT is_active FROM public.staff WHERE id = $1',
        [staffId],
      );
      expect(staffState.rows).toEqual([{ is_active: false }]);

      const update = await withClaims(
        app,
        { sub: authUserId, orgId, appRole: 'admin' },
        async () => {
          const identity = await app.query<{
            current_user: string;
            app_roles: string[];
            bypassrls: boolean;
          }>(`
            SELECT current_user, a.app_roles, r.rolbypassrls AS bypassrls
            FROM ediflow_private.current_account() a
            JOIN pg_catalog.pg_roles r ON r.rolname = current_user
          `);
          expect(identity.rows).toEqual([
            {
              current_user: 'ediflow_app',
              app_roles: ['admin'],
              bypassrls: false,
            },
          ]);

          const visible = await app.query<{
            id: string;
            status: string;
            assigned_to_person_id: string | null;
            resolved_at: Date | null;
          }>(
            `SELECT id, status::text AS status, assigned_to_person_id, resolved_at
             FROM public.tickets
             WHERE id = $1`,
            [ticketId],
          );
          expect(visible.rows).toEqual([
            {
              id: ticketId,
              status: 'abierto',
              assigned_to_person_id: targetPersonId,
              resolved_at: null,
            },
          ]);

          return app.query(
            `UPDATE public.tickets
             SET status = 'en_curso', updated_at = $2, sla_due_at = $3
             WHERE id = $1`,
            [ticketId, updatedAt, slaDueAt],
          );
        },
      );

      expect({
        command: update.command,
        rowCount: update.rowCount,
        rows: update.rows,
      }).toEqual({ command: 'UPDATE', rowCount: 1, rows: [] });

      const stored = await admin.query<{
        status: string;
        assigned_to_person_id: string | null;
        created_at: Date;
        updated_at: Date;
        sla_due_at: Date;
        resolved_at: Date | null;
      }>(
        `SELECT status::text AS status, assigned_to_person_id,
                created_at, updated_at, sla_due_at, resolved_at
         FROM public.tickets
         WHERE id = $1`,
        [ticketId],
      );
      expect(stored.rows).toEqual([
        {
          status: 'en_curso',
          assigned_to_person_id: targetPersonId,
          created_at: new Date(createdAt),
          updated_at: new Date(updatedAt),
          sla_due_at: new Date(slaDueAt),
          resolved_at: null,
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-05 · admin como ediflow_app no puede desasignar un ticket poniendo assigned_to_person_id=NULL', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const targetPersonId = randomUUID();
      const staffId = randomUUID();
      const ticketId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const updatedAt = '2099-01-02T05:06:07.890Z';
      const initialSlaDueAt = '2099-01-03T03:04:05.678Z';
      const slaDueAt = '2099-01-04T03:04:05.678Z';

      type TicketRow = {
        status: string;
        assigned_to_person_id: string | null;
        created_at: Date;
        updated_at: Date;
        sla_due_at: Date;
        resolved_at: Date | null;
      };

      const originalRow = {
        status: 'abierto',
        assigned_to_person_id: targetPersonId,
        created_at: new Date(createdAt),
        updated_at: new Date(createdAt),
        sla_due_at: new Date(initialSlaDueAt),
        resolved_at: null,
      };

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 desasignacion ${orgId}`);
        await seed.role('admin', 'Admin T-02 desasignacion', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio desasignacion T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'UNASSIGN', true);
        await seed.person(personId, orgId, 'Admin desasignacion T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'admin');
        await seed.person(
          targetPersonId,
          orgId,
          'Responsable valido para desasignacion',
          true,
        );
        await seed.staff(
          staffId,
          orgId,
          buildingId,
          targetPersonId,
          'Tecnico',
          true,
        );
        await seed.ticket({
          id: ticketId,
          orgId,
          buildingId,
          unitId,
          createdByPersonId: personId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket asignado para desasignar',
          description: 'Responsable valido sembrado por INSERT admin',
          createdAt,
          updatedAt: createdAt,
          slaDueAt: initialSlaDueAt,
          assignedToPersonId: targetPersonId,
        });
      });

      let updateError: unknown = null;
      let updateRowCount: number | null = null;
      try {
        await withClaims(
          app,
          { sub: authUserId, orgId, appRole: 'admin' },
          async () => {
            const identity = await app.query<{
              current_user: string;
              app_roles: string[];
              bypassrls: boolean;
            }>(`
              SELECT current_user, a.app_roles, r.rolbypassrls AS bypassrls
              FROM ediflow_private.current_account() a
              JOIN pg_catalog.pg_roles r ON r.rolname = current_user
            `);
            expect(identity.rows).toEqual([
              {
                current_user: 'ediflow_app',
                app_roles: ['admin'],
                bypassrls: false,
              },
            ]);

            const visible = await app.query<TicketRow>(
              `SELECT status::text AS status, assigned_to_person_id,
                      created_at, updated_at, sla_due_at, resolved_at
               FROM public.tickets
               WHERE id = $1`,
              [ticketId],
            );
            expect(visible.rows).toEqual([originalRow]);

            const result = await app.query(
              `UPDATE public.tickets
               SET assigned_to_person_id = NULL, updated_at = $2, sla_due_at = $3
               WHERE id = $1`,
              [ticketId, updatedAt, slaDueAt],
            );
            updateRowCount = result.rowCount;
          },
        );
      } catch (error) {
        updateError = error;
      }

      const stored = await admin.query<TicketRow>(
        `SELECT status::text AS status, assigned_to_person_id,
                created_at, updated_at, sla_due_at, resolved_at
         FROM public.tickets
         WHERE id = $1`,
        [ticketId],
      );

      expect.soft(updateError).toMatchObject({ code: '42501' });
      expect.soft(updateRowCount).toBeNull();
      expect.soft(stored.rows).toHaveLength(1);
      expect.soft(stored.rows).toEqual([originalRow]);
    });
  }, 180_000);

  it('R-TIC-03 · preservación · resident con membresía vigente lee un ticket de su unidad y 0 filas de otra unidad', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitAId = randomUUID();
      const unitBId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const membershipId = randomUUID();
      const authorId = randomUUID();
      const ticketAId = randomUUID();
      const ticketBId = randomUUID();

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 resident ticket select units ${orgId}`);
        await seed.role('resident', 'Resident T-02 ticket select units', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio ticket select units T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitAId, orgId, buildingId, 'TICKET-SELECT-A', true);
        await seed.unit(unitBId, orgId, buildingId, 'TICKET-SELECT-B', true);
        await seed.person(personId, orgId, 'Resident ticket select T-02', true);
        await seed.person(authorId, orgId, 'Autor ticket select T-02', true);
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'resident');
        await seed.membership(
          membershipId,
          orgId,
          buildingId,
          unitAId,
          personId,
          'tenant',
          '2000-01-01',
          null,
        );
        await seed.ticket({
          id: ticketAId,
          orgId,
          buildingId,
          unitId: unitAId,
          createdByPersonId: authorId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket de unidad A',
          description: 'Visible por membresía vigente en unidad A',
          createdAt: '2099-01-02T03:04:05.678Z',
          updatedAt: '2099-01-02T03:04:05.678Z',
          slaDueAt: '2099-01-03T03:04:05.678Z',
        });
        await seed.ticket({
          id: ticketBId,
          orgId,
          buildingId,
          unitId: unitBId,
          createdByPersonId: authorId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket de unidad B',
          description: 'Fuera del alcance de la membresía del resident',
          createdAt: '2099-01-02T03:04:05.678Z',
          updatedAt: '2099-01-02T03:04:05.678Z',
          slaDueAt: '2099-01-03T03:04:05.678Z',
        });
      });

      const seeded = await admin.query<{ n: number }>(
        `SELECT count(*)::int AS n
         FROM public.tickets
         WHERE id = ANY($1::uuid[])`,
        [[ticketAId, ticketBId]],
      );
      expect(seeded.rows).toEqual([{ n: 2 }]);

      await withClaims(
        app,
        { sub: authUserId, orgId, appRole: 'resident' },
        async () => {
          const identity = await app.query<{
            current_user: string;
            session_user: string;
            person_id: string;
            org_id: string;
            app_roles: string[];
            bypassrls: boolean;
            rls: boolean;
          }>(`
            SELECT current_user, session_user,
                   a.person_id, a.org_id, a.app_roles,
                   r.rolbypassrls AS bypassrls,
                   pg_catalog.row_security_active('public.tickets'::regclass) AS rls
            FROM ediflow_private.current_account() a
            JOIN pg_catalog.pg_roles r ON r.rolname = current_user
          `);
          expect(identity.rows).toEqual([
            {
              current_user: 'ediflow_app',
              session_user: 'ediflow_app',
              person_id: personId,
              org_id: orgId,
              app_roles: ['resident'],
              bypassrls: false,
              rls: true,
            },
          ]);

          const access = await app.query<{
            own_unit: boolean;
            other_unit: boolean;
          }>(
            `SELECT
               ediflow_private.can_access_unit(
                 $1::uuid, $2::uuid, $3::uuid, 'resident'
               ) AS own_unit,
               ediflow_private.can_access_unit(
                 $1::uuid, $2::uuid, $4::uuid, 'resident'
               ) AS other_unit`,
            [orgId, buildingId, unitAId, unitBId],
          );
          expect(access.rows).toEqual([{ own_unit: true, other_unit: false }]);

          const own = await app.query<{
            id: string;
            unit_id: string;
            status: string;
            created_by_person_id: string;
          }>(
            `SELECT id, unit_id, status::text AS status, created_by_person_id
             FROM public.tickets
             WHERE id = $1`,
            [ticketAId],
          );
          expect(own.rows).toEqual([
            {
              id: ticketAId,
              unit_id: unitAId,
              status: 'abierto',
              created_by_person_id: authorId,
            },
          ]);

          const other = await app.query<{ id: string }>(
            'SELECT id FROM public.tickets WHERE id = $1',
            [ticketBId],
          );
          expect(other.rows).toEqual([]);
        },
      );
    });
  }, 180_000);

  it('R-TIC-04 · preservación · porter con staff activo pero sin turno vigente no puede insertar en su unidad', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const staffId = randomUUID();
      const ticketId = randomUUID();

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 porter sin turno unidad ${orgId}`);
        await seed.role('porter', 'Porter T-02 sin turno unidad', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio porter sin turno unidad T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'PORTER-NO-SHIFT', true);
        await seed.person(
          personId,
          orgId,
          'Porter sin turno unidad T-02',
          true,
        );
        await seed.account(accountId, orgId, personId, authUserId);
        await seed.accountRole(orgId, accountId, 'porter');
        await seed.staff(staffId, orgId, buildingId, personId, 'Portero', true);
      });

      let insertError: unknown = null;
      let insertRowCount: number | null = null;
      try {
        await withClaims(
          app,
          { sub: authUserId, orgId, appRole: 'porter' },
          async () => {
            const identity = await app.query<{
              current_user: string;
              session_user: string;
              person_id: string;
              org_id: string;
              app_roles: string[];
              bypassrls: boolean;
            }>(`
              SELECT current_user, session_user,
                     a.person_id, a.org_id, a.app_roles,
                     r.rolbypassrls AS bypassrls
              FROM ediflow_private.current_account() a
              JOIN pg_catalog.pg_roles r ON r.rolname = current_user
            `);
            expect(identity.rows).toEqual([
              {
                current_user: 'ediflow_app',
                session_user: 'ediflow_app',
                person_id: personId,
                org_id: orgId,
                app_roles: ['porter'],
                bypassrls: false,
              },
            ]);

            const access = await app.query<{ allowed: boolean }>(
              `SELECT ediflow_private.can_access_unit(
                 $1::uuid, $2::uuid, $3::uuid, 'porter'
               ) AS allowed`,
              [orgId, buildingId, unitId],
            );
            expect(access.rows).toEqual([{ allowed: false }]);

            const result = await app.query(
              `INSERT INTO public.tickets
               (id, org_id, building_id, unit_id, created_by_person_id,
                type, priority, status, title, description,
                created_at, updated_at, sla_due_at)
               VALUES
               ($1, $2, $3, $4, $5,
                'incidente', 'alta', 'abierto', $6, $7, $8, $9, $10)`,
              [
                ticketId,
                orgId,
                buildingId,
                unitId,
                personId,
                'Intento en unidad sin turno',
                'Debe rechazarse sin persistir',
                '2099-01-02T03:04:05.678Z',
                '2099-01-02T03:04:05.678Z',
                '2099-01-03T03:04:05.678Z',
              ],
            );
            insertRowCount = result.rowCount;
          },
        );
      } catch (error) {
        insertError = error;
      }

      const stored = await admin.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM public.tickets WHERE id = $1',
        [ticketId],
      );
      expect.soft(insertError).toMatchObject({ code: '42501' });
      expect.soft(insertRowCount).toBeNull();
      expect.soft(stored.rows[0]?.n).toBe(0);
    });
  }, 180_000);

  it('R-TIC-05 · preservación · admin reasigna de responsable A a B activos del mismo edificio sin cambiar estado', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const adminPersonId = randomUUID();
      const adminAccountId = randomUUID();
      const authUserId = randomUUID();
      const personAId = randomUUID();
      const personBId = randomUUID();
      const staffAId = randomUUID();
      const staffBId = randomUUID();
      const ticketId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const slaDueAt = '2099-01-03T03:04:05.678Z';

      type TicketRow = {
        status: string;
        assigned_to_person_id: string | null;
        created_at: Date;
        updated_at: Date;
        sla_due_at: Date;
        resolved_at: Date | null;
      };

      const originalRow = {
        status: 'abierto',
        assigned_to_person_id: personAId,
        created_at: new Date(createdAt),
        updated_at: new Date(createdAt),
        sla_due_at: new Date(slaDueAt),
        resolved_at: null,
      };

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 reasignacion Admin ${orgId}`);
        await seed.role('admin', 'Admin T-02 reasignacion', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio reasignacion T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'REASSIGN', true);
        await seed.person(
          adminPersonId,
          orgId,
          'Admin reasignacion T-02',
          true,
        );
        await seed.account(adminAccountId, orgId, adminPersonId, authUserId);
        await seed.accountRole(orgId, adminAccountId, 'admin');
        await seed.person(personAId, orgId, 'Responsable A T-02', true);
        await seed.person(personBId, orgId, 'Responsable B T-02', true);
        await seed.staff(
          staffAId,
          orgId,
          buildingId,
          personAId,
          'Tecnico A',
          true,
        );
        await seed.staff(
          staffBId,
          orgId,
          buildingId,
          personBId,
          'Tecnico B',
          true,
        );
        await seed.ticket({
          id: ticketId,
          orgId,
          buildingId,
          unitId,
          createdByPersonId: adminPersonId,
          type: 'incidente',
          priority: 'alta',
          status: 'abierto',
          title: 'Ticket para reasignar A a B',
          description: 'Responsables A y B activos en el mismo edificio',
          createdAt,
          updatedAt: createdAt,
          slaDueAt,
          assignedToPersonId: personAId,
        });
      });

      await withClaims(
        app,
        { sub: authUserId, orgId, appRole: 'admin' },
        async () => {
          const identity = await app.query<{
            current_user: string;
            app_roles: string[];
            bypassrls: boolean;
          }>(`
            SELECT current_user, a.app_roles, r.rolbypassrls AS bypassrls
            FROM ediflow_private.current_account() a
            JOIN pg_catalog.pg_roles r ON r.rolname = current_user
          `);
          expect(identity.rows).toEqual([
            {
              current_user: 'ediflow_app',
              app_roles: ['admin'],
              bypassrls: false,
            },
          ]);

          const visible = await app.query<TicketRow>(
            `SELECT status::text AS status, assigned_to_person_id,
                    created_at, updated_at, sla_due_at, resolved_at
             FROM public.tickets
             WHERE id = $1`,
            [ticketId],
          );
          expect(visible.rows).toEqual([originalRow]);

          const result = await app.query(
            `UPDATE public.tickets
             SET assigned_to_person_id = $2
             WHERE id = $1`,
            [ticketId, personBId],
          );
          expect(result).toMatchObject({
            command: 'UPDATE',
            rowCount: 1,
            rows: [],
          });
        },
      );

      const stored = await admin.query<TicketRow>(
        `SELECT status::text AS status, assigned_to_person_id,
                created_at, updated_at, sla_due_at, resolved_at
         FROM public.tickets
         WHERE id = $1`,
        [ticketId],
      );
      expect(stored.rows).toEqual([
        { ...originalRow, assigned_to_person_id: personBId },
      ]);
    });
  }, 180_000);

  it('R-TIC-02/R-TIC-05/R-TIC-06 · preservación · contrato INSERT admin con cuatro subcasos rechazados con 42501 y count=0', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const adminPersonId = randomUUID();
      const adminAccountId = randomUUID();
      const authUserId = randomUUID();
      const otherPersonId = randomUUID();
      const responsiblePersonId = randomUUID();
      const responsibleStaffId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const updatedAt = '2099-01-02T03:04:05.678Z';
      const slaDueAt = '2099-01-03T03:04:05.678Z';
      const resolvedAt = '2099-01-02T04:05:06.789Z';
      const rlsMessage =
        'new row violates row-level security policy for table "tickets"';
      const privilegeMessage = 'permission denied for table tickets';

      await seedFixture(admin, async (seed) => {
        await seed.org(orgId, `T-02 contrato INSERT admin ${orgId}`);
        await seed.role('admin', 'Admin T-02 contrato INSERT', true);
        await seed.building(
          buildingId,
          orgId,
          'Edificio contrato INSERT T-02',
          'Fixture real',
          true,
        );
        await seed.unit(unitId, orgId, buildingId, 'INSERT-CONTRACT', true);
        await seed.person(adminPersonId, orgId, 'Admin contrato INSERT', true);
        await seed.account(adminAccountId, orgId, adminPersonId, authUserId);
        await seed.accountRole(orgId, adminAccountId, 'admin');
        await seed.person(
          otherPersonId,
          orgId,
          'Otra persona valida contrato INSERT',
          true,
        );
        await seed.person(
          responsiblePersonId,
          orgId,
          'Responsable valido contrato INSERT',
          true,
        );
        await seed.staff(
          responsibleStaffId,
          orgId,
          buildingId,
          responsiblePersonId,
          'Tecnico',
          true,
        );
      });

      const claims = { sub: authUserId, orgId, appRole: 'admin' } as const;
      await withClaims(app, claims, async () => {
        const identity = await app.query<{
          current_user: string;
          session_user: string;
          person_id: string;
          org_id: string;
          app_roles: string[];
          bypassrls: boolean;
        }>(`
          SELECT current_user, session_user,
                 a.person_id, a.org_id, a.app_roles,
                 r.rolbypassrls AS bypassrls
          FROM ediflow_private.current_account() a
          JOIN pg_catalog.pg_roles r ON r.rolname = current_user
        `);
        expect(identity.rows).toEqual([
          {
            current_user: 'ediflow_app',
            session_user: 'ediflow_app',
            person_id: adminPersonId,
            org_id: orgId,
            app_roles: ['admin'],
            bypassrls: false,
          },
        ]);

        const access = await app.query<{ allowed: boolean }>(
          `SELECT ediflow_private.can_access_building(
             $1::uuid, $2::uuid, 'admin'
           ) AS allowed`,
          [orgId, buildingId],
        );
        expect(access.rows).toEqual([{ allowed: true }]);
      });

      const runAttempt = async (
        ticketId: string,
        sql: string,
        params: string[],
      ) => {
        let error: unknown = null;
        let rowCount: number | null = null;
        try {
          await withClaims(app, claims, async () => {
            const result = await app.query(sql, params);
            rowCount = result.rowCount;
          });
        } catch (cause) {
          error = cause;
        }
        const stored = await admin.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM public.tickets WHERE id = $1',
          [ticketId],
        );
        return {
          error,
          rowCount,
          adminCount: stored.rows[0]?.n ?? -1,
        };
      };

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
            orgId,
            buildingId,
            unitId,
            adminPersonId,
            'Intento status en_curso',
            'Debe rechazarse por la invariante de estado',
            createdAt,
            updatedAt,
            slaDueAt,
          ],
        },
        {
          subcase: 'created_by otra persona valida',
          expectedMessage: rlsMessage,
          sql: `INSERT INTO public.tickets
                (id, org_id, building_id, unit_id, created_by_person_id,
                 type, priority, status, title, description,
                 created_at, updated_at, sla_due_at)
                VALUES
                ($1, $2, $3, $4, $5,
                 'incidente', 'alta', 'abierto', $6, $7, $8, $9, $10)`,
          params: [
            randomUUID(),
            orgId,
            buildingId,
            unitId,
            otherPersonId,
            'Intento created_by ajeno',
            'Debe rechazarse por autor distinto del actor',
            createdAt,
            updatedAt,
            slaDueAt,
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
            orgId,
            buildingId,
            unitId,
            adminPersonId,
            responsiblePersonId,
            'Intento assigned_to_person_id',
            'Debe rechazarse por privilegio de columna',
            createdAt,
            updatedAt,
            slaDueAt,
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
            orgId,
            buildingId,
            unitId,
            adminPersonId,
            'Intento resolved_at',
            'Debe rechazarse por privilegio de columna',
            createdAt,
            updatedAt,
            slaDueAt,
            resolvedAt,
          ],
        },
      ];

      for (const testCase of cases) {
        const ticketId = testCase.params[0]!;
        const attempt = await runAttempt(
          ticketId,
          testCase.sql,
          testCase.params,
        );
        const sqlError = attempt.error as {
          code?: string;
          message?: string;
        } | null;
        const observation = {
          subcase: testCase.subcase,
          errorCode: sqlError?.code ?? null,
          errorMessage: sqlError?.message ?? null,
          rowCount: attempt.rowCount,
          adminCount: attempt.adminCount,
        };
        expect.soft(observation).toEqual({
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

import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { PrismaPg } from '@prisma/adapter-pg';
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
import {
  PrismaClient,
  type Prisma,
} from '../src/generated/prisma/client.js';
import { ActorKind } from '../src/generated/prisma/enums.js';
import { AuditService } from '../src/services/audit.service.js';

const ids = {
  org: randomUUID(),
  otherOrg: randomUUID(),
  building: randomUUID(),
  declaredBuilding: randomUUID(),
  otherBuilding: randomUUID(),
  unit: randomUUID(),
  declaredUnit: randomUUID(),
  otherUnit: randomUUID(),
  residentPerson: randomUUID(),
  residentAccount: randomUUID(),
  residentAuth: randomUUID(),
  porterPerson: randomUUID(),
  porterAccount: randomUUID(),
  porterAuth: randomUUID(),
  adminPerson: randomUUID(),
  adminAccount: randomUUID(),
  adminAuth: randomUUID(),
  otherPerson: randomUUID(),
  staff: randomUUID(),
  shift: randomUUID(),
  membership: randomUUID(),
  visit: randomUUID(),
  foreignVisit: randomUUID(),
  pass: randomUUID(),
  usedVisit: randomUUID(),
  usedPass: randomUUID(),
  otherVisit: randomUUID(),
  otherPass: randomUUID(),
};

interface StoredEvent {
  id: string;
  org_id: string;
  building_id: string | null;
  unit_id: string | null;
  actor_person_id: string | null;
  actor_kind: string;
  entity_type: string;
  entity_id: string;
  action: string;
  payload: Record<string, unknown>;
  occurred_at: Date;
}

describe('R-ACC-09 · emisor operativo de auditoría', () => {
  let rootAdmin: Client;
  let admin: Client;
  let app: PrismaClient;
  let databaseName: string;
  const audit = new AuditService();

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

    rootAdmin = new Client({ connectionString: directUrl });
    await rootAdmin.connect();

    databaseName = `ediflow_t03_${randomUUID().replaceAll('-', '')}`;
    await rootAdmin.query(`CREATE DATABASE "${databaseName}"`);

    const disposableUrl = new URL(directUrl);
    disposableUrl.pathname = `/${databaseName}`;
    admin = new Client({ connectionString: disposableUrl.toString() });
    await admin.connect();

    const migrationsPath = path.resolve('prisma/migrations');
    const migrations = readdirSync(migrationsPath, {
      withFileTypes: true,
    })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();

    for (const migration of migrations) {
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
    app = new PrismaClient({
      adapter: new PrismaPg({ connectionString: appUrl.toString() }),
    });
    await app.$connect();

    await seedFixtures();
  }, 120_000);

  afterAll(async () => {
    await app?.$disconnect();
    await admin?.end();

    if (rootAdmin && databaseName) {
      await rootAdmin.query(
        `DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`,
      );
    }
    await rootAdmin?.end();
  });

  async function seedFixtures(): Promise<void> {
    await admin.query('BEGIN');
    try {
      await admin.query(
        `INSERT INTO public.organizations (id, name) VALUES
         ($1, $2), ($3, $4)`,
        [
          ids.org,
          `T-03 ${ids.org}`,
          ids.otherOrg,
          `T-03 other ${ids.otherOrg}`,
        ],
      );
      await admin.query(
        `INSERT INTO public.roles (code, name, is_active) VALUES
         ('admin', 'Admin T-03', true),
         ('porter', 'Porter T-03', true),
         ('resident', 'Resident T-03', true)`,
      );
      await admin.query(
        `INSERT INTO public.buildings
         (id, org_id, name, address, is_active) VALUES
         ($1, $4, 'Edificio real', 'Fixture', true),
         ($2, $4, 'Edificio declarado', 'Fixture', true),
         ($3, $5, 'Edificio otra org', 'Fixture', true)`,
        [
          ids.building,
          ids.declaredBuilding,
          ids.otherBuilding,
          ids.org,
          ids.otherOrg,
        ],
      );
      await admin.query(
        `INSERT INTO public.units
         (id, org_id, building_id, code, is_active) VALUES
         ($1, $4, $6, 'T03-A', true),
         ($2, $4, $7, 'T03-B', true),
         ($3, $5, $8, 'T03-C', true)`,
        [
          ids.unit,
          ids.declaredUnit,
          ids.otherUnit,
          ids.org,
          ids.otherOrg,
          ids.building,
          ids.declaredBuilding,
          ids.otherBuilding,
        ],
      );
      await admin.query(
        `INSERT INTO public.people (id, org_id, full_name, is_active) VALUES
         ($1, $4, 'Residente T-03', true),
         ($2, $4, 'Portero T-03', true),
         ($3, $5, 'Otra org T-03', true),
         ($6, $4, 'Admin T-03', true)`,
        [
          ids.residentPerson,
          ids.porterPerson,
          ids.otherPerson,
          ids.org,
          ids.otherOrg,
          ids.adminPerson,
        ],
      );
      await admin.query(
        `INSERT INTO public.accounts
         (id, org_id, person_id, auth_user_id, is_active, updated_at) VALUES
         ($1, $3, $4, $5, true, now()),
         ($2, $3, $6, $7, true, now()),
         ($8, $3, $9, $10, true, now())`,
        [
          ids.residentAccount,
          ids.porterAccount,
          ids.org,
          ids.residentPerson,
          ids.residentAuth,
          ids.porterPerson,
          ids.porterAuth,
          ids.adminAccount,
          ids.adminPerson,
          ids.adminAuth,
        ],
      );
      await admin.query(
        `INSERT INTO public.account_roles
         (org_id, account_id, role_code) VALUES
         ($1, $2, 'resident'), ($1, $3, 'porter'), ($1, $4, 'admin')`,
        [
          ids.org,
          ids.residentAccount,
          ids.porterAccount,
          ids.adminAccount,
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
      await admin.query(
        `INSERT INTO public.staff
         (id, org_id, building_id, person_id, position, is_active)
         VALUES ($1, $2, $3, $4, 'Porter T-03', true)`,
        [
          ids.staff,
          ids.org,
          ids.declaredBuilding,
          ids.porterPerson,
        ],
      );
      await admin.query(
        `INSERT INTO public.shifts
         (id, org_id, building_id, staff_id, starts_at, ends_at)
         VALUES ($1, $2, $3, $4, now() - interval '1 hour', now() + interval '1 hour')`,
        [
          ids.shift,
          ids.org,
          ids.declaredBuilding,
          ids.staff,
        ],
      );

      await seedVisit(
        ids.visit,
        ids.org,
        ids.building,
        ids.unit,
        ids.residentPerson,
      );
      await seedVisit(
        ids.foreignVisit,
        ids.org,
        ids.building,
        ids.unit,
        ids.adminPerson,
      );
      await seedVisit(
        ids.usedVisit,
        ids.org,
        ids.declaredBuilding,
        ids.declaredUnit,
        ids.residentPerson,
      );
      await seedVisit(
        ids.otherVisit,
        ids.otherOrg,
        ids.otherBuilding,
        ids.otherUnit,
        ids.otherPerson,
      );
      // Setup privilegiada documentado (decisión Kevin 2026-12-21, T-05):
      // el guard de emisión es default deny y rechaza también a postgres.
      // Los pases históricos de fixture se siembran como superusuario con el
      // trigger deshabilitado SOLO durante el setup y se rehabilita antes de
      // cualquier aserción. No cambia las aserciones de comportamiento.
      await admin.query(
        'ALTER TABLE public.qr_passes DISABLE TRIGGER qr_passes_issue_guard',
      );
      try {
        await seedPass(ids.pass, ids.visit, false);
        await seedPass(ids.usedPass, ids.usedVisit, true);
        await seedPass(ids.otherPass, ids.otherVisit, false);
      } finally {
        // Si el seed falló, la transacción quedó abortada y el ROLLBACK
        // externo ya revierte el DISABLE (DDL transaccional); el catch solo
        // evita enmascarar el error original en ese camino.
        await admin
          .query(
            'ALTER TABLE public.qr_passes ENABLE TRIGGER qr_passes_issue_guard',
          )
          .catch(() => undefined);
      }

      await admin.query('COMMIT');
    } catch (error) {
      await admin.query('ROLLBACK');
      throw error;
    }
  }

  async function seedVisit(
    id: string,
    orgId: string,
    buildingId: string,
    unitId: string,
    personId: string,
  ): Promise<void> {
    await admin.query(
      `INSERT INTO public.visits
       (id, org_id, building_id, unit_id, authorized_by_person_id,
        visitor_name, reason, valid_from, valid_to, status)
       VALUES ($1, $2, $3, $4, $5, 'Visita T-03', 'Fixture T-03',
               now() - interval '1 hour', now() + interval '1 hour', 'programada')`,
      [id, orgId, buildingId, unitId, personId],
    );
  }

  async function seedPass(
    id: string,
    visitId: string,
    used: boolean,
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
        `t03-token-${id}`,
        `t03-nonce-${id}`,
        `t03-manual-${id}`,
        used ? new Date() : null,
        used ? 'usado' : 'emitido',
        visitId,
      ],
    );
  }

  async function withContext<T>(
    authUserId: string,
    roles: string[],
    orgId: string,
    operation: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return app.$transaction(async (tx) => {
      const claims = JSON.stringify({
        sub: authUserId,
        role: 'authenticated',
        org_id: orgId,
        app_roles: roles,
      });
      await tx.$queryRaw`
        SELECT pg_catalog.set_config(
          'request.jwt.claims', ${claims}, true
        )
      `;
      return operation(tx);
    });
  }

  async function insertVisitFact(
    tx: Prisma.TransactionClient,
    id: string,
  ): Promise<void> {
    await tx.$executeRaw`
      INSERT INTO public.visits
      (id, org_id, building_id, unit_id, authorized_by_person_id,
       visitor_name, reason, valid_from, valid_to, status)
      VALUES (
        ${id}::uuid, ${ids.org}::uuid, ${ids.building}::uuid,
        ${ids.unit}::uuid, ${ids.residentPerson}::uuid,
        'Visita creada T-03', 'Fixture T-03',
        now() + interval '1 hour', now() + interval '2 hours', 'programada'
      )
    `;
  }

  async function insertPassFact(
    tx: Prisma.TransactionClient,
    visitId: string,
    passId: string,
  ): Promise<void> {
    // T-11 revocó el INSERT directo de ediflow_app: el fixture usa el mismo
    // camino controlado de producción, dentro de la tx y con el padre visible.
    const inserted = await tx.$queryRaw<{ id: string | null }[]>`
      SELECT ediflow_private.issue_qr_pass(
        ${passId}::uuid, v.id,
        ${`t03-token-${passId}`}::text,
        ${`t03-nonce-${passId}`}::text,
        ${`t03-manual-${passId}`}::text,
        v.valid_from, v.valid_to
      ) AS id
      FROM public.visits v
      WHERE v.id = ${visitId}::uuid
    `;
    if (inserted.length !== 1 || inserted[0].id !== passId) {
      throw new Error('Fixture T-03: issue_qr_pass no insertó el pase');
    }
  }

  async function storedEvent(id: string): Promise<StoredEvent | undefined> {
    const result = await admin.query<StoredEvent>(
      `SELECT id::text, org_id::text, building_id::text, unit_id::text,
              actor_person_id::text, actor_kind::text, entity_type,
              entity_id::text, action, payload, occurred_at
       FROM public.events WHERE id = $1`,
      [id],
    );
    return result.rows[0];
  }

  it('emite visit/qr_pass created como residente sin SELECT sobre events', async () => {
    const visitId = randomUUID();
    const passId = randomUUID();

    const receipts = await withContext(
      ids.residentAuth,
      ['resident'],
      ids.org,
      async (tx) => {
        await insertVisitFact(tx, visitId);
        await insertPassFact(tx, visitId, passId);

        const visitEvent = await audit.emit(tx, {
          orgId: ids.org,
          buildingId: ids.building,
          unitId: ids.unit,
          actorKind: ActorKind.USER,
          actorPersonId: ids.residentPerson,
          entityType: 'visit',
          entityId: visitId,
          action: 'created',
          payload: { source: 't03-resident' },
        });
        const passEvent = await audit.emit(tx, {
          orgId: ids.org,
          buildingId: ids.building,
          unitId: ids.unit,
          actorKind: ActorKind.USER,
          actorPersonId: ids.residentPerson,
          entityType: 'qr_pass',
          entityId: passId,
          action: 'created',
          payload: { source: 't03-resident' },
        });

        const visible = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM public.events
          WHERE id IN (${visitEvent.id}::uuid, ${passEvent.id}::uuid)
        `;
        expect(visible).toEqual([]);

        return { visitEvent, passEvent };
      },
    );

    expect(receipts.visitEvent.id).toBeTruthy();
    expect(receipts.passEvent.id).toBeTruthy();

    const visitEvent = await storedEvent(receipts.visitEvent.id);
    const passEvent = await storedEvent(receipts.passEvent.id);
    expect(visitEvent).toMatchObject({
      org_id: ids.org,
      building_id: ids.building,
      unit_id: ids.unit,
      actor_person_id: ids.residentPerson,
      actor_kind: 'user',
      entity_type: 'visit',
      entity_id: visitId,
      action: 'created',
    });
    expect(passEvent).toMatchObject({
      org_id: ids.org,
      building_id: ids.building,
      unit_id: ids.unit,
      actor_person_id: ids.residentPerson,
      entity_type: 'qr_pass',
      entity_id: passId,
      action: 'created',
    });
  });

  it('emite visit created como admin sin exigir la autoría del residente', async () => {
    const receipt = await withContext(
      ids.adminAuth,
      ['admin'],
      ids.org,
      async (tx) =>
        audit.emit(tx, {
          orgId: ids.org,
          buildingId: ids.building,
          unitId: ids.unit,
          actorKind: ActorKind.USER,
          actorPersonId: ids.adminPerson,
          entityType: 'visit',
          entityId: ids.visit,
          action: 'created',
          payload: { source: 't03-admin' },
        }),
    );

    const event = await storedEvent(receipt.id);
    expect(event).toMatchObject({
      org_id: ids.org,
      building_id: ids.building,
      unit_id: ids.unit,
      actor_person_id: ids.adminPerson,
      entity_type: 'visit',
      entity_id: ids.visit,
      action: 'created',
    });
    expect(event?.occurred_at).toBeInstanceOf(Date);
  });

  it('emite qr_pass used como portería sin releer events', async () => {
    const receipt = await withContext(
      ids.porterAuth,
      ['porter'],
      ids.org,
      async (tx) => {
        const event = await audit.emit(tx, {
          orgId: ids.org,
          buildingId: ids.declaredBuilding,
          unitId: ids.declaredUnit,
          actorKind: ActorKind.USER,
          actorPersonId: ids.porterPerson,
          entityType: 'qr_pass',
          entityId: ids.usedPass,
          action: 'used',
          payload: { source: 't03-porter' },
        });
        const visible = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM public.events WHERE id = ${event.id}::uuid
        `;
        expect(visible).toEqual([]);
        return event;
      },
    );

    expect(receipt.id).toBeTruthy();
    expect(await storedEvent(receipt.id)).toMatchObject({
      org_id: ids.org,
      building_id: ids.declaredBuilding,
      unit_id: ids.declaredUnit,
      actor_person_id: ids.porterPerson,
      entity_type: 'qr_pass',
      entity_id: ids.usedPass,
      action: 'used',
    });
  });

  it('revierte el hecho si falla la emisión en la misma transacción', async () => {
    const visitId = randomUUID();
    let firstEventId: string | undefined;
    let failure: unknown;

    try {
      await withContext(
        ids.residentAuth,
        ['resident'],
        ids.org,
        async (tx) => {
          await insertVisitFact(tx, visitId);
          const firstEvent = await audit.emit(tx, {
            orgId: ids.org,
            buildingId: ids.building,
            unitId: ids.unit,
            actorKind: ActorKind.USER,
            actorPersonId: ids.residentPerson,
            entityType: 'visit',
            entityId: visitId,
            action: 'created',
            payload: { source: 'rollback-first' },
          });
          firstEventId = firstEvent.id;

          await audit.emit(tx, {
            orgId: ids.otherOrg,
            buildingId: ids.building,
            unitId: ids.unit,
            actorKind: ActorKind.USER,
            actorPersonId: ids.residentPerson,
            entityType: 'visit',
            entityId: visitId,
            action: 'created',
            payload: {},
          });
        },
      );
    } catch (error) {
      failure = error;
    }

    expect(firstEventId).toBeTruthy();
    expect(failure).toBeDefined();

    const fact = await admin.query(
      'SELECT id FROM public.visits WHERE id = $1',
      [visitId],
    );
    const events = await admin.query(
      'SELECT id FROM public.events WHERE entity_id = $1',
      [visitId],
    );
    expect(fact.rows).toEqual([]);
    expect(events.rows).toEqual([]);
  });

  it('persiste rejected entre edificios con scope real y declarado separado', async () => {
    const receipt = await withContext(
      ids.porterAuth,
      ['porter'],
      ids.org,
      async (tx) => {
        const event = await audit.emit(tx, {
          orgId: ids.org,
          buildingId: ids.declaredBuilding,
          unitId: ids.declaredUnit,
          actorKind: ActorKind.USER,
          actorPersonId: ids.porterPerson,
          entityType: 'qr_pass',
          entityId: ids.pass,
          action: 'rejected',
          payload: {
            reason: 'building_mismatch',
            declaredBuildingId: ids.otherBuilding,
            declaredUnitId: ids.otherUnit,
          },
          declaredBuildingId: ids.declaredBuilding,
          declaredUnitId: ids.declaredUnit,
        });
        const visible = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM public.events WHERE id = ${event.id}::uuid
        `;
        expect(visible).toEqual([]);
        return event;
      },
    );

    expect(await storedEvent(receipt.id)).toMatchObject({
      org_id: ids.org,
      building_id: ids.building,
      unit_id: ids.unit,
      actor_person_id: ids.porterPerson,
      entity_type: 'qr_pass',
      entity_id: ids.pass,
      action: 'rejected',
      payload: {
        reason: 'building_mismatch',
        declaredBuildingId: ids.declaredBuilding,
        declaredUnitId: ids.declaredUnit,
      },
    });
  });

  it('trata un pase de otra org como irreconocible sin fuga', async () => {
    let failure: unknown;

    try {
      await withContext(
        ids.porterAuth,
        ['porter'],
        ids.org,
        async (tx) => {
          await audit.emit(tx, {
            orgId: ids.org,
            buildingId: ids.building,
            unitId: ids.unit,
            actorKind: ActorKind.USER,
            actorPersonId: ids.porterPerson,
            entityType: 'qr_pass',
            entityId: ids.otherPass,
            action: 'rejected',
            payload: { reason: 'building_mismatch' },
            declaredBuildingId: ids.declaredBuilding,
            declaredUnitId: ids.declaredUnit,
          });
        },
      );
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeDefined();
    const message =
      failure instanceof Error ? failure.message : String(failure);
    expect(message).toContain(
      'Recurso o ambito de auditoria no autorizado',
    );
    expect(message).not.toContain(ids.otherOrg);
    expect(message).not.toContain(ids.otherPass);

    const events = await admin.query(
      'SELECT id FROM public.events WHERE entity_id = $1',
      [ids.otherPass],
    );
    expect(events.rows).toEqual([]);
  });

  it('admite cancelled y revoked para el residente creador', async () => {
    const receipts = await withContext(
      ids.residentAuth,
      ['resident'],
      ids.org,
      async (tx) => {
        const cancelled = await audit.emit(tx, {
          orgId: ids.org,
          buildingId: ids.building,
          unitId: ids.unit,
          actorKind: ActorKind.USER,
          actorPersonId: ids.residentPerson,
          entityType: 'visit',
          entityId: ids.visit,
          action: 'cancelled',
          payload: { source: 't03-cancelled' },
        });
        const revoked = await audit.emit(tx, {
          orgId: ids.org,
          buildingId: ids.building,
          unitId: ids.unit,
          actorKind: ActorKind.USER,
          actorPersonId: ids.residentPerson,
          entityType: 'qr_pass',
          entityId: ids.pass,
          action: 'revoked',
          payload: { source: 't03-revoked' },
        });
        return { cancelled, revoked };
      },
    );

    expect(await storedEvent(receipts.cancelled.id)).toMatchObject({
      entity_type: 'visit',
      action: 'cancelled',
      actor_person_id: ids.residentPerson,
    });
    expect(await storedEvent(receipts.revoked.id)).toMatchObject({
      entity_type: 'qr_pass',
      action: 'revoked',
      actor_person_id: ids.residentPerson,
    });
  });

  it('rechaza en SQL una acción fuera de la lista blanca', async () => {
    await expect(
      withContext(
        ids.residentAuth,
        ['resident'],
        ids.org,
        async (tx) => {
          await tx.$queryRaw`
            SELECT ediflow_private.emit_operational_event(
              ${ids.org}::uuid, ${ids.building}::uuid, ${ids.unit}::uuid,
              ${ids.residentPerson}::uuid, 'visit'::text, ${ids.visit}::uuid,
              'used'::text, '{}'::jsonb, NULL::uuid, NULL::uuid
            )
          `;
        },
      ),
    ).rejects.toThrow('Accion de auditoria no autorizada');
  });

  it.each([
    {
      case: 'payload que no es objeto',
      entityType: 'visit',
      action: 'created',
      payload: '[]',
      error: 'El payload debe ser un objeto JSON',
    },
    {
      case: 'entidad fuera del catálogo operativo',
      entityType: 'unit',
      action: 'created',
      payload: '{}',
      error: 'Entidad de auditoria no autorizada',
    },
  ])('rechaza en SQL $case', async ({ entityType, action, payload, error }) => {
    await expect(
      withContext(
        ids.residentAuth,
        ['resident'],
        ids.org,
        async (tx) => {
          await tx.$queryRaw`
            SELECT ediflow_private.emit_operational_event(
              ${ids.org}::uuid, ${ids.building}::uuid, ${ids.unit}::uuid,
              ${ids.residentPerson}::uuid, ${entityType}::text,
              ${ids.visit}::uuid, ${action}::text, ${payload}::jsonb,
              NULL::uuid, NULL::uuid
            )
          `;
        },
      ),
    ).rejects.toThrow(error);
  });

  it('rechaza a un residente que no es autor de la visita', async () => {
    await expect(
      withContext(
        ids.residentAuth,
        ['resident'],
        ids.org,
        async (tx) =>
          audit.emit(tx, {
            orgId: ids.org,
            buildingId: ids.building,
            unitId: ids.unit,
            actorKind: ActorKind.USER,
            actorPersonId: ids.residentPerson,
            entityType: 'visit',
            entityId: ids.foreignVisit,
            action: 'cancelled',
            payload: { source: 't03-not-author' },
          }),
      ),
    ).rejects.toThrow('Recurso o ambito de auditoria no autorizado');

    const events = await admin.query(
      'SELECT id FROM public.events WHERE entity_id = $1',
      [ids.foreignVisit],
    );
    expect(events.rows).toEqual([]);
  });

  it('rechaza used de portería sin turno en el edificio del pase', async () => {
    await expect(
      withContext(
        ids.porterAuth,
        ['porter'],
        ids.org,
        async (tx) =>
          audit.emit(tx, {
            orgId: ids.org,
            buildingId: ids.building,
            unitId: ids.unit,
            actorKind: ActorKind.USER,
            actorPersonId: ids.porterPerson,
            entityType: 'qr_pass',
            entityId: ids.pass,
            action: 'used',
            payload: { source: 't03-no-shift' },
          }),
      ),
    ).rejects.toThrow('Recurso o ambito de auditoria no autorizado');
  });

  it('rechaza rejected con una unidad declarada inaccesible', async () => {
    await expect(
      withContext(
        ids.porterAuth,
        ['porter'],
        ids.org,
        async (tx) =>
          audit.emit(tx, {
            orgId: ids.org,
            buildingId: ids.building,
            unitId: ids.unit,
            actorKind: ActorKind.USER,
            actorPersonId: ids.porterPerson,
            entityType: 'qr_pass',
            entityId: ids.pass,
            action: 'rejected',
            payload: { reason: 'building_mismatch' },
            declaredBuildingId: ids.declaredBuilding,
            declaredUnitId: ids.unit,
          }),
      ),
    ).rejects.toThrow('Recurso o ambito de auditoria no autorizado');
  });

  it('limita EXECUTE y rechaza INSERT directo de la aplicación', async () => {
    const functions = await admin.query<{
      owner: string;
      security_definer: boolean;
      app_execute: boolean;
      anon_execute: boolean;
      authenticated_execute: boolean;
      service_role_execute: boolean;
    }>(
      `SELECT pg_get_userbyid(p.proowner) AS owner,
              p.prosecdef AS security_definer,
              has_function_privilege('ediflow_app', p.oid, 'EXECUTE') AS app_execute,
              has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute,
              has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_execute
       FROM pg_catalog.pg_proc p
       INNER JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'ediflow_private'
         AND p.proname = 'emit_operational_event'`,
    );

    expect(functions.rows).toHaveLength(1);
    expect(functions.rows[0]).toEqual({
      owner: 'ediflow_operational_audit_writer',
      security_definer: true,
      app_execute: true,
      anon_execute: false,
      authenticated_execute: false,
      service_role_execute: false,
    });

    const role = await admin.query<{
      rolcanlogin: boolean;
      rolinherit: boolean;
      rolbypassrls: boolean;
    }>(
      `SELECT rolcanlogin, rolinherit, rolbypassrls
       FROM pg_catalog.pg_roles
       WHERE rolname = 'ediflow_operational_audit_writer'`,
    );
    expect(role.rows[0]).toEqual({
      rolcanlogin: false,
      rolinherit: false,
      rolbypassrls: false,
    });

    const separation = await admin.query<{
      app_member: boolean;
      writer_inherits_admin: boolean;
      admin_owner: string;
    }>(
      `SELECT
         EXISTS (
           SELECT 1 FROM pg_catalog.pg_auth_members m
           INNER JOIN pg_catalog.pg_roles member ON member.oid = m.member
           INNER JOIN pg_catalog.pg_roles granted ON granted.oid = m.roleid
           WHERE member.rolname = 'ediflow_app'
             AND granted.rolname = 'ediflow_operational_audit_writer'
         ) AS app_member,
         EXISTS (
           SELECT 1 FROM pg_catalog.pg_auth_members m
           INNER JOIN pg_catalog.pg_roles member ON member.oid = m.member
           INNER JOIN pg_catalog.pg_roles granted ON granted.oid = m.roleid
           WHERE member.rolname = 'ediflow_operational_audit_writer'
             AND granted.rolname = 'ediflow_audit_writer'
         ) AS writer_inherits_admin,
         (
           SELECT pg_get_userbyid(p.proowner)
           FROM pg_catalog.pg_proc p
           INNER JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'ediflow_private'
             AND p.proname = 'emit_admin_event'
         ) AS admin_owner`,
    );
    expect(separation.rows[0]).toEqual({
      app_member: false,
      writer_inherits_admin: false,
      admin_owner: 'ediflow_audit_writer',
    });

    const directId = randomUUID();
    await expect(
      withContext(
        ids.residentAuth,
        ['resident'],
        ids.org,
        async (tx) => {
          await tx.$executeRaw`
            INSERT INTO public.events
            (id, org_id, building_id, unit_id, actor_person_id, actor_kind,
             entity_type, entity_id, action, payload)
            VALUES (
              ${directId}::uuid, ${ids.org}::uuid, ${ids.building}::uuid,
              ${ids.unit}::uuid, ${ids.residentPerson}::uuid, 'user',
              'visit', ${ids.visit}::uuid, 'created', '{}'::jsonb
            )
          `;
        },
      ),
    ).rejects.toThrow(/permission denied|42501/i);

    expect(await storedEvent(directId)).toBeUndefined();
  });

  it('conserva events append-only incluso para el administrador de fixtures', async () => {
    const receipt = await withContext(
      ids.residentAuth,
      ['resident'],
      ids.org,
      async (tx) =>
        audit.emit(tx, {
          orgId: ids.org,
          buildingId: ids.building,
          unitId: ids.unit,
          actorKind: ActorKind.USER,
          actorPersonId: ids.residentPerson,
          entityType: 'visit',
          entityId: ids.visit,
          action: 'created',
          payload: { source: 'append-only' },
        }),
    );

    await expect(
      admin.query(
        'UPDATE public.events SET payload = $1 WHERE id = $2',
        ['{}', receipt.id],
      ),
    ).rejects.toThrow('Events are append-only');
    await expect(
      admin.query('DELETE FROM public.events WHERE id = $1', [receipt.id]),
    ).rejects.toThrow('Events are append-only');
    await expect(
      admin.query('TRUNCATE public.events'),
    ).rejects.toThrow('Events are append-only');

    expect(await storedEvent(receipt.id)).toMatchObject({
      id: receipt.id,
      payload: { source: 'append-only' },
    });
  });
});

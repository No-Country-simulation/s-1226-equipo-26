import { randomUUID } from 'node:crypto';

import { PrismaPg } from '@prisma/adapter-pg';
import { Client } from 'pg';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from 'vitest';

import {
  createDisposableDatabase,
  dropDisposableDatabase,
  type DisposableDatabase,
} from './helpers/e2e-database.js';
import {
  PrismaClient,
  type Prisma,
} from '../src/generated/prisma/client.js';
import { ActorKind } from '../src/generated/prisma/enums.js';
import type { AuthenticatedUser } from '../src/models/auth-user.model.js';
import type { EmitOperationalAuditEventInput } from '../src/models/audit-event.model.js';
import { AuditService } from '../src/services/audit.service.js';
import { RlsContextService } from '../src/services/rls-context.service.js';

// T-45 · ED-116 · R-ACC-11/R-ACC-12 (spec §5 P1-7 y §7-9 · plan §11.2/§11.3 ·
// tasks §11.2): auditoría operativa `access` solo con `checked_in`/
// `checked_out`, receipt {id} sin relectura y payload derivado con la app vacía.
//
// La suite atraviesa la frontera real AuditService + RlsContextService +
// PostgreSQL desechable (cadena completa de migraciones, incluida la de T-44,
// que provee register_access_entry/close_access_entry). No se mockea el
// dominio ni se relee el evento con findUniqueOrThrow: la lectura de vuelta se
// hace con la conexión admin después del COMMIT.
//
// Seam de rojo documentado: el tipo operativo TS todavía solo admite
// `visit`/`qr_pass`, así que el input de `access` se construye con un cast
// explícito (`as unknown as`) que desaparece cuando audit-event.model.ts
// incorpore `access`; las aserciones no cambian.
//
// Rojo esperado ANTES de T-45 (causal, no de arnés):
// - Emisión por el servicio (checked_in/checked_out/rollback/ámbito): el
//   servicio deriva `access` al camino administrativo, cuyo SQL rechaza al
//   actor portería con 'Actor de auditoria no autorizado' (42501); los tests
//   exigen el emisor operativo y sus mensajes de rechazo propios.
// - Allowlist SQL directa (rejected/rol residente): la función operativa
//   rechaza la entidad `access` con 'Entidad de auditoria no autorizada'; los
//   tests exigen el rechazo por acción/rol que solo existe tras extender la
//   allowlist.
// Controles que ya pasan en rojo y deben seguir verdes (regresión):
// - Mutación directa de events como emisor operativo con actor forjado.
// - INSERT directo de la app en events.
//
// Fixtures: mismo patrón documentado de T-44/T-05 (visitas por INSERT directo
// de admin, pases con el guard de emisión suspendido solo dentro de la tx de
// setup y access_events sembrados por admin, que tiene BYPASSRLS en este
// cluster; las columnas se derivan del pase/visita dueños, no se inventan).

const OPERATIONAL_AUDIT_WRITER = 'ediflow_operational_audit_writer';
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
  otherOrgPerson: randomUUID(),
  otherOrgAccount: randomUUID(),
  otherOrgAuth: randomUUID(),
  membership: randomUUID(),
  // Entrada abierta compartida por los casos SQL/RLS (allowlist, ámbito,
  // mutación sin policy e INSERT directo de la app).
  sharedVisit: randomUUID(),
  sharedPass: randomUUID(),
  sharedEntry: randomUUID(),
};

type RlsIdentity = Pick<
  AuthenticatedUser,
  'authUserId' | 'orgId' | 'roles'
>;

const porterA: RlsIdentity = {
  authUserId: ids.porterAAuth,
  orgId: ids.org,
  roles: ['porter'],
};

const resident: RlsIdentity = {
  authUserId: ids.residentAuth,
  orgId: ids.org,
  roles: ['resident'],
};

function claimsJson(identity: RlsIdentity): string {
  return JSON.stringify({
    sub: identity.authUserId,
    role: 'authenticated',
    org_id: identity.orgId,
    app_roles: identity.roles,
  });
}

function windowIso(): { from: string; to: string } {
  const now = Date.now();
  return {
    from: new Date(now - HOUR_MS).toISOString(),
    to: new Date(now + 2 * HOUR_MS).toISOString(),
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

describe('T-45 · R-ACC-11/R-ACC-12 · auditoría operativa access', () => {
  let db: DisposableDatabase | undefined;
  let admin: Client;
  let app: PrismaClient;
  let rls: RlsContextService;
  const audit = new AuditService();

  beforeAll(async () => {
    db = await createDisposableDatabase({ prefix: 'ediflow_t45' });
    admin = db.admin;

    app = new PrismaClient({
      adapter: new PrismaPg({ connectionString: db.appConnectionString }),
    });
    await app.$connect();
    rls = new RlsContextService(app);

    await seedBaseFixtures();
  }, 180_000);

  afterAll(async () => {
    await app?.$disconnect().catch(() => undefined);
    await dropDisposableDatabase(db);
  });

  // Seam de rojo T-45: ver la cabecera del archivo. La app emite SIEMPRE con
  // payload vacío; el scope y el payload los deriva el emisor desde las
  // relaciones (plan §11.3).
  function accessInput(options: {
    entityId: string;
    action: 'checked_in' | 'checked_out';
    buildingId?: string;
    unitId?: string;
    actorPersonId?: string;
  }): EmitOperationalAuditEventInput {
    return {
      orgId: ids.org,
      buildingId: options.buildingId ?? ids.building,
      unitId: options.unitId ?? ids.unit,
      actorKind: ActorKind.USER,
      actorPersonId: options.actorPersonId ?? ids.porterAPerson,
      entityType: 'access',
      entityId: options.entityId,
      action: options.action,
      payload: {},
    };
  }

  async function seedBaseFixtures(): Promise<void> {
    await admin.query(
      `INSERT INTO public.organizations (id, name) VALUES
       ($1, $2), ($3, $4)`,
      [ids.org, `T-45 ${ids.org}`, ids.otherOrg, `T-45 other ${ids.otherOrg}`],
    );
    await admin.query(
      `INSERT INTO public.roles (code, name, is_active) VALUES
       ('admin', 'Admin T-45', true),
       ('porter', 'Porter T-45', true),
       ('resident', 'Resident T-45', true)`,
    );
    await admin.query(
      `INSERT INTO public.buildings
       (id, org_id, name, address, is_active) VALUES
       ($1, $3, 'Edificio T-45', 'Fixture', true),
       ($2, $4, 'Edificio otra org T-45', 'Fixture', true)`,
      [ids.building, ids.otherOrgBuilding, ids.org, ids.otherOrg],
    );
    await admin.query(
      `INSERT INTO public.units
       (id, org_id, building_id, code, is_active) VALUES
       ($1, $3, $5, 'T45-A', true),
       ($2, $4, $6, 'T45-B', true)`,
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
       ($1, $4, 'Residente T-45', true),
       ($2, $4, 'Porter A T-45', true),
       ($3, $5, 'Porter otra org T-45', true)`,
      [
        ids.residentPerson,
        ids.porterAPerson,
        ids.otherOrgPerson,
        ids.org,
        ids.otherOrg,
      ],
    );
    await admin.query(
      `INSERT INTO public.accounts
       (id, org_id, person_id, auth_user_id, is_active, updated_at) VALUES
       ($1, $2, $3, $4, true, now()),
       ($5, $2, $6, $7, true, now()),
       ($8, $9, $10, $11, true, now())`,
      [
        ids.residentAccount,
        ids.org,
        ids.residentPerson,
        ids.residentAuth,
        ids.porterAAccount,
        ids.porterAPerson,
        ids.porterAAuth,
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
       ($4, $5, 'porter')`,
      [
        ids.org,
        ids.residentAccount,
        ids.porterAAccount,
        ids.otherOrg,
        ids.otherOrgAccount,
      ],
    );
    await admin.query(
      `INSERT INTO public.staff
       (id, org_id, building_id, person_id, position, is_active) VALUES
       ($1, $2, $3, $4, 'Portería', true)`,
      [ids.porterAStaff, ids.org, ids.building, ids.porterAPerson],
    );
    await admin.query(
      `INSERT INTO public.shifts
       (id, org_id, building_id, staff_id, starts_at, ends_at) VALUES
       ($1, $2, $3, $4, now() - interval '1 hour', now() + interval '2 hours')`,
      [ids.porterAShift, ids.org, ids.building, ids.porterAStaff],
    );
    await admin.query(
      `INSERT INTO public.unit_memberships
       (id, org_id, building_id, unit_id, person_id, role, valid_from, valid_to)
       VALUES ($1, $2, $3, $4, $5, 'tenant', current_date - 1, NULL)`,
      [ids.membership, ids.org, ids.building, ids.unit, ids.residentPerson],
    );

    // Entrada abierta compartida (visita en_curso + pase consumido + fila 'in').
    await seedVisit(ids.sharedVisit, { status: 'en_curso' });
    await seedPass(ids.sharedPass, ids.sharedVisit, {
      status: 'usado',
      usedAt: new Date(Date.now() - 30 * 60_000),
      usedByStaffId: ids.porterAStaff,
    });
    await seedEntry(ids.sharedEntry, ids.sharedPass, {
      staffId: ids.porterAStaff,
      occurredAt: new Date(Date.now() - 30 * 60_000),
    });
  }

  async function seedVisit(
    id: string,
    options: { status?: string } = {},
  ): Promise<void> {
    const window = windowIso();
    await admin.query(
      `INSERT INTO public.visits
       (id, org_id, building_id, unit_id, authorized_by_person_id,
        visitor_name, reason, valid_from, valid_to, status)
       VALUES ($1, $2, $3, $4, $5, 'Visitante T-45', 'Fixture T-45',
               $6::timestamptz, $7::timestamptz, $8::visit_status)`,
      [
        id,
        ids.org,
        ids.building,
        ids.unit,
        ids.residentPerson,
        window.from,
        window.to,
        options.status ?? 'programada',
      ],
    );
  }

  // Setup privilegiado documentado (decisión Kevin 2026-12-21, T-05): el guard
  // de emisión es default deny también para postgres. El DISABLE solo vive
  // dentro de la transacción de setup.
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
          `t45-token-${id}`,
          `t45-nonce-${id}`,
          `t45-manual-${id}`,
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
  // la fila histórica derivando org/building/unit del pase dueño.
  async function seedEntry(
    id: string,
    passId: string,
    options: { staffId: string; occurredAt: Date },
  ): Promise<void> {
    await admin.query(
      `INSERT INTO public.access_events
       (id, org_id, building_id, unit_id, pass_id, staff_id, direction,
        occurred_at, closed_at)
       SELECT $1, q.org_id, q.building_id, q.unit_id, q.id, $2,
              'in'::access_direction, $3::timestamptz, NULL
       FROM public.qr_passes q WHERE q.id = $4`,
      [id, options.staffId, options.occurredAt, passId],
    );
  }

  async function callRegister(
    tx: Prisma.TransactionClient,
    passId: string,
  ): Promise<RegisterRow> {
    const rows = await tx.$queryRaw<RegisterRow[]>`
      SELECT * FROM ediflow_private.register_access_entry(${passId}::uuid)
    `;
    const row = rows[0];
    if (!row) {
      throw new Error('register_access_entry no devolvió fila de resultado');
    }
    return row;
  }

  async function callClose(
    tx: Prisma.TransactionClient,
    entryId: string,
  ): Promise<CloseRow> {
    const rows = await tx.$queryRaw<CloseRow[]>`
      SELECT * FROM ediflow_private.close_access_entry(${entryId}::uuid)
    `;
    const row = rows[0];
    if (!row) {
      throw new Error('close_access_entry no devolvió fila de resultado');
    }
    return row;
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

  async function visitStatus(id: string): Promise<string | null> {
    const result = await admin.query<{ status: string }>(
      'SELECT status::text AS status FROM public.visits WHERE id = $1',
      [id],
    );
    return result.rows[0]?.status ?? null;
  }

  async function eventsOfEntity(entityId: string): Promise<unknown[]> {
    const result = await admin.query(
      'SELECT id FROM public.events WHERE entity_id = $1',
      [entityId],
    );
    return result.rows;
  }

  function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  // Ejerce el rol emisor operativo directamente (SET LOCAL ROLE lo asume el
  // usuario de migración, único autorizado). Solo para la prueba de policy;
  // el camino productivo se ejercita como app sobre el servicio.
  async function asOperationalAuditWriter<T>(
    identity: RlsIdentity,
    fn: (client: Client) => Promise<T>,
  ): Promise<T> {
    await admin.query('BEGIN');
    try {
      await admin.query(
        `SELECT pg_catalog.set_config('request.jwt.claims', $1, true)`,
        [claimsJson(identity)],
      );
      await admin.query(`SET LOCAL ROLE ${OPERATIONAL_AUDIT_WRITER}`);
      const result = await fn(admin);
      await admin.query('COMMIT');
      return result;
    } catch (error) {
      await admin.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  // -----------------------------------------------
  // R-ACC-11 · checked_in
  // -----------------------------------------------

  it('R-ACC-11 · portería emite access: checked_in por el servicio real con entityId de la entrada, scope, actor y payload derivado con app vacía, sin relectura', async () => {
    const visitId = randomUUID();
    const passId = randomUUID();
    await seedVisit(visitId, { status: 'programada' });
    await seedPass(passId, visitId, {
      status: 'usado',
      usedAt: new Date(Date.now() - 30 * 60_000),
      usedByStaffId: ids.porterAStaff,
    });

    const { receipt, entryId } = await rls.run(porterA, async (tx) => {
      const row = await callRegister(tx, passId);
      if (row.result !== 'registered' || !row.entry_id) {
        throw new Error(
          `Fixture T-45: register_access_entry devolvió ${row.result}/${row.reason}`,
        );
      }

      const eventReceipt = await audit.emit(
        tx,
        accessInput({ entityId: row.entry_id, action: 'checked_in' }),
      );

      // Sin relectura: la app no puede leer events con rol portería.
      const visible = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM public.events WHERE id = ${eventReceipt.id}::uuid
      `;
      expect(visible).toEqual([]);

      return { receipt: eventReceipt, entryId: row.entry_id };
    });

    expect(Object.keys(receipt).sort()).toEqual(['id']);

    const event = await storedEvent(receipt.id);
    expect(event).toMatchObject({
      org_id: ids.org,
      building_id: ids.building,
      unit_id: ids.unit,
      actor_person_id: ids.porterAPerson,
      actor_kind: 'user',
      entity_type: 'access',
      entity_id: entryId,
      action: 'checked_in',
    });
    // Payload derivado por el emisor con la app vacía (plan §11.3).
    expect(event?.payload).toEqual({
      visitId,
      passId,
      visitorName: 'Visitante T-45',
    });

    // La entrada real quedó persistida (lectura de vuelta tras el COMMIT).
    const entry = await accessEventRow(entryId);
    expect(entry).toMatchObject({
      pass_id: passId,
      staff_id: ids.porterAStaff,
      direction: 'in',
      closed_at: null,
    });
  });

  // -----------------------------------------------
  // R-ACC-12 · checked_out
  // -----------------------------------------------

  it('R-ACC-12 · portería emite access: checked_out por el servicio real con entityId de la salida y payload derivado {entryId, visitId, passId}, sin relectura', async () => {
    const visitId = randomUUID();
    const passId = randomUUID();
    await seedVisit(visitId, { status: 'programada' });
    await seedPass(passId, visitId, {
      status: 'usado',
      usedAt: new Date(Date.now() - 30 * 60_000),
      usedByStaffId: ids.porterAStaff,
    });

    // Check-in real en su propia tx (T-44): entrada abierta y visita en_curso.
    const entryId = await rls.run(porterA, async (tx) => {
      const row = await callRegister(tx, passId);
      if (row.result !== 'registered' || !row.entry_id) {
        throw new Error(
          `Fixture T-45: register_access_entry devolvió ${row.result}/${row.reason}`,
        );
      }
      return row.entry_id;
    });

    const { receipt, exitId } = await rls.run(porterA, async (tx) => {
      const row = await callClose(tx, entryId);
      if (row.result !== 'closed' || !row.exit_id) {
        throw new Error(
          `Fixture T-45: close_access_entry devolvió ${row.result}/${row.reason}`,
        );
      }

      const eventReceipt = await audit.emit(
        tx,
        accessInput({ entityId: row.exit_id, action: 'checked_out' }),
      );

      const visible = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM public.events WHERE id = ${eventReceipt.id}::uuid
      `;
      expect(visible).toEqual([]);

      return { receipt: eventReceipt, exitId: row.exit_id };
    });

    expect(Object.keys(receipt).sort()).toEqual(['id']);

    const event = await storedEvent(receipt.id);
    expect(event).toMatchObject({
      org_id: ids.org,
      building_id: ids.building,
      unit_id: ids.unit,
      actor_person_id: ids.porterAPerson,
      actor_kind: 'user',
      entity_type: 'access',
      entity_id: exitId,
      action: 'checked_out',
    });
    expect(event?.payload).toEqual({ entryId, visitId, passId });

    // El cierre real quedó persistido: fila out con el staff actual.
    const exit = await accessEventRow(exitId);
    expect(exit).toMatchObject({
      pass_id: passId,
      staff_id: ids.porterAStaff,
      direction: 'out',
      closed_at: null,
    });
    expect(await visitStatus(visitId)).toBe('finalizada');
  });

  // -----------------------------------------------
  // Atomicidad (R-ACC-09 / R-ACC-11)
  // -----------------------------------------------

  it('R-ACC-09 · revierte la entrada y la transición de la visita si falla la emisión del evento en la misma tx', async () => {
    const visitId = randomUUID();
    const passId = randomUUID();
    await seedVisit(visitId, { status: 'programada' });
    await seedPass(passId, visitId, {
      status: 'usado',
      usedAt: new Date(Date.now() - 30 * 60_000),
      usedByStaffId: ids.porterAStaff,
    });

    let entryId: string | undefined;
    let failure: unknown;

    try {
      await rls.run(porterA, async (tx) => {
        const row = await callRegister(tx, passId);
        if (row.result !== 'registered' || !row.entry_id) {
          throw new Error(
            `Fixture T-45: register_access_entry devolvió ${row.result}/${row.reason}`,
          );
        }
        entryId = row.entry_id;

        // Emisión sobre un entityId que no existe como access_event: el
        // emisor operativo debe rechazar con su mensaje de recurso no
        // autorizado y la tx completa debe revertir.
        await audit.emit(
          tx,
          accessInput({ entityId: randomUUID(), action: 'checked_in' }),
        );
      });
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeDefined();
    expect(errorMessage(failure)).toContain(
      'Recurso o ambito de auditoria no autorizado',
    );

    // Rollback total: ni entrada, ni transición, ni evento.
    expect(await accessEventsOfPass(passId)).toHaveLength(0);
    expect(await visitStatus(visitId)).toBe('programada');
    if (!entryId) {
      throw new Error('La entrada registrada debe haber tenido id');
    }
    expect(await eventsOfEntity(entryId)).toEqual([]);
  });

  it('R-ACC-11 · checked_in con un ámbito que no coincide con la entrada se rechaza sin persistir evento', async () => {
    let failure: unknown;

    try {
      await rls.run(porterA, async (tx) => {
        await audit.emit(
          tx,
          accessInput({
            entityId: ids.sharedEntry,
            action: 'checked_in',
            buildingId: ids.otherOrgBuilding,
          }),
        );
      });
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeDefined();
    expect(errorMessage(failure)).toContain(
      'Recurso o ambito de auditoria no autorizado',
    );
    expect(await eventsOfEntity(ids.sharedEntry)).toEqual([]);
  });

  // -----------------------------------------------
  // Allowlists SQL de entidad/acción/rol
  // -----------------------------------------------

  it('SQL · el emisor operativo rechaza access: rejected (nunca existe, spec §7-9)', async () => {
    await expect(
      rls.run(porterA, async (tx) => {
        await tx.$queryRaw`
          SELECT ediflow_private.emit_operational_event(
            ${ids.org}::uuid, ${ids.building}::uuid, ${ids.unit}::uuid,
            ${ids.porterAPerson}::uuid, 'access'::text,
            ${ids.sharedEntry}::uuid, 'rejected'::text, '{}'::jsonb,
            NULL::uuid, NULL::uuid
          )
        `;
      }),
    ).rejects.toThrow('Accion de auditoria no autorizada');

    const rejected = await admin.query(
      `SELECT id FROM public.events
       WHERE entity_type = 'access' AND action = 'rejected'`,
    );
    expect(rejected.rows).toEqual([]);
  });

  it('SQL · el emisor operativo rechaza access: checked_in para un rol que no es portería (allowlist de rol)', async () => {
    await expect(
      rls.run(resident, async (tx) => {
        await tx.$queryRaw`
          SELECT ediflow_private.emit_operational_event(
            ${ids.org}::uuid, ${ids.building}::uuid, ${ids.unit}::uuid,
            ${ids.residentPerson}::uuid, 'access'::text,
            ${ids.sharedEntry}::uuid, 'checked_in'::text, '{}'::jsonb,
            NULL::uuid, NULL::uuid
          )
        `;
      }),
    ).rejects.toThrow('Actor de auditoria no autorizado');

    expect(await eventsOfEntity(ids.sharedEntry)).toEqual([]);
  });

  // -----------------------------------------------
  // Controles de regresión (ya pasan en rojo; deben seguir verdes)
  // -----------------------------------------------

  it('Control · una mutación directa de events como emisor operativo con actor forjado se rechaza por la policy', async () => {
    const directId = randomUUID();

    await expect(
      asOperationalAuditWriter(porterA, async (client) => {
        await client.query(
          `INSERT INTO public.events
           (id, org_id, building_id, unit_id, actor_person_id, actor_kind,
            entity_type, entity_id, action, payload)
           VALUES ($1, $2, $3, $4, $5, 'user', 'access', $6, 'checked_in',
                   '{}'::jsonb)`,
          [
            directId,
            ids.org,
            ids.building,
            ids.unit,
            // Actor forjado: la policy exige que coincida con la persona de
            // current_account() (aquí porterA), no con un parámetro libre.
            ids.residentPerson,
            ids.sharedEntry,
          ],
        );
      }),
    ).rejects.toThrow(/row-level security|42501/i);

    expect(await storedEvent(directId)).toBeUndefined();
  });

  it('Control · la app no tiene INSERT directo en events ni para access', async () => {
    const directId = randomUUID();

    await expect(
      rls.run(porterA, async (tx) => {
        await tx.$executeRaw`
          INSERT INTO public.events
          (id, org_id, building_id, unit_id, actor_person_id, actor_kind,
           entity_type, entity_id, action, payload)
          VALUES (
            ${directId}::uuid, ${ids.org}::uuid, ${ids.building}::uuid,
            ${ids.unit}::uuid, ${ids.porterAPerson}::uuid, 'user',
            'access', ${ids.sharedEntry}::uuid, 'checked_in', '{}'::jsonb
          )
        `;
      }),
    ).rejects.toThrow(/permission denied|42501/i);

    expect(await storedEvent(directId)).toBeUndefined();
  });
});

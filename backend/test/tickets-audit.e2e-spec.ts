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

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface StoredEvent {
  id: string;
  org_id: string;
  building_id: string;
  unit_id: string | null;
  actor_person_id: string;
  actor_kind: string;
  entity_type: string;
  entity_id: string;
  action: string;
  payload: Record<string, unknown>;
}

interface AdminTicketFixture {
  orgId: string;
  buildingId: string;
  unitId: string | null;
  personId: string;
  accountId: string;
  authUserId: string;
  ticketId: string;
  createdAt: string;
  updatedAt: string;
  slaDueAt: string;
}

async function seedAdminTicketFixture(
  admin: Client,
  fixture: AdminTicketFixture,
): Promise<void> {
  await seedFixture(admin, async (seed) => {
    await seed.org(fixture.orgId, `T-03 audit ${fixture.orgId}`);
    await seed.role('admin', 'Admin T-03', true);
    await seed.building(
      fixture.buildingId,
      fixture.orgId,
      'Edificio T-03 audit',
      'Fixture real',
      true,
    );
    if (fixture.unitId !== null) {
      await seed.unit(
        fixture.unitId,
        fixture.orgId,
        fixture.buildingId,
        'T03-A',
        true,
      );
    }
    await seed.person(fixture.personId, fixture.orgId, 'Admin T-03', true);
    await seed.account(
      fixture.accountId,
      fixture.orgId,
      fixture.personId,
      fixture.authUserId,
    );
    await seed.accountRole(fixture.orgId, fixture.accountId, 'admin');
    await seed.ticket({
      id: fixture.ticketId,
      orgId: fixture.orgId,
      buildingId: fixture.buildingId,
      unitId: fixture.unitId,
      createdByPersonId: fixture.personId,
      type: 'incidente',
      priority: 'alta',
      status: 'abierto',
      title: 'Ticket auditoría T-03',
      description: 'Fixture real para emisión operativa',
      createdAt: fixture.createdAt,
      updatedAt: fixture.updatedAt,
      slaDueAt: fixture.slaDueAt,
      resolvedAt: null,
      assignedToPersonId: null,
    });
  });
}

interface ValidResidentMembership {
  unitId: string;
  validFrom: string;
  validTo: string | null;
}

type ResidentMembershipFixture =
  | ({ kind: 'vigente'; id: string } & ValidResidentMembership)
  | { kind: 'ausente' };

interface ResidentTicketFixture extends AdminTicketFixture {
  membership: ResidentMembershipFixture;
  ticketAuthorPersonId?: string;
}

interface ResidentScenarioBase {
  label: string;
  membership: ValidResidentMembership | null;
  buildingAccess: boolean;
  ticketAuthorPersonId?: string;
}

type ResidentScenario = ResidentScenarioBase &
  (
    | { ticketUnitId: string; unitAccess: boolean }
    | { ticketUnitId: null; unitAccess: null }
  );

function createResidentTicketFixture(
  scenario: ResidentScenario,
): ResidentTicketFixture {
  return {
    orgId: randomUUID(),
    buildingId: randomUUID(),
    unitId: scenario.ticketUnitId,
    personId: randomUUID(),
    ticketAuthorPersonId: scenario.ticketAuthorPersonId,
    accountId: randomUUID(),
    authUserId: randomUUID(),
    ticketId: randomUUID(),
    createdAt: '2099-01-02T03:04:05.678Z',
    updatedAt: '2099-01-02T03:04:05.678Z',
    slaDueAt: '2099-01-03T03:04:05.678Z',
    membership:
      scenario.membership === null
        ? { kind: 'ausente' }
        : {
            kind: 'vigente',
            id: randomUUID(),
            ...scenario.membership,
          },
  };
}

async function seedResidentTicketFixture(
  admin: Client,
  fixture: ResidentTicketFixture,
): Promise<void> {
  const membership = fixture.membership;
  const ticketAuthorPersonId =
    fixture.ticketAuthorPersonId ?? fixture.personId;
  await seedFixture(admin, async (seed) => {
    await seed.org(fixture.orgId, `T-03 resident audit ${fixture.orgId}`);
    await seed.role('resident', 'Resident T-03 audit', true);
    await seed.building(
      fixture.buildingId,
      fixture.orgId,
      'Edificio T-03 resident audit',
      'Fixture real',
      true,
    );
    if (fixture.unitId !== null) {
      await seed.unit(
        fixture.unitId,
        fixture.orgId,
        fixture.buildingId,
        'T03-A',
        true,
      );
    }
    if (
      membership.kind === 'vigente' &&
      membership.unitId !== fixture.unitId
    ) {
      await seed.unit(
        membership.unitId,
        fixture.orgId,
        fixture.buildingId,
        'T03-M',
        true,
      );
    }
    await seed.person(
      fixture.personId,
      fixture.orgId,
      'Resident T-03 audit',
      true,
    );
    if (ticketAuthorPersonId !== fixture.personId) {
      await seed.person(
        ticketAuthorPersonId,
        fixture.orgId,
        'Otra persona autora T-03',
        true,
      );
    }
    await seed.account(
      fixture.accountId,
      fixture.orgId,
      fixture.personId,
      fixture.authUserId,
    );
    await seed.accountRole(fixture.orgId, fixture.accountId, 'resident');
    if (membership.kind === 'vigente') {
      await seed.membership(
        membership.id,
        fixture.orgId,
        fixture.buildingId,
        membership.unitId,
        fixture.personId,
        'tenant',
        membership.validFrom,
        membership.validTo,
      );
    }
    await seed.ticket({
      id: fixture.ticketId,
      orgId: fixture.orgId,
      buildingId: fixture.buildingId,
      unitId: fixture.unitId,
      createdByPersonId: ticketAuthorPersonId,
      type: 'incidente',
      priority: 'alta',
      status: 'abierto',
      title: 'Ticket auditoría resident T-03',
      description: 'Fixture real para emisión operativa resident',
      createdAt: fixture.createdAt,
      updatedAt: fixture.updatedAt,
      slaDueAt: fixture.slaDueAt,
      resolvedAt: null,
      assignedToPersonId: null,
    });
  });
}

async function expectEdiflowAppConnection(app: Client): Promise<void> {
  const connection = await app.query<{
    current_user: string;
    session_user: string;
    rls: boolean;
  }>(`
    SELECT current_user, session_user,
           pg_catalog.row_security_active('public.tickets'::regclass) AS rls
  `);
  expect(connection.rows).toEqual([
    {
      current_user: 'ediflow_app',
      session_user: 'ediflow_app',
      rls: true,
    },
  ]);
}

async function inResidentTransaction<T>(
  app: Client,
  fixture: ResidentTicketFixture,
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
          app_roles: ['resident'],
        }),
      ],
    );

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
        account_id: fixture.accountId,
        person_id: fixture.personId,
        org_id: fixture.orgId,
        app_roles: ['resident'],
      },
    ]);
    return run();
  });
}

async function expectResidentAccess(
  app: Client,
  fixture: ResidentTicketFixture,
  scenario: ResidentScenario,
): Promise<void> {
  const building = await app.query<{ allowed: boolean }>(
    `SELECT ediflow_private.can_access_building(
       $1::uuid, $2::uuid, 'resident'
     ) AS allowed`,
    [fixture.orgId, fixture.buildingId],
  );
  expect(building.rows).toEqual([{ allowed: scenario.buildingAccess }]);

  if (scenario.ticketUnitId !== null) {
    const unit = await app.query<{ allowed: boolean }>(
      `SELECT ediflow_private.can_access_unit(
         $1::uuid, $2::uuid, $3::uuid, 'resident'
       ) AS allowed`,
      [fixture.orgId, fixture.buildingId, scenario.ticketUnitId],
    );
    expect(unit.rows).toEqual([{ allowed: scenario.unitAccess }]);
  }
}

async function emitResidentCreated(
  app: Client,
  fixture: ResidentTicketFixture,
): Promise<string> {
  const emitted = await app.query<{ id: string }>(
    `SELECT ediflow_private.emit_operational_event(
       $1::uuid, $2::uuid, $3::uuid, $4::uuid,
       'ticket'::text, $5::uuid, 'created'::text,
       '{}'::jsonb, NULL::uuid, NULL::uuid
     ) AS id`,
    [
      fixture.orgId,
      fixture.buildingId,
      fixture.unitId,
      fixture.personId,
      fixture.ticketId,
    ],
  );
  expect(emitted.rows).toHaveLength(1);
  const id = emitted.rows[0]?.id;
  if (!id) {
    throw new Error('emit_operational_event no devolvió un id');
  }
  expect(id).toMatch(UUID_PATTERN);
  return id;
}

const PORTER_VALID_SHIFT = {
  startsAt: '2020-01-01T00:00:00Z',
  endsAt: '2999-01-01T00:00:00Z',
};

const PORTER_EXPIRED_SHIFT = {
  startsAt: '2000-01-01T00:00:00Z',
  endsAt: '2001-01-01T00:00:00Z',
};

interface PorterShiftTimes {
  startsAt: string;
  endsAt: string;
}

type PorterShiftScenario =
  | ({ kind: 'destino' } & PorterShiftTimes)
  | ({ kind: 'otro'; buildingId: string } & PorterShiftTimes);

interface PorterShiftFixture extends PorterShiftTimes {
  buildingId: string;
}

interface PorterTicketFixture extends AdminTicketFixture {
  staffId: string;
  shiftId: string;
  shift: PorterShiftFixture | null;
  ticketAuthorPersonId?: string;
}

interface PorterScenarioBase {
  label: string;
  shift: PorterShiftScenario | null;
  buildingAccess: boolean;
  ticketAuthorPersonId?: string;
}

type PorterScenario = PorterScenarioBase &
  (
    | { ticketUnitId: string; unitAccess: boolean }
    | { ticketUnitId: null; unitAccess: null }
  );

function createPorterTicketFixture(
  scenario: PorterScenario,
): PorterTicketFixture {
  const buildingId = randomUUID();
  const shiftScenario = scenario.shift;
  const shift: PorterShiftFixture | null =
    shiftScenario === null
      ? null
      : {
          buildingId:
            shiftScenario.kind === 'destino'
              ? buildingId
              : shiftScenario.buildingId,
          startsAt: shiftScenario.startsAt,
          endsAt: shiftScenario.endsAt,
        };
  return {
    orgId: randomUUID(),
    buildingId,
    unitId: scenario.ticketUnitId,
    personId: randomUUID(),
    ticketAuthorPersonId: scenario.ticketAuthorPersonId,
    accountId: randomUUID(),
    authUserId: randomUUID(),
    ticketId: randomUUID(),
    staffId: randomUUID(),
    shiftId: randomUUID(),
    shift,
    createdAt: '2099-01-02T03:04:05.678Z',
    updatedAt: '2099-01-02T03:04:05.678Z',
    slaDueAt: '2099-01-03T03:04:05.678Z',
  };
}

async function seedPorterTicketFixture(
  admin: Client,
  fixture: PorterTicketFixture,
): Promise<void> {
  const shift = fixture.shift;
  const staffBuildingId = shift?.buildingId ?? fixture.buildingId;
  const ticketAuthorPersonId =
    fixture.ticketAuthorPersonId ?? fixture.personId;
  await seedFixture(admin, async (seed) => {
    await seed.org(fixture.orgId, `T-03 porter audit ${fixture.orgId}`);
    await seed.role('porter', 'Porter T-03 audit', true);
    await seed.building(
      fixture.buildingId,
      fixture.orgId,
      'Edificio T-03 porter audit',
      'Fixture real',
      true,
    );
    if (staffBuildingId !== fixture.buildingId) {
      await seed.building(
        staffBuildingId,
        fixture.orgId,
        'Otro edificio T-03 porter audit',
        'Fixture real',
        true,
      );
    }
    if (fixture.unitId !== null) {
      await seed.unit(
        fixture.unitId,
        fixture.orgId,
        fixture.buildingId,
        'T03-P',
        true,
      );
    }
    await seed.person(
      fixture.personId,
      fixture.orgId,
      'Porter T-03 audit',
      true,
    );
    if (ticketAuthorPersonId !== fixture.personId) {
      await seed.person(
        ticketAuthorPersonId,
        fixture.orgId,
        'Otra persona autora porter T-03',
        true,
      );
    }
    await seed.account(
      fixture.accountId,
      fixture.orgId,
      fixture.personId,
      fixture.authUserId,
    );
    await seed.accountRole(fixture.orgId, fixture.accountId, 'porter');
    await seed.staff(
      fixture.staffId,
      fixture.orgId,
      staffBuildingId,
      fixture.personId,
      'Portero',
      true,
    );
    if (shift !== null) {
      await seed.shift(
        fixture.shiftId,
        fixture.orgId,
        shift.buildingId,
        fixture.staffId,
        shift.startsAt,
        shift.endsAt,
      );
    }
    await seed.ticket({
      id: fixture.ticketId,
      orgId: fixture.orgId,
      buildingId: fixture.buildingId,
      unitId: fixture.unitId,
      createdByPersonId: ticketAuthorPersonId,
      type: 'incidente',
      priority: 'alta',
      status: 'abierto',
      title: 'Ticket auditoría porter T-03',
      description: 'Fixture real para emisión operativa porter',
      createdAt: fixture.createdAt,
      updatedAt: fixture.updatedAt,
      slaDueAt: fixture.slaDueAt,
      resolvedAt: null,
      assignedToPersonId: null,
    });
  });
}

async function expectPorterTicketScope(
  admin: Client,
  fixture: PorterTicketFixture,
  expectedAuthorId: string,
): Promise<void> {
  const ticket = await admin.query<{
    org_id: string;
    building_id: string;
    unit_id: string | null;
    created_by_person_id: string;
  }>(
    `SELECT org_id::text, building_id::text, unit_id::text,
            created_by_person_id::text
     FROM public.tickets
     WHERE id = $1`,
    [fixture.ticketId],
  );
  expect(ticket.rows).toEqual([
    {
      org_id: fixture.orgId,
      building_id: fixture.buildingId,
      unit_id: fixture.unitId,
      created_by_person_id: expectedAuthorId,
    },
  ]);
}

async function inPorterTransaction<T>(
  app: Client,
  fixture: PorterTicketFixture,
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
          app_roles: ['porter'],
        }),
      ],
    );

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
        account_id: fixture.accountId,
        person_id: fixture.personId,
        org_id: fixture.orgId,
        app_roles: ['porter'],
      },
    ]);
    return run();
  });
}

async function expectPorterAccess(
  app: Client,
  fixture: PorterTicketFixture,
  scenario: PorterScenario,
): Promise<void> {
  const building = await app.query<{ allowed: boolean }>(
    `SELECT ediflow_private.can_access_building(
       $1::uuid, $2::uuid, 'porter'
     ) AS allowed`,
    [fixture.orgId, fixture.buildingId],
  );
  expect(building.rows).toEqual([{ allowed: scenario.buildingAccess }]);

  if (scenario.ticketUnitId !== null) {
    const unit = await app.query<{ allowed: boolean }>(
      `SELECT ediflow_private.can_access_unit(
         $1::uuid, $2::uuid, $3::uuid, 'porter'
       ) AS allowed`,
      [fixture.orgId, fixture.buildingId, scenario.ticketUnitId],
    );
    expect(unit.rows).toEqual([{ allowed: scenario.unitAccess }]);
  }

  if (
    fixture.shift !== null &&
    fixture.shift.buildingId !== fixture.buildingId
  ) {
    const otherBuilding = await app.query<{ allowed: boolean }>(
      `SELECT ediflow_private.can_access_building(
         $1::uuid, $2::uuid, 'porter'
       ) AS allowed`,
      [fixture.orgId, fixture.shift.buildingId],
    );
    expect(otherBuilding.rows).toEqual([{ allowed: true }]);
  }
}

async function emitPorterCreated(
  app: Client,
  fixture: PorterTicketFixture,
): Promise<string> {
  const emitted = await app.query<{ id: string }>(
    `SELECT ediflow_private.emit_operational_event(
       $1::uuid, $2::uuid, $3::uuid, $4::uuid,
       'ticket'::text, $5::uuid, 'created'::text,
       '{}'::jsonb, NULL::uuid, NULL::uuid
     ) AS id`,
    [
      fixture.orgId,
      fixture.buildingId,
      fixture.unitId,
      fixture.personId,
      fixture.ticketId,
    ],
  );
  expect(emitted.rows).toHaveLength(1);
  const id = emitted.rows[0]?.id;
  if (!id) {
    throw new Error('emit_operational_event no devolvió un id');
  }
  expect(id).toMatch(UUID_PATTERN);
  return id;
}

type AssignedActorRole = 'admin' | 'resident' | 'porter';

type AssignedPayloadMode =
  | 'real'
  | 'realWithSentinel'
  | 'other'
  | 'missing'
  | 'malformed';

interface AssignedTicketFixture extends AdminTicketFixture {
  actorRole: AssignedActorRole;
  payloadMode: AssignedPayloadMode;
  rowAssigned: boolean;
  responsiblePersonId: string;
  responsibleStaffId: string;
  alternatePersonId: string;
  alternateStaffId: string;
  actorStaffId: string;
  actorShiftId: string;
  membershipId: string;
  membershipUnitId: string | null;
}

interface AssignedScenarioBase {
  label: string;
  actorRole: AssignedActorRole;
  payloadMode: AssignedPayloadMode;
  rowAssigned: boolean;
  buildingAccess: boolean;
  deactivateBuilding?: boolean;
}

type AssignedScenario = AssignedScenarioBase &
  (
    | { ticketUnitId: string; unitAccess: boolean }
    | { ticketUnitId: null; unitAccess: null }
  );

function createAssignedTicketFixture(
  scenario: AssignedScenario,
): AssignedTicketFixture {
  const membershipUnitId =
    scenario.actorRole === 'resident'
      ? scenario.ticketUnitId ?? randomUUID()
      : null;
  return {
    orgId: randomUUID(),
    buildingId: randomUUID(),
    unitId: scenario.ticketUnitId,
    personId: randomUUID(),
    accountId: randomUUID(),
    authUserId: randomUUID(),
    ticketId: randomUUID(),
    actorRole: scenario.actorRole,
    payloadMode: scenario.payloadMode,
    rowAssigned: scenario.rowAssigned,
    responsiblePersonId: randomUUID(),
    responsibleStaffId: randomUUID(),
    alternatePersonId: randomUUID(),
    alternateStaffId: randomUUID(),
    actorStaffId: randomUUID(),
    actorShiftId: randomUUID(),
    membershipId: randomUUID(),
    membershipUnitId,
    createdAt: '2099-01-02T03:04:05.678Z',
    updatedAt: '2099-01-02T03:04:05.678Z',
    slaDueAt: '2099-01-03T03:04:05.678Z',
  };
}

async function seedAssignedTicketFixture(
  admin: Client,
  fixture: AssignedTicketFixture,
): Promise<void> {
  await seedFixture(admin, async (seed) => {
    await seed.org(fixture.orgId, `T-03 assigned ${fixture.orgId}`);
    await seed.role(
      fixture.actorRole,
      `Assigned ${fixture.actorRole} T-03`,
      true,
    );
    await seed.building(
      fixture.buildingId,
      fixture.orgId,
      'Edificio T-03 assigned',
      'Fixture real',
      true,
    );
    if (fixture.unitId !== null) {
      await seed.unit(
        fixture.unitId,
        fixture.orgId,
        fixture.buildingId,
        'T03-ASSIGN',
        true,
      );
    }
    if (
      fixture.membershipUnitId !== null &&
      fixture.membershipUnitId !== fixture.unitId
    ) {
      await seed.unit(
        fixture.membershipUnitId,
        fixture.orgId,
        fixture.buildingId,
        'T03-ASSIGN-M',
        true,
      );
    }
    await seed.person(
      fixture.personId,
      fixture.orgId,
      `Actor ${fixture.actorRole} T-03`,
      true,
    );
    await seed.account(
      fixture.accountId,
      fixture.orgId,
      fixture.personId,
      fixture.authUserId,
    );
    await seed.accountRole(
      fixture.orgId,
      fixture.accountId,
      fixture.actorRole,
    );
    await seed.person(
      fixture.responsiblePersonId,
      fixture.orgId,
      'Responsable assigned T-03',
      true,
    );
    await seed.staff(
      fixture.responsibleStaffId,
      fixture.orgId,
      fixture.buildingId,
      fixture.responsiblePersonId,
      'Tecnico',
      true,
    );
    if (fixture.payloadMode === 'other') {
      await seed.person(
        fixture.alternatePersonId,
        fixture.orgId,
        'Responsable alternativo assigned T-03',
        true,
      );
      await seed.staff(
        fixture.alternateStaffId,
        fixture.orgId,
        fixture.buildingId,
        fixture.alternatePersonId,
        'Tecnico',
        true,
      );
    }
    if (fixture.actorRole === 'porter') {
      await seed.staff(
        fixture.actorStaffId,
        fixture.orgId,
        fixture.buildingId,
        fixture.personId,
        'Portero',
        true,
      );
      await seed.shift(
        fixture.actorShiftId,
        fixture.orgId,
        fixture.buildingId,
        fixture.actorStaffId,
        PORTER_VALID_SHIFT.startsAt,
        PORTER_VALID_SHIFT.endsAt,
      );
    }
    if (fixture.actorRole === 'resident') {
      if (fixture.membershipUnitId === null) {
        throw new Error('Resident assigned requiere unidad de membresía');
      }
      await seed.membership(
        fixture.membershipId,
        fixture.orgId,
        fixture.buildingId,
        fixture.membershipUnitId,
        fixture.personId,
        'tenant',
        '2000-01-01',
        null,
      );
    }
    await seed.ticket({
      id: fixture.ticketId,
      orgId: fixture.orgId,
      buildingId: fixture.buildingId,
      unitId: fixture.unitId,
      createdByPersonId: fixture.personId,
      assignedToPersonId: fixture.rowAssigned
        ? fixture.responsiblePersonId
        : null,
      type: 'incidente',
      priority: 'alta',
      status: 'abierto',
      title: 'Ticket assigned T-03',
      description: 'Fixture real para auditoría de asignación',
      createdAt: fixture.createdAt,
      updatedAt: fixture.updatedAt,
      slaDueAt: fixture.slaDueAt,
      resolvedAt: null,
    });
  });
}

function createAssignedPayload(
  fixture: AssignedTicketFixture,
): Record<string, unknown> {
  switch (fixture.payloadMode) {
    case 'real':
      return { assignedToPersonId: fixture.responsiblePersonId };
    case 'realWithSentinel':
      return {
        assignedToPersonId: fixture.responsiblePersonId,
        ignored: 'no-debe-persistir',
      };
    case 'other':
      return { assignedToPersonId: fixture.alternatePersonId };
    case 'missing':
      return { ignored: 'no-debe-persistir' };
    case 'malformed':
      return { assignedToPersonId: 'not-a-uuid' };
  }
}

async function expectActiveAssignedResponsible(
  admin: Client,
  fixture: AssignedTicketFixture,
  personId: string,
): Promise<void> {
  const responsible = await admin.query<{
    person_active: boolean;
    staff_active: boolean;
    building_id: string;
    position: string;
  }>(
    `SELECT p.is_active AS person_active,
            s.is_active AS staff_active,
            s.building_id::text AS building_id,
            s.position
     FROM public.people p
     INNER JOIN public.staff s
        ON s.person_id = p.id
       AND s.org_id = p.org_id
     WHERE p.id = $1
       AND p.org_id = $2
       AND s.building_id = $3`,
    [personId, fixture.orgId, fixture.buildingId],
  );
  expect(responsible.rows).toEqual([
    {
      person_active: true,
      staff_active: true,
      building_id: fixture.buildingId,
      position: 'Tecnico',
    },
  ]);
}

async function expectAssignedFixture(
  admin: Client,
  fixture: AssignedTicketFixture,
  scenario: AssignedScenario,
  payload: Record<string, unknown>,
): Promise<void> {
  const building = await admin.query<{ is_active: boolean }>(
    'SELECT is_active FROM public.buildings WHERE id = $1',
    [fixture.buildingId],
  );
  expect(building.rows).toEqual([
    { is_active: !scenario.deactivateBuilding },
  ]);

  const ticket = await admin.query<{
    org_id: string;
    building_id: string;
    unit_id: string | null;
    created_by_person_id: string;
    assigned_to_person_id: string | null;
  }>(
    `SELECT org_id::text, building_id::text, unit_id::text,
            created_by_person_id::text, assigned_to_person_id::text
     FROM public.tickets
     WHERE id = $1`,
    [fixture.ticketId],
  );
  expect(ticket.rows).toEqual([
    {
      org_id: fixture.orgId,
      building_id: fixture.buildingId,
      unit_id: fixture.unitId,
      created_by_person_id: fixture.personId,
      assigned_to_person_id: fixture.rowAssigned
        ? fixture.responsiblePersonId
        : null,
    },
  ]);

  await expectActiveAssignedResponsible(
    admin,
    fixture,
    fixture.responsiblePersonId,
  );
  if (fixture.payloadMode === 'other') {
    await expectActiveAssignedResponsible(
      admin,
      fixture,
      fixture.alternatePersonId,
    );
  }

  let expectedPayload: Record<string, unknown>;
  switch (fixture.payloadMode) {
    case 'real':
      expectedPayload = {
        assignedToPersonId: fixture.responsiblePersonId,
      };
      break;
    case 'realWithSentinel':
      expectedPayload = {
        assignedToPersonId: fixture.responsiblePersonId,
        ignored: 'no-debe-persistir',
      };
      break;
    case 'other':
      expectedPayload = {
        assignedToPersonId: fixture.alternatePersonId,
      };
      break;
    case 'missing':
      expectedPayload = { ignored: 'no-debe-persistir' };
      break;
    case 'malformed':
      expectedPayload = { assignedToPersonId: 'not-a-uuid' };
      break;
  }
  expect(payload).toEqual(expectedPayload);
}

async function inAssignedTransaction<T>(
  app: Client,
  fixture: AssignedTicketFixture,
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
          app_roles: [fixture.actorRole],
        }),
      ],
    );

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
        account_id: fixture.accountId,
        person_id: fixture.personId,
        org_id: fixture.orgId,
        app_roles: [fixture.actorRole],
      },
    ]);
    return run();
  });
}

async function expectAssignedAccess(
  app: Client,
  fixture: AssignedTicketFixture,
  scenario: AssignedScenario,
): Promise<void> {
  const building = await app.query<{ allowed: boolean }>(
    `SELECT ediflow_private.can_access_building(
       $1::uuid, $2::uuid, $3::text
     ) AS allowed`,
    [fixture.orgId, fixture.buildingId, fixture.actorRole],
  );
  expect(building.rows).toEqual([{ allowed: scenario.buildingAccess }]);

  if (scenario.ticketUnitId !== null) {
    const unit = await app.query<{ allowed: boolean }>(
      `SELECT ediflow_private.can_access_unit(
         $1::uuid, $2::uuid, $3::uuid, $4::text
       ) AS allowed`,
      [
        fixture.orgId,
        fixture.buildingId,
        scenario.ticketUnitId,
        fixture.actorRole,
      ],
    );
    expect(unit.rows).toEqual([{ allowed: scenario.unitAccess }]);
  }
}

async function emitAssigned(
  app: Client,
  fixture: AssignedTicketFixture,
  payload: Record<string, unknown>,
): Promise<string> {
  const emitted = await app.query<{ id: string }>(
    `SELECT ediflow_private.emit_operational_event(
       $1::uuid, $2::uuid, $3::uuid, $4::uuid,
       'ticket'::text, $5::uuid, 'assigned'::text,
       $6::jsonb, NULL::uuid, NULL::uuid
     ) AS id`,
    [
      fixture.orgId,
      fixture.buildingId,
      fixture.unitId,
      fixture.personId,
      fixture.ticketId,
      JSON.stringify(payload),
    ],
  );
  expect(emitted.rows).toHaveLength(1);
  const id = emitted.rows[0]?.id;
  if (!id) {
    throw new Error('emit_operational_event no devolvió un id');
  }
  expect(id).toMatch(UUID_PATTERN);
  return id;
}

const STATUS_CATALOG: readonly string[] = [
  'abierto',
  'en_curso',
  'resuelto',
];

type TicketStatus = 'abierto' | 'en_curso' | 'resuelto';
type StatusActorRole = 'admin' | 'resident' | 'porter';

type StatusPayloadMode =
  | 'complete'
  | 'completeWithSentinel'
  | 'missingFrom'
  | 'missingTo'
  | 'fromNonString';

interface StatusTicketFixture extends AdminTicketFixture {
  actorRole: StatusActorRole;
  payloadMode: StatusPayloadMode;
  rowStatus: TicketStatus;
  fromStatus: string;
  toStatus: string;
  resolvedAt: string | null;
  coherent: boolean;
  actorStaffId: string;
  actorShiftId: string;
  membershipId: string;
  membershipUnitId: string | null;
}

interface StatusScenarioBase {
  label: string;
  actorRole: StatusActorRole;
  payloadMode: StatusPayloadMode;
  rowStatus: TicketStatus;
  fromStatus: string;
  toStatus: string;
  coherent: boolean;
  buildingAccess: boolean;
  deactivateBuilding?: boolean;
}

type StatusScenario = StatusScenarioBase &
  (
    | { ticketUnitId: string; unitAccess: boolean }
    | { ticketUnitId: null; unitAccess: null }
  );

function createStatusTicketFixture(
  scenario: StatusScenario,
): StatusTicketFixture {
  const createdAt = '2099-01-02T03:04:05.678Z';
  const updatedAt = '2099-01-02T04:05:06.789Z';
  return {
    orgId: randomUUID(),
    buildingId: randomUUID(),
    unitId: scenario.ticketUnitId,
    personId: randomUUID(),
    accountId: randomUUID(),
    authUserId: randomUUID(),
    ticketId: randomUUID(),
    actorRole: scenario.actorRole,
    payloadMode: scenario.payloadMode,
    rowStatus: scenario.rowStatus,
    fromStatus: scenario.fromStatus,
    toStatus: scenario.toStatus,
    resolvedAt: scenario.rowStatus === 'resuelto' ? updatedAt : null,
    coherent: scenario.coherent,
    actorStaffId: randomUUID(),
    actorShiftId: randomUUID(),
    membershipId: randomUUID(),
    membershipUnitId:
      scenario.actorRole === 'resident'
        ? scenario.ticketUnitId ?? randomUUID()
        : null,
    createdAt,
    updatedAt,
    slaDueAt: '2099-01-03T03:04:05.678Z',
  };
}

async function seedStatusTicketFixture(
  admin: Client,
  fixture: StatusTicketFixture,
): Promise<void> {
  await seedFixture(admin, async (seed) => {
    await seed.org(fixture.orgId, `T-03 status ${fixture.orgId}`);
    await seed.role(
      fixture.actorRole,
      `Status ${fixture.actorRole} T-03`,
      true,
    );
    await seed.building(
      fixture.buildingId,
      fixture.orgId,
      'Edificio T-03 status',
      'Fixture real',
      true,
    );
    if (fixture.unitId !== null) {
      await seed.unit(
        fixture.unitId,
        fixture.orgId,
        fixture.buildingId,
        'T03-STATUS',
        true,
      );
    }
    if (
      fixture.membershipUnitId !== null &&
      fixture.membershipUnitId !== fixture.unitId
    ) {
      await seed.unit(
        fixture.membershipUnitId,
        fixture.orgId,
        fixture.buildingId,
        'T03-STATUS-M',
        true,
      );
    }
    await seed.person(
      fixture.personId,
      fixture.orgId,
      `Actor ${fixture.actorRole} status T-03`,
      true,
    );
    await seed.account(
      fixture.accountId,
      fixture.orgId,
      fixture.personId,
      fixture.authUserId,
    );
    await seed.accountRole(
      fixture.orgId,
      fixture.accountId,
      fixture.actorRole,
    );
    if (fixture.actorRole === 'porter') {
      await seed.staff(
        fixture.actorStaffId,
        fixture.orgId,
        fixture.buildingId,
        fixture.personId,
        'Portero',
        true,
      );
      await seed.shift(
        fixture.actorShiftId,
        fixture.orgId,
        fixture.buildingId,
        fixture.actorStaffId,
        PORTER_VALID_SHIFT.startsAt,
        PORTER_VALID_SHIFT.endsAt,
      );
    }
    if (fixture.actorRole === 'resident') {
      if (fixture.membershipUnitId === null) {
        throw new Error('Resident status requiere unidad de membresía');
      }
      await seed.membership(
        fixture.membershipId,
        fixture.orgId,
        fixture.buildingId,
        fixture.membershipUnitId,
        fixture.personId,
        'tenant',
        '2000-01-01',
        null,
      );
    }
    await seed.ticket({
      id: fixture.ticketId,
      orgId: fixture.orgId,
      buildingId: fixture.buildingId,
      unitId: fixture.unitId,
      createdByPersonId: fixture.personId,
      assignedToPersonId: null,
      type: 'incidente',
      priority: 'alta',
      status: fixture.rowStatus,
      title: 'Ticket status_changed T-03',
      description: 'Fixture real para auditoría de cambio de estado',
      createdAt: fixture.createdAt,
      updatedAt: fixture.updatedAt,
      slaDueAt: fixture.slaDueAt,
      resolvedAt: fixture.resolvedAt,
    });
  });
}

function createStatusPayload(
  fixture: StatusTicketFixture,
): Record<string, unknown> {
  switch (fixture.payloadMode) {
    case 'complete':
      return {
        fromStatus: fixture.fromStatus,
        toStatus: fixture.toStatus,
      };
    case 'completeWithSentinel':
      return {
        fromStatus: fixture.fromStatus,
        toStatus: fixture.toStatus,
        ignored: 'no-debe-persistir',
      };
    case 'missingFrom':
      return { toStatus: fixture.toStatus };
    case 'missingTo':
      return { fromStatus: fixture.fromStatus };
    case 'fromNonString':
      return { fromStatus: 123, toStatus: fixture.toStatus };
  }
}

async function expectStatusFixture(
  admin: Client,
  fixture: StatusTicketFixture,
  scenario: StatusScenario,
  payload: Record<string, unknown>,
): Promise<void> {
  if (fixture.coherent) {
    expect(STATUS_CATALOG).toContain(fixture.fromStatus);
    expect(STATUS_CATALOG).toContain(fixture.toStatus);
    expect(fixture.toStatus).toBe(fixture.rowStatus);
    expect(fixture.fromStatus).not.toBe(fixture.toStatus);
  }

  const building = await admin.query<{ is_active: boolean }>(
    'SELECT is_active FROM public.buildings WHERE id = $1',
    [fixture.buildingId],
  );
  expect(building.rows).toEqual([
    { is_active: !scenario.deactivateBuilding },
  ]);

  const ticket = await admin.query<{
    org_id: string;
    building_id: string;
    unit_id: string | null;
    created_by_person_id: string;
    status: string;
    resolved_at: Date | null;
  }>(
    `SELECT org_id::text, building_id::text, unit_id::text,
            created_by_person_id::text, status::text, resolved_at
     FROM public.tickets
     WHERE id = $1`,
    [fixture.ticketId],
  );
  expect(ticket.rows).toEqual([
    {
      org_id: fixture.orgId,
      building_id: fixture.buildingId,
      unit_id: fixture.unitId,
      created_by_person_id: fixture.personId,
      status: fixture.rowStatus,
      resolved_at: fixture.resolvedAt === null
        ? null
        : new Date(fixture.resolvedAt),
    },
  ]);

  let expectedPayload: Record<string, unknown>;
  switch (fixture.payloadMode) {
    case 'complete':
      expectedPayload = {
        fromStatus: fixture.fromStatus,
        toStatus: fixture.toStatus,
      };
      break;
    case 'completeWithSentinel':
      expectedPayload = {
        fromStatus: fixture.fromStatus,
        toStatus: fixture.toStatus,
        ignored: 'no-debe-persistir',
      };
      break;
    case 'missingFrom':
      expectedPayload = { toStatus: fixture.toStatus };
      break;
    case 'missingTo':
      expectedPayload = { fromStatus: fixture.fromStatus };
      break;
    case 'fromNonString':
      expectedPayload = { fromStatus: 123, toStatus: fixture.toStatus };
      break;
  }
  expect(payload).toEqual(expectedPayload);
}

async function inStatusTransaction<T>(
  app: Client,
  fixture: StatusTicketFixture,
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
          app_roles: [fixture.actorRole],
        }),
      ],
    );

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
        account_id: fixture.accountId,
        person_id: fixture.personId,
        org_id: fixture.orgId,
        app_roles: [fixture.actorRole],
      },
    ]);
    return run();
  });
}

async function expectStatusAccess(
  app: Client,
  fixture: StatusTicketFixture,
  scenario: StatusScenario,
): Promise<void> {
  const building = await app.query<{ allowed: boolean }>(
    `SELECT ediflow_private.can_access_building(
       $1::uuid, $2::uuid, $3::text
     ) AS allowed`,
    [fixture.orgId, fixture.buildingId, fixture.actorRole],
  );
  expect(building.rows).toEqual([{ allowed: scenario.buildingAccess }]);

  if (scenario.ticketUnitId !== null) {
    const unit = await app.query<{ allowed: boolean }>(
      `SELECT ediflow_private.can_access_unit(
         $1::uuid, $2::uuid, $3::uuid, $4::text
       ) AS allowed`,
      [
        fixture.orgId,
        fixture.buildingId,
        scenario.ticketUnitId,
        fixture.actorRole,
      ],
    );
    expect(unit.rows).toEqual([{ allowed: scenario.unitAccess }]);
  }
}

async function emitStatusChanged(
  app: Client,
  fixture: StatusTicketFixture,
  payload: Record<string, unknown>,
): Promise<string> {
  const emitted = await app.query<{ id: string }>(
    `SELECT ediflow_private.emit_operational_event(
       $1::uuid, $2::uuid, $3::uuid, $4::uuid,
       'ticket'::text, $5::uuid, 'status_changed'::text,
       $6::jsonb, NULL::uuid, NULL::uuid
     ) AS id`,
    [
      fixture.orgId,
      fixture.buildingId,
      fixture.unitId,
      fixture.personId,
      fixture.ticketId,
      JSON.stringify(payload),
    ],
  );
  expect(emitted.rows).toHaveLength(1);
  const id = emitted.rows[0]?.id;
  if (!id) {
    throw new Error('emit_operational_event no devolvió un id');
  }
  expect(id).toMatch(UUID_PATTERN);
  return id;
}

const CANONICAL_COMMENT_ID = 'abcdefab-cdef-4abc-8def-abcdefabcdef';
const NONEXISTENT_COMMENT_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

type CommentActorRole = 'admin' | 'porter';

type CommentPayloadMode =
  | 'real'
  | 'realWithSentinel'
  | 'uppercaseWithSentinel'
  | 'nonexistent'
  | 'malformed'
  | 'missing'
  | 'nonString';

interface CommentTicketFixture extends AdminTicketFixture {
  actorRole: CommentActorRole;
  payloadMode: CommentPayloadMode;
  commentId: string;
  nonexistentCommentId: string;
  commentAuthorPersonId: string;
  otherAuthorPersonId: string | null;
  otherTicketId: string | null;
  actorStaffId: string;
  actorShiftId: string;
  commentCreatedAt: string;
}

interface CommentScenario {
  label: string;
  actorRole: CommentActorRole;
  payloadMode: CommentPayloadMode;
  ticketUnitId: string | null;
  otherTicket?: boolean;
  otherAuthor?: boolean;
}

function createCommentTicketFixture(
  scenario: CommentScenario,
): CommentTicketFixture {
  const personId = randomUUID();
  const otherAuthorPersonId = scenario.otherAuthor ? randomUUID() : null;
  return {
    orgId: randomUUID(),
    buildingId: randomUUID(),
    unitId: scenario.ticketUnitId,
    personId,
    accountId: randomUUID(),
    authUserId: randomUUID(),
    ticketId: randomUUID(),
    actorRole: scenario.actorRole,
    payloadMode: scenario.payloadMode,
    commentId: CANONICAL_COMMENT_ID,
    nonexistentCommentId: NONEXISTENT_COMMENT_ID,
    commentAuthorPersonId: otherAuthorPersonId ?? personId,
    otherAuthorPersonId,
    otherTicketId: scenario.otherTicket ? randomUUID() : null,
    actorStaffId: randomUUID(),
    actorShiftId: randomUUID(),
    createdAt: '2099-01-02T03:04:05.678Z',
    updatedAt: '2099-01-02T03:04:05.678Z',
    slaDueAt: '2099-01-03T03:04:05.678Z',
    commentCreatedAt: '2099-01-02T04:05:06.789Z',
  };
}

async function seedCommentTicketFixture(
  admin: Client,
  fixture: CommentTicketFixture,
): Promise<void> {
  await seedFixture(admin, async (seed) => {
    await seed.org(fixture.orgId, `T-03 commented ${fixture.orgId}`);
    await seed.role(
      fixture.actorRole,
      `Commented ${fixture.actorRole} T-03`,
      true,
    );
    await seed.building(
      fixture.buildingId,
      fixture.orgId,
      'Edificio T-03 commented',
      'Fixture real',
      true,
    );
    if (fixture.unitId !== null) {
      await seed.unit(
        fixture.unitId,
        fixture.orgId,
        fixture.buildingId,
        'T03-COMMENT',
        true,
      );
    }
    await seed.person(
      fixture.personId,
      fixture.orgId,
      `Actor ${fixture.actorRole} commented T-03`,
      true,
    );
    if (fixture.otherAuthorPersonId !== null) {
      await seed.person(
        fixture.otherAuthorPersonId,
        fixture.orgId,
        'Otro autor commented T-03',
        true,
      );
    }
    await seed.account(
      fixture.accountId,
      fixture.orgId,
      fixture.personId,
      fixture.authUserId,
    );
    await seed.accountRole(
      fixture.orgId,
      fixture.accountId,
      fixture.actorRole,
    );
    if (fixture.actorRole === 'porter') {
      await seed.staff(
        fixture.actorStaffId,
        fixture.orgId,
        fixture.buildingId,
        fixture.personId,
        'Portero',
        true,
      );
      await seed.shift(
        fixture.actorShiftId,
        fixture.orgId,
        fixture.buildingId,
        fixture.actorStaffId,
        PORTER_VALID_SHIFT.startsAt,
        PORTER_VALID_SHIFT.endsAt,
      );
    }

    const ticketIds =
      fixture.otherTicketId === null
        ? [fixture.ticketId]
        : [fixture.ticketId, fixture.otherTicketId];
    for (const ticketId of ticketIds) {
      await seed.ticket({
        id: ticketId,
        orgId: fixture.orgId,
        buildingId: fixture.buildingId,
        unitId: fixture.unitId,
        createdByPersonId: fixture.personId,
        assignedToPersonId: null,
        type: 'incidente',
        priority: 'alta',
        status: 'abierto',
        title: 'Ticket commented T-03',
        description: 'Fixture real para auditoría de comentario',
        createdAt: fixture.createdAt,
        updatedAt: fixture.updatedAt,
        slaDueAt: fixture.slaDueAt,
        resolvedAt: null,
      });
    }

    await seed.comment({
      id: fixture.commentId,
      orgId: fixture.orgId,
      buildingId: fixture.buildingId,
      unitId: fixture.unitId,
      ticketId: fixture.otherTicketId ?? fixture.ticketId,
      authorPersonId: fixture.commentAuthorPersonId,
      content: 'Comentario real para auditoría T-03',
      createdAt: fixture.commentCreatedAt,
    });
  });
}

function createCommentPayload(
  fixture: CommentTicketFixture,
): Record<string, unknown> {
  switch (fixture.payloadMode) {
    case 'real':
      return { commentId: fixture.commentId };
    case 'realWithSentinel':
      return {
        commentId: fixture.commentId,
        ignored: 'no-debe-persistir',
      };
    case 'uppercaseWithSentinel':
      return {
        commentId: fixture.commentId.toUpperCase(),
        ignored: 'no-debe-persistir',
      };
    case 'nonexistent':
      return { commentId: fixture.nonexistentCommentId };
    case 'malformed':
      return { commentId: 'not-a-uuid' };
    case 'missing':
      return {};
    case 'nonString':
      return { commentId: 123 };
  }
}

async function expectCommentFixture(
  admin: Client,
  fixture: CommentTicketFixture,
  payload: Record<string, unknown>,
): Promise<void> {
  const ticketQuery = `
    SELECT org_id::text, building_id::text, unit_id::text,
           created_by_person_id::text, status::text
    FROM public.tickets
    WHERE id = $1`;
  const expectedTicket = {
    org_id: fixture.orgId,
    building_id: fixture.buildingId,
    unit_id: fixture.unitId,
    created_by_person_id: fixture.personId,
    status: 'abierto',
  };
  const ticket = await admin.query(ticketQuery, [fixture.ticketId]);
  expect(ticket.rows).toEqual([expectedTicket]);

  if (fixture.otherTicketId !== null) {
    const otherTicket = await admin.query(ticketQuery, [fixture.otherTicketId]);
    expect(otherTicket.rows).toEqual([expectedTicket]);
  }

  const comment = await admin.query<{
    id: string;
    org_id: string;
    building_id: string;
    unit_id: string | null;
    ticket_id: string;
    author_person_id: string;
    created_at: Date;
  }>(
    `SELECT id::text, org_id::text, building_id::text, unit_id::text,
            ticket_id::text, author_person_id::text, created_at
     FROM public.ticket_comments
     WHERE id = $1`,
    [fixture.commentId],
  );
  expect(comment.rows).toEqual([
    {
      id: fixture.commentId,
      org_id: fixture.orgId,
      building_id: fixture.buildingId,
      unit_id: fixture.unitId,
      ticket_id: fixture.otherTicketId ?? fixture.ticketId,
      author_person_id: fixture.commentAuthorPersonId,
      created_at: new Date(fixture.commentCreatedAt),
    },
  ]);

  if (fixture.payloadMode === 'nonexistent') {
    const nonexistent = await admin.query<{ count: number }>(
      `SELECT count(*)::int AS count
       FROM public.ticket_comments
       WHERE id = $1`,
      [fixture.nonexistentCommentId],
    );
    expect(nonexistent.rows).toEqual([{ count: 0 }]);
  }

  let expectedPayload: Record<string, unknown>;
  switch (fixture.payloadMode) {
    case 'real':
      expectedPayload = { commentId: fixture.commentId };
      break;
    case 'realWithSentinel':
      expectedPayload = {
        commentId: fixture.commentId,
        ignored: 'no-debe-persistir',
      };
      break;
    case 'uppercaseWithSentinel':
      expectedPayload = {
        commentId: fixture.commentId.toUpperCase(),
        ignored: 'no-debe-persistir',
      };
      break;
    case 'nonexistent':
      expectedPayload = { commentId: fixture.nonexistentCommentId };
      break;
    case 'malformed':
      expectedPayload = { commentId: 'not-a-uuid' };
      break;
    case 'missing':
      expectedPayload = {};
      break;
    case 'nonString':
      expectedPayload = { commentId: 123 };
      break;
  }
  expect(payload).toEqual(expectedPayload);
}

async function inCommentedTransaction<T>(
  app: Client,
  fixture: CommentTicketFixture,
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
          app_roles: [fixture.actorRole],
        }),
      ],
    );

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
        account_id: fixture.accountId,
        person_id: fixture.personId,
        org_id: fixture.orgId,
        app_roles: [fixture.actorRole],
      },
    ]);
    return run();
  });
}

async function expectCommentedAccess(
  app: Client,
  fixture: CommentTicketFixture,
): Promise<void> {
  // plan.md:108 no añade can_access_building explícito para admin commented.
  if (fixture.actorRole !== 'porter') {
    return;
  }

  const building = await app.query<{ allowed: boolean }>(
    `SELECT ediflow_private.can_access_building(
       $1::uuid, $2::uuid, 'porter'
     ) AS allowed`,
    [fixture.orgId, fixture.buildingId],
  );
  expect(building.rows).toEqual([{ allowed: true }]);

  if (fixture.unitId !== null) {
    const unit = await app.query<{ allowed: boolean }>(
      `SELECT ediflow_private.can_access_unit(
         $1::uuid, $2::uuid, $3::uuid, 'porter'
       ) AS allowed`,
      [fixture.orgId, fixture.buildingId, fixture.unitId],
    );
    expect(unit.rows).toEqual([{ allowed: true }]);
  }
}

async function emitCommented(
  app: Client,
  fixture: CommentTicketFixture,
  payload: Record<string, unknown>,
): Promise<string> {
  const emitted = await app.query<{ id: string }>(
    `SELECT ediflow_private.emit_operational_event(
       $1::uuid, $2::uuid, $3::uuid, $4::uuid,
       'ticket'::text, $5::uuid, 'commented'::text,
       $6::jsonb, NULL::uuid, NULL::uuid
     ) AS id`,
    [
      fixture.orgId,
      fixture.buildingId,
      fixture.unitId,
      fixture.personId,
      fixture.ticketId,
      JSON.stringify(payload),
    ],
  );
  expect(emitted.rows).toHaveLength(1);
  const id = emitted.rows[0]?.id;
  if (!id) {
    throw new Error('emit_operational_event no devolvió un id');
  }
  expect(id).toMatch(UUID_PATTERN);
  return id;
}

type ResidentMembershipKind = 'vigente' | 'vencida' | 'ausente';

interface ResidentCommentedFixture extends AdminTicketFixture {
  membershipKind: ResidentMembershipKind;
  membershipId: string;
  membershipUnitId: string | null;
  ticketOwn: boolean;
  commentOwn: boolean;
  ticketAuthorPersonId: string;
  commentAuthorPersonId: string;
  otherPersonId: string | null;
  commentId: string;
  commentCreatedAt: string;
  unitAccess: boolean | null;
  buildingAccess: boolean;
  ticketVisible: boolean;
}

interface ResidentCommentedScenario {
  label: string;
  ticketUnitId: string | null;
  membershipKind: ResidentMembershipKind;
  membershipInOtherUnit?: boolean;
  ticketOwn: boolean;
  commentOwn: boolean;
  unitAccess: boolean | null;
  buildingAccess: boolean;
  ticketVisible: boolean;
}

function createResidentCommentedFixture(
  scenario: ResidentCommentedScenario,
): ResidentCommentedFixture {
  const personId = randomUUID();
  const needsOtherPerson = !scenario.ticketOwn || !scenario.commentOwn;
  const alternatePersonId = needsOtherPerson ? randomUUID() : personId;
  const unitId = scenario.ticketUnitId;
  const membershipUnitId =
    scenario.membershipKind === 'ausente'
      ? null
      : scenario.membershipInOtherUnit
        ? randomUUID()
        : unitId ?? randomUUID();
  return {
    orgId: randomUUID(),
    buildingId: randomUUID(),
    unitId,
    personId,
    accountId: randomUUID(),
    authUserId: randomUUID(),
    ticketId: randomUUID(),
    membershipKind: scenario.membershipKind,
    membershipId: randomUUID(),
    membershipUnitId,
    ticketOwn: scenario.ticketOwn,
    commentOwn: scenario.commentOwn,
    ticketAuthorPersonId:
      scenario.ticketOwn ? personId : alternatePersonId,
    commentAuthorPersonId:
      scenario.commentOwn ? personId : alternatePersonId,
    otherPersonId: needsOtherPerson ? alternatePersonId : null,
    commentId: CANONICAL_COMMENT_ID,
    createdAt: '2099-01-02T03:04:05.678Z',
    updatedAt: '2099-01-02T03:04:05.678Z',
    slaDueAt: '2099-01-03T03:04:05.678Z',
    commentCreatedAt: '2099-01-02T04:05:06.789Z',
    unitAccess: scenario.unitAccess,
    buildingAccess: scenario.buildingAccess,
    ticketVisible: scenario.ticketVisible,
  };
}

async function seedResidentCommentedFixture(
  admin: Client,
  fixture: ResidentCommentedFixture,
): Promise<void> {
  await seedFixture(admin, async (seed) => {
    await seed.org(fixture.orgId, `T-03 resident commented ${fixture.orgId}`);
    await seed.role('resident', 'Resident commented T-03', true);
    await seed.building(
      fixture.buildingId,
      fixture.orgId,
      'Edificio T-03 resident commented',
      'Fixture real',
      true,
    );
    if (fixture.unitId !== null) {
      await seed.unit(
        fixture.unitId,
        fixture.orgId,
        fixture.buildingId,
        'T03-RESIDENT-COMMENT',
        true,
      );
    }
    if (
      fixture.membershipUnitId !== null &&
      fixture.membershipUnitId !== fixture.unitId
    ) {
      await seed.unit(
        fixture.membershipUnitId,
        fixture.orgId,
        fixture.buildingId,
        'T03-RESIDENT-MEMBERSHIP',
        true,
      );
    }
    await seed.person(
      fixture.personId,
      fixture.orgId,
      'Resident commented T-03',
      true,
    );
    if (fixture.otherPersonId !== null) {
      await seed.person(
        fixture.otherPersonId,
        fixture.orgId,
        'Otra persona resident commented T-03',
        true,
      );
    }
    await seed.account(
      fixture.accountId,
      fixture.orgId,
      fixture.personId,
      fixture.authUserId,
    );
    await seed.accountRole(fixture.orgId, fixture.accountId, 'resident');
    if (fixture.membershipKind !== 'ausente') {
      if (fixture.membershipUnitId === null) {
        throw new Error('Membresía resident commented requiere unidad');
      }
      await seed.membership(
        fixture.membershipId,
        fixture.orgId,
        fixture.buildingId,
        fixture.membershipUnitId,
        fixture.personId,
        'tenant',
        '2000-01-01',
        fixture.membershipKind === 'vencida' ? '2001-01-01' : null,
      );
    }
    await seed.ticket({
      id: fixture.ticketId,
      orgId: fixture.orgId,
      buildingId: fixture.buildingId,
      unitId: fixture.unitId,
      createdByPersonId: fixture.ticketAuthorPersonId,
      assignedToPersonId: null,
      type: 'incidente',
      priority: 'alta',
      status: 'abierto',
      title: 'Ticket resident commented T-03',
      description: 'Fixture real para auditoría resident commented',
      createdAt: fixture.createdAt,
      updatedAt: fixture.updatedAt,
      slaDueAt: fixture.slaDueAt,
      resolvedAt: null,
    });
    await seed.comment({
      id: fixture.commentId,
      orgId: fixture.orgId,
      buildingId: fixture.buildingId,
      unitId: fixture.unitId,
      ticketId: fixture.ticketId,
      authorPersonId: fixture.commentAuthorPersonId,
      content: 'Comentario resident commented T-03',
      createdAt: fixture.commentCreatedAt,
    });
  });
}

function createResidentCommentedPayload(
  fixture: ResidentCommentedFixture,
): Record<string, unknown> {
  return {
    commentId: fixture.commentId,
    ignored: 'no-debe-persistir',
  };
}

async function expectResidentCommentedFixture(
  admin: Client,
  fixture: ResidentCommentedFixture,
  payload: Record<string, unknown>,
): Promise<void> {
  expect(fixture.ticketAuthorPersonId === fixture.personId).toBe(
    fixture.ticketOwn,
  );
  expect(fixture.commentAuthorPersonId === fixture.personId).toBe(
    fixture.commentOwn,
  );
  if (!fixture.ticketOwn) {
    expect(fixture.ticketAuthorPersonId).toBe(fixture.otherPersonId);
  }
  if (!fixture.commentOwn) {
    expect(fixture.commentAuthorPersonId).toBe(fixture.otherPersonId);
  }

  const ticket = await admin.query<{
    org_id: string;
    building_id: string;
    unit_id: string | null;
    created_by_person_id: string;
    status: string;
  }>(
    `SELECT org_id::text, building_id::text, unit_id::text,
            created_by_person_id::text, status::text
     FROM public.tickets
     WHERE id = $1`,
    [fixture.ticketId],
  );
  expect(ticket.rows).toEqual([
    {
      org_id: fixture.orgId,
      building_id: fixture.buildingId,
      unit_id: fixture.unitId,
      created_by_person_id: fixture.ticketAuthorPersonId,
      status: 'abierto',
    },
  ]);

  const comment = await admin.query<{
    id: string;
    org_id: string;
    building_id: string;
    unit_id: string | null;
    ticket_id: string;
    author_person_id: string;
    created_at: Date;
  }>(
    `SELECT id::text, org_id::text, building_id::text, unit_id::text,
            ticket_id::text, author_person_id::text, created_at
     FROM public.ticket_comments
     WHERE id = $1`,
    [fixture.commentId],
  );
  expect(comment.rows).toEqual([
    {
      id: fixture.commentId,
      org_id: fixture.orgId,
      building_id: fixture.buildingId,
      unit_id: fixture.unitId,
      ticket_id: fixture.ticketId,
      author_person_id: fixture.commentAuthorPersonId,
      created_at: new Date(fixture.commentCreatedAt),
    },
  ]);

  const memberships = await admin.query<{
    unit_id: string;
    valid_from: string;
    valid_to: string | null;
  }>(
    `SELECT unit_id::text, valid_from::text, valid_to::text
     FROM public.unit_memberships
     WHERE org_id = $1
       AND building_id = $2
       AND person_id = $3`,
    [fixture.orgId, fixture.buildingId, fixture.personId],
  );
  expect(memberships.rows).toEqual(
    fixture.membershipKind === 'ausente'
      ? []
      : [
          {
            unit_id: fixture.membershipUnitId,
            valid_from: '2000-01-01',
            valid_to:
              fixture.membershipKind === 'vencida' ? '2001-01-01' : null,
          },
        ],
  );
  expect(payload).toEqual({
    commentId: fixture.commentId,
    ignored: 'no-debe-persistir',
  });
}

async function inResidentCommentedTransaction<T>(
  app: Client,
  fixture: ResidentCommentedFixture,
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
          app_roles: ['resident'],
        }),
      ],
    );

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
        account_id: fixture.accountId,
        person_id: fixture.personId,
        org_id: fixture.orgId,
        app_roles: ['resident'],
      },
    ]);
    return run();
  });
}

async function expectResidentCommentedVisibility(
  app: Client,
  fixture: ResidentCommentedFixture,
): Promise<void> {
  const building = await app.query<{ allowed: boolean }>(
    `SELECT ediflow_private.can_access_building(
       $1::uuid, $2::uuid, 'resident'
     ) AS allowed`,
    [fixture.orgId, fixture.buildingId],
  );
  expect(building.rows).toEqual([{ allowed: fixture.buildingAccess }]);

  if (fixture.unitId !== null) {
    const unit = await app.query<{ allowed: boolean }>(
      `SELECT ediflow_private.can_access_unit(
         $1::uuid, $2::uuid, $3::uuid, 'resident'
       ) AS allowed`,
      [fixture.orgId, fixture.buildingId, fixture.unitId],
    );
    expect(unit.rows).toEqual([{ allowed: fixture.unitAccess }]);
  }

  const visible = await app.query<{ id: string }>(
    'SELECT id::text FROM public.tickets WHERE id = $1',
    [fixture.ticketId],
  );
  expect(visible.rows).toEqual(
    fixture.ticketVisible ? [{ id: fixture.ticketId }] : [],
  );
}

async function emitResidentCommented(
  app: Client,
  fixture: ResidentCommentedFixture,
  payload: Record<string, unknown>,
): Promise<string> {
  const emitted = await app.query<{ id: string }>(
    `SELECT ediflow_private.emit_operational_event(
       $1::uuid, $2::uuid, $3::uuid, $4::uuid,
       'ticket'::text, $5::uuid, 'commented'::text,
       $6::jsonb, NULL::uuid, NULL::uuid
     ) AS id`,
    [
      fixture.orgId,
      fixture.buildingId,
      fixture.unitId,
      fixture.personId,
      fixture.ticketId,
      JSON.stringify(payload),
    ],
  );
  expect(emitted.rows).toHaveLength(1);
  const id = emitted.rows[0]?.id;
  if (!id) {
    throw new Error('emit_operational_event no devolvió un id');
  }
  expect(id).toMatch(UUID_PATTERN);
  return id;
}

function sqlState(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return String(error.code);
  }
  return 'UNKNOWN';
}

async function runSubcase(
  label: string,
  run: () => Promise<void>,
): Promise<void> {
  try {
    await run();
  } catch (error) {
    console.error(
      `SUBCASO ${label} · SQLSTATE ${sqlState(error)} · ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    throw error;
  }
}

describe('T-03 · R-TIC-09 · auditoría operativa de tickets', () => {
  // Vitest aísla los archivos por defecto: este archivo crea y destruye su
  // propia plantilla, sin compartir el estado modular con tickets-rls.e2e-spec.
  beforeAll(createTicketsRlsTemplate, 180_000);
  afterAll(dropTicketsRlsTemplate, 180_000);

  it('R-TIC-09 · admin emite ticket created en unidad y persiste evento con payload derivado { type, priority }', async () => {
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

      await seedAdminTicketFixture(admin, {
        orgId,
        buildingId,
        unitId,
        personId,
        accountId,
        authUserId,
        ticketId,
        createdAt,
        updatedAt,
        slaDueAt,
      });

      const connection = await app.query<{ current_user: string }>(
        'SELECT current_user AS current_user',
      );
      expect(connection.rows).toEqual([{ current_user: 'ediflow_app' }]);

      const eventId = await inTransaction(app, async () => {
        await app.query(
          `SELECT pg_catalog.set_config('request.jwt.claims', $1, true)`,
          [
            JSON.stringify({
              sub: authUserId,
              role: 'authenticated',
              org_id: orgId,
              app_roles: ['admin'],
            }),
          ],
        );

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
            app_roles: ['admin'],
          },
        ]);

        const access = await app.query<{ allowed: boolean }>(
          `SELECT ediflow_private.can_access_building(
             $1::uuid, $2::uuid, 'admin'
           ) AS allowed`,
          [orgId, buildingId],
        );
        expect(access.rows).toEqual([{ allowed: true }]);

        const emitted = await app.query<{ id: string }>(
          `SELECT ediflow_private.emit_operational_event(
             $1::uuid, $2::uuid, $3::uuid, $4::uuid,
             'ticket'::text, $5::uuid, 'created'::text,
             '{}'::jsonb, NULL::uuid, NULL::uuid
           ) AS id`,
          [orgId, buildingId, unitId, personId, ticketId],
        );
        expect(emitted.rows).toHaveLength(1);
        const id = emitted.rows[0]?.id;
        if (!id) {
          throw new Error('emit_operational_event no devolvió un id');
        }
        expect(id).toMatch(UUID_PATTERN);
        return id;
      });

      // Lectura de vuelta con la conexión admin, después del COMMIT.
      const stored = await admin.query<StoredEvent>(
        `SELECT id::text, org_id::text, building_id::text, unit_id::text,
                actor_person_id::text, actor_kind::text, entity_type,
                entity_id::text, action, payload
         FROM public.events
         WHERE id = $1`,
        [eventId],
      );
      expect(stored.rows).toEqual([
        {
          id: eventId,
          org_id: orgId,
          building_id: buildingId,
          unit_id: unitId,
          actor_person_id: personId,
          actor_kind: 'user',
          entity_type: 'ticket',
          entity_id: ticketId,
          action: 'created',
          payload: { type: 'incidente', priority: 'alta' },
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-09 · admin emite ticket created de área común con unit_id NULL y persiste evento sin unidad y payload { type, priority }', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const orgId = randomUUID();
      const buildingId = randomUUID();
      const unitId: string | null = null;
      const personId = randomUUID();
      const accountId = randomUUID();
      const authUserId = randomUUID();
      const ticketId = randomUUID();
      const createdAt = '2099-01-02T03:04:05.678Z';
      const updatedAt = '2099-01-02T03:04:05.678Z';
      const slaDueAt = '2099-01-03T03:04:05.678Z';

      await seedAdminTicketFixture(admin, {
        orgId,
        buildingId,
        unitId,
        personId,
        accountId,
        authUserId,
        ticketId,
        createdAt,
        updatedAt,
        slaDueAt,
      });

      const connection = await app.query<{ current_user: string }>(
        'SELECT current_user AS current_user',
      );
      expect(connection.rows).toEqual([{ current_user: 'ediflow_app' }]);

      const eventId = await inTransaction(app, async () => {
        await app.query(
          `SELECT pg_catalog.set_config('request.jwt.claims', $1, true)`,
          [
            JSON.stringify({
              sub: authUserId,
              role: 'authenticated',
              org_id: orgId,
              app_roles: ['admin'],
            }),
          ],
        );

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
            app_roles: ['admin'],
          },
        ]);

        const access = await app.query<{ allowed: boolean }>(
          `SELECT ediflow_private.can_access_building(
             $1::uuid, $2::uuid, 'admin'
           ) AS allowed`,
          [orgId, buildingId],
        );
        expect(access.rows).toEqual([{ allowed: true }]);

        const emitted = await app.query<{ id: string }>(
          `SELECT ediflow_private.emit_operational_event(
             $1::uuid, $2::uuid, $3::uuid, $4::uuid,
             'ticket'::text, $5::uuid, 'created'::text,
             '{}'::jsonb, NULL::uuid, NULL::uuid
           ) AS id`,
          [orgId, buildingId, unitId, personId, ticketId],
        );
        expect(emitted.rows).toHaveLength(1);
        const id = emitted.rows[0]?.id;
        if (!id) {
          throw new Error('emit_operational_event no devolvió un id');
        }
        expect(id).toMatch(UUID_PATTERN);
        return id;
      });

      // Lectura de vuelta con la conexión admin, después del COMMIT.
      const stored = await admin.query<StoredEvent>(
        `SELECT id::text, org_id::text, building_id::text, unit_id::text,
                actor_person_id::text, actor_kind::text, entity_type,
                entity_id::text, action, payload
         FROM public.events
         WHERE id = $1`,
        [eventId],
      );
      expect(stored.rows).toEqual([
        {
          id: eventId,
          org_id: orgId,
          building_id: buildingId,
          unit_id: null,
          actor_person_id: personId,
          actor_kind: 'user',
          entity_type: 'ticket',
          entity_id: ticketId,
          action: 'created',
          payload: { type: 'incidente', priority: 'alta' },
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-09 · resident created con membresía vigente en unidad y área común', async () => {
    const unitId = randomUUID();
    const areaMembershipUnitId = randomUUID();
    const scenarios: ResidentScenario[] = [
      {
        label: 'resident created · unidad con membresía vigente',
        ticketUnitId: unitId,
        unitAccess: true,
        buildingAccess: true,
        membership: {
          unitId,
          validFrom: '2000-01-01',
          validTo: null,
        },
      },
      {
        label:
          'resident created · área común con membresía vigente en el edificio',
        ticketUnitId: null,
        unitAccess: null,
        buildingAccess: true,
        membership: {
          unitId: areaMembershipUnitId,
          validFrom: '2000-01-01',
          validTo: null,
        },
      },
    ];

    for (const scenario of scenarios) {
      const fixture = createResidentTicketFixture(scenario);
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            await seedResidentTicketFixture(admin, fixture);
            await expectEdiflowAppConnection(app);

            await inResidentTransaction(app, fixture, () =>
              expectResidentAccess(app, fixture, scenario),
            );
            const eventId = await inResidentTransaction(app, fixture, () =>
              emitResidentCreated(app, fixture),
            );

            // Lectura administrativa después del COMMIT del subcaso.
            const stored = await admin.query<StoredEvent>(
              `SELECT id::text, org_id::text, building_id::text, unit_id::text,
                      actor_person_id::text, actor_kind::text, entity_type,
                      entity_id::text, action, payload
               FROM public.events
               WHERE id = $1`,
              [eventId],
            );
            expect(stored.rows).toEqual([
              {
                id: eventId,
                org_id: fixture.orgId,
                building_id: fixture.buildingId,
                unit_id: fixture.unitId,
                actor_person_id: fixture.personId,
                actor_kind: 'user',
                entity_type: 'ticket',
                entity_id: fixture.ticketId,
                action: 'created',
                payload: { type: 'incidente', priority: 'alta' },
              },
            ]);
          }),
        ),
        scenario.label,
      ).resolves.toBeUndefined();
    }
  }, 180_000);

  it('R-TIC-09 · control de preservación resident sin membresía destino', async () => {
    const destinationUnitId = randomUUID();
    const otherUnitId = randomUUID();
    const scenarios: ResidentScenario[] = [
      {
        label: 'control · resident sin membresía en la unidad destino',
        ticketUnitId: destinationUnitId,
        unitAccess: false,
        buildingAccess: true,
        membership: {
          unitId: otherUnitId,
          validFrom: '2000-01-01',
          validTo: null,
        },
      },
      {
        label: 'control · resident sin membresías en el edificio de área común',
        ticketUnitId: null,
        unitAccess: null,
        buildingAccess: false,
        membership: null,
      },
    ];

    for (const scenario of scenarios) {
      const fixture = createResidentTicketFixture(scenario);
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            await seedResidentTicketFixture(admin, fixture);
            await expectEdiflowAppConnection(app);

            await inResidentTransaction(app, fixture, () =>
              expectResidentAccess(app, fixture, scenario),
            );

            let emissionError: unknown = null;
            try {
              await inResidentTransaction(app, fixture, () =>
                emitResidentCreated(app, fixture),
              );
            } catch (error) {
              emissionError = error;
            }

            expect.soft(
              emissionError,
              `${scenario.label} · debe rechazar con SQLSTATE 42501`,
            ).toMatchObject({ code: '42501' });

            const count = await admin.query<{ count: number }>(
              `SELECT count(*)::int AS count
               FROM public.events
               WHERE entity_id = $1`,
              [fixture.ticketId],
            );
            expect.soft(
              count.rows,
              `${scenario.label} · no debe persistir eventos`,
            ).toEqual([{ count: 0 }]);
            console.log(
              `CONTROL ${scenario.label} · unidad=${scenario.unitAccess} edificio=${scenario.buildingAccess} · SQLSTATE ${sqlState(emissionError)} · events=${count.rows[0]?.count}`,
            );
          }),
        ),
        scenario.label,
      ).resolves.toBeUndefined();
    }
  }, 180_000);

  it('R-TIC-09 · control de preservación resident sin autoría del ticket', async () => {
    const unitId = randomUUID();
    const areaMembershipUnitId = randomUUID();
    const unitTicketAuthorId = randomUUID();
    const areaTicketAuthorId = randomUUID();
    const scenarios: (ResidentScenario & {
      ticketAuthorPersonId: string;
    })[] = [
      {
        label: 'autoría · unidad con acceso válido pero ticket de otra persona',
        ticketUnitId: unitId,
        unitAccess: true,
        buildingAccess: true,
        ticketAuthorPersonId: unitTicketAuthorId,
        membership: {
          unitId,
          validFrom: '2000-01-01',
          validTo: null,
        },
      },
      {
        label: 'autoría · área común con acceso válido pero ticket de otra persona',
        ticketUnitId: null,
        unitAccess: null,
        buildingAccess: true,
        ticketAuthorPersonId: areaTicketAuthorId,
        membership: {
          unitId: areaMembershipUnitId,
          validFrom: '2000-01-01',
          validTo: null,
        },
      },
    ];

    for (const scenario of scenarios) {
      const fixture = createResidentTicketFixture(scenario);
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            await seedResidentTicketFixture(admin, fixture);

            const ticket = await admin.query<{
              org_id: string;
              building_id: string;
              unit_id: string | null;
              created_by_person_id: string;
            }>(
              `SELECT org_id::text, building_id::text, unit_id::text,
                      created_by_person_id::text
               FROM public.tickets
               WHERE id = $1`,
              [fixture.ticketId],
            );
            expect(ticket.rows).toEqual([
              {
                org_id: fixture.orgId,
                building_id: fixture.buildingId,
                unit_id: fixture.unitId,
                created_by_person_id: scenario.ticketAuthorPersonId,
              },
            ]);
            expect(scenario.ticketAuthorPersonId).not.toBe(fixture.personId);
            await expectEdiflowAppConnection(app);

            await inResidentTransaction(app, fixture, () =>
              expectResidentAccess(app, fixture, scenario),
            );

            let emissionError: unknown = null;
            let emissionSucceeded = false;
            try {
              await inResidentTransaction(app, fixture, () =>
                emitResidentCreated(app, fixture),
              );
              emissionSucceeded = true;
            } catch (error) {
              emissionError = error;
            }

            const count = await admin.query<{ count: number }>(
              `SELECT count(*)::int AS count
               FROM public.events
               WHERE entity_id = $1`,
              [fixture.ticketId],
            );
            const sqlError = emissionError as {
              code?: string;
              message?: string;
            } | null;
            const actual = {
              emission: emissionSucceeded ? 'succeeded' : 'rejected',
              code: sqlError?.code ?? null,
              message: sqlError?.message ?? null,
              events: count.rows[0]?.count ?? -1,
            };
            console.log(
              `AUTORIA ${scenario.label} ${JSON.stringify(actual)}`,
            );
            expect.soft(actual, scenario.label).toMatchObject({
              emission: 'rejected',
              code: '42501',
              events: 0,
            });
          }),
        ),
        scenario.label,
      ).resolves.toBeUndefined();
    }
  }, 180_000);

  it('R-TIC-09 · porter created con turno vigente en unidad y área común', async () => {
    const unitId = randomUUID();
    const scenarios: PorterScenario[] = [
      {
        label: 'porter created · unidad con turno vigente',
        ticketUnitId: unitId,
        unitAccess: true,
        buildingAccess: true,
        shift: { kind: 'destino', ...PORTER_VALID_SHIFT },
      },
      {
        label: 'porter created · área común con turno vigente',
        ticketUnitId: null,
        unitAccess: null,
        buildingAccess: true,
        shift: { kind: 'destino', ...PORTER_VALID_SHIFT },
      },
    ];

    for (const scenario of scenarios) {
      const fixture = createPorterTicketFixture(scenario);
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            await seedPorterTicketFixture(admin, fixture);
            await expectPorterTicketScope(admin, fixture, fixture.personId);
            await expectEdiflowAppConnection(app);

            await inPorterTransaction(app, fixture, () =>
              expectPorterAccess(app, fixture, scenario),
            );
            const eventId = await inPorterTransaction(app, fixture, () =>
              emitPorterCreated(app, fixture),
            );

            const stored = await admin.query<StoredEvent>(
              `SELECT id::text, org_id::text, building_id::text, unit_id::text,
                      actor_person_id::text, actor_kind::text, entity_type,
                      entity_id::text, action, payload
               FROM public.events
               WHERE id = $1`,
              [eventId],
            );
            expect(stored.rows).toEqual([
              {
                id: eventId,
                org_id: fixture.orgId,
                building_id: fixture.buildingId,
                unit_id: fixture.unitId,
                actor_person_id: fixture.personId,
                actor_kind: 'user',
                entity_type: 'ticket',
                entity_id: fixture.ticketId,
                action: 'created',
                payload: { type: 'incidente', priority: 'alta' },
              },
            ]);
          }),
        ),
        scenario.label,
      ).resolves.toBeUndefined();
    }
  }, 180_000);

  it('R-TIC-09 · control de preservación porter created', async () => {
    const expiredUnitId = randomUUID();
    const otherShiftUnitId = randomUUID();
    const otherShiftBuildingForUnitId = randomUUID();
    const otherShiftBuildingForAreaId = randomUUID();
    const validUnitId = randomUUID();
    const unitTicketAuthorId = randomUUID();
    const areaTicketAuthorId = randomUUID();
    const scenarios: PorterScenario[] = [
      {
        label: 'porter control (a) · unidad sin turno vigente',
        ticketUnitId: expiredUnitId,
        unitAccess: false,
        buildingAccess: false,
        shift: { kind: 'destino', ...PORTER_EXPIRED_SHIFT },
      },
      {
        label: 'porter control (b) · área común sin turno',
        ticketUnitId: null,
        unitAccess: null,
        buildingAccess: false,
        shift: null,
      },
      {
        label: 'porter control (c) · unidad con turno solo en otro edificio',
        ticketUnitId: otherShiftUnitId,
        unitAccess: false,
        buildingAccess: false,
        shift: {
          kind: 'otro',
          buildingId: otherShiftBuildingForUnitId,
          ...PORTER_VALID_SHIFT,
        },
      },
      {
        label: 'porter control (d) · área común con turno solo en otro edificio',
        ticketUnitId: null,
        unitAccess: null,
        buildingAccess: false,
        shift: {
          kind: 'otro',
          buildingId: otherShiftBuildingForAreaId,
          ...PORTER_VALID_SHIFT,
        },
      },
      {
        label: 'porter control (e) · unidad con acceso pero autor distinto',
        ticketUnitId: validUnitId,
        unitAccess: true,
        buildingAccess: true,
        ticketAuthorPersonId: unitTicketAuthorId,
        shift: { kind: 'destino', ...PORTER_VALID_SHIFT },
      },
      {
        label: 'porter control (f) · área común con acceso pero autor distinto',
        ticketUnitId: null,
        unitAccess: null,
        buildingAccess: true,
        ticketAuthorPersonId: areaTicketAuthorId,
        shift: { kind: 'destino', ...PORTER_VALID_SHIFT },
      },
    ];

    for (const scenario of scenarios) {
      const fixture = createPorterTicketFixture(scenario);
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            await seedPorterTicketFixture(admin, fixture);
            const expectedAuthorId =
              scenario.ticketAuthorPersonId ?? fixture.personId;
            await expectPorterTicketScope(
              admin,
              fixture,
              expectedAuthorId,
            );
            if (scenario.ticketAuthorPersonId !== undefined) {
              expect(scenario.ticketAuthorPersonId).not.toBe(fixture.personId);
            }
            await expectEdiflowAppConnection(app);

            await inPorterTransaction(app, fixture, () =>
              expectPorterAccess(app, fixture, scenario),
            );

            let emissionError: unknown = null;
            let emissionSucceeded = false;
            try {
              await inPorterTransaction(app, fixture, () =>
                emitPorterCreated(app, fixture),
              );
              emissionSucceeded = true;
            } catch (error) {
              emissionError = error;
            }

            const count = await admin.query<{ count: number }>(
              `SELECT count(*)::int AS count
               FROM public.events
               WHERE entity_id = $1`,
              [fixture.ticketId],
            );
            const sqlError = emissionError as {
              code?: string;
              message?: string;
            } | null;
            const actual = {
              emission: emissionSucceeded ? 'succeeded' : 'rejected',
              code: sqlError?.code ?? null,
              message: sqlError?.message ?? null,
              events: count.rows[0]?.count ?? -1,
            };
            console.log(
              `PORTER_CONTROL ${scenario.label} ${JSON.stringify(actual)}`,
            );
            expect.soft(actual, scenario.label).toMatchObject({
              emission: 'rejected',
              code: '42501',
              events: 0,
            });
          }),
        ),
        scenario.label,
      ).resolves.toBeUndefined();
    }
  }, 180_000);

  it('R-TIC-09 · admin assigned con responsable activo en unidad y área común', async () => {
    const unitId = randomUUID();
    const scenarios: AssignedScenario[] = [
      {
        label: 'admin assigned · unidad con responsable activo',
        actorRole: 'admin',
        payloadMode: 'realWithSentinel',
        rowAssigned: true,
        buildingAccess: true,
        ticketUnitId: unitId,
        unitAccess: true,
      },
      {
        label: 'admin assigned · área común con responsable activo',
        actorRole: 'admin',
        payloadMode: 'realWithSentinel',
        rowAssigned: true,
        buildingAccess: true,
        ticketUnitId: null,
        unitAccess: null,
      },
    ];

    for (const scenario of scenarios) {
      const fixture = createAssignedTicketFixture(scenario);
      const payload = createAssignedPayload(fixture);
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            await seedAssignedTicketFixture(admin, fixture);
            await expectAssignedFixture(admin, fixture, scenario, payload);
            await expectEdiflowAppConnection(app);

            await inAssignedTransaction(app, fixture, () =>
              expectAssignedAccess(app, fixture, scenario),
            );
            const eventId = await inAssignedTransaction(app, fixture, () =>
              emitAssigned(app, fixture, payload),
            );

            const stored = await admin.query<StoredEvent>(
              `SELECT id::text, org_id::text, building_id::text, unit_id::text,
                      actor_person_id::text, actor_kind::text, entity_type,
                      entity_id::text, action, payload
               FROM public.events
               WHERE id = $1`,
              [eventId],
            );
            expect(stored.rows).toEqual([
              {
                id: eventId,
                org_id: fixture.orgId,
                building_id: fixture.buildingId,
                unit_id: fixture.unitId,
                actor_person_id: fixture.personId,
                actor_kind: 'user',
                entity_type: 'ticket',
                entity_id: fixture.ticketId,
                action: 'assigned',
                payload: {
                  assignedToPersonId: fixture.responsiblePersonId,
                },
              },
            ]);
          }),
        ),
        scenario.label,
      ).resolves.toBeUndefined();
    }
  }, 180_000);

  it('R-TIC-09 · control de preservación admin assigned', async () => {
    const scenarios: AssignedScenario[] = [
      {
        label: 'assigned control (1) · unidad sin responsable en la fila',
        actorRole: 'admin',
        payloadMode: 'real',
        rowAssigned: false,
        buildingAccess: true,
        ticketUnitId: randomUUID(),
        unitAccess: true,
      },
      {
        label: 'assigned control (2) · área común sin responsable en la fila',
        actorRole: 'admin',
        payloadMode: 'real',
        rowAssigned: false,
        buildingAccess: true,
        ticketUnitId: null,
        unitAccess: null,
      },
      {
        label: 'assigned control (3) · payload con responsable distinto',
        actorRole: 'admin',
        payloadMode: 'other',
        rowAssigned: true,
        buildingAccess: true,
        ticketUnitId: randomUUID(),
        unitAccess: true,
      },
      {
        label: 'assigned control (4) · payload sin assignedToPersonId',
        actorRole: 'admin',
        payloadMode: 'missing',
        rowAssigned: true,
        buildingAccess: true,
        ticketUnitId: null,
        unitAccess: null,
      },
      {
        label: 'assigned control (5) · assignedToPersonId mal formado',
        actorRole: 'admin',
        payloadMode: 'malformed',
        rowAssigned: true,
        buildingAccess: true,
        ticketUnitId: randomUUID(),
        unitAccess: true,
      },
      {
        label: 'assigned control (6) · unidad con building inactive',
        actorRole: 'admin',
        payloadMode: 'real',
        rowAssigned: true,
        buildingAccess: false,
        deactivateBuilding: true,
        ticketUnitId: randomUUID(),
        unitAccess: false,
      },
      {
        label: 'assigned control (7) · área común con building inactive',
        actorRole: 'admin',
        payloadMode: 'real',
        rowAssigned: true,
        buildingAccess: false,
        deactivateBuilding: true,
        ticketUnitId: null,
        unitAccess: null,
      },
      {
        label: 'assigned control (8) · resident con acceso válido',
        actorRole: 'resident',
        payloadMode: 'real',
        rowAssigned: true,
        buildingAccess: true,
        ticketUnitId: randomUUID(),
        unitAccess: true,
      },
      {
        label: 'assigned control (9) · porter con acceso válido',
        actorRole: 'porter',
        payloadMode: 'real',
        rowAssigned: true,
        buildingAccess: true,
        ticketUnitId: null,
        unitAccess: null,
      },
    ];

    for (const scenario of scenarios) {
      const fixture = createAssignedTicketFixture(scenario);
      const payload = createAssignedPayload(fixture);
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            await seedAssignedTicketFixture(admin, fixture);
            if (scenario.deactivateBuilding) {
              await admin.query(
                'UPDATE public.buildings SET is_active = false WHERE id = $1',
                [fixture.buildingId],
              );
            }
            await expectAssignedFixture(admin, fixture, scenario, payload);
            await expectEdiflowAppConnection(app);

            await inAssignedTransaction(app, fixture, () =>
              expectAssignedAccess(app, fixture, scenario),
            );

            let emissionError: unknown = null;
            let emissionSucceeded = false;
            try {
              await inAssignedTransaction(app, fixture, () =>
                emitAssigned(app, fixture, payload),
              );
              emissionSucceeded = true;
            } catch (error) {
              emissionError = error;
            }

            const count = await admin.query<{ count: number }>(
              `SELECT count(*)::int AS count
               FROM public.events
               WHERE entity_id = $1`,
              [fixture.ticketId],
            );
            const sqlError = emissionError as {
              code?: string;
              message?: string;
            } | null;
            const actual = {
              emission: emissionSucceeded ? 'succeeded' : 'rejected',
              code: sqlError?.code ?? null,
              message: sqlError?.message ?? null,
              events: count.rows[0]?.count ?? -1,
            };
            console.log(
              `ASSIGNED_CONTROL ${scenario.label} ${JSON.stringify(actual)}`,
            );
            expect.soft(actual, scenario.label).toMatchObject({
              emission: 'rejected',
              code: '42501',
              events: 0,
            });
          }),
        ),
        scenario.label,
      ).resolves.toBeUndefined();
    }
  }, 180_000);

  it('R-TIC-09 · admin status_changed en unidad y área común con payload derivado { fromStatus, toStatus }', async () => {
    const scenarios: StatusScenario[] = [
      {
        label: 'status_changed positivo · unidad abierto → en_curso',
        actorRole: 'admin',
        payloadMode: 'completeWithSentinel',
        rowStatus: 'en_curso',
        fromStatus: 'abierto',
        toStatus: 'en_curso',
        coherent: true,
        buildingAccess: true,
        ticketUnitId: randomUUID(),
        unitAccess: true,
      },
      {
        label: 'status_changed positivo · área común en_curso → resuelto',
        actorRole: 'admin',
        payloadMode: 'completeWithSentinel',
        rowStatus: 'resuelto',
        fromStatus: 'en_curso',
        toStatus: 'resuelto',
        coherent: true,
        buildingAccess: true,
        ticketUnitId: null,
        unitAccess: null,
      },
      {
        label: 'status_changed positivo · unidad abierto → resuelto',
        actorRole: 'admin',
        payloadMode: 'completeWithSentinel',
        rowStatus: 'resuelto',
        fromStatus: 'abierto',
        toStatus: 'resuelto',
        coherent: true,
        buildingAccess: true,
        ticketUnitId: randomUUID(),
        unitAccess: true,
      },
      {
        label: 'status_changed positivo · área común resuelto → en_curso',
        actorRole: 'admin',
        payloadMode: 'completeWithSentinel',
        rowStatus: 'en_curso',
        fromStatus: 'resuelto',
        toStatus: 'en_curso',
        coherent: true,
        buildingAccess: true,
        ticketUnitId: null,
        unitAccess: null,
      },
    ];

    for (const scenario of scenarios) {
      const fixture = createStatusTicketFixture(scenario);
      const payload = createStatusPayload(fixture);
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            await seedStatusTicketFixture(admin, fixture);
            await expectStatusFixture(admin, fixture, scenario, payload);
            await expectEdiflowAppConnection(app);

            await inStatusTransaction(app, fixture, () =>
              expectStatusAccess(app, fixture, scenario),
            );
            const eventId = await inStatusTransaction(app, fixture, () =>
              emitStatusChanged(app, fixture, payload),
            );

            const stored = await admin.query<StoredEvent>(
              `SELECT id::text, org_id::text, building_id::text, unit_id::text,
                      actor_person_id::text, actor_kind::text, entity_type,
                      entity_id::text, action, payload
               FROM public.events
               WHERE id = $1`,
              [eventId],
            );
            expect(stored.rows).toEqual([
              {
                id: eventId,
                org_id: fixture.orgId,
                building_id: fixture.buildingId,
                unit_id: fixture.unitId,
                actor_person_id: fixture.personId,
                actor_kind: 'user',
                entity_type: 'ticket',
                entity_id: fixture.ticketId,
                action: 'status_changed',
                payload: {
                  fromStatus: fixture.fromStatus,
                  toStatus: fixture.rowStatus,
                },
              },
            ]);
          }),
        ),
        scenario.label,
      ).resolves.toBeUndefined();
    }
  }, 180_000);

  it('R-TIC-09 · control de preservación status_changed', async () => {
    const scenarios: StatusScenario[] = [
      {
        label: 'status_changed control (1) · toStatus distinta de la fila',
        actorRole: 'admin',
        payloadMode: 'complete',
        rowStatus: 'en_curso',
        fromStatus: 'abierto',
        toStatus: 'resuelto',
        coherent: false,
        buildingAccess: true,
        ticketUnitId: randomUUID(),
        unitAccess: true,
      },
      {
        label: 'status_changed control (2) · mismo estado fromStatus/toStatus/fila',
        actorRole: 'admin',
        payloadMode: 'complete',
        rowStatus: 'en_curso',
        fromStatus: 'en_curso',
        toStatus: 'en_curso',
        coherent: false,
        buildingAccess: true,
        ticketUnitId: null,
        unitAccess: null,
      },
      {
        label: 'status_changed control (3) · fromStatus fuera de catálogo',
        actorRole: 'admin',
        payloadMode: 'complete',
        rowStatus: 'en_curso',
        fromStatus: 'cerrado',
        toStatus: 'en_curso',
        coherent: false,
        buildingAccess: true,
        ticketUnitId: randomUUID(),
        unitAccess: true,
      },
      {
        label: 'status_changed control (4) · fromStatus ausente',
        actorRole: 'admin',
        payloadMode: 'missingFrom',
        rowStatus: 'en_curso',
        fromStatus: 'abierto',
        toStatus: 'en_curso',
        coherent: false,
        buildingAccess: true,
        ticketUnitId: null,
        unitAccess: null,
      },
      {
        label: 'status_changed control (5) · toStatus ausente',
        actorRole: 'admin',
        payloadMode: 'missingTo',
        rowStatus: 'en_curso',
        fromStatus: 'abierto',
        toStatus: 'en_curso',
        coherent: false,
        buildingAccess: true,
        ticketUnitId: randomUUID(),
        unitAccess: true,
      },
      {
        label: 'status_changed control (6) · fromStatus JSON no string',
        actorRole: 'admin',
        payloadMode: 'fromNonString',
        rowStatus: 'en_curso',
        fromStatus: 'abierto',
        toStatus: 'en_curso',
        coherent: false,
        buildingAccess: true,
        ticketUnitId: null,
        unitAccess: null,
      },
      {
        label: 'status_changed control (7) · unidad con building inactive',
        actorRole: 'admin',
        payloadMode: 'complete',
        rowStatus: 'en_curso',
        fromStatus: 'abierto',
        toStatus: 'en_curso',
        coherent: true,
        buildingAccess: false,
        deactivateBuilding: true,
        ticketUnitId: randomUUID(),
        unitAccess: false,
      },
      {
        label: 'status_changed control (8) · área común con building inactive',
        actorRole: 'admin',
        payloadMode: 'complete',
        rowStatus: 'en_curso',
        fromStatus: 'abierto',
        toStatus: 'en_curso',
        coherent: true,
        buildingAccess: false,
        deactivateBuilding: true,
        ticketUnitId: null,
        unitAccess: null,
      },
      {
        label: 'status_changed control (9) · resident con acceso válido',
        actorRole: 'resident',
        payloadMode: 'complete',
        rowStatus: 'en_curso',
        fromStatus: 'abierto',
        toStatus: 'en_curso',
        coherent: true,
        buildingAccess: true,
        ticketUnitId: randomUUID(),
        unitAccess: true,
      },
      {
        label: 'status_changed control (10) · porter con acceso válido',
        actorRole: 'porter',
        payloadMode: 'complete',
        rowStatus: 'resuelto',
        fromStatus: 'en_curso',
        toStatus: 'resuelto',
        coherent: true,
        buildingAccess: true,
        ticketUnitId: null,
        unitAccess: null,
      },
      {
        label: 'status_changed control (11) · transición inválida en_curso → abierto',
        actorRole: 'admin',
        payloadMode: 'complete',
        rowStatus: 'abierto',
        fromStatus: 'en_curso',
        toStatus: 'abierto',
        coherent: true,
        buildingAccess: true,
        ticketUnitId: randomUUID(),
        unitAccess: true,
      },
      {
        label: 'status_changed control (12) · transición inválida resuelto → abierto',
        actorRole: 'admin',
        payloadMode: 'complete',
        rowStatus: 'abierto',
        fromStatus: 'resuelto',
        toStatus: 'abierto',
        coherent: true,
        buildingAccess: true,
        ticketUnitId: null,
        unitAccess: null,
      },
    ];

    for (const scenario of scenarios) {
      const fixture = createStatusTicketFixture(scenario);
      const payload = createStatusPayload(fixture);
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            await seedStatusTicketFixture(admin, fixture);
            if (scenario.deactivateBuilding) {
              await admin.query(
                'UPDATE public.buildings SET is_active = false WHERE id = $1',
                [fixture.buildingId],
              );
            }
            await expectStatusFixture(admin, fixture, scenario, payload);
            await expectEdiflowAppConnection(app);

            await inStatusTransaction(app, fixture, () =>
              expectStatusAccess(app, fixture, scenario),
            );

            let emissionError: unknown = null;
            let emissionSucceeded = false;
            try {
              await inStatusTransaction(app, fixture, () =>
                emitStatusChanged(app, fixture, payload),
              );
              emissionSucceeded = true;
            } catch (error) {
              emissionError = error;
            }

            const count = await admin.query<{ count: number }>(
              `SELECT count(*)::int AS count
               FROM public.events
               WHERE entity_id = $1`,
              [fixture.ticketId],
            );
            const sqlError = emissionError as {
              code?: string;
              message?: string;
            } | null;
            const actual = {
              emission: emissionSucceeded ? 'succeeded' : 'rejected',
              code: sqlError?.code ?? null,
              message: sqlError?.message ?? null,
              events: count.rows[0]?.count ?? -1,
            };
            console.log(
              `STATUS_CONTROL ${scenario.label} ${JSON.stringify(actual)}`,
            );
            expect.soft(actual, scenario.label).toMatchObject({
              emission: 'rejected',
              code: '42501',
              events: 0,
            });
          }),
        ),
        scenario.label,
      ).resolves.toBeUndefined();
    }
  }, 180_000);

  it('R-TIC-09 · admin commented en unidad y área común con payload derivado { commentId }', async () => {
    const scenarios: CommentScenario[] = [
      {
        label: 'commented positivo · unidad con UUID canónico',
        actorRole: 'admin',
        payloadMode: 'realWithSentinel',
        ticketUnitId: randomUUID(),
      },
      {
        label: 'commented positivo · área común con UUID en mayúsculas',
        actorRole: 'admin',
        payloadMode: 'uppercaseWithSentinel',
        ticketUnitId: null,
      },
    ];

    for (const scenario of scenarios) {
      const fixture = createCommentTicketFixture(scenario);
      const payload = createCommentPayload(fixture);
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            await seedCommentTicketFixture(admin, fixture);
            await expectCommentFixture(admin, fixture, payload);
            await expectEdiflowAppConnection(app);

            await inCommentedTransaction(app, fixture, () =>
              expectCommentedAccess(app, fixture),
            );
            const eventId = await inCommentedTransaction(app, fixture, () =>
              emitCommented(app, fixture, payload),
            );

            const stored = await admin.query<StoredEvent>(
              `SELECT id::text, org_id::text, building_id::text, unit_id::text,
                      actor_person_id::text, actor_kind::text, entity_type,
                      entity_id::text, action, payload
               FROM public.events
               WHERE id = $1`,
              [eventId],
            );
            expect(stored.rows).toEqual([
              {
                id: eventId,
                org_id: fixture.orgId,
                building_id: fixture.buildingId,
                unit_id: fixture.unitId,
                actor_person_id: fixture.personId,
                actor_kind: 'user',
                entity_type: 'ticket',
                entity_id: fixture.ticketId,
                action: 'commented',
                payload: { commentId: fixture.commentId },
              },
            ]);
          }),
        ),
        scenario.label,
      ).resolves.toBeUndefined();
    }
  }, 180_000);

  it('R-TIC-09 · control de preservación commented', async () => {
    const scenarios: CommentScenario[] = [
      {
        label: 'commented control (1) · commentId UUID inexistente',
        actorRole: 'admin',
        payloadMode: 'nonexistent',
        ticketUnitId: randomUUID(),
      },
      {
        label: 'commented control (2) · commentId mal formado',
        actorRole: 'admin',
        payloadMode: 'malformed',
        ticketUnitId: null,
      },
      {
        label: 'commented control (3) · commentId ausente',
        actorRole: 'admin',
        payloadMode: 'missing',
        ticketUnitId: randomUUID(),
      },
      {
        label: 'commented control (4) · commentId JSON no string',
        actorRole: 'admin',
        payloadMode: 'nonString',
        ticketUnitId: null,
      },
      {
        label: 'commented control (5) · comentario de otro ticket con mismo scope y autor',
        actorRole: 'admin',
        payloadMode: 'real',
        ticketUnitId: randomUUID(),
        otherTicket: true,
      },
      {
        label: 'commented control (6) · comentario del mismo ticket con otro autor',
        actorRole: 'admin',
        payloadMode: 'real',
        ticketUnitId: null,
        otherAuthor: true,
      },
      {
        label: 'commented control (7) · porter con turno, acceso, ticket y autoría válidos',
        actorRole: 'porter',
        payloadMode: 'real',
        ticketUnitId: randomUUID(),
      },
    ];

    for (const scenario of scenarios) {
      const fixture = createCommentTicketFixture(scenario);
      const payload = createCommentPayload(fixture);
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            await seedCommentTicketFixture(admin, fixture);
            await expectCommentFixture(admin, fixture, payload);
            await expectEdiflowAppConnection(app);

            await inCommentedTransaction(app, fixture, () =>
              expectCommentedAccess(app, fixture),
            );

            let emissionError: unknown = null;
            let emissionSucceeded = false;
            try {
              await inCommentedTransaction(app, fixture, () =>
                emitCommented(app, fixture, payload),
              );
              emissionSucceeded = true;
            } catch (error) {
              emissionError = error;
            }

            const count = await admin.query<{ count: number }>(
              `SELECT count(*)::int AS count
               FROM public.events
               WHERE entity_id IN ($1::uuid, $2::uuid)`,
              [fixture.ticketId, fixture.otherTicketId ?? fixture.ticketId],
            );
            const sqlError = emissionError as {
              code?: string;
              message?: string;
            } | null;
            const actual = {
              emission: emissionSucceeded ? 'succeeded' : 'rejected',
              code: sqlError?.code ?? null,
              message: sqlError?.message ?? null,
              events: count.rows[0]?.count ?? -1,
            };
            console.log(
              `COMMENTED_CONTROL ${scenario.label} ${JSON.stringify(actual)}`,
            );
            expect.soft(actual, scenario.label).toMatchObject({
              emission: 'rejected',
              code: '42501',
              events: 0,
            });
          }),
        ),
        scenario.label,
      ).resolves.toBeUndefined();
    }
  }, 180_000);

  it('R-TIC-09 · resident commented por membresía o ticket propio en unidad y área común', async () => {
    const scenarios: ResidentCommentedScenario[] = [
      {
        label: 'resident commented positivo (1) · unidad visible por membresía con ticket de otra persona',
        ticketUnitId: randomUUID(),
        membershipKind: 'vigente',
        ticketOwn: false,
        commentOwn: true,
        unitAccess: true,
        buildingAccess: true,
        ticketVisible: true,
      },
      {
        label: 'resident commented positivo (2) · unidad propia con membresía vencida',
        ticketUnitId: randomUUID(),
        membershipKind: 'vencida',
        ticketOwn: true,
        commentOwn: true,
        unitAccess: false,
        buildingAccess: false,
        ticketVisible: true,
      },
      {
        label: 'resident commented positivo (3) · área común propia sin membresía vigente',
        ticketUnitId: null,
        membershipKind: 'ausente',
        ticketOwn: true,
        commentOwn: true,
        unitAccess: null,
        buildingAccess: false,
        ticketVisible: true,
      },
    ];

    for (const scenario of scenarios) {
      const fixture = createResidentCommentedFixture(scenario);
      const payload = createResidentCommentedPayload(fixture);
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            await seedResidentCommentedFixture(admin, fixture);
            await expectResidentCommentedFixture(admin, fixture, payload);
            await expectEdiflowAppConnection(app);

            await inResidentCommentedTransaction(app, fixture, () =>
              expectResidentCommentedVisibility(app, fixture),
            );
            const eventId = await inResidentCommentedTransaction(
              app,
              fixture,
              () => emitResidentCommented(app, fixture, payload),
            );

            const stored = await admin.query<StoredEvent>(
              `SELECT id::text, org_id::text, building_id::text, unit_id::text,
                      actor_person_id::text, actor_kind::text, entity_type,
                      entity_id::text, action, payload
               FROM public.events
               WHERE id = $1`,
              [eventId],
            );
            expect(stored.rows).toEqual([
              {
                id: eventId,
                org_id: fixture.orgId,
                building_id: fixture.buildingId,
                unit_id: fixture.unitId,
                actor_person_id: fixture.personId,
                actor_kind: 'user',
                entity_type: 'ticket',
                entity_id: fixture.ticketId,
                action: 'commented',
                payload: { commentId: fixture.commentId },
              },
            ]);
          }),
        ),
        scenario.label,
      ).resolves.toBeUndefined();
    }
  }, 180_000);

  it('R-TIC-09 · control de preservación resident commented', async () => {
    const scenarios: ResidentCommentedScenario[] = [
      {
        label: 'resident commented control (1) · unidad ajena con membresía en otra unidad',
        ticketUnitId: randomUUID(),
        membershipKind: 'vigente',
        membershipInOtherUnit: true,
        ticketOwn: false,
        commentOwn: true,
        unitAccess: false,
        buildingAccess: true,
        ticketVisible: false,
      },
      {
        label: 'resident commented control (2) · área común ajena con membresía en el edificio',
        ticketUnitId: null,
        membershipKind: 'vigente',
        ticketOwn: false,
        commentOwn: true,
        unitAccess: null,
        buildingAccess: true,
        ticketVisible: false,
      },
      {
        label: 'resident commented control (3) · unidad visible con comentario de otra persona',
        ticketUnitId: randomUUID(),
        membershipKind: 'vigente',
        ticketOwn: false,
        commentOwn: false,
        unitAccess: true,
        buildingAccess: true,
        ticketVisible: true,
      },
      {
        label: 'resident commented control (4) · área común propia con comentario de otra persona',
        ticketUnitId: null,
        membershipKind: 'ausente',
        ticketOwn: true,
        commentOwn: false,
        unitAccess: null,
        buildingAccess: false,
        ticketVisible: true,
      },
    ];

    for (const scenario of scenarios) {
      const fixture = createResidentCommentedFixture(scenario);
      const payload = createResidentCommentedPayload(fixture);
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            await seedResidentCommentedFixture(admin, fixture);
            await expectResidentCommentedFixture(admin, fixture, payload);
            await expectEdiflowAppConnection(app);

            await inResidentCommentedTransaction(app, fixture, () =>
              expectResidentCommentedVisibility(app, fixture),
            );

            let emissionError: unknown = null;
            let emissionSucceeded = false;
            try {
              await inResidentCommentedTransaction(app, fixture, () =>
                emitResidentCommented(app, fixture, payload),
              );
              emissionSucceeded = true;
            } catch (error) {
              emissionError = error;
            }

            const count = await admin.query<{ count: number }>(
              `SELECT count(*)::int AS count
               FROM public.events
               WHERE entity_id = $1`,
              [fixture.ticketId],
            );
            const sqlError = emissionError as {
              code?: string;
              message?: string;
            } | null;
            const actual = {
              emission: emissionSucceeded ? 'succeeded' : 'rejected',
              code: sqlError?.code ?? null,
              message: sqlError?.message ?? null,
              events: count.rows[0]?.count ?? -1,
            };
            console.log(
              `RESIDENT_COMMENTED_CONTROL ${scenario.label} ${JSON.stringify(actual)}`,
            );
            expect.soft(actual, scenario.label).toMatchObject({
              emission: 'rejected',
              code: '42501',
              events: 0,
            });
          }),
        ),
        scenario.label,
      ).resolves.toBeUndefined();
    }
  }, 180_000);
});

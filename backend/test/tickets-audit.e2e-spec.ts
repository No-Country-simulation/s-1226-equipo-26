import { randomUUID } from 'node:crypto';

import { type Client } from 'pg';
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
  seedTicketScenario,
  UUID_PATTERN,
  VALID_MEMBERSHIP_WINDOW,
  VALID_SHIFT_WINDOW,
  withDisposableDatabase,
  withVerifiedActor,
  type ScenarioActorInput,
  type SeededActor,
  type TicketAppRole,
} from './helpers/tickets-rls.js';

const CANONICAL_COMMENT_ID = 'abcdefab-cdef-4abc-8def-abcdefabcdef';
const NONEXISTENT_COMMENT_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

type AuditAction = 'created' | 'assigned' | 'status_changed' | 'commented';
type TicketStatus = 'abierto' | 'en_curso' | 'resuelto';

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

async function emitTicketEvent(
  app: Client,
  params: {
    orgId: string;
    buildingId: string;
    unitId: string | null;
    actorPersonId: string;
    ticketId: string;
    action: AuditAction;
    payload?: Record<string, unknown>;
  },
): Promise<string> {
  const emitted = await app.query<{ id: string }>(
    `SELECT ediflow_private.emit_operational_event(
       $1::uuid, $2::uuid, $3::uuid, $4::uuid,
       'ticket'::text, $5::uuid, $6::text,
       $7::jsonb, NULL::uuid, NULL::uuid
     ) AS id`,
    [
      params.orgId,
      params.buildingId,
      params.unitId,
      params.actorPersonId,
      params.ticketId,
      params.action,
      JSON.stringify(params.payload ?? {}),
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

async function readStoredEvent(
  admin: Client,
  eventId: string,
): Promise<StoredEvent[]> {
  const result = await admin.query<StoredEvent>(
    `SELECT id::text, org_id::text, building_id::text, unit_id::text,
            actor_person_id::text, actor_kind::text, entity_type,
            entity_id::text, action, payload
     FROM public.events
     WHERE id = $1`,
    [eventId],
  );
  return result.rows;
}

async function expectActorScope(
  app: Client,
  orgId: string,
  buildingId: string,
  unitId: string | null,
  role: TicketAppRole,
  expected: { building: boolean; unit: boolean | null },
): Promise<void> {
  await expectBuildingAccess(app, orgId, buildingId, role, expected.building);
  if (unitId !== null && expected.unit !== null) {
    await expectUnitAccess(app, orgId, buildingId, unitId, role, expected.unit);
  }
}

async function expectRejectedEmission(
  admin: Client,
  app: Client,
  actor: SeededActor,
  label: string,
  entityIds: string[],
  emit: () => Promise<string>,
): Promise<void> {
  const { error, value } = await captureQueryError(() =>
    withVerifiedActor(app, actor, emit),
  );
  const count = await admin.query<{ count: number }>(
    `SELECT count(*)::int AS count
     FROM public.events
     WHERE entity_id = ANY($1::uuid[])`,
    [entityIds],
  );
  const sqlError = error as { code?: string; message?: string } | null;
  expect.soft(
    {
      emission: value !== null ? 'succeeded' : 'rejected',
      code: sqlError?.code ?? null,
      events: count.rows[0]?.count ?? -1,
    },
    label,
  ).toEqual({
    emission: 'rejected',
    code: '42501',
    events: 0,
  });
}

function actorWithActiveAccess(
  role: TicketAppRole,
  membershipUnitId: string | null,
): ScenarioActorInput {
  if (role === 'porter') {
    return { role, shift: VALID_SHIFT_WINDOW };
  }
  if (role === 'resident') {
    if (!membershipUnitId) {
      throw new Error('Resident requiere unidad de membresía');
    }
    return {
      role,
      membership: { unitId: membershipUnitId, ...VALID_MEMBERSHIP_WINDOW },
    };
  }
  return { role };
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
      const fx = await seedTicketScenario(admin, {
        label: 'T-03 admin created unidad',
        actor: { role: 'admin' },
        ticket: true,
      });

      const eventId = await withVerifiedActor(app, fx.actor, async () => {
        await expectBuildingAccess(app, fx.orgId, fx.buildingId, 'admin', true);
        return emitTicketEvent(app, {
          orgId: fx.orgId,
          buildingId: fx.buildingId,
          unitId: fx.unitId,
          actorPersonId: fx.actor.personId,
          ticketId: fx.ticketId,
          action: 'created',
        });
      });

      expect(await readStoredEvent(admin, eventId)).toEqual([
        {
          id: eventId,
          org_id: fx.orgId,
          building_id: fx.buildingId,
          unit_id: fx.unitId,
          actor_person_id: fx.actor.personId,
          actor_kind: 'user',
          entity_type: 'ticket',
          entity_id: fx.ticketId,
          action: 'created',
          payload: { type: 'incidente', priority: 'alta' },
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-09 · admin emite ticket created de área común con unit_id NULL y persiste evento sin unidad y payload { type, priority }', async () => {
    await withDisposableDatabase(async (admin, app) => {
      const fx = await seedTicketScenario(admin, {
        label: 'T-03 admin created área común',
        unit: null,
        actor: { role: 'admin' },
        ticket: true,
      });

      const eventId = await withVerifiedActor(app, fx.actor, async () => {
        await expectBuildingAccess(app, fx.orgId, fx.buildingId, 'admin', true);
        return emitTicketEvent(app, {
          orgId: fx.orgId,
          buildingId: fx.buildingId,
          unitId: null,
          actorPersonId: fx.actor.personId,
          ticketId: fx.ticketId,
          action: 'created',
        });
      });

      expect(await readStoredEvent(admin, eventId)).toEqual([
        {
          id: eventId,
          org_id: fx.orgId,
          building_id: fx.buildingId,
          unit_id: null,
          actor_person_id: fx.actor.personId,
          actor_kind: 'user',
          entity_type: 'ticket',
          entity_id: fx.ticketId,
          action: 'created',
          payload: { type: 'incidente', priority: 'alta' },
        },
      ]);
    });
  }, 180_000);

  it('R-TIC-09 · resident created con membresía vigente en unidad y área común', async () => {
    const unitId = randomUUID();
    const areaMembershipUnitId = randomUUID();
    const scenarios = [
      {
        label: 'resident created · unidad con membresía vigente',
        ticketUnitId: unitId as string | null,
        membershipUnitId: unitId,
        unitAccess: true as boolean | null,
        buildingAccess: true,
      },
      {
        label:
          'resident created · área común con membresía vigente en el edificio',
        ticketUnitId: null as string | null,
        membershipUnitId: areaMembershipUnitId,
        unitAccess: null as boolean | null,
        buildingAccess: true,
      },
    ];

    for (const scenario of scenarios) {
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            const extraUnits =
              scenario.membershipUnitId !== scenario.ticketUnitId
                ? [{ id: scenario.membershipUnitId, code: 'T03-M' }]
                : [];
            const fx = await seedTicketScenario(admin, {
              label: scenario.label,
              unit: scenario.ticketUnitId ? { id: scenario.ticketUnitId } : null,
              extraUnits,
              actor: {
                role: 'resident',
                membership: {
                  unitId: scenario.membershipUnitId,
                  ...VALID_MEMBERSHIP_WINDOW,
                },
              },
              ticket: true,
            });

            await withVerifiedActor(app, fx.actor, () =>
              expectActorScope(app, fx.orgId, fx.buildingId, fx.unitId, 'resident', {
                building: scenario.buildingAccess,
                unit: scenario.unitAccess,
              }),
            );
            const eventId = await withVerifiedActor(app, fx.actor, () =>
              emitTicketEvent(app, {
                orgId: fx.orgId,
                buildingId: fx.buildingId,
                unitId: fx.unitId,
                actorPersonId: fx.actor.personId,
                ticketId: fx.ticketId,
                action: 'created',
              }),
            );

            expect(await readStoredEvent(admin, eventId)).toEqual([
              {
                id: eventId,
                org_id: fx.orgId,
                building_id: fx.buildingId,
                unit_id: fx.unitId,
                actor_person_id: fx.actor.personId,
                actor_kind: 'user',
                entity_type: 'ticket',
                entity_id: fx.ticketId,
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
    const scenarios = [
      {
        label: 'control · resident sin membresía en la unidad destino',
        ticketUnitId: randomUUID() as string | null,
        membershipUnitId: randomUUID() as string | null,
        unitAccess: false as boolean | null,
        buildingAccess: true,
      },
      {
        label: 'control · resident sin membresías en el edificio de área común',
        ticketUnitId: null as string | null,
        membershipUnitId: null as string | null,
        unitAccess: null as boolean | null,
        buildingAccess: false,
      },
    ];

    for (const scenario of scenarios) {
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            const fx = await seedTicketScenario(admin, {
              label: scenario.label,
              unit: scenario.ticketUnitId ? { id: scenario.ticketUnitId } : null,
              extraUnits: scenario.membershipUnitId
                ? [{ id: scenario.membershipUnitId, code: 'T03-M' }]
                : [],
              actor: {
                role: 'resident',
                membership: scenario.membershipUnitId
                  ? {
                      unitId: scenario.membershipUnitId,
                      ...VALID_MEMBERSHIP_WINDOW,
                    }
                  : undefined,
              },
              ticket: true,
            });

            await withVerifiedActor(app, fx.actor, () =>
              expectActorScope(app, fx.orgId, fx.buildingId, fx.unitId, 'resident', {
                building: scenario.buildingAccess,
                unit: scenario.unitAccess,
              }),
            );

            await expectRejectedEmission(
              admin,
              app,
              fx.actor,
              scenario.label,
              [fx.ticketId],
              () =>
                emitTicketEvent(app, {
                  orgId: fx.orgId,
                  buildingId: fx.buildingId,
                  unitId: fx.unitId,
                  actorPersonId: fx.actor.personId,
                  ticketId: fx.ticketId,
                  action: 'created',
                }),
            );
          }),
        ),
        scenario.label,
      ).resolves.toBeUndefined();
    }
  }, 180_000);

  it('R-TIC-09 · control de preservación resident sin autoría del ticket', async () => {
    const unitId = randomUUID();
    const scenarios = [
      {
        label: 'autoría · unidad con acceso válido pero ticket de otra persona',
        ticketUnitId: unitId as string | null,
        membershipUnitId: unitId,
        unitAccess: true as boolean | null,
      },
      {
        label:
          'autoría · área común con acceso válido pero ticket de otra persona',
        ticketUnitId: null as string | null,
        membershipUnitId: randomUUID(),
        unitAccess: null as boolean | null,
      },
    ];

    for (const scenario of scenarios) {
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            const ticketAuthorId = randomUUID();
            const fx = await seedTicketScenario(admin, {
              label: scenario.label,
              unit: scenario.ticketUnitId ? { id: scenario.ticketUnitId } : null,
              extraUnits:
                scenario.membershipUnitId !== scenario.ticketUnitId
                  ? [{ id: scenario.membershipUnitId, code: 'T03-M' }]
                  : [],
              extraPeople: [{ id: ticketAuthorId }],
              actor: {
                role: 'resident',
                membership: {
                  unitId: scenario.membershipUnitId,
                  ...VALID_MEMBERSHIP_WINDOW,
                },
              },
              ticket: { createdByPersonId: ticketAuthorId },
            });

            expect(ticketAuthorId).not.toBe(fx.actor.personId);
            await withVerifiedActor(app, fx.actor, () =>
              expectActorScope(app, fx.orgId, fx.buildingId, fx.unitId, 'resident', {
                building: true,
                unit: scenario.unitAccess,
              }),
            );

            await expectRejectedEmission(
              admin,
              app,
              fx.actor,
              scenario.label,
              [fx.ticketId],
              () =>
                emitTicketEvent(app, {
                  orgId: fx.orgId,
                  buildingId: fx.buildingId,
                  unitId: fx.unitId,
                  actorPersonId: fx.actor.personId,
                  ticketId: fx.ticketId,
                  action: 'created',
                }),
            );
          }),
        ),
        scenario.label,
      ).resolves.toBeUndefined();
    }
  }, 180_000);

  it('R-TIC-09 · porter created con turno vigente en unidad y área común', async () => {
    const scenarios = [
      {
        label: 'porter created · unidad con turno vigente',
        ticketUnitId: randomUUID() as string | null,
        unitAccess: true as boolean | null,
      },
      {
        label: 'porter created · área común con turno vigente',
        ticketUnitId: null as string | null,
        unitAccess: null as boolean | null,
      },
    ];

    for (const scenario of scenarios) {
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            const fx = await seedTicketScenario(admin, {
              label: scenario.label,
              unit: scenario.ticketUnitId ? { id: scenario.ticketUnitId } : null,
              actor: { role: 'porter', shift: VALID_SHIFT_WINDOW },
              ticket: true,
            });

            await withVerifiedActor(app, fx.actor, () =>
              expectActorScope(app, fx.orgId, fx.buildingId, fx.unitId, 'porter', {
                building: true,
                unit: scenario.unitAccess,
              }),
            );
            const eventId = await withVerifiedActor(app, fx.actor, () =>
              emitTicketEvent(app, {
                orgId: fx.orgId,
                buildingId: fx.buildingId,
                unitId: fx.unitId,
                actorPersonId: fx.actor.personId,
                ticketId: fx.ticketId,
                action: 'created',
              }),
            );

            expect(await readStoredEvent(admin, eventId)).toEqual([
              {
                id: eventId,
                org_id: fx.orgId,
                building_id: fx.buildingId,
                unit_id: fx.unitId,
                actor_person_id: fx.actor.personId,
                actor_kind: 'user',
                entity_type: 'ticket',
                entity_id: fx.ticketId,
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
    const scenarios = [
      {
        label: 'porter control (a) · unidad sin turno vigente',
        ticketUnitId: randomUUID() as string | null,
        unitAccess: false as boolean | null,
        buildingAccess: false,
        shiftMode: 'expired' as const,
        otherAuthor: false,
      },
      {
        label: 'porter control (b) · área común sin turno',
        ticketUnitId: null as string | null,
        unitAccess: null as boolean | null,
        buildingAccess: false,
        shiftMode: 'none' as const,
        otherAuthor: false,
      },
      {
        label: 'porter control (c) · unidad con turno solo en otro edificio',
        ticketUnitId: randomUUID() as string | null,
        unitAccess: false as boolean | null,
        buildingAccess: false,
        shiftMode: 'otherBuilding' as const,
        otherAuthor: false,
      },
      {
        label: 'porter control (d) · área común con turno solo en otro edificio',
        ticketUnitId: null as string | null,
        unitAccess: null as boolean | null,
        buildingAccess: false,
        shiftMode: 'otherBuilding' as const,
        otherAuthor: false,
      },
      {
        label: 'porter control (e) · unidad con acceso pero autor distinto',
        ticketUnitId: randomUUID() as string | null,
        unitAccess: true as boolean | null,
        buildingAccess: true,
        shiftMode: 'valid' as const,
        otherAuthor: true,
      },
      {
        label: 'porter control (f) · área común con acceso pero autor distinto',
        ticketUnitId: null as string | null,
        unitAccess: null as boolean | null,
        buildingAccess: true,
        shiftMode: 'valid' as const,
        otherAuthor: true,
      },
    ];

    for (const scenario of scenarios) {
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            const otherBuildingId =
              scenario.shiftMode === 'otherBuilding' ? randomUUID() : null;
            const otherAuthorId = scenario.otherAuthor ? randomUUID() : null;
            const actor: ScenarioActorInput =
              scenario.shiftMode === 'none'
                ? { role: 'porter', staff: { isActive: true } }
                : scenario.shiftMode === 'expired'
                  ? { role: 'porter', shift: EXPIRED_SHIFT_WINDOW }
                  : scenario.shiftMode === 'otherBuilding'
                    ? {
                        role: 'porter',
                        shift: {
                          buildingId: otherBuildingId!,
                          ...VALID_SHIFT_WINDOW,
                        },
                      }
                    : { role: 'porter', shift: VALID_SHIFT_WINDOW };

            const fx = await seedTicketScenario(admin, {
              label: scenario.label,
              unit: scenario.ticketUnitId ? { id: scenario.ticketUnitId } : null,
              extraBuildings: otherBuildingId ? [{ id: otherBuildingId }] : [],
              extraPeople: otherAuthorId ? [{ id: otherAuthorId }] : [],
              actor,
              ticket: otherAuthorId
                ? { createdByPersonId: otherAuthorId }
                : true,
            });

            await withVerifiedActor(app, fx.actor, async () => {
              await expectActorScope(
                app,
                fx.orgId,
                fx.buildingId,
                fx.unitId,
                'porter',
                { building: scenario.buildingAccess, unit: scenario.unitAccess },
              );
              if (otherBuildingId) {
                await expectBuildingAccess(
                  app,
                  fx.orgId,
                  otherBuildingId,
                  'porter',
                  true,
                );
              }
            });

            await expectRejectedEmission(
              admin,
              app,
              fx.actor,
              scenario.label,
              [fx.ticketId],
              () =>
                emitTicketEvent(app, {
                  orgId: fx.orgId,
                  buildingId: fx.buildingId,
                  unitId: fx.unitId,
                  actorPersonId: fx.actor.personId,
                  ticketId: fx.ticketId,
                  action: 'created',
                }),
            );
          }),
        ),
        scenario.label,
      ).resolves.toBeUndefined();
    }
  }, 180_000);

  it('R-TIC-09 · admin assigned con responsable activo en unidad y área común', async () => {
    const scenarios = [
      {
        label: 'admin assigned · unidad con responsable activo',
        ticketUnitId: randomUUID() as string | null,
        unitAccess: true as boolean | null,
      },
      {
        label: 'admin assigned · área común con responsable activo',
        ticketUnitId: null as string | null,
        unitAccess: null as boolean | null,
      },
    ];

    for (const scenario of scenarios) {
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            const responsiblePersonId = randomUUID();
            const fx = await seedTicketScenario(admin, {
              label: scenario.label,
              unit: scenario.ticketUnitId ? { id: scenario.ticketUnitId } : null,
              extraPeople: [
                { id: responsiblePersonId, staff: { isActive: true } },
              ],
              actor: { role: 'admin' },
              ticket: { assignedToPersonId: responsiblePersonId },
            });

            await withVerifiedActor(app, fx.actor, () =>
              expectActorScope(app, fx.orgId, fx.buildingId, fx.unitId, 'admin', {
                building: true,
                unit: scenario.unitAccess,
              }),
            );
            const eventId = await withVerifiedActor(app, fx.actor, () =>
              emitTicketEvent(app, {
                orgId: fx.orgId,
                buildingId: fx.buildingId,
                unitId: fx.unitId,
                actorPersonId: fx.actor.personId,
                ticketId: fx.ticketId,
                action: 'assigned',
                payload: {
                  assignedToPersonId: responsiblePersonId,
                  ignored: 'no-debe-persistir',
                },
              }),
            );

            expect(await readStoredEvent(admin, eventId)).toEqual([
              {
                id: eventId,
                org_id: fx.orgId,
                building_id: fx.buildingId,
                unit_id: fx.unitId,
                actor_person_id: fx.actor.personId,
                actor_kind: 'user',
                entity_type: 'ticket',
                entity_id: fx.ticketId,
                action: 'assigned',
                payload: { assignedToPersonId: responsiblePersonId },
              },
            ]);
          }),
        ),
        scenario.label,
      ).resolves.toBeUndefined();
    }
  }, 180_000);

  it('R-TIC-09 · control de preservación admin assigned', async () => {
    type PayloadMode = 'real' | 'other' | 'missing' | 'malformed';
    const scenarios: Array<{
      label: string;
      actorRole: TicketAppRole;
      payloadMode: PayloadMode;
      rowAssigned: boolean;
      buildingAccess: boolean;
      deactivateBuilding?: boolean;
      ticketUnitId: string | null;
      unitAccess: boolean | null;
    }> = [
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
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            const responsiblePersonId = randomUUID();
            const alternatePersonId = randomUUID();
            const membershipUnitId =
              scenario.actorRole === 'resident'
                ? (scenario.ticketUnitId ?? randomUUID())
                : null;
            const extraPeople = [
              { id: responsiblePersonId, staff: { isActive: true } },
              ...(scenario.payloadMode === 'other'
                ? [{ id: alternatePersonId, staff: { isActive: true } }]
                : []),
            ];

            const fx = await seedTicketScenario(admin, {
              label: scenario.label,
              unit: scenario.ticketUnitId ? { id: scenario.ticketUnitId } : null,
              extraUnits:
                membershipUnitId && membershipUnitId !== scenario.ticketUnitId
                  ? [{ id: membershipUnitId, code: 'T03-M' }]
                  : [],
              extraPeople,
              actor: actorWithActiveAccess(scenario.actorRole, membershipUnitId),
              ticket: {
                assignedToPersonId: scenario.rowAssigned
                  ? responsiblePersonId
                  : null,
              },
            });

            if (scenario.deactivateBuilding) {
              await admin.query(
                'UPDATE public.buildings SET is_active = false WHERE id = $1',
                [fx.buildingId],
              );
            }

            const payload: Record<string, unknown> =
              scenario.payloadMode === 'real'
                ? { assignedToPersonId: responsiblePersonId }
                : scenario.payloadMode === 'other'
                  ? { assignedToPersonId: alternatePersonId }
                  : scenario.payloadMode === 'missing'
                    ? { ignored: 'no-debe-persistir' }
                    : { assignedToPersonId: 'not-a-uuid' };

            await withVerifiedActor(app, fx.actor, () =>
              expectActorScope(
                app,
                fx.orgId,
                fx.buildingId,
                fx.unitId,
                scenario.actorRole,
                { building: scenario.buildingAccess, unit: scenario.unitAccess },
              ),
            );

            await expectRejectedEmission(
              admin,
              app,
              fx.actor,
              scenario.label,
              [fx.ticketId],
              () =>
                emitTicketEvent(app, {
                  orgId: fx.orgId,
                  buildingId: fx.buildingId,
                  unitId: fx.unitId,
                  actorPersonId: fx.actor.personId,
                  ticketId: fx.ticketId,
                  action: 'assigned',
                  payload,
                }),
            );
          }),
        ),
        scenario.label,
      ).resolves.toBeUndefined();
    }
  }, 180_000);

  it('R-TIC-09 · admin status_changed en unidad y área común con payload derivado { fromStatus, toStatus }', async () => {
    const scenarios: Array<{
      label: string;
      rowStatus: TicketStatus;
      fromStatus: TicketStatus;
      toStatus: TicketStatus;
      ticketUnitId: string | null;
      unitAccess: boolean | null;
    }> = [
      {
        label: 'status_changed positivo · unidad abierto → en_curso',
        rowStatus: 'en_curso',
        fromStatus: 'abierto',
        toStatus: 'en_curso',
        ticketUnitId: randomUUID(),
        unitAccess: true,
      },
      {
        label: 'status_changed positivo · área común en_curso → resuelto',
        rowStatus: 'resuelto',
        fromStatus: 'en_curso',
        toStatus: 'resuelto',
        ticketUnitId: null,
        unitAccess: null,
      },
      {
        label: 'status_changed positivo · unidad abierto → resuelto',
        rowStatus: 'resuelto',
        fromStatus: 'abierto',
        toStatus: 'resuelto',
        ticketUnitId: randomUUID(),
        unitAccess: true,
      },
      {
        label: 'status_changed positivo · área común resuelto → en_curso',
        rowStatus: 'en_curso',
        fromStatus: 'resuelto',
        toStatus: 'en_curso',
        ticketUnitId: null,
        unitAccess: null,
      },
    ];

    for (const scenario of scenarios) {
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            const fx = await seedTicketScenario(admin, {
              label: scenario.label,
              unit: scenario.ticketUnitId ? { id: scenario.ticketUnitId } : null,
              actor: { role: 'admin' },
              ticket: {
                status: scenario.rowStatus,
                updatedAt: DEFAULT_TICKET_DATES.updatedAt,
                resolvedAt:
                  scenario.rowStatus === 'resuelto'
                    ? DEFAULT_TICKET_DATES.updatedAt
                    : null,
              },
            });

            await withVerifiedActor(app, fx.actor, () =>
              expectActorScope(app, fx.orgId, fx.buildingId, fx.unitId, 'admin', {
                building: true,
                unit: scenario.unitAccess,
              }),
            );
            const eventId = await withVerifiedActor(app, fx.actor, () =>
              emitTicketEvent(app, {
                orgId: fx.orgId,
                buildingId: fx.buildingId,
                unitId: fx.unitId,
                actorPersonId: fx.actor.personId,
                ticketId: fx.ticketId,
                action: 'status_changed',
                payload: {
                  fromStatus: scenario.fromStatus,
                  toStatus: scenario.toStatus,
                  ignored: 'no-debe-persistir',
                },
              }),
            );

            expect(await readStoredEvent(admin, eventId)).toEqual([
              {
                id: eventId,
                org_id: fx.orgId,
                building_id: fx.buildingId,
                unit_id: fx.unitId,
                actor_person_id: fx.actor.personId,
                actor_kind: 'user',
                entity_type: 'ticket',
                entity_id: fx.ticketId,
                action: 'status_changed',
                payload: {
                  fromStatus: scenario.fromStatus,
                  toStatus: scenario.rowStatus,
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
    const scenarios: Array<{
      label: string;
      actorRole: TicketAppRole;
      rowStatus: TicketStatus;
      payload: Record<string, unknown>;
      buildingAccess: boolean;
      deactivateBuilding?: boolean;
      ticketUnitId: string | null;
      unitAccess: boolean | null;
    }> = [
      {
        label: 'status_changed control (1) · toStatus distinta de la fila',
        actorRole: 'admin',
        rowStatus: 'en_curso',
        payload: { fromStatus: 'abierto', toStatus: 'resuelto' },
        buildingAccess: true,
        ticketUnitId: randomUUID(),
        unitAccess: true,
      },
      {
        label: 'status_changed control (2) · mismo estado fromStatus/toStatus/fila',
        actorRole: 'admin',
        rowStatus: 'en_curso',
        payload: { fromStatus: 'en_curso', toStatus: 'en_curso' },
        buildingAccess: true,
        ticketUnitId: null,
        unitAccess: null,
      },
      {
        label: 'status_changed control (3) · fromStatus fuera de catálogo',
        actorRole: 'admin',
        rowStatus: 'en_curso',
        payload: { fromStatus: 'cerrado', toStatus: 'en_curso' },
        buildingAccess: true,
        ticketUnitId: randomUUID(),
        unitAccess: true,
      },
      {
        label: 'status_changed control (4) · fromStatus ausente',
        actorRole: 'admin',
        rowStatus: 'en_curso',
        payload: { toStatus: 'en_curso' },
        buildingAccess: true,
        ticketUnitId: null,
        unitAccess: null,
      },
      {
        label: 'status_changed control (5) · toStatus ausente',
        actorRole: 'admin',
        rowStatus: 'en_curso',
        payload: { fromStatus: 'abierto' },
        buildingAccess: true,
        ticketUnitId: randomUUID(),
        unitAccess: true,
      },
      {
        label: 'status_changed control (6) · fromStatus JSON no string',
        actorRole: 'admin',
        rowStatus: 'en_curso',
        payload: { fromStatus: 123, toStatus: 'en_curso' },
        buildingAccess: true,
        ticketUnitId: null,
        unitAccess: null,
      },
      {
        label: 'status_changed control (7) · unidad con building inactive',
        actorRole: 'admin',
        rowStatus: 'en_curso',
        payload: { fromStatus: 'abierto', toStatus: 'en_curso' },
        buildingAccess: false,
        deactivateBuilding: true,
        ticketUnitId: randomUUID(),
        unitAccess: false,
      },
      {
        label: 'status_changed control (8) · área común con building inactive',
        actorRole: 'admin',
        rowStatus: 'en_curso',
        payload: { fromStatus: 'abierto', toStatus: 'en_curso' },
        buildingAccess: false,
        deactivateBuilding: true,
        ticketUnitId: null,
        unitAccess: null,
      },
      {
        label: 'status_changed control (9) · resident con acceso válido',
        actorRole: 'resident',
        rowStatus: 'en_curso',
        payload: { fromStatus: 'abierto', toStatus: 'en_curso' },
        buildingAccess: true,
        ticketUnitId: randomUUID(),
        unitAccess: true,
      },
      {
        label: 'status_changed control (10) · porter con acceso válido',
        actorRole: 'porter',
        rowStatus: 'resuelto',
        payload: { fromStatus: 'en_curso', toStatus: 'resuelto' },
        buildingAccess: true,
        ticketUnitId: null,
        unitAccess: null,
      },
      {
        label: 'status_changed control (11) · transición inválida en_curso → abierto',
        actorRole: 'admin',
        rowStatus: 'abierto',
        payload: { fromStatus: 'en_curso', toStatus: 'abierto' },
        buildingAccess: true,
        ticketUnitId: randomUUID(),
        unitAccess: true,
      },
      {
        label: 'status_changed control (12) · transición inválida resuelto → abierto',
        actorRole: 'admin',
        rowStatus: 'abierto',
        payload: { fromStatus: 'resuelto', toStatus: 'abierto' },
        buildingAccess: true,
        ticketUnitId: null,
        unitAccess: null,
      },
    ];

    for (const scenario of scenarios) {
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            const membershipUnitId =
              scenario.actorRole === 'resident'
                ? (scenario.ticketUnitId ?? randomUUID())
                : null;
            const fx = await seedTicketScenario(admin, {
              label: scenario.label,
              unit: scenario.ticketUnitId ? { id: scenario.ticketUnitId } : null,
              extraUnits:
                membershipUnitId && membershipUnitId !== scenario.ticketUnitId
                  ? [{ id: membershipUnitId, code: 'T03-M' }]
                  : [],
              actor: actorWithActiveAccess(scenario.actorRole, membershipUnitId),
              ticket: {
                status: scenario.rowStatus,
                updatedAt: DEFAULT_TICKET_DATES.updatedAt,
                resolvedAt:
                  scenario.rowStatus === 'resuelto'
                    ? DEFAULT_TICKET_DATES.updatedAt
                    : null,
              },
            });

            if (scenario.deactivateBuilding) {
              await admin.query(
                'UPDATE public.buildings SET is_active = false WHERE id = $1',
                [fx.buildingId],
              );
            }

            await withVerifiedActor(app, fx.actor, () =>
              expectActorScope(
                app,
                fx.orgId,
                fx.buildingId,
                fx.unitId,
                scenario.actorRole,
                { building: scenario.buildingAccess, unit: scenario.unitAccess },
              ),
            );

            await expectRejectedEmission(
              admin,
              app,
              fx.actor,
              scenario.label,
              [fx.ticketId],
              () =>
                emitTicketEvent(app, {
                  orgId: fx.orgId,
                  buildingId: fx.buildingId,
                  unitId: fx.unitId,
                  actorPersonId: fx.actor.personId,
                  ticketId: fx.ticketId,
                  action: 'status_changed',
                  payload: scenario.payload,
                }),
            );
          }),
        ),
        scenario.label,
      ).resolves.toBeUndefined();
    }
  }, 180_000);

  it('R-TIC-09 · admin commented en unidad y área común con payload derivado { commentId }', async () => {
    const scenarios = [
      {
        label: 'commented positivo · unidad con UUID canónico',
        ticketUnitId: randomUUID() as string | null,
        payload: {
          commentId: CANONICAL_COMMENT_ID,
          ignored: 'no-debe-persistir',
        },
      },
      {
        label: 'commented positivo · área común con UUID en mayúsculas',
        ticketUnitId: null as string | null,
        payload: {
          commentId: CANONICAL_COMMENT_ID.toUpperCase(),
          ignored: 'no-debe-persistir',
        },
      },
    ];

    for (const scenario of scenarios) {
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            const fx = await seedTicketScenario(admin, {
              label: scenario.label,
              unit: scenario.ticketUnitId ? { id: scenario.ticketUnitId } : null,
              actor: { role: 'admin' },
              ticket: true,
              comment: { id: CANONICAL_COMMENT_ID },
            });

            const eventId = await withVerifiedActor(app, fx.actor, () =>
              emitTicketEvent(app, {
                orgId: fx.orgId,
                buildingId: fx.buildingId,
                unitId: fx.unitId,
                actorPersonId: fx.actor.personId,
                ticketId: fx.ticketId,
                action: 'commented',
                payload: scenario.payload,
              }),
            );

            expect(await readStoredEvent(admin, eventId)).toEqual([
              {
                id: eventId,
                org_id: fx.orgId,
                building_id: fx.buildingId,
                unit_id: fx.unitId,
                actor_person_id: fx.actor.personId,
                actor_kind: 'user',
                entity_type: 'ticket',
                entity_id: fx.ticketId,
                action: 'commented',
                payload: { commentId: CANONICAL_COMMENT_ID },
              },
            ]);
          }),
        ),
        scenario.label,
      ).resolves.toBeUndefined();
    }
  }, 180_000);

  it('R-TIC-09 · control de preservación commented', async () => {
    const scenarios: Array<{
      label: string;
      actorRole: 'admin' | 'porter';
      payload: Record<string, unknown>;
      ticketUnitId: string | null;
      otherTicket?: boolean;
      otherAuthor?: boolean;
    }> = [
      {
        label: 'commented control (1) · commentId UUID inexistente',
        actorRole: 'admin',
        payload: { commentId: NONEXISTENT_COMMENT_ID },
        ticketUnitId: randomUUID(),
      },
      {
        label: 'commented control (2) · commentId mal formado',
        actorRole: 'admin',
        payload: { commentId: 'not-a-uuid' },
        ticketUnitId: null,
      },
      {
        label: 'commented control (3) · commentId ausente',
        actorRole: 'admin',
        payload: {},
        ticketUnitId: randomUUID(),
      },
      {
        label: 'commented control (4) · commentId JSON no string',
        actorRole: 'admin',
        payload: { commentId: 123 },
        ticketUnitId: null,
      },
      {
        label:
          'commented control (5) · comentario de otro ticket con mismo scope y autor',
        actorRole: 'admin',
        payload: { commentId: CANONICAL_COMMENT_ID },
        ticketUnitId: randomUUID(),
        otherTicket: true,
      },
      {
        label:
          'commented control (6) · comentario del mismo ticket con otro autor',
        actorRole: 'admin',
        payload: { commentId: CANONICAL_COMMENT_ID },
        ticketUnitId: null,
        otherAuthor: true,
      },
      {
        label:
          'commented control (7) · porter con turno, acceso, ticket y autoría válidos',
        actorRole: 'porter',
        payload: { commentId: CANONICAL_COMMENT_ID },
        ticketUnitId: randomUUID(),
      },
    ];

    for (const scenario of scenarios) {
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            const otherAuthorId = scenario.otherAuthor ? randomUUID() : null;
            const otherTicketId = scenario.otherTicket ? randomUUID() : null;
            const fx = await seedTicketScenario(admin, {
              label: scenario.label,
              unit: scenario.ticketUnitId ? { id: scenario.ticketUnitId } : null,
              extraPeople: otherAuthorId ? [{ id: otherAuthorId }] : [],
              actor:
                scenario.actorRole === 'porter'
                  ? { role: 'porter', shift: VALID_SHIFT_WINDOW }
                  : { role: 'admin' },
              ticket: true,
              comment: otherTicketId
                ? false
                : {
                    id: CANONICAL_COMMENT_ID,
                    authorPersonId: otherAuthorId ?? undefined,
                  },
              extra: otherTicketId
                ? async (seed, ctx) => {
                    await seed.ticket({
                      id: otherTicketId,
                      orgId: ctx.orgId,
                      buildingId: ctx.buildingId,
                      unitId: ctx.unitId,
                      createdByPersonId: ctx.actor.personId,
                      assignedToPersonId: null,
                      type: 'incidente',
                      priority: 'alta',
                      status: 'abierto',
                      title: 'Otro ticket commented T-03',
                      description: 'Ticket distinto para control (5)',
                      createdAt: DEFAULT_TICKET_DATES.createdAt,
                      updatedAt: DEFAULT_TICKET_DATES.createdAt,
                      slaDueAt: DEFAULT_TICKET_DATES.slaDueAt,
                      resolvedAt: null,
                    });
                    await seed.comment({
                      id: CANONICAL_COMMENT_ID,
                      orgId: ctx.orgId,
                      buildingId: ctx.buildingId,
                      unitId: ctx.unitId,
                      ticketId: otherTicketId,
                      authorPersonId: ctx.actor.personId,
                      content: 'Comentario en otro ticket',
                      createdAt: DEFAULT_TICKET_DATES.commentCreatedAt,
                    });
                  }
                : undefined,
            });

            if (scenario.actorRole === 'porter') {
              await withVerifiedActor(app, fx.actor, () =>
                expectActorScope(app, fx.orgId, fx.buildingId, fx.unitId, 'porter', {
                  building: true,
                  unit: scenario.ticketUnitId !== null ? true : null,
                }),
              );
            }

            await expectRejectedEmission(
              admin,
              app,
              fx.actor,
              scenario.label,
              otherTicketId ? [fx.ticketId, otherTicketId] : [fx.ticketId],
              () =>
                emitTicketEvent(app, {
                  orgId: fx.orgId,
                  buildingId: fx.buildingId,
                  unitId: fx.unitId,
                  actorPersonId: fx.actor.personId,
                  ticketId: fx.ticketId,
                  action: 'commented',
                  payload: scenario.payload,
                }),
            );
          }),
        ),
        scenario.label,
      ).resolves.toBeUndefined();
    }
  }, 180_000);

  it('R-TIC-09 · resident commented por membresía o ticket propio en unidad y área común', async () => {
    const scenarios = [
      {
        label:
          'resident commented positivo (1) · unidad visible por membresía con ticket de otra persona',
        ticketUnitId: randomUUID() as string | null,
        membershipKind: 'vigente' as const,
        ticketOwn: false,
        unitAccess: true as boolean | null,
        buildingAccess: true,
      },
      {
        label:
          'resident commented positivo (2) · unidad propia con membresía vencida',
        ticketUnitId: randomUUID() as string | null,
        membershipKind: 'vencida' as const,
        ticketOwn: true,
        unitAccess: false as boolean | null,
        buildingAccess: false,
      },
      {
        label:
          'resident commented positivo (3) · área común propia sin membresía vigente',
        ticketUnitId: null as string | null,
        membershipKind: 'ausente' as const,
        ticketOwn: true,
        unitAccess: null as boolean | null,
        buildingAccess: false,
      },
    ];

    for (const scenario of scenarios) {
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            const otherPersonId = scenario.ticketOwn ? null : randomUUID();
            const membershipUnitId =
              scenario.membershipKind === 'ausente'
                ? null
                : (scenario.ticketUnitId ?? randomUUID());
            const membershipWindow =
              scenario.membershipKind === 'vencida'
                ? EXPIRED_MEMBERSHIP_WINDOW
                : VALID_MEMBERSHIP_WINDOW;

            const fx = await seedTicketScenario(admin, {
              label: scenario.label,
              unit: scenario.ticketUnitId ? { id: scenario.ticketUnitId } : null,
              extraUnits:
                membershipUnitId && membershipUnitId !== scenario.ticketUnitId
                  ? [{ id: membershipUnitId, code: 'T03-M' }]
                  : [],
              extraPeople: otherPersonId ? [{ id: otherPersonId }] : [],
              actor: {
                role: 'resident',
                membership: membershipUnitId
                  ? { unitId: membershipUnitId, ...membershipWindow }
                  : undefined,
              },
              ticket: { createdByPersonId: otherPersonId ?? undefined },
              comment: { id: CANONICAL_COMMENT_ID },
            });

            await withVerifiedActor(app, fx.actor, async () => {
              await expectActorScope(
                app,
                fx.orgId,
                fx.buildingId,
                fx.unitId,
                'resident',
                { building: scenario.buildingAccess, unit: scenario.unitAccess },
              );
              const visible = await app.query<{ id: string }>(
                'SELECT id::text FROM public.tickets WHERE id = $1',
                [fx.ticketId],
              );
              expect(visible.rows).toEqual([{ id: fx.ticketId }]);
            });

            const eventId = await withVerifiedActor(app, fx.actor, () =>
              emitTicketEvent(app, {
                orgId: fx.orgId,
                buildingId: fx.buildingId,
                unitId: fx.unitId,
                actorPersonId: fx.actor.personId,
                ticketId: fx.ticketId,
                action: 'commented',
                payload: {
                  commentId: CANONICAL_COMMENT_ID,
                  ignored: 'no-debe-persistir',
                },
              }),
            );

            expect(await readStoredEvent(admin, eventId)).toEqual([
              {
                id: eventId,
                org_id: fx.orgId,
                building_id: fx.buildingId,
                unit_id: fx.unitId,
                actor_person_id: fx.actor.personId,
                actor_kind: 'user',
                entity_type: 'ticket',
                entity_id: fx.ticketId,
                action: 'commented',
                payload: { commentId: CANONICAL_COMMENT_ID },
              },
            ]);
          }),
        ),
        scenario.label,
      ).resolves.toBeUndefined();
    }
  }, 180_000);

  it('R-TIC-09 · control de preservación resident commented', async () => {
    const scenarios = [
      {
        label:
          'resident commented control (1) · unidad ajena con membresía en otra unidad',
        ticketUnitId: randomUUID() as string | null,
        membershipKind: 'vigente' as const,
        membershipInOtherUnit: true,
        ticketOwn: false,
        commentOwn: true,
        unitAccess: false as boolean | null,
        buildingAccess: true,
        ticketVisible: false,
      },
      {
        label:
          'resident commented control (2) · área común ajena con membresía en el edificio',
        ticketUnitId: null as string | null,
        membershipKind: 'vigente' as const,
        membershipInOtherUnit: false,
        ticketOwn: false,
        commentOwn: true,
        unitAccess: null as boolean | null,
        buildingAccess: true,
        ticketVisible: false,
      },
      {
        label:
          'resident commented control (3) · unidad visible con comentario de otra persona',
        ticketUnitId: randomUUID() as string | null,
        membershipKind: 'vigente' as const,
        membershipInOtherUnit: false,
        ticketOwn: false,
        commentOwn: false,
        unitAccess: true as boolean | null,
        buildingAccess: true,
        ticketVisible: true,
      },
      {
        label:
          'resident commented control (4) · área común propia con comentario de otra persona',
        ticketUnitId: null as string | null,
        membershipKind: 'ausente' as const,
        membershipInOtherUnit: false,
        ticketOwn: true,
        commentOwn: false,
        unitAccess: null as boolean | null,
        buildingAccess: false,
        ticketVisible: true,
      },
    ];

    for (const scenario of scenarios) {
      await expect.soft(
        runSubcase(scenario.label, () =>
          withDisposableDatabase(async (admin, app) => {
            const otherPersonId = randomUUID();
            const membershipUnitId =
              scenario.membershipKind === 'ausente'
                ? null
                : scenario.membershipInOtherUnit
                  ? randomUUID()
                  : (scenario.ticketUnitId ?? randomUUID());

            const fx = await seedTicketScenario(admin, {
              label: scenario.label,
              unit: scenario.ticketUnitId ? { id: scenario.ticketUnitId } : null,
              extraUnits:
                membershipUnitId && membershipUnitId !== scenario.ticketUnitId
                  ? [{ id: membershipUnitId, code: 'T03-M' }]
                  : [],
              extraPeople: [{ id: otherPersonId }],
              actor: {
                role: 'resident',
                membership: membershipUnitId
                  ? { unitId: membershipUnitId, ...VALID_MEMBERSHIP_WINDOW }
                  : undefined,
              },
              ticket: {
                createdByPersonId: scenario.ticketOwn ? undefined : otherPersonId,
              },
              comment: {
                id: CANONICAL_COMMENT_ID,
                authorPersonId: scenario.commentOwn ? undefined : otherPersonId,
              },
            });

            await withVerifiedActor(app, fx.actor, async () => {
              await expectActorScope(
                app,
                fx.orgId,
                fx.buildingId,
                fx.unitId,
                'resident',
                { building: scenario.buildingAccess, unit: scenario.unitAccess },
              );
              const visible = await app.query<{ id: string }>(
                'SELECT id::text FROM public.tickets WHERE id = $1',
                [fx.ticketId],
              );
              expect(visible.rows).toEqual(
                scenario.ticketVisible ? [{ id: fx.ticketId }] : [],
              );
            });

            await expectRejectedEmission(
              admin,
              app,
              fx.actor,
              scenario.label,
              [fx.ticketId],
              () =>
                emitTicketEvent(app, {
                  orgId: fx.orgId,
                  buildingId: fx.buildingId,
                  unitId: fx.unitId,
                  actorPersonId: fx.actor.personId,
                  ticketId: fx.ticketId,
                  action: 'commented',
                  payload: {
                    commentId: CANONICAL_COMMENT_ID,
                    ignored: 'no-debe-persistir',
                  },
                }),
            );
          }),
        ),
        scenario.label,
      ).resolves.toBeUndefined();
    }
  }, 180_000);
});

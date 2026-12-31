import { randomUUID } from 'node:crypto';

import { type INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { Client } from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { AppModule } from '../src/app.module.js';
import { SUPABASE_CLIENT } from '../src/config/supabase.provider.js';
import {
  createDisposableDatabase,
  dropDisposableDatabase,
  loadLocalDatabaseConfig,
  type DisposableDatabase,
} from './helpers/e2e-database.js';

// T-06 (R-TIC-05, R-TIC-06, R-TIC-07, R-TIC-09, R-TIC-10; plan §4.1/§4.4).
// E2E HTTP real contra PostgreSQL desechable con toda la cadena de
// migraciones, conexión ediflow_app sin BYPASSRLS y único doble
// SUPABASE_CLIENT.auth.getClaims. No se mockean PrismaService,
// RlsContextService, AuditService, AuthGuard ni RolesGuard.
//
// ROJO CERTIFICADO: con las rutas PATCH aún no registradas, las aserciones
// fallan por 404 de Nest (ruta inexistente), no por import roto.
//
// Cada test siembra sus propios tickets por SQL admin (fixtures), de modo
// que no hay dependencia de orden entre tests.

const ISSUER = 'http://127.0.0.1:54321/auth/v1';
const TEST_SECRET = 't06-test-only-secret-no-productivo-0123456789';

const TOKENS = {
  admin: 't06-admin-token',
  resident: 't06-resident-token',
  porter: 't06-porter-token',
  externalAdmin: 't06-external-admin-token',
} as const;

const ids = {
  org: randomUUID(),
  otherOrg: randomUUID(),
  building: randomUUID(),
  otherBuilding: randomUUID(),
  foreignBuilding: randomUUID(),
  unit: randomUUID(),
  foreignUnit: randomUUID(),
  adminPerson: randomUUID(),
  residentPerson: randomUUID(),
  porterPerson: randomUUID(),
  externalAdminPerson: randomUUID(),
  staffOkPerson: randomUUID(),
  staffOk2Person: randomUUID(),
  staffOtherBuildingPerson: randomUUID(),
  staffInactivePerson: randomUUID(),
  personInactivePerson: randomUUID(),
  noStaffPerson: randomUUID(),
  adminAccount: randomUUID(),
  residentAccount: randomUUID(),
  porterAccount: randomUUID(),
  externalAdminAccount: randomUUID(),
  adminAuth: randomUUID(),
  residentAuth: randomUUID(),
  porterAuth: randomUUID(),
  externalAdminAuth: randomUUID(),
  membership: randomUUID(),
  porterStaff: randomUUID(),
  porterShift: randomUUID(),
  staffOk: randomUUID(),
  staffOk2: randomUUID(),
  staffOtherBuilding: randomUUID(),
  staffInactive: randomUUID(),
  staffPersonInactive: randomUUID(),
};

const claimsByToken: Record<
  string,
  { sub: string; org: string; roles: string[] }
> = {
  [TOKENS.admin]: { sub: ids.adminAuth, org: ids.org, roles: ['admin'] },
  [TOKENS.resident]: { sub: ids.residentAuth, org: ids.org, roles: ['resident'] },
  [TOKENS.porter]: { sub: ids.porterAuth, org: ids.org, roles: ['porter'] },
  [TOKENS.externalAdmin]: {
    sub: ids.externalAdminAuth,
    org: ids.otherOrg,
    roles: ['admin'],
  },
};

interface TicketResponse {
  id: string;
  status: string;
  assignedToPersonId: string | null;
  resolvedAt: string | null;
  slaDueAt: string | null;
  slaState: string | null;
  updatedAt: string;
  priority: string;
}

interface TicketRow {
  id: string;
  status: string;
  assigned_to_person_id: string | null;
  resolved_at: Date | null;
  sla_due_at: Date | null;
  updated_at: Date;
}

interface EventRow {
  action: string;
  actor_person_id: string;
  org_id: string;
  building_id: string;
  unit_id: string | null;
  payload: Record<string, unknown>;
}

const HOUR = 3_600_000;

describe('T-06 · PATCH /tickets/:id/assign y /status (e2e)', () => {
  let db: DisposableDatabase | undefined;
  let admin: Client;
  let app: INestApplication<App>;
  let moduleFixture: TestingModule | undefined;

  const getClaims = vi.fn(async (token: string) => {
    const identity = claimsByToken[token];
    if (!identity) {
      return {
        data: null,
        error: { message: 'Invalid JWT', status: 401 },
      };
    }
    return {
      data: {
        claims: {
          sub: identity.sub,
          iss: ISSUER,
          aud: ['authenticated'],
          role: 'authenticated',
          exp: Math.floor(Date.now() / 1000) + 3600,
          org_id: identity.org,
          app_roles: identity.roles,
        },
      },
      error: null,
    };
  });

  beforeAll(async () => {
    const { directUrl } = loadLocalDatabaseConfig();
    const direct = new URL(directUrl);
    if (
      !['127.0.0.1', 'localhost'].includes(direct.hostname) ||
      direct.port !== '54322' ||
      direct.pathname !== '/postgres'
    ) {
      throw new Error(
        'T-06 sólo admite DIRECT_URL 127.0.0.1/localhost:54322/postgres',
      );
    }

    db = await createDisposableDatabase({ prefix: 'ediflow_t06' });
    admin = db.admin;

    await seedFixtures();

    vi.stubEnv('DATABASE_URL', db.appConnectionString);
    vi.stubEnv('SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 't06-test-only-service-role');
    vi.stubEnv('QR_SECRET', TEST_SECRET);
    vi.stubEnv('SUPABASE_JWT_ISSUER', ISSUER);

    moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(SUPABASE_CLIENT)
      .useValue({ auth: { getClaims } })
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  }, 180_000);

  afterAll(async () => {
    if (app) {
      await app.close().catch(() => undefined);
    } else {
      await moduleFixture?.close().catch(() => undefined);
    }
    await dropDisposableDatabase(db);
    vi.unstubAllEnvs();
  }, 180_000);

  async function seedFixtures(): Promise<void> {
    await admin.query('BEGIN');
    try {
      await admin.query(
        `INSERT INTO public.organizations (id, name)
         VALUES ($1, $2), ($3, $4)`,
        [ids.org, `T-06 ${ids.org}`, ids.otherOrg, `T-06 otra org ${ids.otherOrg}`],
      );
      await admin.query(
        `INSERT INTO public.roles (code, name, is_active) VALUES
         ('admin', 'Admin T-06', true),
         ('porter', 'Porter T-06', true),
         ('resident', 'Resident T-06', true)`,
      );
      await admin.query(
        `INSERT INTO public.buildings (id, org_id, name, address, is_active) VALUES
         ($1, $2, 'Edificio T-06 A1', 'Fixture', true),
         ($3, $2, 'Edificio T-06 A2', 'Fixture', true),
         ($4, $5, 'Edificio T-06 B1', 'Fixture', true)`,
        [ids.building, ids.org, ids.otherBuilding, ids.foreignBuilding, ids.otherOrg],
      );
      await admin.query(
        `INSERT INTO public.units (id, org_id, building_id, code, is_active) VALUES
         ($1, $2, $3, 'T06-U1', true),
         ($4, $5, $6, 'T06-EXT', true)`,
        [ids.unit, ids.org, ids.building, ids.foreignUnit, ids.otherOrg, ids.foreignBuilding],
      );
      await admin.query(
        `INSERT INTO public.people (id, org_id, full_name, is_active) VALUES
         ($1, $2, 'Admin T-06', true),
         ($3, $2, 'Residente T-06', true),
         ($4, $2, 'Porter T-06', true),
         ($5, $6, 'Admin otra org T-06', true),
         ($7, $2, 'Staff OK T-06', true),
         ($8, $2, 'Staff OK 2 T-06', true),
         ($9, $2, 'Staff otro edificio T-06', true),
         ($10, $2, 'Staff inactivo T-06', true),
         ($11, $2, 'Persona inactiva T-06', false),
         ($12, $2, 'Sin staff T-06', true)`,
        [
          ids.adminPerson, ids.org, ids.residentPerson, ids.porterPerson,
          ids.externalAdminPerson, ids.otherOrg, ids.staffOkPerson,
          ids.staffOk2Person, ids.staffOtherBuildingPerson,
          ids.staffInactivePerson, ids.personInactivePerson, ids.noStaffPerson,
        ],
      );
      await admin.query(
        `INSERT INTO public.accounts (id, org_id, person_id, auth_user_id, is_active, updated_at) VALUES
         ($1, $2, $3, $4, true, now()),
         ($5, $2, $6, $7, true, now()),
         ($8, $2, $9, $10, true, now()),
         ($11, $12, $13, $14, true, now())`,
        [
          ids.adminAccount, ids.org, ids.adminPerson, ids.adminAuth,
          ids.residentAccount, ids.residentPerson, ids.residentAuth,
          ids.porterAccount, ids.porterPerson, ids.porterAuth,
          ids.externalAdminAccount, ids.otherOrg, ids.externalAdminPerson, ids.externalAdminAuth,
        ],
      );
      await admin.query(
        `INSERT INTO public.account_roles (org_id, account_id, role_code) VALUES
         ($1, $2, 'admin'),
         ($1, $3, 'resident'),
         ($1, $4, 'porter'),
         ($5, $6, 'admin')`,
        [ids.org, ids.adminAccount, ids.residentAccount, ids.porterAccount, ids.otherOrg, ids.externalAdminAccount],
      );
      await admin.query(
        `INSERT INTO public.unit_memberships
         (id, org_id, building_id, unit_id, person_id, role, valid_from, valid_to)
         VALUES ($1, $2, $3, $4, $5, 'tenant', '2020-01-01', NULL)`,
        [ids.membership, ids.org, ids.building, ids.unit, ids.residentPerson],
      );
      await admin.query(
        `INSERT INTO public.staff (id, org_id, building_id, person_id, position, is_active) VALUES
         ($1, $2, $3, $4, 'Porteria', true),
         ($5, $2, $3, $6, 'Tecnico', true),
         ($7, $2, $3, $8, 'Tecnico', true),
         ($9, $2, $10, $11, 'Tecnico', true),
         ($12, $2, $3, $13, 'Tecnico', false),
         ($14, $2, $3, $15, 'Tecnico', true)`,
        [
          ids.porterStaff, ids.org, ids.building, ids.porterPerson,
          ids.staffOk, ids.staffOkPerson,
          ids.staffOk2, ids.staffOk2Person,
          ids.staffOtherBuilding, ids.otherBuilding, ids.staffOtherBuildingPerson,
          ids.staffInactive, ids.staffInactivePerson,
          ids.staffPersonInactive, ids.personInactivePerson,
        ],
      );
      await admin.query(
        `INSERT INTO public.shifts (id, org_id, building_id, staff_id, starts_at, ends_at)
         VALUES ($1, $2, $3, $4, now() - interval '1 hour', now() + interval '1 hour')`,
        [ids.porterShift, ids.org, ids.building, ids.porterStaff],
      );
      await admin.query('COMMIT');
    } catch (error) {
      await admin.query('ROLLBACK');
      throw error;
    }
  }

  function patchAssign(token: string, id: string, body: object) {
    return request(app.getHttpServer())
      .patch(`/tickets/${id}/assign`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  function patchStatus(token: string, id: string, body: object) {
    return request(app.getHttpServer())
      .patch(`/tickets/${id}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  async function seedTicket(fixture: {
    id: string;
    status?: string;
    priority?: string;
    assignedToPersonId?: string | null;
    resolvedAt?: string | null;
    slaDueAt?: string;
    orgId?: string;
    buildingId?: string;
    unitId?: string | null;
    createdByPersonId?: string;
  }): Promise<string> {
    const id = fixture.id;
    await admin.query(
      `INSERT INTO public.tickets
       (id, org_id, building_id, unit_id, created_by_person_id,
        type, priority, status, title, description,
        created_at, updated_at, sla_due_at, resolved_at, assigned_to_person_id)
       VALUES ($1, $2, $3, $4, $5, 'incidente', $6, $7, 'Seed T-06', 'Fixture',
               '2099-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', $8, $9, $10)`,
      [
        id,
        fixture.orgId ?? ids.org,
        fixture.buildingId ?? ids.building,
        fixture.unitId === undefined ? ids.unit : fixture.unitId,
        fixture.createdByPersonId ?? ids.adminPerson,
        fixture.priority ?? 'alta',
        fixture.status ?? 'abierto',
        fixture.slaDueAt ?? '2099-01-02T00:00:00.000Z',
        fixture.resolvedAt ?? null,
        fixture.assignedToPersonId ?? null,
      ],
    );
    return id;
  }

  async function readTicket(id: string): Promise<TicketRow> {
    const result = await admin.query<TicketRow>(
      `SELECT id, status::text AS status, assigned_to_person_id,
              resolved_at, sla_due_at, updated_at
       FROM public.tickets WHERE id = $1`,
      [id],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error(`Ticket ${id} no existe`);
    }
    return row;
  }

  async function readEvents(ticketId: string): Promise<EventRow[]> {
    const result = await admin.query<EventRow>(
      `SELECT action, actor_person_id, org_id, building_id, unit_id, payload
       FROM public.events
       WHERE entity_type = 'ticket' AND entity_id = $1
       ORDER BY action`,
      [ticketId],
    );
    return result.rows;
  }

  // ==========================================
  // AUTENTICACIÓN Y RBAC
  // ==========================================

  it('rechaza con 401 las solicitudes sin token', async () => {
    const id = randomUUID();
    await request(app.getHttpServer())
      .patch(`/tickets/${id}/assign`)
      .send({ assignedToPersonId: ids.staffOkPerson })
      .expect(401);
    await request(app.getHttpServer())
      .patch(`/tickets/${id}/status`)
      .send({ status: 'en_curso' })
      .expect(401);
  });

  it('R-TIC-05/06: resident y porter reciben 403 en assign y status', async () => {
    const id = await seedTicket({ id: randomUUID() });
    for (const token of [TOKENS.resident, TOKENS.porter]) {
      await patchAssign(token, id, {
        assignedToPersonId: ids.staffOkPerson,
      }).expect(403);
      await patchStatus(token, id, { status: 'en_curso' }).expect(403);
    }
    const row = await readTicket(id);
    expect(row.status).toBe('abierto');
    expect(row.assigned_to_person_id).toBeNull();
    expect(await readEvents(id)).toHaveLength(0);
  });

  // ==========================================
  // PATCH /tickets/:id/assign
  // ==========================================

  it('R-TIC-05/09: admin asigna staff activo del mismo edificio, no cambia el estado y emite assigned', async () => {
    const id = await seedTicket({ id: randomUUID(), status: 'abierto' });

    const response = await patchAssign(TOKENS.admin, id, {
      assignedToPersonId: ids.staffOkPerson,
    });
    expect(response.status).toBe(200);
    const ticket = response.body as TicketResponse;
    expect(ticket.assignedToPersonId).toBe(ids.staffOkPerson);
    expect(ticket.status).toBe('abierto');

    const row = await readTicket(id);
    expect(row.assigned_to_person_id).toBe(ids.staffOkPerson);
    expect(row.status).toBe('abierto');

    const events = await readEvents(id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: 'assigned',
      actor_person_id: ids.adminPerson,
      org_id: ids.org,
      building_id: ids.building,
      unit_id: ids.unit,
      payload: { assignedToPersonId: ids.staffOkPerson },
    });
  });

  it('R-TIC-05: reasignar A→B con otro staff válido del mismo edificio emite un nuevo assigned', async () => {
    const id = await seedTicket({
      id: randomUUID(),
      status: 'en_curso',
      assignedToPersonId: ids.staffOkPerson,
    });

    const response = await patchAssign(TOKENS.admin, id, {
      assignedToPersonId: ids.staffOk2Person,
    });
    expect(response.status).toBe(200);
    expect((response.body as TicketResponse).assignedToPersonId).toBe(
      ids.staffOk2Person,
    );
    expect((response.body as TicketResponse).status).toBe('en_curso');

    const events = await readEvents(id);
    expect(events).toHaveLength(1);
    expect(events[0].payload).toEqual({
      assignedToPersonId: ids.staffOk2Person,
    });
  });

  it.each([
    ['persona sin staff', ids.noStaffPerson],
    ['staff inactivo', ids.staffInactivePerson],
    ['persona inactiva con staff activo', ids.personInactivePerson],
    ['staff de otro edificio', ids.staffOtherBuildingPerson],
  ])(
    'R-TIC-05/10: asignar %s devuelve 400 sin evento y con la fila intacta',
    async (_label, personId) => {
      const id = await seedTicket({ id: randomUUID(), status: 'abierto' });
      const before = await readTicket(id);

      const response = await patchAssign(TOKENS.admin, id, {
        assignedToPersonId: personId,
      });
      expect(response.status).toBe(400);

      const after = await readTicket(id);
      expect(after.assigned_to_person_id).toBeNull();
      expect(after.status).toBe(before.status);
      expect(after.updated_at.getTime()).toBe(before.updated_at.getTime());
      expect(await readEvents(id)).toHaveLength(0);
    },
  );

  it('R-TIC-05/10: desasignar con null devuelve 400 (no existe en el MVP)', async () => {
    const id = await seedTicket({
      id: randomUUID(),
      assignedToPersonId: ids.staffOkPerson,
    });
    const response = await patchAssign(TOKENS.admin, id, {
      assignedToPersonId: null,
    });
    expect(response.status).toBe(400);
    const row = await readTicket(id);
    expect(row.assigned_to_person_id).toBe(ids.staffOkPerson);
    expect(await readEvents(id)).toHaveLength(0);
  });

  it('R-TIC-05: assign en ticket inexistente o de otra org devuelve 404', async () => {
    // 200 previo sobre un ticket visible: fija que la ruta existe y que
    // los 404 siguientes vienen de RLS, no de una ruta inexistente.
    const visible = await seedTicket({ id: randomUUID() });
    await patchAssign(TOKENS.admin, visible, {
      assignedToPersonId: ids.staffOkPerson,
    }).expect(200);

    await patchAssign(TOKENS.admin, randomUUID(), {
      assignedToPersonId: ids.staffOkPerson,
    }).expect(404);

    const foreign = await seedTicket({
      id: randomUUID(),
      orgId: ids.otherOrg,
      createdByPersonId: ids.externalAdminPerson,
      buildingId: ids.foreignBuilding,
      unitId: ids.foreignUnit,
    });
    await patchAssign(TOKENS.admin, foreign, {
      assignedToPersonId: ids.staffOkPerson,
    }).expect(404);
  });

  // ==========================================
  // PATCH /tickets/:id/status
  // ==========================================

  it('R-TIC-06/09: abierto → en_curso cambia el estado, conserva el SLA y emite status_changed', async () => {
    const id = await seedTicket({
      id: randomUUID(),
      status: 'abierto',
      slaDueAt: '2099-01-02T00:00:00.000Z',
    });

    const response = await patchStatus(TOKENS.admin, id, {
      status: 'en_curso',
    });
    expect(response.status).toBe(200);
    const ticket = response.body as TicketResponse;
    expect(ticket.status).toBe('en_curso');
    expect(ticket.resolvedAt).toBeNull();
    expect(ticket.slaDueAt).toBe('2099-01-02T00:00:00.000Z');

    const events = await readEvents(id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: 'status_changed',
      actor_person_id: ids.adminPerson,
      payload: { fromStatus: 'abierto', toStatus: 'en_curso' },
    });
  });

  it('R-TIC-06/07/09: abierto → resuelto directo es atómico: resolvedAt ahora, SLA detenido y evento', async () => {
    const id = await seedTicket({
      id: randomUUID(),
      status: 'abierto',
      slaDueAt: '2099-01-02T00:00:00.000Z',
    });

    const startedAt = Date.now();
    const response = await patchStatus(TOKENS.admin, id, {
      status: 'resuelto',
    });
    const finishedAt = Date.now();
    expect(response.status).toBe(200);
    const ticket = response.body as TicketResponse;
    expect(ticket.status).toBe('resuelto');
    expect(ticket.slaDueAt).toBe('2099-01-02T00:00:00.000Z');

    const resolvedAt = new Date(ticket.resolvedAt as string).getTime();
    expect(resolvedAt).toBeGreaterThanOrEqual(startedAt - 1000);
    expect(resolvedAt).toBeLessThanOrEqual(finishedAt + 1000);
    // SLA detenido: se evalúa contra resolvedAt ( muy anterior al vencimiento ).
    expect(ticket.slaState).toBe('resuelto_en_plazo');

    const row = await readTicket(id);
    expect(row.status).toBe('resuelto');
    expect(row.resolved_at).not.toBeNull();

    const events = await readEvents(id);
    expect(events).toHaveLength(1);
    expect(events[0].payload).toEqual({
      fromStatus: 'abierto',
      toStatus: 'resuelto',
    });
  });

  it('R-TIC-06: en_curso → resuelto también es válido', async () => {
    const id = await seedTicket({
      id: randomUUID(),
      status: 'en_curso',
      assignedToPersonId: ids.staffOkPerson,
    });
    const response = await patchStatus(TOKENS.admin, id, {
      status: 'resuelto',
    });
    expect(response.status).toBe(200);
    expect((response.body as TicketResponse).status).toBe('resuelto');
  });

  it('R-TIC-06/07/09: resuelto → en_curso (reapertura) limpia resolvedAt, reinicia el SLA completo y registra el actor', async () => {
    const id = await seedTicket({
      id: randomUUID(),
      status: 'resuelto',
      priority: 'alta',
      assignedToPersonId: ids.staffOkPerson,
      resolvedAt: '2099-01-01T12:00:00.000Z',
      slaDueAt: '2099-01-02T00:00:00.000Z',
    });

    const startedAt = Date.now();
    const response = await patchStatus(TOKENS.admin, id, {
      status: 'en_curso',
    });
    const finishedAt = Date.now();
    expect(response.status).toBe(200);
    const ticket = response.body as TicketResponse;
    expect(ticket.status).toBe('en_curso');
    expect(ticket.resolvedAt).toBeNull();
    expect(ticket.slaState).toBe('en_plazo');

    // Plazo completo nuevo (24 h por prioridad alta) desde la reapertura.
    const slaDueAt = new Date(ticket.slaDueAt as string).getTime();
    expect(slaDueAt).toBeGreaterThanOrEqual(startedAt + 24 * HOUR - 1000);
    expect(slaDueAt).toBeLessThanOrEqual(finishedAt + 24 * HOUR + 1000);

    const row = await readTicket(id);
    expect(row.resolved_at).toBeNull();

    const events = await readEvents(id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: 'status_changed',
      actor_person_id: ids.adminPerson,
      payload: { fromStatus: 'resuelto', toStatus: 'en_curso' },
    });
  });

  it.each([
    ['en_curso', 'abierto'],
    ['resuelto', 'abierto'],
    ['abierto', 'abierto'],
    ['en_curso', 'en_curso'],
    ['resuelto', 'resuelto'],
  ])(
    'R-TIC-06: transición %s → %s devuelve 409 sin evento y con la fila intacta',
    async (from, to) => {
      const id = await seedTicket({
        id: randomUUID(),
        status: from,
        assignedToPersonId:
          from === 'abierto' ? null : ids.staffOkPerson,
        resolvedAt: from === 'resuelto' ? '2099-01-01T12:00:00.000Z' : null,
      });
      const before = await readTicket(id);

      const response = await patchStatus(TOKENS.admin, id, { status: to });
      expect(response.status).toBe(409);

      const after = await readTicket(id);
      expect(after.status).toBe(before.status);
      expect(after.resolved_at?.getTime() ?? null).toBe(
        before.resolved_at?.getTime() ?? null,
      );
      expect(after.sla_due_at?.getTime() ?? null).toBe(
        before.sla_due_at?.getTime() ?? null,
      );
      expect(after.updated_at.getTime()).toBe(before.updated_at.getTime());
      expect(await readEvents(id)).toHaveLength(0);
    },
  );

  it('R-TIC-10: status fuera de catálogo devuelve 400', async () => {
    const id = await seedTicket({ id: randomUUID() });
    const response = await patchStatus(TOKENS.admin, id, {
      status: 'cerrado',
    });
    expect(response.status).toBe(400);
    expect(JSON.stringify(response.body)).toContain('status');
    expect(await readEvents(id)).toHaveLength(0);
  });

  it('R-TIC-06: status en ticket inexistente o de otra org devuelve 404', async () => {
    // 200 previo sobre un ticket visible: fija que la ruta existe y que
    // los 404 siguientes vienen de RLS, no de una ruta inexistente.
    const visible = await seedTicket({ id: randomUUID() });
    await patchStatus(TOKENS.admin, visible, {
      status: 'en_curso',
    }).expect(200);

    await patchStatus(TOKENS.admin, randomUUID(), {
      status: 'en_curso',
    }).expect(404);

    const foreign = await seedTicket({
      id: randomUUID(),
      orgId: ids.otherOrg,
      createdByPersonId: ids.externalAdminPerson,
      buildingId: ids.foreignBuilding,
      unitId: ids.foreignUnit,
    });
    await patchStatus(TOKENS.admin, foreign, {
      status: 'en_curso',
    }).expect(404);
  });

  it('R-TIC-09: si falla el emisor de auditoría la transición no persiste (rollback real)', async () => {
    const id = await seedTicket({ id: randomUUID(), status: 'abierto' });
    const before = await readTicket(id);

    const asOwner = async (sql: string) => {
      await admin.query('BEGIN');
      try {
        await admin.query(
          'SET LOCAL ROLE ediflow_operational_audit_writer',
        );
        await admin.query(sql);
        await admin.query('COMMIT');
      } catch (error) {
        await admin.query('ROLLBACK').catch(() => undefined);
        throw error;
      }
    };

    const emitFunction = `ediflow_private.emit_operational_event(
      uuid, uuid, uuid, uuid, text, uuid, text, jsonb, uuid, uuid
    )`;

    await asOwner(
      `REVOKE EXECUTE ON FUNCTION ${emitFunction} FROM ediflow_app`,
    );
    try {
      const response = await patchStatus(TOKENS.admin, id, {
        status: 'en_curso',
      });
      // Código y origen fijados: fallo del emisor = 500 de
      // infraestructura, no 404 de ruta ni 403 de ámbito ajeno.
      expect(response.status).toBe(500);
      expect(response.body.message).toContain('auditoría');
    } finally {
      await asOwner(
        `GRANT EXECUTE ON FUNCTION ${emitFunction} TO ediflow_app`,
      );
    }

    const after = await readTicket(id);
    expect(after.status).toBe(before.status);
    expect(after.updated_at.getTime()).toBe(before.updated_at.getTime());
    expect(await readEvents(id)).toHaveLength(0);
  });

  it('R-TIC-09: si falla el emisor de auditoría la asignación no persiste (rollback real)', async () => {
    const id = await seedTicket({ id: randomUUID(), status: 'abierto' });
    const before = await readTicket(id);

    const asOwner = async (sql: string) => {
      await admin.query('BEGIN');
      try {
        await admin.query(
          'SET LOCAL ROLE ediflow_operational_audit_writer',
        );
        await admin.query(sql);
        await admin.query('COMMIT');
      } catch (error) {
        await admin.query('ROLLBACK').catch(() => undefined);
        throw error;
      }
    };

    const emitFunction = `ediflow_private.emit_operational_event(
      uuid, uuid, uuid, uuid, text, uuid, text, jsonb, uuid, uuid
    )`;

    await asOwner(
      `REVOKE EXECUTE ON FUNCTION ${emitFunction} FROM ediflow_app`,
    );
    try {
      const response = await patchAssign(TOKENS.admin, id, {
        assignedToPersonId: ids.staffOkPerson,
      });
      // Mismo contrato que en create/status: fallo del emisor = 500.
      expect(response.status).toBe(500);
      expect(response.body.message).toContain('auditoría');
    } finally {
      await asOwner(
        `GRANT EXECUTE ON FUNCTION ${emitFunction} TO ediflow_app`,
      );
    }

    const after = await readTicket(id);
    expect(after.assigned_to_person_id).toBeNull();
    expect(after.updated_at.getTime()).toBe(before.updated_at.getTime());
    expect(await readEvents(id)).toHaveLength(0);
  });
});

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

// T-05 (R-TIC-01..04, R-TIC-07, R-TIC-09, R-TIC-10; plan §4.1/§4.2/§4.4).
// E2E HTTP real contra PostgreSQL desechable con toda la cadena de
// migraciones, conexión ediflow_app sin BYPASSRLS y único doble
// SUPABASE_CLIENT.auth.getClaims. No se mockean PrismaService,
// RlsContextService, AuditService, AuthGuard ni RolesGuard.
//
// ROJO CERTIFICADO: con las rutas aún no registradas, las aserciones de
// comportamiento fallan por 404 de Nest (ruta inexistente), no por import
// roto. La implementación real debe ejercitar controller, service,
// RlsContextService, PrismaService, RLS, triggers y emit_operational_event
// hasta verde.
//
//Decision de alcance (documentada en la entrega): los rechazos de ámbito en
// POST /tickets devuelven 403 uniforme (edificio/unidad inexistente, de otra
// org, sin membresía o sin turno) siguiendo el patrón anti-oráculo ya
// certificado en visits-create y porteria-today vía can_access_*;
// plan §4.1 listaba 404 para "inexistente" en creación, pero con RLS no es
// distinguible sin una función SECURITY DEFINER nueva (fuera de C-2).
// El 404 vive en GET/PATCH por id, donde RLS oculta la fila.

const ISSUER = 'http://127.0.0.1:54321/auth/v1';
const TEST_SECRET = 't05-test-only-secret-no-productivo-0123456789';

const TOKENS = {
  admin: 't05-admin-token',
  resident: 't05-resident-token',
  residentExpired: 't05-resident-expired-token',
  porter: 't05-porter-token',
  porterNoShift: 't05-porter-noshift-token',
  externalAdmin: 't05-external-admin-token',
} as const;

const ids = {
  org: randomUUID(),
  otherOrg: randomUUID(),
  building: randomUUID(),
  otherBuilding: randomUUID(),
  foreignBuilding: randomUUID(),
  unit: randomUUID(),
  otherUnit: randomUUID(),
  foreignUnit: randomUUID(),
  adminPerson: randomUUID(),
  residentPerson: randomUUID(),
  residentExpiredPerson: randomUUID(),
  porterPerson: randomUUID(),
  porterNoShiftPerson: randomUUID(),
  externalAdminPerson: randomUUID(),
  adminAccount: randomUUID(),
  residentAccount: randomUUID(),
  residentExpiredAccount: randomUUID(),
  porterAccount: randomUUID(),
  porterNoShiftAccount: randomUUID(),
  externalAdminAccount: randomUUID(),
  adminAuth: randomUUID(),
  residentAuth: randomUUID(),
  residentExpiredAuth: randomUUID(),
  porterAuth: randomUUID(),
  porterNoShiftAuth: randomUUID(),
  externalAdminAuth: randomUUID(),
  membership: randomUUID(),
  expiredMembership: randomUUID(),
  porterStaff: randomUUID(),
  porterNoShiftStaff: randomUUID(),
  porterShift: randomUUID(),
  porterNoShiftShift: randomUUID(),
};

const claimsByToken: Record<string, { sub: string; org: string; roles: string[] }> = {
  [TOKENS.admin]: { sub: ids.adminAuth, org: ids.org, roles: ['admin'] },
  [TOKENS.resident]: { sub: ids.residentAuth, org: ids.org, roles: ['resident'] },
  [TOKENS.residentExpired]: { sub: ids.residentExpiredAuth, org: ids.org, roles: ['resident'] },
  [TOKENS.porter]: { sub: ids.porterAuth, org: ids.org, roles: ['porter'] },
  [TOKENS.porterNoShift]: { sub: ids.porterNoShiftAuth, org: ids.org, roles: ['porter'] },
  [TOKENS.externalAdmin]: { sub: ids.externalAdminAuth, org: ids.otherOrg, roles: ['admin'] },
};

interface TicketResponse {
  id: string;
  orgId: string;
  buildingId: string;
  unitId: string | null;
  createdByPersonId: string;
  assignedToPersonId: string | null;
  type: string;
  priority: string;
  status: string;
  title: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  slaDueAt: string | null;
  resolvedAt: string | null;
  slaState: string | null;
}

interface TicketListResponse {
  items: TicketResponse[];
  total: number;
  page: number;
  pageSize: number;
}

interface EventRow {
  action: string;
  actor_person_id: string;
  actor_kind: string;
  org_id: string;
  building_id: string;
  unit_id: string | null;
  entity_type: string;
  entity_id: string;
  payload: Record<string, unknown>;
}

const HOUR = 3_600_000;

function createBody(changes: Record<string, unknown> = {}) {
  return {
    type: 'incidente',
    priority: 'alta',
    title: 'Fuga de agua T-05',
    description: 'Fuga en la cocina del T-05',
    unitId: ids.unit,
    ...changes,
  };
}

describe('T-05 · POST/GET /tickets (e2e)', () => {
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
        'T-05 sólo admite DIRECT_URL 127.0.0.1/localhost:54322/postgres',
      );
    }

    db = await createDisposableDatabase({ prefix: 'ediflow_t05' });
    admin = db.admin;

    const appSql = new Client({
      connectionString: db.appConnectionString,
    });
    await appSql.connect();
    const restricted = await appSql.query<{
      current_user: string;
      rls: boolean;
    }>(`
      SELECT current_user,
             row_security_active('public.tickets'::regclass) AS rls
    `);
    await appSql.end().catch(() => undefined);
    if (
      restricted.rows[0]?.current_user !== 'ediflow_app' ||
      restricted.rows[0]?.rls !== true
    ) {
      throw new Error('La conexión de prueba no es ediflow_app con RLS');
    }

    await seedFixtures();

    vi.stubEnv('DATABASE_URL', db.appConnectionString);
    vi.stubEnv('SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 't05-test-only-service-role');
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
        [ids.org, `T-05 ${ids.org}`, ids.otherOrg, `T-05 otra org ${ids.otherOrg}`],
      );
      await admin.query(
        `INSERT INTO public.roles (code, name, is_active) VALUES
         ('admin', 'Admin T-05', true),
         ('porter', 'Porter T-05', true),
         ('resident', 'Resident T-05', true)`,
      );
      await admin.query(
        `INSERT INTO public.buildings (id, org_id, name, address, is_active) VALUES
         ($1, $2, 'Edificio T-05 A1', 'Fixture', true),
         ($3, $2, 'Edificio T-05 A2', 'Fixture', true),
         ($4, $5, 'Edificio T-05 B1', 'Fixture', true)`,
        [ids.building, ids.org, ids.otherBuilding, ids.foreignBuilding, ids.otherOrg],
      );
      await admin.query(
        `INSERT INTO public.units (id, org_id, building_id, code, is_active) VALUES
         ($1, $2, $3, 'T05-U1', true),
         ($4, $2, $3, 'T05-U2', true),
         ($5, $6, $7, 'T05-EXT', true)`,
        [ids.unit, ids.org, ids.building, ids.otherUnit, ids.foreignUnit, ids.otherOrg, ids.foreignBuilding],
      );
      await admin.query(
        `INSERT INTO public.people (id, org_id, full_name, is_active) VALUES
         ($1, $2, 'Admin T-05', true),
         ($3, $2, 'Residente T-05', true),
         ($4, $2, 'Residente vencido T-05', true),
         ($5, $2, 'Porter T-05', true),
         ($6, $2, 'Porter sin turno T-05', true),
         ($7, $8, 'Admin otra org T-05', true)`,
        [
          ids.adminPerson, ids.org, ids.residentPerson, ids.residentExpiredPerson,
          ids.porterPerson, ids.porterNoShiftPerson, ids.externalAdminPerson, ids.otherOrg,
        ],
      );
      await admin.query(
        `INSERT INTO public.accounts (id, org_id, person_id, auth_user_id, is_active, updated_at) VALUES
         ($1, $2, $3, $4, true, now()),
         ($5, $2, $6, $7, true, now()),
         ($8, $2, $9, $10, true, now()),
         ($11, $2, $12, $13, true, now()),
         ($14, $2, $15, $16, true, now()),
         ($17, $18, $19, $20, true, now())`,
        [
          ids.adminAccount, ids.org, ids.adminPerson, ids.adminAuth,
          ids.residentAccount, ids.residentPerson, ids.residentAuth,
          ids.residentExpiredAccount, ids.residentExpiredPerson, ids.residentExpiredAuth,
          ids.porterAccount, ids.porterPerson, ids.porterAuth,
          ids.porterNoShiftAccount, ids.porterNoShiftPerson, ids.porterNoShiftAuth,
          ids.externalAdminAccount, ids.otherOrg, ids.externalAdminPerson, ids.externalAdminAuth,
        ],
      );
      await admin.query(
        `INSERT INTO public.account_roles (org_id, account_id, role_code) VALUES
         ($1, $2, 'admin'),
         ($1, $3, 'resident'),
         ($1, $4, 'resident'),
         ($1, $5, 'porter'),
         ($1, $6, 'porter'),
         ($7, $8, 'admin')`,
        [
          ids.org, ids.adminAccount, ids.residentAccount, ids.residentExpiredAccount,
          ids.porterAccount, ids.porterNoShiftAccount, ids.otherOrg, ids.externalAdminAccount,
        ],
      );
      // Membresía vigente (R1) y vencida (R2) en la misma unidad.
      await admin.query(
        `INSERT INTO public.unit_memberships
         (id, org_id, building_id, unit_id, person_id, role, valid_from, valid_to)
         VALUES
         ($1, $2, $3, $4, $5, 'tenant', '2020-01-01', NULL),
         ($6, $2, $3, $4, $7, 'tenant', '2020-01-01', '2020-06-01')`,
        [
          ids.membership, ids.org, ids.building, ids.unit, ids.residentPerson,
          ids.expiredMembership, ids.residentExpiredPerson,
        ],
      );
      await admin.query(
        `INSERT INTO public.staff (id, org_id, building_id, person_id, position, is_active) VALUES
         ($1, $2, $3, $4, 'Porteria', true),
         ($5, $2, $3, $6, 'Porteria', true)`,
        [
          ids.porterStaff, ids.org, ids.building, ids.porterPerson,
          ids.porterNoShiftStaff, ids.porterNoShiftPerson,
        ],
      );
      // Turno vigente para P1; turno ya vencido para P2.
      await admin.query(
        `INSERT INTO public.shifts (id, org_id, building_id, staff_id, starts_at, ends_at) VALUES
         ($1, $2, $3, $4, now() - interval '1 hour', now() + interval '1 hour'),
         ($5, $2, $3, $6, now() - interval '3 hours', now() - interval '1 hour')`,
        [
          ids.porterShift, ids.org, ids.building, ids.porterStaff,
          ids.porterNoShiftShift, ids.porterNoShiftStaff,
        ],
      );
      await admin.query('COMMIT');
    } catch (error) {
      await admin.query('ROLLBACK');
      throw error;
    }
  }

  function postTickets(token: string, body: object) {
    return request(app.getHttpServer())
      .post('/tickets')
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  function getTickets(token: string, query: Record<string, string> = {}) {
    return request(app.getHttpServer())
      .get('/tickets')
      .query(query)
      .set('Authorization', `Bearer ${token}`);
  }

  function getTicket(token: string, id: string) {
    return request(app.getHttpServer())
      .get(`/tickets/${id}`)
      .set('Authorization', `Bearer ${token}`);
  }

  async function counts(): Promise<{ tickets: number; events: number }> {
    const result = await admin.query<{ tickets: number; events: number }>(`
      SELECT
        (SELECT count(*)::int FROM public.tickets) AS tickets,
        (SELECT count(*)::int FROM public.events) AS events
    `);
    return result.rows[0];
  }

  async function readEvents(entityId: string): Promise<EventRow[]> {
    const result = await admin.query<EventRow>(
      `SELECT action, actor_person_id, actor_kind::text AS actor_kind,
              org_id, building_id, unit_id, entity_type, entity_id, payload
       FROM public.events
       WHERE entity_type = 'ticket' AND entity_id = $1
       ORDER BY action`,
      [entityId],
    );
    return result.rows;
  }

  async function seedTicket(fixture: {
    id: string;
    buildingId?: string;
    unitId: string | null;
    createdByPersonId: string;
    type?: string;
    priority?: string;
    status?: string;
    slaDueAt: string;
    resolvedAt?: string | null;
    orgId?: string;
    assignedToPersonId?: string | null;
  }): Promise<void> {
    await admin.query(
      `INSERT INTO public.tickets
       (id, org_id, building_id, unit_id, created_by_person_id,
        type, priority, status, title, description,
        created_at, updated_at, sla_due_at, resolved_at, assigned_to_person_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'Seed T-05', 'Fixture semeada',
               '2099-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', $9, $10, $11)`,
      [
        fixture.id,
        fixture.orgId ?? ids.org,
        fixture.buildingId ?? ids.building,
        fixture.unitId,
        fixture.createdByPersonId,
        fixture.type ?? 'incidente',
        fixture.priority ?? 'alta',
        fixture.status ?? 'abierto',
        fixture.slaDueAt,
        fixture.resolvedAt ?? null,
        fixture.assignedToPersonId ?? null,
      ],
    );
  }

  // ==========================================
  // AUTENTICACIÓN
  // ==========================================

  it('rechaza con 401 las solicitudes sin token', async () => {
    await request(app.getHttpServer()).post('/tickets').send(createBody()).expect(401);
    await request(app.getHttpServer()).get('/tickets').expect(401);
    await request(app.getHttpServer()).get(`/tickets/${randomUUID()}`).expect(401);
  });

  // ==========================================
  // POST /tickets · CREACIÓN
  // ==========================================

  it('R-TIC-01/07/09: resident crea los tres tipos en su unidad con SLA según prioridad y evento created derivado', async () => {
    const cases = [
      { type: 'incidente', priority: 'alta', hours: 24 },
      { type: 'mantenimiento', priority: 'media', hours: 72 },
      { type: 'solicitud', priority: 'baja', hours: 120 },
    ];

    for (const c of cases) {
      const response = await postTickets(
        TOKENS.resident,
        createBody({ type: c.type, priority: c.priority }),
      );
      expect(response.status).toBe(201);
      const ticket = response.body as TicketResponse;
      expect(ticket).toMatchObject({
        orgId: ids.org,
        buildingId: ids.building,
        unitId: ids.unit,
        createdByPersonId: ids.residentPerson,
        assignedToPersonId: null,
        type: c.type,
        priority: c.priority,
        status: 'abierto',
        resolvedAt: null,
        slaState: 'en_plazo',
      });
      // Autoridad temporal única: createdAt y slaDueAt salen del mismo now.
      const created = new Date(ticket.createdAt).getTime();
      const due = new Date(ticket.slaDueAt as string).getTime();
      expect(due - created).toBe(c.hours * HOUR);
      expect(ticket.updatedAt).toBe(ticket.createdAt);

      const events = await readEvents(ticket.id);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        action: 'created',
        actor_person_id: ids.residentPerson,
        actor_kind: 'user',
        org_id: ids.org,
        building_id: ids.building,
        unit_id: ids.unit,
        entity_type: 'ticket',
        entity_id: ticket.id,
        // El payload lo deriva el emisor desde la fila real, no del body.
        payload: { type: c.type, priority: c.priority },
      });
    }
  });

  it('R-TIC-02/09: área común por resident queda con unitId null y evento sin unidad', async () => {
    const response = await postTickets(
      TOKENS.resident,
      createBody({ unitId: undefined, buildingId: ids.building }),
    );
    expect(response.status).toBe(201);
    const ticket = response.body as TicketResponse;
    expect(ticket.unitId).toBeNull();
    expect(ticket.buildingId).toBe(ids.building);

    const events = await readEvents(ticket.id);
    expect(events).toHaveLength(1);
    expect(events[0].unit_id).toBeNull();
    expect(events[0].action).toBe('created');
  });

  it('R-TIC-02/04: área común por admin y por porter con turno también crea 201 con evento sin unidad', async () => {
    for (const token of [TOKENS.admin, TOKENS.porter]) {
      const response = await postTickets(
        token,
        createBody({ unitId: undefined, buildingId: ids.building, title: `Area comun ${token}` }),
      );
      expect(response.status).toBe(201);
      const ticket = response.body as TicketResponse;
      expect(ticket.unitId).toBeNull();
      const events = await readEvents(ticket.id);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ action: 'created', unit_id: null });
    }
  });

  it('R-TIC-04: porter con turno vigente crea en una unidad de su edificio', async () => {
    const response = await postTickets(TOKENS.porter, createBody({ title: 'Porter unit T-05' }));
    expect(response.status).toBe(201);
    const ticket = response.body as TicketResponse;
    expect(ticket).toMatchObject({
      unitId: ids.unit,
      createdByPersonId: ids.porterPerson,
      status: 'abierto',
    });
    const events = await readEvents(ticket.id);
    expect(events).toHaveLength(1);
    expect(events[0].actor_person_id).toBe(ids.porterPerson);
  });

  it('R-TIC-04: porter sin turno vigente recibe 403 en unidad y área común, sin escrituras ni eventos', async () => {
    const before = await counts();

    const unitAttempt = await postTickets(TOKENS.porterNoShift, createBody({ title: 'Sin turno unit' }));
    expect(unitAttempt.status).toBe(403);

    const commonAttempt = await postTickets(
      TOKENS.porterNoShift,
      createBody({ unitId: undefined, buildingId: ids.building, title: 'Sin turno comun' }),
    );
    expect(commonAttempt.status).toBe(403);

    expect(await counts()).toEqual(before);
  });

  it('R-TIC-03/RN-06: resident sin membresía en la unidad recibe 403 sin escrituras ni eventos', async () => {
    const before = await counts();
    const response = await postTickets(
      TOKENS.resident,
      createBody({ unitId: ids.otherUnit, title: 'Unidad ajena T-05' }),
    );
    expect(response.status).toBe(403);
    expect(await counts()).toEqual(before);
  });

  it('edificio inexistente y edificio de otra org reciben el mismo 403 (sin oráculo) y cero escrituras', async () => {
    const before = await counts();

    const missing = await postTickets(
      TOKENS.resident,
      createBody({ unitId: undefined, buildingId: randomUUID() }),
    );
    expect(missing.status).toBe(403);

    const foreign = await postTickets(
      TOKENS.resident,
      createBody({ unitId: undefined, buildingId: ids.foreignBuilding }),
    );
    expect(foreign.status).toBe(403);
    expect(foreign.body).toEqual(missing.body);

    expect(await counts()).toEqual(before);
  });

  it('R-TIC-03: admin crea en cualquier unidad de su organización', async () => {
    const response = await postTickets(
      TOKENS.admin,
      createBody({ unitId: ids.otherUnit, title: 'Admin en U2 T-05' }),
    );
    expect(response.status).toBe(201);
    const ticket = response.body as TicketResponse;
    expect(ticket).toMatchObject({
      buildingId: ids.building,
      unitId: ids.otherUnit,
      createdByPersonId: ids.adminPerson,
    });
  });

  it('R-TIC-02/10: buildingId que no coincide con la unidad se rechaza con 400', async () => {
    const before = await counts();
    const response = await postTickets(
      TOKENS.resident,
      createBody({ buildingId: ids.otherBuilding }),
    );
    expect(response.status).toBe(400);
    expect(await counts()).toEqual(before);
  });

  it.each([
    { changes: { type: 'otro' }, field: 'type' },
    { changes: { priority: 'urgente' }, field: 'priority' },
    { changes: { title: '   ' }, field: 'title' },
    { changes: { description: '' }, field: 'description' },
    { changes: { unitId: 'no-uuid' }, field: 'unitId' },
    { changes: { unitId: undefined, buildingId: undefined }, field: 'buildingId' },
  ])('R-TIC-10: payload inválido en $field devuelve 400 nombrando el campo y no escribe', async ({ changes, field }) => {
    const before = await counts();
    const response = await postTickets(TOKENS.resident, createBody(changes));
    expect(response.status).toBe(400);
    expect(JSON.stringify(response.body)).toContain(field);
    expect(await counts()).toEqual(before);
  });

  it('R-TIC-10: campo no permitido devuelve 400 y no escribe', async () => {
    const before = await counts();
    const response = await postTickets(
      TOKENS.resident,
      createBody({ status: 'resuelto' }),
    );
    expect(response.status).toBe(400);
    expect(await counts()).toEqual(before);
  });

  it('R-TIC-09: si falla el emisor de auditoría el ticket no persiste (rollback real)', async () => {
    const before = await counts();
    // Falla real inyectada a nivel de base (no es un mock): se revoca el
    // EXECUTE del emisor operativo para ediflow_app durante la llamada.
    // El owner de la función es ediflow_operational_audit_writer, así que
    // el REVOKE/GRANT se ejecuta con SET LOCAL ROLE sobre ese rol.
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
      const response = await postTickets(
        TOKENS.resident,
        createBody({ title: 'Rollback auditoria T-05' }),
      );
      // Código y origen fijados: un fallo del emisor es 500 de
      // infraestructura, no un 404 de ruta ni un 403 de ámbito ajeno.
      expect(response.status).toBe(500);
      expect(response.body.message).toContain('auditoría');
    } finally {
      await asOwner(
        `GRANT EXECUTE ON FUNCTION ${emitFunction} TO ediflow_app`,
      );
    }
    expect(await counts()).toEqual(before);
  });


  // ==========================================
  // GET /tickets · LISTADO
  // ==========================================

  it('R-TIC-03: porter recibe 403 en GET /tickets y GET /tickets/:id', async () => {
    await getTickets(TOKENS.porter).expect(403);
    await getTicket(TOKENS.porter, randomUUID()).expect(403);
  });

  it('R-TIC-01/03: resident lista solo lo suyo y lo de sus unidades vigentes, con filtro type', async () => {
    const own = await postTickets(TOKENS.resident, createBody({ title: 'Propio list T-05' }));
    expect(own.status).toBe(201);
    const ownId = (own.body as TicketResponse).id;

    // Ticket de otra unidad (U2) creado por admin: invisible para el resident.
    const foreignUnitTicket = randomUUID();
    await seedTicket({
      id: foreignUnitTicket,
      unitId: ids.otherUnit,
      createdByPersonId: ids.adminPerson,
      slaDueAt: '2099-01-02T00:00:00.000Z',
    });
    // Ticket de otra organización.
    const foreignOrgTicket = randomUUID();
    await seedTicket({
      id: foreignOrgTicket,
      orgId: ids.otherOrg,
      buildingId: ids.foreignBuilding,
      unitId: ids.foreignUnit,
      createdByPersonId: ids.externalAdminPerson,
      slaDueAt: '2099-01-02T00:00:00.000Z',
    });

    const list = await getTickets(TOKENS.resident);
    expect(list.status).toBe(200);
    const page = list.body as TicketListResponse;
    expect(page.page).toBe(1);
    expect(page.pageSize).toBe(20);
    const visibleIds = page.items.map((item) => item.id);
    expect(visibleIds).toContain(ownId);
    expect(visibleIds).not.toContain(foreignUnitTicket);
    expect(visibleIds).not.toContain(foreignOrgTicket);
    expect(page.total).toBe(page.items.length);

    const filtered = await getTickets(TOKENS.resident, { type: 'solicitud' });
    expect(filtered.status).toBe(200);
    const filteredPage = filtered.body as TicketListResponse;
    expect(filteredPage.items.every((item) => item.type === 'solicitud')).toBe(true);
    expect(filteredPage.items.map((item) => item.id)).not.toContain(ownId);
  });

  it('RN-29: resident con membresía vencida conserva la lectura de sus tickets propios y no ve los ajenos', async () => {
    const ownExpired = randomUUID();
    await seedTicket({
      id: ownExpired,
      unitId: ids.unit,
      createdByPersonId: ids.residentExpiredPerson,
      slaDueAt: '2099-01-02T00:00:00.000Z',
    });
    const otherInUnit = randomUUID();
    await seedTicket({
      id: otherInUnit,
      unitId: ids.unit,
      createdByPersonId: ids.adminPerson,
      slaDueAt: '2099-01-02T00:00:00.000Z',
    });

    const list = await getTickets(TOKENS.residentExpired);
    expect(list.status).toBe(200);
    const ids2 = (list.body as TicketListResponse).items.map((item) => item.id);
    expect(ids2).toContain(ownExpired);
    expect(ids2).not.toContain(otherInUnit);

    // Y en el detalle también: propio 200, ajeno 404.
    await getTicket(TOKENS.residentExpired, ownExpired).expect(200);
    await getTicket(TOKENS.residentExpired, otherInUnit).expect(404);
  });

  it('R-TIC-03: admin ve toda su organización y filtra por buildingId', async () => {
    const inA1 = randomUUID();
    await seedTicket({
      id: inA1,
      unitId: ids.unit,
      createdByPersonId: ids.adminPerson,
      slaDueAt: '2099-01-02T00:00:00.000Z',
    });
    const inA2 = randomUUID();
    await seedTicket({
      id: inA2,
      buildingId: ids.otherBuilding,
      unitId: null,
      createdByPersonId: ids.adminPerson,
      slaDueAt: '2099-01-02T00:00:00.000Z',
    });

    const all = await getTickets(TOKENS.admin);
    expect(all.status).toBe(200);
    const allIds = (all.body as TicketListResponse).items.map((item) => item.id);
    expect(allIds).toContain(inA1);
    expect(allIds).toContain(inA2);

    const onlyA2 = await getTickets(TOKENS.admin, { buildingId: ids.otherBuilding });
    expect(onlyA2.status).toBe(200);
    const onlyA2Ids = (onlyA2.body as TicketListResponse).items.map((item) => item.id);
    expect(onlyA2Ids).toContain(inA2);
    expect(onlyA2Ids).not.toContain(inA1);

    // El admin de otra org no ve nada de esta org.
    const external = await getTickets(TOKENS.externalAdmin);
    expect(external.status).toBe(200);
    const externalIds = (external.body as TicketListResponse).items.map((item) => item.id);
    expect(externalIds).not.toContain(inA1);
    expect(externalIds).not.toContain(inA2);
  });

  it('R-TIC-01/03: filtros status, priority, unitId y assignedToPersonId sobre el listado', async () => {
    // Edificio y unidades propios del test para aislar los conteos.
    const buildingId = randomUUID();
    const unitA = randomUUID();
    const unitB = randomUUID();
    await admin.query(
      `INSERT INTO public.buildings (id, org_id, name, address, is_active)
       VALUES ($1, $2, 'T-05 filtros', 'Fixture', true)`,
      [buildingId, ids.org],
    );
    await admin.query(
      `INSERT INTO public.units (id, org_id, building_id, code, is_active)
       VALUES ($1, $2, $3, 'T05-FA', true), ($4, $2, $3, 'T05-FB', true)`,
      [unitA, ids.org, buildingId, unitB],
    );

    const abiertoAlta = randomUUID();
    await seedTicket({
      id: abiertoAlta,
      buildingId,
      unitId: unitA,
      createdByPersonId: ids.adminPerson,
      status: 'abierto',
      priority: 'alta',
      slaDueAt: '2099-01-02T00:00:00.000Z',
    });
    const enCursoBajaAsignado = randomUUID();
    await seedTicket({
      id: enCursoBajaAsignado,
      buildingId,
      unitId: unitB,
      createdByPersonId: ids.adminPerson,
      status: 'en_curso',
      priority: 'baja',
      assignedToPersonId: ids.adminPerson,
      slaDueAt: '2099-01-02T00:00:00.000Z',
    });
    const resueltoMedia = randomUUID();
    await seedTicket({
      id: resueltoMedia,
      buildingId,
      unitId: null,
      createdByPersonId: ids.adminPerson,
      status: 'resuelto',
      priority: 'media',
      resolvedAt: '2099-01-01T12:00:00.000Z',
      slaDueAt: '2099-01-02T00:00:00.000Z',
    });

    const listIds = async (query: Record<string, string>) => {
      const res = await getTickets(TOKENS.admin, { buildingId, ...query });
      expect(res.status).toBe(200);
      return (res.body as TicketListResponse).items.map((item) => item.id);
    };

    expect(await listIds({ status: 'en_curso' })).toEqual([enCursoBajaAsignado]);
    expect(await listIds({ priority: 'baja' })).toEqual([enCursoBajaAsignado]);
    expect(await listIds({ unitId: unitA })).toEqual([abiertoAlta]);
    expect(await listIds({ assignedToPersonId: ids.adminPerson })).toEqual([
      enCursoBajaAsignado,
    ]);
    expect(
      await listIds({ status: 'resuelto', priority: 'media' }),
    ).toEqual([resueltoMedia]);
    expect(await listIds({ status: 'abierto' })).toEqual([abiertoAlta]);
  });

  it('R-TIC-03: paginación page/pageSize devuelve total correcto y páginas sin solapamiento', async () => {
    const buildingId = randomUUID();
    await admin.query(
      `INSERT INTO public.buildings (id, org_id, name, address, is_active)
       VALUES ($1, $2, 'T-05 paginacion', 'Fixture', true)`,
      [buildingId, ids.org],
    );

    const seeded: string[] = [];
    for (let i = 0; i < 3; i++) {
      const id = randomUUID();
      seeded.push(id);
      await seedTicket({
        id,
        buildingId,
        unitId: null,
        createdByPersonId: ids.adminPerson,
        slaDueAt: '2099-01-02T00:00:00.000Z',
      });
    }

    const page1 = await getTickets(TOKENS.admin, {
      buildingId,
      page: '1',
      pageSize: '2',
    });
    expect(page1.status).toBe(200);
    const body1 = page1.body as TicketListResponse;
    expect(body1.page).toBe(1);
    expect(body1.pageSize).toBe(2);
    expect(body1.total).toBe(3);
    expect(body1.items).toHaveLength(2);

    const page2 = await getTickets(TOKENS.admin, {
      buildingId,
      page: '2',
      pageSize: '2',
    });
    expect(page2.status).toBe(200);
    const body2 = page2.body as TicketListResponse;
    expect(body2.page).toBe(2);
    expect(body2.total).toBe(3);
    expect(body2.items).toHaveLength(1);

    const ids1 = body1.items.map((item) => item.id);
    const ids2 = body2.items.map((item) => item.id);
    expect(ids1.filter((id) => ids2.includes(id))).toHaveLength(0);
    expect([...ids1, ...ids2].sort()).toEqual([...seeded].sort());
  });

  it.each<{ query: Record<string, string>; field: string }>([
    { query: { status: 'cerrado' }, field: 'status' },
    { query: { pageSize: '101' }, field: 'pageSize' },
    { query: { page: '0' }, field: 'page' },
  ])('R-TIC-10: query inválida en $field devuelve 400 nombrando el campo', async ({ query, field }) => {
    const response = await getTickets(TOKENS.admin, query);
    expect(response.status).toBe(400);
    expect(JSON.stringify(response.body)).toContain(field);
  });

  // ==========================================
  // GET /tickets/:id · DETALLE
  // ==========================================

  it('R-TIC-07: el detalle deriva slaState en lectura (en_plazo, vencido y resuelto_en_plazo)', async () => {
    const created = await postTickets(TOKENS.resident, createBody({ title: 'Detalle sla T-05' }));
    expect(created.status).toBe(201);
    const createdId = (created.body as TicketResponse).id;

    const detail = await getTicket(TOKENS.resident, createdId);
    expect(detail.status).toBe(200);
    expect((detail.body as TicketResponse).slaState).toBe('en_plazo');

    const overdue = randomUUID();
    await seedTicket({
      id: overdue,
      unitId: ids.unit,
      createdByPersonId: ids.residentPerson,
      slaDueAt: '2020-01-02T00:00:00.000Z',
    });
    const overdueDetail = await getTicket(TOKENS.resident, overdue);
    expect(overdueDetail.status).toBe(200);
    expect((overdueDetail.body as TicketResponse).slaState).toBe('vencido');

    const resolved = randomUUID();
    await seedTicket({
      id: resolved,
      unitId: ids.unit,
      createdByPersonId: ids.residentPerson,
      status: 'resuelto',
      slaDueAt: '2099-01-02T00:00:00.000Z',
      resolvedAt: '2099-01-01T12:00:00.000Z',
    });
    const resolvedDetail = await getTicket(TOKENS.resident, resolved);
    expect(resolvedDetail.status).toBe(200);
    expect((resolvedDetail.body as TicketResponse).slaState).toBe('resuelto_en_plazo');
    expect((resolvedDetail.body as TicketResponse).resolvedAt).toBe('2099-01-01T12:00:00.000Z');
  });

  it('R-TIC-03: detalle de ticket ajeno, inexistente o de otra org devuelve 404', async () => {
    // 200 previo sobre un ticket visible: fija que la ruta existe y que
    // los 404 siguientes vienen de RLS, no de una ruta inexistente.
    const own = await postTickets(
      TOKENS.resident,
      createBody({ title: 'Visible para 404 T-05' }),
    );
    expect(own.status).toBe(201);
    await getTicket(TOKENS.resident, (own.body as TicketResponse).id).expect(200);

    const alien = randomUUID();
    await seedTicket({
      id: alien,
      unitId: ids.otherUnit,
      createdByPersonId: ids.adminPerson,
      slaDueAt: '2099-01-02T00:00:00.000Z',
    });

    await getTicket(TOKENS.resident, alien).expect(404);
    await getTicket(TOKENS.resident, randomUUID()).expect(404);

    const foreignOrg = randomUUID();
    await seedTicket({
      id: foreignOrg,
      orgId: ids.otherOrg,
      buildingId: ids.foreignBuilding,
      unitId: ids.foreignUnit,
      createdByPersonId: ids.externalAdminPerson,
      slaDueAt: '2099-01-02T00:00:00.000Z',
    });
    await getTicket(TOKENS.admin, foreignOrg).expect(404);
  });

  it('R-TIC-10: UUID de path mal formado devuelve 400', async () => {
    const response = await getTicket(TOKENS.admin, 'no-uuid');
    expect(response.status).toBe(400);
  });
});

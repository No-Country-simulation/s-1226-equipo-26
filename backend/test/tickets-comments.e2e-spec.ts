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

// T-07 (R-TIC-08, R-TIC-09, R-TIC-10; plan §4.1/§4.4).
// E2E HTTP real contra PostgreSQL desechable con toda la cadena de
// migraciones, conexión ediflow_app sin BYPASSRLS y único doble
// SUPABASE_CLIENT.auth.getClaims. No se mockean PrismaService,
// RlsContextService, AuditService, AuthGuard ni RolesGuard.
//
// Cada test siembra sus propios tickets/comentarios por SQL admin (fixtures),
// sin dependencia de orden entre tests.

const ISSUER = 'http://127.0.0.1:54321/auth/v1';
const TEST_SECRET = 't07-test-only-secret-no-productivo-0123456789';

const TOKENS = {
  admin: 't07-admin-token',
  resident: 't07-resident-token',
  residentOther: 't07-resident-other-token',
  residentExpired: 't07-resident-expired-token',
  porter: 't07-porter-token',
  externalAdmin: 't07-external-admin-token',
} as const;

const ids = {
  org: randomUUID(),
  otherOrg: randomUUID(),
  building: randomUUID(),
  foreignBuilding: randomUUID(),
  unit: randomUUID(),
  otherUnit: randomUUID(),
  foreignUnit: randomUUID(),
  adminPerson: randomUUID(),
  residentPerson: randomUUID(),
  residentOtherPerson: randomUUID(),
  residentExpiredPerson: randomUUID(),
  porterPerson: randomUUID(),
  externalAdminPerson: randomUUID(),
  adminAccount: randomUUID(),
  residentAccount: randomUUID(),
  residentOtherAccount: randomUUID(),
  residentExpiredAccount: randomUUID(),
  porterAccount: randomUUID(),
  externalAdminAccount: randomUUID(),
  adminAuth: randomUUID(),
  residentAuth: randomUUID(),
  residentOtherAuth: randomUUID(),
  residentExpiredAuth: randomUUID(),
  porterAuth: randomUUID(),
  externalAdminAuth: randomUUID(),
  membership: randomUUID(),
  otherMembership: randomUUID(),
  expiredMembership: randomUUID(),
  porterStaff: randomUUID(),
  porterShift: randomUUID(),
};

const claimsByToken: Record<
  string,
  { sub: string; org: string; roles: string[] }
> = {
  [TOKENS.admin]: { sub: ids.adminAuth, org: ids.org, roles: ['admin'] },
  [TOKENS.resident]: {
    sub: ids.residentAuth,
    org: ids.org,
    roles: ['resident'],
  },
  [TOKENS.residentOther]: {
    sub: ids.residentOtherAuth,
    org: ids.org,
    roles: ['resident'],
  },
  [TOKENS.residentExpired]: {
    sub: ids.residentExpiredAuth,
    org: ids.org,
    roles: ['resident'],
  },
  [TOKENS.porter]: { sub: ids.porterAuth, org: ids.org, roles: ['porter'] },
  [TOKENS.externalAdmin]: {
    sub: ids.externalAdminAuth,
    org: ids.otherOrg,
    roles: ['admin'],
  },
};

interface CommentResponse {
  id: string;
  ticketId: string;
  authorPersonId: string;
  content: string;
  createdAt: string;
}

interface TicketDetailComment {
  id: string;
  authorPersonId: string;
  content: string;
  createdAt: string;
}

interface TicketCommentRow {
  id: string;
  org_id: string;
  building_id: string;
  unit_id: string | null;
  ticket_id: string;
  author_person_id: string;
  content: string;
  created_at: Date;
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

describe('T-07 · POST /tickets/:id/comments y comments en GET /tickets/:id (e2e)', () => {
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
        'T-07 sólo admite DIRECT_URL 127.0.0.1/localhost:54322/postgres',
      );
    }

    db = await createDisposableDatabase({ prefix: 'ediflow_t07' });
    admin = db.admin;

    await seedFixtures();

    vi.stubEnv('DATABASE_URL', db.appConnectionString);
    vi.stubEnv('SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 't07-test-only-service-role');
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
        [ids.org, `T-07 ${ids.org}`, ids.otherOrg, `T-07 otra org ${ids.otherOrg}`],
      );
      await admin.query(
        `INSERT INTO public.roles (code, name, is_active) VALUES
         ('admin', 'Admin T-07', true),
         ('porter', 'Porter T-07', true),
         ('resident', 'Resident T-07', true)`,
      );
      await admin.query(
        `INSERT INTO public.buildings (id, org_id, name, address, is_active) VALUES
         ($1, $2, 'Edificio T-07 A1', 'Fixture', true),
         ($3, $4, 'Edificio T-07 B1', 'Fixture', true)`,
        [ids.building, ids.org, ids.foreignBuilding, ids.otherOrg],
      );
      await admin.query(
        `INSERT INTO public.units (id, org_id, building_id, code, is_active) VALUES
         ($1, $2, $3, 'T07-U1', true),
         ($4, $2, $3, 'T07-U2', true),
         ($5, $6, $7, 'T07-EXT', true)`,
        [
          ids.unit,
          ids.org,
          ids.building,
          ids.otherUnit,
          ids.foreignUnit,
          ids.otherOrg,
          ids.foreignBuilding,
        ],
      );
      await admin.query(
        `INSERT INTO public.people (id, org_id, full_name, is_active) VALUES
         ($1, $2, 'Admin T-07', true),
         ($3, $2, 'Residente T-07', true),
         ($4, $2, 'Otro Residente T-07', true),
         ($5, $2, 'Residente Vencido T-07', true),
         ($6, $2, 'Porter T-07', true),
         ($7, $8, 'Admin otra org T-07', true)`,
        [
          ids.adminPerson,
          ids.org,
          ids.residentPerson,
          ids.residentOtherPerson,
          ids.residentExpiredPerson,
          ids.porterPerson,
          ids.externalAdminPerson,
          ids.otherOrg,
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
          ids.residentOtherAccount, ids.residentOtherPerson, ids.residentOtherAuth,
          ids.residentExpiredAccount, ids.residentExpiredPerson, ids.residentExpiredAuth,
          ids.porterAccount, ids.porterPerson, ids.porterAuth,
          ids.externalAdminAccount, ids.otherOrg, ids.externalAdminPerson, ids.externalAdminAuth,
        ],
      );
      await admin.query(
        `INSERT INTO public.account_roles (org_id, account_id, role_code) VALUES
         ($1, $2, 'admin'),
         ($1, $3, 'resident'),
         ($1, $4, 'resident'),
         ($1, $5, 'resident'),
         ($1, $6, 'porter'),
         ($7, $8, 'admin')`,
        [
          ids.org,
          ids.adminAccount,
          ids.residentAccount,
          ids.residentOtherAccount,
          ids.residentExpiredAccount,
          ids.porterAccount,
          ids.otherOrg,
          ids.externalAdminAccount,
        ],
      );
      await admin.query(
        `INSERT INTO public.unit_memberships
         (id, org_id, building_id, unit_id, person_id, role, valid_from, valid_to) VALUES
         ($1, $2, $3, $4, $5, 'tenant', '2020-01-01', NULL),
         ($6, $2, $3, $7, $8, 'tenant', '2020-01-01', NULL),
         ($9, $2, $3, $4, $10, 'tenant', '2020-01-01', '2021-01-01')`,
        [
          ids.membership, ids.org, ids.building, ids.unit, ids.residentPerson,
          ids.otherMembership, ids.otherUnit, ids.residentOtherPerson,
          ids.expiredMembership, ids.residentExpiredPerson,
        ],
      );
      await admin.query(
        `INSERT INTO public.staff (id, org_id, building_id, person_id, position, is_active)
         VALUES ($1, $2, $3, $4, 'Porteria', true)`,
        [ids.porterStaff, ids.org, ids.building, ids.porterPerson],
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

  async function seedTicket(options: {
    id?: string;
    orgId?: string;
    buildingId?: string;
    unitId?: string | null;
    createdByPersonId?: string;
  } = {}): Promise<string> {
    const id = options.id ?? randomUUID();
    await admin.query(
      `INSERT INTO public.tickets (
        id, org_id, building_id, unit_id, created_by_person_id,
        type, priority, status, title, description,
        created_at, updated_at, sla_due_at
      ) VALUES (
        $1, $2, $3, $4, $5,
        'incidente', 'media', 'abierto', 'Ticket T-07', 'Detalle T-07',
        now(), now(), now() + interval '72 hours'
      )`,
      [
        id,
        options.orgId ?? ids.org,
        options.buildingId ?? ids.building,
        options.unitId === undefined ? ids.unit : options.unitId,
        options.createdByPersonId ?? ids.residentPerson,
      ],
    );
    return id;
  }

  async function seedComment(options: {
    id?: string;
    ticketId: string;
    orgId?: string;
    buildingId?: string;
    unitId?: string | null;
    authorPersonId: string;
    content: string;
    createdAt: string;
  }): Promise<string> {
    const id = options.id ?? randomUUID();
    await admin.query(
      `INSERT INTO public.ticket_comments (
        id, org_id, building_id, unit_id, ticket_id,
        author_person_id, content, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz)`,
      [
        id,
        options.orgId ?? ids.org,
        options.buildingId ?? ids.building,
        options.unitId === undefined ? ids.unit : options.unitId,
        options.ticketId,
        options.authorPersonId,
        options.content,
        options.createdAt,
      ],
    );
    return id;
  }

  async function readComments(ticketId: string): Promise<TicketCommentRow[]> {
    const { rows } = await admin.query<TicketCommentRow>(
      `SELECT id, org_id, building_id, unit_id, ticket_id,
              author_person_id, content, created_at
       FROM public.ticket_comments
       WHERE ticket_id = $1
       ORDER BY created_at ASC, id ASC`,
      [ticketId],
    );
    return rows;
  }

  async function readCommentEvents(ticketId: string): Promise<EventRow[]> {
    const { rows } = await admin.query<EventRow>(
      `SELECT action, actor_person_id, actor_kind, org_id, building_id,
              unit_id, entity_type, entity_id, payload
       FROM public.events
       WHERE entity_type = 'ticket'
         AND entity_id = $1
       ORDER BY occurred_at ASC, id ASC`,
      [ticketId],
    );
    return rows;
  }

  function postComment(token: string, ticketId: string, body: unknown) {
    return request(app.getHttpServer())
      .post(`/tickets/${ticketId}/comments`)
      .set('Authorization', `Bearer ${token}`)
      .send(body as object);
  }

  function getTicket(token: string, ticketId: string) {
    return request(app.getHttpServer())
      .get(`/tickets/${ticketId}`)
      .set('Authorization', `Bearer ${token}`);
  }

  it('R-TIC-08/R-TIC-09: admin comenta en ticket de unidad con trim, persistencia y evento commented', async () => {
    const ticketId = await seedTicket({ unitId: ids.unit });

    const response = await postComment(TOKENS.admin, ticketId, {
      content: '  Revisamos hoy por la tarde  ',
    });

    expect(response.status).toBe(201);
    const body = response.body as CommentResponse;
    expect(body.ticketId).toBe(ticketId);
    expect(body.authorPersonId).toBe(ids.adminPerson);
    expect(body.content).toBe('Revisamos hoy por la tarde');
    expect(body.id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(Number.isNaN(Date.parse(body.createdAt))).toBe(false);

    const rows = await readComments(ticketId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: body.id,
      org_id: ids.org,
      building_id: ids.building,
      unit_id: ids.unit,
      ticket_id: ticketId,
      author_person_id: ids.adminPerson,
      content: 'Revisamos hoy por la tarde',
    });

    const events = await readCommentEvents(ticketId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: 'commented',
      actor_person_id: ids.adminPerson,
      actor_kind: 'user',
      org_id: ids.org,
      building_id: ids.building,
      unit_id: ids.unit,
      entity_type: 'ticket',
      entity_id: ticketId,
      payload: { commentId: body.id },
    });
  });

  it('R-TIC-08/R-TIC-09: admin comenta en ticket de área común (unit_id NULL) y deja evento sin unidad', async () => {
    const ticketId = await seedTicket({
      unitId: null,
      createdByPersonId: ids.residentPerson,
    });

    const response = await postComment(TOKENS.admin, ticketId, {
      content: 'Cuadrilla asignada al lobby',
    });

    expect(response.status).toBe(201);
    const body = response.body as CommentResponse;
    expect(body.ticketId).toBe(ticketId);
    expect(body.authorPersonId).toBe(ids.adminPerson);

    const rows = await readComments(ticketId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.unit_id).toBeNull();

    const events = await readCommentEvents(ticketId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: 'commented',
      actor_person_id: ids.adminPerson,
      entity_type: 'ticket',
      entity_id: ticketId,
      unit_id: null,
      payload: { commentId: body.id },
    });
  });

  it('R-TIC-08/R-TIC-09: residente con membresía vigente comenta en ticket de su unidad', async () => {
    const ticketId = await seedTicket({
      unitId: ids.unit,
      createdByPersonId: ids.adminPerson,
    });

    const response = await postComment(TOKENS.resident, ticketId, {
      content: 'Confirmo que sigue la fuga',
    });

    expect(response.status).toBe(201);
    const body = response.body as CommentResponse;
    expect(body.authorPersonId).toBe(ids.residentPerson);

    const events = await readCommentEvents(ticketId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: 'commented',
      actor_person_id: ids.residentPerson,
      entity_id: ticketId,
      unit_id: ids.unit,
      payload: { commentId: body.id },
    });
  });

  it('R-TIC-08/R-TIC-09: residente con membresía vencida comenta en ticket propio y creador comenta en área común propia', async () => {
    const expiredOwnTicketId = await seedTicket({
      unitId: ids.unit,
      createdByPersonId: ids.residentExpiredPerson,
    });

    const resExpired = await postComment(
      TOKENS.residentExpired,
      expiredOwnTicketId,
      { content: 'Seguimiento de mi reporte previo' },
    );
    expect(resExpired.status).toBe(201);
    expect(resExpired.body.authorPersonId).toBe(ids.residentExpiredPerson);
    const expiredEvents = await readCommentEvents(expiredOwnTicketId);
    expect(expiredEvents).toHaveLength(1);
    expect(expiredEvents[0]).toMatchObject({
      action: 'commented',
      actor_person_id: ids.residentExpiredPerson,
      unit_id: ids.unit,
      payload: { commentId: resExpired.body.id },
    });

    const commonOwnTicketId = await seedTicket({
      unitId: null,
      createdByPersonId: ids.residentPerson,
    });
    const resCommon = await postComment(TOKENS.resident, commonOwnTicketId, {
      content: 'La luz del pasillo sigue parpadeando',
    });
    expect(resCommon.status).toBe(201);
    expect(resCommon.body.authorPersonId).toBe(ids.residentPerson);
    const commonEvents = await readCommentEvents(commonOwnTicketId);
    expect(commonEvents).toHaveLength(1);
    expect(commonEvents[0]).toMatchObject({
      action: 'commented',
      actor_person_id: ids.residentPerson,
      unit_id: null,
      payload: { commentId: resCommon.body.id },
    });
  });

  it('R-TIC-08: GET /tickets/:id devuelve comments en orden created_at ASC, id ASC con solo authorPersonId', async () => {
    const ticketWithoutComments = await seedTicket({ unitId: ids.unit });
    const emptyDetail = await getTicket(TOKENS.resident, ticketWithoutComments);
    expect(emptyDetail.status).toBe(200);
    expect(emptyDetail.body.comments).toEqual([]);

    const ticketId = await seedTicket({ unitId: ids.unit });
    const tieIdLow = '00000000-0000-4000-8000-000000000001';
    const tieIdHigh = '00000000-0000-4000-8000-000000000002';
    const thirdId = randomUUID();

    await seedComment({
      id: thirdId,
      ticketId,
      authorPersonId: ids.adminPerson,
      content: 'Tercero cronológico',
      createdAt: '2026-12-31T12:05:00.000Z',
    });
    await seedComment({
      id: tieIdHigh,
      ticketId,
      authorPersonId: ids.residentPerson,
      content: 'Empate ID mayor',
      createdAt: '2026-12-31T12:00:00.000Z',
    });
    await seedComment({
      id: tieIdLow,
      ticketId,
      authorPersonId: ids.adminPerson,
      content: 'Empate ID menor',
      createdAt: '2026-12-31T12:00:00.000Z',
    });

    const detail = await getTicket(TOKENS.resident, ticketId);
    expect(detail.status).toBe(200);
    const comments = detail.body.comments as TicketDetailComment[];
    expect(comments.map((c) => c.id)).toEqual([tieIdLow, tieIdHigh, thirdId]);
    expect(comments[0]).toMatchObject({
      id: tieIdLow,
      authorPersonId: ids.adminPerson,
      content: 'Empate ID menor',
      createdAt: '2026-12-31T12:00:00.000Z',
    });
    for (const comment of comments) {
      expect(Object.keys(comment).sort()).toEqual([
        'authorPersonId',
        'content',
        'createdAt',
        'id',
      ]);
    }
  });

  it('R-TIC-08/R-TIC-09: residente sin visibilidad, otra org o ticket inexistente reciben 404 sin escrituras ni eventos', async () => {
    const otherUnitTicket = await seedTicket({
      unitId: ids.otherUnit,
      createdByPersonId: ids.residentOtherPerson,
    });
    const otherCommonTicket = await seedTicket({
      unitId: null,
      createdByPersonId: ids.residentOtherPerson,
    });
    const foreignOrgTicket = await seedTicket({
      orgId: ids.otherOrg,
      buildingId: ids.foreignBuilding,
      unitId: ids.foreignUnit,
      createdByPersonId: ids.externalAdminPerson,
    });
    const missingTicket = randomUUID();

    // Confirma que el endpoint no devuelve 404 por ruta inexistente:
    const ownTicket = await seedTicket({ unitId: ids.unit });
    await postComment(TOKENS.resident, ownTicket, {
      content: 'Control positivo',
    }).expect(201);

    for (const [token, ticketId] of [
      [TOKENS.resident, otherUnitTicket],
      [TOKENS.resident, otherCommonTicket],
      [TOKENS.admin, foreignOrgTicket],
      [TOKENS.resident, missingTicket],
    ] as const) {
      const response = await postComment(token, ticketId, {
        content: 'Intento no autorizado',
      });
      expect(response.status).toBe(404);
      expect(await readComments(ticketId)).toHaveLength(0);
      expect(await readCommentEvents(ticketId)).toHaveLength(0);
    }
  });

  it('R-TIC-08/R-TIC-09: porter con turno vigente recibe 403 sin guardar comentario ni evento', async () => {
    const ticketId = await seedTicket({ unitId: ids.unit });

    const response = await postComment(TOKENS.porter, ticketId, {
      content: 'Portería intentando comentar',
    });

    expect(response.status).toBe(403);
    expect(await readComments(ticketId)).toHaveLength(0);
    expect(await readCommentEvents(ticketId)).toHaveLength(0);
  });

  it('R-TIC-10: entradas inválidas devuelven 400 nombrando el campo afectado sin escrituras ni eventos', async () => {
    const ticketId = await seedTicket({ unitId: ids.unit });

    for (const payload of [
      { content: '' },
      { content: '   ' },
      {},
      { content: 'Texto válido', extra: 'no permitido' },
    ]) {
      const response = await postComment(TOKENS.admin, ticketId, payload);
      expect(response.status).toBe(400);
      const text = JSON.stringify(response.body);
      expect(text).toMatch(/content|extra/);
    }

    const badIdResponse = await postComment(TOKENS.admin, 'no-es-uuid', {
      content: 'Comentario válido',
    });
    expect(badIdResponse.status).toBe(400);
    expect(JSON.stringify(badIdResponse.body)).toContain('id');

    expect(await readComments(ticketId)).toHaveLength(0);
    expect(await readCommentEvents(ticketId)).toHaveLength(0);
  });

  it('R-TIC-08: edición y borrado de comentarios no están expuestos por HTTP', async () => {
    const ticketId = await seedTicket({ unitId: ids.unit });
    const commentId = await seedComment({
      ticketId,
      authorPersonId: ids.adminPerson,
      content: 'Inmutable',
      createdAt: '2026-12-31T12:00:00.000Z',
    });

    await request(app.getHttpServer())
      .patch(`/tickets/${ticketId}/comments/${commentId}`)
      .set('Authorization', `Bearer ${TOKENS.admin}`)
      .send({ content: 'Editado' })
      .expect(404);

    await request(app.getHttpServer())
      .delete(`/tickets/${ticketId}/comments/${commentId}`)
      .set('Authorization', `Bearer ${TOKENS.admin}`)
      .expect(404);

    const rows = await readComments(ticketId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.content).toBe('Inmutable');
  });

  it('R-TIC-09: si falla el emisor de auditoría el comentario no persiste (rollback real)', async () => {
    const ticketId = await seedTicket({ unitId: ids.unit });

    const asOwner = async (sql: string) => {
      await admin.query('BEGIN');
      try {
        await admin.query('SET LOCAL ROLE ediflow_operational_audit_writer');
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
      const response = await postComment(TOKENS.admin, ticketId, {
        content: 'Debe revertirse si falla auditoría',
      });
      expect(response.status).toBe(500);
      expect(response.body.message).toContain('auditoría');
    } finally {
      await asOwner(
        `GRANT EXECUTE ON FUNCTION ${emitFunction} TO ediflow_app`,
      );
    }

    expect(await readComments(ticketId)).toHaveLength(0);
    expect(await readCommentEvents(ticketId)).toHaveLength(0);
  });
});

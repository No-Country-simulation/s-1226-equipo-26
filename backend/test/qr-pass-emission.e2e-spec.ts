import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { ConflictException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { parse } from 'dotenv';
import { Client, type QueryResult } from 'pg';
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
} from '../src/generated/prisma/client.js';
import type {
  AppRole,
} from '../src/models/auth-user.model.js';
import {
  AuditService,
} from '../src/services/audit.service.js';
import {
  QrPassEmissionConflictException,
  QrPassService,
  type QrPassEntropySource,
} from '../src/services/qr-passes.service.js';
import {
  RlsContextService,
} from '../src/services/rls-context.service.js';

// T-11 (R-ACC-06, R-ACC-07; plan §5.2/§5.4; tasks.md v0.4). Pruebas de
// aceptación por el borde real: RlsContextService.run +
// QrPassService.emitir(tx) + función SQL real sobre base desechable.
// Los casos negativos SQL exigen SQLSTATE 42501 expresamente y leen de
// vuelta con admin: no pueden quedar verdes por un rechazo genérico.
//
// Límite de verificación: aquí se observan atomicidad, resultado y reintento
// en la misma tx. «Sin relectura del evento» y «no captura de excepciones de
// unicidad» se revisarán en el diff/código y por atacante-producto; no se
// fingen aserciones que estos tests no pueden distinguir.
//
// Material determinista: los literales esperados (token, hashes, código
// manual) se derivan del contrato plan §5.2 con el TEST_SECRET de abajo y
// passId/nonce fijos, y se verificaron con DOS implementaciones HMAC
// independientes (node:crypto y openssl). No se calcula la expectativa con
// el código de producción ni con un helper que pueda compartir su bug.
//
// Colisiones: se siembran filas reales que chocan en token_hash, nonce y
// (org_id, manual_code_hash) con el material de intentos concretos. El
// setup privilegiado usa el patrón transaccional existente de T-03/T-05
// (trigger de emisión deshabilitado SOLO dentro de la tx de setup y
// rehabilitado antes del COMMIT; si falla, ROLLBACK revierte todo,
// decisión Kevin 2026-12-21). No se agregan excepciones a guards de
// producción ni se debilita ninguna restricción única.
//
// Base desechable: DIRECT_URL solo local (127.0.0.1/localhost:54322/
// postgres, validado por assertLocalDatabase), CREATE DATABASE con nombre
// único, cadena completa de migraciones, conexión real como ediflow_app
// con EDIFLOW_APP_DB_PASSWORD y DROP DATABASE WITH (FORCE) en afterAll.
// Nunca se usa ni migra la base postgres principal.

// Secret SOLO de test (no productivo, no es el QR_SECRET del entorno):
// permite anclar los literales del contrato sin leer secretos reales.
const TEST_SECRET = 't11-test-only-secret-no-productivo-0123456789';

const ids = {
  org: randomUUID(),
  otherOrg: randomUUID(),
  building: randomUUID(),
  unit: randomUUID(),
  blockedUnit: randomUUID(),
  residentPerson: randomUUID(),
  residentAccount: randomUUID(),
  residentAuth: randomUUID(),
  otherPerson: randomUUID(),
  otherAccount: randomUUID(),
  otherAuth: randomUUID(),
  membership: randomUUID(),
  visit1: randomUUID(),
  visit2: randomUUID(),
  visit3: randomUUID(),
  visitB: randomUUID(),
  visitC: randomUUID(),
  visit4: randomUUID(),
  visitFloor: randomUUID(),
  visitTx: randomUUID(),
  visitCrossOrg: randomUUID(),
  visitCrossUnit: randomUUID(),
  visitNullable: randomUUID(),
};

interface Claims {
  sub: string;
  orgId: string;
  roles: string[];
}

const residentClaims: Claims = {
  sub: ids.residentAuth,
  orgId: ids.org,
  roles: ['resident'],
};

const otherClaims: Claims = {
  sub: ids.otherAuth,
  orgId: ids.otherOrg,
  roles: ['resident'],
};

const residentIdentity = {
  authUserId: ids.residentAuth,
  orgId: ids.org,
  roles: ['resident'] as AppRole[],
};

// Fuente determinista inyectada por el seam QrPassEntropySource. Devuelve
// los passId/nonce en orden y, si la producción consume de más, un
// centinela distinto: un passId regenerado en cada reintento o un intento
// extra rompen las aserciones en vez de pasar desapercibidos. No mockea la
// regla de dominio (derivación, reintento y unicidad siguen siendo reales).
class SequenceEntropy implements QrPassEntropySource {
  private passIdIndex = 0;
  private nonceIndex = 0;

  constructor(
    private readonly passIds: string[],
    private readonly nonces: string[],
  ) {}

  newPassId(): string {
    const value = this.passIds[this.passIdIndex];
    this.passIdIndex += 1;
    if (value === undefined) {
      throw new Error('SequenceEntropy: passId inesperado');
    }
    return value;
  }

  newNonce(): string {
    const value = this.nonces[this.nonceIndex];
    this.nonceIndex += 1;
    if (value === undefined) {
      throw new Error('SequenceEntropy: nonce inesperado');
    }
    return value;
  }
}

describe('T-11 · R-ACC-06/R-ACC-07 · emisión de pase QR firmado', () => {
  let root: Client;
  let admin: Client;
  let appSql: Client;
  let app: PrismaClient;
  let rls: RlsContextService;
  let databaseName: string;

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

    root = new Client({ connectionString: directUrl });
    await root.connect();

    databaseName = `ediflow_t11_${randomUUID().replaceAll('-', '')}`;
    await root.query(`CREATE DATABASE "${databaseName}"`);

    const disposableUrl = new URL(directUrl);
    disposableUrl.pathname = `/${databaseName}`;
    admin = new Client({ connectionString: disposableUrl.toString() });
    await admin.connect();

    const migrationsPath = path.resolve('prisma/migrations');
    for (const migration of readdirSync(migrationsPath, {
      withFileTypes: true,
    })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()) {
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
    const appConnectionString = appUrl.toString();

    appSql = new Client({ connectionString: appConnectionString });
    await appSql.connect();

    app = new PrismaClient({
      adapter: new PrismaPg({
        connectionString: appConnectionString,
      }),
    });
    await app.$connect();

    // Borde real bajo prueba: RlsContextService.run sobre la conexión
    // restringida ediflow_app de la base desechable.
    rls = new RlsContextService(app);

    await seedFixtures();
  }, 120_000);

  afterAll(async () => {
    await app?.$disconnect().catch(() => undefined);
    await appSql?.end().catch(() => undefined);
    await admin?.end().catch(() => undefined);

    if (root && databaseName) {
      await root
        .query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`)
        .catch(() => undefined);
    }
    await root?.end().catch(() => undefined);
  });

  async function seedFixtures(): Promise<void> {
    await admin.query('BEGIN');
    try {
      await admin.query(
        `INSERT INTO public.organizations (id, name)
         VALUES ($1, $2), ($3, $4)`,
        [
          ids.org,
          `T-11 ${ids.org}`,
          ids.otherOrg,
          `T-11 otra org ${ids.otherOrg}`,
        ],
      );
      await admin.query(
        `INSERT INTO public.roles (code, name, is_active) VALUES
         ('admin', 'Admin T-11', true),
         ('porter', 'Porter T-11', true),
         ('resident', 'Resident T-11', true)`,
      );
      await admin.query(
        `INSERT INTO public.buildings
         (id, org_id, name, address, is_active) VALUES
         ($1, $2, 'Edificio T-11', 'Fixture', true)`,
        [ids.building, ids.org],
      );
      await admin.query(
        `INSERT INTO public.units
         (id, org_id, building_id, code, is_active) VALUES
         ($1, $2, $3, 'T11-A', true),
         ($4, $2, $3, 'T11-B', true)`,
        [ids.unit, ids.org, ids.building, ids.blockedUnit],
      );
      await admin.query(
        `INSERT INTO public.people (id, org_id, full_name, is_active)
         VALUES ($1, $2, 'Residente T-11', true),
                ($3, $4, 'Residente otra org T-11', true)`,
        [ids.residentPerson, ids.org, ids.otherPerson, ids.otherOrg],
      );
      await admin.query(
        `INSERT INTO public.accounts
         (id, org_id, person_id, auth_user_id, is_active, updated_at)
         VALUES ($1, $2, $3, $4, true, now()),
                ($5, $6, $7, $8, true, now())`,
        [
          ids.residentAccount,
          ids.org,
          ids.residentPerson,
          ids.residentAuth,
          ids.otherAccount,
          ids.otherOrg,
          ids.otherPerson,
          ids.otherAuth,
        ],
      );
      await admin.query(
        `INSERT INTO public.account_roles
         (org_id, account_id, role_code) VALUES
         ($1, $2, 'resident'), ($3, $4, 'resident')`,
        [
          ids.org,
          ids.residentAccount,
          ids.otherOrg,
          ids.otherAccount,
        ],
      );
      await admin.query(
        `INSERT INTO public.unit_memberships
         (id, org_id, building_id, unit_id, person_id, role,
          valid_from, valid_to)
         VALUES ($1, $2, $3, $4, $5, 'tenant', current_date - 1, NULL)`,
        [
          ids.membership,
          ids.org,
          ids.building,
          ids.unit,
          ids.residentPerson,
        ],
      );

      await seedVisit(ids.visit1, 'Visita T-11 emisión 1');
      await seedVisit(ids.visit2, 'Visita T-11 emisión 2');
      await seedVisit(ids.visit3, 'Visita T-11 emisión 3');
      await seedVisit(ids.visitB, 'Reason original T-11');
      await seedVisit(ids.visitC, 'Visita T-11 padre de colisiones');
      await seedVisit(ids.visit4, 'Visita T-11 insert directo');
      await seedVisit(ids.visitFloor, 'Visita T-11 piso de reintentos');
      await seedVisit(ids.visitTx, 'Visita T-11 rollback posterior');
      await seedVisit(ids.visitCrossOrg, 'Visita T-11 cross-org');
      // Misma org y edificio, pero sin membresía del residente: RLS debe
      // ocultar el padre para el caso cross-unidad.
      await seedVisit(
        ids.visitCrossUnit,
        'Visita T-11 cross-unidad',
        ids.blockedUnit,
      );
      await seedVisit(ids.visitNullable, 'Visita T-11 retorno nullable');

      await admin.query('COMMIT');
    } catch (error) {
      await admin.query('ROLLBACK');
      throw error;
    }
  }

  async function seedVisit(
    id: string,
    reason: string,
    unitId = ids.unit,
  ): Promise<void> {
    // INSERT de visits no tiene guard (solo UPDATE); postgres puede sembrar.
    await admin.query(
      `INSERT INTO public.visits
       (id, org_id, building_id, unit_id, authorized_by_person_id,
        visitor_name, reason, valid_from, valid_to, status)
       VALUES ($1, $2, $3, $4, $5, 'Visitante T-11', $6,
               now() - interval '1 hour', now() + interval '2 hours',
               'programada')`,
      [
        id,
        ids.org,
        ids.building,
        unitId,
        ids.residentPerson,
        reason,
      ],
    );
  }

  // Setup privilegiado documentado (decisión Kevin 2026-12-21, T-05): los
  // guards de producción son default deny y rechazan también a postgres.
  // Las filas de colisión se siembran con el trigger de emisión
  // deshabilitado SOLO dentro de una transacción de setup: si el seed
  // falla, el ROLLBACK revierte también el DISABLE (DDL transaccional) y
  // todo lo sembrado a medias. No deja residuos ni toca los guards de
  // producción; las únicas restricciones que se ejercitan son las reales.
  async function withIssueGuardSuspended<T>(
    fn: () => Promise<T>,
  ): Promise<T> {
    await admin.query('BEGIN');
    try {
      await admin.query(
        'ALTER TABLE public.qr_passes DISABLE TRIGGER qr_passes_issue_guard',
      );
      const result = await fn();
      await admin.query(
        'ALTER TABLE public.qr_passes ENABLE TRIGGER qr_passes_issue_guard',
      );
      await admin.query('COMMIT');
      return result;
    } catch (error) {
      await admin.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  async function seedCollisionPass(input: {
    id: string;
    visitId: string;
    tokenHash: string;
    nonce: string;
    manualCodeHash: string;
  }): Promise<void> {
    await admin.query(
      `INSERT INTO public.qr_passes
       (id, org_id, building_id, unit_id, visit_id, token_hash, nonce,
        manual_code_hash, valid_from, valid_to, used_at, status)
       SELECT $1, v.org_id, v.building_id, v.unit_id, v.id,
              $2, $3, $4, v.valid_from, v.valid_to, NULL, 'emitido'
       FROM public.visits v WHERE v.id = $5`,
      [
        input.id,
        input.tokenHash,
        input.nonce,
        input.manualCodeHash,
        input.visitId,
      ],
    );
  }

  async function setClaims(
    client: Client,
    claims: Claims,
  ): Promise<void> {
    await client.query(
      `SELECT pg_catalog.set_config('request.jwt.claims', $1, true)`,
      [
        JSON.stringify({
          sub: claims.sub,
          role: 'authenticated',
          org_id: claims.orgId,
          app_roles: claims.roles,
        }),
      ],
    );
  }

  // Ejercita la función SQL real como ediflow_app con claims elegidos por
  // el test. Si una implementación incorrecta acepta la llamada, el COMMIT
  // deja la escritura visible para que la aserción de ausencia también la
  // detecte; ante error se hace ROLLBACK y se conserva el SQLSTATE real.
  async function callIssueQrPass(
    claims: Claims,
    input: {
      passId: string;
      visitId: string;
      tokenHash: string;
      nonce: string;
      manualCodeHash: string;
    },
  ): Promise<QueryResult<{ id: string | null }>> {
    await appSql.query('BEGIN');
    try {
      await setClaims(appSql, claims);
      const result = await appSql.query<{ id: string | null }>(
        `SELECT ediflow_private.issue_qr_pass(
           $1::uuid, $2::uuid, $3::text, $4::text, $5::text,
           now() + interval '30 minutes', now() + interval '90 minutes'
         ) AS id`,
        [
          input.passId,
          input.visitId,
          input.tokenHash,
          input.nonce,
          input.manualCodeHash,
        ],
      );
      await appSql.query('COMMIT');
      return result;
    } catch (error) {
      await appSql.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  async function countPassAndEvents(passId: string): Promise<{
    passes: number;
    events: number;
  }> {
    const pass = await admin.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM public.qr_passes WHERE id = $1',
      [passId],
    );
    const events = await admin.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.events
       WHERE entity_type = 'qr_pass' AND entity_id = $1`,
      [passId],
    );
    return { passes: pass.rows[0].n, events: events.rows[0].n };
  }

  it('emite el pase con el material del contrato y persiste qr_pass:created en la misma tx', async () => {
    // Literales del contrato plan §5.2 para TEST_SECRET + este passId +
    // este nonce (nonce = base64url sin padding de 16 bytes, 22 chars).
    const passId = '0e1a2b3c-0000-4000-8000-000000000001';
    const nonce = 'AQIDBAUGBwgJCgsMDQ4PEA';
    const token =
      'v1.0e1a2b3c-0000-4000-8000-000000000001.AQIDBAUGBwgJCgsMDQ4PEA.' +
      'UO9MH0nUQmJRUAZPQ9mMt15CzZUEPeNgD_njpQamYdE';
    const tokenHash =
      'a18c0d122b4c7e8ddc02a0691d78adf48e109897f53bf3d53ddf09d3c8091e91';
    const manualCode = '012867';
    const manualCodeHash =
      '766c2ae2a37189a698b670f4e9081ad9078e23e4422440ef0b4f2beacb68b064';

    const entropy = new SequenceEntropy(
      [passId, '0e1a2b3c-0000-4000-8000-00000000d001'],
      [nonce, 'decoy-nonce-t1-00000001'],
    );
    const service = new QrPassService(
      new AuditService(),
      entropy,
      TEST_SECRET,
    );
    const validFrom = new Date(Date.now() + 30 * 60_000);
    const validTo = new Date(Date.now() + 90 * 60_000);

    const material = await rls.run(residentIdentity, (tx) =>
      service.emitir(tx, {
        visitId: ids.visit1,
        validFrom,
        validTo,
      }),
    );

    // El material devuelto no expone nonce ni hashes como campos
    // separados: solo passId, qrToken y manualCode.
    expect(Object.keys(material).sort()).toEqual([
      'manualCode',
      'passId',
      'qrToken',
    ]);
    expect(material.passId).toBe(passId);
    expect(material.qrToken).toBe(token);
    expect(material.manualCode).toBe(manualCode);

    // Lectura de vuelta con admin: lo persistido cumple el contrato
    // (hashes en hex minúsculo, nonce dentro de la fila, ventana dada).
    const stored = await admin.query(
      `SELECT token_hash, nonce, manual_code_hash, visit_id, org_id,
              building_id, unit_id, status::text AS status,
              valid_from = $2::timestamptz AS from_ok,
              valid_to = $3::timestamptz AS to_ok
       FROM public.qr_passes WHERE id = $1`,
      [passId, validFrom.toISOString(), validTo.toISOString()],
    );
    expect(stored.rows).toEqual([
      {
        token_hash: tokenHash,
        nonce,
        manual_code_hash: manualCodeHash,
        visit_id: ids.visit1,
        org_id: ids.org,
        building_id: ids.building,
        unit_id: ids.unit,
        status: 'emitido',
        from_ok: true,
        to_ok: true,
      },
    ]);

    // El evento qr_pass:created quedó confirmado en la misma tx, con el
    // actor y el ámbito reales del pase y sin campos de secreto en el
    // payload (escaneo de campos, no de substrings del token).
    const events = await admin.query(
      `SELECT actor_person_id, actor_kind::text AS actor_kind, org_id,
              building_id, unit_id, action, payload
       FROM public.events
       WHERE entity_type = 'qr_pass' AND entity_id = $1
         AND action = 'created'`,
      [passId],
    );
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0]).toMatchObject({
      actor_person_id: ids.residentPerson,
      actor_kind: 'user',
      org_id: ids.org,
      building_id: ids.building,
      unit_id: ids.unit,
      action: 'created',
    });
    const payloadKeys = Object.keys(
      events.rows[0].payload as Record<string, unknown>,
    );
    expect(payloadKeys).not.toContain('nonce');
    expect(payloadKeys).not.toContain('token');
    expect(payloadKeys).not.toContain('tokenHash');
    expect(payloadKeys).not.toContain('manualCode');
    expect(payloadKeys).not.toContain('manualCodeHash');
    expect(payloadKeys).not.toContain('qrToken');

    // Además de las claves, se escanean los VALORES (incluidos los
    // anidados): ni el token completo, ni el nonce, ni el código manual ni
    // los hashes pueden viajar en el payload del evento.
    const payloadValues = JSON.stringify(
      Object.values(events.rows[0].payload as Record<string, unknown>),
    );
    for (const secret of [
      token,
      nonce,
      manualCode,
      tokenHash,
      manualCodeHash,
    ]) {
      expect(payloadValues).not.toContain(secret);
    }
  });

  it('una colisión de token_hash en el primer intento la recupera el reintento con nonce nuevo y el mismo passId', async () => {
    const passId = '0e1a2b3c-0000-4000-8000-000000000002';
    // Intento 1: este nonce deriva un token_hash que colisiona con la
    // fila sembrada abajo.
    const nonceR1 = 'ERITFBUWFxgZGhscHR4fIA';
    const tokenHashR1 =
      '5d9ec37c0e4119f9e6ea264a5173c7ed2f0cbd1f03e2201626d4e62c93ddbc80';
    // Intento 2: nonce nuevo → material recalculado que debe insertar.
    const nonceR2 = 'ISIjJCUmJygpKissLS4vMA';
    const tokenR2 =
      'v1.0e1a2b3c-0000-4000-8000-000000000002.ISIjJCUmJygpKissLS4vMA.' +
      'EDCBFlcMrv_RakT8EM4ReuyidBwl34HUWdtgEqXlCHU';
    const tokenHashR2 =
      '31e3b98db07d55c2e1b2c5c74e114d5f91a2e6853469bd5483ae0b8b7680f196';
    const manualCodeR2 = '672318';
    const manualCodeHashR2 =
      '2b7824b871702dcef933c502481418043619d70c77a858c59dd88da70362b3f0';
    const collisionId = '0e1a2b3c-0000-4000-8000-00000000e002';

    await withIssueGuardSuspended(() =>
      seedCollisionPass({
        id: collisionId,
        visitId: ids.visitC,
        tokenHash: tokenHashR1,
        nonce: 'seed-t2-nonce-00000001',
        manualCodeHash: 'seed-t2-manual-00000001',
      }),
    );

    const entropy = new SequenceEntropy(
      [passId, '0e1a2b3c-0000-4000-8000-00000000d002'],
      [nonceR1, nonceR2, 'decoy-nonce-t2-00000003'],
    );
    const service = new QrPassService(
      new AuditService(),
      entropy,
      TEST_SECRET,
    );
    const validFrom = new Date(Date.now() + 30 * 60_000);
    const validTo = new Date(Date.now() + 90 * 60_000);

    const material = await rls.run(residentIdentity, (tx) =>
      service.emitir(tx, {
        visitId: ids.visit2,
        validFrom,
        validTo,
      }),
    );

    // El reintento recalculó todo el material con el MISMO passId.
    expect(material.passId).toBe(passId);
    expect(material.qrToken).toBe(tokenR2);
    expect(material.manualCode).toBe(manualCodeR2);

    const stored = await admin.query(
      `SELECT nonce, token_hash, manual_code_hash, visit_id
       FROM public.qr_passes WHERE id = $1`,
      [passId],
    );
    expect(stored.rows).toEqual([
      {
        nonce: nonceR2,
        token_hash: tokenHashR2,
        manual_code_hash: manualCodeHashR2,
        visit_id: ids.visit2,
      },
    ]);

    // La fila que forzaba la colisión quedó intacta.
    const collision = await admin.query(
      `SELECT token_hash, nonce, manual_code_hash
       FROM public.qr_passes WHERE id = $1`,
      [collisionId],
    );
    expect(collision.rows).toEqual([
      {
        token_hash: tokenHashR1,
        nonce: 'seed-t2-nonce-00000001',
        manual_code_hash: 'seed-t2-manual-00000001',
      },
    ]);

    // Un solo pase nuevo en la visita y un solo evento created.
    const passes = await admin.query(
      `SELECT count(*)::int AS n FROM public.qr_passes
       WHERE visit_id = $1`,
      [ids.visit2],
    );
    expect(passes.rows[0].n).toBe(1);
    const events = await admin.query(
      `SELECT count(*)::int AS n FROM public.events
       WHERE entity_type = 'qr_pass' AND entity_id = $1
         AND action = 'created'`,
      [passId],
    );
    expect(events.rows[0].n).toBe(1);
  });

  it('cuatro colisiones y un quinto intento libre: emite con el material del 5.º, exactamente un pase y un evento', async () => {
    const passId = '0e1a2b3c-0000-4000-8000-000000000004';
    // Los cuatro primeros nonces colisionan en la restricción única de
    // nonce; el quinto queda libre. Si la implementación se detiene en 4,
    // nunca llega a emitir y este caso falla (piso de MAX_EMIT_ATTEMPTS).
    const nonceF1 = 'kZKTlJWWl5iZmpucnZ6foA';
    const nonceF2 = 'oaKjpKWmp6ipqqusra6vsA';
    const nonceF3 = 'sbKztLW2t7i5uru8vb6_wA';
    const nonceF4 = 'wcLDxMXGx8jJysvMzc7P0A';
    const nonceF5 = '0dLT1NXW19jZ2tvc3d7f4A';
    // Literales del contrato para el 5.º intento, verificados con
    // node:crypto y openssl como los vectores anteriores.
    const tokenF5 =
      'v1.0e1a2b3c-0000-4000-8000-000000000004.0dLT1NXW19jZ2tvc3d7f4A.' +
      '2b4BFdLYSDBln38a6x7Y1XWJ8_Qdczyy3DQ7yUGWgdY';
    const tokenHashF5 =
      '5dd26cea5d2858e53918fe5e3f4763a44bc995421f4f8828142040a7b89eb4da';
    const manualCodeF5 = '846511';
    const manualCodeHashF5 =
      '8de8f51376faa821f8a6147cecd3463ad6862673f250640916908ccb91292cc1';

    await withIssueGuardSuspended(async () => {
      await seedCollisionPass({
        id: '0e1a2b3c-0000-4000-8000-00000000e041',
        visitId: ids.visitC,
        tokenHash: 'seed-floor-token-00000001',
        nonce: nonceF1,
        manualCodeHash: 'seed-floor-manual-00000001',
      });
      await seedCollisionPass({
        id: '0e1a2b3c-0000-4000-8000-00000000e042',
        visitId: ids.visitC,
        tokenHash: 'seed-floor-token-00000002',
        nonce: nonceF2,
        manualCodeHash: 'seed-floor-manual-00000002',
      });
      await seedCollisionPass({
        id: '0e1a2b3c-0000-4000-8000-00000000e043',
        visitId: ids.visitC,
        tokenHash: 'seed-floor-token-00000003',
        nonce: nonceF3,
        manualCodeHash: 'seed-floor-manual-00000003',
      });
      await seedCollisionPass({
        id: '0e1a2b3c-0000-4000-8000-00000000e044',
        visitId: ids.visitC,
        tokenHash: 'seed-floor-token-00000004',
        nonce: nonceF4,
        manualCodeHash: 'seed-floor-manual-00000004',
      });
    });

    const entropy = new SequenceEntropy(
      [passId, '0e1a2b3c-0000-4000-8000-00000000d004'],
      [
        nonceF1,
        nonceF2,
        nonceF3,
        nonceF4,
        nonceF5,
        'decoy-nonce-floor-00000006',
      ],
    );
    const service = new QrPassService(
      new AuditService(),
      entropy,
      TEST_SECRET,
    );
    const validFrom = new Date(Date.now() + 30 * 60_000);
    const validTo = new Date(Date.now() + 90 * 60_000);

    const material = await rls.run(residentIdentity, (tx) =>
      service.emitir(tx, {
        visitId: ids.visitFloor,
        validFrom,
        validTo,
      }),
    );

    expect(material).toEqual({
      passId,
      qrToken: tokenF5,
      manualCode: manualCodeF5,
    });
    const stored = await admin.query(
      `SELECT nonce, token_hash, manual_code_hash, visit_id
       FROM public.qr_passes WHERE id = $1`,
      [passId],
    );
    expect(stored.rows).toEqual([
      {
        nonce: nonceF5,
        token_hash: tokenHashF5,
        manual_code_hash: manualCodeHashF5,
        visit_id: ids.visitFloor,
      },
    ]);

    // Exactamente un pase nuevo y un evento created: no quedan intentos
    // parciales ni eventos duplicados de los cuatro intentos anteriores.
    const passes = await admin.query(
      `SELECT count(*)::int AS n FROM public.qr_passes
       WHERE visit_id = $1`,
      [ids.visitFloor],
    );
    expect(passes.rows[0].n).toBe(1);
    const events = await admin.query(
      `SELECT count(*)::int AS n FROM public.events
       WHERE entity_type = 'qr_pass' AND entity_id = $1
         AND action = 'created'`,
      [passId],
    );
    expect(events.rows[0].n).toBe(1);
  });

  it('si el callback falla después de emitir, la tx exterior revierte el pase y qr_pass:created', async () => {
    const passId = '0e1a2b3c-0000-4000-8000-000000000005';
    const nonce = '4eLj5OXm5-jp6uvs7e7v8A';
    const entropy = new SequenceEntropy(
      [passId, '0e1a2b3c-0000-4000-8000-00000000d005'],
      [nonce, 'decoy-nonce-tx-00000002'],
    );
    const service = new QrPassService(
      new AuditService(),
      entropy,
      TEST_SECRET,
    );
    const validFrom = new Date(Date.now() + 30 * 60_000);
    const validTo = new Date(Date.now() + 90 * 60_000);
    const callbackError = new Error('fallo posterior a emitir');

    let caught: unknown = null;
    try {
      await rls.run(residentIdentity, async (tx) => {
        await service.emitir(tx, {
          visitId: ids.visitTx,
          validFrom,
          validTo,
        });

        // La fila debe ser visible dentro de la MISMA tx: así un emitir
        // no-op no puede pasar por verde. Events se verifica después con
        // admin porque RLS oculta events al residente dentro de la tx.
        const visible = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM public.qr_passes WHERE id = ${passId}::uuid
        `;
        expect(visible).toHaveLength(1);
        throw callbackError;
      });
    } catch (error) {
      caught = error;
    }

    // Si emitir usara una conexión/transacción propia y confirmara allí,
    // estas lecturas admin encontrarían la fila y el evento aunque la tx
    // exterior haya revertido.
    const counts = await countPassAndEvents(passId);
    expect(caught).toBe(callbackError);
    expect(counts).toEqual({ passes: 0, events: 0 });
  });

  it('cinco colisiones agotan la emisión: 409 QR_PASS_EMISSION_EXHAUSTED y rollback de la escritura previa de la tx exterior', async () => {
    const passId = '0e1a2b3c-0000-4000-8000-000000000003';
    // Nonces de los cinco intentos. Cada intento choca en una restricción
    // única distinta: manual_code_hash, nonce, token_hash,
    // manual_code_hash, nonce.
    const nonceE1 = 'MTIzNDU2Nzg5Ojs8PT4_QA';
    const nonceE2 = 'QUJDREVGR0hJSktMTU5PUA';
    const nonceE3 = 'UVJTVFVWV1hZWltcXV5fYA';
    const nonceE4 = 'YWJjZGVmZ2hpamtsbW5vcA';
    const nonceE5 = 'cXJzdHV2d3h5ent8fX5_gA';
    // Sexto nonce SIN colisión: si la producción permitiera un intento de
    // más, la emisión tendría éxito y este test fallaría (techo en 5).
    const nonceE6Free = 'gYKDhIWGh4iJiouMjY6PkA';
    const manualCodeHashE1 =
      'c6bc299bdb71aafe176c3d48566c8330c6ea0baaa336719c1ac3f5d955a51c7a';
    const tokenHashE3 =
      'd5fa7fc212f51f31ff817db786f5e00468ba44a2bb410f6491c098f4e2ce5c92';
    const manualCodeHashE4 =
      '6167ed6b302e4f409e0b7a457611b833c7517e4357b8442d3255a67507448446';

    await withIssueGuardSuspended(async () => {
      await seedCollisionPass({
        id: '0e1a2b3c-0000-4000-8000-00000000e031',
        visitId: ids.visitC,
        tokenHash: 'seed-t3-token-00000001',
        nonce: 'seed-t3-nonce-00000001',
        manualCodeHash: manualCodeHashE1,
      });
      await seedCollisionPass({
        id: '0e1a2b3c-0000-4000-8000-00000000e032',
        visitId: ids.visitC,
        tokenHash: 'seed-t3-token-00000002',
        nonce: nonceE2,
        manualCodeHash: 'seed-t3-manual-00000002',
      });
      await seedCollisionPass({
        id: '0e1a2b3c-0000-4000-8000-00000000e033',
        visitId: ids.visitC,
        tokenHash: tokenHashE3,
        nonce: 'seed-t3-nonce-00000003',
        manualCodeHash: 'seed-t3-manual-00000003',
      });
      await seedCollisionPass({
        id: '0e1a2b3c-0000-4000-8000-00000000e034',
        visitId: ids.visitC,
        tokenHash: 'seed-t3-token-00000004',
        nonce: 'seed-t3-nonce-00000004',
        manualCodeHash: manualCodeHashE4,
      });
      await seedCollisionPass({
        id: '0e1a2b3c-0000-4000-8000-00000000e035',
        visitId: ids.visitC,
        tokenHash: 'seed-t3-token-00000005',
        nonce: nonceE5,
        manualCodeHash: 'seed-t3-manual-00000005',
      });
    });

    const entropy = new SequenceEntropy(
      [passId, '0e1a2b3c-0000-4000-8000-00000000d003'],
      [
        nonceE1,
        nonceE2,
        nonceE3,
        nonceE4,
        nonceE5,
        nonceE6Free,
        'decoy-nonce-t3-00000007',
      ],
    );
    const service = new QrPassService(
      new AuditService(),
      entropy,
      TEST_SECRET,
    );
    const validFrom = new Date(Date.now() + 30 * 60_000);
    const validTo = new Date(Date.now() + 90 * 60_000);

    let caught: unknown = null;
    try {
      await rls.run(residentIdentity, async (tx) => {
        // Escritura previa de la tx exterior: también debe revertirse.
        await tx.$executeRaw`
          UPDATE public.visits
          SET reason = ${'Cambio previo dentro de la tx'}
          WHERE id = ${ids.visitB}::uuid
        `;
        await service.emitir(tx, {
          visitId: ids.visit3,
          validFrom,
          validTo,
        });
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(QrPassEmissionConflictException);
    expect(caught).toBeInstanceOf(ConflictException);
    const conflict = caught as QrPassEmissionConflictException;
    expect(conflict.getStatus()).toBe(409);
    expect(conflict.code).toBe('QR_PASS_EMISSION_EXHAUSTED');

    // Rollback completo: ni la escritura previa, ni el pase, ni el evento.
    const visit = await admin.query(
      'SELECT reason FROM public.visits WHERE id = $1',
      [ids.visitB],
    );
    expect(visit.rows[0].reason).toBe('Reason original T-11');
    const pass = await admin.query(
      'SELECT count(*)::int AS n FROM public.qr_passes WHERE id = $1',
      [passId],
    );
    expect(pass.rows[0].n).toBe(0);
    const events = await admin.query(
      `SELECT count(*)::int AS n FROM public.events
       WHERE entity_type = 'qr_pass' AND entity_id = $1`,
      [passId],
    );
    expect(events.rows[0].n).toBe(0);
  });

  it('devuelve NULL ante una colisión real de token_hash sin nueva fila ni evento', async () => {
    const passId = '0e1a2b3c-0000-4000-8000-000000000008';
    const tokenHash =
      'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
    const nonce = 'BAQEBAQEBAQEBAQEBAQEBA';
    const manualCodeHash =
      'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff';

    // La fila sembrada colisiona exclusivamente en token_hash. La llamada
    // usa identidad y ámbito válidos y una visita padre visible.
    await withIssueGuardSuspended(() =>
      seedCollisionPass({
        id: '0e1a2b3c-0000-4000-8000-00000000e050',
        visitId: ids.visitC,
        tokenHash,
        nonce: 'seed-nullable-nonce-00000001',
        manualCodeHash: 'seed-nullable-manual-00000001',
      }),
    );

    const result = await callIssueQrPass(residentClaims, {
      passId,
      visitId: ids.visitNullable,
      tokenHash,
      nonce,
      manualCodeHash,
    });

    // ON CONFLICT DO NOTHING debe devolver una fila con id NULL, no insertar
    // ni lanzar por la colisión. Si inserta o lanza, este test falla.
    expect(result.rows).toEqual([{ id: null }]);
    expect(await countPassAndEvents(passId)).toEqual({
      passes: 0,
      events: 0,
    });
    const visitPasses = await admin.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.qr_passes
       WHERE visit_id = $1`,
      [ids.visitNullable],
    );
    expect(visitPasses.rows[0].n).toBe(0);
  });

  // Estos casos llaman a la función SQL real con el rol de aplicación.
  // Exigen SQLSTATE 42501 y comprueban ausencia con admin; un rechazo
  // genérico o una función ausente no puede dejarlos verdes.
  it('rechaza con SQLSTATE 42501 una emisión cross-org y no persiste pase ni evento', async () => {
    const passId = '0e1a2b3c-0000-4000-8000-000000000006';
    const error: unknown = await callIssueQrPass(otherClaims, {
      passId,
      visitId: ids.visitCrossOrg,
      tokenHash:
        'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      nonce: 'AgICAgICAgICAgICAgICAg',
      manualCodeHash:
        'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    }).then(
      () => null,
      (caught: unknown) => caught,
    );

    const counts = await countPassAndEvents(passId);
    expect(error).toBeInstanceOf(Error);
    expect((error as { code?: string } | null)?.code).toBe('42501');
    expect(counts).toEqual({ passes: 0, events: 0 });
  });

  it('rechaza con SQLSTATE 42501 una emisión cross-unidad y no persiste pase ni evento', async () => {
    const passId = '0e1a2b3c-0000-4000-8000-000000000007';
    const error: unknown = await callIssueQrPass(residentClaims, {
      passId,
      visitId: ids.visitCrossUnit,
      tokenHash:
        'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
      nonce: 'AwMDAwMDAwMDAwMDAwMDAw',
      manualCodeHash:
        'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
    }).then(
      () => null,
      (caught: unknown) => caught,
    );

    const counts = await countPassAndEvents(passId);
    expect(error).toBeInstanceOf(Error);
    expect((error as { code?: string } | null)?.code).toBe('42501');
    expect(counts).toEqual({ passes: 0, events: 0 });
  });

  it('rechaza el INSERT directo de qr_passes como ediflow_app: sin grant de tabla, de columnas ni política', async () => {
    const passId = randomUUID();
    const validFrom = new Date(
      Date.now() + 30 * 60_000,
    ).toISOString();
    const validTo = new Date(
      Date.now() + 90 * 60_000,
    ).toISOString();

    await appSql.query('BEGIN');
    try {
      await setClaims(appSql, residentClaims);
      await expect(
        appSql.query(
          `INSERT INTO public.qr_passes
           (id, org_id, building_id, unit_id, visit_id, token_hash,
            nonce, manual_code_hash, valid_from, valid_to, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
                   $9::timestamptz, $10::timestamptz, 'emitido')`,
          [
            passId,
            ids.org,
            ids.building,
            ids.unit,
            ids.visit4,
            `t11-direct-token-${passId}`,
            `t11-direct-nonce-${passId}`,
            `t11-direct-manual-${passId}`,
            validFrom,
            validTo,
          ],
        ),
      ).rejects.toThrow(/permission denied/i);
    } finally {
      await appSql.query('ROLLBACK').catch(() => undefined);
    }

    // Catálogo: la migración revocó el INSERT a nivel tabla Y por
    // columnas, y eliminó la política transitoria app_qr_passes_insert.
    const catalog = await admin.query(
      `SELECT
         EXISTS (
           SELECT 1 FROM information_schema.table_privileges
           WHERE grantee = 'ediflow_app' AND table_schema = 'public'
             AND table_name = 'qr_passes' AND privilege_type = 'INSERT'
         ) AS table_insert,
         (SELECT count(*)::int
          FROM information_schema.column_privileges
          WHERE grantee = 'ediflow_app' AND table_schema = 'public'
            AND table_name = 'qr_passes' AND privilege_type = 'INSERT'
         ) AS column_inserts,
         EXISTS (
           SELECT 1 FROM pg_catalog.pg_policies
           WHERE schemaname = 'public' AND tablename = 'qr_passes'
             AND policyname = 'app_qr_passes_insert'
         ) AS policy_present`,
    );
    expect(catalog.rows[0]).toEqual({
      table_insert: false,
      column_inserts: 0,
      policy_present: false,
    });

    const stored = await admin.query(
      'SELECT count(*)::int AS n FROM public.qr_passes WHERE id = $1',
      [passId],
    );
    expect(stored.rows[0].n).toBe(0);
  });

  it('expone issue_qr_pass con firma posicional, SECURITY DEFINER owned by el writer, search_path fijo y EXECUTE solo de ediflow_app', async () => {
    const result = await admin.query(
      `SELECT pg_catalog.pg_get_userbyid(p.proowner) AS owner,
              p.prosecdef,
              p.proconfig,
              p.pronargs,
              (SELECT array_agg(
                 pg_catalog.format_type(a.arg_type, NULL) ORDER BY a.ord
               )
               FROM unnest(p.proargtypes::oid[]) WITH ORDINALITY
                 AS a(arg_type, ord)
              ) AS arg_types,
              pg_catalog.pg_get_function_result(p.oid) AS result,
              has_function_privilege('ediflow_app', p.oid, 'EXECUTE')
                AS app_exec,
              has_function_privilege('anon', p.oid, 'EXECUTE')
                AS anon_exec,
              has_function_privilege('authenticated', p.oid, 'EXECUTE')
                AS authenticated_exec,
              has_function_privilege('service_role', p.oid, 'EXECUTE')
                AS service_role_exec,
              (p.proacl IS NULL OR EXISTS (
                 SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a
                 WHERE a.grantee = 0
               )) AS public_exec
       FROM pg_catalog.pg_proc p
       JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'ediflow_private'
         AND p.proname = 'issue_qr_pass'`,
    );

    expect(result.rows).toHaveLength(1);
    const fn = result.rows[0];
    expect(fn.owner).toBe('ediflow_qr_pass_writer');
    expect(fn.prosecdef).toBe(true);
    expect(fn.proconfig).toContain('search_path=pg_catalog, pg_temp');
    // Firma posicional por tipos y orden; los nombres de los parámetros no
    // son contrato y deliberadamente no se afirman.
    expect(fn.pronargs).toBe(7);
    expect(fn.arg_types).toEqual([
      'uuid',
      'uuid',
      'text',
      'text',
      'text',
      'timestamp with time zone',
      'timestamp with time zone',
    ]);
    expect(fn.result).toBe('uuid');
    expect(fn.app_exec).toBe(true);
    expect(fn.anon_exec).toBe(false);
    expect(fn.authenticated_exec).toBe(false);
    expect(fn.service_role_exec).toBe(false);
    expect(fn.public_exec).toBe(false);
  });
});

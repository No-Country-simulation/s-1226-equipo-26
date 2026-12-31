import 'dotenv/config';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  createClient,
  type SupabaseClient,
  type RealtimePostgresChangesPayload,
} from '@supabase/supabase-js';
import { Client } from 'pg';
import { parse } from 'dotenv';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { assertLocalAuthUrl } from '../src/config/local-auth.js';
import { assertLocalDatabase } from '../src/config/local-database.js';
import type { VisitCreated } from '../src/models/visit-created.dto.js';

// Opt-in: npm run test:realtime. Auth, firma/verificación de JWT, HTTP,
// PostgreSQL, RLS, publicación/WAL y WebSockets son reales. No reemplaza
// la aceptación de la interfaz en tablet ni la firma de QA.
type Change = RealtimePostgresChangesPayload<Record<string, unknown>>;
const ids = {
  org: randomUUID(),
  building: randomUUID(),
  otherBuilding: randomUUID(),
  unit: randomUUID(),
  people: [randomUUID(), randomUUID()],
  accounts: [randomUUID(), randomUUID()],
  staff: [randomUUID(), randomUUID()],
  shifts: [randomUUID(), randomUUID()],
  membership: randomUUID(),
};

describe('ED-110 · dos sesiones con API, Auth y Realtime locales reales', () => {
  let sql: Client;
  let admin: SupabaseClient;
  let http: INestApplication<App> | undefined;
  const clients: SupabaseClient[] = [];
  const authUsers: string[] = [];
  const tokens: string[] = [];
  const changes: Change[][] = [[], []];
  const outside: Change[] = [];
  let fixtures = false;
  let validated = false;

  beforeAll(async () => {
    assertLocalDatabase(process.env.DIRECT_URL);
    assertLocalDatabase(process.env.DATABASE_URL);
    assertLocalAuthUrl(process.env.SUPABASE_URL);
    const authUrl = new URL(process.env.SUPABASE_URL!);
    if (authUrl.port !== '54321' || authUrl.protocol !== 'http:')
      throw new Error('La suite requiere el stack local en 54321');
    const runtime = new URL(process.env.DATABASE_URL!);
    const direct = new URL(process.env.DIRECT_URL!);
    if (
      runtime.username !== 'ediflow_app' ||
      runtime.port !== '54322' ||
      direct.port !== '54322' ||
      runtime.hostname !== direct.hostname
    ) {
      throw new Error(
        'Se requieren las conexiones restringida y directa del mismo stack local',
      );
    }
    sql = new Client({ connectionString: process.env.DIRECT_URL });
    await sql.connect();
    const migration = await sql.query(
      "SELECT to_regprocedure('ediflow_private.can_subscribe_porteria(uuid,uuid)') IS NOT NULL AS ready",
    );
    if (migration.rows[0]?.ready !== true)
      throw new Error('Aplica db:deploy antes de test:realtime');
    const roles = await sql.query(
      "SELECT code FROM public.roles WHERE code IN ('porter','resident') AND is_active ORDER BY code",
    );
    if (roles.rows.length !== 2)
      throw new Error('La prueba necesita los roles activos porter y resident');
    const frontend = existsSync('../frontend/.env.local')
      ? parse(readFileSync('../frontend/.env.local'))
      : {};
    const publicKey =
      process.env.SUPABASE_ANON_KEY ||
      frontend.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      frontend.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!publicKey)
      throw new Error(
        'Configura la clave pública local SUPABASE_ANON_KEY o ejecuta setup:local para el frontend',
      );

    admin = createClient(
      authUrl.origin,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      {
        auth: { persistSession: false, autoRefreshToken: false },
      },
    );
    const password = randomBytes(32).toString('hex');
    const emails = [0, 1].map(
      (index) => `ed110-${ids.org}-${index}@example.test`,
    );
    for (const email of emails) {
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
      });
      if (error || !data.user)
        throw new Error('No se pudo crear la cuenta temporal de Auth local');
      authUsers.push(data.user.id);
    }

    await sql.query('BEGIN');
    try {
      await sql.query(
        'INSERT INTO public.organizations(id,name) VALUES($1,$2)',
        [ids.org, `QA ED110 ${ids.org}`],
      );
      for (const building of [ids.building, ids.otherBuilding]) {
        await sql.query(
          'INSERT INTO public.buildings(id,org_id,name,address) VALUES($1,$2,$3,$3)',
          [building, ids.org, `QA ED110 ${building}`],
        );
      }
      await sql.query(
        "INSERT INTO public.units(id,org_id,building_id,code) VALUES($1,$2,$3,'QA-110')",
        [ids.unit, ids.org, ids.building],
      );
      for (let i = 0; i < 2; i++) {
        await sql.query(
          'INSERT INTO public.people(id,org_id,full_name) VALUES($1,$2,$3)',
          [ids.people[i], ids.org, `Sesión de prueba ED110 ${i + 1}`],
        );
        await sql.query(
          'INSERT INTO public.accounts(id,org_id,person_id,auth_user_id,updated_at) VALUES($1,$2,$3,$4,now())',
          [ids.accounts[i], ids.org, ids.people[i], authUsers[i]],
        );
        await sql.query(
          "INSERT INTO public.account_roles(org_id,account_id,role_code) VALUES($1,$2,'porter')",
          [ids.org, ids.accounts[i]],
        );
        await sql.query(
          "INSERT INTO public.staff(id,org_id,building_id,person_id,position) VALUES($1,$2,$3,$4,'QA ED110')",
          [ids.staff[i], ids.org, ids.building, ids.people[i]],
        );
        await sql.query(
          "INSERT INTO public.shifts(id,org_id,building_id,staff_id,starts_at,ends_at) VALUES($1,$2,$3,$4,now()-interval '1 hour',now()+interval '1 hour')",
          [ids.shifts[i], ids.org, ids.building, ids.staff[i]],
        );
      }
      await sql.query(
        "INSERT INTO public.account_roles(org_id,account_id,role_code) VALUES($1,$2,'resident')",
        [ids.org, ids.accounts[0]],
      );
      await sql.query(
        "INSERT INTO public.unit_memberships(id,org_id,building_id,unit_id,person_id,role,valid_from) VALUES($1,$2,$3,$4,$5,'owner',current_date-1)",
        [ids.membership, ids.org, ids.building, ids.unit, ids.people[0]],
      );
      await sql.query('COMMIT');
      fixtures = true;
    } catch (error) {
      await sql.query('ROLLBACK');
      throw error;
    }

    // Login después de vincular las cuentas: el hook emite los claims reales.
    for (const email of emails) {
      const client = createClient(authUrl.origin, publicKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      clients.push(client);
      const { data, error } = await client.auth.signInWithPassword({
        email,
        password,
      });
      if (error || !data.session)
        throw new Error('No se pudo iniciar la sesión temporal de portería');
      tokens.push(data.session.access_token);
      const verified = await client.auth.getClaims(data.session.access_token);
      if (verified.error || verified.data?.claims.org_id !== ids.org)
        throw new Error('El hook de Auth no emitió los claims de EdiFlow');
      await client.realtime.setAuth(data.session.access_token);
    }
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    http = module.createNestApplication();
    await http.init();
    await Promise.all(
      clients.map((client, index) =>
        subscribe(client, ids.building, changes[index], `main-${index}`),
      ),
    );
    await subscribe(clients[1], ids.otherBuilding, outside, 'outside');
  });

  async function subscribe(
    client: SupabaseClient,
    buildingId: string,
    target: Change[],
    suffix: string,
  ) {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () =>
          reject(new Error(`Realtime no confirmó la suscripción ${suffix}`)),
        20_000,
      );
      client
        .channel(`qa-ed110-${ids.org}-${suffix}`, {
          config: { postgres_changes_options: { wait: true } },
        })
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'access_events',
            filter: `building_id=eq.${buildingId}`,
          },
          (change) => target.push(change),
        )
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'access_events',
            filter: `building_id=eq.${buildingId}`,
          },
          (change) => target.push(change),
        )
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'events',
            filter: `building_id=eq.${buildingId}`,
          },
          (change) => target.push(change),
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            clearTimeout(timer);
            resolve();
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            clearTimeout(timer);
            reject(new Error(`Realtime: ${suffix} ${status}`));
          }
        });
    });
  }

  async function createVisit(name: string) {
    const validFrom = new Date(Date.now() + 2000).toISOString();
    const response = await request(http!.getHttpServer())
      .post('/visits')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .send({
        unitId: ids.unit,
        visitorName: name,
        reason: 'QA ED110 Realtime real',
        validFrom,
        validTo: new Date(Date.now() + 300_000).toISOString(),
      });
    expect(response.status).toBe(201);
    const result = (response.body as VisitCreated).items[0];
    await delay(Math.max(0, Date.parse(validFrom) - Date.now()) + 50);
    return result;
  }
  const saw = (records: Change[], table: string, id: string) =>
    records.some(
      (change) =>
        change.table === table &&
        (change.new as Record<string, unknown>).id === id,
    );

  it('entrega entradas/salidas, recupera el tablero y aplica el fin del turno con JWT abierto', async () => {
    const visit = await createVisit('Visita de prueba en dos sesiones');
    await expect
      .poll(
        () =>
          changes.every((records) =>
            records.some(
              (change) =>
                change.table === 'events' &&
                (change.new as Record<string, unknown>).entity_id ===
                  visit.visit.id,
            ),
          ),
        { timeout: 15_000 },
      )
      .toBe(true);
    for (const records of changes) {
      const metadata = records.find((change) => change.table === 'events')!.new;
      expect(metadata).not.toHaveProperty('payload');
      expect(metadata).not.toHaveProperty('actor_person_id');
    }
    const checkIn = await request(http!.getHttpServer())
      .post('/access-events/check-in')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .send({
        buildingId: ids.building,
        unitId: ids.unit,
        manualCode: visit.presentation.manualCode,
      });
    expect(checkIn.status).toBe(201);
    const entryId = (checkIn.body as { id: string }).id;
    await expect
      .poll(
        () =>
          changes.every((records) => saw(records, 'access_events', entryId)),
        { timeout: 15_000 },
      )
      .toBe(true);
    const inside = await request(http!.getHttpServer())
      .get('/porteria/board')
      .query({ buildingId: ids.building })
      .set('Authorization', `Bearer ${tokens[1]}`);
    expect(inside.status).toBe(200);
    expect((inside.body as { insideCount: number }).insideCount).toBe(1);
    const checkOut = await request(http!.getHttpServer())
      .post(`/access-events/${entryId}/check-out`)
      .set('Authorization', `Bearer ${tokens[1]}`);
    expect(checkOut.status).toBe(200);
    const exitId = (checkOut.body as { exit: { id: string } }).exit.id;
    await expect
      .poll(
        () => changes.every((records) => saw(records, 'access_events', exitId)),
        { timeout: 15_000 },
      )
      .toBe(true);

    // Se conserva la sesión/suscripción, pero finaliza su turno en la base.
    await sql.query(
      "UPDATE public.shifts SET ends_at=now()-interval '1 second' WHERE id=$1",
      [ids.shifts[1]],
    );
    const denied = await request(http!.getHttpServer())
      .get('/porteria/board')
      .query({ buildingId: ids.building })
      .set('Authorization', `Bearer ${tokens[1]}`);
    expect(denied.status).toBe(403);
    const next = await createVisit('Visita después de finalizar el turno');
    const nextEntry = await request(http!.getHttpServer())
      .post('/access-events/check-in')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .send({
        buildingId: ids.building,
        unitId: ids.unit,
        manualCode: next.presentation.manualCode,
      });
    expect(nextEntry.status).toBe(201);
    const nextId = (nextEntry.body as { id: string }).id;
    await expect
      .poll(() => saw(changes[0], 'access_events', nextId), { timeout: 15_000 })
      .toBe(true);
    await delay(1500);
    expect(saw(changes[1], 'access_events', nextId)).toBe(false);
    expect(outside).toEqual([]);

    // Regresa con el mismo JWT y una nueva suscripción: lectura completa del tablero.
    await clients[1].removeAllChannels();
    await sql.query(
      "UPDATE public.shifts SET ends_at=now()+interval '1 hour' WHERE id=$1",
      [ids.shifts[1]],
    );
    await subscribe(clients[1], ids.building, changes[1], 'reconnected');
    const recovered = await request(http!.getHttpServer())
      .get('/porteria/board')
      .query({ buildingId: ids.building })
      .set('Authorization', `Bearer ${tokens[1]}`);
    expect(recovered.status).toBe(200);
    expect(
      (recovered.body as { inside: { entry: { id: string } }[] }).inside.map(
        (row) => row.entry.id,
      ),
    ).toEqual([nextId]);
    validated = true;
  });

  afterAll(async () => {
    const cleanupErrors: string[] = [];
    const finish = async (label: string, operation: () => Promise<unknown>) => {
      try {
        await operation();
      } catch {
        cleanupErrors.push(label);
      }
    };
    await Promise.all(
      clients.map((client, index) =>
        finish(`cliente ${index}`, async () => {
          await client.removeAllChannels();
          await client.realtime.disconnect();
        }),
      ),
    );
    await finish('HTTP', async () => {
      await http?.close();
    });
    // La auditoría es inmutable: se conserva y se desactivan sus actores.
    if (fixtures) {
      for (const table of [
        'accounts',
        'people',
        'staff',
        'buildings',
      ] as const) {
        await finish(table, () =>
          sql.query(
            `UPDATE public.${table} SET is_active=false WHERE org_id=$1`,
            [ids.org],
          ),
        );
      }
    }
    for (const id of authUsers) {
      await finish('cuenta temporal de Auth', async () => {
        const { error } = await admin.auth.admin.deleteUser(id);
        if (error) throw new Error('Auth cleanup');
      });
    }
    await finish('conexión PostgreSQL', async () => {
      await sql?.end();
    });
    let commit: string | null = null;
    try {
      commit = execFileSync('git', ['rev-parse', 'HEAD'], {
        encoding: 'utf8',
      }).trim();
    } catch {
      /* Git es opcional dentro del contenedor. */
    }
    const directory = resolve('../output');
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      resolve(directory, 'ed110-realtime-local.json'),
      JSON.stringify(
        {
          result: validated && cleanupErrors.length === 0 ? 'PASS' : 'FAIL',
          checkedAt: new Date().toISOString(),
          commit,
          mode: 'Auth + HTTP/Nest + PostgreSQL/RLS + WAL/WebSocket reales; dos clientes SDK, sin navegador físico',
          fixtureOrganization: ids.org,
          sessionCount: clients.length,
          checks: validated
            ? [
                'visit.created en ambas sesiones y sin payload/actor',
                'check-in y check-out por HTTP recibidos en ambas sesiones',
                'turno finalizado: API 403 y sin entrega del nuevo ingreso al JWT abierto',
                'suscripción de otro edificio sin movimientos',
                'resuscripción y recuperación completa del tablero',
              ]
            : [],
          receivedCounts: changes.map((records) => ({
            accessEvents: records.filter(
              (change) => change.table === 'access_events',
            ).length,
            visitMetadata: records.filter((change) => change.table === 'events')
              .length,
          })),
          cleanup: {
            errors: cleanupErrors,
            fixtureState: fixtures
              ? 'Actores y edificios desactivados; auditoría conservada'
              : 'Sin fixtures de dominio',
          },
        },
        null,
        2,
      ) + '\n',
    );
    if (cleanupErrors.length)
      throw new Error('Limpieza incompleta: ' + cleanupErrors.join(', '));
  });
});

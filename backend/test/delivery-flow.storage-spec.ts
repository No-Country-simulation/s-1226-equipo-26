import 'dotenv/config';
import { randomBytes, randomUUID } from 'node:crypto';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { assertLocalDatabase } from '../src/config/local-database.js';
import { assertLocalAuthUrl } from '../src/config/local-auth.js';

// Opt-in: test:storage. Sin mocks: Auth/JWT, HTTP, RLS y Storage locales.
// Los datos pertenecen a una organización temporal; no se modifica el seed.
const ids = {
  org: randomUUID(), building: randomUUID(), unit: randomUUID(),
  people: [randomUUID(), randomUUID()], accounts: [randomUUID(), randomUUID()],
  staff: randomUUID(), shift: randomUUID(), membership: randomUUID(),
};
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==',
  'base64',
);

describe('ED-204 · retiro por código con Auth, HTTP, RLS y Storage reales', () => {
  let sql: Client;
  let admin: SupabaseClient;
  let http: INestApplication<App> | undefined;
  const clients: SupabaseClient[] = [];
  const authIds: string[] = [];
  const tokens: string[] = [];
  let fixtures = false;

  beforeAll(async () => {
    assertLocalDatabase(process.env.DIRECT_URL);
    assertLocalDatabase(process.env.DATABASE_URL);
    assertLocalAuthUrl(process.env.SUPABASE_URL);
    const direct = new URL(process.env.DIRECT_URL!);
    const runtime = new URL(process.env.DATABASE_URL!);
    const auth = new URL(process.env.SUPABASE_URL!);
    if (direct.port !== '54322' || runtime.port !== '54322' ||
      direct.hostname !== runtime.hostname || runtime.username !== 'ediflow_app' ||
      auth.port !== '54321' || auth.protocol !== 'http:') {
      throw new Error('La prueba requiere el mismo stack local y el rol ediflow_app');
    }
    if (!process.env.SUPABASE_ANON_KEY) throw new Error('Falta SUPABASE_ANON_KEY local');
    sql = new Client({ connectionString: process.env.DIRECT_URL });
    await sql.connect();
    admin = createClient(auth.origin, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const bucket = await admin.storage.getBucket('deliveries');
    if (bucket.error || !bucket.data || bucket.data.public) {
      throw new Error('Provisiona primero el bucket privado deliveries');
    }
    const password = randomBytes(32).toString('hex');
    const emails = [0, 1].map((i) => `ed204-${ids.org}-${i}@example.test`);
    for (const email of emails) {
      const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
      if (error || !data.user) throw new Error('No se pudo crear el usuario temporal local');
      authIds.push(data.user.id);
    }
    await sql.query('BEGIN');
    try {
      await sql.query('INSERT INTO public.organizations(id,name) VALUES($1,$2)', [ids.org, `QA ED204 ${ids.org}`]);
      await sql.query('INSERT INTO public.buildings(id,org_id,name,address) VALUES($1,$2,$3,$3)', [ids.building, ids.org, 'QA ED204']);
      await sql.query("INSERT INTO public.units(id,org_id,building_id,code) VALUES($1,$2,$3,'QA-204')", [ids.unit, ids.org, ids.building]);
      for (let i = 0; i < 2; i++) {
        await sql.query('INSERT INTO public.people(id,org_id,full_name) VALUES($1,$2,$3)', [ids.people[i], ids.org, i === 0 ? 'Portería QA204' : 'Residente QA204']);
        await sql.query('INSERT INTO public.accounts(id,org_id,person_id,auth_user_id,updated_at) VALUES($1,$2,$3,$4,now())', [ids.accounts[i], ids.org, ids.people[i], authIds[i]]);
        await sql.query('INSERT INTO public.account_roles(org_id,account_id,role_code) VALUES($1,$2,$3)', [ids.org, ids.accounts[i], i === 0 ? 'porter' : 'resident']);
      }
      await sql.query("INSERT INTO public.staff(id,org_id,building_id,person_id,position) VALUES($1,$2,$3,$4,'QA ED204')", [ids.staff, ids.org, ids.building, ids.people[0]]);
      await sql.query("INSERT INTO public.shifts(id,org_id,building_id,staff_id,starts_at,ends_at) VALUES($1,$2,$3,$4,now()-interval '1 hour',now()+interval '1 hour')", [ids.shift, ids.org, ids.building, ids.staff]);
      await sql.query("INSERT INTO public.unit_memberships(id,org_id,building_id,unit_id,person_id,role,valid_from) VALUES($1,$2,$3,$4,$5,'owner',current_date-1)", [ids.membership, ids.org, ids.building, ids.unit, ids.people[1]]);
      await sql.query('COMMIT');
      fixtures = true;
    } catch (error) {
      await sql.query('ROLLBACK');
      throw error;
    }
    for (const email of emails) {
      const client = createClient(auth.origin, process.env.SUPABASE_ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      clients.push(client);
      const { data, error } = await client.auth.signInWithPassword({ email, password });
      if (error || !data.session) throw new Error('Falló el login temporal local');
      const verified = await client.auth.getClaims(data.session.access_token);
      if (verified.error || verified.data?.claims.org_id !== ids.org) throw new Error('Faltan los claims de EdiFlow');
      tokens.push(data.session.access_token);
    }
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    http = module.createNestApplication();
    await http.init();
  });

  it('crea sin unidad, adjunta foto, asigna, notifica y retira con el código del residente', async () => {
    const server = http!.getHttpServer();
    const porter = { Authorization: `Bearer ${tokens[0]}` };
    const resident = { Authorization: `Bearer ${tokens[1]}` };
    const created = await request(server).post('/deliveries').set(porter)
      .send({ buildingId: ids.building, type: 'paquete', trackingNumber: 'QA-204-REAL' }).expect(201);
    const id = created.body.id as string;
    expect(created.body.unitId).toBeNull();
    await request(server).post(`/deliveries/${id}/photo`).set(porter)
      .attach('photo', png, { filename: 'paquete.png', contentType: 'image/png' }).expect(201);
    await request(server).post(`/deliveries/${id}/assign`).set(porter).send({ unitId: ids.unit }).expect(200);
    await request(server).post(`/deliveries/${id}/notify`).set(porter).expect(200);
    await request(server).get(`/deliveries/${id}/pickup-code`).set(porter).expect(403);
    const eligible = await request(server).get(`/deliveries/${id}/pickup-eligible`).set(porter).expect(200);
    expect(eligible.body.items).toEqual([{ personId: ids.people[1], fullName: 'Residente QA204' }]);
    const codeResult = await request(server).get(`/deliveries/${id}/pickup-code`).set(resident).expect(200);
    const code = codeResult.body.pickupCode as string;
    expect(code).toMatch(/^\d{6}$/);
    const wrongCode = code === '000000' ? '000001' : '000000';
    await request(server).post(`/deliveries/${id}/pickup`).set(porter)
      .send({ method: 'code', personId: ids.people[1], code: wrongCode }).expect(400)
      .expect(({ body }) => expect(body.code).toBe('INVALID_PICKUP_CODE'));
    await request(server).post(`/deliveries/${id}/pickup`).set(porter)
      .send({ method: 'code', personId: ids.people[1], code }).expect(200);
    const retired = await request(server).get('/deliveries').set(porter)
      .query({ buildingId: ids.building, view: 'picked_up_today' }).expect(200);
    expect(retired.body.items).toEqual([expect.objectContaining({
      id, status: 'retirado', pickedUpByPersonName: 'Residente QA204', pickedUpAt: expect.any(String),
    })]);
    const attachments = await request(server).get(`/deliveries/${id}/attachments`).set(porter).expect(200);
    expect(attachments.body.items).toHaveLength(1);
    const attachmentId = attachments.body.items[0].id as string;
    const signed = await request(server).get(`/deliveries/${id}/attachments/${attachmentId}/url`).set(porter).expect(200);
    const response = await fetch(signed.body.url);
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
    const pending = await request(server).get('/deliveries').set(porter)
      .query({ buildingId: ids.building, view: 'pending' }).expect(200);
    expect(pending.body.total).toBe(0);
    // El filtro de edificio es opcional en GET; RLS mantiene el alcance.
    const all = await request(server).get('/deliveries').set(porter).expect(200);
    expect(all.body.items.map((item: { id: string }) => item.id)).toEqual([id]);
    await request(server).get(`/deliveries/${id}/pickup-code`).set(resident).expect(404);
  });

  afterAll(async () => {
    const errors: string[] = [];
    const clean = async (name: string, operation: () => Promise<unknown>) => {
      try { await operation(); } catch { errors.push(name); }
    };
    if (http) await clean('cerrar API', () => http!.close());
    if (fixtures) {
      await clean('eliminar objetos de prueba', async () => {
        const { rows } = await sql.query('SELECT storage_path FROM public.attachments WHERE org_id=$1', [ids.org]);
        if (rows.length) {
          const result = await admin.storage.from('deliveries').remove(rows.map((row: { storage_path: string }) => row.storage_path));
          if (result.error) throw result.error;
        }
      });
      // La auditoría es append-only. Se conservan las referencias y se desactivan
      // únicamente las identidades temporales creadas por esta ejecución.
      for (const table of ['accounts', 'people', 'staff', 'buildings']) {
        await clean(`desactivar ${table}`, () => sql.query(`UPDATE public.${table} SET is_active=false WHERE org_id=$1`, [ids.org]));
      }
    }
    for (const client of clients) await clean('cerrar sesión', () => client.auth.signOut());
    for (const id of authIds) await clean('eliminar Auth temporal', async () => {
      const result = await admin.auth.admin.deleteUser(id);
      if (result.error) throw result.error;
    });
    if (sql) await clean('cerrar PostgreSQL', () => sql.end());
    if (errors.length) throw new Error(`Limpieza incompleta: ${errors.join(', ')}`);
  });
});

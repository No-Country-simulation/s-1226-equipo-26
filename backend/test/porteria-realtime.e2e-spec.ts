import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDisposableDatabase, dropDisposableDatabase, type DisposableDatabase } from './helpers/e2e-database.js';

describe('ED-110 · lectura de Realtime con RLS y turno vigente', () => {
  let db: DisposableDatabase;
  const scopes = [0, 1, 2].map(() => ({
    org: randomUUID(), building: randomUUID(), unit: randomUUID(), person: randomUUID(),
    auth: randomUUID(), account: randomUUID(), staff: randomUUID(), shift: randomUUID(),
    visit: randomUUID(), pass: randomUUID(), entry: randomUUID(), event: randomUUID(),
  }));
  const [own, other, external] = scopes;

  beforeAll(async () => {
    db = await createDisposableDatabase({ prefix: 'ediflow_ed110' });
    // Preparación de fixtures en la base desechable, como los tests de ED-109.
    await db.admin.query('ALTER TABLE public.qr_passes DISABLE TRIGGER qr_passes_issue_guard');
    await db.admin.query("INSERT INTO public.roles(code,name) VALUES ('porter','Portería'),('resident','Residente')");
    for (const [index, scope] of scopes.entries()) {
      // El segundo edificio comparte organización, pero no el turno del primero.
      const org = index === 1 ? own.org : scope.org;
      if (index !== 1) await db.admin.query('INSERT INTO public.organizations(id,name) VALUES($1,$2)', [org, `ED110 ${index}`]);
      await db.admin.query('INSERT INTO public.buildings(id,org_id,name,address) VALUES($1,$2,$3,$3)', [scope.building, org, `Edificio ${index}`]);
      await db.admin.query("INSERT INTO public.units(id,org_id,building_id,code) VALUES($1,$2,$3,'101')", [scope.unit, org, scope.building]);
      await db.admin.query('INSERT INTO public.people(id,org_id,full_name) VALUES($1,$2,$3)', [scope.person, org, `Portería ${index}`]);
      await db.admin.query('INSERT INTO public.accounts(id,org_id,person_id,auth_user_id,updated_at) VALUES($1,$2,$3,$4,now())', [scope.account, org, scope.person, scope.auth]);
      await db.admin.query("INSERT INTO public.account_roles(org_id,account_id,role_code) VALUES($1,$2,'porter')", [org, scope.account]);
      await db.admin.query("INSERT INTO public.staff(id,org_id,building_id,person_id,position) VALUES($1,$2,$3,$4,'Portería')", [scope.staff, org, scope.building, scope.person]);
      await db.admin.query("INSERT INTO public.shifts(id,org_id,building_id,staff_id,starts_at,ends_at) VALUES($1,$2,$3,$4,now()-interval '1 hour',now()+interval '1 hour')", [scope.shift, org, scope.building, scope.staff]);
      await db.admin.query("INSERT INTO public.visits(id,org_id,building_id,unit_id,authorized_by_person_id,visitor_name,reason,valid_from,valid_to) VALUES($1,$2,$3,$4,$5,'Visita ED110','Prueba',now()-interval '1 hour',now()+interval '1 hour')", [scope.visit, org, scope.building, scope.unit, scope.person]);
      await db.admin.query("INSERT INTO public.qr_passes(id,org_id,building_id,unit_id,visit_id,token_hash,nonce,manual_code_hash,valid_from,valid_to) VALUES($1,$2,$3,$4,$5,$6,$6,$6,now()-interval '1 hour',now()+interval '1 hour')", [scope.pass, org, scope.building, scope.unit, scope.visit, randomUUID()]);
      await db.admin.query("INSERT INTO public.access_events(id,org_id,building_id,unit_id,pass_id,staff_id,direction) VALUES($1,$2,$3,$4,$5,$6,'in')", [scope.entry, org, scope.building, scope.unit, scope.pass, scope.staff]);
      for (const [entity, action] of [['visit', 'created'], ['visit', 'cancelled'], ['person', 'updated'], ['access', 'checked_in']]) {
        await db.admin.query("INSERT INTO public.events(id,org_id,building_id,actor_kind,entity_type,entity_id,action,payload) VALUES($1,$2,$3,'system',$4,$5,$6,$7::jsonb)", [entity === 'visit' && action === 'created' ? scope.event : randomUUID(), org, scope.building, entity, scope.visit, action, JSON.stringify({ note: 'No disponible para suscriptores' })]);
      }
    }
    await db.admin.query('ALTER TABLE public.qr_passes ENABLE TRIGGER qr_passes_issue_guard');
  }, 180_000);
  beforeEach(async () => { await db.admin.query('BEGIN'); });
  afterEach(async () => { await db.admin.query('ROLLBACK'); });
  afterAll(async () => { await dropDisposableDatabase(db); });

  async function asSubscriber(subject: string | null, sql = 'SELECT id FROM public.access_events ORDER BY id') {
    await db.admin.query('RESET ROLE');
    await db.admin.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify(subject ? { role: 'authenticated', sub: subject, org_id: subject === external.auth ? external.org : own.org, app_roles: ['porter'] } : {})]);
    await db.admin.query('SET LOCAL ROLE authenticated');
    return db.admin.query<{ id: string }>(sql);
  }

  it('lee los accesos del edificio del turno con JWT de EdiFlow', async () => {
    const result = await asSubscriber(own.auth);
    expect(result.rows.map((row) => row.id)).toEqual([own.entry]);
    expect(result.rows.some((row) => row.id === other.entry || row.id === external.entry)).toBe(false);
  });

  it('cada suscriptor recibe únicamente el ámbito de su propio turno', async () => {
    expect((await asSubscriber(other.auth)).rows.map((row) => row.id)).toEqual([other.entry]);
    expect((await asSubscriber(external.auth)).rows.map((row) => row.id)).toEqual([external.entry]);
  });

  it('no concede lectura sin identidad', async () => {
    expect((await asSubscriber(null)).rows).toEqual([]);
  });

  it('solo expone metadatos de altas y cancelaciones de visitas', async () => {
    const result = await asSubscriber(own.auth, "SELECT id,action,entity_type FROM public.events ORDER BY action");
    expect(result.rows).toHaveLength(2);
    expect(result.rows).toEqual(expect.arrayContaining([expect.objectContaining({ id: own.event })]));
    const privileges = await db.admin.query<{ allowed: boolean }>("SELECT has_column_privilege('authenticated','public.events','payload','SELECT') AS allowed");
    expect(privileges.rows[0].allowed).toBe(false);
  });

  for (const [name, change] of [
    ['cuenta desactivada', 'UPDATE public.accounts SET is_active=false WHERE id=$1'],
    ['persona desactivada', 'UPDATE public.people SET is_active=false WHERE id=$1'],
    ['edificio desactivado', 'UPDATE public.buildings SET is_active=false WHERE id=$1'],
    ['asignación desactivada', 'UPDATE public.staff SET is_active=false WHERE id=$1'],
    ['turno finalizado', "UPDATE public.shifts SET starts_at=now()-interval '2 hours',ends_at=now()-interval '1 hour' WHERE id=$1"],
  ] as const) {
    it(`deja de entregar filas con ${name}, conservando el mismo JWT`, async () => {
      const id = name.startsWith('cuenta') ? own.account : name.startsWith('persona') ? own.person
        : name.startsWith('edificio') ? own.building : name.startsWith('asignación') ? own.staff : own.shift;
      await db.admin.query(change, [id]);
      expect((await asSubscriber(own.auth)).rows).toEqual([]);
      expect((await asSubscriber(own.auth, 'SELECT id FROM public.events')).rows).toEqual([]);
    });
  }

  it('comprueba el rol vigente en la base', async () => {
    await db.admin.query("UPDATE public.account_roles SET role_code='resident' WHERE account_id=$1", [own.account]);
    expect((await asSubscriber(own.auth)).rows).toEqual([]);
  });

  it('no incorpora permisos de escritura ni de pases ni de auditoría completa', async () => {
    const permissions = await db.admin.query<{ writes: boolean; passes: boolean; payload: boolean; anon: boolean; create: boolean }>(`SELECT
      has_table_privilege('authenticated','public.access_events','INSERT,UPDATE,DELETE') AS writes,
      has_table_privilege('authenticated','public.qr_passes','SELECT') AS passes,
      has_column_privilege('authenticated','public.events','payload','SELECT') AS payload,
      has_table_privilege('anon','public.access_events','SELECT') AS anon,
      has_schema_privilege('ediflow_rls_reader','ediflow_private','CREATE') AS create`);
    expect(permissions.rows[0]).toEqual({ writes: false, passes: false, payload: false, anon: false, create: false });
  });
});

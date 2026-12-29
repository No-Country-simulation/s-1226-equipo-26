// @R-ACC-14 · T-50/C-12 · aceptación real del seed de demo ED-117.
// Ejecutar con: npm run db:seed:verify
// Usa la base local principal porque assertLocalDatabase exige /postgres.
// Antes de sembrar borra solo IDs fijos reproducibles y afirma que quedaron
// ausentes; si existe historial dependiente, aborta sin borrar nada.
// Si una corrida falla, ejecutá npm run db:seed con el código corregido para
// volver a dejar el dataset de demo disponible.

import 'dotenv/config';

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from 'pg';

import { assertLocalDatabase } from '../src/config/local-database.js';
import { redactSecrets } from '../src/config/local-setup.js';
import { deriveQrPassMaterial } from '../src/services/qr-passes.service.js';

const backendRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);
const directUrl = process.env.DIRECT_URL;
const appDatabaseUrl = process.env.DATABASE_URL;
const qrSecret = process.env.QR_SECRET;

assertLocalDatabase(directUrl);
assertLocalDatabase(appDatabaseUrl);

if (!directUrl || !appDatabaseUrl) {
  throw new Error('DIRECT_URL y DATABASE_URL son requeridas');
}
if (!qrSecret) {
  throw new Error('QR_SECRET es requerida');
}

const DIRECT_URL: string = directUrl;
const APP_DATABASE_URL: string = appDatabaseUrl;
const QR_SECRET: string = qrSecret;
// La membresía acotada tiene que cubrir la demo de la entrega final.
const DEMO_DATE = new Date('2027-01-05T23:59:59.000-03:00');
const SEED_AUTH_KEYS = [
  'SEED_AUTH_ADMIN_A',
  'SEED_AUTH_ADMIN_C',
  'SEED_AUTH_PORTER_ANDES',
  'SEED_AUTH_PORTER_B',
  'SEED_AUTH_RESIDENT_ANDES',
  'SEED_AUTH_RESIDENT_B',
  'SEED_AUTH_RESIDENT_C',
] as const;

const failures: string[] = [];

function seedId(number: number): string {
  return `ed1f1000-0000-4000-8000-${String(number).padStart(12, '0')}`;
}

const VISIT_IDS = [9001, 9002, 9003, 9004, 9005].map(seedId);
const PASS_IDS = [9101, 9102, 9103, 9104, 9105].map(seedId);
const ACCOUNT_IDS = [601, 602, 603, 604, 605, 606, 607].map(seedId);
const MEMBERSHIP_IDS = [501, 502].map(seedId);
const SHIFT_IDS = [801, 802, 803].map(seedId);

function check(name: string, condition: boolean, detail = ''): void {
  if (condition) {
    console.log(`  OK   ${name}`);
    return;
  }
  failures.push(name);
  console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
}

function redacted(message: string): string {
  const secrets = [
    DIRECT_URL,
    APP_DATABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    process.env.SEED_DEMO_PASSWORD,
    process.env.EDIFLOW_APP_DB_PASSWORD,
    process.env.QR_SECRET,
  ].filter((value): value is string => Boolean(value));
  return redactSecrets(message, secrets);
}

function runSeed(run: number): void {
  const env = { ...process.env };
  for (const key of SEED_AUTH_KEYS) {
    delete env[key];
  }

  const npmCli = process.env.npm_execpath;
  if (!npmCli) {
    throw new Error('Ejecutá la verificación con npm run db:seed:verify');
  }
  const result = spawnSync(process.execPath, [npmCli, 'run', 'db:seed'], {
    cwd: backendRoot,
    env,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
    timeout: 120_000,
  });

  if (result.error || result.status !== 0) {
    throw new Error(
      redacted(
        `Seed corrida ${run} falló (${result.status ?? result.error?.message})\n${result.stdout ?? ''}\n${result.stderr ?? ''}`,
      ),
    );
  }
  console.log(`  OK   npm run db:seed · corrida ${run}`);
}

interface ShiftRow {
  id: string;
  starts_at: Date;
  ends_at: Date;
}

async function readShifts(client: Client): Promise<ShiftRow[]> {
  const result = await client.query<ShiftRow>(
    `SELECT id, starts_at, ends_at FROM public.shifts
     WHERE id = ANY($1::uuid[]) ORDER BY id`,
    [SHIFT_IDS],
  );
  return result.rows;
}

interface DayRange {
  lower: Date;
  upper: Date;
}

async function readDayRanges(client: Client): Promise<{
  hoy: DayRange;
  ayer: DayRange;
  manana: DayRange;
}> {
  const result = await client.query<{
    label: string;
    day_lower: Date;
    day_upper: Date;
  }>(`
    SELECT 'hoy' AS label,
           lower(ediflow_private.local_day_range()) AS day_lower,
           upper(ediflow_private.local_day_range()) AS day_upper
    UNION ALL
    SELECT 'ayer',
           lower(ediflow_private.local_day_range(now() - interval '1 day')),
           upper(ediflow_private.local_day_range(now() - interval '1 day'))
    UNION ALL
    SELECT 'manana',
           lower(ediflow_private.local_day_range(now() + interval '1 day')),
           upper(ediflow_private.local_day_range(now() + interval '1 day'))
  `);
  const ranges = new Map(
    result.rows.map((row) => [
      row.label,
      { lower: row.day_lower, upper: row.day_upper },
    ]),
  );
  return {
    hoy: ranges.get('hoy')!,
    ayer: ranges.get('ayer')!,
    manana: ranges.get('manana')!,
  };
}

interface FixedCounts {
  visits: number;
  passes: number;
  accounts: number;
  linked_accounts: number;
  memberships: number;
  shifts: number;
  duplicate_tokens: number;
  duplicate_nonces: number;
}

async function readFixedCounts(client: Client): Promise<FixedCounts> {
  const result = await client.query<FixedCounts>(
    `SELECT
       (SELECT COUNT(*)::int FROM public.visits WHERE id = ANY($1::uuid[])) AS visits,
       (SELECT COUNT(*)::int FROM public.qr_passes WHERE id = ANY($2::uuid[])) AS passes,
       (SELECT COUNT(*)::int FROM public.accounts WHERE id = ANY($3::uuid[])) AS accounts,
       (SELECT COUNT(*)::int FROM public.accounts
        WHERE id = ANY($3::uuid[]) AND auth_user_id IS NOT NULL) AS linked_accounts,
       (SELECT COUNT(*)::int FROM public.unit_memberships
        WHERE id = ANY($4::uuid[])) AS memberships,
       (SELECT COUNT(*)::int FROM public.shifts WHERE id = ANY($5::uuid[])) AS shifts,
       (SELECT COUNT(*)::int FROM (
          SELECT token_hash FROM public.qr_passes
          GROUP BY token_hash HAVING COUNT(*) > 1
        ) d) AS duplicate_tokens,
       (SELECT COUNT(*)::int FROM (
          SELECT nonce FROM public.qr_passes
          GROUP BY nonce HAVING COUNT(*) > 1
        ) d) AS duplicate_nonces`,
    [VISIT_IDS, PASS_IDS, ACCOUNT_IDS, MEMBERSHIP_IDS, SHIFT_IDS],
  );
  return result.rows[0];
}

async function resetFixedFixtures(client: Client): Promise<void> {
  const history = await client.query<{
    access_events: number;
    events: number;
  }>(
    `SELECT
       (SELECT COUNT(*)::int FROM public.access_events
        WHERE pass_id = ANY($1::uuid[])) AS access_events,
       (SELECT COUNT(*)::int FROM public.events
        WHERE entity_id = ANY($2::uuid[])) AS events`,
    [
      PASS_IDS,
      [...VISIT_IDS, ...PASS_IDS, ...ACCOUNT_IDS, ...MEMBERSHIP_IDS, ...SHIFT_IDS],
    ],
  );
  if (history.rows[0].access_events > 0 || history.rows[0].events > 0) {
    throw new Error(
      'La verificación no borra historial dependiente de los IDs demo; usá una base local sin ese historial',
    );
  }

  const definitions = [
    { table: 'account_roles', column: 'account_id', ids: ACCOUNT_IDS },
    { table: 'qr_passes', column: 'id', ids: PASS_IDS },
    { table: 'accounts', column: 'id', ids: ACCOUNT_IDS },
    { table: 'visits', column: 'id', ids: VISIT_IDS },
    { table: 'unit_memberships', column: 'id', ids: MEMBERSHIP_IDS },
    { table: 'shifts', column: 'id', ids: SHIFT_IDS },
  ];

  await client.query('BEGIN');
  try {
    for (const definition of definitions) {
      await client.query(
        `DELETE FROM public.${definition.table} WHERE ${definition.column} = ANY($1::uuid[])`,
        [definition.ids],
      );
    }
    const remaining = await readFixedCounts(client);
    if (
      remaining.visits > 0 ||
      remaining.passes > 0 ||
      remaining.accounts > 0 ||
      remaining.memberships > 0 ||
      remaining.shifts > 0
    ) {
      throw new Error(`Reset incompleto: ${JSON.stringify(remaining)}`);
    }
    await client.query('COMMIT');
    console.log('  OK   Reset hermético: IDs fijos ausentes antes de sembrar');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

async function verifyCounts(client: Client): Promise<void> {
  const row = await readFixedCounts(client);
  check('Dos corridas crearon 5 visitas fijas, sin duplicados', row.visits === 5, `visits=${row.visits}`);
  check('Dos corridas crearon 5 pases fijos, sin duplicados', row.passes === 5, `passes=${row.passes}`);
  check(
    'Las 7 cuentas fijas fueron creadas y vinculadas',
    row.accounts === 7 && row.linked_accounts === 7,
    `accounts=${row.accounts}, linked=${row.linked_accounts}`,
  );
  check('Las membresías 501/502 fueron creadas', row.memberships === 2);
  check('Los 3 turnos fueron creados', row.shifts === 3);
  check('No hay token_hash duplicados', row.duplicate_tokens === 0);
  check('No hay nonce duplicados', row.duplicate_nonces === 0);
}

async function verifyMemberships(client: Client): Promise<void> {
  const unit = await client.query<{ code: string }>(
    'SELECT code FROM public.units WHERE id = $1',
    [seedId(111)],
  );
  check('Existe la unidad 402', unit.rows[0]?.code === '402');

  const result = await client.query<{
    person_id: string;
    role: string;
    valid_from: Date;
    valid_to: Date | null;
  }>(
    `SELECT person_id, role, valid_from, valid_to
     FROM public.unit_memberships WHERE unit_id = $1 ORDER BY role`,
    [seedId(111)],
  );
  const owner = result.rows.find((row) => row.role === 'owner');
  const tenant = result.rows.find((row) => row.role === 'tenant');
  check('Unidad 402 tiene owner y tenant', Boolean(owner && tenant));
  if (owner && tenant) {
    const differentPeople = owner.person_id !== tenant.person_id;
    const differentWindows =
      owner.valid_from.getTime() !== tenant.valid_from.getTime() ||
      owner.valid_to?.getTime() !== tenant.valid_to?.getTime();
    check(
      'Owner y tenant son personas distintas con vigencias distintas',
      differentPeople && differentWindows,
    );
    check(
      'La membresía del tenant sigue vigente el día de la demo',
      tenant.valid_from <= DEMO_DATE &&
        (tenant.valid_to === null || tenant.valid_to > DEMO_DATE),
      `valid_to=${tenant.valid_to?.toISOString()}`,
    );
  }

  const old = await client.query<{ n: number }>(
    'SELECT COUNT(*)::int AS n FROM public.unit_memberships WHERE unit_id = $1',
    [seedId(101)],
  );
  check('La unidad 101 ya no conserva membresías de demo', old.rows[0].n === 0);
}

async function verifyShifts(
  first: ShiftRow[],
  second: ShiftRow[],
): Promise<void> {
  check('Existen los 3 turnos fijos', first.length === 3 && second.length === 3);
  const firstById = new Map(first.map((row) => [row.id, row]));
  const now = Date.now();
  for (const current of second) {
    const previous = firstById.get(current.id);
    const renewed = Boolean(
      previous &&
        current.starts_at.getTime() > previous.starts_at.getTime() &&
        current.ends_at.getTime() > previous.ends_at.getTime(),
    );
    const future = current.id === seedId(803);
    const windowOk = future
      ? current.starts_at.getTime() > now &&
        current.ends_at.getTime() > current.starts_at.getTime()
      : current.starts_at.getTime() <= now && current.ends_at.getTime() > now;
    check(
      `Turno ${current.id} renovado con ventana ${future ? 'futura' : 'vigente'}`,
      renewed && windowOk,
    );
  }
}

async function verifyVisits(admin: Client, app: Client): Promise<void> {
  const result = await admin.query<{
    id: string;
    visitor_name: string;
    reason: string;
    valid_from: Date;
    valid_to: Date;
    status: string;
  }>(
    `SELECT id, visitor_name, reason, valid_from, valid_to, status
     FROM public.visits WHERE id = ANY($1::uuid[]) ORDER BY id`,
    [VISIT_IDS],
  );
  check('Existen las 5 visitas de demo', result.rows.length === 5);

  const ranges = await readDayRanges(app);
  const expected = new Map([
    [seedId(9001), ranges.hoy],
    [seedId(9002), ranges.ayer],
    [seedId(9003), ranges.manana],
    [seedId(9004), ranges.hoy],
    [seedId(9005), ranges.hoy],
  ]);
  const generic = /test|prueba|asdf/i;

  for (const visit of result.rows) {
    const range = expected.get(visit.id);
    check(
      `Visita ${visit.id} usa su día local y nombre ficticio`,
      Boolean(
        range &&
          visit.valid_from.getTime() === range.lower.getTime() &&
          visit.valid_to.getTime() === range.upper.getTime() &&
          visit.status === 'programada' &&
          !generic.test(visit.visitor_name) &&
          !generic.test(visit.reason),
      ),
      `${visit.visitor_name} · ${visit.status}`,
    );
  }
}

async function verifyPasses(client: Client): Promise<void> {
  const result = await client.query<{
    id: string;
    status: string;
    valid_from: Date;
    valid_to: Date;
    used_at: Date | null;
    used_by_staff_id: string | null;
    nonce: string;
    token_hash: string;
    manual_code_hash: string;
  }>(
    `SELECT id, status, valid_from, valid_to, used_at, used_by_staff_id,
            nonce, token_hash, manual_code_hash
     FROM public.qr_passes WHERE id = ANY($1::uuid[]) ORDER BY id`,
    [PASS_IDS],
  );
  check('Existen los 5 pases de demo', result.rows.length === 5);
  const rows = new Map(result.rows.map((row) => [row.id, row]));
  const now = Date.now();
  const vigente = rows.get(seedId(9101));
  const futuro = rows.get(seedId(9102));
  const vencido = rows.get(seedId(9103));
  const usado = rows.get(seedId(9104));
  const revocado = rows.get(seedId(9105));

  check(
    'Pase 9101 emitido y vigente',
    vigente?.status === 'emitido' &&
      vigente.valid_from.getTime() <= now &&
      vigente.valid_to.getTime() > now,
  );
  check(
    'Pase 9102 emitido con valid_from futura',
    futuro?.status === 'emitido' && futuro.valid_from.getTime() > now,
  );
  check(
    'Pase 9103 vencido',
    vencido?.status === 'vencido' && vencido.valid_to.getTime() <= now,
  );
  check(
    'Pase 9104 usado con validador',
    usado?.status === 'usado' && Boolean(usado.used_at && usado.used_by_staff_id),
  );
  check('Pase 9105 revocado', revocado?.status === 'revocado');

  // Sin el material derivado de QR_SECRET, portería no puede reconocer el pase.
  for (const row of result.rows) {
    const expected = deriveQrPassMaterial(QR_SECRET, row.id, row.nonce);
    check(
      `Pase ${row.id} tiene QR y código manual reconocibles por portería`,
      /^[A-Za-z0-9_-]{22}$/.test(row.nonce) &&
        row.token_hash === expected.tokenHash &&
        row.manual_code_hash === expected.manualCodeHash,
    );
  }
}

async function verifyGuards(client: Client): Promise<void> {
  const triggers = await client.query<{ tgname: string; tgenabled: string }>(
    `SELECT tgname, tgenabled FROM pg_trigger
     WHERE tgname IN (
       'qr_passes_issue_guard',
       'visits_app_update_guard',
       'visits_revoke_passes_on_cancel'
     ) ORDER BY tgname`,
  );
  check('Los 3 triggers quedan habilitados', triggers.rows.length === 3);
  for (const trigger of triggers.rows) {
    check(`Trigger ${trigger.tgname} con tgenabled=O`, trigger.tgenabled === 'O');
  }

  const rls = await client.query<{
    relname: string;
    relrowsecurity: boolean;
  }>(
    `SELECT relname, relrowsecurity FROM pg_class
     WHERE relname IN ('visits', 'qr_passes')
       AND relnamespace = 'public'::regnamespace ORDER BY relname`,
  );
  check('RLS sigue activo en visits y qr_passes', rls.rows.length === 2);
  for (const table of rls.rows) {
    check(`RLS activo en ${table.relname}`, table.relrowsecurity);
  }

  const bypass = await client.query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM pg_roles
     WHERE left(rolname, 8) = 'ediflow_' AND rolbypassrls = true`,
  );
  check('Ningún rol ediflow recibe BYPASSRLS', bypass.rows[0].n === 0);
}

async function verifyDirectWriteRejected(client: Client): Promise<void> {
  await client.query('BEGIN');
  try {
    let rejected = false;
    try {
      await client.query(
        `INSERT INTO public.qr_passes
         (id, org_id, building_id, unit_id, visit_id, token_hash, nonce,
          manual_code_hash, valid_from, valid_to, status)
         SELECT $1, v.org_id, v.building_id, v.unit_id, v.id,
                'verify-direct-token', 'verify-direct-nonce',
                'verify-direct-manual', v.valid_from, v.valid_to, 'emitido'
         FROM public.visits v WHERE v.id = $2`,
        [seedId(9999), seedId(9001)],
      );
    } catch (error) {
      const sqlError = error as { code?: string; message?: string };
      rejected =
        sqlError.code === '42501' || /no autorizado/i.test(sqlError.message ?? '');
    }
    check('Escritura directa como postgres sigue rechazada', rejected);
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
  }
}

async function verifyReseedRestoresUsedFixtures(client: Client): Promise<void> {
  await client.query('BEGIN');
  try {
    // Simula un ensayo previo de la demo: el pase vigente ya registró su entrada.
    await client.query(
      `INSERT INTO public.access_events
       (id, org_id, building_id, unit_id, pass_id, staff_id, direction)
       SELECT $1, org_id, building_id, unit_id, id, $2, 'in'
       FROM public.qr_passes WHERE id = $3`,
      [seedId(9201), seedId(701), seedId(9101)],
    );
    await client.query(
      'ALTER TABLE public.visits DISABLE TRIGGER visits_app_update_guard',
    );
    await client.query(
      `UPDATE public.visits SET status = 'cancelada' WHERE id = $1`,
      [seedId(9001)],
    );
    await client.query(
      'ALTER TABLE public.visits ENABLE TRIGGER visits_app_update_guard',
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }

  runSeed(3);
  const result = await client.query<{ status: string }>(
    'SELECT status FROM public.visits WHERE id = $1',
    [seedId(9001)],
  );
  check(
    'El re-seed restaura una visita cancelada a programada',
    result.rows[0]?.status === 'programada',
    `status=${result.rows[0]?.status}`,
  );

  const entries = await client.query<{ n: number }>(
    'SELECT COUNT(*)::int AS n FROM public.access_events WHERE pass_id = ANY($1::uuid[])',
    [PASS_IDS],
  );
  check(
    'El re-seed limpia las entradas de los pases de demo',
    entries.rows[0].n === 0,
    `entradas=${entries.rows[0].n}`,
  );
}

async function main(): Promise<void> {
  const admin = new Client({ connectionString: DIRECT_URL });
  const app = new Client({ connectionString: APP_DATABASE_URL });
  await admin.connect();
  await app.connect();

  try {
    await resetFixedFixtures(admin);
    runSeed(1);
    const firstShifts = await readShifts(admin);
    runSeed(2);
    const secondShifts = await readShifts(admin);

    await verifyCounts(admin);
    await verifyMemberships(admin);
    await verifyShifts(firstShifts, secondShifts);
    await verifyVisits(admin, app);
    await verifyPasses(admin);
    await verifyGuards(admin);
    await verifyDirectWriteRejected(admin);

    await verifyReseedRestoresUsedFixtures(admin);
  } finally {
    await app.end().catch(() => undefined);
    await admin.end().catch(() => undefined);
  }

  if (failures.length > 0) {
    console.error(`\nROJO: ${failures.length} verificaciones fallaron:`);
    for (const failure of failures) {
      console.error(`  - ${failure}`);
    }
    process.exitCode = 1;
    return;
  }
  console.log('\nVERDE: aceptación R-ACC-14 / C-12 completa.');
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(redacted(message));
  process.exitCode = 1;
});

import 'dotenv/config';
import { createHmac } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { MembershipRole } from '../src/generated/prisma/enums.js';
import { Client as PgClient } from 'pg';
import { assertLocalDatabase } from '../src/config/local-database.js';
import {
  resolveSeedAuthUserId,
  type SeedAuthAccount,
} from '../src/config/local-auth.js';
import { deriveQrPassMaterial } from '../src/services/qr-passes.service.js';

// ==========================================
// CONFIGURACIÓN DE PRISMA
// ==========================================

const databaseUrl = process.env.DIRECT_URL;

assertLocalDatabase(databaseUrl);

if (!databaseUrl) {
  throw new Error('DIRECT_URL no configurada');
}

// Tipo estrecho: después del guard, databaseUrl es string definitivo.
const directUrl: string = databaseUrl;

const qrSecretValue = process.env.QR_SECRET;

if (!qrSecretValue || qrSecretValue.trim().length < 32) {
  throw new Error(
    'QR_SECRET no configurada o con menos de 32 caracteres. Ejecutá npm run setup:local.',
  );
}

// Tiene que ser el mismo secreto que usa la API para reconocer los pases.
const qrSecret: string = qrSecretValue;

const adapter = new PrismaPg({
  connectionString: directUrl,
});

const prisma = new PrismaClient({ adapter });

function seedId(number: number): string {
  return `ed1f1000-0000-4000-8000-${String(number).padStart(12, '0')}`;
}

// ==========================================
// RESOLUCIÓN DE USUARIOS AUTH (ED-117 · T-49)
// ==========================================

// Cuentas de demo: si SEED_AUTH_* está definida se respeta; si falta, se busca
// o crea el usuario confirmado en Supabase Auth local con correo fijo de demo.
const DEMO_ACCOUNTS: Array<
  SeedAuthAccount & {
    accountId: string;
    orgId: string;
    personId: string;
    roleCode: string;
  }
> = [
  {
    envName: 'SEED_AUTH_ADMIN_A',
    email: 'admin-a@demo.ediflow.local',
    envValue: process.env.SEED_AUTH_ADMIN_A,
    accountId: seedId(601),
    orgId: seedId(1),
    personId: seedId(401),
    roleCode: 'admin',
  },
  {
    envName: 'SEED_AUTH_ADMIN_C',
    email: 'admin-c@demo.ediflow.local',
    envValue: process.env.SEED_AUTH_ADMIN_C,
    accountId: seedId(602),
    orgId: seedId(2),
    personId: seedId(402),
    roleCode: 'admin',
  },
  {
    envName: 'SEED_AUTH_PORTER_ANDES',
    email: 'porter-andes@demo.ediflow.local',
    envValue: process.env.SEED_AUTH_PORTER_ANDES,
    accountId: seedId(603),
    orgId: seedId(1),
    personId: seedId(403),
    roleCode: 'porter',
  },
  {
    envName: 'SEED_AUTH_PORTER_B',
    email: 'porter-b@demo.ediflow.local',
    envValue: process.env.SEED_AUTH_PORTER_B,
    accountId: seedId(604),
    orgId: seedId(1),
    personId: seedId(404),
    roleCode: 'porter',
  },
  {
    envName: 'SEED_AUTH_RESIDENT_ANDES',
    email: 'resident-andes@demo.ediflow.local',
    envValue: process.env.SEED_AUTH_RESIDENT_ANDES,
    accountId: seedId(605),
    orgId: seedId(1),
    personId: seedId(405),
    roleCode: 'resident',
  },
  {
    envName: 'SEED_AUTH_RESIDENT_B',
    email: 'resident-b@demo.ediflow.local',
    envValue: process.env.SEED_AUTH_RESIDENT_B,
    accountId: seedId(606),
    orgId: seedId(1),
    personId: seedId(406),
    roleCode: 'resident',
  },
  {
    envName: 'SEED_AUTH_RESIDENT_C',
    email: 'resident-c@demo.ediflow.local',
    envValue: process.env.SEED_AUTH_RESIDENT_C,
    accountId: seedId(607),
    orgId: seedId(2),
    personId: seedId(407),
    roleCode: 'resident',
  },
];

async function resolveDemoAuthUsers(): Promise<Map<string, string>> {
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const seedDemoPassword = process.env.SEED_DEMO_PASSWORD;

  // Si todas las SEED_AUTH_* están definidas, no hace falta tocar Auth.
  const allExplicit = DEMO_ACCOUNTS.every((a) => a.envValue?.trim());
  if (allExplicit) {
    return new Map(DEMO_ACCOUNTS.map((a) => [a.envName, a.envValue!.trim()]));
  }

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      'Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY para resolver usuarios de demo. ' +
        'Definí las SEED_AUTH_* explícita o ejecutá npm run setup:local.',
    );
  }

  const resolved = new Map<string, string>();
  for (const account of DEMO_ACCOUNTS) {
    const authUserId = await resolveSeedAuthUserId(account, {
      supabaseUrl,
      serviceRoleKey,
      seedDemoPassword,
    });
    resolved.set(account.envName, authUserId);
    console.log(`  ${account.envName} → ${authUserId}`);
  }
  return resolved;
}

// ==========================================
// RANGOS DE DÍA LOCAL (ED-117 · T-50)
// ==========================================
// `local_day_range()` tiene EXECUTE solo para ediflow_app/ediflow_rls_reader/
// ediflow_access_writer (no para postgres). Se consulta con una conexión
// separada como ediflow_app (DATABASE_URL), igual que hace la API en producción.
// No se duplica la lógica de zona horaria en TypeScript.

interface DayRange {
  label: string;
  dayLower: Date;
  dayUpper: Date;
}

async function fetchDayRanges(): Promise<Map<string, DayRange>> {
  const appDatabaseUrl = process.env.DATABASE_URL;
  if (!appDatabaseUrl) {
    throw new Error('DATABASE_URL no configurada');
  }

  const app = new PgClient({ connectionString: appDatabaseUrl });
  await app.connect();

  try {
    const result = await app.query<{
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

    return new Map(
      result.rows.map((r) => [
        r.label,
        { label: r.label, dayLower: r.day_lower, dayUpper: r.day_upper },
      ]),
    );
  } finally {
    await app.end();
  }
}

// ==========================================
// FIXTURES DE VISITAS Y PASES (ED-117 · T-50)
// ==========================================
// Setup privilegiado delimitado a fixtures (decisión Kevin 2026-12-21, T-05):
// los guards son default deny también para postgres. El DISABLE/ENABLE de
// triggers solo vive dentro de la transacción de setup; RLS permanece activo
// y no se otorga BYPASSRLS. Se usa una conexión pg separada, fuera de la
// transacción Prisma, con el mismo patrón documentado en
// test/access-audit.e2e-spec.ts.

interface PassFixture {
  id: string;
  visitId: string;
  status: 'emitido' | 'usado' | 'vencido' | 'revocado';
  usedAt: Date | null;
  usedByStaffId: string | null;
}

// Nonce estable entre corridas (el QR de demo no cambia al repetir el seed) y
// con el mismo formato que emite la API: 16 bytes en base64url. Se deriva del
// secreto para que nadie pueda predecirlo leyendo el repositorio.
function demoPassNonce(passId: string): string {
  return createHmac('sha256', qrSecret)
    .update(`seed-nonce-v1\0${passId}`, 'utf8')
    .digest()
    .subarray(0, 16)
    .toString('base64url');
}

function buildPassFixtures(usedAtHoy: Date): PassFixture[] {
  return [
    // emitido vigente: hereda la ventana de la visita de hoy (9001)
    { id: seedId(9101), visitId: seedId(9001), status: 'emitido', usedAt: null, usedByStaffId: null },
    // emitido futuro: la visita de mañana (9003) tiene valid_from futura
    { id: seedId(9102), visitId: seedId(9003), status: 'emitido', usedAt: null, usedByStaffId: null },
    // vencido: la visita de ayer (9002) tiene valid_to pasada
    { id: seedId(9103), visitId: seedId(9002), status: 'vencido', usedAt: null, usedByStaffId: null },
    // usado: used_at dentro del período de hoy + used_by_staff_id (Conserje Andes)
    { id: seedId(9104), visitId: seedId(9001), status: 'usado', usedAt: usedAtHoy, usedByStaffId: seedId(701) },
    // revocado
    { id: seedId(9105), visitId: seedId(9001), status: 'revocado', usedAt: null, usedByStaffId: null },
  ];
}

async function seedDemoVisitsAndPasses(
  hoy: DayRange,
  ayer: DayRange,
  manana: DayRange,
  usedAtHoy: Date,
): Promise<void> {
  const admin = new PgClient({ connectionString: directUrl });
  await admin.connect();

  // Ventana de visita: el día local completo (dayLower → dayUpper).
  const visitWindow = (day: DayRange) => ({
    validFrom: day.dayLower,
    validTo: day.dayUpper,
  });

  const demoVisits = [
    {
      id: seedId(9001),
      orgId: seedId(1),
      buildingId: seedId(10),
      unitId: seedId(111), // unidad 402
      authorizedByPersonId: seedId(405),
      visitorName: 'Mariana López',
      reason: 'Visita familiar de fin de semana',
      ...visitWindow(hoy),
    },
    {
      id: seedId(9002),
      orgId: seedId(1),
      buildingId: seedId(10),
      unitId: seedId(111),
      authorizedByPersonId: seedId(405),
      visitorName: 'Carlos Fernández',
      reason: 'Entrega de paquetería voluminosa',
      ...visitWindow(ayer),
    },
    {
      id: seedId(9003),
      orgId: seedId(1),
      buildingId: seedId(10),
      unitId: seedId(111),
      authorizedByPersonId: seedId(408),
      visitorName: 'Lucía Ramírez',
      reason: 'Sesión de fotografía familiar programada',
      ...visitWindow(manana),
    },
    {
      id: seedId(9004),
      orgId: seedId(1),
      buildingId: seedId(11),
      unitId: seedId(201),
      authorizedByPersonId: seedId(406),
      visitorName: 'Diego Morales',
      reason: 'Reunión de trabajo con inquilino',
      ...visitWindow(hoy),
    },
    {
      id: seedId(9005),
      orgId: seedId(2),
      buildingId: seedId(12),
      unitId: seedId(301),
      authorizedByPersonId: seedId(407),
      visitorName: 'Sofía Herrera',
      reason: 'Visita de amigos desde otra ciudad',
      ...visitWindow(hoy),
    },
  ];

  const passFixtures = buildPassFixtures(usedAtHoy);

  try {
    // --- Visitas: DISABLE visits_app_update_guard ---
    await admin.query('BEGIN');
    try {
      await admin.query(
        'ALTER TABLE public.visits DISABLE TRIGGER visits_app_update_guard',
      );
      for (const visit of demoVisits) {
        await admin.query(
          `INSERT INTO public.visits
           (id, org_id, building_id, unit_id, authorized_by_person_id,
            visitor_name, reason, valid_from, valid_to, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'programada')
           ON CONFLICT (id) DO UPDATE SET
             visitor_name = EXCLUDED.visitor_name,
             reason = EXCLUDED.reason,
             valid_from = EXCLUDED.valid_from,
             valid_to = EXCLUDED.valid_to,
             status = 'programada'::visit_status`,
          [
            visit.id,
            visit.orgId,
            visit.buildingId,
            visit.unitId,
            visit.authorizedByPersonId,
            visit.visitorName,
            visit.reason,
            visit.validFrom,
            visit.validTo,
          ],
        );
      }
      await admin.query(
        'ALTER TABLE public.visits ENABLE TRIGGER visits_app_update_guard',
      );
      await admin.query('COMMIT');
    } catch (error) {
      await admin.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
    console.log('5 visitas de demo creadas o verificadas');

    // --- Pases: DISABLE qr_passes_issue_guard ---
    for (const pass of passFixtures) {
      const nonce = demoPassNonce(pass.id);
      const material = deriveQrPassMaterial(qrSecret, pass.id, nonce);
      await admin.query('BEGIN');
      try {
        await admin.query(
          'ALTER TABLE public.qr_passes DISABLE TRIGGER qr_passes_issue_guard',
        );
        // El pase vuelve a su estado inicial: si conservara la entrada de un
        // ensayo anterior, el próximo check-in chocaría con el índice único
        // (pass_id, direction). Solo toca los pases fijos de la base local.
        await admin.query('DELETE FROM public.access_events WHERE pass_id = $1', [
          pass.id,
        ]);
        await admin.query(
          `INSERT INTO public.qr_passes
           (id, org_id, building_id, unit_id, visit_id, token_hash, nonce,
            manual_code_hash, valid_from, valid_to, used_at, status,
            used_by_staff_id)
           SELECT $1, v.org_id, v.building_id, v.unit_id, v.id,
                  $2, $3, $4, v.valid_from, v.valid_to, $5, $6::qr_pass_status, $7
           FROM public.visits v WHERE v.id = $8
           ON CONFLICT (id) DO UPDATE SET
             token_hash = EXCLUDED.token_hash,
             nonce = EXCLUDED.nonce,
             manual_code_hash = EXCLUDED.manual_code_hash,
             status = EXCLUDED.status,
             used_at = EXCLUDED.used_at,
             used_by_staff_id = EXCLUDED.used_by_staff_id,
             valid_from = EXCLUDED.valid_from,
             valid_to = EXCLUDED.valid_to`,
          [
            pass.id,
            material.tokenHash,
            nonce,
            material.manualCodeHash,
            pass.usedAt,
            pass.status,
            pass.usedByStaffId,
            pass.visitId,
          ],
        );
        await admin.query(
          'ALTER TABLE public.qr_passes ENABLE TRIGGER qr_passes_issue_guard',
        );
        await admin.query('COMMIT');
      } catch (error) {
        await admin.query('ROLLBACK').catch(() => undefined);
        throw error;
      }
    }
    console.log('5 pases de demo creados o verificados (5 estados)');
  } finally {
    await admin.end();
  }
}

// ==========================================
// FUNCIÓN PRINCIPAL
// ==========================================

async function main() {
  console.log('Iniciando seed de EdiFlow...');

  // Resolver usuarios Auth antes de abrir la transacción (evita mantenerla
  // abierta durante llamadas HTTP a Supabase Auth local).
  const authUsers = await resolveDemoAuthUsers();

  // Consultar rangos de día local como ediflow_app (postgres no tiene EXECUTE).
  const dayRanges = await fetchDayRanges();
  const hoy = dayRanges.get('hoy')!;
  const ayer = dayRanges.get('ayer')!;
  const manana = dayRanges.get('manana')!;

  await prisma.$transaction(
    async (tx) => {
      // ======================================
      // ORGANIZACIONES
      // ======================================

      const orgA = await tx.organization.upsert({
        where: { id: seedId(1) },
        update: {},
        create: { id: seedId(1), name: 'Organización A' },
      });

      const orgC = await tx.organization.upsert({
        where: { id: seedId(2) },
        update: {},
        create: { id: seedId(2), name: 'Organización C' },
      });

      console.log('Organizaciones creadas o verificadas');

      // ======================================
      // EDIFICIOS
      // ======================================

      const buildingA = await tx.building.upsert({
        where: { id: seedId(10) },
        update: {},
        create: {
          id: seedId(10),
          orgId: orgA.id,
          name: 'Torre Andes',
          address: 'Av. Andes 100',
        },
      });

      const buildingB = await tx.building.upsert({
        where: { id: seedId(11) },
        update: {},
        create: {
          id: seedId(11),
          orgId: orgA.id,
          name: 'Edificio B',
          address: 'Av. Central 200',
        },
      });

      const buildingC = await tx.building.upsert({
        where: { id: seedId(12) },
        update: {},
        create: {
          id: seedId(12),
          orgId: orgC.id,
          name: 'Edificio C',
          address: 'Av. Principal 300',
        },
      });

      console.log('Edificios creados o verificados');

      // ======================================
      // TORRES
      // ======================================

      const towerA = await tx.tower.upsert({
        where: { id: seedId(20) },
        update: {},
        create: {
          id: seedId(20),
          orgId: orgA.id,
          buildingId: buildingA.id,
          name: 'Torre A',
        },
      });

      const towerB = await tx.tower.upsert({
        where: { id: seedId(21) },
        update: {},
        create: {
          id: seedId(21),
          orgId: orgA.id,
          buildingId: buildingA.id,
          name: 'Torre B',
        },
      });

      console.log('Torres creadas o verificadas');

      // ======================================
      // 60 UNIDADES DE TORRE ANDES
      // ======================================

      for (const [towerIndex, tower] of [towerA, towerB].entries()) {
        for (let floor = 1; floor <= 10; floor++) {
          for (let apartment = 1; apartment <= 3; apartment++) {
            const number = `${floor}${String(apartment).padStart(2, '0')}`;
            const code = towerIndex === 0 ? number : `B-${number}`;
            const id = seedId(100 + towerIndex * 30 + (floor - 1) * 3 + apartment);

            await tx.unit.upsert({
              where: { id },
              update: {},
              create: {
                id,
                orgId: orgA.id,
                buildingId: buildingA.id,
                towerId: tower.id,
                code,
              },
            });
          }
        }
      }

      console.log('60 unidades de Torre Andes verificadas');

      // ======================================
      // UNIDADES DE EDIFICIOS B Y C
      // ======================================

      for (let i = 1; i <= 10; i++) {
        const id = seedId(200 + i);
        await tx.unit.upsert({
          where: { id },
          update: {},
          create: {
            id,
            orgId: orgA.id,
            buildingId: buildingB.id,
            towerId: null,
            code: String(100 + i),
          },
        });
      }

      for (let i = 1; i <= 5; i++) {
        const id = seedId(300 + i);
        await tx.unit.upsert({
          where: { id },
          update: {},
          create: {
            id,
            orgId: orgC.id,
            buildingId: buildingC.id,
            towerId: null,
            code: String(100 + i),
          },
        });
      }

      console.log('Unidades de edificios B y C verificadas');

      // ======================================
      // CATÁLOGO DE ROLES
      // ======================================

      const roles = [
        { code: 'admin', name: 'Administrador', description: 'Administración de la organización' },
        { code: 'porter', name: 'Portería', description: 'Operaciones según turnos vigentes' },
        { code: 'resident', name: 'Residente', description: 'Acceso según membresías vigentes' },
      ];

      for (const role of roles) {
        await tx.role.upsert({
          where: { code: role.code },
          update: {},
          create: role,
        });
      }

      console.log('Roles creados o verificados');

      // ======================================
      // PERSONAS
      // ======================================

      const people = [
        { id: seedId(401), orgId: orgA.id, fullName: 'Administrador A' },
        { id: seedId(402), orgId: orgC.id, fullName: 'Administrador C' },
        { id: seedId(403), orgId: orgA.id, fullName: 'Conserje Andes' },
        { id: seedId(404), orgId: orgA.id, fullName: 'Conserje B' },
        { id: seedId(405), orgId: orgA.id, fullName: 'Residente Andes' },
        { id: seedId(406), orgId: orgA.id, fullName: 'Residente B' },
        { id: seedId(407), orgId: orgC.id, fullName: 'Residente C' },
        { id: seedId(408), orgId: orgA.id, fullName: 'Familiar Andes' },
      ];

      for (const person of people) {
        await tx.person.upsert({
          where: { id: person.id },
          update: {},
          create: person,
        });
      }

      console.log('8 personas creadas o verificadas');

      // ======================================
      // MEMBRESÍAS
      // ======================================
      // ED-117: las membresías de demo viven en la unidad 402 (Torre Andes)
      // con vigencias distintas para propietario e inquilino (RN-06).

      const memberships = [
        {
          id: seedId(501),
          orgId: orgA.id,
          buildingId: buildingA.id,
          unitId: seedId(111), // unidad 402, Torre A
          personId: seedId(405),
          role: MembershipRole.OWNER,
          validFrom: new Date('2020-01-01T00:00:00.000Z'),
          validTo: null, // propietario: vigencia abierta
        },
        {
          id: seedId(502),
          orgId: orgA.id,
          buildingId: buildingA.id,
          unitId: seedId(111), // unidad 402, Torre A
          personId: seedId(408),
          role: MembershipRole.TENANT,
          validFrom: new Date('2026-01-01T00:00:00.000Z'),
          validTo: new Date('2028-01-01T00:00:00.000Z'), // inquilino: vigencia acotada, cubre la demo
        },
        {
          id: seedId(503),
          orgId: orgA.id,
          buildingId: buildingB.id,
          unitId: seedId(201),
          personId: seedId(406),
          role: MembershipRole.TENANT,
          validFrom: new Date('2020-01-01T00:00:00.000Z'),
          validTo: null,
        },
        {
          id: seedId(504),
          orgId: orgC.id,
          buildingId: buildingC.id,
          unitId: seedId(301),
          personId: seedId(407),
          role: MembershipRole.OWNER,
          validFrom: new Date('2020-01-01T00:00:00.000Z'),
          validTo: null,
        },
      ];

      for (const membership of memberships) {
        await tx.unitMembership.upsert({
          where: { id: membership.id },
          update: {
            unitId: membership.unitId,
            validFrom: membership.validFrom,
            validTo: membership.validTo,
          },
          create: membership,
        });
      }

      console.log('4 membresías creadas o verificadas (unidad 402 con vigencias distintas)');

      // ======================================
      // PERSONAL DE PORTERÍA
      // ======================================

      const staffMembers = [
        { id: seedId(701), orgId: orgA.id, buildingId: buildingA.id, personId: seedId(403), position: 'Conserje' },
        { id: seedId(702), orgId: orgA.id, buildingId: buildingB.id, personId: seedId(404), position: 'Conserje' },
        { id: seedId(703), orgId: orgA.id, buildingId: buildingB.id, personId: seedId(403), position: 'Conserje' },
      ];

      for (const staff of staffMembers) {
        await tx.staff.upsert({
          where: { id: staff.id },
          update: {},
          create: staff,
        });
      }

      console.log('3 asignaciones de staff verificadas');

      // ======================================
      // TURNOS (fechas renovadas en cada corrida)
      // ======================================

      const now = new Date();
      const hour = 60 * 60 * 1000;

      const shifts = [
        {
          id: seedId(801),
          orgId: orgA.id,
          buildingId: buildingA.id,
          staffId: seedId(701),
          startsAt: new Date(now.getTime() - hour),
          endsAt: new Date(now.getTime() + 7 * hour),
        },
        {
          id: seedId(802),
          orgId: orgA.id,
          buildingId: buildingB.id,
          staffId: seedId(702),
          startsAt: new Date(now.getTime() - hour),
          endsAt: new Date(now.getTime() + 7 * hour),
        },
        {
          id: seedId(803),
          orgId: orgA.id,
          buildingId: buildingB.id,
          staffId: seedId(703),
          startsAt: new Date(now.getTime() + 8 * hour),
          endsAt: new Date(now.getTime() + 16 * hour),
        },
      ];

      for (const shift of shifts) {
        await tx.shift.upsert({
          where: { id: shift.id },
          update: { startsAt: shift.startsAt, endsAt: shift.endsAt },
          create: shift,
        });
      }

      console.log('3 turnos creados o verificados (fechas renovadas)');

      // ======================================
      // CUENTAS Y ASIGNACIÓN DE ROLES
      // ======================================

      let linkedAccounts = 0;

      for (const demoAccount of DEMO_ACCOUNTS) {
        const authUserId = authUsers.get(demoAccount.envName)?.trim();
        if (!authUserId) continue;

        const savedAccount = await tx.account.upsert({
          where: {
            orgId_personId: {
              orgId: demoAccount.orgId,
              personId: demoAccount.personId,
            },
          },
          update: {},
          create: {
            id: demoAccount.accountId,
            orgId: demoAccount.orgId,
            personId: demoAccount.personId,
            authUserId,
          },
        });

        if (savedAccount.authUserId !== authUserId) {
          throw new Error(
            `La cuenta ${savedAccount.id} ya está vinculada a otro usuario de Auth`,
          );
        }

        await tx.accountRole.upsert({
          where: {
            orgId_accountId_roleCode: {
              orgId: demoAccount.orgId,
              accountId: savedAccount.id,
              roleCode: demoAccount.roleCode,
            },
          },
          update: {},
          create: {
            orgId: demoAccount.orgId,
            accountId: savedAccount.id,
            roleCode: demoAccount.roleCode,
          },
        });

        linkedAccounts++;
      }

      console.log(`${linkedAccounts} cuentas y roles vinculados`);
    },
    { timeout: 60000 },
  );

  // Visitas y pases van fuera de la transacción Prisma: los guards
  // (visits_app_update_guard, qr_passes_issue_guard) son default deny también
  // para postgres. El DISABLE/ENABLE solo vive dentro de la transacción de
  // setup, con BEGIN/COMMIT propio (patrón documentado en
  // test/access-audit.e2e-spec.ts). RLS permanece activo, sin BYPASSRLS.
  const usedAtHoy = new Date(
    (hoy.dayLower.getTime() + hoy.dayUpper.getTime()) / 2,
  );
  await seedDemoVisitsAndPasses(hoy, ayer, manana, usedAtHoy);

  console.log('Seed completado correctamente');
}

// ==========================================
// EJECUCIÓN DE LA FUNCIÓN PRINCIPAL
// ==========================================

main()
  .catch((error: unknown) => {
    console.error('Error durante el seed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });


import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { MembershipRole } from '../src/generated/prisma/enums.js';
import { assertLocalDatabase } from '../src/config/local-database.js';

// ==========================================
// CONFIGURACIÓN DE PRISMA
// ==========================================


const databaseUrl = process.env.DIRECT_URL;

assertLocalDatabase(databaseUrl);

if (!databaseUrl) {
  throw new Error('DIRECT_URL no configurada');
}

const adapter = new PrismaPg({
  connectionString: databaseUrl,
});


const prisma = new PrismaClient({ adapter });

function seedId(number: number): string {
  return `ed1f1000-0000-4000-8000-${String(number).padStart(12, '0')}`;
}

// ==========================================
// FUNCIÓN PRINCIPAL
// ==========================================

async function main() {
  console.log('Iniciando seed de EdiFlow...');

  await prisma.$transaction(async (tx) => {

    // ======================================
    // ORGANIZACIONES
    // ======================================

    const orgA = await tx.organization.upsert({
      where: { id: seedId(1) },
      update: {},
      create: {
        id: seedId(1),
        name: 'Organización A',
      },
    });

    const orgC = await tx.organization.upsert({
      where: { id: seedId(2) },
      update: {},
      create: {
        id: seedId(2),
        name: 'Organización C',
      },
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

          const id = seedId(
            100 + towerIndex * 30 + (floor - 1) * 3 + apartment,
          );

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
      {
        code: 'admin',
        name: 'Administrador',
        description: 'Administración de la organización',
      },
      {
        code: 'porter',
        name: 'Portería',
        description: 'Operaciones según turnos vigentes',
      },
      {
        code: 'resident',
        name: 'Residente',
        description: 'Acceso según membresías vigentes',
      },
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
      {
        id: seedId(401),
        orgId: orgA.id,
        fullName: 'Administrador A',
      },
      {
        id: seedId(402),
        orgId: orgC.id,
        fullName: 'Administrador C',
      },
      {
        id: seedId(403),
        orgId: orgA.id,
        fullName: 'Conserje Andes',
      },
      {
        id: seedId(404),
        orgId: orgA.id,
        fullName: 'Conserje B',
      },
      {
        id: seedId(405),
        orgId: orgA.id,
        fullName: 'Residente Andes',
      },
      {
        id: seedId(406),
        orgId: orgA.id,
        fullName: 'Residente B',
      },
      {
        id: seedId(407),
        orgId: orgC.id,
        fullName: 'Residente C',
      },
      {
        id: seedId(408),
        orgId: orgA.id,
        fullName: 'Familiar Andes',
      },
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

    const memberships = [
      {
        id: seedId(501),
        orgId: orgA.id,
        buildingId: buildingA.id,
        unitId: seedId(101),
        personId: seedId(405),
        role: MembershipRole.OWNER,
      },
      {
        id: seedId(502),
        orgId: orgA.id,
        buildingId: buildingA.id,
        unitId: seedId(101),
        personId: seedId(408),
        role: MembershipRole.TENANT,
      },
      {
        id: seedId(503),
        orgId: orgA.id,
        buildingId: buildingB.id,
        unitId: seedId(201),
        personId: seedId(406),
        role: MembershipRole.TENANT,
      },
      {
        id: seedId(504),
        orgId: orgC.id,
        buildingId: buildingC.id,
        unitId: seedId(301),
        personId: seedId(407),
        role: MembershipRole.OWNER,
      },
    ];

    for (const membership of memberships) {
      await tx.unitMembership.upsert({
        where: { id: membership.id },
        update: {},
        create: {
          ...membership,
          validFrom: new Date('2020-01-01T00:00:00.000Z'),
          validTo: null,
        },
      });
    }

    console.log('4 membresías creadas o verificadas');

    // ======================================
    // PERSONAL DE PORTERÍA
    // ======================================

    const staffMembers = [
      {
        id: seedId(701),
        orgId: orgA.id,
        buildingId: buildingA.id,
        personId: seedId(403),
        position: 'Conserje',
      },
      {
        id: seedId(702),
        orgId: orgA.id,
        buildingId: buildingB.id,
        personId: seedId(404),
        position: 'Conserje',
      },
      {
        id: seedId(703),
        orgId: orgA.id,
        buildingId: buildingB.id,
        personId: seedId(403),
        position: 'Conserje',
      },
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
    // TURNOS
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
        update: {},
        create: shift,
      });
    }

    console.log('3 turnos creados o verificados');

    // ======================================
    // CUENTAS Y ASIGNACIÓN DE ROLES
    // ======================================

    const accounts = [
      {
        id: seedId(601),
        orgId: orgA.id,
        personId: seedId(401),
        authUserId: process.env.SEED_AUTH_ADMIN_A,
        roleCode: 'admin',
      },
      {
        id: seedId(602),
        orgId: orgC.id,
        personId: seedId(402),
        authUserId: process.env.SEED_AUTH_ADMIN_C,
        roleCode: 'admin',
      },
      {
        id: seedId(603),
        orgId: orgA.id,
        personId: seedId(403),
        authUserId: process.env.SEED_AUTH_PORTER_ANDES,
        roleCode: 'porter',
      },
      {
        id: seedId(604),
        orgId: orgA.id,
        personId: seedId(404),
        authUserId: process.env.SEED_AUTH_PORTER_B,
        roleCode: 'porter',
      },
      {
        id: seedId(605),
        orgId: orgA.id,
        personId: seedId(405),
        authUserId: process.env.SEED_AUTH_RESIDENT_ANDES,
        roleCode: 'resident',
      },
      {
        id: seedId(606),
        orgId: orgA.id,
        personId: seedId(406),
        authUserId: process.env.SEED_AUTH_RESIDENT_B,
        roleCode: 'resident',
      },
      {
        id: seedId(607),
        orgId: orgC.id,
        personId: seedId(407),
        authUserId: process.env.SEED_AUTH_RESIDENT_C,
        roleCode: 'resident',
      },
    ];

    let linkedAccounts = 0;

    for (const account of accounts) {
      const authUserId = account.authUserId?.trim();

      if (!authUserId) {
        continue;
      }

      const savedAccount = await tx.account.upsert({
        where: {
          orgId_personId: {
            orgId: account.orgId,
            personId: account.personId,
          },
        },
        update: {},
        create: {
          id: account.id,
          orgId: account.orgId,
          personId: account.personId,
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
            orgId: account.orgId,
            accountId: savedAccount.id,
            roleCode: account.roleCode,
          },
        },
        update: {},
        create: {
          orgId: account.orgId,
          accountId: savedAccount.id,
          roleCode: account.roleCode,
        },
      });

      linkedAccounts++;
    }

    console.log(
      `${linkedAccounts} cuentas y roles vinculados`,
    );

    // ======================================
    //
    // ======================================

  }, {
    timeout: 60000,
  });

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

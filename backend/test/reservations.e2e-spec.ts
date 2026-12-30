import { randomUUID } from 'node:crypto';

import type {
  INestApplication,
} from '@nestjs/common';

import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import request from 'supertest';
import type { App } from 'supertest/types.js';

import { AppModule } from '../src/app.module.js';

import {
  PrismaClient,
} from '../src/generated/prisma/client.js';

import {
  ActorKind,
  MembershipRole,
  ReservationStatus,
} from '../src/generated/prisma/enums.js';

import {
  SUPABASE_CLIENT,
} from '../src/config/supabase.provider.js';

import {
  createDisposableDatabase,
  dropDisposableDatabase,
  type DisposableDatabase,
} from './helpers/e2e-database.js';

import type {
  AppRole,
} from '../src/models/auth-user.model.js';

import {
  DocumentBuilder,
  SwaggerModule,
} from '@nestjs/swagger';

const ISSUER =
  'http://127.0.0.1:54321/auth/v1';

const ids = {
  org: randomUUID(),
  otherOrg: randomUUID(),
  building: randomUUID(),
  otherBuilding: randomUUID(),
  unit: randomUUID(),
  otherUnit: randomUUID(),
  space: randomUUID(),
  secondSpace: randomUUID(),
  outsideSpace: randomUUID(),
  inactiveSpace: randomUUID(),
};

interface Profile {
  token: string;
  orgId: string;
  role: AppRole;
  personId: string;
  accountId: string;
  authUserId: string;
  unitId?: string;
}

function profile(
  token: string,
  role: AppRole,
  orgId: string,
  unitId?: string,
): Profile {
  return {
    token,
    role,
    orgId,
    unitId,
    personId: randomUUID(),
    accountId: randomUUID(),
    authUserId: randomUUID(),
  };
}

const resident = profile(
  'resident',
  'resident',
  ids.org,
  ids.unit,
);

const sameUnitResident = profile(
  'same-unit',
  'resident',
  ids.org,
  ids.unit,
);

const otherResident = profile(
  'other-resident',
  'resident',
  ids.org,
  ids.otherUnit,
);

const admin = profile(
  'admin',
  'admin',
  ids.org,
);

const externalAdmin = profile(
  'external-admin',
  'admin',
  ids.otherOrg,
);

const porter = profile(
  'porter',
  'porter',
  ids.org,
);

const profiles = [
  resident,
  sameUnitResident,
  otherResident,
  admin,
  externalAdmin,
  porter,
];

const HOUR = 60 * 60 * 1000;

const baseTime =
  Date.now() + 7 * 24 * HOUR;

function time(hours: number): string {
  return new Date(
    baseTime + hours * HOUR,
  ).toISOString();
}

interface ReservationBody {
  spaceId: string;
  unitId: string;
  startsAt: string;
  endsAt: string;
  guestCount: number;
}

interface ReservationResponse {
  id: string;
  status: string;
  cancelledAt: string | null;
}

function body(
  changes: Partial<ReservationBody> = {},
): ReservationBody {
  return {
    spaceId: ids.space,
    unitId: ids.unit,
    startsAt: time(0),
    endsAt: time(2),
    guestCount: 2,
    ...changes,
  };
}

describe('ED-210 Reservas (e2e)', () => {
  let app: INestApplication<App>;
  let fixtureDb: PrismaClient;
  let db: DisposableDatabase | undefined;

  // ==========================================
  // 1. PREPARAR ENTORNO Y FIXTURES
  // ==========================================

  beforeAll(async () => {

    db = await createDisposableDatabase({
      prefix: 'ediflow_ed211_res',
    });

    vi.stubEnv(
      'DATABASE_URL',
      db.appConnectionString,
    );

    fixtureDb = new PrismaClient({
      adapter: new PrismaPg({
        connectionString: db.disposableUrl,
      }),
    });

    await fixtureDb.$connect();

    await fixtureDb.role.createMany({
      data: [
        { code: 'admin', name: 'Admin' },
        { code: 'porter', name: 'Porter' },
        { code: 'resident', name: 'Resident' },
      ],
      skipDuplicates: true,
    });

    await fixtureDb.$transaction(async (tx) => {
      await tx.organization.createMany({
        data: [
          {
            id: ids.org,
            name: `ED210-${ids.org}`,
          },
          {
            id: ids.otherOrg,
            name: `ED210-${ids.otherOrg}`,
          },
        ],
      });

      await tx.building.createMany({
        data: [
          {
            id: ids.building,
            orgId: ids.org,
            name: 'Edificio de prueba',
            address: 'Direccion de prueba',
          },
          {
            id: ids.otherBuilding,
            orgId: ids.org,
            name: 'Edificio no autorizado',
            address: 'Direccion de prueba',
          },
        ],
      });

      await tx.unit.createMany({
        data: [
          {
            id: ids.unit,
            orgId: ids.org,
            buildingId: ids.building,
            code: '101',
          },
          {
            id: ids.otherUnit,
            orgId: ids.org,
            buildingId: ids.building,
            code: '102',
          },
        ],
      });

      for (const identity of profiles) {
        await tx.person.create({
          data: {
            id: identity.personId,
            orgId: identity.orgId,
            fullName: `Test ${identity.token}`,
          },
        });

        await tx.account.create({
          data: {
            id: identity.accountId,
            orgId: identity.orgId,
            personId: identity.personId,
            authUserId: identity.authUserId,
          },
        });

        await tx.accountRole.create({
          data: {
            orgId: identity.orgId,
            accountId: identity.accountId,
            roleCode: identity.role,
          },
        });

        if (identity.unitId) {
          await tx.unitMembership.create({
            data: {
              orgId: identity.orgId,
              buildingId: ids.building,
              unitId: identity.unitId,
              personId: identity.personId,
              role: MembershipRole.TENANT,
              validFrom: new Date(
                '2020-01-01T00:00:00Z',
              ),
            },
          });
        }
      }

      await tx.space.createMany({
        data: [
          {
            id: ids.space,
            buildingId: ids.building,
            name: 'SUM',
            isActive: true,
          },
          {
            id: ids.secondSpace,
            buildingId: ids.building,
            name: 'Quincho',
            isActive: true,
          },
          {
            id: ids.outsideSpace,
            buildingId: ids.otherBuilding,
            name: 'Espacio externo',
            isActive: true,
          },
          {
            id: ids.inactiveSpace,
            buildingId: ids.building,
            name: 'Espacio inactivo',
            isActive: false,
          },
        ].map((space) => ({
          ...space,
          orgId: ids.org,
          capacity: 20,
          minAdvanceMinutes: 0,
          maxDurationMinutes: 240,
          cancellationLimitMinutes: 0,
        })),
      });
    });

    vi.stubEnv(
      'SUPABASE_JWT_ISSUER',
      ISSUER,
    );

    // Solo se sustituye la verificacion del JWT.
    // Auth, RBAC, RLS y PostgreSQL son reales.

    const getClaims = vi.fn(
      async (token: string) => {
        const identity = profiles.find(
          (item) => item.token === token,
        );

        if (!identity) {
          return {
            data: null,
            error: {
              message: 'Invalid JWT',
              status: 401,
            },
          };
        }

        return {
          data: {
            claims: {
              sub: identity.authUserId,
              iss: ISSUER,
              aud: ['authenticated'],
              role: 'authenticated',
              exp:
                Math.floor(Date.now() / 1000)
                + 3600,
              org_id: identity.orgId,
              app_roles: [identity.role],
            },
          },
          error: null,
        };
      },
    );

    const moduleFixture =
      await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(SUPABASE_CLIENT)
        .useValue({
          auth: { getClaims },
        })
        .compile();

    app = moduleFixture.createNestApplication();

    await app.init();
  });

  // Cada prueba comienza sin reservas.
  // Solo se borran reservas de la organizacion
  // temporal creada por esta suite.

  beforeEach(async () => {
    await fixtureDb.reservation.deleteMany({
      where: {
        orgId: ids.org,
      },
    });

    // ED-211: restaurar las reglas del espacio
    // de prueba antes de cada escenario.

    await fixtureDb.space.update({
      where: {
        id: ids.space,
      },
      data: {
        capacity: 20,
        minAdvanceMinutes: 0,
        maxAdvanceMinutes: 43200,
        maxDurationMinutes: 240,
        openingMinute: 0,
        closingMinute: 1440,
      },
    });
  });

  // ==========================================
  // 2. FUNCIONES AUXILIARES
  // ==========================================

  function create(
    identity: Profile = resident,
    data: ReservationBody = body(),
  ) {
    return request(app.getHttpServer())
      .post('/reservations')
      .set(
        'Authorization',
        `Bearer ${identity.token}`,
      )
      .send(data);
  }

  function cancel(
    id: string,
    identity: Profile = resident,
  ) {
    return request(app.getHttpServer())
      .post(`/reservations/${id}/cancel`)
      .set(
        'Authorization',
        `Bearer ${identity.token}`,
      )
      .send({});
  }

  function availability(
    identity: Profile = resident,
    spaceId = ids.space,
    from = time(0),
    to = time(4),
  ) {
    return request(app.getHttpServer())
      .get(`/spaces/${spaceId}/availability`)
      .query({ from, to })
      .set(
        'Authorization',
        `Bearer ${identity.token}`,
      );
  }

  // ==========================================
  // 3. AUTENTICACION Y RBAC
  // ==========================================

  it('rechaza solicitudes sin token', async () => {
    await request(app.getHttpServer())
      .get('/spaces')
      .expect(401);

    await request(app.getHttpServer())
      .get('/reservations')
      .expect(401);

    await request(app.getHttpServer())
      .post('/reservations')
      .send(body())
      .expect(401);
  });

  it.each([admin, porter])(
    'deniega crear reservas al rol $role',
    async (identity) => {
      await create(identity).expect(403);
    },
  );

  // ==========================================
  // 4. ESPACIOS Y DISPONIBILIDAD
  // ==========================================

  it('lista solo espacios activos y autorizados', async () => {
    const response = await request(
      app.getHttpServer(),
    )
      .get('/spaces')
      .set(
        'Authorization',
        `Bearer ${resident.token}`,
      )
      .expect(200);

    const result = response.body as {
      items: { id: string }[];
      total: number;
    };

    expect(result.total).toBe(2);

    expect(
      result.items.map((item) => item.id).sort(),
    ).toEqual(
      [ids.space, ids.secondSpace].sort(),
    );
  });

  it('devuelve disponibilidad vacia si no hay reservas', async () => {
    await availability()
      .expect(200)
      .expect([]);
  });

  it.each([
    ids.outsideSpace,
    ids.inactiveSpace,
  ])(
    'deniega disponibilidad del espacio %s',
    async (spaceId) => {
      await availability(resident, spaceId)
        .expect(404);
    },
  );

  it('rechaza intervalos de disponibilidad invalidos', async () => {
    await availability(
      resident,
      ids.space,
      time(2),
      time(0),
    ).expect(400);
  });

  it('protege datos de reservas de otras unidades', async () => {
    await create(
      otherResident,
      body({
        unitId: ids.otherUnit,
      }),
    ).expect(201);

    // La reserva no aparece en el listado
    // del residente de la unidad 101.

    await request(app.getHttpServer())
      .get('/reservations')
      .set(
        'Authorization',
        `Bearer ${resident.token}`,
      )
      .expect(200)
      .expect({
        items: [],
        total: 0,
        page: 1,
        pageSize: 20,
      });

    // Pero el horario ocupado si aparece.
    // No devuelve unidad, autor ni ID.

    await availability()
      .expect(200)
      .expect([
        {
          startsAt: time(0),
          endsAt: time(2),
        },
      ]);

    // El intervalo se limita al rango pedido.

    await availability(
      resident,
      ids.space,
      time(1),
      time(4),
    )
      .expect(200)
      .expect([
        {
          startsAt: time(1),
          endsAt: time(2),
        },
      ]);
  });

  // ==========================================
  // 5. CREACION Y VALIDACIONES
  // ==========================================

  it('crea una reserva confirmada con autoria real', async () => {
    const response = await create()
      .expect(201);

    expect(response.body).toMatchObject({
      orgId: ids.org,
      buildingId: ids.building,
      unitId: ids.unit,
      spaceId: ids.space,
      reservedByPersonId: resident.personId,
      status: 'confirmada',
      cancelledAt: null,
    });
  });

  it('rechaza reservar para una unidad ajena', async () => {
    await create(
      resident,
      body({
        unitId: ids.otherUnit,
      }),
    ).expect(403);
  });

  it('rechaza reservar espacios inactivos', async () => {
    await create(
      resident,
      body({
        spaceId: ids.inactiveSpace,
      }),
    ).expect(404);
  });

  it('rechaza suplantar al autor de la reserva', async () => {
    await request(app.getHttpServer())
      .post('/reservations')
      .set(
        'Authorization',
        `Bearer ${resident.token}`,
      )
      .send({
        ...body(),
        reservedByPersonId:
          otherResident.personId,
      })
      .expect(400);
  });

  it('rechaza un intervalo invertido', async () => {
    await create(
      resident,
      body({
        startsAt: time(2),
        endsAt: time(0),
      }),
    ).expect(400);
  });

  it('rechaza cantidad de invitados invalida', async () => {
    await create(
      resident,
      body({
        guestCount: 0,
      }),
    ).expect(400);
  });

  // ==========================================
  // 6. CONSTRAINT DE EXCLUSION
  // ==========================================

  describe('ED-211 Validacion de reglas de espacios', () => {
    const localDay = new Date(baseTime)
      .toISOString()
      .slice(0, 10);

    const nextDay = new Date(baseTime + 24 * HOUR)
      .toISOString()
      .slice(0, 10);

    it.each([
      {
        label: 'capacidad excedida',
        rules: {
          capacity: 2,
        },
        changes: {
          guestCount: 3,
        },
        code: 'SPACE_CAPACITY_EXCEEDED',
      },
      {
        label: 'duracion maxima excedida',
        rules: {
          maxDurationMinutes: 60,
        },
        changes: {},
        code: 'SPACE_MAX_DURATION_EXCEEDED',
      },
      {
        label: 'anticipacion minima insuficiente',
        rules: {
          minAdvanceMinutes: 8 * 24 * 60,
        },
        changes: {},
        code: 'SPACE_MIN_ADVANCE_NOT_MET',
      },
      {
        label: 'anticipacion maxima excedida',
        rules: {
          maxAdvanceMinutes: 6 * 24 * 60,
        },
        changes: {},
        code: 'SPACE_MAX_ADVANCE_EXCEEDED',
      },
      {
        label: 'reserva fuera del horario permitido',
        rules: {
          openingMinute: 480,
          closingMinute: 1200,
        },
        changes: {
          startsAt: `${localDay}T07:00:00-03:00`,
          endsAt: `${localDay}T08:00:00-03:00`,
        },
        code: 'SPACE_OUTSIDE_ALLOWED_HOURS',
      },
    ])('rechaza $label', async ({
      rules,
      changes,
      code,
    }) => {
      await fixtureDb.space.update({
        where: {
          id: ids.space,
        },
        data: rules,
      });

      const response = await create(
        resident,
        body(changes),
      ).expect(400);

      expect(response.body).toMatchObject({
        code,
        message: expect.any(String),
      });

      const count =
        await fixtureDb.reservation.count({
          where: {
            spaceId: ids.space,
          },
        });

      expect(count).toBe(0);
    });

    it('acepta capacidad, duracion y horarios exactos', async () => {
      await fixtureDb.space.update({
        where: {
          id: ids.space,
        },
        data: {
          capacity: 10,
          maxDurationMinutes: 120,
          openingMinute: 480,
          closingMinute: 600,
        },
      });

      await create(
        resident,
        body({
          guestCount: 10,
          startsAt: `${localDay}T08:00:00-03:00`,
          endsAt: `${localDay}T10:00:00-03:00`,
        }),
      ).expect(201);

      const count =
        await fixtureDb.reservation.count({
          where: {
            spaceId: ids.space,
          },
        });

      expect(count).toBe(1);
    });

    it('acepta una franja que cruza medianoche', async () => {
      await fixtureDb.space.update({
        where: {
          id: ids.space,
        },
        data: {
          openingMinute: 1320,
          closingMinute: 120,
          maxDurationMinutes: 240,
        },
      });

      await create(
        resident,
        body({
          startsAt: `${localDay}T22:00:00-03:00`,
          endsAt: `${nextDay}T02:00:00-03:00`,
        }),
      ).expect(201);
    });

    it('interpreta correctamente horarios enviados en UTC', async () => {
      await fixtureDb.space.update({
        where: {
          id: ids.space,
        },
        data: {
          openingMinute: 480,
          closingMinute: 600,
        },
      });

      await create(
        resident,
        body({
          startsAt: `${localDay}T11:00:00Z`,
          endsAt: `${localDay}T13:00:00Z`,
        }),
      ).expect(201);
    });
  });

  it('el constraint de exclusion existe y esta validado', async () => {
    const rows = await fixtureDb.$queryRaw<
      {
        kind: string;
        validated: boolean;
      }[]
    >`
      SELECT
        contype::text AS kind,
        convalidated AS validated
      FROM pg_catalog.pg_constraint
      WHERE conrelid =
        'public.reservations'::regclass
        AND conname =
          'reservations_no_overlap'
    `;

    expect(rows).toEqual([
      {
        kind: 'x',
        validated: true,
      },
    ]);
  });

  it('rechaza un horario superpuesto con HTTP 409', async () => {
    await create().expect(201);

    const response = await create(
      resident,
      body({
        startsAt: time(1),
        endsAt: time(3),
      }),
    ).expect(409);

    expect(response.body).toMatchObject({
      code: 'RESERVATION_OVERLAP',
    });
  });

  it('admite reservas consecutivas sin solapamiento', async () => {
    await create().expect(201);

    await create(
      resident,
      body({
        startsAt: time(2),
        endsAt: time(4),
      }),
    ).expect(201);

    expect(
      await fixtureDb.reservation.count({
        where: {
          spaceId: ids.space,
          status: ReservationStatus.CONFIRMED,
        },
      }),
    ).toBe(2);
  });

  it('admite la misma franja en espacios diferentes', async () => {
    await create().expect(201);

    await create(
      resident,
      body({
        spaceId: ids.secondSpace,
      }),
    ).expect(201);
  });

  // ==========================================
  // 7. CONCURRENCIA REAL
  // ==========================================

  it('dos solicitudes simultaneas producen un 201 y un 409', async () => {
    const responses = await Promise.all([
      create(
        resident,
        body({
          unitId: ids.unit,
        }),
      ),
      create(
        otherResident,
        body({
          unitId: ids.otherUnit,
        }),
      ),
    ]);

    expect(
      responses.map(
        (response) => response.status,
      ).sort((a, b) => a - b),
    ).toEqual([201, 409]);

    const conflict = responses.find(
      (response) => response.status === 409,
    );

    expect(conflict?.body).toMatchObject({
      code: 'RESERVATION_OVERLAP',
    });

    const confirmed =
      await fixtureDb.reservation.count({
        where: {
          spaceId: ids.space,
          status: ReservationStatus.CONFIRMED,
        },
      });

    expect(confirmed).toBe(1);

    await availability()
      .expect(200)
      .expect([
        {
          startsAt: time(0),
          endsAt: time(2),
        },
      ]);
  });

  // ==========================================
  // 8. CANCELACION Y LIBERACION DE FRANJA
  // ==========================================

  it('el creador cancela y libera la franja', async () => {
    const created = await create()
      .expect(201);

    const reservation =
      created.body as ReservationResponse;

    const cancelled = await cancel(
      reservation.id,
    ).expect(200);

    expect(cancelled.body).toMatchObject({
      id: reservation.id,
      status: 'cancelada',
    });

    const stored =
      await fixtureDb.reservation.findUnique({
        where: {
          id: reservation.id,
        },
      });

    expect(stored?.cancelledAt)
      .toBeInstanceOf(Date);

    await availability()
      .expect(200)
      .expect([]);

    // La misma franja queda disponible.

    await create().expect(201);
  });

  it('otro residente de la misma unidad no puede cancelar', async () => {
    const created = await create()
      .expect(201);

    const reservation =
      created.body as ReservationResponse;

    await cancel(
      reservation.id,
      sameUnitResident,
    ).expect(403);
  });

  it('otro residente puede ver las reservas de su unidad', async () => {
    await create().expect(201);

    const response = await request(
      app.getHttpServer(),
    )
      .get('/reservations')
      .set(
        'Authorization',
        `Bearer ${sameUnitResident.token}`,
      )
      .expect(200);

    expect(response.body).toMatchObject({
      total: 1,
    });
  });

  it('el administrador puede cancelar la reserva', async () => {
    const created = await create()
      .expect(201);

    const reservation =
      created.body as ReservationResponse;

    const response = await cancel(
      reservation.id,
      admin,
    ).expect(200);

    expect(response.body).toMatchObject({
      status: 'cancelada',
    });

    await availability()
      .expect(200)
      .expect([]);
  });

  it('un administrador externo no puede cancelar', async () => {
    const created = await create()
      .expect(201);

    const reservation =
      created.body as ReservationResponse;

    await cancel(
      reservation.id,
      externalAdmin,
    ).expect(404);
  });

  it('porteria no puede cancelar una reserva', async () => {
    const created = await create()
      .expect(201);

    const reservation =
      created.body as ReservationResponse;

    await cancel(
      reservation.id,
      porter,
    ).expect(403);
  });

  it('rechaza cancelar una reserva ya cancelada', async () => {
    const created = await create()
      .expect(201);

    const reservation =
      created.body as ReservationResponse;

    await cancel(reservation.id)
      .expect(200);

    await cancel(reservation.id)
      .expect(409);
  });

  describe('ED-211 Configuracion administrativa', () => {
    const initialRules = {
      capacity: 20,
      openingMinute: 0,
      closingMinute: 1440,
      maxDurationMinutes: 240,
      minAdvanceMinutes: 0,
      maxAdvanceMinutes: 43200,
    };

    const updatedRules = {
      capacity: 5,
      openingMinute: 480,
      closingMinute: 1200,
      maxDurationMinutes: 60,
      minAdvanceMinutes: 1440,
      maxAdvanceMinutes: 20160,
    };

    function getRules(
      identity: Profile = admin,
      spaceId: string = ids.space,
    ) {
      return request(app.getHttpServer())
        .get(`/spaces/${spaceId}/rules`)
        .set(
          'Authorization',
          `Bearer ${identity.token}`,
        );
    }

    function updateRules(
      identity: Profile = admin,
      data: object = updatedRules,
      spaceId: string = ids.space,
    ) {
      return request(app.getHttpServer())
        .put(`/spaces/${spaceId}/rules`)
        .set(
          'Authorization',
          `Bearer ${identity.token}`,
        )
        .send(data);
    }

    function auditCount() {
      return fixtureDb.event.count({
        where: {
          entityType: 'space',
          entityId: ids.space,
          action: 'updated',
        },
      });
    }

    it('rechaza consultar y configurar sin token', async () => {
      await request(app.getHttpServer())
        .get(`/spaces/${ids.space}/rules`)
        .expect(401);

      await request(app.getHttpServer())
        .put(`/spaces/${ids.space}/rules`)
        .send(updatedRules)
        .expect(401);
    });

    it.each([resident, porter])(
      'deniega configurar reglas al rol $role',
      async (identity) => {
        await getRules(identity).expect(403);

        await updateRules(identity).expect(403);
      },
    );

    it('rechaza al administrador externo', async () => {
      const before = await auditCount();

      await getRules(externalAdmin).expect(404);

      await updateRules(
        externalAdmin,
      ).expect(404);

      expect(await auditCount()).toBe(before);
    });

    it('rechaza identificadores invalidos', async () => {
      await getRules(
        admin,
        'invalid-id',
      ).expect(400);

      await updateRules(
        admin,
        updatedRules,
        'invalid-id',
      ).expect(400);
    });

    it('permite consultar las reglas al administrador', async () => {
      const response = await getRules().expect(200);

      expect(response.body).toEqual(initialRules);
    });

    it('rechaza configuraciones invalidas sin crear eventos', async () => {
      const before = await auditCount();

      const invalidConfigurations = [
        {
          ...updatedRules,
          capacity: 0,
        },
        {
          ...updatedRules,
          maxAdvanceMinutes: 1,
        },
        {
          ...updatedRules,
          isActive: false,
        },
        {
          capacity: 5,
        },
      ];

      for (const configuration of invalidConfigurations) {
        await updateRules(
          admin,
          configuration,
        ).expect(400);
      }

      expect(await auditCount()).toBe(before);

      const response = await getRules().expect(200);

      expect(response.body).toEqual(initialRules);
    });

    it('actualiza las reglas y registra un evento real', async () => {
      const previousEvents =
        await fixtureDb.event.findMany({
          where: {
            entityType: 'space',
            entityId: ids.space,
            action: 'updated',
          },
          select: {
            id: true,
          },
        });

      const response = await updateRules().expect(200);

      expect(response.body).toEqual(updatedRules);

      const stored = await getRules().expect(200);

      expect(stored.body).toEqual(updatedRules);

      const events = await fixtureDb.event.findMany({
        where: {
          entityType: 'space',
          entityId: ids.space,
          action: 'updated',
          id: {
            notIn: previousEvents.map(
              (event) => event.id,
            ),
          },
        },
      });

      expect(events).toHaveLength(1);

      expect(events[0]).toMatchObject({
        orgId: ids.org,
        buildingId: ids.building,
        unitId: null,
        actorPersonId: admin.personId,
        actorKind: ActorKind.USER,
        entityType: 'space',
        entityId: ids.space,
        action: 'updated',
        payload: {
          before: initialRules,
          after: updatedRules,
        },
      });
    });

    it('no duplica eventos al guardar reglas identicas', async () => {
      const before = await auditCount();

      await updateRules().expect(200);

      await updateRules().expect(200);

      expect(await auditCount()).toBe(before + 1);
    });

    it('conserva reservas existentes y aplica las reglas a las nuevas', async () => {
      const created = await create(
        resident,
        body({
          guestCount: 12,
        }),
      ).expect(201);

      const reservationId = (
        created.body as ReservationResponse
      ).id;

      const previousReservation =
        await fixtureDb.reservation.findUniqueOrThrow({
          where: {
            id: reservationId,
          },
        });

      await updateRules(admin, {
        ...initialRules,
        capacity: 5,
        maxDurationMinutes: 60,
      }).expect(200);

      const currentReservation =
        await fixtureDb.reservation.findUniqueOrThrow({
          where: {
            id: reservationId,
          },
        });

      expect(currentReservation).toEqual(
        previousReservation,
      );

      const rejected = await create(
        resident,
        body({
          guestCount: 6,
          startsAt: time(4),
          endsAt: time(5),
        }),
      ).expect(400);

      expect(rejected.body).toMatchObject({
        code: 'SPACE_CAPACITY_EXCEEDED',
      });

      await create(
        resident,
        body({
          guestCount: 5,
          startsAt: time(4),
          endsAt: time(5),
        }),
      ).expect(201);
    });

    it('revierte el cambio cuando falla la auditoria', async () => {
      if (!db) {
        throw new Error(
          'Base desechable no disponible',
        );
      }

      const policy = await db.admin.query<{
        with_check: string;
      }>(`
        SELECT with_check
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'events'
          AND policyname =
            'audit_writer_space_rules_events_insert'
      `);

      const originalCheck =
        policy.rows[0]?.with_check;

      if (!originalCheck) {
        throw new Error(
          'Politica de auditoria no encontrada',
        );
      }

      const before = await auditCount();

      await db.admin.query(`
        ALTER POLICY
          audit_writer_space_rules_events_insert
        ON public.events
        WITH CHECK (false)
      `);

      try {
        await updateRules().expect(503);

        const response =
          await getRules().expect(200);

        expect(response.body).toEqual(initialRules);

        expect(await auditCount()).toBe(before);
      } finally {
        await db.admin.query(`
          ALTER POLICY
            audit_writer_space_rules_events_insert
          ON public.events
          WITH CHECK (${originalCheck})
        `);
      }
    });
  });


  // ==========================================
  // 9. LIMPIEZA DE FIXTURES
  // ==========================================

  it('publica las siete operaciones de reservas y espacios en OpenAPI', () => {
    const config = new DocumentBuilder()
      .setTitle('ED-210 Test')
      .setVersion('1.0')
      .addBearerAuth()
      .build();

    const document = SwaggerModule.createDocument(
      app,
      config,
    );

    expect(
      document.paths['/spaces']?.get,
    ).toBeDefined();

    expect(
      document.paths['/spaces/{id}/availability']?.get,
    ).toBeDefined();

    expect(
      document.paths['/reservations']?.get,
    ).toBeDefined();

    expect(
      document.paths['/reservations']?.post,
    ).toBeDefined();

    expect(
      document.paths['/reservations/{id}/cancel']?.post,
    ).toBeDefined();

    expect(
      document.paths['/reservations']?.post
        ?.responses['409'],
    ).toBeDefined();

    expect(
      document.paths['/reservations/{id}/cancel']?.post
        ?.responses['200'],
    ).toBeDefined();

    expect(
      document.paths['/spaces/{id}/availability']?.get
        ?.responses['200'],
    ).toMatchObject({
      content: {
        'application/json': {
          schema: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: [
                'startsAt',
                'endsAt',
              ],
            },
          },
        },
      },
    });

    const ruleFields = [
      'capacity',
      'openingMinute',
      'closingMinute',
      'maxDurationMinutes',
      'minAdvanceMinutes',
      'maxAdvanceMinutes',
    ];

    const rulesContract = {
      type: 'object',
      additionalProperties: false,
      required: expect.arrayContaining(ruleFields),
      properties: {
        openingMinute: {
          type: 'integer',
          minimum: 0,
          maximum: 1439,
        },
        closingMinute: {
          type: 'integer',
          minimum: 1,
          maximum: 1440,
        },
        maxAdvanceMinutes: {
          type: 'integer',
          minimum: 1,
        },
      },
    };

    const rulesPath =
      document.paths['/spaces/{id}/rules'];

    expect(rulesPath?.get).toBeDefined();

    expect(rulesPath?.put).toBeDefined();

    expect(
      rulesPath?.put?.requestBody,
    ).toMatchObject({
      required: true,
      content: {
        'application/json': {
          schema: rulesContract,
        },
      },
    });

    expect(
      rulesPath?.get?.responses['200'],
    ).toMatchObject({
      content: {
        'application/json': {
          schema: rulesContract,
        },
      },
    });

    expect(
      rulesPath?.put?.responses['200'],
    ).toMatchObject({
      content: {
        'application/json': {
          schema: rulesContract,
        },
      },
    });

    for (const status of [
      '400',
      '401',
      '403',
      '404',
      '503',
    ]) {
      expect(
        rulesPath?.put?.responses[status],
      ).toBeDefined();
    }

    expect(
      document.paths['/reservations']?.post
        ?.responses['400'],
    ).toMatchObject({
      content: {
        'application/json': {
          schema: {
            oneOf: [
              {
                required: [
                  'statusCode',
                  'message',
                ],
              },
              {
                required: [
                  'code',
                  'message',
                ],
                properties: {
                  code: {
                    enum: [
                      'SPACE_CAPACITY_EXCEEDED',
                      'SPACE_MAX_DURATION_EXCEEDED',
                      'SPACE_MIN_ADVANCE_NOT_MET',
                      'SPACE_MAX_ADVANCE_EXCEEDED',
                      'SPACE_OUTSIDE_ALLOWED_HOURS',
                    ],
                  },
                },
              },
            ],
          },
        },
      },
    });

    expect(
      document.paths['/spaces']?.get
        ?.responses['200'],
    ).toMatchObject({
      content: {
        'application/json': {
          schema: {
            properties: {
              items: {
                items: {
                  required: expect.arrayContaining(
                    ruleFields,
                  ),
                },
              },
            },
          },
        },
      },
    });
  });

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      try {
        await fixtureDb?.$disconnect();
      } finally {
        await dropDisposableDatabase(db);
        vi.unstubAllEnvs();
      }
    }
  });
});

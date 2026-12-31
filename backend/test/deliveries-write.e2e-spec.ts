import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import {
  ServiceUnavailableException,
  type INestApplication,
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
  DeliveryStatus,
  AttachmentKind,
  PickupMethod,
} from '../src/generated/prisma/enums.js';

import {
  DELIVERY_FILE_MAX_BYTES,
} from '../src/services/delivery-storage.service.js';

import {
  SUPABASE_CLIENT,
} from '../src/config/supabase.provider.js';

import {
  createDisposableDatabase,
  dropDisposableDatabase,
  type DisposableDatabase,
} from './helpers/e2e-database.js';

import {
  DeliveryOperationalAuditService,
} from '../src/services/delivery-operational-audit.service.js';

import type {
  AppRole,
} from '../src/models/auth-user.model.js';

import type {
  OpenAPIObject,
} from '@nestjs/swagger';

import {
  setupSwagger,
} from '../src/config/swagger.config.js';

const ISSUER =
  'http://127.0.0.1:54321/auth/v1';

const TEST_SECRET = '55'.repeat(32);

const PHOTO_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==',
  'base64',
);

interface Fixtures {
  org: string;
  externalOrg: string;
  building: string;
  unit: string;
  owner: string;
  tenant: string;
  tenantNoAccount: string;

  adminAuth: string;
  tenantAuth: string;
  ownerAuth: string;
  porterAuth: string;
  idlePorterAuth: string;

  externalDelivery: string;
}

interface DeliveryResponse {
  id: string;
  unitId: string | null;
  status: string;
  pickedUpByPersonId: string | null;
  pickedUpByPersonName: string | null;
  pickupMethod: string | null;
}

interface Profile {
  token: string;
  authUserId: string;
  role: AppRole;
}

describe('ED-209 Escrituras de entregas (e2e)', () => {
  let app: INestApplication<App>;
  let db: DisposableDatabase | undefined;
  let fixtureDb: PrismaClient;
  let f: Fixtures;

  const realAudit =
    new DeliveryOperationalAuditService();

  const auditEmit = vi.fn<
    DeliveryOperationalAuditService['emit']
  >();

  const storageUpload = vi.fn<
    (
      path: string,
      buffer: Buffer,
      options: {
        contentType: string;
        upsert: boolean;
      },
    ) => Promise<{
      data: { path: string } | null;
      error: Error | null;
    }>
  >();

  const storageRemove = vi.fn<
    (paths: string[]) => Promise<{
      data: unknown[] | null;
      error: Error | null;
    }>
  >();

  const storageCreateSignedUrl = vi.fn<
    (
      path: string,
      expiresIn: number,
    ) => Promise<{
      data: {
        signedUrl: string;
      } | null;
      error: Error | null;
    }>
  >();

  const storageFrom = vi.fn(() => ({
    upload: storageUpload,
    remove: storageRemove,
    createSignedUrl: storageCreateSignedUrl,
  }));

  beforeAll(async () => {
    // Los eventos son inmutables: la suite usa una base
    // desechable para no dejar rastros en la compartida.

    db = await createDisposableDatabase({
      prefix: 'ediflow_ed209_write',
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
    });

    const source = await readFile(
      new URL(
        './sql/deliveries-rls.sql',
        import.meta.url,
      ),
      'utf8',
    );

    const setup = source.match(
      /^DO \$setup\$[\s\S]*?^\$setup\$;/m,
    )?.[0];

    if (!setup) {
      throw new Error(
        'No se encontraron los fixtures',
      );
    }

    f = await fixtureDb.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(setup);

      const rows = await tx.$queryRaw<
        { fixture: Fixtures }[]
      >`
        SELECT
          current_setting('ed209.fixture')::jsonb
            AS fixture
      `;

      const fixture = rows[0]?.fixture;

      if (!fixture) {
        throw new Error(
          'No se pudo cargar el fixture',
        );
      }

      return fixture;
    });

    const profiles: Profile[] = [
      {
        token: 'admin',
        authUserId: f.adminAuth,
        role: 'admin',
      },
      {
        token: 'tenant',
        authUserId: f.tenantAuth,
        role: 'resident',
      },
      {
        token: 'owner',
        authUserId: f.ownerAuth,
        role: 'resident',
      },
      {
        token: 'porter',
        authUserId: f.porterAuth,
        role: 'porter',
      },
      {
        token: 'idle-porter',
        authUserId: f.idlePorterAuth,
        role: 'porter',
      },
    ];

    vi.stubEnv(
      'SUPABASE_JWT_ISSUER',
      ISSUER,
    );

    vi.stubEnv(
      'DELIVERY_CODE_SECRET',
      TEST_SECRET,
    );

    vi.stubEnv(
      'SUPABASE_URL',
      'http://host.docker.internal:54321',
    );

    vi.stubEnv(
      'SUPABASE_PUBLIC_URL',
      'http://127.0.0.1:54321',
    );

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
              org_id: f.org,
              app_roles: [identity.role],

              exp:
                Math.floor(Date.now() / 1000)
                + 3600,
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

          storage: {
            from: storageFrom,
          },
        })

        // El espia delega en el emisor real; solo se reemplaza
        // en los casos que simulan un fallo de auditoria.

        .overrideProvider(
          DeliveryOperationalAuditService,
        )
        .useValue({
          emit: auditEmit,
        })
        .compile();

    app = moduleFixture.createNestApplication();

    setupSwagger(app);

    await app.init();
  }, 180_000);

  beforeEach(() => {
    auditEmit.mockReset();

    auditEmit.mockImplementation(
      (...args) => realAudit.emit(...args),
    );

    storageFrom.mockClear();

    storageUpload.mockReset();

    storageUpload.mockImplementation(
      (path) => Promise.resolve({
        data: { path },
        error: null,
      }),
    );

    storageRemove.mockReset();

    storageRemove.mockResolvedValue({
      data: [],
      error: null,
    });

    storageCreateSignedUrl.mockReset();

    storageCreateSignedUrl.mockImplementation(
      (path) =>
        Promise.resolve({
          data: {
            signedUrl:
              `http://host.docker.internal:54321/storage/v1/object/sign/deliveries/${path}?token=test-only`,
          },
          error: null,
        }),
    );
  });

  function post(
    path: string,
    token = 'porter',
  ) {
    return request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${token}`);
  }

  async function createDelivery(
    unitId: string | null = f.unit,
  ): Promise<DeliveryResponse> {
    const response = await post('/deliveries')
      .send({
        buildingId: f.building,
        unitId,
        type: 'paquete',
        carrier: 'Correo de prueba',
        description: 'Entrega ED209',
      })
      .expect(201);

    return response.body as DeliveryResponse;
  }

  async function getCode(id: string): Promise<string> {
    const response = await request(
      app.getHttpServer(),
    )
      .get(`/deliveries/${id}/pickup-code`)
      .set('Authorization', 'Bearer tenant')
      .expect(200);

    const body = response.body as {
      pickupCode: string;
    };

    return body.pickupCode;
  }

  function pickup(
    id: string,
    code: string,
    personId: string = f.tenant,
  ) {
    return post(`/deliveries/${id}/pickup`)
      .send({
        method: 'code',
        personId,
        code,
      });
  }

  function uploadPhoto(
    id: string,
    token = 'porter',
    buffer = PHOTO_PNG,
    contentType = 'image/png',
  ) {
    return post(
      `/deliveries/${id}/photo`,
      token,
    ).attach('photo', buffer, {
      filename: 'entrega.png',
      contentType,
    });
  }

  function pickupWithSignature(
    id: string,
    personId: string = f.tenantNoAccount,
    token = 'porter',
  ) {
    return post(
      `/deliveries/${id}/pickup`,
      token,
    )
      .field('method', 'signature')
      .field('personId', personId)
      .attach('signature', PHOTO_PNG, {
        filename: 'firma.png',
        contentType: 'image/png',
      });
  }

  function listAttachments(
    deliveryId: string,
    token = 'porter',
  ) {
    return request(app.getHttpServer())
      .get(`/deliveries/${deliveryId}/attachments`)
      .set('Authorization', `Bearer ${token}`);
  }

  function getAttachmentUrl(
    deliveryId: string,
    attachmentId: string,
    token = 'porter',
  ) {
    return request(app.getHttpServer())
      .get(
        `/deliveries/${deliveryId}/attachments/${attachmentId}/url`,
      )
      .set('Authorization', `Bearer ${token}`);
  }

  async function createPhotoAttachment(
    deliveryId: string,
  ) {
    await uploadPhoto(deliveryId)
      .expect(201);

    return fixtureDb.attachment.findFirstOrThrow({
      where: {
        deliveryId,
      },
      select: {
        id: true,
        storagePath: true,
      },
    });
  }

  // ==========================================
  // AUTENTICACION Y PERMISOS
  // ==========================================

  it('rechaza creacion sin token', async () => {
    await request(app.getHttpServer())
      .post('/deliveries')
      .send({})
      .expect(401);
  });

  it.each([
    'admin',
    'tenant',
  ])('rechaza creacion como %s', async (token) => {
    await post('/deliveries', token)
      .send({
        buildingId: f.building,
        unitId: f.unit,
      })
      .expect(403);
  });

  it('rechaza porteria sin turno', async () => {
    await post('/deliveries', 'idle-porter')
      .send({
        buildingId: f.building,
        unitId: f.unit,
      })
      .expect(403);
  });

  // ==========================================
  // REGISTRO Y ASIGNACION
  // ==========================================

  it('registra una entrega asignada', async () => {
    const delivery = await createDelivery();

    expect(delivery.status).toBe('recibido');
    expect(delivery.unitId).toBe(f.unit);

    expect(delivery)
      .not.toHaveProperty('pickupCode');

    expect(delivery)
      .not.toHaveProperty('pickupCodeHash');

    expect(auditEmit).toHaveBeenCalledTimes(1);

    expect(auditEmit).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        id: delivery.id,
        unitId: f.unit,
      }),
      'created',
    );
  });

  it('registra y asigna una entrega sin unidad', async () => {
    const delivery = await createDelivery(null);

    expect(delivery.unitId).toBeNull();

    await post(`/deliveries/${delivery.id}/assign`)
      .send({
        unitId: f.unit,
      })
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          id: delivery.id,
          unitId: f.unit,
          status: 'recibido',
        });
      });

    expect(auditEmit).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        id: delivery.id,
        unitId: f.unit,
      }),
      'assigned',
    );

    expect(await getCode(delivery.id))
      .toMatch(/^[0-9]{6}$/);
  });

  it('rechaza registrar en otro edificio', async () => {
    const external =
      await fixtureDb.delivery.findUniqueOrThrow({
        where: {
          id: f.externalDelivery,
        },
        select: {
          buildingId: true,
          unitId: true,
        },
      });

    await post('/deliveries')
      .send({
        buildingId: external.buildingId,
        unitId: external.unitId,
      })
      .expect(403);
  });

  it('rechaza campos protegidos enviados por el cliente', async () => {
    await post('/deliveries')
      .send({
        buildingId: f.building,
        unitId: f.unit,
        orgId: f.org,
      })
      .expect(400);

    expect(auditEmit).not.toHaveBeenCalled();
  });

  it('rechaza reasignar una entrega', async () => {
    const delivery = await createDelivery();

    await post(`/deliveries/${delivery.id}/assign`)
      .send({
        unitId: f.unit,
      })
      .expect(409);
  });

  // ==========================================
  // NOTIFICACIONES
  // ==========================================

  it('notifica una entrega asignada', async () => {
    const delivery = await createDelivery();

    await post(`/deliveries/${delivery.id}/notify`)
      .send({})
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          status: 'notificado',
        });
      });

    expect(auditEmit).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        id: delivery.id,
      }),
      'notified',
    );
  });

  it('rechaza notificar una entrega sin unidad', async () => {
    const delivery = await createDelivery(null);

    await post(`/deliveries/${delivery.id}/notify`)
      .send({})
      .expect(409);
  });

  it('rechaza notificar dos veces', async () => {
    const delivery = await createDelivery();

    await post(`/deliveries/${delivery.id}/notify`)
      .send({})
      .expect(200);

    await post(`/deliveries/${delivery.id}/notify`)
      .send({})
      .expect(409);
  });

  // ==========================================
  // RETIRO MEDIANTE CODIGO
  // ==========================================

  it('retira mediante codigo sin notificacion previa', async () => {
    const delivery = await createDelivery();

    const code = await getCode(delivery.id);

    const person =
      await fixtureDb.person.findUniqueOrThrow({
        where: {
          id: f.tenant,
        },
      });

    await pickup(delivery.id, code)
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          status: 'retirado',
          pickupMethod: 'code',
          pickedUpByPersonId: f.tenant,
          pickedUpByPersonName: person.fullName,
        });
      });

    expect(auditEmit).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        id: delivery.id,
      }),
      'picked_up',
    );
  });

  it('conserva el intento incorrecto entre solicitudes HTTP', async () => {
    const delivery = await createDelivery();

    const code = await getCode(delivery.id);

    const wrong =
      code === '000000'
        ? '999999'
        : '000000';

    await pickup(delivery.id, wrong)
      .expect(400)
      .expect((response) => {
        expect(response.body).toMatchObject({
          code: 'INVALID_PICKUP_CODE',
        });
      });

    const row =
      await fixtureDb.delivery.findUniqueOrThrow({
        where: {
          id: delivery.id,
        },
      });

    expect(row.pickupFailedAttempts).toBe(1);
    expect(row.status).toBe(DeliveryStatus.RECEIVED);

    await pickup(delivery.id, code)
      .expect(200);
  });

  it('bloquea el retiro despues de cinco intentos incorrectos', async () => {
    const delivery = await createDelivery();

    const code = await getCode(delivery.id);

    const wrong =
      code === '000000'
        ? '999999'
        : '000000';

    for (let i = 0; i < 4; i++) {
      await pickup(delivery.id, wrong)
        .expect(400);
    }

    await pickup(delivery.id, wrong)
      .expect(429)
      .expect((response) => {
        expect(response.body).toMatchObject({
          code: 'PICKUP_CODE_LOCKED',
        });
      });

    await pickup(delivery.id, code)
      .expect(429);

    const row =
      await fixtureDb.delivery.findUniqueOrThrow({
        where: {
          id: delivery.id,
        },
      });

    expect(row.pickupFailedAttempts).toBe(5);
    expect(row.status).toBe(DeliveryStatus.RECEIVED);
  });

  it('rechaza retirar al propietario con inquilino vigente', async () => {
    const delivery = await createDelivery();

    const code = await getCode(delivery.id);

    await pickup(
      delivery.id,
      code,
      f.owner,
    ).expect(403);
  });

  it('rechaza retirar mediante codigo a una persona sin cuenta', async () => {
    const delivery = await createDelivery();

    const code = await getCode(delivery.id);

    await pickup(
      delivery.id,
      code,
      f.tenantNoAccount,
    ).expect(409).expect(({ body }) => {
      expect(body.code).toBe('PICKUP_SIGNATURE_REQUIRED');
      expect(body.message).toContain('Utiliza firma en pantalla');
    });
  });

  it('solo permite un retiro entre solicitudes simultaneas', async () => {
    const delivery = await createDelivery();

    const code = await getCode(delivery.id);

    const responses = await Promise.all([
      pickup(delivery.id, code),
      pickup(delivery.id, code),
    ]);

    expect(
      responses
        .map((response) => response.status)
        .sort((a, b) => a - b),
    ).toEqual([200, 409]);

    const row =
      await fixtureDb.delivery.findUniqueOrThrow({
        where: {
          id: delivery.id,
        },
      });

    expect(row.status)
      .toBe(DeliveryStatus.PICKED_UP);
  });

  // ==========================================
  // ATOMICIDAD DE AUDITORIA
  // ==========================================

  it('registra en la bitacora los cuatro eventos del ciclo completo', async () => {
    const delivery = await createDelivery(null);

    await post(`/deliveries/${delivery.id}/assign`)
      .send({ unitId: f.unit })
      .expect(200);

    await post(`/deliveries/${delivery.id}/notify`)
      .expect(200);

    await pickup(
      delivery.id,
      await getCode(delivery.id),
    ).expect(200);

    const porter =
      await fixtureDb.account.findFirstOrThrow({
        where: {
          authUserId: f.porterAuth,
        },
        select: {
          personId: true,
        },
      });

    const events = await fixtureDb.event.findMany({
      where: {
        entityType: 'delivery',
        entityId: delivery.id,
      },
      select: {
        action: true,
        orgId: true,
        buildingId: true,
        unitId: true,
        actorKind: true,
        actorPersonId: true,
        payload: true,
      },
    });

    const expected = [
      { action: 'created', unitId: null },
      { action: 'assigned', unitId: f.unit },
      { action: 'notified', unitId: f.unit },
      { action: 'picked_up', unitId: f.unit },
    ].map((event) => ({
      ...event,
      orgId: f.org,
      buildingId: f.building,
      actorKind: ActorKind.USER,
      actorPersonId: porter.personId,
      payload: {},
    }));

    expect(events).toHaveLength(expected.length);

    expect(events).toEqual(
      expect.arrayContaining(expected),
    );
  });

  it('revierte la creacion si falla la auditoria', async () => {
    const description = `rollback-${randomUUID()}`;

    auditEmit.mockRejectedValueOnce(
      new ServiceUnavailableException(
        'Auditoria no disponible',
      ),
    );

    await post('/deliveries')
      .send({
        buildingId: f.building,
        unitId: f.unit,
        description,
      })
      .expect(503);

    const total = await fixtureDb.delivery.count({
      where: {
        orgId: f.org,
        description,
      },
    });

    expect(total).toBe(0);
  });

  it('revierte el retiro si falla la auditoria', async () => {
    const delivery = await createDelivery();

    const code = await getCode(delivery.id);

    auditEmit.mockRejectedValueOnce(
      new ServiceUnavailableException(
        'Auditoria no disponible',
      ),
    );

    await pickup(delivery.id, code)
      .expect(503);

    const row =
      await fixtureDb.delivery.findUniqueOrThrow({
        where: {
          id: delivery.id,
        },
      });

    expect(row.status)
      .toBe(DeliveryStatus.RECEIVED);

    expect(row.pickedUpAt).toBeNull();
    expect(row.pickupCodeHash).not.toBeNull();

    // El retiro puede intentarse nuevamente
    // cuando la auditoria vuelve a funcionar.

    await pickup(delivery.id, code)
      .expect(200);
  });

  // ==========================================
  // FOTOGRAFIAS DE ENTREGAS
  // ==========================================

  it('registra una fotografia en una entrega asignada', async () => {
    const delivery = await createDelivery();

    const response = await uploadPhoto(
      delivery.id,
    ).expect(201);

    expect(response.body).toMatchObject({
      deliveryId: delivery.id,
      kind: 'photo',
      fileName: 'entrega.png',
      mimeType: 'image/png',
      sizeBytes: PHOTO_PNG.length,
    });

    expect(response.body).not.toHaveProperty(
      'storagePath',
    );

    expect(response.body).not.toHaveProperty(
      'bucket',
    );

    const body = response.body as {
      id: string;
    };

    const attachment =
      await fixtureDb.attachment.findUniqueOrThrow({
        where: {
          id: body.id,
        },
      });

    expect(attachment).toMatchObject({
      orgId: f.org,
      buildingId: f.building,
      unitId: f.unit,
      deliveryId: delivery.id,
      kind: AttachmentKind.PHOTO,
      bucket: 'deliveries',
      fileName: 'entrega.png',
      mimeType: 'image/png',
      sizeBytes: PHOTO_PNG.length,
    });

    const path = [
      f.org,
      f.building,
      delivery.id,
      attachment.id,
    ].join('/');

    expect(attachment.storagePath).toBe(path);

    expect(storageFrom).toHaveBeenCalledWith(
      'deliveries',
    );

    expect(storageUpload).toHaveBeenCalledWith(
      path,
      PHOTO_PNG,
      {
        contentType: 'image/png',
        upsert: false,
      },
    );

    expect(storageRemove).not.toHaveBeenCalled();

    expect(auditEmit).toHaveBeenCalledTimes(1);
  });

  it('registra una fotografia sin unidad y la asigna atomicamente', async () => {
    const delivery = await createDelivery(null);

    const response = await uploadPhoto(
      delivery.id,
    ).expect(201);

    const body = response.body as {
      id: string;
    };

    const before =
      await fixtureDb.attachment.findUniqueOrThrow({
        where: {
          id: body.id,
        },
      });

    expect(before.unitId).toBeNull();

    await post(
      `/deliveries/${delivery.id}/assign`,
    )
      .send({
        unitId: f.unit,
      })
      .expect(200);

    const after =
      await fixtureDb.attachment.findUniqueOrThrow({
        where: {
          id: body.id,
        },
      });

    expect(after.unitId).toBe(f.unit);

    expect(after.storagePath).toBe(
      before.storagePath,
    );
  });

  it('rechaza fotografias sin autenticacion', async () => {
    const delivery = await createDelivery();

    await request(app.getHttpServer())
      .post(`/deliveries/${delivery.id}/photo`)
      .attach('photo', PHOTO_PNG, {
        filename: 'entrega.png',
        contentType: 'image/png',
      })
      .expect(401);

    expect(storageFrom).not.toHaveBeenCalled();
  });

  it.each([
    'admin',
    'tenant',
  ])(
    'rechaza fotografias desde el rol %s',
    async (token) => {
      const delivery = await createDelivery();

      await uploadPhoto(
        delivery.id,
        token,
      ).expect(403);

      expect(storageFrom).not.toHaveBeenCalled();
    },
  );

  it('rechaza fotografias de porteria sin turno', async () => {
    const delivery = await createDelivery();

    await uploadPhoto(
      delivery.id,
      'idle-porter',
    ).expect(404);

    expect(storageFrom).not.toHaveBeenCalled();
  });

  it('rechaza fotografias de otra organizacion', async () => {
    await uploadPhoto(
      f.externalDelivery,
    ).expect(404);

    expect(storageFrom).not.toHaveBeenCalled();
  });

  it('rechaza solicitudes sin fotografia', async () => {
    const delivery = await createDelivery();

    await post(
      `/deliveries/${delivery.id}/photo`,
    )
      .send({})
      .expect(400);

    expect(storageFrom).not.toHaveBeenCalled();
  });

  it('rechaza archivos cuyo contenido no es una imagen', async () => {
    const delivery = await createDelivery();

    await uploadPhoto(
      delivery.id,
      'porter',
      Buffer.from('Archivo invalido'),
    ).expect(400);

    expect(storageFrom).not.toHaveBeenCalled();
  });

  it('rechaza fotografias superiores a 5 MiB', async () => {
    const delivery = await createDelivery();

    const oversized = Buffer.alloc(
      DELIVERY_FILE_MAX_BYTES + 1,
    );

    await uploadPhoto(
      delivery.id,
      'porter',
      oversized,
    ).expect(413);

    expect(storageFrom).not.toHaveBeenCalled();
  });

  it('rechaza fotografias posteriores al retiro', async () => {
    const delivery = await createDelivery();

    const code = await getCode(delivery.id);

    await pickup(
      delivery.id,
      code,
    ).expect(200);

    await uploadPhoto(
      delivery.id,
    ).expect(409);

    expect(storageFrom).not.toHaveBeenCalled();
  });

  it('conserva la entrega cuando falla Storage', async () => {
    const delivery = await createDelivery();

    storageUpload.mockResolvedValueOnce({
      data: null,
      error: new Error(
        'Storage no disponible',
      ),
    });

    await uploadPhoto(
      delivery.id,
    ).expect(503);

    const saved =
      await fixtureDb.delivery.findUniqueOrThrow({
        where: {
          id: delivery.id,
        },
      });

    expect(saved.status).toBe(
      DeliveryStatus.RECEIVED,
    );

    const attachments =
      await fixtureDb.attachment.count({
        where: {
          deliveryId: delivery.id,
        },
      });

    expect(attachments).toBe(0);

    expect(storageRemove).not.toHaveBeenCalled();
  });

  it('compensa la fotografia si la entrega se retira durante la carga', async () => {
    const delivery = await createDelivery();

    const code = await getCode(delivery.id);

    // Simular un retiro concurrente mientras
    // se encuentra en progreso la carga.

    storageUpload.mockImplementationOnce(
      async (path) => {
        await pickup(
          delivery.id,
          code,
        ).expect(200);

        return {
          data: { path },
          error: null,
        };
      },
    );

    await uploadPhoto(
      delivery.id,
    ).expect(409);

    const path =
      storageUpload.mock.calls[0]?.[0];

    expect(path).toBeDefined();

    expect(storageRemove).toHaveBeenCalledTimes(
      1,
    );

    expect(storageRemove).toHaveBeenCalledWith([
      path,
    ]);

    const saved =
      await fixtureDb.delivery.findUniqueOrThrow({
        where: {
          id: delivery.id,
        },
      });

    expect(saved.status).toBe(
      DeliveryStatus.PICKED_UP,
    );

    expect(
      await fixtureDb.attachment.count({
        where: {
          deliveryId: delivery.id,
        },
      }),
    ).toBe(0);
  });

  // ==========================================
  // RETIRO MEDIANTE FIRMA
  // ==========================================

  it('permite retirar mediante firma a una persona sin cuenta', async () => {
    const delivery = await createDelivery();

    const person =
      await fixtureDb.person.findUniqueOrThrow({
        where: {
          id: f.tenantNoAccount,
        },
      });

    await pickupWithSignature(
      delivery.id,
    )
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          id: delivery.id,
          status: 'retirado',
          pickupMethod: 'signature',
          pickedUpByPersonId: person.id,
          pickedUpByPersonName: person.fullName,
        });
      });

    const saved =
      await fixtureDb.delivery.findUniqueOrThrow({
        where: {
          id: delivery.id,
        },
      });

    expect(saved.status).toBe(
      DeliveryStatus.PICKED_UP,
    );

    expect(saved.pickupMethod).toBe(
      PickupMethod.SIGNATURE,
    );

    expect(saved.pickupCodeHash).toBeNull();

    const attachments =
      await fixtureDb.attachment.findMany({
        where: {
          deliveryId: delivery.id,
        },
      });

    expect(attachments).toHaveLength(1);

    expect(attachments[0]).toMatchObject({
      orgId: f.org,
      buildingId: f.building,
      unitId: f.unit,
      kind: AttachmentKind.SIGNATURE,
      bucket: 'deliveries',
      fileName: 'firma.png',
      mimeType: 'image/png',
    });

    expect(auditEmit).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        id: delivery.id,
      }),
      'picked_up',
    );
  });

  it('permite retirar mediante firma a una persona con cuenta', async () => {
    const delivery = await createDelivery();

    await pickupWithSignature(
      delivery.id,
      f.tenant,
    )
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          status: 'retirado',
          pickupMethod: 'signature',
          pickedUpByPersonId: f.tenant,
        });
      });
  });

  it('rechaza firmas del propietario con inquilino vigente', async () => {
    const delivery = await createDelivery();

    await pickupWithSignature(
      delivery.id,
      f.owner,
    ).expect(403);

    expect(storageFrom).not.toHaveBeenCalled();
  });

  it('rechaza retirar mediante firma una entrega sin unidad', async () => {
    const delivery = await createDelivery(null);

    await pickupWithSignature(
      delivery.id,
    ).expect(409);

    expect(storageFrom).not.toHaveBeenCalled();
  });

  it('rechaza el retiro cuando falta el archivo de firma', async () => {
    const delivery = await createDelivery();

    await post(
      `/deliveries/${delivery.id}/pickup`,
    )
      .send({
        method: 'signature',
        personId: f.tenantNoAccount,
      })
      .expect(400);

    expect(storageFrom).not.toHaveBeenCalled();
  });

  it('rechaza el retiro con una firma invalida', async () => {
    const delivery = await createDelivery();

    await post(
      `/deliveries/${delivery.id}/pickup`,
    )
      .field('method', 'signature')
      .field('personId', f.tenantNoAccount)
      .attach(
        'signature',
        Buffer.from('Firma invalida'),
        {
          filename: 'firma.png',
          contentType: 'image/png',
        },
      )
      .expect(400);

    expect(storageFrom).not.toHaveBeenCalled();
  });

  it('rechaza combinar codigo y archivo de firma', async () => {
    const delivery = await createDelivery();

    const code = await getCode(delivery.id);

    await post(
      `/deliveries/${delivery.id}/pickup`,
    )
      .field('method', 'code')
      .field('personId', f.tenant)
      .field('code', code)
      .attach('signature', PHOTO_PNG, {
        filename: 'firma.png',
        contentType: 'image/png',
      })
      .expect(400);

    expect(storageFrom).not.toHaveBeenCalled();
  });

  it.each([
    'admin',
    'tenant',
  ])(
    'rechaza retiros mediante firma desde %s',
    async (token) => {
      const delivery = await createDelivery();

      await pickupWithSignature(
        delivery.id,
        f.tenantNoAccount,
        token,
      ).expect(403);

      expect(storageFrom).not.toHaveBeenCalled();
    },
  );

  it('rechaza retiros mediante firma de porteria sin turno', async () => {
    const delivery = await createDelivery();

    await pickupWithSignature(
      delivery.id,
      f.tenantNoAccount,
      'idle-porter',
    ).expect(404);

    expect(storageFrom).not.toHaveBeenCalled();
  });

  it('rechaza retirar mediante firma una entrega externa', async () => {
    await pickupWithSignature(
      f.externalDelivery,
    ).expect(404);

    expect(storageFrom).not.toHaveBeenCalled();
  });

  it('rechaza firmas sin autenticacion', async () => {
    const delivery = await createDelivery();

    await request(app.getHttpServer())
      .post(`/deliveries/${delivery.id}/pickup`)
      .field('method', 'signature')
      .field('personId', f.tenantNoAccount)
      .attach('signature', PHOTO_PNG, {
        filename: 'firma.png',
        contentType: 'image/png',
      })
      .expect(401);

    expect(storageFrom).not.toHaveBeenCalled();
  });

  it('no completa el retiro cuando falla Storage', async () => {
    const delivery = await createDelivery();

    storageUpload.mockResolvedValueOnce({
      data: null,
      error: new Error('Storage no disponible'),
    });

    await pickupWithSignature(
      delivery.id,
    ).expect(503);

    const saved =
      await fixtureDb.delivery.findUniqueOrThrow({
        where: {
          id: delivery.id,
        },
      });

    expect(saved.status).toBe(
      DeliveryStatus.RECEIVED,
    );

    expect(saved.pickedUpAt).toBeNull();

    expect(saved.pickupCodeHash).not.toBeNull();

    expect(
      await fixtureDb.attachment.count({
        where: {
          deliveryId: delivery.id,
        },
      }),
    ).toBe(0);
  });

  it('revierte el retiro mediante firma si falla la auditoria', async () => {
    const delivery = await createDelivery();

    auditEmit.mockRejectedValueOnce(
      new ServiceUnavailableException(
        'Auditoria no disponible',
      ),
    );

    await pickupWithSignature(
      delivery.id,
    ).expect(503);

    const path =
      storageUpload.mock.calls[0]?.[0];

    expect(path).toBeDefined();

    expect(storageRemove).toHaveBeenCalledWith([
      path,
    ]);

    const saved =
      await fixtureDb.delivery.findUniqueOrThrow({
        where: {
          id: delivery.id,
        },
      });

    expect(saved.status).toBe(
      DeliveryStatus.RECEIVED,
    );

    expect(saved.pickedUpAt).toBeNull();

    expect(
      await fixtureDb.attachment.count({
        where: {
          deliveryId: delivery.id,
        },
      }),
    ).toBe(0);

    await pickupWithSignature(
      delivery.id,
    ).expect(200);
  });

  it('solo registra una firma ante dos retiros simultaneos', async () => {
    const delivery = await createDelivery();

    const responses = await Promise.all([
      pickupWithSignature(delivery.id),
      pickupWithSignature(delivery.id),
    ]);

    expect(
      responses
        .map((response) => response.status)
        .sort((a, b) => a - b),
    ).toEqual([200, 409]);

    expect(
      await fixtureDb.attachment.count({
        where: {
          deliveryId: delivery.id,
          kind: AttachmentKind.SIGNATURE,
        },
      }),
    ).toBe(1);

    expect(storageRemove).toHaveBeenCalledTimes(
      storageUpload.mock.calls.length - 1,
    );
  });

  // ==========================================
  // CONSULTA SEGURA DE ADJUNTOS
  // ==========================================

  describe('Consulta de adjuntos', () => {

    it('devuelve una lista vacia sin adjuntos', async () => {
      const delivery = await createDelivery();

      await listAttachments(delivery.id)
        .expect(200)
        .expect({
          items: [],
        });
    });

    it('permite a porteria consultar los metadatos de la foto', async () => {
      const delivery = await createDelivery();

      const attachment =
        await createPhotoAttachment(delivery.id);

      const response =
        await listAttachments(delivery.id)
          .expect(200);

      const body = response.body as {
        items: Record<string, unknown>[];
      };

      expect(body.items).toHaveLength(1);

      expect(body.items[0]).toMatchObject({
        id: attachment.id,
        kind: 'photo',
        mimeType: 'image/png',
      });

      expect(body.items[0])
        .not.toHaveProperty('bucket');

      expect(body.items[0])
        .not.toHaveProperty('storagePath');

      expect(body.items[0])
        .not.toHaveProperty('url');

      expect(
        storageCreateSignedUrl,
      ).not.toHaveBeenCalled();
    });

    it('permite al administrador consultar una foto sin unidad', async () => {
      const delivery = await createDelivery(null);

      const attachment =
        await createPhotoAttachment(delivery.id);

      const response = await listAttachments(
        delivery.id,
        'admin',
      ).expect(200);

      expect(response.body).toEqual({
        items: [
          expect.objectContaining({
            id: attachment.id,
            kind: 'photo',
          }),
        ],
      });
    });

    it('genera una URL publica firmada de 60 segundos', async () => {
      const delivery = await createDelivery();

      const attachment =
        await createPhotoAttachment(delivery.id);

      const response = await getAttachmentUrl(
        delivery.id,
        attachment.id,
      )
        .expect(200)
        .expect('Cache-Control', 'no-store');

      expect(response.body).toEqual({
        url:
          `http://127.0.0.1:54321/storage/v1/object/sign/deliveries/${attachment.storagePath}?token=test-only`,
        expiresIn: 60,
      });

      expect(
        storageCreateSignedUrl,
      ).toHaveBeenCalledExactlyOnceWith(
        attachment.storagePath,
        60,
      );
    });

    it('permite consultar la URL como administrador', async () => {
      const delivery = await createDelivery();

      const attachment =
        await createPhotoAttachment(delivery.id);

      await getAttachmentUrl(
        delivery.id,
        attachment.id,
        'admin',
      ).expect(200);
    });

    it.each([
      'tenant',
      'owner',
    ])('deniega la consulta de adjuntos al residente %s', async (token) => {
      const delivery = await createDelivery();

      const attachment =
        await createPhotoAttachment(delivery.id);

      await listAttachments(
        delivery.id,
        token,
      ).expect(403);

      await getAttachmentUrl(
        delivery.id,
        attachment.id,
        token,
      ).expect(403);

      expect(
        storageCreateSignedUrl,
      ).not.toHaveBeenCalled();
    });

    it('deniega la consulta a porteria sin turno vigente', async () => {
      const delivery = await createDelivery();

      const attachment =
        await createPhotoAttachment(delivery.id);

      await listAttachments(
        delivery.id,
        'idle-porter',
      ).expect(404);

      await getAttachmentUrl(
        delivery.id,
        attachment.id,
        'idle-porter',
      ).expect(404);

      expect(
        storageCreateSignedUrl,
      ).not.toHaveBeenCalled();
    });

    it('deniega la consulta de entregas externas', async () => {
      await listAttachments(
        f.externalDelivery,
      ).expect(404);

      await getAttachmentUrl(
        f.externalDelivery,
        randomUUID(),
      ).expect(404);

      expect(
        storageCreateSignedUrl,
      ).not.toHaveBeenCalled();
    });

    it('rechaza un adjunto perteneciente a otra entrega', async () => {
      const first = await createDelivery();
      const second = await createDelivery();

      const attachment =
        await createPhotoAttachment(first.id);

      await getAttachmentUrl(
        second.id,
        attachment.id,
      ).expect(404);

      expect(
        storageCreateSignedUrl,
      ).not.toHaveBeenCalled();
    });

    it('rechaza un adjunto inexistente', async () => {
      const delivery = await createDelivery();

      await getAttachmentUrl(
        delivery.id,
        randomUUID(),
      ).expect(404);

      expect(
        storageCreateSignedUrl,
      ).not.toHaveBeenCalled();
    });

    it('rechaza solicitudes sin autenticacion', async () => {
      const delivery = await createDelivery();

      const attachment =
        await createPhotoAttachment(delivery.id);

      await request(app.getHttpServer())
        .get(`/deliveries/${delivery.id}/attachments`)
        .expect(401);

      await request(app.getHttpServer())
        .get(
          `/deliveries/${delivery.id}/attachments/${attachment.id}/url`,
        )
        .expect(401);

      expect(
        storageCreateSignedUrl,
      ).not.toHaveBeenCalled();
    });

    it('devuelve 503 si falla la generacion de URL firmada', async () => {
      const delivery = await createDelivery();

      const attachment =
        await createPhotoAttachment(delivery.id);

      storageCreateSignedUrl.mockResolvedValueOnce({
        data: null,
        error: new Error('Storage unavailable'),
      });

      await getAttachmentUrl(
        delivery.id,
        attachment.id,
      ).expect(503);
    });

    it('rechaza una URL firmada de origen inesperado', async () => {
      const delivery = await createDelivery();

      const attachment =
        await createPhotoAttachment(delivery.id);

      storageCreateSignedUrl.mockResolvedValueOnce({
        data: {
          signedUrl:
            `https://external.example.com/storage/v1/object/sign/deliveries/${attachment.storagePath}?token=test-only`,
        },
        error: null,
      });

      await getAttachmentUrl(
        delivery.id,
        attachment.id,
      ).expect(503);
    });

    it('permite consultar la firma despues del retiro', async () => {
      const delivery = await createDelivery();

      await pickupWithSignature(delivery.id)
        .expect(200);

      const response = await listAttachments(
        delivery.id,
        'admin',
      ).expect(200);

      expect(response.body).toEqual({
        items: [
          expect.objectContaining({
            kind: 'signature',
            mimeType: 'image/png',
          }),
        ],
      });
    });

  });

  // ==========================================
  // CONTRATO OPENAPI DE DELIVERIES
  // ==========================================

  describe('Deliveries OpenAPI', () => {
    let document: OpenAPIObject;

    beforeAll(async () => {
      const response = await request(
        app.getHttpServer(),
      )
        .get('/docs-json')
        .expect(200);

      document = response.body as OpenAPIObject;
    });

    it('documenta exactamente las once operaciones de entregas', () => {
      const expected = [
        'GET /deliveries',
        'POST /deliveries',
        'GET /deliveries/{id}',
        'GET /deliveries/{id}/pickup-eligible',
        'GET /deliveries/{id}/pickup-code',
        'GET /deliveries/{id}/attachments',
        'GET /deliveries/{id}/attachments/{attachmentId}/url',
        'POST /deliveries/{id}/photo',
        'POST /deliveries/{id}/assign',
        'POST /deliveries/{id}/notify',
        'POST /deliveries/{id}/pickup',
      ];

      const methods = [
        'get',
        'post',
        'patch',
        'put',
        'delete',
        'head',
        'options',
        'trace',
      ];

      const actual = Object.entries(
        document.paths,
      )
        .filter(([path]) =>
          path.startsWith('/deliveries'),
        )
        .flatMap(([path, operations]) =>
          Object.keys(operations)
            .filter((method) =>
              methods.includes(method),
            )
            .map((method) =>
              `${method.toUpperCase()} ${path}`,
            ),
        );

      expect(actual).toHaveLength(11);

      expect(actual).toEqual(
        expect.arrayContaining(expected),
      );
    });

    it('documenta autenticacion Bearer en todas las operaciones', () => {
      for (const [path, operations] of Object.entries(
        document.paths,
      )) {
        if (!path.startsWith('/deliveries')) {
          continue;
        }

        for (const method of ['get', 'post'] as const) {
          const operation = operations[method];

          if (!operation) {
            continue;
          }

          expect(operation.security).toEqual([
            { bearer: [] },
          ]);

          expect(operation.responses)
            .toHaveProperty('401');

          expect(operation.responses)
            .toHaveProperty('403');
        }
      }

      expect(
        document.components?.securitySchemes?.bearer,
      ).toMatchObject({
        type: 'http',
        scheme: 'bearer',
      });
    });

    it('documenta filtros y paginacion', () => {
      const operation =
        document.paths['/deliveries']?.get;

      expect(operation?.parameters).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'buildingId',
            in: 'query',
          }),

          expect.objectContaining({
            name: 'unitId',
            in: 'query',
          }),

          expect.objectContaining({
            name: 'status',
            in: 'query',
          }),

          expect.objectContaining({
            name: 'view',
            schema: {
              type: 'string',
              enum: [
                'all',
                'pending',
                'picked_up_today',
              ],
              default: 'all',
            },
          }),

          expect.objectContaining({
            name: 'pageSize',
            schema: {
              type: 'integer',
              minimum: 1,
              maximum: 100,
              default: 20,
            },
          }),
        ]),
      );
    });

    it('documenta buildingId obligatorio y unitId opcional', () => {
      expect(
        document.components?.schemas?.DeliveryCreate,
      ).toMatchObject({
        additionalProperties: false,
        required: ['buildingId'],

        properties: {
          buildingId: {
            type: 'string',
            format: 'uuid',
          },

          unitId: {
            type: 'string',
            format: 'uuid',
            nullable: true,
          },
        },
      });

      expect(
        document.components?.schemas?.DeliveryCreate,
      ).not.toHaveProperty('properties.orgId');

      expect(
        document.components?.schemas?.DeliveryCreate,
      ).not.toHaveProperty('properties.photoUploadId');
    });

    it('protege los campos sensibles del esquema Delivery', () => {
      const schema =
        document.components?.schemas?.Delivery;

      expect(schema).toMatchObject({
        additionalProperties: false,

        properties: {
          unitCode: {
            nullable: true,
          },

          pickupMethod: {
            nullable: true,
            enum: [
              'code',
              'signature',
              null,
            ],
          },
        },
      });

      for (const field of [
        'pickupCode',
        'pickupCodeHash',
        'pickupFailedAttempts',
        'pickupAttemptWindowStartedAt',
        'storagePath',
        'photoUrl',
      ]) {
        expect(schema).not.toHaveProperty(
          `properties.${field}`,
        );
      }
    });

    it('documenta las personas elegibles para retirar', () => {
      expect(
        document.components?.schemas?.DeliveryEligiblePerson,
      ).toMatchObject({
        required: ['personId', 'fullName'],

        properties: {
          personId: {
            type: 'string',
            format: 'uuid',
          },

          fullName: {
            type: 'string',
          },
        },
      });

      expect(
        document.paths[
          '/deliveries/{id}/pickup-eligible'
        ]?.get?.responses['200'],
      ).toMatchObject({
        content: {
          'application/json': {
            schema: {
              $ref:
                '#/components/schemas/DeliveryEligiblePeople',
            },
          },
        },
      });
    });

    it('documenta el retiro por codigo y firma como formatos diferentes', () => {
      const operation =
        document.paths[
          '/deliveries/{id}/pickup'
        ]?.post;

      expect(operation?.requestBody).toEqual({
        required: true,

        content: {
          'application/json': {
            schema: {
              $ref:
                '#/components/schemas/DeliveryPickupByCode',
            },
          },

          'multipart/form-data': {
            schema: {
              $ref:
                '#/components/schemas/DeliveryPickupBySignature',
            },
          },
        },
      });

      expect(
        document.components?.schemas?.DeliveryPickupByCode,
      ).toMatchObject({
        additionalProperties: false,
        required: [
          'method',
          'personId',
          'code',
        ],

        properties: {
          method: {
            enum: ['code'],
          },

          code: {
            type: 'string',
            minLength: 6,
            maxLength: 6,
            pattern: '^[0-9]{6}$',
          },
        },
      });

      expect(
        document.components?.schemas?.DeliveryPickupBySignature,
      ).toMatchObject({
        additionalProperties: false,
        required: [
          'method',
          'personId',
          'signature',
        ],

        properties: {
          method: {
            enum: ['signature'],
          },

          signature: {
            type: 'string',
            format: 'binary',
          },
        },
      });
    });

    it('documenta la fotografia multipart y su respuesta', () => {
      expect(
        document.paths[
          '/deliveries/{id}/photo'
        ]?.post?.requestBody,
      ).toEqual({
        required: true,

        content: {
          'multipart/form-data': {
            schema: {
              $ref:
                '#/components/schemas/DeliveryPhotoUpload',
            },
          },
        },
      });

      expect(
        document.components?.schemas?.DeliveryPhotoUpload,
      ).toMatchObject({
        required: ['photo'],

        properties: {
          photo: {
            type: 'string',
            format: 'binary',
          },
        },
      });

      expect(
        document.paths[
          '/deliveries/{id}/photo'
        ]?.post?.responses['201'],
      ).toMatchObject({
        content: {
          'application/json': {
            schema: {
              $ref:
                '#/components/schemas/DeliveryPhotoResult',
            },
          },
        },
      });
    });

    it('documenta adjuntos sin rutas internas de almacenamiento', () => {
      const schema =
        document.components?.schemas?.DeliveryAttachment;

      expect(schema).toMatchObject({
        properties: {
          id: {
            format: 'uuid',
          },

          kind: {
            enum: ['photo', 'signature'],
          },

          createdAt: {
            format: 'date-time',
          },
        },
      });

      expect(schema).not.toHaveProperty(
        'properties.storagePath',
      );

      expect(schema).not.toHaveProperty(
        'properties.bucket',
      );
    });

    it('documenta respuestas privadas sin cache', () => {
      const paths = [
        '/deliveries/{id}/pickup-code',
        '/deliveries/{id}/attachments',
        '/deliveries/{id}/attachments/{attachmentId}/url',
      ];

      for (const path of paths) {
        expect(
          document.paths[path]?.get?.responses['200'],
        ).toMatchObject({
          headers: {
            'Cache-Control': {
              schema: {
                type: 'string',
                enum: ['no-store'],
              },
            },
          },
        });
      }

      expect(
        document.components?.schemas?.DeliveryAttachmentUrl,
      ).toMatchObject({
        required: ['url', 'expiresIn'],

        properties: {
          url: {
            format: 'uri',
          },

          expiresIn: {
            type: 'integer',
            enum: [60],
          },
        },
      });
    });

    it('documenta los errores de retiro y almacenamiento', () => {
      const pickupResponses =
        document.paths[
          '/deliveries/{id}/pickup'
        ]?.post?.responses;

      for (const statusCode of [
        400,
        401,
        403,
        404,
        409,
        413,
        429,
        503,
      ]) {
        expect(pickupResponses).toHaveProperty(
          String(statusCode),
        );
      }

      expect(
        document.components?.schemas?.DeliveryApiError,
      ).toMatchObject({
        required: ['message'],

        properties: {
          code: {
            type: 'string',
          },
        },
      });

      expect(
        document.paths[
          '/deliveries/{id}/photo'
        ]?.post?.responses,
      ).toHaveProperty('503');
    });

    it('mantiene el contrato del Sprint 1 sin rutas de entregas', async () => {
      const response = await request(
        app.getHttpServer(),
      )
        .get('/docs-s1-json')
        .expect(200);

      const sprint1 =
        response.body as OpenAPIObject;

      expect(
        Object.keys(sprint1.paths)
          .filter((path) =>
            path.startsWith('/deliveries'),
          ),
      ).toEqual([]);
    });

  });

  // ==========================================
  // LIMPIEZA
  // ==========================================

  afterAll(async () => {
    await app?.close().catch(() => undefined);
    await fixtureDb?.$disconnect().catch(() => undefined);
    await dropDisposableDatabase(db);
    vi.unstubAllEnvs();
  });
});

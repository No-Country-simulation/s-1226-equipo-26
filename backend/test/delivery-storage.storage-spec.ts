import { randomUUID } from 'node:crypto';

import {
  beforeAll,
  describe,
  expect,
  it,
} from 'vitest';

import {
  ServiceUnavailableException,
} from '@nestjs/common';

import {
  createClient,
  type SupabaseClient,
} from '@supabase/supabase-js';

import {
  loadEnv,
} from '../src/config/env.js';

import {
  assertLocalDatabase,
} from '../src/config/local-database.js';

import {
  DeliveryStorageService,
  DELIVERY_STORAGE_BUCKET,
} from '../src/services/delivery-storage.service.js';

describe('ED-209 Storage real (integration)', () => {
  let client: SupabaseClient;

  let service: DeliveryStorageService;

  beforeAll(async () => {
    assertLocalDatabase(
      process.env.DIRECT_URL,
    );

    const env = loadEnv();

    const url = new URL(env.supabaseUrl);

    const localHosts = [
      'localhost',
      '127.0.0.1',
      'host.docker.internal',
    ];

    if (
      !localHosts.includes(url.hostname) ||
      url.protocol !== 'http:' ||
      url.port !== '54321'
    ) {
      throw new Error(
        'Las pruebas de Storage solo se ejecutan contra Supabase local',
      );
    }

    client = createClient(
      env.supabaseUrl,
      env.supabaseServiceRoleKey,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      },
    );

    service = new DeliveryStorageService(client);

    const { data, error } =
      await client.storage.getBucket(
        DELIVERY_STORAGE_BUCKET,
      );

    if (error || !data) {
      throw new Error(
        'El bucket deliveries no esta disponible',
      );
    }

    expect(data.public).toBe(false);
  });

  it('sube, protege, descarga y elimina una imagen real', async () => {
    const scope = {
      orgId: randomUUID(),
      buildingId: randomUUID(),
      deliveryId: randomUUID(),
      attachmentId: randomUUID(),
    };

    // Imagen PNG real de 1 x 1 pixel.
    const buffer = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==',
      'base64',
    );

    const file = {
      buffer,
      originalname: 'ed209-storage-test.png',
      mimetype: 'image/png',
      size: buffer.length,
    };

    const parentPath = [
      scope.orgId,
      scope.buildingId,
      scope.deliveryId,
    ].join('/');

    try {
      // 1. Subir una imagen real.

      const stored = await service.upload(
        scope,
        file,
      );

      expect(stored.bucket).toBe('deliveries');

      expect(stored.storagePath).toBe(
        `${parentPath}/${scope.attachmentId}`,
      );

      expect(stored.sizeBytes).toBe(
        buffer.length,
      );

      // 2. Impedir sobrescrituras.

      await expect(
        service.upload(scope, file),
      ).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );

      // 3. Comprobar que no hay acceso publico.

      const { data: publicData } =
        client.storage
          .from(DELIVERY_STORAGE_BUCKET)
          .getPublicUrl(stored.storagePath);

      const publicResponse = await fetch(
        publicData.publicUrl,
      );

      expect(
        [400, 401, 403, 404],
      ).toContain(publicResponse.status);

      // 4. Generar una URL firmada.

      const signedUrl =
        await service.getSignedUrl(
          scope,
          stored,
        );

      // 5. Descargar sin enviar la service role key.

      const response = await fetch(signedUrl);

      expect(response.status).toBe(200);

      const downloaded = Buffer.from(
        await response.arrayBuffer(),
      );

      expect(
        downloaded.equals(buffer),
      ).toBe(true);

      // 6. Generar una URL firmada accesible desde el navegador.

      const browserSignedUrl =
        await service.getBrowserSignedUrl(
          scope,
          stored,
        );

      const browserUrl = new URL(
        browserSignedUrl,
      );

      const internalUrl = new URL(
        signedUrl,
      );

      const publicOrigin = new URL(
        process.env.SUPABASE_PUBLIC_URL?.trim()
          || internalUrl.origin,
      ).origin;

      expect(browserUrl.origin).toBe(
        publicOrigin,
      );

      expect(browserUrl.pathname).toBe(
        internalUrl.pathname,
      );

      expect(
        browserUrl.searchParams.has('token'),
      ).toBe(true);

      // 7. Comprobar que la ruta y el token siguen siendo
      // validos contra Supabase Storage real.
      //
      // Desde Docker utilizamos el origen interno para descargar.

      const reachableUrl = new URL(
        `${browserUrl.pathname}${browserUrl.search}`,
        internalUrl.origin,
      );

      const browserResponse = await fetch(
        reachableUrl,
      );

      expect(browserResponse.status).toBe(200);

      const browserDownloaded = Buffer.from(
        await browserResponse.arrayBuffer(),
      );

      expect(
        browserDownloaded.equals(buffer),
      ).toBe(true);

    } finally {
      // 8. Limpiar solamente el archivo de prueba.

      await service.remove(scope);

      const { data, error } =
        await client.storage
          .from(DELIVERY_STORAGE_BUCKET)
          .list(parentPath, {
            search: scope.attachmentId,
          });

      expect(error).toBeNull();

      expect(
        data?.some(
          (object) =>
            object.name === scope.attachmentId,
        ),
      ).toBe(false);
    }
  });
});

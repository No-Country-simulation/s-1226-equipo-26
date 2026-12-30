import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import {
  BadRequestException,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';

import type { SupabaseClient } from '@supabase/supabase-js';

import {
  DeliveryStorageService,
  DELIVERY_FILE_MAX_BYTES,
  type DeliveryUpload,
} from './delivery-storage.service.js';

describe('DeliveryStorageService', () => {
  const scope = {
    orgId: 'ed1f1000-0000-4000-8000-000000000001',
    buildingId: 'ed1f1000-0000-4000-8000-000000000010',
    deliveryId: 'ed1f1000-0000-4000-8000-000000000020',
    attachmentId: 'ed1f1000-0000-4000-8000-000000000030',
  };

  const storagePath = [
    scope.orgId,
    scope.buildingId,
    scope.deliveryId,
    scope.attachmentId,
  ].join('/');

  function createFile(): DeliveryUpload {
    const buffer = Buffer.from([
      0x89,
      0x50,
      0x4e,
      0x47,
      0x0d,
      0x0a,
      0x1a,
      0x0a,
    ]);

    return {
      buffer,
      originalname: 'entrega.png',
      mimetype: 'image/png',
      size: buffer.length,
    };
  }

  function setup() {
    const upload = vi.fn().mockResolvedValue({
      data: {
        path: storagePath,
      },
      error: null,
    });

    const createSignedUrl =
      vi.fn().mockResolvedValue({
        data: {
          signedUrl: 'https://storage.example.test/signed',
        },
        error: null,
      });

    const remove = vi.fn().mockResolvedValue({
      data: [],
      error: null,
    });

    const from = vi.fn().mockReturnValue({
      upload,
      createSignedUrl,
      remove,
    });

    const client = {
      storage: {
        from,
      },
    } as unknown as SupabaseClient;

    return {
      service: new DeliveryStorageService(client),
      from,
      upload,
      createSignedUrl,
      remove,
    };
  }

  it('sube la imagen al bucket privado sin sobrescribir', async () => {
    const { service, from, upload } = setup();

    const file = createFile();

    const result = await service.upload(
      scope,
      file,
    );

    expect(from).toHaveBeenCalledWith(
      'deliveries',
    );

    expect(upload).toHaveBeenCalledWith(
      storagePath,
      file.buffer,
      {
        contentType: 'image/png',
        upsert: false,
      },
    );

    expect(result).toEqual({
      bucket: 'deliveries',
      storagePath,
      fileName: 'entrega.png',
      mimeType: 'image/png',
      sizeBytes: file.buffer.length,
    });
  });

  it('rechaza identificadores con rutas arbitrarias', async () => {
    const { service, from } = setup();

    await expect(
      service.upload(
        {
          ...scope,
          attachmentId: '../otro-edificio',
        },
        createFile(),
      ),
    ).rejects.toBeInstanceOf(
      BadRequestException,
    );

    expect(from).not.toHaveBeenCalled();
  });

  it.each([
    '../foto.png',
    'carpeta\\foto.png',
    '',
    ' ',
    '..',
    'a'.repeat(256),
  ])(
    'rechaza nombres invalidos: %s',
    async (originalname) => {
      const { service, from } = setup();

      await expect(
        service.upload(scope, {
          ...createFile(),
          originalname,
        }),
      ).rejects.toBeInstanceOf(
        BadRequestException,
      );

      expect(from).not.toHaveBeenCalled();
    },
  );

  it('rechaza imagenes vacias', async () => {
    const { service, from } = setup();

    await expect(
      service.upload(scope, {
        ...createFile(),
        buffer: Buffer.alloc(0),
        size: 0,
      }),
    ).rejects.toBeInstanceOf(
      BadRequestException,
    );

    expect(from).not.toHaveBeenCalled();
  });

  it('rechaza archivos mayores a 5 MiB', async () => {
    const { service, from } = setup();

    const buffer = Buffer.alloc(
      DELIVERY_FILE_MAX_BYTES + 1,
    );

    await expect(
      service.upload(scope, {
        ...createFile(),
        buffer,
        size: buffer.length,
      }),
    ).rejects.toBeInstanceOf(
      PayloadTooLargeException,
    );

    expect(from).not.toHaveBeenCalled();
  });

  it('rechaza tamanos inconsistentes', async () => {
    const { service, from } = setup();

    await expect(
      service.upload(scope, {
        ...createFile(),
        size: 999,
      }),
    ).rejects.toBeInstanceOf(
      BadRequestException,
    );

    expect(from).not.toHaveBeenCalled();
  });

  it('rechaza formatos no permitidos', async () => {
    const { service, from } = setup();

    await expect(
      service.upload(scope, {
        ...createFile(),
        mimetype: 'application/pdf',
      }),
    ).rejects.toBeInstanceOf(
      BadRequestException,
    );

    expect(from).not.toHaveBeenCalled();
  });

  it('rechaza contenido que no coincide con el MIME', async () => {
    const { service, from } = setup();

    const buffer = Buffer.from(
      'No es una imagen PNG',
    );

    await expect(
      service.upload(scope, {
        ...createFile(),
        buffer,
        size: buffer.length,
      }),
    ).rejects.toBeInstanceOf(
      BadRequestException,
    );

    expect(from).not.toHaveBeenCalled();
  });

  it('acepta cabecera JPEG valida', async () => {
    const { service } = setup();

    const buffer = Buffer.from([
      0xff,
      0xd8,
      0xff,
    ]);

    const result = await service.upload(scope, {
      buffer,
      originalname: 'foto.jpg',
      mimetype: 'image/jpeg',
      size: buffer.length,
    });

    expect(result.mimeType).toBe('image/jpeg');
  });

  it('acepta cabecera WEBP valida', async () => {
    const { service } = setup();

    const buffer = Buffer.from(
      'RIFF0000WEBP',
    );

    const result = await service.upload(scope, {
      buffer,
      originalname: 'foto.webp',
      mimetype: 'image/webp',
      size: buffer.length,
    });

    expect(result.mimeType).toBe('image/webp');
  });

  it('devuelve 503 cuando falla la carga', async () => {
    const { service, upload } = setup();

    upload.mockResolvedValue({
      data: null,
      error: new Error('Storage failure'),
    });

    await expect(
      service.upload(scope, createFile()),
    ).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('devuelve 503 cuando falla la conexion', async () => {
    const { service, upload } = setup();

    upload.mockRejectedValue(
      new Error('Network failure'),
    );

    await expect(
      service.upload(scope, createFile()),
    ).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('genera una URL firmada de 60 segundos', async () => {
    const {
      service,
      createSignedUrl,
    } = setup();

    const result = await service.getSignedUrl(
      scope,
      {
        bucket: 'deliveries',
        storagePath,
      },
    );

    expect(createSignedUrl).toHaveBeenCalledWith(
      storagePath,
      60,
    );

    expect(result).toBe(
      'https://storage.example.test/signed',
    );
  });

  it('rechaza adjuntos de otro bucket', async () => {
    const { service, from } = setup();

    await expect(
      service.getSignedUrl(scope, {
        bucket: 'otro-bucket',
        storagePath,
      }),
    ).rejects.toBeInstanceOf(
      NotFoundException,
    );

    expect(from).not.toHaveBeenCalled();
  });

  it('rechaza adjuntos con otra ruta', async () => {
    const { service, from } = setup();

    await expect(
      service.getSignedUrl(scope, {
        bucket: 'deliveries',
        storagePath: 'otra-organizacion/archivo',
      }),
    ).rejects.toBeInstanceOf(
      NotFoundException,
    );

    expect(from).not.toHaveBeenCalled();
  });

  it('devuelve 503 si falla la URL firmada', async () => {
    const {
      service,
      createSignedUrl,
    } = setup();

    createSignedUrl.mockResolvedValue({
      data: null,
      error: new Error('Storage failure'),
    });

    await expect(
      service.getSignedUrl(scope, {
        bucket: 'deliveries',
        storagePath,
      }),
    ).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('elimina solamente el archivo indicado', async () => {
    const { service, remove } = setup();

    await service.remove(scope);

    expect(remove).toHaveBeenCalledWith([
      storagePath,
    ]);
  });

  it('informa errores de eliminacion', async () => {
    const { service, remove } = setup();

    remove.mockResolvedValue({
      data: null,
      error: new Error('Storage failure'),
    });

    await expect(
      service.remove(scope),
    ).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});

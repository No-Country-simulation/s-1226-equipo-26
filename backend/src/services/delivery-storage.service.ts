import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';

import type { SupabaseClient } from '@supabase/supabase-js';

import {
  SUPABASE_CLIENT,
} from '../config/supabase.provider.js';

import {
  resolveDeliveryBrowserUrl,
} from '../config/delivery-storage-url.config.js';

export const DELIVERY_STORAGE_BUCKET = 'deliveries';

export const DELIVERY_FILE_MAX_BYTES = 5 * 1024 * 1024;

export const DELIVERY_SIGNED_URL_SECONDS = 60;

export interface DeliveryStorageScope {
  orgId: string;
  buildingId: string;
  deliveryId: string;
  attachmentId: string;
}

export interface DeliveryUpload {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
}

export interface DeliveryStoredFile {
  bucket: string;
  storagePath: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class DeliveryStorageService {
  constructor(
    @Inject(SUPABASE_CLIENT)
    private readonly supabase: SupabaseClient,
  ) {}

  private buildPath(
    scope: DeliveryStorageScope,
  ): string {
    const parts = [
      scope.orgId,
      scope.buildingId,
      scope.deliveryId,
      scope.attachmentId,
    ];

    if (
      parts.some((part) => !UUID_PATTERN.test(part))
    ) {
      throw new BadRequestException(
        'Identificadores de almacenamiento invalidos',
      );
    }

    return parts
      .map((part) => part.toLowerCase())
      .join('/');
  }

  private matchesImageType(
    buffer: Buffer,
    mimeType: string,
  ): boolean {
    switch (mimeType) {
      case 'image/jpeg':
        return (
          buffer.length >= 3 &&
          buffer[0] === 0xff &&
          buffer[1] === 0xd8 &&
          buffer[2] === 0xff
        );

      case 'image/png':
        return buffer.subarray(0, 8).equals(
          Buffer.from([
            0x89,
            0x50,
            0x4e,
            0x47,
            0x0d,
            0x0a,
            0x1a,
            0x0a,
          ]),
        );

      case 'image/webp':
        return (
          buffer.length >= 12 &&
          buffer.toString('ascii', 0, 4) === 'RIFF' &&
          buffer.toString('ascii', 8, 12) === 'WEBP'
        );

      default:
        return false;
    }
  }

  private validateFile(
    file: DeliveryUpload | undefined,
  ): string {
    if (
      !file ||
      !Buffer.isBuffer(file.buffer) ||
      file.buffer.length === 0
    ) {
      throw new BadRequestException(
        'Debe proporcionar una imagen',
      );
    }

    if (file.buffer.length > DELIVERY_FILE_MAX_BYTES) {
      throw new PayloadTooLargeException(
        'La imagen supera el limite de 5 MiB',
      );
    }

    if (file.size !== file.buffer.length) {
      throw new BadRequestException(
        'Tamano de archivo invalido',
      );
    }

    const fileName = file.originalname.trim();

    const hasControlCharacters = Array.from(
      fileName,
    ).some((character) => {
      const code = character.charCodeAt(0);

      return code < 32 || code === 127;
    });

    if (
      fileName.length === 0 ||
      fileName.length > 255 ||
      fileName === '.' ||
      fileName === '..' ||
      fileName.includes('/') ||
      fileName.includes('\\') ||
      hasControlCharacters
    ) {
      throw new BadRequestException(
        'Nombre de archivo invalido',
      );
    }

    if (
      !this.matchesImageType(
        file.buffer,
        file.mimetype,
      )
    ) {
      throw new BadRequestException(
        'Formato o contenido de imagen invalido',
      );
    }

    return fileName;
  }

  private storageUnavailable():
    ServiceUnavailableException {
    return new ServiceUnavailableException({
      code: 'DELIVERY_STORAGE_UNAVAILABLE',
      message:
        'El almacenamiento de entregas no esta disponible',
    });
  }

  // El servicio que invoca este metodo debe haber
  // autorizado previamente la operacion.

  async upload(
    scope: DeliveryStorageScope,
    file: DeliveryUpload,
  ): Promise<DeliveryStoredFile> {
    const storagePath = this.buildPath(scope);

    const fileName = this.validateFile(file);

    try {
      const { data, error } =
        await this.supabase.storage
          .from(DELIVERY_STORAGE_BUCKET)
          .upload(storagePath, file.buffer, {
            contentType: file.mimetype,
            upsert: false,
          });

      if (
        error ||
        !data ||
        data.path !== storagePath
      ) {
        throw this.storageUnavailable();
      }
    } catch {
      throw this.storageUnavailable();
    }

    return {
      bucket: DELIVERY_STORAGE_BUCKET,
      storagePath,
      fileName,
      mimeType: file.mimetype,
      sizeBytes: file.buffer.length,
    };
  }

  // Solo utilizar con adjuntos recuperados mediante
  // una consulta previamente autorizada por RLS.

  async getSignedUrl(
    scope: DeliveryStorageScope,
    metadata: {
      bucket: string;
      storagePath: string;
    },
  ): Promise<string> {
    const expectedPath = this.buildPath(scope);

    if (
      metadata.bucket !== DELIVERY_STORAGE_BUCKET ||
      metadata.storagePath !== expectedPath
    ) {
      throw new NotFoundException(
        'Adjunto no disponible',
      );
    }

    try {
      const { data, error } =
        await this.supabase.storage
          .from(DELIVERY_STORAGE_BUCKET)
          .createSignedUrl(
            expectedPath,
            DELIVERY_SIGNED_URL_SECONDS,
          );

      if (error || !data?.signedUrl) {
        throw this.storageUnavailable();
      }

      return data.signedUrl;
    } catch {
      throw this.storageUnavailable();
    }
  }

  async getBrowserSignedUrl(
    scope: DeliveryStorageScope,
    metadata: {
      bucket: string;
      storagePath: string;
    },
  ): Promise<string> {
    const signedUrl = await this.getSignedUrl(
      scope,
      metadata,
    );

    return resolveDeliveryBrowserUrl(
      signedUrl,
      this.buildPath(scope),
    );
  }

  // Operacion interna de compensacion.
  // No se expone como endpoint de borrado.

  async remove(
    scope: DeliveryStorageScope,
  ): Promise<void> {
    const storagePath = this.buildPath(scope);

    try {
      const { error } =
        await this.supabase.storage
          .from(DELIVERY_STORAGE_BUCKET)
          .remove([storagePath]);

      if (error) {
        throw this.storageUnavailable();
      }
    } catch {
      throw this.storageUnavailable();
    }
  }
}

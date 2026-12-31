import {
  ServiceUnavailableException,
} from '@nestjs/common';

function parseOrigin(
  value: string | undefined,
): URL {
  const url = new URL(value ?? '');

  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      'Origen de Supabase invalido',
    );
  }

  return url;
}

export function resolveDeliveryBrowserUrl(
  signedUrl: string,
  storagePath: string,
  source: NodeJS.ProcessEnv = process.env,
): string {
  try {
    const internal = parseOrigin(
      source.SUPABASE_URL,
    );

    const external = parseOrigin(
      source.SUPABASE_PUBLIC_URL?.trim() ||
        internal.origin,
    );

    const localHosts = [
      'localhost',
      '127.0.0.1',
      '[::1]',
    ];

    if (
      external.protocol !== 'https:' &&
      !localHosts.includes(external.hostname)
    ) {
      throw new Error(
        'La URL publica debe utilizar HTTPS',
      );
    }

    const signed = new URL(signedUrl);

    const expectedPath =
      `/storage/v1/object/sign/deliveries/${storagePath}`;

    if (
      signed.origin !== internal.origin ||
      signed.username ||
      signed.password ||
      signed.hash ||
      signed.pathname !== expectedPath ||
      !signed.searchParams.get('token') ||
      signed.searchParams.getAll('token').length !== 1
    ) {
      throw new Error(
        'URL firmada invalida',
      );
    }

    return (
      external.origin +
      signed.pathname +
      signed.search
    );
  } catch {
    throw new ServiceUnavailableException({
      code: 'DELIVERY_STORAGE_UNAVAILABLE',
      message:
        'No se pudo generar una URL de almacenamiento accesible',
    });
  }
}

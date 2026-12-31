import {
  ServiceUnavailableException,
} from '@nestjs/common';

import {
  describe,
  expect,
  it,
} from 'vitest';

import {
  resolveDeliveryBrowserUrl,
} from './delivery-storage-url.config.js';

const STORAGE_PATH = [
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333',
  '44444444-4444-4444-8444-444444444444',
].join('/');

const SIGNED_PATH =
  `/storage/v1/object/sign/deliveries/${STORAGE_PATH}`;

const INTERNAL_ORIGIN =
  'http://host.docker.internal:54321';

const PUBLIC_ORIGIN =
  'http://127.0.0.1:54321';

const SIGNED_URL =
  `${INTERNAL_ORIGIN}${SIGNED_PATH}?token=test-only`;

const ENV: NodeJS.ProcessEnv = {
  SUPABASE_URL: INTERNAL_ORIGIN,
  SUPABASE_PUBLIC_URL: PUBLIC_ORIGIN,
};

describe('resolveDeliveryBrowserUrl', () => {

  it('transforma el origen interno en el origen publico', () => {
    expect(
      resolveDeliveryBrowserUrl(
        SIGNED_URL,
        STORAGE_PATH,
        ENV,
      ),
    ).toBe(
      `${PUBLIC_ORIGIN}${SIGNED_PATH}?token=test-only`,
    );
  });

  it('conserva la ruta y el token firmado', () => {
    const url = new URL(
      resolveDeliveryBrowserUrl(
        SIGNED_URL,
        STORAGE_PATH,
        ENV,
      ),
    );

    expect(url.pathname).toBe(SIGNED_PATH);

    expect(
      url.searchParams.get('token'),
    ).toBe('test-only');
  });

  it('permite un origen publico HTTPS', () => {
    expect(
      resolveDeliveryBrowserUrl(
        SIGNED_URL,
        STORAGE_PATH,
        {
          ...ENV,
          SUPABASE_PUBLIC_URL:
            'https://storage.example.com',
        },
      ),
    ).toBe(
      `https://storage.example.com${SIGNED_PATH}?token=test-only`,
    );
  });

  it('utiliza el origen HTTPS interno si no existe uno publico', () => {
    const origin = 'https://storage.example.com';

    const signedUrl =
      `${origin}${SIGNED_PATH}?token=test-only`;

    expect(
      resolveDeliveryBrowserUrl(
        signedUrl,
        STORAGE_PATH,
        {
          SUPABASE_URL: origin,
        },
      ),
    ).toBe(signedUrl);
  });

  it('rechaza una URL de origen desconocido', () => {
    expect(() =>
      resolveDeliveryBrowserUrl(
        `https://external.example.com${SIGNED_PATH}?token=test-only`,
        STORAGE_PATH,
        ENV,
      ),
    ).toThrow(ServiceUnavailableException);
  });

  it('rechaza una ruta de almacenamiento diferente', () => {
    expect(() =>
      resolveDeliveryBrowserUrl(
        `${INTERNAL_ORIGIN}/storage/v1/object/sign/other/file?token=test-only`,
        STORAGE_PATH,
        ENV,
      ),
    ).toThrow(ServiceUnavailableException);
  });

  it('rechaza URLs sin token', () => {
    expect(() =>
      resolveDeliveryBrowserUrl(
        `${INTERNAL_ORIGIN}${SIGNED_PATH}`,
        STORAGE_PATH,
        ENV,
      ),
    ).toThrow(ServiceUnavailableException);
  });

  it('rechaza URLs con tokens duplicados', () => {
    expect(() =>
      resolveDeliveryBrowserUrl(
        `${SIGNED_URL}&token=another-token`,
        STORAGE_PATH,
        ENV,
      ),
    ).toThrow(ServiceUnavailableException);
  });

  it('rechaza HTTP publico fuera de localhost', () => {
    expect(() =>
      resolveDeliveryBrowserUrl(
        SIGNED_URL,
        STORAGE_PATH,
        {
          ...ENV,
          SUPABASE_PUBLIC_URL:
            'http://storage.example.com',
        },
      ),
    ).toThrow(ServiceUnavailableException);
  });

  it.each([
    'https://user:password@storage.example.com',
    'https://storage.example.com/custom-path',
    'https://storage.example.com?query=value',
    'ftp://storage.example.com',
    'invalid-url',
  ])('rechaza un origen publico invalido: %s', (origin) => {
    expect(() =>
      resolveDeliveryBrowserUrl(
        SIGNED_URL,
        STORAGE_PATH,
        {
          ...ENV,
          SUPABASE_PUBLIC_URL: origin,
        },
      ),
    ).toThrow(ServiceUnavailableException);
  });

});

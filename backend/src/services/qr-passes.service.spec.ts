import { Buffer } from 'node:buffer';

import { ConflictException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import {
  deriveQrPassMaterial,
  MAX_EMIT_ATTEMPTS,
  NodeQrPassEntropy,
  QrPassEmissionConflictException,
} from './qr-passes.service.js';

// T-11: ejercita la fuente REAL de producción (NodeQrPassEntropy), no
// SequenceEntropy ni un mock. Los vectores de derivación son literales
// independientes, verificados con node:crypto y openssl; no se calculan con
// la función bajo test. El wiring real de providers está en
// qr-passes.wiring.spec.ts.
describe('NodeQrPassEntropy · fuente real de entropía QR', () => {
  it('newNonce genera dos nonces distintos, cada uno de 16 bytes en base64url canónico sin padding', () => {
    const entropy = new NodeQrPassEntropy();

    const first = entropy.newNonce();
    const second = entropy.newNonce();

    expect(second).not.toBe(first);
    for (const nonce of [first, second]) {
      expect(nonce).toMatch(/^[A-Za-z0-9_-]{22}$/);
      expect(nonce).not.toContain('=');
      const bytes = Buffer.from(nonce, 'base64url');
      expect(bytes).toHaveLength(16);
      expect(bytes.toString('base64url')).toBe(nonce);
    }
  });

  it('newPassId genera dos UUIDs v4 minúsculos canónicos distintos', () => {
    const entropy = new NodeQrPassEntropy();

    const first = entropy.newPassId();
    const second = entropy.newPassId();

    const uuidV4 =
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    expect(second).not.toBe(first);
    expect(first).toMatch(uuidV4);
    expect(second).toMatch(uuidV4);
  });

  it('deriva token, código y hashes deterministas con los literales del contrato', () => {
    const material = deriveQrPassMaterial(
      't11-test-only-secret-no-productivo-0123456789',
      '0e1a2b3c-0000-4000-8000-000000000001',
      'AQIDBAUGBwgJCgsMDQ4PEA',
    );

    expect(material).toEqual({
      qrToken:
        'v1.0e1a2b3c-0000-4000-8000-000000000001.AQIDBAUGBwgJCgsMDQ4PEA.' +
        'UO9MH0nUQmJRUAZPQ9mMt15CzZUEPeNgD_njpQamYdE',
      manualCode: '012867',
      tokenHash:
        'a18c0d122b4c7e8ddc02a0691d78adf48e109897f53bf3d53ddf09d3c8091e91',
      manualCodeHash:
        '766c2ae2a37189a698b670f4e9081ad9078e23e4422440ef0b4f2beacb68b064',
    });
  });

  it('fija cinco intentos y el conflicto 409 con código estable', () => {
    expect(MAX_EMIT_ATTEMPTS).toBe(5);

    const error = new QrPassEmissionConflictException();
    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getStatus()).toBe(409);
    expect(error.code).toBe('QR_PASS_EMISSION_EXHAUSTED');
  });
});

import { Test } from '@nestjs/testing';

import { qrPassProviders } from './qr-passes.provider.js';
import {
  NodeQrPassEntropy,
  QR_PASS_ENTROPY,
  QR_SECRET,
  QrPassService,
} from './qr-passes.service.js';

const TEST_QR_SECRET = 'test-only-qr-secret-0123456789abcdef';

describe('QrPassService · wiring de producción', () => {
  const envOriginal = process.env;

  beforeEach(() => {
    process.env = {
      ...envOriginal,
      DATABASE_URL:
        'postgresql://ediflow_app:test@127.0.0.1:54322/postgres',
      SUPABASE_URL: 'http://127.0.0.1:54321',
      SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
      QR_SECRET: TEST_QR_SECRET,
    };
  });

  afterEach(() => {
    process.env = envOriginal;
  });

  it('resuelve QrPassService con NodeQrPassEntropy y QR_SECRET mediante qrPassProviders', async () => {
    // AppModule reutiliza esta misma lista; no se instancia Prisma/Supabase.
    const moduleRef = await Test.createTestingModule({
      providers: qrPassProviders,
    }).compile();

    try {
      const service = moduleRef.get(QrPassService);
      const entropy = moduleRef.get(QR_PASS_ENTROPY);
      const secret = moduleRef.get(QR_SECRET);

      expect(service).toBeInstanceOf(QrPassService);
      expect(entropy).toBeInstanceOf(NodeQrPassEntropy);
      expect(Reflect.get(service, 'entropy') === entropy).toBe(true);
      expect(secret === TEST_QR_SECRET).toBe(true);
      expect(Reflect.get(service, 'qrSecret') === secret).toBe(true);
    } finally {
      await moduleRef.close();
    }
  });
});

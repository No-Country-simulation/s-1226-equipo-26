import type { Provider } from '@nestjs/common';

import { loadEnv } from '../config/env.js';

import { AuditService } from './audit.service.js';
import {
  NodeQrPassEntropy,
  QR_PASS_ENTROPY,
  QR_SECRET,
  QrPassService,
} from './qr-passes.service.js';

// Lista compartida con AppModule: el wiring se prueba sin levantar Prisma ni
// Supabase. El secreto se lee una sola vez mediante la validación central.
export const qrPassProviders: Provider[] = [
  AuditService,
  {
    provide: QR_PASS_ENTROPY,
    useClass: NodeQrPassEntropy,
  },
  {
    provide: QR_SECRET,
    useFactory: () => loadEnv().qrSecret,
  },
  QrPassService,
];

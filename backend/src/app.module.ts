
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';

import {
  supabaseProvider,
} from './config/supabase.provider.js';

import {
  HealthController,
} from './controllers/health.controller.js';

import {
  AuthController,
} from './controllers/auth.controller.js';

import {
  HealthService,
} from './services/health.service.js';

import {
  PrismaService,
} from './services/prisma.service.js';

import {
  AuditService,
} from './services/audit.service.js';

import {
  AuthService,
} from './services/auth.service.js';

import {
  SessionService,
} from './services/session.service.js';

import {
  AuthGuard,
} from './guards/auth.guard.js';

import {
  RolesGuard,
} from './guards/roles.guard.js';

import {
  RlsContextService,
} from './services/rls-context.service.js';

import {
  RlsIdentityService,
} from './services/rls-identity.service.js';

@Module({
  controllers: [
    HealthController,
    AuthController,
  ],

  providers: [
    PrismaService,
    supabaseProvider,
    HealthService,
    AuditService,
    AuthService,
    SessionService,
    RlsContextService,
    RlsIdentityService,

    {
      provide: APP_GUARD,
      useClass: AuthGuard,
    },

    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
  ],
})
export class AppModule {}

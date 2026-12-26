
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
  VisitsController,
} from './controllers/visits.controller.js';

import {
  SpacesController,
} from './controllers/spaces.controller.js';

import {
  ReservationsController,
} from './controllers/reservations.controller.js';

import {
  AccessEventsController,
} from './controllers/access-events.controller.js';

import {
  PorteriaController,
} from './controllers/porteria.controller.js';

import {
  HealthService,
} from './services/health.service.js';

import {
  PrismaService,
} from './services/prisma.service.js';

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

import {
  VisitsService,
} from './services/visits.service.js';

import {
  qrPassProviders,
} from './services/qr-passes.provider.js';

import {
  ReservationsService,
} from './services/reservations.service.js';

import {
  AccessEventsService,
} from './services/access-events.service.js';

import {
  PorteriaService,
} from './services/porteria.service.js';

@Module({
  controllers: [
    HealthController,
    AuthController,
    VisitsController,
    SpacesController,
    ReservationsController,
    AccessEventsController,
    PorteriaController,
  ],

  providers: [
    PrismaService,
    supabaseProvider,
    HealthService,
    ...qrPassProviders,
    AuthService,
    SessionService,
    RlsContextService,
    RlsIdentityService,
    VisitsService,
    ReservationsService,
    AccessEventsService,
    PorteriaService,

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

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

import {
  BuildingsController,
} from './controllers/buildings.controller.js';

import {
  BuildingsService,
} from './services/buildings.service.js';

import {
  UnitsController,
} from './controllers/units.controller.js';

import {
  UnitsService,
} from './services/units.service.js';

import {
  PeopleController,
} from './controllers/people.controller.js';

import {
  PeopleService,
} from './services/people.service.js';

import {
  MembershipsController,
} from './controllers/memberships.controller.js';

import {
  MembershipsService,
} from './services/memberships.service.js';

import {
  StaffController,
} from './controllers/staff.controller.js';

import {
  StaffService,
} from './services/staff.service.js';

import {
  SpacesController,
} from './controllers/spaces.controller.js';

import {
  ReservationsController,
} from './controllers/reservations.controller.js';

import {
  ReservationsService,
} from './services/reservations.service.js';

import {
  DeliveriesController,
} from './controllers/deliveries.controller.js';

import {
  DeliveriesService,
} from './services/deliveries.service.js';

import {
  DeliveryOperationalAuditService,
} from './services/delivery-operational-audit.service.js';

import {
  DeliveryStorageService,
} from './services/delivery-storage.service.js';

@Module({
  controllers: [
    HealthController,
    AuthController,
    BuildingsController,
    UnitsController,
    PeopleController,
    MembershipsController,
    StaffController,
    SpacesController,
    ReservationsController,
    DeliveriesController,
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
    BuildingsService,
    UnitsService,
    PeopleService,
    MembershipsService,
    StaffService,
    ReservationsService,
    DeliveriesService,
    DeliveryOperationalAuditService,
    DeliveryStorageService,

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

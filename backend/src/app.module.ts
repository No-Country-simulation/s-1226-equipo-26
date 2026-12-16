import { Module } from '@nestjs/common';
import { supabaseProvider } from './config/supabase.provider.js';
import { HealthController } from './controllers/health.controller.js';
import { HealthService } from './services/health.service.js';
import { PrismaService } from './services/prisma.service.js';
import { AuditService } from './services/audit.service.js';

// Estructura MVC por capas: cada controller nuevo se registra en `controllers`
// y cada service en `providers`.
@Module({
  controllers: [HealthController],
  providers: [PrismaService, supabaseProvider, HealthService, AuditService,],
})
export class AppModule {}

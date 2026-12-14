import { Module } from '@nestjs/common';
import { PrismaModule } from './prisma/prisma.module.js';
import { SupabaseModule } from './supabase/supabase.module.js';
import { HealthModule } from './health/health.module.js';

@Module({
  imports: [PrismaModule, SupabaseModule, HealthModule],
})
export class AppModule {}

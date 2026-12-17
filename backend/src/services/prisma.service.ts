
import {
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';

import { PrismaPg } from '@prisma/adapter-pg';

import {
  PrismaClient,
} from '../generated/prisma/client.js';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor() {
    super({
      adapter: new PrismaPg({
        connectionString: process.env.DATABASE_URL,
      }),
    });
  }

  async onModuleInit() {
    await this.$connect();

    try {
      const rows = await this.$queryRaw<
        { restricted: boolean }[]
      >`
        SELECT (
          current_user = 'ediflow_app'

          AND session_user = 'ediflow_app'

          AND row_security_active(
            'public.accounts'::regclass
          )

          AND row_security_active(
            'public.buildings'::regclass
          )

          AND row_security_active(
            'public.units'::regclass
          )

          AND row_security_active(
            'public.events'::regclass
          )

          AND EXISTS (
            SELECT 1
            FROM pg_catalog.pg_roles r
            WHERE r.rolname = current_user
              AND NOT r.rolsuper
              AND NOT r.rolbypassrls
              AND NOT r.rolcreaterole
              AND NOT r.rolcreatedb
          )
        ) AS restricted
      `;

      if (rows[0]?.restricted !== true) {
        throw new Error(
          'La API requiere una conexión restringida mediante ediflow_app',
        );
      }
    } catch (error) {
      await this.$disconnect();
      throw error;
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}

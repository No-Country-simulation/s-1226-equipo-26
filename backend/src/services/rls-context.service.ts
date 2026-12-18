
import {
  Inject,
  Injectable,
} from '@nestjs/common';

import type {
  Prisma,
} from '../generated/prisma/client.js';

import type {
  AuthenticatedUser,
} from '../models/auth-user.model.js';

import {
  PrismaService,
} from './prisma.service.js';

type RlsIdentity = Pick<
  AuthenticatedUser,
  'authUserId' | 'orgId' | 'roles'
>;

@Injectable()
export class RlsContextService {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: Pick<
      PrismaService,
      '$transaction'
    >,
  ) {}

  async run<T>(
    identity: RlsIdentity,
    operation: (
      tx: Prisma.TransactionClient,
    ) => Promise<T>,
  ): Promise<T> {
    // Este contexto solo puede construirse
    // desde una identidad verificada por el backend.

    const claims = JSON.stringify({
      sub: identity.authUserId,
      role: 'authenticated',
      org_id: identity.orgId,
      app_roles: identity.roles,
    });

    return this.prisma.$transaction(
      async (tx) => {
        // Establecer el contexto exclusivamente
        // para esta transaccion.

        await tx.$queryRaw`
          SELECT pg_catalog.set_config(
            'request.jwt.claims',
            ${claims},
            true
          )
        `;

        // Ejecutar la operacion utilizando
        // la misma conexion y transaccion.

        return operation(tx);
      },
    );
  }
}


import {
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

import type { Prisma } from '../generated/prisma/client.js';

import {
  isAppRole,
  type AuthenticatedUser,
} from '../models/auth-user.model.js';

import { RlsContextService } from './rls-context.service.js';

type VerifiedIdentity = Pick<
  AuthenticatedUser,
  'authUserId' | 'orgId' | 'roles'
>;

type AccountRow = {
  account_id: string;
  person_id: string;
  org_id: string;
  app_roles: string[];
};

type ResolvedSession = {
  user: AuthenticatedUser;
  buildingIds: string[];
};

@Injectable()
export class RlsIdentityService {
  constructor(
    private readonly rls: RlsContextService,
  ) {}

  // ==========================================
  // VALIDAR LA CONEXION RESTRINGIDA
  // ==========================================

  private async assertRestrictedConnection(
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const rows = await tx.$queryRaw<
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
      ) AS restricted
    `;

    if (rows[0]?.restricted !== true) {
      throw new ServiceUnavailableException(
        'La conexión de identidad no utiliza RLS',
      );
    }
  }

  // ==========================================
  // RESOLVER IDENTIDAD ACTUAL
  // ==========================================

  private async readIdentity(
    tx: Prisma.TransactionClient,
    identity: VerifiedIdentity,
  ): Promise<AuthenticatedUser | null> {
    await this.assertRestrictedConnection(tx);

    const rows = await tx.$queryRaw<AccountRow[]>`
      SELECT
        account_id,
        person_id,
        org_id,
        app_roles
      FROM ediflow_private.current_account()
    `;

    const account = rows[0];

    if (
      rows.length !== 1 ||
      !account ||
      account.org_id !== identity.orgId
    ) {
      return null;
    }

    const roles = account.app_roles
      .filter(isAppRole)
      .filter((role) => identity.roles.includes(role));

    if (roles.length === 0) {
      return null;
    }

    return {
      authUserId: identity.authUserId,
      accountId: account.account_id,
      personId: account.person_id,
      orgId: account.org_id,
      roles,
    };
  }

  // ==========================================
  // IDENTIDAD PARA AUTHSERVICE
  // ==========================================

  async resolveAccount(
    identity: VerifiedIdentity,
  ): Promise<AuthenticatedUser | null> {
    return this.rls.run(
      identity,
      (tx) => this.readIdentity(tx, identity),
    );
  }

  // ==========================================
  // IDENTIDAD Y EDIFICIOS PARA LA SESION
  // ==========================================

  async resolveSession(
    identity: VerifiedIdentity,
  ): Promise<ResolvedSession | null> {
    return this.rls.run(identity, async (tx) => {
      const user = await this.readIdentity(
        tx,
        identity,
      );

      if (!user) {
        return null;
      }

      const buildings = await tx.building.findMany({
        where: {
          orgId: user.orgId,
          isActive: true,
        },
        select: {
          id: true,
        },
        orderBy: {
          id: 'asc',
        },
      });

      return {
        user,
        buildingIds: buildings.map(
          (building) => building.id,
        ),
      };
    });
  }
}

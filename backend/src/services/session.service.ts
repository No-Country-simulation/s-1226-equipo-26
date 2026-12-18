
import {
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

import type {
  AuthenticatedUser,
} from '../models/auth-user.model.js';

import type {
  AuthSession,
} from '../models/auth-session.model.js';

import {
  RlsIdentityService,
} from './rls-identity.service.js';

@Injectable()
export class SessionService {
  constructor(
    private readonly identity: RlsIdentityService,
  ) {}

  async resolve(
    user: AuthenticatedUser,
    requestedBuildingId?: string,
  ): Promise<AuthSession> {
    // 1. Resolver identidad y edificios mediante RLS.

    const session =
      await this.identity.resolveSession({
        authUserId: user.authUserId,
        orgId: user.orgId,
        roles: user.roles,
      });

    // 2. Comprobar que la identidad siga vigente.

    if (
      !session ||
      session.user.accountId !== user.accountId ||
      session.user.personId !== user.personId ||
      session.user.orgId !== user.orgId ||
      session.user.authUserId !== user.authUserId
    ) {
      throw new ForbiddenException(
        'Identidad de sesión no habilitada',
      );
    }

    const { buildingIds } = session;

    // 3. Comprobar el edificio solicitado.

    if (
      requestedBuildingId !== undefined &&
      !buildingIds.includes(requestedBuildingId)
    ) {
      throw new ForbiddenException(
        'Edificio no autorizado',
      );
    }

    // 4. Seleccionar el edificio activo.

    const activeBuildingId =
      requestedBuildingId ??
      (
        buildingIds.length === 1
          ? buildingIds[0] ?? null
          : null
      );

    // 5. Construir la respuesta con los permisos
    // vigentes obtenidos desde PostgreSQL.

    return {
      accountId: session.user.accountId,
      personId: session.user.personId,
      orgId: session.user.orgId,
      appRoles: session.user.roles,
      buildingIds,
      activeBuildingId,
    };
  }
}

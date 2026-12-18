
import {
  ForbiddenException,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';

import type { SupabaseClient } from '@supabase/supabase-js';

import { SUPABASE_CLIENT } from '../config/supabase.provider.js';
import { RlsIdentityService } from './rls-identity.service.js';

import {
  isAppRole,
  type AuthenticatedUser,
} from '../models/auth-user.model.js';

function isUuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(SUPABASE_CLIENT)
    private readonly supabase: SupabaseClient,

    private readonly identity: RlsIdentityService,
  ) {}

  async authenticate(
    accessToken: string,
  ): Promise<AuthenticatedUser> {
    // 1. Comprobar que exista un token.

    if (!accessToken.trim()) {
      throw new UnauthorizedException(
        'Token de acceso requerido',
      );
    }

    // 2. Obtener el emisor esperado.

    const expectedIssuer =
      process.env.SUPABASE_JWT_ISSUER?.trim();

    if (!expectedIssuer) {
      throw new ServiceUnavailableException(
        'Configuración de autenticación incompleta',
      );
    }

    // 3. Verificar la autenticidad del JWT.

    const { data, error } =
      await this.supabase.auth.getClaims(accessToken);

    if (error) {
      if (
        error.name === 'AuthRetryableFetchError' ||
        (error.status !== undefined && error.status >= 500)
      ) {
        throw new ServiceUnavailableException(
          'Servicio de autenticación no disponible',
        );
      }

      throw new UnauthorizedException(
        'Token inválido o vencido',
      );
    }

    if (!data?.claims) {
      throw new UnauthorizedException(
        'Token inválido',
      );
    }

    const claims: Record<string, unknown> = data.claims;

    // 4. Validar los claims obligatorios.

    const validAudience =
      claims.aud === 'authenticated' ||
      (
        Array.isArray(claims.aud) &&
        claims.aud.includes('authenticated')
      );

    if (
      !isUuid(claims.sub) ||
      claims.iss !== expectedIssuer ||
      claims.role !== 'authenticated' ||
      !validAudience ||
      typeof claims.exp !== 'number' ||
      !Number.isSafeInteger(claims.exp) ||
      claims.exp <= Math.floor(Date.now() / 1000)
    ) {
      throw new UnauthorizedException(
        'Claims de autenticación inválidos',
      );
    }

    // 5. Validar los claims propios de EdiFlow.

    const orgId = claims.org_id;
    const tokenRoles = claims.app_roles;

    if (
      !isUuid(orgId) ||
      !Array.isArray(tokenRoles) ||
      tokenRoles.length === 0 ||
      !tokenRoles.every(isAppRole)
    ) {
      throw new ForbiddenException(
        'Usuario sin permisos de EdiFlow',
      );
    }

    // 6. Resolver identidad y permisos vigentes
    // mediante el contexto transaccional RLS.

    const user = await this.identity.resolveAccount({
      authUserId: claims.sub,
      orgId,
      roles: [...new Set(tokenRoles)],
    });

    // 7. Denegar cuentas o roles no habilitados.

    if (!user) {
      throw new ForbiddenException(
        'Cuenta o permisos de EdiFlow no habilitados',
      );
    }

    return user;
  }
}

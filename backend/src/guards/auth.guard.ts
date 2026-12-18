
import {
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';

import { Reflector } from '@nestjs/core';

import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';

import type {
  AuthenticatedRequest,
} from '../models/auth-user.model.js';

import { AuthService } from '../services/auth.service.js';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector)
    private readonly reflector: Reflector,

    @Inject(AuthService)
    private readonly authService: AuthService,
  ) {}

  async canActivate(
    context: ExecutionContext,
  ): Promise<boolean> {
    // 1. Comprobar si el endpoint es público.

    const isPublic =
      this.reflector.getAllAndOverride<boolean>(
        IS_PUBLIC_KEY,
        [
          context.getHandler(),
          context.getClass(),
        ],
      );

    if (isPublic) {
      return true;
    }

    // 2. Obtener la solicitud HTTP.

    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();

    // 3. Extraer el token Bearer.

    const token = this.extractToken(
      request.headers.authorization,
    );

    if (!token) {
      throw new UnauthorizedException(
        'Token Bearer requerido',
      );
    }

    // 4. Verificar el JWT y los permisos vigentes.

    const user =
      await this.authService.authenticate(token);

    // 5. Guardar la identidad verificada.

    request.user = user;

    // 6. Permitir que continúe la solicitud.

    return true;
  }

  private extractToken(
    authorization: string | undefined,
  ): string | undefined {
    if (typeof authorization !== 'string') {
      return undefined;
    }

    const match =
      /^Bearer[ \t]+([^\s,]+)$/i.exec(
        authorization,
      );

    return match?.[1];
  }
}

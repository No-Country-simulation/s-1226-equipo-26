
import {
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';

import { Reflector } from '@nestjs/core';

import {
  IS_PUBLIC_KEY,
} from '../decorators/public.decorator.js';

import {
  ROLES_KEY,
} from '../decorators/roles.decorator.js';

import type {
  AppRole,
  AuthenticatedRequest,
} from '../models/auth-user.model.js';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    @Inject(Reflector)
    private readonly reflector: Reflector,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [
      context.getHandler(),
      context.getClass(),
    ];

    // 1. Permitir endpoints publicos.

    const isPublic =
      this.reflector.getAllAndOverride<boolean>(
        IS_PUBLIC_KEY,
        targets,
      );

    if (isPublic) {
      return true;
    }

    // 2. Obtener el usuario autenticado.

    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();

    if (!request.user) {
      throw new UnauthorizedException(
        'Usuario no autenticado',
      );
    }

    // 3. Obtener los roles exigidos.

    const requiredRoles =
      this.reflector.getAllAndOverride<AppRole[]>(
        ROLES_KEY,
        targets,
      );

    // 4. Denegar endpoints sin permisos definidos.

    if (!requiredRoles?.length) {
      throw new ForbiddenException(
        'Endpoint sin permisos configurados',
      );
    }

    // 5. Comprobar los roles efectivos.

    const hasRole = requiredRoles.some(
      (role) => request.user!.roles.includes(role),
    );

    if (!hasRole) {
      throw new ForbiddenException(
        'Permisos insuficientes',
      );
    }

    return true;
  }
}

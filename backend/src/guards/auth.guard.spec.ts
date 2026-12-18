
import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import {
  ForbiddenException,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';

import type { Reflector } from '@nestjs/core';

import type {
  AuthenticatedUser,
} from '../models/auth-user.model.js';

import type {
  AuthService,
} from '../services/auth.service.js';

import { AuthGuard } from './auth.guard.js';

const authenticatedUser: AuthenticatedUser = {
  authUserId: 'auth-user-1',
  accountId: 'account-1',
  personId: 'person-1',
  orgId: 'org-1',
  roles: ['admin'],
};

function createContext(
  authorization?: string,
) {
  const request: {
    headers: {
      authorization?: string;
    };
    user?: AuthenticatedUser;
  } = {
    headers: {
      authorization,
    },
  };

  const context = {
    getHandler: () => function handler() {},
    getClass: () => class TestController {},

    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;

  return {
    context,
    request,
  };
}

describe('AuthGuard', () => {
  const getAllAndOverride = vi.fn();
  const authenticate = vi.fn();

  const reflector = {
    getAllAndOverride,
  } as unknown as Reflector;

  const authService = {
    authenticate,
  } as unknown as AuthService;

  const guard = new AuthGuard(
    reflector,
    authService,
  );

  beforeEach(() => {
    vi.resetAllMocks();

    getAllAndOverride.mockReturnValue(
      false,
    );

    authenticate.mockResolvedValue(
      authenticatedUser,
    );
  });

  it('permite acceder a un endpoint publico sin token', async () => {
    getAllAndOverride.mockReturnValue(
      true,
    );

    const { context } = createContext();

    await expect(
      guard.canActivate(context),
    ).resolves.toBe(true);

    expect(authenticate).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    '',
    'Basic example',
    'Bearer',
    'Bearer one two',
    'Bearer abc,def',
  ])(
    'rechaza una cabecera de autorizacion invalida: %s',
    async (authorization) => {
      const { context } =
        createContext(authorization);

      await expect(
        guard.canActivate(context),
      ).rejects.toBeInstanceOf(
        UnauthorizedException,
      );

      expect(authenticate).not.toHaveBeenCalled();
    },
  );

  it('verifica el token y guarda el usuario autenticado', async () => {
    const { context, request } =
      createContext('Bearer valid-token');

    await expect(
      guard.canActivate(context),
    ).resolves.toBe(true);

    expect(authenticate).toHaveBeenCalledWith(
      'valid-token',
    );

    expect(request.user).toEqual(
      authenticatedUser,
    );
  });

  it('acepta el esquema Bearer sin distinguir mayusculas', async () => {
    const { context } =
      createContext('bearer valid-token');

    await expect(
      guard.canActivate(context),
    ).resolves.toBe(true);

    expect(authenticate).toHaveBeenCalledWith(
      'valid-token',
    );
  });

  it('propaga el rechazo de un usuario sin permisos', async () => {
    authenticate.mockRejectedValue(
      new ForbiddenException(
        'Cuenta desactivada',
      ),
    );

    const { context, request } =
      createContext('Bearer valid-token');

    await expect(
      guard.canActivate(context),
    ).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    expect(request.user).toBeUndefined();
  });
});

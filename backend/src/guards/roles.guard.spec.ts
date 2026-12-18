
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

import {
  IS_PUBLIC_KEY,
} from '../decorators/public.decorator.js';

import {
  ROLES_KEY,
} from '../decorators/roles.decorator.js';

import type {
  AppRole,
  AuthenticatedUser,
} from '../models/auth-user.model.js';

import { RolesGuard } from './roles.guard.js';

function createContext(roles?: AppRole[]) {
  const user: AuthenticatedUser | undefined =
    roles === undefined
      ? undefined
      : {
          authUserId: 'auth-user-1',
          accountId: 'account-1',
          personId: 'person-1',
          orgId: 'org-1',
          roles,
        };

  return {
    getHandler: () => function handler() {},
    getClass: () => class TestController {},

    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  const getAllAndOverride = vi.fn();

  const reflector = {
    getAllAndOverride,
  } as unknown as Reflector;

  const guard = new RolesGuard(reflector);

  function configure(
    requiredRoles?: AppRole[],
    isPublic = false,
  ) {
    getAllAndOverride.mockImplementation(
      (key: string) => {
        if (key === IS_PUBLIC_KEY) {
          return isPublic;
        }

        if (key === ROLES_KEY) {
          return requiredRoles;
        }

        return undefined;
      },
    );
  }

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('permite acceder a endpoints publicos', () => {
    configure(undefined, true);

    expect(
      guard.canActivate(createContext()),
    ).toBe(true);
  });

  it('rechaza una solicitud sin usuario', () => {
    configure(['admin']);

    expect(() =>
      guard.canActivate(createContext()),
    ).toThrow(UnauthorizedException);
  });

  it('permite acceder al rol requerido', () => {
    configure(['admin']);

    expect(
      guard.canActivate(
        createContext(['admin']),
      ),
    ).toBe(true);
  });

  it('rechaza un residente en un endpoint de admin', () => {
    configure(['admin']);

    expect(() =>
      guard.canActivate(
        createContext(['resident']),
      ),
    ).toThrow(ForbiddenException);
  });

  it('permite acceder si coincide uno de varios roles', () => {
    configure(['admin', 'porter']);

    expect(
      guard.canActivate(
        createContext(['porter']),
      ),
    ).toBe(true);
  });

  it('rechaza endpoints sin roles configurados', () => {
    configure();

    expect(() =>
      guard.canActivate(
        createContext(['admin']),
      ),
    ).toThrow(ForbiddenException);
  });

  it('rechaza endpoints con una lista de roles vacia', () => {
    configure([]);

    expect(() =>
      guard.canActivate(
        createContext(['admin']),
      ),
    ).toThrow(ForbiddenException);
  });

  it('rechaza usuarios sin roles efectivos', () => {
    configure(['admin']);

    expect(() =>
      guard.canActivate(
        createContext([]),
      ),
    ).toThrow(ForbiddenException);
  });
});

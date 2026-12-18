
import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import {
  ForbiddenException,
} from '@nestjs/common';

import type {
  AuthenticatedUser,
} from '../models/auth-user.model.js';

import type {
  RlsIdentityService,
} from './rls-identity.service.js';

import {
  SessionService,
} from './session.service.js';

const admin: AuthenticatedUser = {
  authUserId: 'auth-user-1',
  accountId: 'account-1',
  personId: 'person-1',
  orgId: 'org-A',
  roles: ['admin'],
};

describe('SessionService', () => {
  const resolveSession = vi.fn();

  const identity = {
    resolveSession,
  } as unknown as RlsIdentityService;

  const service = new SessionService(identity);

  beforeEach(() => {
    vi.resetAllMocks();

    resolveSession.mockResolvedValue({
      user: admin,
      buildingIds: [
        'building-A',
        'building-B',
      ],
    });
  });

  it('devuelve los edificios autorizados mediante RLS', async () => {
    const result =
      await service.resolve(admin);

    expect(resolveSession).toHaveBeenCalledWith({
      authUserId: admin.authUserId,
      orgId: admin.orgId,
      roles: admin.roles,
    });

    expect(result).toEqual({
      accountId: admin.accountId,
      personId: admin.personId,
      orgId: admin.orgId,
      appRoles: ['admin'],
      buildingIds: [
        'building-A',
        'building-B',
      ],
      activeBuildingId: null,
    });
  });

  it('permite seleccionar un edificio autorizado', async () => {
    const result = await service.resolve(
      admin,
      'building-B',
    );

    expect(result.activeBuildingId)
      .toBe('building-B');
  });

  it('rechaza un edificio no autorizado', async () => {
    await expect(
      service.resolve(admin, 'building-C'),
    ).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('selecciona automáticamente el único edificio disponible', async () => {
    resolveSession.mockResolvedValue({
      user: admin,
      buildingIds: ['building-A'],
    });

    const result =
      await service.resolve(admin);

    expect(result.activeBuildingId)
      .toBe('building-A');
  });

  it('devuelve una sesión sin edificio cuando no hay ámbitos vigentes', async () => {
    resolveSession.mockResolvedValue({
      user: admin,
      buildingIds: [],
    });

    const result =
      await service.resolve(admin);

    expect(result.buildingIds).toEqual([]);
    expect(result.activeBuildingId).toBeNull();
  });

  it.each([
    'porter',
    'resident',
  ] as const)(
    'utiliza los ámbitos RLS del rol %s',
    async (role) => {
      const user: AuthenticatedUser = {
        ...admin,
        roles: [role],
      };

      resolveSession.mockResolvedValue({
        user,
        buildingIds: ['building-A'],
      });

      const result =
        await service.resolve(user);

      expect(resolveSession).toHaveBeenCalledWith({
        authUserId: user.authUserId,
        orgId: user.orgId,
        roles: [role],
      });

      expect(result.appRoles).toEqual([role]);

      expect(result.buildingIds).toEqual([
        'building-A',
      ]);
    },
  );

  it('devuelve los roles actuales si fueron modificados', async () => {
    const user: AuthenticatedUser = {
      ...admin,
      roles: ['admin', 'resident'],
    };

    resolveSession.mockResolvedValue({
      user: {
        ...user,
        roles: ['resident'],
      },
      buildingIds: ['building-A'],
    });

    const result =
      await service.resolve(user);

    expect(result.appRoles).toEqual([
      'resident',
    ]);
  });

  it('rechaza una identidad que dejó de estar habilitada', async () => {
    resolveSession.mockResolvedValue(null);

    await expect(
      service.resolve(admin),
    ).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('rechaza una sesión asociada a otra cuenta', async () => {
    resolveSession.mockResolvedValue({
      user: {
        ...admin,
        accountId: 'other-account',
      },
      buildingIds: ['building-A'],
    });

    await expect(
      service.resolve(admin),
    ).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});

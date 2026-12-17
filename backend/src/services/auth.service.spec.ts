
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import {
  ForbiddenException,
  UnauthorizedException,
  ServiceUnavailableException,
} from '@nestjs/common';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthenticatedUser } from '../models/auth-user.model.js';
import type { RlsIdentityService } from './rls-identity.service.js';
import { AuthService } from './auth.service.js';

const AUTH_USER_ID =
  '00000000-0000-4000-8000-000000000001';

const ORG_ID =
  '00000000-0000-4000-8000-000000000002';

const ACCOUNT_ID =
  '00000000-0000-4000-8000-000000000003';

const PERSON_ID =
  '00000000-0000-4000-8000-000000000004';

const ISSUER =
  'http://127.0.0.1:54321/auth/v1';

function validClaims() {
  return {
    sub: AUTH_USER_ID,
    iss: ISSUER,
    aud: ['authenticated'],
    role: 'authenticated',
    exp: Math.floor(Date.now() / 1000) + 3600,
    org_id: ORG_ID,
    app_roles: ['admin'],
  };
}

const activeUser: AuthenticatedUser = {
  authUserId: AUTH_USER_ID,
  accountId: ACCOUNT_ID,
  personId: PERSON_ID,
  orgId: ORG_ID,
  roles: ['admin'],
};

describe('AuthService', () => {
  const getClaims = vi.fn();
  const resolveAccount = vi.fn();

  const supabase = {
    auth: { getClaims },
  } as unknown as SupabaseClient;

  const identity = {
    resolveAccount,
  } as unknown as RlsIdentityService;

  const service = new AuthService(
    supabase,
    identity,
  );

  beforeEach(() => {
    vi.resetAllMocks();

    vi.stubEnv(
      'SUPABASE_JWT_ISSUER',
      ISSUER,
    );

    getClaims.mockResolvedValue({
      data: {
        claims: validClaims(),
      },
      error: null,
    });

    resolveAccount.mockResolvedValue(activeUser);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('autentica un usuario mediante la identidad RLS', async () => {
    const result =
      await service.authenticate('valid-token');

    expect(getClaims).toHaveBeenCalledWith(
      'valid-token',
    );

    expect(resolveAccount).toHaveBeenCalledWith({
      authUserId: AUTH_USER_ID,
      orgId: ORG_ID,
      roles: ['admin'],
    });

    expect(result).toEqual(activeUser);
  });

  it('rechaza una solicitud sin token', async () => {
    await expect(
      service.authenticate(''),
    ).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    expect(getClaims).not.toHaveBeenCalled();
    expect(resolveAccount).not.toHaveBeenCalled();
  });

  it('rechaza un token inválido', async () => {
    getClaims.mockResolvedValue({
      data: null,
      error: {
        message: 'Invalid JWT',
      },
    });

    await expect(
      service.authenticate('invalid-token'),
    ).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    expect(resolveAccount).not.toHaveBeenCalled();
  });

  it('rechaza una respuesta sin claims', async () => {
    getClaims.mockResolvedValue({
      data: null,
      error: null,
    });

    await expect(
      service.authenticate('valid-token'),
    ).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    expect(resolveAccount).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: 'emisor incorrecto',
      changes: {
        iss: 'https://other-project.example.com',
      },
    },
    {
      name: 'token vencido',
      changes: {
        exp: 1,
      },
    },
    {
      name: 'rol nativo incorrecto',
      changes: {
        role: 'service_role',
      },
    },
    {
      name: 'audiencia incorrecta',
      changes: {
        aud: ['other-audience'],
      },
    },
  ])('rechaza $name', async ({ changes }) => {
    getClaims.mockResolvedValue({
      data: {
        claims: {
          ...validClaims(),
          ...changes,
        },
      },
      error: null,
    });

    await expect(
      service.authenticate('invalid-token'),
    ).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    expect(resolveAccount).not.toHaveBeenCalled();
  });

  it('rechaza un usuario sin permisos de aplicación', async () => {
    getClaims.mockResolvedValue({
      data: {
        claims: {
          ...validClaims(),
          org_id: undefined,
          app_roles: [],
        },
      },
      error: null,
    });

    await expect(
      service.authenticate('no-roles-token'),
    ).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    expect(resolveAccount).not.toHaveBeenCalled();
  });

  it('rechaza una configuración sin emisor JWT', async () => {
    vi.stubEnv('SUPABASE_JWT_ISSUER', '');

    await expect(
      service.authenticate('valid-token'),
    ).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );

    expect(getClaims).not.toHaveBeenCalled();
    expect(resolveAccount).not.toHaveBeenCalled();
  });

  it('devuelve 503 si Supabase Auth no está disponible', async () => {
    getClaims.mockResolvedValue({
      data: null,
      error: {
        name: 'AuthRetryableFetchError',
        status: 503,
      },
    });

    await expect(
      service.authenticate('valid-token'),
    ).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );

    expect(resolveAccount).not.toHaveBeenCalled();
  });

  it('rechaza una identidad no habilitada por RLS', async () => {
    resolveAccount.mockResolvedValue(null);

    await expect(
      service.authenticate('valid-token'),
    ).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('conserva solamente los roles vigentes resueltos por RLS', async () => {
    getClaims.mockResolvedValue({
      data: {
        claims: {
          ...validClaims(),
          app_roles: ['admin', 'resident'],
        },
      },
      error: null,
    });

    resolveAccount.mockResolvedValue({
      ...activeUser,
      roles: ['resident'],
    });

    const result =
      await service.authenticate('valid-token');

    expect(resolveAccount).toHaveBeenCalledWith({
      authUserId: AUTH_USER_ID,
      orgId: ORG_ID,
      roles: ['admin', 'resident'],
    });

    expect(result.roles).toEqual(['resident']);
  });

  it('elimina roles duplicados antes de resolver la identidad', async () => {
    getClaims.mockResolvedValue({
      data: {
        claims: {
          ...validClaims(),
          app_roles: ['admin', 'admin'],
        },
      },
      error: null,
    });

    await service.authenticate('valid-token');

    expect(resolveAccount).toHaveBeenCalledWith({
      authUserId: AUTH_USER_ID,
      orgId: ORG_ID,
      roles: ['admin'],
    });
  });

  it('propaga el rechazo de una conexión no restringida', async () => {
    resolveAccount.mockRejectedValue(
      new ServiceUnavailableException(
        'La conexión de identidad no utiliza RLS',
      ),
    );

    await expect(
      service.authenticate('valid-token'),
    ).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});

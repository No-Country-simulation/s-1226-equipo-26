import {
  assertLocalAuthUrl,
  resolveSeedAuthUserId,
  type SeedAuthAccount,
  type ResolveSeedAuthDeps,
} from './local-auth.js';

// --- assertLocalAuthUrl ---

describe('assertLocalAuthUrl', () => {
  it.each([
    'http://localhost:54321',
    'http://127.0.0.1:54321',
    'http://[::1]:54321',
    'http://host.docker.internal:54321',
    'https://localhost:54321',
  ])('acepta la URL local de Auth %s', (url) => {
    expect(() => assertLocalAuthUrl(url)).not.toThrow();
  });

  it('rechaza un host remoto de Supabase cloud', () => {
    expect(() =>
      assertLocalAuthUrl('https://abcd.supabase.co'),
    ).toThrow(/local/);
  });

  it('rechaza el host `db` (solo válido para PostgreSQL, no para HTTP Auth)', () => {
    expect(() => assertLocalAuthUrl('http://db:54321')).toThrow(/local/);
  });

  it('rechaza una URL inválida', () => {
    expect(() => assertLocalAuthUrl('not-a-url')).toThrow();
  });

  it('rechaza si no hay URL', () => {
    expect(() => assertLocalAuthUrl(undefined)).toThrow(/SUPABASE_URL/);
  });

  it('rechaza una URL local con parámetros de búsqueda', () => {
    expect(() =>
      assertLocalAuthUrl('http://localhost:54321?apikey=x'),
    ).toThrow(/parámetros/);
  });

  it('rechaza una URL local con fragmento', () => {
    expect(() =>
      assertLocalAuthUrl('http://localhost:54321#auth'),
    ).toThrow(/parámetros/);
  });

  it('rechaza un esquema que no sea HTTP', () => {
    expect(() => assertLocalAuthUrl('ftp://localhost:54321')).toThrow(/local/);
  });
});

// --- resolveSeedAuthUserId ---

const account: SeedAuthAccount = {
  envName: 'SEED_AUTH_ADMIN_A',
  email: 'admin-a@demo.ediflow.local',
  envValue: undefined,
};

function makeDeps(overrides: Partial<ResolveSeedAuthDeps> = {}): ResolveSeedAuthDeps {
  return {
    supabaseUrl: 'http://127.0.0.1:54321',
    serviceRoleKey: 'service-test',
    seedDemoPassword: 'demo-password-test',
    ...overrides,
  };
}

describe('resolveSeedAuthUserId', () => {
  it('respeta SEED_AUTH_* cuando está definida y no llama a la API', async () => {
    const deps = makeDeps({
      createClient: () => {
        throw new Error('no debe llamar a la API');
      },
    });
    const result = await resolveSeedAuthUserId(
      { ...account, envValue: '  existing-auth-uuid  ' },
      deps,
    );
    expect(result).toBe('existing-auth-uuid');
  });

  it('rechaza SUPABASE_URL remota antes de llamar a la API', async () => {
    const deps = makeDeps({
      supabaseUrl: 'https://abcd.supabase.co',
      createClient: () => {
        throw new Error('no debe llamar a la API');
      },
    });
    await expect(resolveSeedAuthUserId(account, deps)).rejects.toThrow(/local/);
  });

  it('reutiliza un usuario existente sin recrearlo ni cambiar su contraseña', async () => {
    const existingUser = { id: 'auth-uuid-123', email: account.email };
    const adminApi = {
      listUsers: async () => ({
        data: { users: [existingUser] },
        error: null,
      }),
      createUser: async () => {
        throw new Error('no debe crear si ya existe');
      },
    };
    const deps = makeDeps({
      createClient: () => ({ auth: { admin: adminApi } }) as any,
    });
    const result = await resolveSeedAuthUserId(account, deps);
    expect(result).toBe('auth-uuid-123');
  });

  it('encuentra un usuario existente en una página posterior de Auth', async () => {
    const existingUser = { id: 'auth-uuid-page-2', email: account.email };
    const firstPage = Array.from({ length: 200 }, (_, index) => ({
      id: `auth-uuid-${index}`,
      email: `usuario-${index}@demo.ediflow.local`,
    }));
    const adminApi = {
      listUsers: async (params?: { page?: number; perPage?: number }) => ({
        data: {
          users: (params?.page ?? 1) === 1 ? firstPage : [existingUser],
        },
        error: null,
      }),
      createUser: async () => {
        throw new Error('no debe crear si el usuario existe en otra página');
      },
    };
    const deps = makeDeps({
      createClient: () => ({ auth: { admin: adminApi } }) as any,
    });

    await expect(resolveSeedAuthUserId(account, deps)).resolves.toBe(
      'auth-uuid-page-2',
    );
  });

  it('crea un usuario confirmado si no existe', async () => {
    const createdUser = { id: 'new-auth-uuid', email: account.email };
    let createCalledWith: any = null;
    const adminApi = {
      listUsers: async () => ({ data: { users: [] }, error: null }),
      createUser: async (params: any) => {
        createCalledWith = params;
        return { data: { user: createdUser }, error: null };
      },
    };
    const deps = makeDeps({
      createClient: () => ({ auth: { admin: adminApi } }) as any,
    });
    const result = await resolveSeedAuthUserId(account, deps);
    expect(result).toBe('new-auth-uuid');
    expect(createCalledWith).toEqual({
      email: account.email,
      password: 'demo-password-test',
      email_confirm: true,
    });
  });

  it('falla con mensaje claro si falta SEED_DEMO_PASSWORD al crear', async () => {
    const adminApi = {
      listUsers: async () => ({ data: { users: [] }, error: null }),
      createUser: async () => {
        throw new Error('no debe llegar a crear');
      },
    };
    const deps = makeDeps({
      seedDemoPassword: undefined,
      createClient: () => ({ auth: { admin: adminApi } }) as any,
    });
    await expect(resolveSeedAuthUserId(account, deps)).rejects.toThrow(
      /SEED_DEMO_PASSWORD/,
    );
  });

  it('propaga el error si la API de Auth falla al listar', async () => {
    const adminApi = {
      listUsers: async () => ({
        data: { users: null },
        error: new Error('connection refused'),
      }),
      createUser: async () => ({ data: { user: null }, error: null }),
    };
    const deps = makeDeps({
      createClient: () => ({ auth: { admin: adminApi } }) as any,
    });
    await expect(resolveSeedAuthUserId(account, deps)).rejects.toThrow(
      /connection refused|Auth/,
    );
  });

  it('propaga el error si la API de Auth falla al crear', async () => {
    const adminApi = {
      listUsers: async () => ({ data: { users: [] }, error: null }),
      createUser: async () => ({
        data: { user: null },
        error: new Error('signup disabled'),
      }),
    };
    const deps = makeDeps({
      createClient: () => ({ auth: { admin: adminApi } }) as any,
    });
    await expect(resolveSeedAuthUserId(account, deps)).rejects.toThrow(
      /signup disabled|Auth/,
    );
  });
});

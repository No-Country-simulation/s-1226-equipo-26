import { Test } from '@nestjs/testing';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_CLIENT, supabaseProvider } from './supabase.provider.js';

describe('supabaseProvider', () => {
  const envOriginal = process.env;

  beforeEach(() => {
    process.env = {
      ...envOriginal,
      DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/postgres',
      SUPABASE_URL: 'https://proyecto.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
      QR_SECRET: '12345678901234567890123456789012',
    };
  });

  afterEach(() => {
    process.env = envOriginal;
  });

  it('expone un cliente de Supabase con Auth y Storage', async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [supabaseProvider],
    }).compile();

    const client = moduleRef.get<SupabaseClient>(SUPABASE_CLIENT);

    expect(client.auth).toBeDefined();
    expect(client.storage).toBeDefined();
  });
});

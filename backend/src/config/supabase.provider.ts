import type { Provider } from '@nestjs/common';
import { createClient } from '@supabase/supabase-js';
import { loadEnv } from './env.js';

// Token para inyectar el cliente: @Inject(SUPABASE_CLIENT) client: SupabaseClient
export const SUPABASE_CLIENT = Symbol('SUPABASE_CLIENT');

// Cliente de servidor (service role) para Auth y Storage.
// La service role key salta RLS: usarla solo en el backend, nunca exponerla al front.
export const supabaseProvider: Provider = {
  provide: SUPABASE_CLIENT,
  useFactory: () => {
    const env = loadEnv();
    return createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  },
};

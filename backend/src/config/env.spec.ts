import { loadEnv } from './env.js';

const completo = {
  DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/postgres',
  SUPABASE_URL: 'https://proyecto.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
};

describe('loadEnv', () => {
  it('devuelve la configuración cuando están todas las variables requeridas', () => {
    expect(loadEnv({ ...completo, PORT: '4000' })).toEqual({
      port: 4000,
      databaseUrl: completo.DATABASE_URL,
      supabaseUrl: completo.SUPABASE_URL,
      supabaseServiceRoleKey: completo.SUPABASE_SERVICE_ROLE_KEY,
    });
  });

  it('usa el puerto 3001 si PORT no está definido', () => {
    expect(loadEnv(completo).port).toBe(3001);
  });

  it('usa el puerto 3001 si PORT está vacío', () => {
    expect(loadEnv({ ...completo, PORT: ' ' }).port).toBe(3001);
  });

  it('falla si PORT no es un número de puerto válido', () => {
    expect(() => loadEnv({ ...completo, PORT: 'abc' })).toThrow(/PORT/);
  });

  it('falla con un mensaje que nombra todas las variables faltantes', () => {
    expect(() => loadEnv({ DATABASE_URL: completo.DATABASE_URL })).toThrow(
      /SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY/,
    );
  });

  it('trata una variable vacía como faltante', () => {
    expect(() => loadEnv({ ...completo, SUPABASE_URL: '  ' })).toThrow(
      /SUPABASE_URL/,
    );
  });
});

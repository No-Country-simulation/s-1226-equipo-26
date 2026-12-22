import { loadEnv } from './env.js';

const completo = {
  DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/postgres',
  SUPABASE_URL: 'https://proyecto.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  QR_SECRET: '12345678901234567890123456789012',
};

const sinQrSecret = {
  DATABASE_URL: completo.DATABASE_URL,
  SUPABASE_URL: completo.SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY: completo.SUPABASE_SERVICE_ROLE_KEY,
};

describe('loadEnv', () => {
  it('devuelve la configuración cuando están todas las variables requeridas', () => {
    expect(loadEnv({ ...completo, PORT: '4000' })).toEqual({
      port: 4000,
      databaseUrl: completo.DATABASE_URL,
      supabaseUrl: completo.SUPABASE_URL,
      supabaseServiceRoleKey: completo.SUPABASE_SERVICE_ROLE_KEY,
      qrSecret: completo.QR_SECRET,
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
      /SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, QR_SECRET/,
    );
  });

  it('trata una variable vacía como faltante', () => {
    expect(() => loadEnv({ ...completo, SUPABASE_URL: '  ' })).toThrow(
      /SUPABASE_URL/,
    );
  });

  it('falla si QR_SECRET no está definida', () => {
    expect(() => loadEnv(sinQrSecret)).toThrow(/QR_SECRET/);
  });

  it('rechaza QR_SECRET corta sin exponer el valor en el error', () => {
    const qrSecretCorta = '1234567890123456789012345678901';
    let error: Error | undefined;

    try {
      loadEnv({ ...completo, QR_SECRET: qrSecretCorta });
    } catch (caught) {
      error = caught as Error;
    }

    expect(error).toBeInstanceOf(Error);
    expect(error?.message).toMatch(/QR_SECRET.*32/);
    expect(error?.message).not.toContain(qrSecretCorta);
  });
});

import { assertLocalDatabase } from './local-database.js';

describe('assertLocalDatabase', () => {
  it.each([
    'postgresql://postgres:postgres@db:5432/postgres',
    'postgresql://postgres:postgres@localhost:54322/postgres',
    'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
    'postgresql://postgres:postgres@host.docker.internal:54322/postgres',
  ])('acepta la base local %s', (url) => {
    expect(() => assertLocalDatabase(url)).not.toThrow();
  });

  it('rechaza una base remota', () => {
    expect(() =>
      assertLocalDatabase(
        'postgresql://postgres:x@db.abcd.supabase.co:5432/postgres',
      ),
    ).toThrow(/local/);
  });

  it('rechaza una base local con otro nombre de base', () => {
    expect(() =>
      assertLocalDatabase('postgresql://postgres:x@localhost:5432/produccion'),
    ).toThrow(/local/);
  });

  it('rechaza si no hay URL', () => {
    expect(() => assertLocalDatabase(undefined)).toThrow(/DATABASE_URL/);
  });
});

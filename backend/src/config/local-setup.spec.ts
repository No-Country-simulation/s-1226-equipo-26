import { parse as parseEnv } from 'dotenv';
import { parse as parseConnection } from 'pg-connection-string';

import {
  assertSafeEnvLines,
  buildLocalSetupValues,
  mergeLocalSecretEnvironments,
  parseSetupMode,
  redactSecrets,
  resolveLocalSecrets,
  upsertEnv,
} from './local-setup.js';

const appRole = 'ediflow_app';
const status = {
  API_URL: 'http://127.0.0.1:54321',
  DB_URL: 'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
  PUBLISHABLE_KEY: 'publishable-test',
  ANON_KEY: 'anon-test',
  SERVICE_ROLE_KEY: 'service-test',
  SECRET_KEY: 'secret-test',
};

const secrets = {
  dbPassword: 'db-test-password',
  qrSecret: 'q'.repeat(32),
  seedDemoPassword: 'demo-test-password',
  generatedDbPassword: false,
  generatedQrSecret: false,
  generatedSeedDemoPassword: false,
};

const connections = {
  adminConnection: {
    host: '127.0.0.1',
    port: 54322,
    user: 'postgres',
    password: 'postgres',
    database: 'postgres',
  },
  appConnection: {
    host: '127.0.0.1',
    port: 54322,
    user: appRole,
    password: secrets.dbPassword,
    database: 'postgres',
  },
};

describe('setup local', () => {
  it('elige Docker por defecto y host con --host', () => {
    expect([parseSetupMode([]), parseSetupMode(['--host'])]).toEqual([
      'docker',
      'host',
    ]);
  });

  it('rechaza opciones desconocidas', () => {
    expect(() => parseSetupMode(['--remoto'])).toThrow(/--host/);
  });

  it('conserva secretos válidos existentes sin generar otros', () => {
    const result = resolveLocalSecrets(
      {
        EDIFLOW_APP_DB_PASSWORD: secrets.dbPassword,
        QR_SECRET: secrets.qrSecret,
        SEED_DEMO_PASSWORD: secrets.seedDemoPassword,
      },
      () => {
        throw new Error('no debe generar secretos');
      },
    );

    expect(result).toEqual(secrets);
  });

  it('genera solamente los secretos ausentes', () => {
    const generated = ['generated-db', 'generated-qr', 'generated-demo'];
    const result = resolveLocalSecrets({}, () => generated.shift()!);

    expect(result).toEqual({
      dbPassword: 'generated-db',
      qrSecret: 'generated-qr',
      seedDemoPassword: 'generated-demo',
      generatedDbPassword: true,
      generatedQrSecret: true,
      generatedSeedDemoPassword: true,
    });
  });

  it('genera solo QR_SECRET cuando la contraseña ya existe', () => {
    const generated = ['generated-qr', 'generated-demo'];
    const result = resolveLocalSecrets(
      {
        EDIFLOW_APP_DB_PASSWORD: secrets.dbPassword,
        SEED_DEMO_PASSWORD: secrets.seedDemoPassword,
      },
      () => generated.shift()!,
    );

    expect(result).toEqual({
      dbPassword: secrets.dbPassword,
      qrSecret: 'generated-qr',
      seedDemoPassword: secrets.seedDemoPassword,
      generatedDbPassword: false,
      generatedQrSecret: true,
      generatedSeedDemoPassword: false,
    });
  });

  it('rechaza un QR_SECRET existente corto en vez de rotarlo en silencio', () => {
    expect(() =>
      resolveLocalSecrets({ QR_SECRET: 'corta' }, () => 'nuevo'),
    ).toThrow(/32/);
  });

  it('usa process.env cuando el archivo no define los secretos', () => {
    const result = mergeLocalSecretEnvironments(
      {},
      {
        EDIFLOW_APP_DB_PASSWORD: 'from-process',
        QR_SECRET: secrets.qrSecret,
      },
    );

    expect(result).toMatchObject({
      EDIFLOW_APP_DB_PASSWORD: 'from-process',
      QR_SECRET: secrets.qrSecret,
    });
  });

  it('rechaza conflictos entre process.env y el archivo', () => {
    expect(() =>
      mergeLocalSecretEnvironments(
        { QR_SECRET: secrets.qrSecret },
        { QR_SECRET: 'otro-secreto' },
      ),
    ).toThrow(/difiere/);
  });

  it('actualiza variables preservando comentarios, valores ajenos y CRLF', () => {
    const original = [
      '# comentario',
      'DATABASE_URL="vieja"',
      'QR_SECRET=',
      'UNRELATED="conservar"',
      '',
    ].join('\r\n');

    const result = upsertEnv(original, {
      DATABASE_URL: 'postgresql://nueva',
      QR_SECRET: 'secreto-nuevo',
      NUEVA: 'valor',
    });

    expect(result).toBe(
      [
        '# comentario',
        'DATABASE_URL="postgresql://nueva"',
        'QR_SECRET="secreto-nuevo"',
        'UNRELATED="conservar"',
        'NUEVA="valor"',
        '',
      ].join('\r\n'),
    );
  });

  it('preserva backslashes y comillas durante dos ciclos de dotenv', () => {
    const backslash = String.fromCharCode(92);
    const singleQuote = String.fromCharCode(39);
    const backtick = String.fromCharCode(96);
    const values = {
      EDIFLOW_APP_DB_PASSWORD: `a${backslash}b"c`,
      QR_SECRET: `q${backslash}${singleQuote}${backtick}${'x'.repeat(32)}`,
    };
    let content = 'EDIFLOW_APP_DB_PASSWORD=\nQR_SECRET=\n';

    for (let cycle = 0; cycle < 2; cycle++) {
      content = upsertEnv(content, values);
      expect(parseEnv(content)).toMatchObject(values);
    }
  });

  it('rechaza valores que dotenv no puede releer sin cambiarlos', () => {
    expect(() =>
      upsertEnv('', { KEY: 'a\nb' }),
    ).toThrow(/línea/);
  });

  it('construye URLs del host y credenciales separadas para verificación', () => {
    const result = buildLocalSetupValues(status, 'host', secrets);

    expect(result).toEqual({
      adminDatabaseUrl: status.DB_URL,
      appDatabaseUrl: `postgresql://${appRole}:db-test-password@127.0.0.1:54322/postgres`,
      ...connections,
      backend: {
        DATABASE_URL: `postgresql://${appRole}:db-test-password@127.0.0.1:54322/postgres`,
        DIRECT_URL: status.DB_URL,
        EDIFLOW_APP_DB_PASSWORD: secrets.dbPassword,
        SUPABASE_URL: 'http://127.0.0.1:54321',
        SUPABASE_JWT_ISSUER: 'http://127.0.0.1:54321/auth/v1',
        SUPABASE_SERVICE_ROLE_KEY: 'service-test',
        QR_SECRET: secrets.qrSecret,
        SEED_DEMO_PASSWORD: secrets.seedDemoPassword,
      },
      frontend: {
        NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'publishable-test',
      },
    });
  });

  it('usa host.docker.internal solo para los procesos Docker', () => {
    const result = buildLocalSetupValues(status, 'docker', secrets);

    expect({
      database: result.backend.DATABASE_URL,
      direct: result.backend.DIRECT_URL,
      supabase: result.backend.SUPABASE_URL,
      issuer: result.backend.SUPABASE_JWT_ISSUER,
      frontend: result.frontend.NEXT_PUBLIC_SUPABASE_URL,
      verification: result.appDatabaseUrl,
    }).toEqual({
      database: `postgresql://${appRole}:db-test-password@host.docker.internal:54322/postgres`,
      direct: 'postgresql://postgres:postgres@host.docker.internal:54322/postgres',
      supabase: 'http://host.docker.internal:54321',
      issuer: 'http://127.0.0.1:54321/auth/v1',
      frontend: 'http://127.0.0.1:54321',
      verification: `postgresql://${appRole}:db-test-password@127.0.0.1:54322/postgres`,
    });
  });

  it('codifica porcentaje sin cambiar la contraseña efectiva', () => {
    const special = { ...secrets, dbPassword: 'a%20b' };
    const result = buildLocalSetupValues(status, 'host', special);

    expect({
      saved: parseConnection(result.backend.DATABASE_URL).password,
      verificationUrl: parseConnection(result.appDatabaseUrl).password,
      discrete: result.appConnection.password,
    }).toEqual({
      saved: special.dbPassword,
      verificationUrl: special.dbPassword,
      discrete: special.dbPassword,
    });
  });

  it('rechaza una base remota antes de intentar conectarse', () => {
    expect(() =>
      buildLocalSetupValues(
        {
          ...status,
          DB_URL: 'postgresql://postgres:postgres@db.example.com:5432/postgres',
        },
        'host',
        secrets,
      ),
    ).toThrow(/local/);
  });

  it('rechaza parámetros que pueden reemplazar el host efectivo', () => {
    expect(() =>
      buildLocalSetupValues(
        {
          ...status,
          DB_URL: `${status.DB_URL}?host=db.example.com`,
        },
        'host',
        secrets,
      ),
    ).toThrow(/parámetros/);
  });

  it('normaliza db a 127.0.0.1 en modo host', () => {
    const result = buildLocalSetupValues(
      {
        ...status,
        DB_URL: 'postgresql://postgres:postgres@db:54322/postgres',
      },
      'host',
      secrets,
    );

    expect({
      saved: new URL(result.backend.DATABASE_URL).hostname,
      direct: new URL(result.backend.DIRECT_URL).hostname,
      verification: result.appConnection.host,
    }).toEqual({
      saved: '127.0.0.1',
      direct: '127.0.0.1',
      verification: '127.0.0.1',
    });
  });

  it('rechaza un secreto sin comillas que contiene #', () => {
    expect(() =>
      assertSafeEnvLines('EDIFLOW_APP_DB_PASSWORD=mi#password\n', [
        'EDIFLOW_APP_DB_PASSWORD',
      ]),
    ).toThrow(/ambiguo/);
  });

  it('rechaza espacios externos en un valor sin comillas', () => {
    expect(() =>
      assertSafeEnvLines('QR_SECRET=  spaced  \n', ['QR_SECRET']),
    ).toThrow(/ambiguo/);
  });

  it('conserva la línea original cuando el valor ya coincide', () => {
    const line = `QR_SECRET='${secrets.qrSecret}' # conservar\n`;
    expect(upsertEnv(line, { QR_SECRET: secrets.qrSecret })).toBe(line);
  });

  it('no borra un comentario inline al cambiar el valor', () => {
    const line = 'QR_SECRET="viejo" # conservar\n';
    expect(() =>
      upsertEnv(line, { QR_SECRET: secrets.qrSecret }),
    ).toThrow(/comentario inline/);
  });

  it('acepta valores iguales en process.env y el archivo', () => {
    expect(
      mergeLocalSecretEnvironments(
        { QR_SECRET: secrets.qrSecret },
        { QR_SECRET: secrets.qrSecret },
      ),
    ).toMatchObject({ QR_SECRET: secrets.qrSecret });
  });

  it('usa las claves alternativas cuando faltan las principales', () => {
    const result = buildLocalSetupValues(
      {
        ...status,
        SERVICE_ROLE_KEY: undefined,
        PUBLISHABLE_KEY: undefined,
      },
      'host',
      secrets,
    );

    expect({
      backend: result.backend.SUPABASE_SERVICE_ROLE_KEY,
      frontend: result.frontend.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    }).toEqual({ backend: 'secret-test', frontend: 'anon-test' });
  });

  it('rechaza caracteres de control en secretos', () => {
    expect(() =>
      resolveLocalSecrets(
        { EDIFLOW_APP_DB_PASSWORD: 'a\0b' },
        () => 'generated',
      ),
    ).toThrow(/segura/);
  });

  it('redacta secretos originales y codificados', () => {
    expect(
      redactSecrets(`falló ${status.DB_URL} con a%2520b`, [
        status.DB_URL,
        'a%20b',
      ]),
    ).toBe('falló [REDACTED] con [REDACTED]');
  });

  // --- SEED_DEMO_PASSWORD (T-49) ---

  it('genera SEED_DEMO_PASSWORD cuando falta', () => {
    const generated = ['generated-db', 'generated-qr', 'generated-demo'];
    const result = resolveLocalSecrets({}, () => generated.shift()!);

    expect(result).toEqual({
      dbPassword: 'generated-db',
      qrSecret: 'generated-qr',
      seedDemoPassword: 'generated-demo',
      generatedDbPassword: true,
      generatedQrSecret: true,
      generatedSeedDemoPassword: true,
    });
  });

  it('conserva SEED_DEMO_PASSWORD existente sin regenerarla', () => {
    const result = resolveLocalSecrets(
      {
        EDIFLOW_APP_DB_PASSWORD: secrets.dbPassword,
        QR_SECRET: secrets.qrSecret,
        SEED_DEMO_PASSWORD: 'existing-demo-password',
      },
      () => {
        throw new Error('no debe generar secretos');
      },
    );

    expect(result).toEqual({
      dbPassword: secrets.dbPassword,
      qrSecret: secrets.qrSecret,
      seedDemoPassword: 'existing-demo-password',
      generatedDbPassword: false,
      generatedQrSecret: false,
      generatedSeedDemoPassword: false,
    });
  });

  it('genera solo SEED_DEMO_PASSWORD cuando las otras ya existen', () => {
    const result = resolveLocalSecrets(
      {
        EDIFLOW_APP_DB_PASSWORD: secrets.dbPassword,
        QR_SECRET: secrets.qrSecret,
      },
      () => 'generated-demo',
    );

    expect(result).toEqual({
      dbPassword: secrets.dbPassword,
      qrSecret: secrets.qrSecret,
      seedDemoPassword: 'generated-demo',
      generatedDbPassword: false,
      generatedQrSecret: false,
      generatedSeedDemoPassword: true,
    });
  });

  it('rechaza caracteres de control en SEED_DEMO_PASSWORD', () => {
    expect(() =>
      resolveLocalSecrets(
        { SEED_DEMO_PASSWORD: 'a\0b' },
        () => 'generated',
      ),
    ).toThrow(/segura/);
  });

  it('incluye SEED_DEMO_PASSWORD en mergeLocalSecretEnvironments', () => {
    const result = mergeLocalSecretEnvironments(
      {},
      { SEED_DEMO_PASSWORD: 'from-process' },
    );

    expect(result).toMatchObject({ SEED_DEMO_PASSWORD: 'from-process' });
  });

  it('rechaza conflictos de SEED_DEMO_PASSWORD entre process.env y el archivo', () => {
    expect(() =>
      mergeLocalSecretEnvironments(
        { SEED_DEMO_PASSWORD: 'file-value' },
        { SEED_DEMO_PASSWORD: 'process-value' },
      ),
    ).toThrow(/difiere/);
  });

  it('buildLocalSetupValues incluye SEED_DEMO_PASSWORD en backend', () => {
    const result = buildLocalSetupValues(status, 'host', {
      ...secrets,
      seedDemoPassword: 'demo-secret',
      generatedSeedDemoPassword: false,
    });

    expect(result.backend.SEED_DEMO_PASSWORD).toBe('demo-secret');
  });
});

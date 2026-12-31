import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { Client } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  listMigrationNames,
  loadLocalDatabaseConfig,
} from './helpers/e2e-database.js';

// Las migraciones de esta feature llevan `_ed212_` en el nombre: el deploy
// base del precheck las excluye todas y el total baseline se calcula con el
// mismo predicado, para que el arnés sobreviva a la migración 2 de T-03.
const isEd212Migration = (name: string): boolean =>
  name.includes('_ed212_');

function runNpmScript(
  script: 'db:deploy' | 'db:drift',
  directUrl: string,
): void {
  const npmCli = process.env.npm_execpath;
  if (!npmCli) {
    throw new Error('Ejecutá este spec con npm run test:e2e');
  }

  const result = spawnSync(process.execPath, [npmCli, 'run', script], {
    cwd: path.resolve('.'),
    env: {
      ...process.env,
      DIRECT_URL: directUrl,
      DATABASE_URL: directUrl,
    },
    stdio: 'inherit',
    timeout: 60_000,
  });

  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${script} terminó con código ${result.status}`);
  }
}

interface DeployResult {
  status: number;
  output: string;
}

function runDeployCapture(
  directUrl: string,
  args: string[] = [],
): DeployResult {
  const npmCli = process.env.npm_execpath;
  if (!npmCli) {
    throw new Error('Ejecutá este spec con npm run test:e2e');
  }

  const npmArgs = [
    'run',
    'db:deploy',
    ...(args.length > 0 ? ['--', ...args] : []),
  ];
  const result = spawnSync(process.execPath, [npmCli, ...npmArgs], {
    cwd: path.resolve('.'),
    env: {
      ...process.env,
      DIRECT_URL: directUrl,
      DATABASE_URL: directUrl,
    },
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    timeout: 60_000,
  });

  if (result.error) {
    throw result.error;
  }
  if (result.status === null) {
    throw new Error('db:deploy no devolvió un código de salida');
  }

  return {
    status: result.status,
    output: `${result.stdout}${result.stderr}`,
  };
}

async function withDisposableDatabase(
  run: (admin: Client, disposableUrl: string) => Promise<void>,
  options: { deploy?: boolean } = {},
): Promise<void> {
  const { directUrl } = loadLocalDatabaseConfig();
  const clusterUrl = new URL(directUrl);
  if (
    clusterUrl.hostname !== '127.0.0.1' ||
    clusterUrl.port !== '54322'
  ) {
    throw new Error('Se requiere PostgreSQL de Supabase CLI en 127.0.0.1:54322');
  }

  const databaseName = `ediflow_verify_tickets_${randomUUID().replaceAll('-', '')}`;
  const maintenanceUrl = new URL(clusterUrl);
  maintenanceUrl.pathname = '/template1';
  const disposableUrl = new URL(clusterUrl);
  disposableUrl.pathname = `/${databaseName}`;

  // template1 solo se usa para CREATE/DROP DATABASE; nunca la base postgres.
  const root = new Client({ connectionString: maintenanceUrl.toString() });
  let admin: Client | undefined;
  let created = false;

  await root.connect();
  try {
    await root.query(`CREATE DATABASE "${databaseName}" TEMPLATE template0`);
    created = true;
    console.log(`Base desechable: ${databaseName}`);

    if (options.deploy ?? true) {
      runNpmScript('db:deploy', disposableUrl.toString());
      runNpmScript('db:drift', disposableUrl.toString());
    }

    admin = new Client({ connectionString: disposableUrl.toString() });
    await admin.connect();
    await run(admin, disposableUrl.toString());
  } finally {
    await admin?.end().catch(() => undefined);
    try {
      if (created) {
        await root.query(`DROP DATABASE "${databaseName}" WITH (FORCE)`);
        console.log(`Base eliminada: ${databaseName}`);
      }
    } finally {
      await root.end();
    }
  }
}

describe('T-01 · R-TIC-02 · esquema de tickets', () => {
  it('persiste y lee un ticket de área común con edificio válido y unit_id NULL', async () => {
    await withDisposableDatabase(async (admin) => {
      const orgId = randomUUID();
      const personId = randomUUID();
      const buildingId = randomUUID();
      const ticketId = randomUUID();

      await admin.query(
        'INSERT INTO public.organizations (id, name) VALUES ($1, $2)',
        [orgId, `T-01 ${orgId}`],
      );
      await admin.query(
        `INSERT INTO public.people (id, org_id, full_name, is_active)
         VALUES ($1, $2, 'Autor T-01', true)`,
        [personId, orgId],
      );
      await admin.query(
        `INSERT INTO public.buildings (id, org_id, name, address, is_active)
         VALUES ($1, $2, 'Edificio T-01', 'Fixture válido', true)`,
        [buildingId, orgId],
      );

      await admin.query(
        `INSERT INTO public.tickets
         (id, org_id, building_id, unit_id, created_by_person_id,
          type, priority, title, description, created_at, updated_at)
         VALUES
         ($1, $2, $3, NULL, $4,
          'incidente', 'media', 'Área común', 'Ticket sin unidad', now(), now())`,
        [ticketId, orgId, buildingId, personId],
      );

      const stored = await admin.query<{ unit_id: string | null }>(
        'SELECT unit_id FROM public.tickets WHERE id = $1',
        [ticketId],
      );
      expect(stored.rows).toEqual([{ unit_id: null }]);
    });
  }, 180_000);

  it('rechaza un ticket de área común con building_id inexistente por tickets_org_id_building_id_fkey y no persiste la fila', async () => {
    await withDisposableDatabase(async (admin) => {
      const orgId = randomUUID();
      const personId = randomUUID();
      const missingBuildingId = randomUUID();
      const ticketId = randomUUID();

      await admin.query(
        'INSERT INTO public.organizations (id, name) VALUES ($1, $2)',
        [orgId, `T-01 ${orgId}`],
      );
      await admin.query(
        `INSERT INTO public.people (id, org_id, full_name, is_active)
         VALUES ($1, $2, 'Autor T-01', true)`,
        [personId, orgId],
      );

      let insertError: unknown = null;
      try {
        await admin.query(
          `INSERT INTO public.tickets
           (id, org_id, building_id, unit_id, created_by_person_id,
            assigned_to_person_id, type, priority, title, description,
            created_at, updated_at)
           VALUES
           ($1, $2, $3, NULL, $4, NULL,
            'incidente', 'media', 'Área común', 'Edificio inexistente', now(), now())`,
          [ticketId, orgId, missingBuildingId, personId],
        );
      } catch (error) {
        insertError = error;
      }

      const stored = await admin.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM public.tickets WHERE id = $1',
        [ticketId],
      );

      expect.soft(insertError).toMatchObject({
        code: '23503',
        constraint: 'tickets_org_id_building_id_fkey',
      });
      expect.soft(stored.rows[0].n).toBe(0);
    });
  }, 180_000);

  it('persiste y lee un comentario de área común con unit_id NULL', async () => {
    await withDisposableDatabase(async (admin) => {
      const orgId = randomUUID();
      const authorPersonId = randomUUID();
      const buildingId = randomUUID();
      const ticketId = randomUUID();
      const commentId = randomUUID();

      await admin.query(
        'INSERT INTO public.organizations (id, name) VALUES ($1, $2)',
        [orgId, `T-01 ${orgId}`],
      );
      await admin.query(
        `INSERT INTO public.people (id, org_id, full_name, is_active)
         VALUES ($1, $2, 'Autor T-01', true)`,
        [authorPersonId, orgId],
      );
      await admin.query(
        `INSERT INTO public.buildings (id, org_id, name, address, is_active)
         VALUES ($1, $2, 'Edificio T-01', 'Fixture válido', true)`,
        [buildingId, orgId],
      );

      await admin.query(
        `INSERT INTO public.tickets
         (id, org_id, building_id, unit_id, created_by_person_id,
          type, priority, title, description, created_at, updated_at)
         VALUES
         ($1, $2, $3, NULL, $4,
          'incidente', 'media', 'Área común', 'Ticket padre válido', now(), now())`,
        [ticketId, orgId, buildingId, authorPersonId],
      );

      await admin.query(
        `INSERT INTO public.ticket_comments
         (id, org_id, building_id, unit_id, ticket_id, author_person_id,
          content, created_at)
         VALUES
         ($1, $2, $3, NULL, $4, $5,
          'Comentario de área común', now())`,
        [commentId, orgId, buildingId, ticketId, authorPersonId],
      );

      const stored = await admin.query<{ unit_id: string | null }>(
        'SELECT unit_id FROM public.ticket_comments WHERE id = $1',
        [commentId],
      );
      expect(stored.rows).toEqual([{ unit_id: null }]);
    });
  }, 180_000);

  it('rechaza un comentario de área común con ticket_id inexistente por FK y no persiste la fila', async () => {
    await withDisposableDatabase(async (admin) => {
      const orgId = randomUUID();
      const authorPersonId = randomUUID();
      const buildingId = randomUUID();
      const missingTicketId = randomUUID();
      const commentId = randomUUID();

      await admin.query(
        'INSERT INTO public.organizations (id, name) VALUES ($1, $2)',
        [orgId, `T-01 ${orgId}`],
      );
      await admin.query(
        `INSERT INTO public.people (id, org_id, full_name, is_active)
         VALUES ($1, $2, 'Autor T-01', true)`,
        [authorPersonId, orgId],
      );
      await admin.query(
        `INSERT INTO public.buildings (id, org_id, name, address, is_active)
         VALUES ($1, $2, 'Edificio T-01', 'Fixture válido', true)`,
        [buildingId, orgId],
      );

      let insertError: unknown = null;
      try {
        await admin.query(
          `INSERT INTO public.ticket_comments
           (id, org_id, building_id, unit_id, ticket_id, author_person_id,
            content, created_at)
           VALUES
           ($1, $2, $3, NULL, $4, $5,
            'Comentario huérfano', now())`,
          [commentId, orgId, buildingId, missingTicketId, authorPersonId],
        );
      } catch (error) {
        insertError = error;
      }

      const stored = await admin.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM public.ticket_comments WHERE id = $1',
        [commentId],
      );

      expect.soft(insertError).toMatchObject({ code: '23503' });
      expect.soft(stored.rows[0].n).toBe(0);
    });
  }, 180_000);

  it('rechaza un comentario cuya unit_id difiere de la del ticket padre y no persiste la fila', async () => {
    await withDisposableDatabase(async (admin) => {
      const orgId = randomUUID();
      const authorPersonId = randomUUID();
      const buildingId = randomUUID();
      const unitAId = randomUUID();
      const unitBId = randomUUID();
      const ticketId = randomUUID();
      const commentId = randomUUID();

      await admin.query(
        'INSERT INTO public.organizations (id, name) VALUES ($1, $2)',
        [orgId, `T-01 ${orgId}`],
      );
      await admin.query(
        `INSERT INTO public.people (id, org_id, full_name, is_active)
         VALUES ($1, $2, 'Autor T-01', true)`,
        [authorPersonId, orgId],
      );
      await admin.query(
        `INSERT INTO public.buildings (id, org_id, name, address, is_active)
         VALUES ($1, $2, 'Edificio T-01', 'Fixture válido', true)`,
        [buildingId, orgId],
      );
      await admin.query(
        `INSERT INTO public.units (id, org_id, building_id, code, is_active)
         VALUES
         ($1, $2, $3, 'A', true),
         ($4, $2, $3, 'B', true)`,
        [unitAId, orgId, buildingId, unitBId],
      );

      await admin.query(
        `INSERT INTO public.tickets
         (id, org_id, building_id, unit_id, created_by_person_id,
          type, priority, title, description, created_at, updated_at)
         VALUES
         ($1, $2, $3, $4, $5,
          'incidente', 'media', 'Ticket unidad A', 'Padre válido', now(), now())`,
        [ticketId, orgId, buildingId, unitAId, authorPersonId],
      );

      let insertError: unknown = null;
      try {
        await admin.query(
          `INSERT INTO public.ticket_comments
           (id, org_id, building_id, unit_id, ticket_id, author_person_id,
            content, created_at)
           VALUES
           ($1, $2, $3, $4, $5, $6,
            'Comentario en unidad B', now())`,
          [commentId, orgId, buildingId, unitBId, ticketId, authorPersonId],
        );
      } catch (error) {
        insertError = error;
      }

      const stored = await admin.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM public.ticket_comments WHERE id = $1',
        [commentId],
      );

      expect.soft(insertError).toBeInstanceOf(Error);
      expect.soft(stored.rows[0].n).toBe(0);
    });
  }, 180_000);

  it('detiene db:deploy con el precheck si tickets ya contiene una fila y no aplica cambios', async () => {
    const expectedMessage =
      'tickets debe estar vacía antes de migrar ticket_status';

    await withDisposableDatabase(
      async (admin, disposableUrl) => {
        const tempDir = mkdtempSync(
          path.join(tmpdir(), 'ediflow-tickets-precheck-'),
        );

        try {
          const prismaCopy = path.join(tempDir, 'prisma');
          cpSync(path.resolve('prisma'), prismaCopy, { recursive: true });
          const migrationNames = listMigrationNames();
          const baselineMigrationCount = migrationNames.filter(
            (name) => !isEd212Migration(name),
          ).length;
          for (const name of migrationNames.filter(isEd212Migration)) {
            rmSync(path.join(prismaCopy, 'migrations', name), {
              recursive: true,
              force: true,
            });
          }

          const configPath = path.join(tempDir, 'prisma.config.ts');
          writeFileSync(
            configPath,
            `export default {
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env.DIRECT_URL },
};
`,
          );

          const baseDeploy = runDeployCapture(disposableUrl, [
            '--config',
            configPath,
            '--schema',
            path.join(prismaCopy, 'schema.prisma'),
          ]);
          if (baseDeploy.status !== 0) {
            console.log(baseDeploy.output);
          }
          expect(baseDeploy.status).toBe(0);

          const migrations = await admin.query<{ n: number }>(
            'SELECT count(*)::int AS n FROM _prisma_migrations',
          );
          expect(migrations.rows[0].n).toBe(baselineMigrationCount);
          console.log(
            `Migraciones base registradas: ${migrations.rows[0].n} (baseline dinámico: ${baselineMigrationCount})`,
          );

          const orgId = randomUUID();
          const personId = randomUUID();
          const buildingId = randomUUID();
          const unitId = randomUUID();
          const ticketId = randomUUID();

          await admin.query(
            'INSERT INTO public.organizations (id, name) VALUES ($1, $2)',
            [orgId, `T-01 precheck ${orgId}`],
          );
          await admin.query(
            `INSERT INTO public.people (id, org_id, full_name, is_active)
             VALUES ($1, $2, 'Autor precheck', true)`,
            [personId, orgId],
          );
          await admin.query(
            `INSERT INTO public.buildings (id, org_id, name, address, is_active)
             VALUES ($1, $2, 'Edificio precheck', 'Fixture válido', true)`,
            [buildingId, orgId],
          );
          await admin.query(
            `INSERT INTO public.units (id, org_id, building_id, code, is_active)
             VALUES ($1, $2, $3, 'A', true)`,
            [unitId, orgId, buildingId],
          );
          await admin.query(
            `INSERT INTO public.tickets
             (id, org_id, building_id, unit_id, created_by_person_id,
              type, priority, title, description, created_at, updated_at)
             VALUES
             ($1, $2, $3, $4, $5,
              'incidente', 'media', 'Ticket previo', 'Fila para precheck', now(), now())`,
            [ticketId, orgId, buildingId, unitId, personId],
          );

          const realDeploy = runDeployCapture(disposableUrl);
          console.log(
            `Deploy real (status ${realDeploy.status}):\n${realDeploy.output}`,
          );

          const column = await admin.query<{ is_nullable: string }>(
            `SELECT is_nullable
             FROM information_schema.columns
             WHERE table_schema = 'public'
               AND table_name = 'tickets'
               AND column_name = 'unit_id'`,
          );

          expect.soft(realDeploy.status).not.toBe(0);
          expect.soft(realDeploy.output).toContain(expectedMessage);
          expect.soft(column.rows[0]?.is_nullable).toBe('NO');
        } finally {
          rmSync(tempDir, { recursive: true, force: true });
        }
      },
      { deploy: false },
    );
  }, 180_000);

  it('ticket_status contiene exactamente abierto, en_curso, resuelto y usa abierto por default', async () => {
    await withDisposableDatabase(async (admin) => {
      const catalog = await admin.query<{ labels: string[] }>(
        'SELECT enum_range(NULL::public.ticket_status)::text[] AS labels',
      );
      expect.soft(catalog.rows[0].labels).toEqual([
        'abierto',
        'en_curso',
        'resuelto',
      ]);

      const orgId = randomUUID();
      const personId = randomUUID();
      const buildingId = randomUUID();
      const ticketId = randomUUID();

      await admin.query(
        'INSERT INTO public.organizations (id, name) VALUES ($1, $2)',
        [orgId, `T-01 enum ${orgId}`],
      );
      await admin.query(
        `INSERT INTO public.people (id, org_id, full_name, is_active)
         VALUES ($1, $2, 'Autor enum', true)`,
        [personId, orgId],
      );
      await admin.query(
        `INSERT INTO public.buildings (id, org_id, name, address, is_active)
         VALUES ($1, $2, 'Edificio enum', 'Fixture válido', true)`,
        [buildingId, orgId],
      );

      await admin.query(
        `INSERT INTO public.tickets
         (id, org_id, building_id, unit_id, created_by_person_id,
          type, priority, title, description, created_at, updated_at)
         VALUES
         ($1, $2, $3, NULL, $4,
          'incidente', 'media', 'Default de status', 'Sin status explícito', now(), now())`,
        [ticketId, orgId, buildingId, personId],
      );

      const stored = await admin.query<{ status: string }>(
        'SELECT status::text AS status FROM public.tickets WHERE id = $1',
        [ticketId],
      );
      expect.soft(stored.rows).toEqual([{ status: 'abierto' }]);
    });
  }, 180_000);

  it('rechaza un INSERT de ticket con closed_at porque la columna no existe y no persiste la fila', async () => {
    await withDisposableDatabase(async (admin) => {
      const orgId = randomUUID();
      const personId = randomUUID();
      const buildingId = randomUUID();
      const ticketId = randomUUID();

      await admin.query(
        'INSERT INTO public.organizations (id, name) VALUES ($1, $2)',
        [orgId, `T-01 closed_at ${orgId}`],
      );
      await admin.query(
        `INSERT INTO public.people (id, org_id, full_name, is_active)
         VALUES ($1, $2, 'Autor closed_at', true)`,
        [personId, orgId],
      );
      await admin.query(
        `INSERT INTO public.buildings (id, org_id, name, address, is_active)
         VALUES ($1, $2, 'Edificio closed_at', 'Fixture válido', true)`,
        [buildingId, orgId],
      );

      let insertError: unknown = null;
      try {
        await admin.query(
          `INSERT INTO public.tickets
           (id, org_id, building_id, unit_id, created_by_person_id,
            type, priority, title, description, created_at, updated_at, closed_at)
           VALUES
           ($1, $2, $3, NULL, $4,
            'incidente', 'media', 'Ticket con closed_at', 'Columna eliminada', now(), now(), now())`,
          [ticketId, orgId, buildingId, personId],
        );
      } catch (error) {
        insertError = error;
      }

      const stored = await admin.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM public.tickets WHERE id = $1',
        [ticketId],
      );

      expect.soft(insertError).toMatchObject({ code: '42703' });
      expect.soft(stored.rows[0].n).toBe(0);
    });
  }, 180_000);

  it('persiste y lee un attachment de ticket de unidad con su ticket_id', async () => {
    await withDisposableDatabase(async (admin) => {
      const orgId = randomUUID();
      const uploaderId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const ticketId = randomUUID();
      const attachmentId = randomUUID();
      const storagePath = `t01/${attachmentId}/photo.jpg`;

      await admin.query(
        'INSERT INTO public.organizations (id, name) VALUES ($1, $2)',
        [orgId, `T-01 attachment ${orgId}`],
      );
      await admin.query(
        `INSERT INTO public.people (id, org_id, full_name, is_active)
         VALUES ($1, $2, 'Uploader attachment', true)`,
        [uploaderId, orgId],
      );
      await admin.query(
        `INSERT INTO public.buildings (id, org_id, name, address, is_active)
         VALUES ($1, $2, 'Edificio attachment', 'Fixture válido', true)`,
        [buildingId, orgId],
      );
      await admin.query(
        `INSERT INTO public.units (id, org_id, building_id, code, is_active)
         VALUES ($1, $2, $3, 'A', true)`,
        [unitId, orgId, buildingId],
      );
      await admin.query(
        `INSERT INTO public.tickets
         (id, org_id, building_id, unit_id, created_by_person_id,
          type, priority, title, description, created_at, updated_at)
         VALUES
         ($1, $2, $3, $4, $5,
          'incidente', 'media', 'Ticket attachment', 'Padre válido', now(), now())`,
        [ticketId, orgId, buildingId, unitId, uploaderId],
      );

      await admin.query(
        `INSERT INTO public.attachments
         (id, org_id, building_id, unit_id, ticket_id, delivery_id,
          uploaded_by_person_id, kind, bucket, storage_path, file_name,
          mime_type, size_bytes, created_at)
         VALUES
         ($1, $2, $3, $4, $5, NULL, $6,
          'photo', 'tickets', $7, 'photo.jpg', 'image/jpeg', 1024, now())`,
        [
          attachmentId,
          orgId,
          buildingId,
          unitId,
          ticketId,
          uploaderId,
          storagePath,
        ],
      );

      const stored = await admin.query<{ ticket_id: string }>(
        'SELECT ticket_id::text AS ticket_id FROM public.attachments WHERE id = $1',
        [attachmentId],
      );
      expect(stored.rows).toEqual([{ ticket_id: ticketId }]);
    });
  }, 180_000);

  it('rechaza un attachment con ticket_id inexistente por la FK original y no persiste la fila', async () => {
    await withDisposableDatabase(async (admin) => {
      const orgId = randomUUID();
      const uploaderId = randomUUID();
      const buildingId = randomUUID();
      const unitId = randomUUID();
      const missingTicketId = randomUUID();
      const attachmentId = randomUUID();
      const storagePath = `t01/${attachmentId}/photo.jpg`;

      await admin.query(
        'INSERT INTO public.organizations (id, name) VALUES ($1, $2)',
        [orgId, `T-01 attachment ${orgId}`],
      );
      await admin.query(
        `INSERT INTO public.people (id, org_id, full_name, is_active)
         VALUES ($1, $2, 'Uploader attachment', true)`,
        [uploaderId, orgId],
      );
      await admin.query(
        `INSERT INTO public.buildings (id, org_id, name, address, is_active)
         VALUES ($1, $2, 'Edificio attachment', 'Fixture válido', true)`,
        [buildingId, orgId],
      );
      await admin.query(
        `INSERT INTO public.units (id, org_id, building_id, code, is_active)
         VALUES ($1, $2, $3, 'A', true)`,
        [unitId, orgId, buildingId],
      );

      let insertError: unknown = null;
      try {
        await admin.query(
          `INSERT INTO public.attachments
           (id, org_id, building_id, unit_id, ticket_id, delivery_id,
            uploaded_by_person_id, kind, bucket, storage_path, file_name,
            mime_type, size_bytes, created_at)
           VALUES
           ($1, $2, $3, $4, $5, NULL, $6,
            'photo', 'tickets', $7, 'photo.jpg', 'image/jpeg', 1024, now())`,
          [
            attachmentId,
            orgId,
            buildingId,
            unitId,
            missingTicketId,
            uploaderId,
            storagePath,
          ],
        );
      } catch (error) {
        insertError = error;
      }

      const stored = await admin.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM public.attachments WHERE id = $1',
        [attachmentId],
      );

      expect.soft(insertError).toMatchObject({ code: '23503' });
      expect.soft(stored.rows[0].n).toBe(0);
    });
  }, 180_000);
});

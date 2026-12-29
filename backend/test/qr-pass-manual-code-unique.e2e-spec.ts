import { randomUUID } from 'node:crypto';

import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  applyMigration,
  createDisposableDatabase,
  dropDisposableDatabase,
  type DisposableDatabase,
} from './helpers/e2e-database.js';

// T-04 es la primera migración posterior a la base aprobada en el plan
// (docs/04-specs/access/plan.md §5.2 y §5.4). El nombre se ancla al directorio
// exacto: elegir "la siguiente en orden alfabético" aplicaba otra migración si
// se intercalaba una nueva.
const PRE_T04_MIGRATION = '20261221193000_operational_audit_writer';
const T04_MIGRATION = '20261221203000_qr_passes_manual_code_unique';
const UNIQUE_INDEX_NAME = 'qr_passes_org_id_manual_code_hash_key';
const OLD_INDEX_NAME = 'qr_passes_org_id_building_id_manual_code_hash_idx';

const ids = {
  orgA: randomUUID(),
  orgB: randomUUID(),
  buildingA1: randomUUID(),
  buildingA2: randomUUID(),
  buildingB1: randomUUID(),
  unitA1: randomUUID(),
  unitA2: randomUUID(),
  unitB1: randomUUID(),
  personA: randomUUID(),
  personB: randomUUID(),
  visitA1: randomUUID(),
  visitA2: randomUUID(),
  visitB1: randomUUID(),
  passHistA: randomUUID(),
  passHistUsed: randomUUID(),
  passHistB: randomUUID(),
};

// Mismo hash sembrado en dos orgs ANTES de migrar: la comprobación previa de
// duplicados agrupa por (org_id, manual_code_hash), no por hash a secas.
const SHARED_HASH_ACROSS_ORGS = 't04-shared-hist-hash';
// Hash de un pase histórico ya usado: el índice único cubre TODAS las filas,
// no solo las emitidas (plan §5.2).
const USED_PASS_HASH = 't04-used-hist-hash';

interface QrPassIndex {
  indexname: string;
  indexdef: string;
}

async function qrPassIndexes(client: Client): Promise<QrPassIndex[]> {
  const result = await client.query<QrPassIndex>(
    `SELECT indexname, indexdef
     FROM pg_catalog.pg_indexes
     WHERE schemaname = 'public' AND tablename = 'qr_passes'
     ORDER BY indexname`,
  );
  return result.rows;
}

async function seedOrganization(
  client: Client,
  id: string,
  name: string,
): Promise<void> {
  await client.query(
    'INSERT INTO public.organizations (id, name) VALUES ($1, $2)',
    [id, name],
  );
}

async function seedBuilding(
  client: Client,
  id: string,
  orgId: string,
  name: string,
): Promise<void> {
  await client.query(
    `INSERT INTO public.buildings (id, org_id, name, address, is_active)
     VALUES ($1, $2, $3, 'Fixture T-04', true)`,
    [id, orgId, name],
  );
}

async function seedUnit(
  client: Client,
  id: string,
  orgId: string,
  buildingId: string,
  code: string,
): Promise<void> {
  await client.query(
    `INSERT INTO public.units (id, org_id, building_id, code, is_active)
     VALUES ($1, $2, $3, $4, true)`,
    [id, orgId, buildingId, code],
  );
}

async function seedPerson(
  client: Client,
  id: string,
  orgId: string,
  fullName: string,
): Promise<void> {
  await client.query(
    `INSERT INTO public.people (id, org_id, full_name, is_active)
     VALUES ($1, $2, $3, true)`,
    [id, orgId, fullName],
  );
}

async function seedVisit(
  client: Client,
  id: string,
  orgId: string,
  buildingId: string,
  unitId: string,
  personId: string,
): Promise<void> {
  await client.query(
    `INSERT INTO public.visits
     (id, org_id, building_id, unit_id, authorized_by_person_id,
      visitor_name, reason, valid_from, valid_to, status)
     VALUES ($1, $2, $3, $4, $5, 'Visita T-04', 'Fixture T-04',
             now() - interval '1 day', now() + interval '1 day', 'programada')`,
    [id, orgId, buildingId, unitId, personId],
  );
}

// El pase hereda org/edificio/unidad/ventana de su visita (las FK lo exigen).
async function seedPass(
  client: Client,
  id: string,
  visitId: string,
  manualCodeHash: string,
  used = false,
): Promise<void> {
  await client.query(
    `INSERT INTO public.qr_passes
     (id, org_id, building_id, unit_id, visit_id, token_hash, nonce,
      manual_code_hash, valid_from, valid_to, used_at, status)
     SELECT $1, v.org_id, v.building_id, v.unit_id, v.id,
            $2, $3, $4, v.valid_from, v.valid_to,
            CASE WHEN $5 THEN now() ELSE NULL END,
            CASE WHEN $5 THEN 'usado'::qr_pass_status
                 ELSE 'emitido'::qr_pass_status END
     FROM public.visits v
     WHERE v.id = $6`,
    [id, `t04-token-${id}`, `t04-nonce-${id}`, manualCodeHash, used, visitId],
  );
}

describe('R-ACC-07 · T-04 · índice único histórico del código manual', () => {
  let db: DisposableDatabase | undefined;
  let dbA: Client;

  beforeAll(async () => {
    // Base desechable A: esquema previo a T-04, sembrada sin duplicados
    // dentro de cada org, con la migración T-04 aplicada.
    db = await createDisposableDatabase({
      prefix: 'ediflow_t04_a',
      migrations: { through: PRE_T04_MIGRATION },
    });
    dbA = db.admin;

    await seedOrganization(dbA, ids.orgA, `T-04 org A ${ids.orgA}`);
    await seedOrganization(dbA, ids.orgB, `T-04 org B ${ids.orgB}`);
    await seedBuilding(dbA, ids.buildingA1, ids.orgA, 'Edificio A1');
    await seedBuilding(dbA, ids.buildingA2, ids.orgA, 'Edificio A2');
    await seedBuilding(dbA, ids.buildingB1, ids.orgB, 'Edificio B1');
    await seedUnit(dbA, ids.unitA1, ids.orgA, ids.buildingA1, 'T04-A1');
    await seedUnit(dbA, ids.unitA2, ids.orgA, ids.buildingA2, 'T04-A2');
    await seedUnit(dbA, ids.unitB1, ids.orgB, ids.buildingB1, 'T04-B1');
    await seedPerson(dbA, ids.personA, ids.orgA, 'Residente T-04 A');
    await seedPerson(dbA, ids.personB, ids.orgB, 'Residente T-04 B');
    await seedVisit(
      dbA,
      ids.visitA1,
      ids.orgA,
      ids.buildingA1,
      ids.unitA1,
      ids.personA,
    );
    await seedVisit(
      dbA,
      ids.visitA2,
      ids.orgA,
      ids.buildingA2,
      ids.unitA2,
      ids.personA,
    );
    await seedVisit(
      dbA,
      ids.visitB1,
      ids.orgB,
      ids.buildingB1,
      ids.unitB1,
      ids.personB,
    );

    // Historial previo a la migración: un pase emitido por org con el MISMO
    // hash (no es duplicado: la unicidad es por org) y un pase ya usado.
    await seedPass(dbA, ids.passHistA, ids.visitA1, SHARED_HASH_ACROSS_ORGS);
    await seedPass(dbA, ids.passHistB, ids.visitB1, SHARED_HASH_ACROSS_ORGS);
    await seedPass(dbA, ids.passHistUsed, ids.visitA2, USED_PASS_HASH, true);

    await applyMigration(dbA, T04_MIGRATION);
  }, 120_000);

  afterAll(async () => {
    await dropDisposableDatabase(db);
  });

  it('tras migrar una base sembrada sin duplicados queda el índice único (org_id, manual_code_hash) y desaparece el índice por edificio', async () => {
    const indexes = await qrPassIndexes(dbA);
    const definitions = new Map<string, string>(
      indexes.map((index) => [index.indexname, index.indexdef]),
    );

    expect(
      definitions.has(UNIQUE_INDEX_NAME),
      `Falta el índice único ${UNIQUE_INDEX_NAME}; índices actuales de qr_passes: ${indexes
        .map((index) => index.indexname)
        .join(', ')}`,
    ).toBe(true);

    const uniqueDefinition = definitions.get(UNIQUE_INDEX_NAME) ?? '';
    expect(uniqueDefinition).toContain('CREATE UNIQUE INDEX');
    expect(uniqueDefinition).toContain('(org_id, manual_code_hash)');
    expect(definitions.has(OLD_INDEX_NAME)).toBe(false);

    // La migración no borró ni reescribió el historial sembrado.
    const seededIds = [ids.passHistA, ids.passHistB, ids.passHistUsed];
    const history = await dbA.query<{ id: string }>(
      'SELECT id::text AS id FROM public.qr_passes WHERE id = ANY($1::uuid[])',
      [seededIds],
    );
    expect(history.rows.map((row) => row.id).sort()).toEqual(seededIds.sort());
  });

  it('rechaza dos pases con el mismo manual_code_hash en la misma org aunque sean de edificios distintos', async () => {
    const manualCodeHash = 't04-dup-misma-org';
    const firstVisit = randomUUID();
    const secondVisit = randomUUID();
    await seedVisit(
      dbA,
      firstVisit,
      ids.orgA,
      ids.buildingA1,
      ids.unitA1,
      ids.personA,
    );
    await seedVisit(
      dbA,
      secondVisit,
      ids.orgA,
      ids.buildingA2,
      ids.unitA2,
      ids.personA,
    );
    await seedPass(dbA, randomUUID(), firstVisit, manualCodeHash);

    await expect(
      seedPass(dbA, randomUUID(), secondVisit, manualCodeHash),
    ).rejects.toThrow(/qr_passes_org_id_manual_code_hash_key/);
  });

  it('rechaza reutilizar en la misma org el hash de un pase histórico ya usado', async () => {
    // passHistUsed se sembró con estado 'usado' antes de migrar: el índice
    // único aplica a TODAS las filas, no solo a las emitidas.
    const visit = randomUUID();
    await seedVisit(
      dbA,
      visit,
      ids.orgA,
      ids.buildingA1,
      ids.unitA1,
      ids.personA,
    );

    await expect(
      seedPass(dbA, randomUUID(), visit, USED_PASS_HASH),
    ).rejects.toThrow(/qr_passes_org_id_manual_code_hash_key/);
  });

  it('permite el mismo manual_code_hash en organizaciones distintas', async () => {
    const manualCodeHash = 't04-mismo-hash-otras-orgs';
    const visitA = randomUUID();
    const visitB = randomUUID();
    await seedVisit(
      dbA,
      visitA,
      ids.orgA,
      ids.buildingA1,
      ids.unitA1,
      ids.personA,
    );
    await seedVisit(
      dbA,
      visitB,
      ids.orgB,
      ids.buildingB1,
      ids.unitB1,
      ids.personB,
    );

    await seedPass(dbA, randomUUID(), visitA, manualCodeHash);
    await seedPass(dbA, randomUUID(), visitB, manualCodeHash);

    const stored = await dbA.query<{ org_id: string }>(
      `SELECT org_id::text AS org_id FROM public.qr_passes
       WHERE manual_code_hash = $1`,
      [manualCodeHash],
    );
    expect(stored.rows.map((row) => row.org_id).sort()).toEqual(
      [ids.orgA, ids.orgB].sort(),
    );
  });

  it('se detiene con mensaje claro si ya existen duplicados y conserva las filas y el índice viejo', async () => {
    const dup = await createDisposableDatabase({
      prefix: 'ediflow_t04_dup',
      migrations: { through: PRE_T04_MIGRATION },
    });
    const client = dup.admin;
    try {
      // Duplicado sembrado a propósito: mismo (org_id, manual_code_hash) en
      // dos edificios; el índice viejo no único lo admite.
      const orgId = randomUUID();
      const building1 = randomUUID();
      const building2 = randomUUID();
      const unit1 = randomUUID();
      const unit2 = randomUUID();
      const person = randomUUID();
      const visit1 = randomUUID();
      const visit2 = randomUUID();
      const duplicatedHash = 't04-duplicado-previo';

      await seedOrganization(client, orgId, `T-04 dup ${orgId}`);
      await seedBuilding(client, building1, orgId, 'Edificio dup 1');
      await seedBuilding(client, building2, orgId, 'Edificio dup 2');
      await seedUnit(client, unit1, orgId, building1, 'T04-D1');
      await seedUnit(client, unit2, orgId, building2, 'T04-D2');
      await seedPerson(client, person, orgId, 'Residente T-04 dup');
      await seedVisit(client, visit1, orgId, building1, unit1, person);
      await seedVisit(client, visit2, orgId, building2, unit2, person);
      await seedPass(client, randomUUID(), visit1, duplicatedHash);
      await seedPass(client, randomUUID(), visit2, duplicatedHash);

      let failure: unknown;
      try {
        await applyMigration(client, T04_MIGRATION);
      } catch (error) {
        failure = error;
      }

      expect(failure).toBeDefined();
      const message =
        failure instanceof Error ? failure.message : String(failure);
      expect(message).toContain('duplicados');
      expect(message).toContain('remediación manual');

      // La transacción revirtió todo: historial intacto, índice viejo vivo y
      // sin índice único a medias.
      const rows = await client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM public.qr_passes
         WHERE org_id = $1 AND manual_code_hash = $2`,
        [orgId, duplicatedHash],
      );
      expect(rows.rows[0].n).toBe(2);

      const names = (await qrPassIndexes(client)).map(
        (index) => index.indexname,
      );
      expect(names).toContain(OLD_INDEX_NAME);
      expect(names).not.toContain(UNIQUE_INDEX_NAME);
    } finally {
      await dropDisposableDatabase(dup);
    }
  }, 120_000);
});

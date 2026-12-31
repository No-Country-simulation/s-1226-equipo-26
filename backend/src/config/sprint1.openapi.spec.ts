import { describe, expect, it } from 'vitest';

import { sprint1Document } from './sprint1.openapi.js';

type Schema = {
  $ref?: string;
  type?: string;
  required?: string[];
  nullable?: boolean;
  additionalProperties?: boolean | Schema;
  not?: Schema;
  oneOf?: Schema[];
  properties?: Record<string, Schema>;
  items?: Schema;
  minItems?: number;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
  format?: string;
};

type OperationDoc = {
  description?: string;
  parameters?: Array<{
    name?: string;
    in?: string;
    required?: boolean;
    schema?: Schema;
  }>;
  responses?: Record<
    string,
    { content?: Record<string, { schema?: Schema }> }
  >;
};

const schemas = sprint1Document.components?.schemas as Record<string, Schema>;

function resolve(schema: Schema | undefined): Schema {
  if (!schema) {
    throw new Error('Schema ausente');
  }
  if (!schema.$ref) {
    return schema;
  }
  const name = schema.$ref.split('/').pop()!;
  const resolved = schemas[name];
  if (!resolved) {
    throw new Error(`Referencia OpenAPI no resuelta: ${name}`);
  }
  return resolved;
}

function operation(path: string): OperationDoc {
  const result = sprint1Document.paths[path]?.get as
    | OperationDoc
    | undefined;
  if (!result) {
    throw new Error(`Operación GET ausente: ${path}`);
  }
  return result;
}

function postOperation(path: string): OperationDoc {
  const result = sprint1Document.paths[path]?.post as OperationDoc | undefined;
  if (!result) {
    throw new Error(`Operación POST ausente: ${path}`);
  }
  return result;
}

function responseRef(doc: OperationDoc, status: number): string | undefined {
  return doc.responses?.[String(status)]?.content?.['application/json']?.schema
    ?.$ref;
}

describe('T-15 · contrato OpenAPI de la Fase 2', () => {
  it('R-ACC-01/R-ACC-10: VisitCreate es oneOf disjunto, con passWindow y máximo 31', () => {
    const create = schemas.VisitCreate!;
    expect(create.oneOf).toHaveLength(2);
    const variants = create.oneOf!.map(resolve);
    const simple = variants.find((variant) =>
      variant.required?.includes('validFrom'),
    )!;
    const recurrent = variants.find((variant) =>
      variant.required?.includes('recurrence'),
    )!;

    expect(simple.required).toEqual(
      expect.arrayContaining([
        'unitId',
        'visitorName',
        'reason',
        'validFrom',
        'validTo',
      ]),
    );
    expect(recurrent.required).toEqual(
      expect.arrayContaining(['unitId', 'visitorName', 'reason', 'recurrence']),
    );
    expect(recurrent.required).not.toContain('validFrom');
    expect(recurrent.required).not.toContain('validTo');
    expect(
      simple.additionalProperties === false ||
        simple.not?.required?.includes('recurrence'),
    ).toBe(true);

    const simplePassWindow = resolve(simple.properties?.passWindow);
    expect(simplePassWindow.required ?? []).not.toContain('validFrom');
    expect(simplePassWindow.required ?? []).not.toContain('validTo');

    const recurrence = resolve(recurrent.properties?.recurrence);
    expect(recurrence.properties?.occurrences?.minItems).toBe(1);
    expect(recurrence.properties?.occurrences?.maxItems).toBe(31);
    const occurrence = resolve(
      recurrence.properties?.occurrences?.items,
    );
    expect(occurrence.required).toEqual(
      expect.arrayContaining(['validFrom', 'validTo']),
    );
    expect(resolve(occurrence.properties?.passWindow)).toBeDefined();
  });

  it('R-ACC-10: Visit.recurrence usa el objeto canónico efectivo y nullable', () => {
    const recurrence = resolve(schemas.Visit!.properties?.recurrence);
    expect(recurrence.nullable).toBe(true);
    expect(recurrence.required).toEqual([
      'validFrom',
      'validTo',
      'passWindow',
    ]);
    expect(recurrence.properties?.validFrom?.format).toBe('date-time');
    expect(recurrence.properties?.validTo?.format).toBe('date-time');
    const passWindow = resolve(recurrence.properties?.passWindow);
    expect(passWindow.required).toEqual(['validFrom', 'validTo']);
    expect(passWindow.properties?.validFrom?.format).toBe('date-time');
    expect(passWindow.properties?.validTo?.format).toBe('date-time');
  });

  it('R-ACC-01: VisitCreated expone items[{visit,presentation}] y nada del contrato anterior', () => {
    const created = schemas.VisitCreated!;
    expect(created.required).toEqual(['items']);
    expect(created.properties).not.toHaveProperty('visit');
    expect(created.properties).not.toHaveProperty('passes');
    const item = resolve(created.properties?.items?.items);
    expect(item.required).toEqual(['visit', 'presentation']);
    expect(resolve(item.properties?.visit)).toBe(schemas.Visit);
    const presentation = resolve(item.properties?.presentation);
    expect(presentation).toBe(schemas.PassPresentation);
    expect(presentation.required).toEqual(['pass', 'qrToken', 'manualCode']);
  });

  it('R-ACC-02: VisitPage y PassPage declaran el máximo 100 sin clamp', () => {
    for (const name of ['VisitPage', 'PassPage']) {
      const page = schemas[name]!;
      expect(page.properties?.page?.minimum).toBe(1);
      expect(page.properties?.pageSize?.minimum).toBe(1);
      expect(page.properties?.pageSize?.maximum).toBe(100);
      expect(page.properties?.total?.minimum).toBe(0);
    }
  });

  it('R-ACC-02: reconsulta documenta 200/404/409 y nonce solo dentro de qrToken', () => {
    const get = operation('/visits/{id}/passes/{passId}');
    expect(
      get.responses?.['200']?.content?.['application/json']?.schema?.$ref,
    ).toBe('#/components/schemas/PassPresentation');
    expect(get.responses?.['404']).toBeDefined();
    expect(get.responses?.['409']).toBeDefined();
    expect(get.description).toContain('404');
    expect(get.description).toContain('409');
    expect(get.description).toContain('nonce');
    expect(get.description).toContain('qrToken');
  });

  it('R-ACC-05: portería documenta el día local de Argentina, no UTC', () => {
    const get = operation('/porteria/visits/today');
    expect(get.description).toContain('America/Argentina/Buenos_Aires');
    expect(get.description).not.toContain('pendientes');
  });

  it('R-ACC-06/R-ACC-07: ningún schema público separa nonce o hashes', () => {
    const serialized = JSON.stringify(schemas);
    expect(serialized).not.toMatch(/"nonce"\s*:/);
    expect(serialized).not.toMatch(/"tokenHash"\s*:/);
    expect(serialized).not.toMatch(/"manualCodeHash"\s*:/);
    expect(
      Object.keys(schemas.PassPresentation!.properties ?? {}).sort(),
    ).toEqual(['manualCode', 'pass', 'qrToken']);
  });
});

describe('T-48 · R-ACC-11/R-ACC-12 · contrato OpenAPI de accesos', () => {
  const checkInPath = '/access-events/check-in';
  const checkOutPath = '/access-events/{id}/check-out';

  it('R-ACC-11: check-in documenta 201 AccessEvent y errores ApiError 400/401/403/404/409', () => {
    const post = postOperation(checkInPath);

    expect(responseRef(post, 201)).toBe('#/components/schemas/AccessEvent');
    for (const status of [400, 401, 403, 404, 409]) {
      expect(responseRef(post, status), `check-in ${status}`).toBe(
        '#/components/schemas/ApiError',
      );
    }
  });

  it('R-ACC-12: check-out documenta 200 CheckOutResult', () => {
    expect(responseRef(postOperation(checkOutPath), 200)).toBe(
      '#/components/schemas/CheckOutResult',
    );
  });

  it('R-ACC-12: check-out no declara requestBody', () => {
    expect(postOperation(checkOutPath)).not.toHaveProperty('requestBody');
  });

  it('R-ACC-12: check-out no documenta 404 para IDs que no identifican una entrada abierta', () => {
    expect(postOperation(checkOutPath).responses?.['404']).toBeUndefined();
  });

  it('R-ACC-12: check-out documenta errores ApiError 400/401/403/409', () => {
    const post = postOperation(checkOutPath);

    for (const status of [400, 401, 403, 409]) {
      expect(responseRef(post, status), `check-out ${status}`).toBe(
        '#/components/schemas/ApiError',
      );
    }
  });

  it('R-ACC-12: el parámetro id es un UUID de path requerido', () => {
    expect(postOperation(checkOutPath).parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'id',
          in: 'path',
          required: true,
          schema: expect.objectContaining({ type: 'string', format: 'uuid' }),
        }),
      ]),
    );
  });

  it.each([
    { id: 'R-ACC-11', path: checkInPath },
    { id: 'R-ACC-12', path: checkOutPath },
  ])(
    '$id: la descripción del endpoint implementado no queda como borrador ni propuesta',
    ({ path }) => {
      expect(postOperation(path).description ?? '').not.toMatch(
        /borrador|propuesto/i,
      );
    },
  );

  it('R-ACC-11/R-ACC-12: el banner limita el estado autoritativo a ED-116', () => {
    expect(sprint1Document.info).toEqual({
      title: 'EdiFlow API — Contrato S1',
      version: '0.1.0-draft',
      description:
        'Documento S1 en borrador. El estado autoritativo se limita a las operaciones /access-events de ED-116, implementadas; las demás etiquetas no certifican implementación. El ámbito de acceso se valida en servidor.',
    });
  });

  it('R-ACC-11: check-in cita RN-03/RN-11/RN-13/RN-16/RN-18/RN-21', () => {
    const description = postOperation(checkInPath).description ?? '';

    for (const rule of ['RN-03', 'RN-11', 'RN-13', 'RN-16', 'RN-18', 'RN-21']) {
      expect(description).toContain(rule);
    }
  });

  it('R-ACC-12: check-out cita RN-16/RN-17/RN-18/RN-21 y documenta el 409 genérico', () => {
    const description = postOperation(checkOutPath).description ?? '';

    for (const rule of ['RN-16', 'RN-17', 'RN-18', 'RN-21']) {
      expect(description).toContain(rule);
    }
    expect(description).toContain('409');
    expect(description).toMatch(/gen[eé]rico/i);
  });

  it('CONTROL R-ACC-11/R-ACC-12: ApiError mantiene statusCode y message requeridos', () => {
    expect(schemas.ApiError?.required).toEqual(
      expect.arrayContaining(['statusCode', 'message']),
    );
    expect(schemas.ApiError?.properties?.statusCode).toBeDefined();
    expect(schemas.ApiError?.properties?.message).toBeDefined();
  });
});

describe('T-52 · R-ACC-13 · contrato OpenAPI de precache de portería', () => {
  const todayPath = '/porteria/visits/today';
  const boardPath = '/porteria/board';

  it('R-ACC-13: getTodayVisits marca buildingId como query parameter requerido', () => {
    const get = operation(todayPath);
    const buildingIdParam = get.parameters?.find(
      (p) => p.name === 'buildingId' && p.in === 'query',
    );

    expect(buildingIdParam).toBeDefined();
    expect(buildingIdParam?.required).toBe(true);
    expect(buildingIdParam?.schema?.format).toBe('uuid');
  });

  it('R-ACC-13: getTodayVisits está marcado como implementado', () => {
    const get = operation(todayPath);
    expect(get.description).toContain('Implementado');
    expect(get.description).not.toContain('BORRADOR');
  });

  it('R-ACC-13: getTodayVisits documenta 200 Visit[] y errores 400/401/403', () => {
    const get = operation(todayPath);

    // La respuesta 200 es un array de Visit: el $ref está en items.
    const okSchema = get.responses?.['200']?.content?.['application/json']?.schema;
    expect(okSchema?.type).toBe('array');
    expect(okSchema?.items?.$ref).toBe('#/components/schemas/Visit');

    for (const status of [400, 401, 403]) {
      expect(responseRef(get, status), `getTodayVisits ${status}`).toBe(
        '#/components/schemas/ApiError',
      );
    }
  });

  it('ED-109: getPorteriaBoard exige buildingId para seleccionar ingresos abiertos', () => {
    const get = operation(boardPath);
    const buildingIdParam = get.parameters?.find(
      (p) => p.name === 'buildingId' && p.in === 'query',
    );

    expect(buildingIdParam).toBeDefined();
    expect(buildingIdParam?.required).toBe(true);
  });

  it('R-ACC-13: otros endpoints con query params conservan required: false', () => {
    // listVisits tiene page, pageSize, unitId — ninguno debe ser requerido
    const listVisits = operation('/visits');
    for (const param of listVisits.parameters ?? []) {
      if (param.in === 'query') {
        expect(param.required).toBe(false);
      }
    }

    // listUnit tiene page, pageSize, q, buildingId — ninguno requerido
    const listUnit = operation('/units');
    for (const param of listUnit.parameters ?? []) {
      if (param.in === 'query') {
        expect(param.required).toBe(false);
      }
    }
  });
});

describe('ED-108 · contrato OpenAPI de unidades del residente', () => {
  it('GET /me/units documenta la lista, sin parámetros y solo para residentes', () => {
    const get = operation('/me/units');
    const body = resolve(
      get.responses?.['200']?.content?.['application/json']?.schema,
    );
    const item = resolve(body.items);

    expect(get.parameters).toEqual([]);
    expect(get.description).toMatch(/^Implementado — Roles: resident\./);
    expect(Object.keys(get.responses ?? {}).sort()).toEqual(['200', '401', '403']);
    expect(body.type).toBe('array');
    expect(item.required).toEqual([
      'id',
      'code',
      'buildingId',
      'buildingName',
      'towerName',
    ]);
    expect(Object.keys(item.properties ?? {})).toEqual(item.required);
    expect(item.properties?.towerName?.nullable).toBe(true);
  });
});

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

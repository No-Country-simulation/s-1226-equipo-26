import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';

import { TicketsController } from '../controllers/tickets.controller.js';
import { TicketsService } from '../services/tickets.service.js';

type OpenApiSchema = {
  type?: string;
  format?: string;
  nullable?: boolean;
  additionalProperties?: boolean;
  enum?: string[];
  required?: string[];
  properties?: Record<string, OpenApiSchema>;
  items?: OpenApiSchema;
  minimum?: number;
  maximum?: number;
};

type OpenApiOperation = {
  tags?: string[];
  security?: Array<Record<string, string[]>>;
  parameters?: Array<{
    name: string;
    in: string;
    required?: boolean;
    schema?: OpenApiSchema;
  }>;
  requestBody?: {
    required?: boolean;
    content?: Record<string, { schema?: OpenApiSchema }>;
  };
  responses?: Record<
    string,
    { content?: Record<string, { schema?: OpenApiSchema }> }
  >;
};

async function buildTicketsDocument() {
  const moduleFixture = await Test.createTestingModule({
    controllers: [TicketsController],
    providers: [{ provide: TicketsService, useValue: {} }],
  }).compile();

  const app = moduleFixture.createNestApplication();
  await app.init();

  try {
    const config = new DocumentBuilder()
      .setTitle('EdiFlow Tickets Test')
      .setVersion('1.0')
      .addBearerAuth()
      .build();

    return SwaggerModule.createDocument(app, config);
  } finally {
    await app.close();
  }
}

function responseSchema(
  op: OpenApiOperation | undefined,
  status: string,
): OpenApiSchema | undefined {
  return op?.responses?.[status]?.content?.['application/json']?.schema;
}

function bodySchema(
  op: OpenApiOperation | undefined,
): OpenApiSchema | undefined {
  return op?.requestBody?.content?.['application/json']?.schema;
}

describe('T-08 · contrato OpenAPI de tickets (runtime)', () => {
  it('publica las 6 operaciones con tag Tickets y bearer auth', async () => {
    const doc = await buildTicketsDocument();

    const ops: Array<[string, OpenApiOperation | undefined]> = [
      ['POST /tickets', doc.paths['/tickets']?.post as OpenApiOperation],
      ['GET /tickets', doc.paths['/tickets']?.get as OpenApiOperation],
      ['GET /tickets/{id}', doc.paths['/tickets/{id}']?.get as OpenApiOperation],
      [
        'PATCH /tickets/{id}/assign',
        doc.paths['/tickets/{id}/assign']?.patch as OpenApiOperation,
      ],
      [
        'PATCH /tickets/{id}/status',
        doc.paths['/tickets/{id}/status']?.patch as OpenApiOperation,
      ],
      [
        'POST /tickets/{id}/comments',
        doc.paths['/tickets/{id}/comments']?.post as OpenApiOperation,
      ],
    ];

    for (const [label, op] of ops) {
      expect(op, label).toBeDefined();
      expect(op?.tags, `${label} tags`).toContain('Tickets');
      expect(
        op?.security?.some((s) => 'bearer' in s),
        `${label} bearer`,
      ).toBe(true);
    }
  });

  it('POST /tickets documenta body, 201 sin closedAt y errores 400/401/403 (sin 404 anti-oráculo)', async () => {
    const doc = await buildTicketsDocument();
    const op = doc.paths['/tickets']?.post as OpenApiOperation;

    expect(bodySchema(op)).toMatchObject({
      type: 'object',
      additionalProperties: false,
      required: ['type', 'priority', 'title', 'description'],
    });
    expect(bodySchema(op)?.properties?.type?.enum).toEqual([
      'incidente',
      'mantenimiento',
      'solicitud',
    ]);
    expect(bodySchema(op)?.properties?.priority?.enum).toEqual([
      'baja',
      'media',
      'alta',
    ]);

    const created = responseSchema(op, '201');
    expect(created?.required).toEqual(
      expect.arrayContaining([
        'id',
        'orgId',
        'buildingId',
        'unitId',
        'createdByPersonId',
        'assignedToPersonId',
        'type',
        'priority',
        'status',
        'title',
        'description',
        'createdAt',
        'updatedAt',
        'slaDueAt',
        'resolvedAt',
        'slaState',
      ]),
    );
    expect(created?.properties?.closedAt).toBeUndefined();
    expect(created?.properties?.unitId?.nullable).toBe(true);
    expect(created?.properties?.assignedToPersonId?.nullable).toBe(true);
    expect(created?.properties?.status?.enum).toEqual([
      'abierto',
      'en_curso',
      'resuelto',
    ]);

    expect(Object.keys(op.responses ?? {})).toEqual(
      expect.arrayContaining(['201', '400', '401', '403']),
    );
    expect(op.responses?.['404']).toBeUndefined();
  });

  it('GET /tickets documenta todos los filtros de query y respuesta paginada', async () => {
    const doc = await buildTicketsDocument();
    const op = doc.paths['/tickets']?.get as OpenApiOperation;

    const queryNames = (op.parameters ?? [])
      .filter((p) => p.in === 'query')
      .map((p) => p.name);
    expect(queryNames).toEqual(
      expect.arrayContaining([
        'buildingId',
        'unitId',
        'type',
        'status',
        'priority',
        'assignedToPersonId',
        'page',
        'pageSize',
      ]),
    );

    const page = responseSchema(op, '200');
    expect(page?.required).toEqual(
      expect.arrayContaining(['items', 'total', 'page', 'pageSize']),
    );
    expect(page?.properties?.items?.items?.properties?.slaState?.enum).toEqual([
      'en_plazo',
      'vencido',
      'resuelto_en_plazo',
      'resuelto_fuera_de_plazo',
    ]);
    expect(Object.keys(op.responses ?? {})).toEqual(
      expect.arrayContaining(['200', '400', '401', '403']),
    );
  });

  it('GET /tickets/{id} documenta comments solo con authorPersonId (sin authorName)', async () => {
    const doc = await buildTicketsDocument();
    const op = doc.paths['/tickets/{id}']?.get as OpenApiOperation;

    const idParam = (op.parameters ?? []).find(
      (p) => p.in === 'path' && p.name === 'id',
    );
    expect(idParam?.required).toBe(true);
    expect(idParam?.schema?.format).toBe('uuid');

    const detail = responseSchema(op, '200');
    expect(detail?.required).toContain('comments');
    const commentItem = detail?.properties?.comments?.items;
    expect(commentItem?.additionalProperties).toBe(false);
    expect(commentItem?.required?.sort()).toEqual([
      'authorPersonId',
      'content',
      'createdAt',
      'id',
    ]);
    expect(commentItem?.properties?.authorName).toBeUndefined();

    expect(Object.keys(op.responses ?? {})).toEqual(
      expect.arrayContaining(['200', '400', '401', '403', '404']),
    );
  });

  it('PATCH /tickets/{id}/assign y /status y POST /tickets/{id}/comments coinciden con DTOs y códigos', async () => {
    const doc = await buildTicketsDocument();

    const assign = doc.paths['/tickets/{id}/assign']?.patch as OpenApiOperation;
    expect(bodySchema(assign)).toMatchObject({
      type: 'object',
      additionalProperties: false,
      required: ['assignedToPersonId'],
    });
    expect(
      bodySchema(assign)?.properties?.assignedToPersonId?.nullable,
    ).not.toBe(true);
    expect(Object.keys(assign.responses ?? {})).toEqual(
      expect.arrayContaining(['200', '400', '401', '403', '404']),
    );

    const status = doc.paths['/tickets/{id}/status']?.patch as OpenApiOperation;
    expect(bodySchema(status)).toMatchObject({
      type: 'object',
      additionalProperties: false,
      required: ['status'],
    });
    expect(bodySchema(status)?.properties?.status?.enum).toEqual([
      'abierto',
      'en_curso',
      'resuelto',
    ]);
    expect(Object.keys(status.responses ?? {})).toEqual(
      expect.arrayContaining(['200', '400', '401', '403', '404', '409']),
    );

    const comment = doc.paths['/tickets/{id}/comments']
      ?.post as OpenApiOperation;
    expect(bodySchema(comment)).toMatchObject({
      type: 'object',
      additionalProperties: false,
      required: ['content'],
    });
    expect(responseSchema(comment, '201')?.required?.sort()).toEqual([
      'authorPersonId',
      'content',
      'createdAt',
      'id',
      'ticketId',
    ]);
    expect(Object.keys(comment.responses ?? {})).toEqual(
      expect.arrayContaining(['201', '400', '401', '403', '404']),
    );
  });
});

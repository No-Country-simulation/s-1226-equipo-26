import type {
  OpenAPIObject,
} from '@nestjs/swagger';

type Schemas = NonNullable<
  NonNullable<OpenAPIObject['components']>['schemas']
>;

type Schema = Exclude<
  Schemas[string],
  { $ref: string }
>;

type Operation = NonNullable<
  OpenAPIObject['paths'][string]['get']
>;

type Parameters = NonNullable<
  Operation['parameters']
>;

type Properties = NonNullable<
  Schema['properties']
>;

const ref = (name: string) => ({
  $ref: `#/components/schemas/${name}`,
});

const uuid: Schema = {
  type: 'string',
  format: 'uuid',
};

const nullableUuid: Schema = {
  ...uuid,
  nullable: true,
};

const dateTime: Schema = {
  type: 'string',
  format: 'date-time',
};

const nullableDateTime: Schema = {
  ...dateTime,
  nullable: true,
};

const nullableText: Schema = {
  type: 'string',
  nullable: true,
};

const positiveInteger: Schema = {
  type: 'integer',
  minimum: 1,
};

const pageSize: Schema = {
  ...positiveInteger,
  maximum: 100,
};

const status: Schema = {
  type: 'string',
  enum: [
    'recibido',
    'notificado',
    'retirado',
  ],
};

const sixDigits: Schema = {
  type: 'string',
  minLength: 6,
  maxLength: 6,
  pattern: '^[0-9]{6}$',
  description: 'Codigo de seis digitos, incluidos ceros iniciales',
  example: '012345',
};

const imageFile: Schema = {
  type: 'string',
  format: 'binary',
  description:
    'Imagen JPEG, PNG o WEBP de hasta 5 MiB',
};

function closedObject(
  properties: Properties,
  required = Object.keys(properties),
): Schema {
  return {
    type: 'object',
    additionalProperties: false,
    properties,
    ...(required.length > 0
      ? { required }
      : {}),
  };
}

function optionalText(
  maxLength: number,
): Schema {
  return {
    ...nullableText,
    minLength: 1,
    maxLength,
  };
}

const deliveryProperties: Properties = {
  id: uuid,
  orgId: uuid,
  buildingId: uuid,
  unitId: nullableUuid,
  unitCode: nullableText,
  receivedByStaffId: uuid,
  pickedUpByStaffId: nullableUuid,
  pickedUpByPersonId: nullableUuid,
  pickedUpByPersonName: nullableText,
  type: nullableText,
  description: nullableText,
  carrier: nullableText,
  trackingNumber: nullableText,
  status,
  receivedAt: dateTime,
  notifiedAt: nullableDateTime,
  pickedUpAt: nullableDateTime,

  pickupMethod: {
    type: 'string',
    enum: ['code', 'signature', null],
    nullable: true,
  },
};

const attachmentProperties: Properties = {
  id: uuid,

  kind: {
    type: 'string',
    enum: ['photo', 'signature'],
  },

  fileName: {
    type: 'string',
  },

  mimeType: {
    type: 'string',
  },

  sizeBytes: positiveInteger,
};

const schemas: Schemas = {

  Delivery: closedObject(
    deliveryProperties,
  ),

  DeliveryPage: closedObject({
    items: {
      type: 'array',
      items: ref('Delivery'),
    },

    total: {
      type: 'integer',
      minimum: 0,
    },

    page: positiveInteger,
    pageSize,
  }),

  DeliveryCreate: closedObject(
    {
      buildingId: uuid,
      unitId: nullableUuid,
      type: optionalText(80),
      carrier: optionalText(120),
      trackingNumber: optionalText(120),
      description: optionalText(1000),
    },
    ['buildingId'],
  ),

  DeliveryAssign: closedObject({
    unitId: uuid,
  }),

  DeliveryNotify: closedObject({}),

  DeliveryPickupByCode: closedObject({
    method: {
      type: 'string',
      enum: ['code'],
    },

    personId: uuid,
    code: sixDigits,
  }),

  DeliveryPickupBySignature: closedObject({
    method: {
      type: 'string',
      enum: ['signature'],
    },

    personId: uuid,
    signature: imageFile,
  }),

  DeliveryPhotoUpload: closedObject({
    photo: imageFile,
  }),

  DeliveryPhotoResult: closedObject({
    ...attachmentProperties,

    kind: {
      type: 'string',
      enum: ['photo'],
    },

    deliveryId: uuid,
  }),

  DeliveryAttachment: closedObject({
    ...attachmentProperties,
    createdAt: dateTime,
  }),

  DeliveryAttachmentList: closedObject({
    items: {
      type: 'array',
      items: ref('DeliveryAttachment'),
    },
  }),

  DeliveryAttachmentUrl: closedObject({
    url: {
      type: 'string',
      format: 'uri',
      description:
        'URL privada firmada de duracion limitada',
    },

    expiresIn: {
      type: 'integer',
      enum: [60],
      description: 'Duracion en segundos',
    },
  }),

  DeliveryEligiblePerson: closedObject({
    personId: uuid,

    fullName: {
      type: 'string',
    },
  }),

  DeliveryEligiblePeople: closedObject({
    items: {
      type: 'array',
      items: ref('DeliveryEligiblePerson'),
    },
  }),

  DeliveryPickupCode: closedObject({
    pickupCode: sixDigits,
  }),

  DeliveryApiError: {
    type: 'object',

    required: ['message'],

    properties: {
      statusCode: {
        type: 'integer',
      },

      code: {
        type: 'string',
      },

      message: {
        oneOf: [
          {
            type: 'string',
          },
          {
            type: 'array',
            items: {
              type: 'string',
            },
          },
        ],
      },

      error: {
        type: 'string',
      },
    },
  },
};

const errorDescriptions: Record<number, string> = {
  400: 'Datos invalidos o codigo de retiro incorrecto',
  401: 'Autenticacion requerida o invalida',
  403: 'Operacion no autorizada',
  404: 'Recurso inexistente o no accesible',
  409: 'Estado incompatible con la operacion',
  413: 'Archivo superior al limite permitido',
  429: 'Limite de intentos de retiro alcanzado',
  503: 'Servicio requerido temporalmente no disponible',
};

const listParameters: Parameters = [
  {
    name: 'buildingId',
    in: 'query',
    required: false,
    schema: uuid,
  },
  {
    name: 'unitId',
    in: 'query',
    required: false,
    schema: uuid,
  },
  {
    name: 'view',
    in: 'query',
    required: false,
    description:
      'pending: recibidas y notificadas. picked_up_today: retiradas durante el dia local de Argentina.',
    schema: {
      type: 'string',
      enum: [
        'all',
        'pending',
        'picked_up_today',
      ],
      default: 'all',
    },
  },
  {
    name: 'status',
    in: 'query',
    required: false,
    description:
      'Solo puede utilizarse con view=all o sin indicar view.',
    schema: status,
  },
  {
    name: 'page',
    in: 'query',
    required: false,
    schema: {
      ...positiveInteger,
      default: 1,
    },
  },
  {
    name: 'pageSize',
    in: 'query',
    required: false,
    schema: {
      ...pageSize,
      default: 20,
    },
  },
];

function jsonBody(
  schema: string,
  required = true,
): NonNullable<Operation['requestBody']> {
  return {
    required,
    content: {
      'application/json': {
        schema: ref(schema),
      },
    },
  };
}

interface Route {
  path: string;
  method: 'get' | 'post';
  operationId: string;
  summary: string;
  description: string;
  response: string;
  success: 200 | 201;
  errors?: number[];
  query?: Parameters;
  body?: Operation['requestBody'];
  noStore?: boolean;
}

const routes: Route[] = [
  {
    path: '/deliveries',
    method: 'get',
    operationId: 'listDeliveries',
    summary: 'Listar entregas autorizadas',
    description:
      'Roles: admin, porter, resident. Resultados limitados por organizacion, edificio y RLS. Aplica PER-5.',
    response: 'DeliveryPage',
    success: 200,
    query: listParameters,
  },

  {
    path: '/deliveries',
    method: 'post',
    operationId: 'createDelivery',
    summary: 'Registrar una entrega',
    description:
      'Rol: porter con turno vigente. buildingId es obligatorio. unitId puede ser nulo. El estado inicial es recibido. La fotografia se carga por separado.',
    response: 'Delivery',
    success: 201,
    errors: [404, 409, 503],
    body: jsonBody('DeliveryCreate'),
  },

  {
    path: '/deliveries/{id}',
    method: 'get',
    operationId: 'getDelivery',
    summary: 'Consultar una entrega',
    description:
      'Roles: admin, porter, resident. Solo devuelve entregas autorizadas. No expone el codigo ni su hash.',
    response: 'Delivery',
    success: 200,
    errors: [404],
  },

  {
    path: '/deliveries/{id}/pickup-eligible',
    method: 'get',
    operationId: 'listDeliveryEligiblePeople',
    summary: 'Consultar personas autorizadas para retirar',
    description:
      'Rol: porter con turno vigente. Devuelve miembros vigentes autorizados segun PER-5, incluso personas sin cuenta.',
    response: 'DeliveryEligiblePeople',
    success: 200,
    errors: [404],
  },

  {
    path: '/deliveries/{id}/pickup-code',
    method: 'get',
    operationId: 'getDeliveryPickupCode',
    summary: 'Consultar codigo de retiro',
    description:
      'Rol: resident autorizado. Disponible para entregas asignadas y no retiradas. No requiere notificacion previa.',
    response: 'DeliveryPickupCode',
    success: 200,
    errors: [404, 503],
    noStore: true,
  },

  {
    path: '/deliveries/{id}/attachments',
    method: 'get',
    operationId: 'listDeliveryAttachments',
    summary: 'Listar adjuntos de una entrega',
    description:
      'Roles: admin, porter autorizado. Devuelve metadatos de fotografias y firmas sin exponer las rutas internas de Storage.',
    response: 'DeliveryAttachmentList',
    success: 200,
    errors: [404],
    noStore: true,
  },

  {
    path: '/deliveries/{id}/attachments/{attachmentId}/url',
    method: 'get',
    operationId: 'getDeliveryAttachmentUrl',
    summary: 'Obtener URL firmada de un adjunto',
    description:
      'Roles: admin, porter autorizado. La URL vence en 60 segundos y debe tratarse como informacion privada.',
    response: 'DeliveryAttachmentUrl',
    success: 200,
    errors: [404, 503],
    noStore: true,
  },

  {
    path: '/deliveries/{id}/photo',
    method: 'post',
    operationId: 'uploadDeliveryPhoto',
    summary: 'Registrar fotografia de una entrega',
    description:
      'Rol: porter con turno vigente. Admite entregas sin unidad. Si falla la carga, la entrega existente se conserva.',
    response: 'DeliveryPhotoResult',
    success: 201,
    errors: [404, 409, 413, 503],

    body: {
      required: true,
      content: {
        'multipart/form-data': {
          schema: ref('DeliveryPhotoUpload'),
        },
      },
    },
  },

  {
    path: '/deliveries/{id}/assign',
    method: 'post',
    operationId: 'assignDelivery',
    summary: 'Asignar una entrega a una unidad',
    description:
      'Rol: porter con turno vigente. Solo permite asignar entregas sin unidad. Actualiza los adjuntos en la misma transaccion.',
    response: 'Delivery',
    success: 200,
    errors: [404, 409, 503],
    body: jsonBody('DeliveryAssign'),
  },

  {
    path: '/deliveries/{id}/notify',
    method: 'post',
    operationId: 'notifyDelivery',
    summary: 'Notificar una entrega',
    description:
      'Rol: porter con turno vigente. Requiere unidad asignada. Cambia el estado a notificado para la bandeja in-app.',
    response: 'Delivery',
    success: 200,
    errors: [404, 409, 503],
    body: jsonBody('DeliveryNotify', false),
  },

  {
    path: '/deliveries/{id}/pickup',
    method: 'post',
    operationId: 'pickupDelivery',
    summary: 'Registrar retiro mediante codigo o firma',
    description:
      'Rol: porter con turno vigente. La persona debe ser elegible. Sin cuenta habilitada: PICKUP_SIGNATURE_REQUIRED (409), utilizar firma; no consume intentos de codigo. Codigo incorrecto: INVALID_PICKUP_CODE (400). Cinco intentos incorrectos: PICKUP_CODE_LOCKED (429). El bloqueo dura 15 minutos. Para firma, enviar multipart/form-data. Si falla Storage, no se completa el retiro.',
    response: 'Delivery',
    success: 200,
    errors: [404, 409, 413, 429, 503],

    body: {
      required: true,

      content: {
        'application/json': {
          schema: ref('DeliveryPickupByCode'),
        },

        'multipart/form-data': {
          schema: ref('DeliveryPickupBySignature'),
        },
      },
    },
  },
];

function buildOperation(
  route: Route,
): Operation {
  const parameters: Parameters = [];

  for (const match of route.path.matchAll(
    /\{([^}]+)\}/g,
  )) {
    parameters.push({
      name: match[1],
      in: 'path',
      required: true,
      schema: uuid,
    });
  }

  parameters.push(
    ...(route.query ?? []),
  );

  const responses: Operation['responses'] = {
    [route.success]: {
      description: 'Operacion exitosa',

      content: {
        'application/json': {
          schema: ref(route.response),
        },
      },

      ...(route.noStore
        ? {
          headers: {
            'Cache-Control': {
              schema: {
                type: 'string' as const,
                enum: ['no-store'],
              },
            },
          },
        }
        : {}),
    },
  };

  for (const code of [
    400,
    401,
    403,
    ...(route.errors ?? []),
  ]) {
    responses[code] = {
      description: errorDescriptions[code],

      content: {
        'application/json': {
          schema: ref('DeliveryApiError'),
        },
      },
    };
  }

  return {
    operationId: route.operationId,
    tags: ['Deliveries'],
    summary: route.summary,
    description: route.description,
    security: [{ bearer: [] }],
    parameters,
    responses,

    ...(route.body
      ? {
        requestBody: route.body,
      }
      : {}),
  };
}

export function applyDeliveriesOpenApi(
  document: OpenAPIObject,
): void {
  document.components ??= {};
  document.components.schemas ??= {};

  for (const [name, schema] of Object.entries(
    schemas,
  )) {
    document.components.schemas[name] =
      structuredClone(schema);
  }

  for (const route of routes) {
    const registered =
      document.paths[route.path];

    const operation =
      registered?.[route.method];

    if (!registered || !operation) {
      throw new Error(
        `Operacion Deliveries no registrada: ${route.method} ${route.path}`,
      );
    }

    registered[route.method] = {
      ...operation,
      ...buildOperation(route),
    };
  }
}

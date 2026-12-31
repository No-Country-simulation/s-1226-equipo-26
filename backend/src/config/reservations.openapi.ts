import type {
  OpenAPIObject,
} from '@nestjs/swagger';

type Schema = Exclude<
  NonNullable<
    NonNullable<OpenAPIObject['components']>['schemas']
  >[string],
  { $ref: string }
>;

const uuid: Schema = {
  type: 'string',
  format: 'uuid',
};

const dateTime: Schema = {
  type: 'string',
  format: 'date-time',
};

const positiveInteger: Schema = {
  type: 'integer',
  minimum: 1,
};

const spaceRuleProperties: Record<string, Schema> = {
  capacity: {
    type: 'integer',
    minimum: 1,
    maximum: 2147483647,
  },
  openingMinute: {
    type: 'integer',
    minimum: 0,
    maximum: 1439,
    description: 'Minutos desde la medianoche local',
  },
  closingMinute: {
    type: 'integer',
    minimum: 1,
    maximum: 1440,
    description:
      'Minutos desde la medianoche local. ' +
      'Un cierre inferior a la apertura indica ' +
      'una franja nocturna.',
  },
  maxDurationMinutes: {
    type: 'integer',
    minimum: 1,
    maximum: 2147483647,
  },
  minAdvanceMinutes: {
    type: 'integer',
    minimum: 0,
    maximum: 2147483647,
  },
  maxAdvanceMinutes: {
    type: 'integer',
    minimum: 1,
    maximum: 2147483647,
    description:
      'Debe ser mayor o igual a minAdvanceMinutes',
  },
};

export const spaceRulesConfigSchema: Schema = {
  type: 'object',
  additionalProperties: false,
  required: Object.keys(spaceRuleProperties),
  properties: spaceRuleProperties,
};

export const spaceSchema: Schema = {
  type: 'object',
  additionalProperties: false,

  required: [
    'id',
    'orgId',
    'buildingId',
    'name',
    'description',
    ...Object.keys(spaceRuleProperties),
    'cancellationLimitMinutes',
    'isActive',
  ],

  properties: {
    id: uuid,
    orgId: uuid,
    buildingId: uuid,
    name: { type: 'string' },
    description: {
      type: 'string',
      nullable: true,
    },
    ...spaceRuleProperties,
    cancellationLimitMinutes: {
      type: 'integer',
      minimum: 0,
    },
    isActive: { type: 'boolean' },
  },
};

export const reservationSchema: Schema = {
  type: 'object',
  additionalProperties: false,

  required: [
    'id',
    'orgId',
    'buildingId',
    'unitId',
    'spaceId',
    'reservedByPersonId',
    'startsAt',
    'endsAt',
    'guestCount',
    'status',
    'createdAt',
    'cancelledAt',
  ],

  properties: {
    id: uuid,
    orgId: uuid,
    buildingId: uuid,
    unitId: uuid,
    spaceId: uuid,
    reservedByPersonId: uuid,
    startsAt: dateTime,
    endsAt: dateTime,
    guestCount: positiveInteger,
    status: {
      type: 'string',
      enum: [
        'confirmada',
        'cancelada',
        'completada',
      ],
    },
    createdAt: dateTime,
    cancelledAt: {
      ...dateTime,
      nullable: true,
    },
  },
};

export const reservationCreateSchema: Schema = {
  type: 'object',
  additionalProperties: false,

  required: [
    'spaceId',
    'unitId',
    'startsAt',
    'endsAt',
    'guestCount',
  ],

  properties: {
    spaceId: uuid,
    unitId: uuid,
    startsAt: dateTime,
    endsAt: dateTime,
    guestCount: positiveInteger,
  },
};

export const availabilitySchema: Schema = {
  type: 'array',

  items: {
    type: 'object',
    additionalProperties: false,

    required: [
      'startsAt',
      'endsAt',
    ],

    properties: {
      startsAt: dateTime,
      endsAt: dateTime,
    },
  },
};

export const cancellationBodySchema: Schema = {
  type: 'object',
  additionalProperties: false,
  properties: {},
};

export const apiErrorSchema: Schema = {
  type: 'object',

  required: [
    'statusCode',
    'message',
  ],

  properties: {
    statusCode: {
      type: 'integer',
    },
    message: {
      type: 'string',
    },
    error: {
      type: 'string',
    },
  },
};

export const reservationCreateErrorSchema: Schema = {
  oneOf: [
    apiErrorSchema,
    {
      type: 'object',
      additionalProperties: false,
      required: [
        'code',
        'message',
      ],
      properties: {
        code: {
          type: 'string',
          enum: [
            'SPACE_CAPACITY_EXCEEDED',
            'SPACE_MAX_DURATION_EXCEEDED',
            'SPACE_MIN_ADVANCE_NOT_MET',
            'SPACE_MAX_ADVANCE_EXCEEDED',
            'SPACE_OUTSIDE_ALLOWED_HOURS',
          ],
        },
        message: {
          type: 'string',
        },
      },
    },
  ],
};

export function conflictSchema(
  codes: string[],
): Schema {
  return {
    type: 'object',

    required: [
      'code',
      'message',
    ],

    properties: {
      code: {
        type: 'string',
        enum: codes,
      },
      message: {
        type: 'string',
      },
    },
  };
}

function paginatedSchema(
  item: Schema,
): Schema {
  return {
    type: 'object',
    additionalProperties: false,

    required: [
      'items',
      'total',
      'page',
      'pageSize',
    ],

    properties: {
      items: {
        type: 'array',
        items: item,
      },
      total: {
        type: 'integer',
        minimum: 0,
      },
      page: positiveInteger,
      pageSize: {
        type: 'integer',
        minimum: 1,
        maximum: 100,
      },
    },
  };
}

export const spacePageSchema =
  paginatedSchema(spaceSchema);

export const reservationPageSchema =
  paginatedSchema(reservationSchema);

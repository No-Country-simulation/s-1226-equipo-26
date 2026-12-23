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

export const spaceSchema: Schema = {
  type: 'object',
  additionalProperties: false,

  required: [
    'id',
    'orgId',
    'buildingId',
    'name',
    'description',
    'capacity',
    'minAdvanceMinutes',
    'maxDurationMinutes',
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
    capacity: positiveInteger,
    minAdvanceMinutes: {
      type: 'integer',
      minimum: 0,
    },
    maxDurationMinutes: positiveInteger,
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

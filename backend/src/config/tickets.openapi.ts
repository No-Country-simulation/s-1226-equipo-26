import type { OpenAPIObject } from '@nestjs/swagger';

import {
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  TICKET_TYPES,
} from '../models/ticket.model.js';

export { apiErrorSchema } from './reservations.openapi.js';

type Schema = Exclude<
  NonNullable<NonNullable<OpenAPIObject['components']>['schemas']>[string],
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

const nonEmptyString: Schema = {
  type: 'string',
  minLength: 1,
};

const ticketProperties = {
  id: uuid,
  orgId: uuid,
  buildingId: uuid,
  unitId: { ...uuid, nullable: true },
  createdByPersonId: uuid,
  assignedToPersonId: { ...uuid, nullable: true },
  type: { type: 'string', enum: [...TICKET_TYPES] },
  priority: { type: 'string', enum: [...TICKET_PRIORITIES] },
  status: { type: 'string', enum: [...TICKET_STATUSES] },
  title: { type: 'string' },
  description: { type: 'string' },
  createdAt: dateTime,
  updatedAt: dateTime,
  slaDueAt: { ...dateTime, nullable: true },
  resolvedAt: { ...dateTime, nullable: true },
  slaState: {
    type: 'string',
    nullable: true,
    enum: [
      'en_plazo',
      'vencido',
      'resuelto_en_plazo',
      'resuelto_fuera_de_plazo',
    ],
  },
} satisfies Record<string, Schema>;

const ticketRequired = Object.keys(ticketProperties);

export const ticketSchema: Schema = {
  type: 'object',
  additionalProperties: false,
  required: ticketRequired,
  properties: ticketProperties,
};

// R-TIC-08: solo authorPersonId, sin authorName ni datos personales.
export const ticketCommentSchema: Schema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'authorPersonId', 'content', 'createdAt'],
  properties: {
    id: uuid,
    authorPersonId: uuid,
    content: { type: 'string' },
    createdAt: dateTime,
  },
};

export const ticketDetailSchema: Schema = {
  type: 'object',
  additionalProperties: false,
  required: [...ticketRequired, 'comments'],
  properties: {
    ...ticketProperties,
    comments: {
      type: 'array',
      items: ticketCommentSchema,
    },
  },
};

export const ticketPageSchema: Schema = {
  type: 'object',
  additionalProperties: false,
  required: ['items', 'total', 'page', 'pageSize'],
  properties: {
    items: {
      type: 'array',
      items: ticketSchema,
    },
    total: { type: 'integer', minimum: 0 },
    page: { type: 'integer', minimum: 1 },
    pageSize: { type: 'integer', minimum: 1, maximum: 100 },
  },
};

export const ticketCreateSchema: Schema = {
  type: 'object',
  additionalProperties: false,
  required: ['type', 'priority', 'title', 'description'],
  properties: {
    type: { type: 'string', enum: [...TICKET_TYPES] },
    priority: { type: 'string', enum: [...TICKET_PRIORITIES] },
    title: nonEmptyString,
    description: nonEmptyString,
    buildingId: uuid,
    unitId: uuid,
  },
};

export const ticketAssignSchema: Schema = {
  type: 'object',
  additionalProperties: false,
  required: ['assignedToPersonId'],
  properties: {
    assignedToPersonId: uuid,
  },
};

export const ticketStatusSchema: Schema = {
  type: 'object',
  additionalProperties: false,
  required: ['status'],
  properties: {
    status: { type: 'string', enum: [...TICKET_STATUSES] },
  },
};

export const ticketCommentCreateSchema: Schema = {
  type: 'object',
  additionalProperties: false,
  required: ['content'],
  properties: {
    content: nonEmptyString,
  },
};

export const ticketCommentCreatedSchema: Schema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'ticketId', 'authorPersonId', 'content', 'createdAt'],
  properties: {
    id: uuid,
    ticketId: uuid,
    authorPersonId: uuid,
    content: { type: 'string' },
    createdAt: dateTime,
  },
};

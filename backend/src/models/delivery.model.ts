import { BadRequestException } from '@nestjs/common';

import { DeliveryStatus } from '../generated/prisma/enums.js';

import {
  readObject,
  readPagination,
  readUuid,
  readText,
} from './core-validation.model.js';

export type DeliveryView =
  | 'all'
  | 'pending'
  | 'picked_up_today';

export interface DeliveryFilters {
  buildingId?: string;
  unitId?: string;
  status?: DeliveryStatus;
  view: DeliveryView;
  page: number;
  pageSize: number;
  skip: number;
}

const deliveryStatuses = {
  recibido: DeliveryStatus.RECEIVED,
  notificado: DeliveryStatus.NOTIFIED,
  retirado: DeliveryStatus.PICKED_UP,
} as const;

export function parseDeliveryFilters(
  value: unknown,
): DeliveryFilters {
  const data = readObject(value, [
    'buildingId',
    'unitId',
    'status',
    'view',
    'page',
    'pageSize',
  ]);

  const pagination = readPagination({
    page: data.page,
    pageSize: data.pageSize,
  });

  const view = data.view ?? 'all';

  if (
    view !== 'all' &&
    view !== 'pending' &&
    view !== 'picked_up_today'
  ) {
    throw new BadRequestException(
      'Vista de entregas invalida',
    );
  }

  let status: DeliveryStatus | undefined;

  if (data.status !== undefined) {
    if (
      data.status !== 'recibido' &&
      data.status !== 'notificado' &&
      data.status !== 'retirado'
    ) {
      throw new BadRequestException(
        'Estado de entrega invalido',
      );
    }

    status = deliveryStatuses[data.status];
  }

  if (view !== 'all' && status !== undefined) {
    throw new BadRequestException(
      'No se puede combinar status con una vista especifica',
    );
  }

  return {
    page: pagination.page,
    pageSize: pagination.pageSize,
    skip: pagination.skip,

    buildingId:
      data.buildingId === undefined
        ? undefined
        : readUuid(data.buildingId, 'buildingId'),

    unitId:
      data.unitId === undefined
        ? undefined
        : readUuid(data.unitId, 'unitId'),

    status,
    view,
  };
}

export interface DeliveryCreateInput {
  buildingId: string;
  unitId: string | null;
  type: string | null;
  carrier: string | null;
  trackingNumber: string | null;
  description: string | null;
}

export interface DeliveryAssignInput {
  unitId: string;
}

export interface DeliveryPickupCodeInput {
  method: 'code';
  personId: string;
  code: string;
}
export interface DeliveryPickupSignatureInput {
  method: 'signature';
  personId: string;
}

export type DeliveryPickupInput =
  | DeliveryPickupCodeInput
  | DeliveryPickupSignatureInput;


function readOptionalText(
  value: unknown,
  field: string,
  maxLength: number,
): string | null {
  if (value === undefined || value === null) {
    return null;
  }

  const text = readText(value, field);

  if (text.length > maxLength) {
    throw new BadRequestException(
      `${field} no puede superar ${maxLength} caracteres`,
    );
  }

  return text;
}

export function parseDeliveryCreate(
  value: unknown,
): DeliveryCreateInput {
  const data = readObject(value, [
    'buildingId',
    'unitId',
    'type',
    'carrier',
    'trackingNumber',
    'description',
  ]);

  return {
    buildingId: readUuid(
      data.buildingId,
      'buildingId',
    ),

    unitId:
      data.unitId === undefined ||
      data.unitId === null
        ? null
        : readUuid(data.unitId, 'unitId'),

    type: readOptionalText(
      data.type,
      'type',
      80,
    ),

    carrier: readOptionalText(
      data.carrier,
      'carrier',
      120,
    ),

    trackingNumber: readOptionalText(
      data.trackingNumber,
      'trackingNumber',
      120,
    ),

    description: readOptionalText(
      data.description,
      'description',
      1000,
    ),
  };
}

export function parseDeliveryAssign(
  value: unknown,
): DeliveryAssignInput {
  const data = readObject(value, [
    'unitId',
  ]);

  return {
    unitId: readUuid(data.unitId, 'unitId'),
  };
}

export function validateDeliveryNotifyBody(
  value: unknown,
): void {
  if (value !== undefined) {
    readObject(value, []);
  }
}

export function parseDeliveryPickupCode(
  value: unknown,
): DeliveryPickupCodeInput {
  const data = readObject(value, [
    'method',
    'personId',
    'code',
  ]);

  if (data.method !== 'code') {
    throw new BadRequestException(
      'Metodo de retiro invalido para esta operacion',
    );
  }

  if (
    typeof data.code !== 'string' ||
    data.code.length !== 6 ||
    !/^[0-9]{6}$/.test(data.code)
  ) {
    throw new BadRequestException(
      'El codigo debe contener seis digitos',
    );
  }

  return {
    method: 'code',
    personId: readUuid(
      data.personId,
      'personId',
    ),
    code: data.code,
  };
}

export function parseDeliveryPickup(
  value: unknown,
): DeliveryPickupInput {
  const data = readObject(value, [
    'method',
    'personId',
    'code',
  ]);

  if (data.method === 'signature') {
    const signature = readObject(value, [
      'method',
      'personId',
    ]);

    return {
      method: 'signature',
      personId: readUuid(
        signature.personId,
        'personId',
      ),
    };
  }

  return parseDeliveryPickupCode(value);
}

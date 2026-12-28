import { BadRequestException } from '@nestjs/common';

import { DeliveryStatus } from '../generated/prisma/enums.js';

import {
  readObject,
  readPagination,
  readUuid,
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

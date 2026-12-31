import { apiClient } from '@/shared/lib/api/client';
import type {
  ResidentDeliveryPage,
  ResidentDeliveryPageQuery,
  ResidentDeliveryPickupCode,
} from '../types/resident-delivery-api';

export const RESIDENT_DELIVERY_PAGE_SIZE = 20;

export const residentDeliveryQueryKeys = {
  all: ['resident-deliveries'] as const,
  home: (unitId: string) => ['resident-deliveries', 'home', unitId] as const,
  list: (unitId: string, view: 'pending' | 'picked-up') =>
    ['resident-deliveries', 'list', unitId, view] as const,
  pickupCode: (deliveryId: string) =>
    ['resident-deliveries', 'pickup-code', deliveryId] as const,
};

export function listResidentDeliveries(
  params: ResidentDeliveryPageQuery,
): Promise<ResidentDeliveryPage> {
  return apiClient.get<ResidentDeliveryPage>('/deliveries', {
    params: {
      unitId: params.unitId,
      page: params.page,
      pageSize: params.pageSize,
      view: params.view,
      status: params.status,
    },
  });
}

export function getResidentDeliveryPickupCode(
  deliveryId: string,
): Promise<ResidentDeliveryPickupCode> {
  return apiClient.get<ResidentDeliveryPickupCode>(
    `/deliveries/${encodeURIComponent(deliveryId)}/pickup-code`,
  );
}

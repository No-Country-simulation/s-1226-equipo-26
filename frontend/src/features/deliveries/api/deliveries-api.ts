import { apiClient } from '@/shared/lib/api/client';
import type {
  CreateDeliveryInput, Delivery, DeliveryUnit, DeliveryView, Page, PickupInput, UploadResult,
} from '../types/delivery';

/** Provisional ED-209 contract; the backend routes are still in development. */
export const deliveriesApi = {
  list(buildingId: string, view: DeliveryView, page = 1) {
    return apiClient.get<Page<Delivery>>('/deliveries', {
      params: { buildingId, view, page, pageSize: 20 },
    });
  },

  listUnits(buildingId: string, page = 1) {
    return apiClient.get<Page<DeliveryUnit>>('/units', {
      params: { buildingId, page, pageSize: 100 },
    });
  },

  create(input: CreateDeliveryInput) {
    return apiClient.post<Delivery>('/deliveries', input);
  },

  uploadPhoto(unitId: string, file: File) {
    const form = new FormData();
    form.append('unitId', unitId);
    form.append('kind', 'photo');
    form.append('file', file);
    return apiClient.postForm<UploadResult>('/deliveries/uploads', form);
  },

  uploadSignature(deliveryId: string, file: File) {
    const form = new FormData();
    form.append('deliveryId', deliveryId);
    form.append('kind', 'signature');
    form.append('file', file);
    return apiClient.postForm<UploadResult>('/deliveries/uploads', form);
  },

  notify(deliveryId: string) {
    return apiClient.post<Delivery>(`/deliveries/${deliveryId}/notify`);
  },

  pickUp(deliveryId: string, input: PickupInput) {
    return apiClient.post<Delivery>(`/deliveries/${deliveryId}/pickup`, input);
  },
};

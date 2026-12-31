import { apiClient } from '@/shared/lib/api/client';
import type {
  CreateDeliveryInput, Delivery, DeliveryAttachment, DeliveryUnit, DeliveryView, Page, PickupInput, PickupPerson,
} from '../types/delivery';

/** ED-209 contract: docs/04-specs/deliveries-api.md. */
export const deliveriesApi = {
  list(buildingId: string, view: DeliveryView, page = 1) {
    return apiClient.get<Page<Delivery>>('/deliveries', { params: { buildingId, view, page, pageSize: 20 } });
  },
  listUnits(buildingId: string, page = 1) {
    return apiClient.get<Page<DeliveryUnit>>('/units', { params: { buildingId, page, pageSize: 100 } });
  },
  create(input: CreateDeliveryInput) { return apiClient.post<Delivery>('/deliveries', input); },
  assign(deliveryId: string, unitId: string) {
    return apiClient.post<Delivery>(`/deliveries/${deliveryId}/assign`, { unitId });
  },
  uploadPhoto(deliveryId: string, file: File) {
    const form = new FormData();
    form.append('photo', file);
    return apiClient.postForm<DeliveryAttachment>(`/deliveries/${deliveryId}/photo`, form);
  },
  attachments(deliveryId: string) {
    return apiClient.get<{ items: DeliveryAttachment[] }>(`/deliveries/${deliveryId}/attachments`);
  },
  attachmentUrl(deliveryId: string, attachmentId: string) {
    return apiClient.get<{ url: string; expiresIn: number }>(`/deliveries/${deliveryId}/attachments/${attachmentId}/url`);
  },
  eligible(deliveryId: string) {
    return apiClient.get<{ items: PickupPerson[] }>(`/deliveries/${deliveryId}/pickup-eligible`);
  },
  notify(deliveryId: string) { return apiClient.post<Delivery>(`/deliveries/${deliveryId}/notify`); },
  pickUp(deliveryId: string, input: PickupInput) {
    if (input.method === 'code') return apiClient.post<Delivery>(`/deliveries/${deliveryId}/pickup`, input);
    const form = new FormData();
    form.append('method', 'signature');
    form.append('personId', input.personId);
    form.append('signature', input.signature);
    return apiClient.postForm<Delivery>(`/deliveries/${deliveryId}/pickup`, form);
  },
};

export type DeliveryStatus = 'recibido' | 'notificado' | 'retirado';
export type DeliveryView = 'pending' | 'picked-up-today';
export type PickupMethod = 'code' | 'signature';

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Delivery {
  id: string;
  buildingId: string;
  unitId: string;
  unitCode: string;
  type: string;
  carrier: string | null;
  trackingNumber: string | null;
  description?: string | null;
  status: DeliveryStatus;
  receivedAt: string;
  notifiedAt: string | null;
  pickedUpAt: string | null;
  photoUrl: string | null;
}

export interface DeliveryUnit {
  id: string;
  orgId: string;
  buildingId: string;
  towerId: string | null;
  code: string;
  isActive: boolean;
}

export interface CreateDeliveryInput {
  unitId: string;
  type: string;
  carrier?: string;
  trackingNumber?: string;
  description?: string;
  photoUploadId?: string | null;
}

export type PickupInput =
  | { pickupMethod: 'code'; pickupCode: string; pickedUpByName: string }
  | { pickupMethod: 'signature'; signatureUploadId: string; pickedUpByName: string };

export interface UploadResult {
  uploadId: string;
  previewUrl: string;
}

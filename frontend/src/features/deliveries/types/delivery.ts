export type DeliveryStatus = 'recibido' | 'notificado' | 'retirado';
export type DeliveryView = 'pending' | 'picked_up_today';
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
  unitId: string | null;
  unitCode: string | null;
  type: string | null;
  carrier: string | null;
  trackingNumber: string | null;
  description?: string | null;
  status: DeliveryStatus;
  receivedAt: string;
  notifiedAt: string | null;
  pickedUpAt: string | null;
  pickedUpByPersonName: string | null;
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
  buildingId: string;
  unitId?: string | null;
  type?: string;
  carrier?: string;
  trackingNumber?: string;
  description?: string;
}
export type PickupInput =
  | { method: 'code'; personId: string; code: string }
  | { method: 'signature'; personId: string; signature: File };
export interface PickupPerson { personId: string; fullName: string; }
export interface DeliveryAttachment {
  id: string;
  kind: 'photo' | 'signature';
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt?: string;
}

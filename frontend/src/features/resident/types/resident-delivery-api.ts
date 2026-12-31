export type ResidentDeliveryStatus = 'recibido' | 'notificado' | 'retirado';
export type ResidentDeliveryPickupMethod = 'code' | 'signature';

export interface ResidentDelivery {
  id: string;
  unitId: string | null;
  unitCode: string | null;
  type: string | null;
  description: string | null;
  carrier: string | null;
  trackingNumber: string | null;
  status: ResidentDeliveryStatus;
  receivedAt: string;
  notifiedAt: string | null;
  pickedUpAt: string | null;
  pickupMethod: ResidentDeliveryPickupMethod | null;
}

export interface ResidentDeliveryPage {
  items: ResidentDelivery[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ResidentDeliveryPickupCode {
  pickupCode: string;
}

export interface ResidentDeliveryPageQuery {
  unitId: string;
  page: number;
  pageSize: number;
  view?: 'pending';
  status?: 'retirado';
}

export interface CreateVisitOccurrence {
  validFrom: string;
  validTo: string;
  passWindow?: {
    validFrom: string;
    validTo: string;
  };
}

interface CreateVisitBase {
  unitId: string;
  visitorName: string;
  reason: string;
}

export type CreateVisitRequest = CreateVisitBase &
  (
    | {
        validFrom: string;
        validTo: string;
        passWindow?: CreateVisitOccurrence['passWindow'];
        recurrence?: never;
      }
    | {
        recurrence: {
          occurrences: CreateVisitOccurrence[];
        };
        validFrom?: never;
        validTo?: never;
        passWindow?: never;
      }
  );

export type VisitStatusResponse =
  | 'programada'
  | 'en_curso'
  | 'finalizada'
  | 'vencida'
  | 'cancelada';

export type PassStatusResponse = 'emitido' | 'usado' | 'vencido' | 'revocado';

export interface CanonicalRecurrence {
  validFrom: string;
  validTo: string;
  passWindow: {
    validFrom: string;
    validTo: string;
  };
}

export interface VisitResponse {
  id: string;
  orgId: string;
  buildingId: string;
  unitId: string;
  authorizedByPersonId: string;
  visitorName: string;
  reason: string;
  validFrom: string;
  validTo: string;
  recurrence: CanonicalRecurrence | null;
  status: VisitStatusResponse;
}

export interface PassResponse {
  id: string;
  orgId: string;
  buildingId: string;
  unitId: string;
  visitId: string;
  validFrom: string;
  validTo: string;
  usedAt: string | null;
  status: PassStatusResponse;
}

export interface PassPresentation {
  pass: PassResponse;
  qrToken: string;
  manualCode: string;
}

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface PageQuery {
  page: number;
  pageSize: number;
}

export type CreatedVisitResponse = VisitResponse;
export type CreatedPassResponse = PassResponse;

export interface VisitCreatedItem {
  visit: VisitResponse;
  presentation: PassPresentation;
}

export interface VisitCreatedResponse {
  items: VisitCreatedItem[];
}

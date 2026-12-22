import type { VisitOccurrence } from './visit.dto.js';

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

export interface VisitCreatedItem {
  visit: VisitResponse;
  presentation: PassPresentation;
}

export interface VisitCreated {
  items: VisitCreatedItem[];
}

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface VisitRecord {
  id: string;
  orgId: string;
  buildingId: string;
  unitId: string;
  authorizedByPersonId: string;
  visitorName: string;
  reason: string;
  validFrom: Date | string;
  validTo: Date | string;
  recurrence: CanonicalRecurrence | null;
  status: VisitStatusResponse;
}

export interface PassRecord {
  id: string;
  orgId: string;
  buildingId: string;
  unitId: string;
  visitId: string;
  validFrom: Date | string;
  validTo: Date | string;
  usedAt: Date | string | null;
  status: PassStatusResponse;
}

function iso(value: Date | string): string {
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

/** Serializa la occurrencia efectiva al JSON canónico aprobado en plan §5.1. */
export function canonicalRecurrence(
  occurrence: VisitOccurrence,
): CanonicalRecurrence {
  return {
    validFrom: occurrence.validFrom.toISOString(),
    validTo: occurrence.validTo.toISOString(),
    passWindow: {
      validFrom: occurrence.passWindow.validFrom.toISOString(),
      validTo: occurrence.passWindow.validTo.toISOString(),
    },
  };
}

export function toVisitResponse(record: VisitRecord): VisitResponse {
  return {
    id: record.id,
    orgId: record.orgId,
    buildingId: record.buildingId,
    unitId: record.unitId,
    authorizedByPersonId: record.authorizedByPersonId,
    visitorName: record.visitorName,
    reason: record.reason,
    validFrom: iso(record.validFrom),
    validTo: iso(record.validTo),
    recurrence: record.recurrence,
    status: record.status,
  };
}

export function toPassResponse(record: PassRecord): PassResponse {
  return {
    id: record.id,
    orgId: record.orgId,
    buildingId: record.buildingId,
    unitId: record.unitId,
    visitId: record.visitId,
    validFrom: iso(record.validFrom),
    validTo: iso(record.validTo),
    usedAt: record.usedAt === null ? null : iso(record.usedAt),
    status: record.status,
  };
}

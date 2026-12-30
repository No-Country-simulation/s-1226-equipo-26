import { apiClient } from '@/shared/lib/api/client';

export interface AccessEntry {
  id: string;
  orgId: string;
  buildingId: string;
  unitId: string;
  passId: string;
  staffId: string;
  direction: 'in' | 'out';
  occurredAt: string;
  closedAt: string | null;
}

export interface InsideVisitor { entry: AccessEntry; visitorName: string }
export interface ExpectedVisit {
  id: string;
  visitorName: string;
  unitId: string;
  reason: string;
  validFrom: string;
  validTo: string;
}
export interface AccessBoard {
  buildingId: string;
  expected: ExpectedVisit[];
  inside: InsideVisitor[];
  expectedCount: number;
  insideCount: number;
}
export type CheckInInput = { buildingId: string; unitId: string } & (
  { manualCode: string; qrToken?: never } | { qrToken: string; manualCode?: never }
);

export const accessApi = {
  board: (buildingId: string, signal?: AbortSignal) =>
    apiClient.get<AccessBoard>('/porteria/board', { params: { buildingId }, signal }),
  checkIn: (input: CheckInInput) => apiClient.post<AccessEntry>('/access-events/check-in', input),
  // El contrato exige ausencia de body, ni siquiera {}.
  checkOut: (entryId: string) =>
    apiClient.post<{ entry: AccessEntry; exit: AccessEntry }>(`/access-events/${entryId}/check-out`),
};

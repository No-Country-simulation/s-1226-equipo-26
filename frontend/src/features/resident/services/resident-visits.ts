import { apiClient } from '@/shared/lib/api/client';
import type { CreateResidentPreauthorization } from '../types/resident-pass';
import type {
  CreateVisitOccurrence,
  CreateVisitRequest,
  Page,
  PageQuery,
  PassPresentation,
  PassResponse,
  VisitResponse,
  VisitCreatedResponse,
} from '../types/resident-visit-api';

export const RESIDENT_VISIT_PAGE_SIZE = 20;
export const MAX_VISIT_OCCURRENCES = 31;

export const residentVisitQueryKeys = {
  all: ['resident-visits'] as const,
  list: (unitId: string) => ['resident-visits', 'list', unitId] as const,
  home: (unitId: string) => ['resident-visits', 'home', unitId] as const,
  detail: (visitId: string) => ['resident-visits', 'detail', visitId] as const,
  passes: (visitId: string) => ['resident-visits', 'passes', visitId] as const,
  singlePass: (visitId: string) =>
    ['resident-visits', 'single-pass', visitId] as const,
  groupedPasses: (visitId: string) =>
    ['resident-visits', 'grouped-passes', visitId] as const,
  presentation: (visitId: string, passId: string) =>
    ['resident-visits', 'presentation', visitId, passId] as const,
};

function toIsoInstant(date: string, time: string): string {
  const instant = new Date(`${date}T${time}:00`);
  if (Number.isNaN(instant.getTime())) {
    throw new Error('La fecha y hora de la visita no son válidas.');
  }
  return instant.toISOString();
}

export function buildCreateVisitRequest(
  input: CreateResidentPreauthorization,
  unitId: string,
): CreateVisitRequest {
  if (!unitId) {
    throw new Error('Selecciona una unidad para crear la visita.');
  }
  if (input.passDates.length === 0) {
    throw new Error('La preautorización debe incluir al menos una fecha válida.');
  }
  if (input.passDates.length > MAX_VISIT_OCCURRENCES) {
    throw new Error(`La recurrencia no puede superar ${MAX_VISIT_OCCURRENCES} pases.`);
  }

  const base = {
    unitId,
    visitorName: input.visitorName,
    reason: input.reason,
  };
  const occurrences: CreateVisitOccurrence[] = input.passDates.map(({ date }) => ({
    validFrom: toIsoInstant(date, input.startTime),
    validTo: toIsoInstant(date, input.endTime),
  }));

  if (input.recurring) {
    return {
      ...base,
      recurrence: { occurrences },
    };
  }

  const occurrence = occurrences[0];
  if (!occurrence) {
    throw new Error('No se pudo generar el horario de la visita.');
  }

  return {
    ...base,
    ...occurrence,
  };
}

export function createResidentVisit(
  request: CreateVisitRequest,
): Promise<VisitCreatedResponse> {
  return apiClient.post<VisitCreatedResponse>('/visits', request);
}

export function listResidentVisits(
  params: PageQuery & { unitId?: string },
): Promise<Page<VisitResponse>> {
  return apiClient.get<Page<VisitResponse>>('/visits', {
    params: {
      page: params.page,
      pageSize: params.pageSize,
      unitId: params.unitId,
    },
  });
}

export function getResidentVisit(visitId: string): Promise<VisitResponse> {
  return apiClient.get<VisitResponse>(`/visits/${encodeURIComponent(visitId)}`);
}

export function listResidentVisitPasses(
  visitId: string,
  params: PageQuery,
): Promise<Page<PassResponse>> {
  return apiClient.get<Page<PassResponse>>(
    `/visits/${encodeURIComponent(visitId)}/passes`,
    {
      params: {
        page: params.page,
        pageSize: params.pageSize,
      },
    },
  );
}

export function getResidentPassPresentation(
  visitId: string,
  passId: string,
): Promise<PassPresentation> {
  return apiClient.get<PassPresentation>(
    `/visits/${encodeURIComponent(visitId)}/passes/${encodeURIComponent(passId)}`,
  );
}

export function cancelResidentVisit(visitId: string): Promise<VisitResponse> {
  return apiClient.post<VisitResponse>(
    `/visits/${encodeURIComponent(visitId)}/cancel`,
  );
}

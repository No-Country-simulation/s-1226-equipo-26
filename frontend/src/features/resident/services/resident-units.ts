import { apiClient } from '@/shared/lib/api/client';

export interface ResidentUnit {
  id: string;
  code: string;
  buildingId: string;
  buildingName: string;
  towerName: string | null;
}

export const residentUnitQueryKey = ['resident-units'] as const;

export function listResidentUnits(): Promise<ResidentUnit[]> {
  return apiClient.get<ResidentUnit[]>('/me/units');
}

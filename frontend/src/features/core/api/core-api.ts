import { apiClient } from '@/shared/lib/api/client';

// Contrato de ED-114, integrado en dev.
export interface CorePage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Building {
  id: string;
  orgId: string;
  name: string;
  address: string;
  isActive: boolean;
}

export interface Tower {
  id: string;
  buildingId: string;
  name: string;
  isActive: boolean;
}

export interface Unit {
  id: string;
  orgId: string;
  buildingId: string;
  towerId: string | null;
  code: string;
  isActive: boolean;
}

export interface Person {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  isActive: boolean;
}

export interface Membership {
  id: string;
  unitId: string;
  personId: string;
  personName: string;
  role: 'owner' | 'tenant';
  validFrom: string;
  validTo: string | null;
}

export interface Staff {
  id: string;
  buildingId: string;
  personId: string;
  personName: string;
  position: string;
  isActive: boolean;
}

export interface Shift {
  id: string;
  staffId: string;
  startsAt: string;
  endsAt: string;
}

export interface CoreListParams {
  page?: number;
  pageSize?: number;
  q?: string;
}

export const coreApi = {
  listBuildings: (params: CoreListParams = {}) =>
    apiClient.get<CorePage<Building>>('/buildings', { params: { ...params } }),

  createBuilding: (input: { name: string; address: string; towers: string[] }) =>
    apiClient.post<Building>('/buildings', input),

  updateBuilding: (id: string, input: { name?: string; address?: string }) =>
    apiClient.patch<Building>(`/buildings/${id}`, input),

  listTowers: (buildingId: string) =>
    apiClient.get<Tower[]>(`/buildings/${buildingId}/towers`),

  createTower: (buildingId: string, name: string) =>
    apiClient.post<Tower>(`/buildings/${buildingId}/towers`, { name }),

  listUnits: (params: CoreListParams & { buildingId?: string } = {}) =>
    apiClient.get<CorePage<Unit>>('/units', { params: { ...params } }),

  createUnit: (input: { buildingId: string; towerId: string | null; code: string }) =>
    apiClient.post<Unit>('/units', input),

  updateUnit: (id: string, input: { code?: string; isActive?: boolean }) =>
    apiClient.patch<Unit>(`/units/${id}`, input),

  listPeople: (params: CoreListParams & { buildingId?: string } = {}) =>
    apiClient.get<CorePage<Person>>('/people', { params: { ...params } }),

  createPerson: (input: { fullName: string; email: string | null; phone: string | null }) =>
    apiClient.post<Person>('/people', input),

  updatePerson: (id: string, input: { fullName?: string; email?: string | null; phone?: string | null; isActive?: boolean }) =>
    apiClient.patch<Person>(`/people/${id}`, input),

  listMemberships: (unitId: string, params: Pick<CoreListParams, 'page' | 'pageSize'> = {}) =>
    apiClient.get<CorePage<Membership>>(`/units/${unitId}/memberships`, { params }),

  createMembership: (unitId: string, input: { personId: string; role: 'owner' | 'tenant'; validFrom: string; validTo: string | null }) =>
    apiClient.post<Membership>(`/units/${unitId}/memberships`, input),

  updateMembershipValidity: (unitId: string, membershipId: string, input: { validFrom: string; validTo: string | null }) =>
    apiClient.patch<Membership>(`/units/${unitId}/memberships/${membershipId}`, input),

  listStaff: (params: CoreListParams & { buildingId?: string } = {}) =>
    apiClient.get<CorePage<Staff>>('/staff', { params: { ...params } }),

  createStaff: (input: { buildingId: string; personId: string; position: string }) =>
    apiClient.post<Staff>('/staff', input),

  updateStaff: (id: string, input: { position?: string; isActive?: boolean }) =>
    apiClient.patch<Staff>(`/staff/${id}`, input),

  listShifts: (staffId: string, params: Pick<CoreListParams, 'page' | 'pageSize'> = {}) =>
    apiClient.get<CorePage<Shift>>(`/staff/${staffId}/shifts`, { params }),

  createShift: (staffId: string, input: { startsAt: string; endsAt: string }) =>
    apiClient.post<Shift>(`/staff/${staffId}/shifts`, input),

  updateShift: (staffId: string, shiftId: string, input: { startsAt?: string; endsAt?: string }) =>
    apiClient.patch<Shift>(`/staff/${staffId}/shifts/${shiftId}`, input),
};

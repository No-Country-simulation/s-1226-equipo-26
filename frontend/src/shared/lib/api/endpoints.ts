import { apiClient } from './client';

export interface HealthResponse {
  status: string;
  database: 'up' | 'down';
}

export const endpoints = {
  health: {
    check: () => apiClient.get<HealthResponse>('/health'),
  },
};

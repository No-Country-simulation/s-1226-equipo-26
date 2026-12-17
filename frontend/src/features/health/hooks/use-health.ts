import { useQuery } from '@tanstack/react-query';
import { endpoints, type HealthResponse } from '@/shared/lib/api';

export function useHealth() {
  return useQuery<HealthResponse>({
    queryKey: ['health'],
    queryFn: () => endpoints.health.check(),
    refetchInterval: 30000, // Revalida cada 30 segundos
  });
}

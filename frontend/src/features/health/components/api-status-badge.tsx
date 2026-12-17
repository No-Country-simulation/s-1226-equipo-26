'use client';

import { useHealth } from '../hooks/use-health';

export function ApiStatusBadge() {
  const { data, isLoading, isError, error, refetch, isFetching } = useHealth();

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 rounded-full border border-border bg-muted/50 px-3 py-1 text-xs text-muted-foreground">
        <span className="h-2 w-2 animate-pulse rounded-full bg-amber-500" />
        <span>Verificando conexión con API...</span>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="flex items-center gap-2 rounded-full border border-destructive/30 bg-destructive/10 px-3 py-1 text-xs text-destructive">
        <span className="h-2 w-2 rounded-full bg-destructive" />
        <span>API no disponible ({error instanceof Error ? error.message : 'Error'})</span>
        <button
          onClick={() => refetch()}
          className="ml-1 font-medium underline underline-offset-2 hover:opacity-80"
        >
          Reintentar
        </button>
      </div>
    );
  }

  const isHealthy = data?.status === 'ok' && data?.database === 'up';

  return (
    <div className="flex items-center gap-2 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-3 py-1 text-xs text-emerald-700 dark:text-emerald-400">
      <span className={`h-2 w-2 rounded-full ${isHealthy ? 'bg-emerald-500' : 'bg-amber-500'} ${isFetching ? 'animate-ping' : ''}`} />
      <span>
        API: <strong>{data?.status}</strong> · Base de datos: <strong>{data?.database}</strong>
      </span>
    </div>
  );
}

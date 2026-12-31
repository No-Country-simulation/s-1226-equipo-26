import type { SupabaseClient } from '@supabase/supabase-js';

export type BoardConnection = 'connecting' | 'live' | 'reconnecting' | 'offline' | 'paused';

/** Los mensajes solo invalidan la lectura HTTP autorizada; nunca forman filas de UI. */
export function watchBuildingAccess(
  client: SupabaseClient,
  buildingId: string,
  onChange: () => void,
  onStatus: (status: 'SUBSCRIBED' | 'CHANNEL_ERROR' | 'TIMED_OUT' | 'CLOSED') => void,
) {
  let active = true;
  const filter = `building_id=eq.${buildingId}`;
  const changed = () => { if (active) onChange(); };
  const channel = client.channel(`porteria-board:${buildingId}`, {
    config: { postgres_changes_options: { wait: true } },
  })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'access_events', filter }, changed)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'access_events', filter }, changed)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'events', filter }, changed)
    .subscribe((status) => { if (active) onStatus(status); });

  return () => { active = false; void client.removeChannel(channel); };
}

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '@/shared/lib/api/client';
import { supabase } from '@/shared/lib/supabase/client';
import { accessApi, type AccessBoard } from '../api/access-api';
import { watchBuildingAccess, type BoardConnection } from '../api/access-realtime';
import { accessErrorMessage } from '../utils/access-errors';

interface BoardState {
  board: AccessBoard | null;
  loading: boolean;
  refreshing: boolean;
  loadError: string;
  updatedAt: string | null;
  fresh: boolean;
}

export function useAccessBoard(buildingId: string, accessToken: string | undefined) {
  const [state, setState] = useState<BoardState>({ board: null, loading: true, refreshing: false, loadError: '', updatedAt: null, fresh: false });
  const [connection, setConnection] = useState<BoardConnection>('connecting');
  const refreshImpl = useRef<() => Promise<void>>(async () => {});
  const refresh = useCallback(() => refreshImpl.current(), []);

  useEffect(() => {
    let disposed = false;
    let visible = document.visibilityState !== 'hidden';
    let online = navigator.onLine;
    let stopWatching: (() => void) | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let changeTimer: ReturnType<typeof setTimeout> | undefined;
    let retryDelay = 1000;
    let generation = 0;
    let queued = false;
    let running: Promise<void> | null = null;
    let controller: AbortController | null = null;

    // Serializa lecturas: si hay un cambio durante la consulta, la repite antes
    // de publicar el resultado. No se pisa una lectura nueva con otra antigua.
    const reload = (): Promise<void> => {
      if (disposed || !visible || !online) return Promise.resolve();
      queued = true;
      if (running) return running;
      running = (async () => {
        setState((previous) => ({ ...previous, refreshing: true }));
        while (queued && !disposed && visible && online) {
          queued = false;
          controller = new AbortController();
          try {
            const board = await accessApi.board(buildingId, controller.signal);
            if (disposed || controller.signal.aborted || !visible || !online || queued) continue;
            if (board.buildingId !== buildingId) throw new Error('Edificio inesperado');
            setState({ board, loading: false, refreshing: true, loadError: '', updatedAt: new Date().toISOString(), fresh: true });
          } catch (cause) {
            if (disposed || controller.signal.aborted) continue;
            const loadError = accessErrorMessage(cause instanceof ApiError ? cause.status : undefined,
              cause instanceof ApiError ? cause.data : undefined, 'load');
            setState((previous) => ({ ...previous, board: null, loadError, loading: false, fresh: false }));
          }
        }
      })().finally(() => {
        running = null;
        if (!disposed) setState((previous) => ({ ...previous, refreshing: false }));
      });
      return running;
    };
    refreshImpl.current = reload;

    const clearRetry = () => { if (retryTimer) clearTimeout(retryTimer); retryTimer = undefined; };
    const stop = () => {
      generation++;
      clearRetry();
      if (changeTimer) clearTimeout(changeTimer);
      changeTimer = undefined;
      stopWatching?.(); stopWatching = undefined;
    };
    const changed = () => {
      if (disposed || !visible || !online) return;
      setState((previous) => ({ ...previous, fresh: false }));
      if (running) { queued = true; return; }
      // Un check-out modifica el ingreso e inserta la salida: una sola lectura.
      if (!changeTimer) changeTimer = setTimeout(() => { changeTimer = undefined; void reload(); }, 150);
    };
    const scheduleRetry = () => {
      if (disposed || !visible || !online || retryTimer) return;
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        stopWatching?.(); stopWatching = undefined;
        void connect();
      }, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 30_000);
    };
    const connect = async () => {
      if (disposed || !visible || !online || !accessToken) return;
      const attempt = ++generation;
      try {
        await supabase.realtime.setAuth(accessToken);
        if (disposed || !visible || !online || attempt !== generation) return;
        stopWatching = watchBuildingAccess(supabase, buildingId, changed, (status) => {
          if (disposed || !visible || !online || attempt !== generation) return;
          if (status === 'SUBSCRIBED') {
            clearRetry(); retryDelay = 1000;
            setConnection('live');
            // Relee tras cada reconexión para recuperar cambios perdidos.
            void reload();
          } else {
            setConnection('reconnecting');
            scheduleRetry();
          }
        });
      } catch {
        if (!disposed && visible && online && attempt === generation) {
          setConnection('reconnecting'); scheduleRetry();
        }
      }
    };
    const resume = () => {
      if (disposed) return;
      stop();
      if (!visible) { setConnection('paused'); return; }
      if (!online) { setConnection('offline'); return; }
      setConnection('connecting');
      void reload(); void connect();
    };
    const availability = () => {
      visible = document.visibilityState !== 'hidden'; online = navigator.onLine;
      controller?.abort();
      setState((previous) => ({ ...previous, board: null, fresh: false }));
      resume();
    };
    const initial = setTimeout(resume, 0);
    // Verifica permisos/turno y vencimientos aun sin movimientos o con WS caído.
    const poll = setInterval(() => { void reload(); }, 30_000);
    window.addEventListener('online', availability);
    window.addEventListener('offline', availability);
    document.addEventListener('visibilitychange', availability);

    return () => {
      disposed = true; queued = false;
      controller?.abort(); stop();
      clearTimeout(initial); clearInterval(poll);
      window.removeEventListener('online', availability);
      window.removeEventListener('offline', availability);
      document.removeEventListener('visibilitychange', availability);
      refreshImpl.current = async () => {};
    };
  }, [buildingId, accessToken]);

  return { ...state, connection, refresh };
}

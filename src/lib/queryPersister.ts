// Асинхронный Persister для TanStack Query поверх IndexedDB (offlineStore.meta).
// Троттлит запись (~1000 мс, leading + trailing), сериализует операции через enqueueByKey,
// сбрасывает отложенную запись при уходе со страницы и по запросу (flushPersistedQueryCache)
// и отменяет её при removeClient / clearOfflineStore — не создаёт транзакций IDB на каждый
// символ и не теряет новый список книг при быстрой перезагрузке (B-27).

import type { PersistedClient, Persister } from '@tanstack/react-query-persist-client';
import { createSyncStoragePersister } from '@tanstack/query-sync-storage-persister';
import {
  deleteOfflineMeta,
  getOfflineMeta,
  hasIndexedDb,
  registerOfflineClearHook,
  setOfflineMeta,
} from './offlineStore';

const RQ_META_KEY = 'react-query-cache';
const LEGACY_LS_KEY = 'REACT_QUERY_OFFLINE_CACHE';
const THROTTLE_MS = 1000;

let activeFlush: (() => Promise<void>) | null = null;

/** Немедленно записывает отложенный снимок кэша в IndexedDB (например, сразу после создания книги). */
export function flushPersistedQueryCache(): Promise<void> {
  return activeFlush ? activeFlush() : Promise.resolve();
}

export function createIndexedDbQueryPersister(): Persister {
  if (!hasIndexedDb()) {
    activeFlush = null;
    const storage = typeof window !== 'undefined' ? window.localStorage : undefined;
    return createSyncStoragePersister({ storage });
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingClient: PersistedClient | null = null;
  let lastFlushAt = 0;

  const cancelPending = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    pendingClient = null;
  };

  registerOfflineClearHook(cancelPending);

  const flush = (): Promise<void> => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const snapshot = pendingClient;
    pendingClient = null;
    if (!snapshot) return Promise.resolve();
    lastFlushAt = Date.now();
    return setOfflineMeta(RQ_META_KEY, snapshot);
  };

  activeFlush = flush;

  if (typeof window !== 'undefined') {
    const flushNow = () => { void flush(); };
    window.addEventListener('pagehide', flushNow);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushNow();
    });
  }

  return {
    persistClient: (client: PersistedClient) => {
      pendingClient = client;
      const elapsed = Date.now() - lastFlushAt;
      if (elapsed >= THROTTLE_MS) {
        void flush();
        return;
      }
      if (!timer) {
        timer = setTimeout(() => { void flush(); }, THROTTLE_MS - elapsed);
      }
    },
    restoreClient: async (): Promise<PersistedClient | undefined> => {
      const fromIdb = await getOfflineMeta<PersistedClient>(RQ_META_KEY);
      if (fromIdb) return fromIdb;

      // Одноразовая миграция кэша из старого localStorage, чтобы не терять данные после обновления.
      try {
        if (typeof localStorage === 'undefined') return undefined;
        const legacyRaw = localStorage.getItem(LEGACY_LS_KEY);
        if (!legacyRaw) return undefined;
        const parsed = JSON.parse(legacyRaw) as PersistedClient;
        await setOfflineMeta(RQ_META_KEY, parsed);
        localStorage.removeItem(LEGACY_LS_KEY);
        return parsed;
      } catch {
        return undefined;
      }
    },
    removeClient: async () => {
      cancelPending();
      await deleteOfflineMeta(RQ_META_KEY);
      try {
        if (typeof localStorage !== 'undefined') localStorage.removeItem(LEGACY_LS_KEY);
      } catch { /* noop */ }
    },
  };
}

// Асинхронный Persister для TanStack Query поверх IndexedDB (offlineStore.meta).
// Троттлит запись (~1000 мс), сериализует операции через enqueueByKey и отменяет
// отложенную запись при removeClient / clearOfflineStore — не создаёт транзакций IDB
// на каждый символ при наборе текста и не допускает утечки кэша при смене аккаунта.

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

export function createIndexedDbQueryPersister(): Persister {
  if (!hasIndexedDb()) {
    const storage = typeof window !== 'undefined' ? window.localStorage : undefined;
    return createSyncStoragePersister({ storage });
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingClient: PersistedClient | null = null;

  const cancelPending = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    pendingClient = null;
  };

  registerOfflineClearHook(cancelPending);

  const flush = () => {
    timer = null;
    const snapshot = pendingClient;
    pendingClient = null;
    if (snapshot) {
      void setOfflineMeta(RQ_META_KEY, snapshot);
    }
  };

  return {
    persistClient: (client: PersistedClient) => {
      pendingClient = client;
      if (!timer) {
        timer = setTimeout(flush, THROTTLE_MS);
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

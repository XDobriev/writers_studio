// Асинхронный Persister для TanStack Query поверх IndexedDB (offlineStore.meta)
// с fallback в localStorage. Троттлит запись (~1000 мс, leading + trailing),
// сериализует операции IDB через enqueueByKey, сбрасывает отложенную запись при уходе
// со страницы и по запросу (flushPersistedQueryCache) и отменяет её при removeClient /
// clearOfflineStore — не создаёт транзакций на каждый символ и не теряет новый список
// книг при быстрой перезагрузке (B-27).

import type { PersistedClient, Persister } from '@tanstack/react-query-persist-client';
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
let lifecycleBound = false;

/** Немедленно записывает отложенный снимок кэша на диск (например, сразу после создания книги). */
export function flushPersistedQueryCache(): Promise<void> {
  return activeFlush ? activeFlush() : Promise.resolve();
}

function bindLifecycleFlushOnce(): void {
  if (lifecycleBound || typeof window === 'undefined') return;
  lifecycleBound = true;
  const flushNow = () => { void flushPersistedQueryCache(); };
  window.addEventListener('pagehide', flushNow);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushNow();
  });
}

export function createIndexedDbQueryPersister(): Persister {
  const useIdb = hasIndexedDb();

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

  const writeSnapshot = (snapshot: PersistedClient): Promise<void> => {
    if (useIdb) return setOfflineMeta(RQ_META_KEY, snapshot);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LEGACY_LS_KEY, JSON.stringify(snapshot));
      }
    } catch { /* квота или приватный режим */ }
    return Promise.resolve();
  };

  const flush = (): Promise<void> => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const snapshot = pendingClient;
    pendingClient = null;
    if (!snapshot) return Promise.resolve();
    lastFlushAt = Date.now();
    return writeSnapshot(snapshot);
  };

  activeFlush = flush;
  bindLifecycleFlushOnce();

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
      if (useIdb) {
        const fromIdb = await getOfflineMeta<PersistedClient>(RQ_META_KEY);
        if (fromIdb) return fromIdb;
      }

      // Одноразовая миграция кэша из старого localStorage (или прямое чтение без IndexedDB).
      try {
        if (typeof localStorage === 'undefined') return undefined;
        const legacyRaw = localStorage.getItem(LEGACY_LS_KEY);
        if (!legacyRaw) return undefined;
        const parsed = JSON.parse(legacyRaw) as PersistedClient;
        if (useIdb) {
          await setOfflineMeta(RQ_META_KEY, parsed);
          localStorage.removeItem(LEGACY_LS_KEY);
        }
        return parsed;
      } catch {
        return undefined;
      }
    },
    removeClient: async () => {
      cancelPending();
      if (useIdb) await deleteOfflineMeta(RQ_META_KEY);
      try {
        if (typeof localStorage !== 'undefined') localStorage.removeItem(LEGACY_LS_KEY);
      } catch { /* noop */ }
    },
  };
}

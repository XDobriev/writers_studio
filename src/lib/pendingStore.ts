// Одна запись, которая ждёт в этом браузере, пока человек входит. На сервер отсюда ничего не уходит.
// Базы отдельные от `avtorstudio-offline`: та чистится, когда на устройстве появляется новый владелец,
// то есть ровно в момент регистрации.

const KEY = 'current';

export interface PendingStore<T> {
  /** `false` — браузер не дал сохранить. */
  save: (value: T) => Promise<boolean>;
  load: () => Promise<T | null>;
  clear: () => Promise<void>;
  /** Стереть просроченное, даже если за ним не вернулись. Базу заново не создаёт. */
  dropExpired: () => Promise<void>;
}

type Run = <R>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<R>) => Promise<R>;

/** Одно действие с хранилищем в своей базе. Отклоняется, если браузер не даёт IndexedDB. */
export function idbStore(dbName: string, storeName: string): Run {
  return (mode, action) =>
    new Promise((resolve, reject) => {
      const open = indexedDB.open(dbName, 1);
      open.onupgradeneeded = () => { open.result.createObjectStore(storeName); };
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        try {
          const tx = db.transaction(storeName, mode);
          const request = action(tx.objectStore(storeName));
          tx.oncomplete = () => { db.close(); resolve(request.result); };
          tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
        } catch (e) {
          db.close();
          reject(e);
        }
      };
    });
}

export function pendingStore<T extends object>(dbName: string, storeName: string, ttlMs: number): PendingStore<T> {
  type Saved = T & { savedAt: number };
  const run = idbStore(dbName, storeName);

  const clear = async () => {
    try {
      await run('readwrite', (store) => store.delete(KEY));
    } catch { /* хранилища нет — стирать нечего */ }
  };

  const load = async () => {
    try {
      const record = await run<Saved | undefined>('readonly', (store) => store.get(KEY));
      if (!record) return null;
      if (Date.now() - record.savedAt > ttlMs) {
        await clear();
        return null;
      }
      return record;
    } catch {
      return null;
    }
  };

  return {
    clear,
    load,
    async dropExpired() {
      try {
        const bases = await indexedDB.databases();
        if (bases.some((base) => base.name === dbName)) await load();
      } catch { /* хранилища нет — стирать нечего */ }
    },
    async save(value) {
      try {
        await run('readwrite', (store) => store.put({ ...value, savedAt: Date.now() }, KEY));
        return true;
      } catch {
        return false;
      }
    },
  };
}

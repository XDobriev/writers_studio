// Рукопись, открытая в калькуляторе до входа: ждёт в этом браузере, пока человек регистрируется,
// и открывается в окне импорта на полке. На сервер отсюда ничего не уходит.
// База отдельная: `avtorstudio-offline` чистится, когда на устройстве появляется новый владелец,
// то есть ровно в момент регистрации.

const DB_NAME = 'avtorstudio-pending';
const STORE = 'manuscript';
const KEY = 'current';
const TTL_MS = 24 * 60 * 60 * 1000;

interface PendingRecord {
  name: string;
  type: string;
  data: ArrayBuffer;
  savedAt: number;
}

function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => { open.result.createObjectStore(STORE); };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction(STORE, mode);
        const request = action(tx.objectStore(STORE));
        tx.oncomplete = () => { db.close(); resolve(request.result); };
        tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
      } catch (e) {
        db.close();
        reject(e);
      }
    };
  });
}

/** `false` — браузер не дал сохранить файл: после входа его придётся выбрать ещё раз. */
export async function savePendingManuscript(file: File): Promise<boolean> {
  try {
    const record: PendingRecord = {
      name: file.name, type: file.type, data: await file.arrayBuffer(), savedAt: Date.now(),
    };
    await run('readwrite', (store) => store.put(record, KEY));
    return true;
  } catch {
    return false;
  }
}

export async function loadPendingManuscript(): Promise<File | null> {
  try {
    const record = await run<PendingRecord | undefined>('readonly', (store) => store.get(KEY));
    if (!record) return null;
    if (Date.now() - record.savedAt > TTL_MS) {
      await clearPendingManuscript();
      return null;
    }
    return new File([record.data], record.name, { type: record.type });
  } catch {
    return null;
  }
}

export async function clearPendingManuscript(): Promise<void> {
  try {
    await run('readwrite', (store) => store.delete(KEY));
  } catch { /* хранилища нет — стирать нечего */ }
}

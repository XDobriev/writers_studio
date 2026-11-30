// Локальное хранилище для офлайн-режима (IndexedDB с fallback в память).
//
// Зачем не localStorage:
// - localStorage ограничен ~5 МБ и синхронен — тексты всех глав книги туда не влезут.
// - IndexedDB держит сотни мегабайт асинхронно и переживает закрытие вкладки/браузера.
//
// Хранилища:
// - chapters: тексты глав книги для мгновенного переключения без сети.
// - outbox: персистентная очередь правок (главы и черновики сцен), схлопывается по ключу сущности.
// - meta: служебные данные (владелец кэша, статус предзагрузки книги).

import { useEffect, useState } from 'react';
import type { ChapterPatch } from './chapters';
import type { DraftScenePatch } from './draftScenes';
import { clearAllDrafts } from './chapterDrafts';

const DB_NAME = 'avtorstudio-offline';
const DB_VERSION = 1;
const STORE_CHAPTERS = 'chapters';
const STORE_OUTBOX = 'outbox';
const STORE_META = 'meta';

const OFFLINE_OUTBOX_EVENT = 'as-offline-outbox-change';

interface CachedChapterRecord {
  id: string;
  bookId: string;
  content: string;
  updatedAt: string | null;
  cachedAt: number;
}

export type OutboxItem =
  | {
      id: string;
      kind: 'chapter_update';
      entityId: string;
      bookId: string;
      patch: ChapterPatch;
      baseUpdatedAt: string | null;
      queuedAt: number;
    }
  | {
      id: string;
      kind: 'draft_update';
      entityId: string;
      bookId: string;
      patch: DraftScenePatch;
      baseUpdatedAt: null;
      queuedAt: number;
    };

interface BookOfflineMeta {
  bookId: string;
  chapterCount: number;
  preloadedAt: number;
}

interface MetaRecord {
  key: string;
  value: unknown;
}

// Fallback в память для окружений без IndexedDB (приватный режим старых браузеров, jsdom).
const memChapters = new Map<string, CachedChapterRecord>();
const memOutbox = new Map<string, OutboxItem>();
const memMeta = new Map<string, unknown>();

// Синхронный индекс ключей outbox в текущей вкладке — нужен для избежания лишних
// событий при обновлении уже стоящей в очереди главы и для быстрой проверки в recovery.
const knownOutboxKeys = new Set<string>();

// Пер-ключевая сериализация записей в outbox, чтобы replace/remove не обогнали upsert.
const keyChains = new Map<string, Promise<void>>();

// Барьер проверки владельца (ensureOfflineStoreOwner): операции ждут завершения возможной очистки.
let ownerBarrier: Promise<void> = Promise.resolve();

// Флаг здоровья записи в IndexedDB: падает в false при QuotaExceededError или отказе IDB,
// чтобы beforeunload не скрывал предупреждение о несохранённых правках.
let idbWriteFailed = false;

let dbPromise: Promise<IDBDatabase | null> | null = null;

function hasIndexedDb(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

export function isOfflineStoragePersistent(): boolean {
  return !idbWriteFailed;
}

export function hasOutboxItemSync(id: string): boolean {
  return knownOutboxKeys.has(id);
}

function enqueueByKey(key: string, task: () => Promise<void>): Promise<void> {
  const prev = keyChains.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(task);
  keyChains.set(key, next);
  void next.finally(() => {
    if (keyChains.get(key) === next) keyChains.delete(key);
  });
  return next;
}

function openDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_CHAPTERS)) {
          const store = db.createObjectStore(STORE_CHAPTERS, { keyPath: 'id' });
          store.createIndex('byBook', 'bookId', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
          const store = db.createObjectStore(STORE_OUTBOX, { keyPath: 'id' });
          store.createIndex('byBook', 'bookId', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        idbWriteFailed = true;
        resolve(null);
      };
      req.onblocked = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      idbWriteFailed = true;
      resolve(null);
    }
  });
  return dbPromise;
}

function txRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function notifyOutboxChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(OFFLINE_OUTBOX_EVENT));
}

export function chapterOutboxKey(chapterId: string): string {
  return `chapter:${chapterId}`;
}

export function draftOutboxKey(draftId: string): string {
  return `draft:${draftId}`;
}

// ── Тексты глав ────────────────────────────────────────────────────

export async function getCachedChapterContent(chapterId: string): Promise<CachedChapterRecord | null> {
  await ownerBarrier;
  if (idbWriteFailed) return memChapters.get(chapterId) ?? null;
  const db = await openDb();
  if (!db) return memChapters.get(chapterId) ?? null;
  try {
    const tx = db.transaction(STORE_CHAPTERS, 'readonly');
    const row = await txRequest<CachedChapterRecord | undefined>(tx.objectStore(STORE_CHAPTERS).get(chapterId));
    return row ?? memChapters.get(chapterId) ?? null;
  } catch {
    return memChapters.get(chapterId) ?? null;
  }
}

export async function listCachedChaptersForBook(bookId: string): Promise<CachedChapterRecord[]> {
  await ownerBarrier;
  if (idbWriteFailed) {
    return Array.from(memChapters.values()).filter((r) => r.bookId === bookId);
  }
  const db = await openDb();
  if (!db) {
    return Array.from(memChapters.values()).filter((r) => r.bookId === bookId);
  }
  try {
    const tx = db.transaction(STORE_CHAPTERS, 'readonly');
    const idx = tx.objectStore(STORE_CHAPTERS).index('byBook');
    return await txRequest<CachedChapterRecord[]>(idx.getAll(bookId));
  } catch {
    return Array.from(memChapters.values()).filter((r) => r.bookId === bookId);
  }
}

export async function putCachedChapterContent(record: CachedChapterRecord): Promise<void> {
  await ownerBarrier;
  memChapters.set(record.id, record);
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_CHAPTERS, 'readwrite');
    tx.objectStore(STORE_CHAPTERS).put(record);
    await txDone(tx);
    idbWriteFailed = false;
  } catch {
    idbWriteFailed = true;
  }
}

export async function putCachedChapterContentsBulk(records: CachedChapterRecord[]): Promise<void> {
  if (records.length === 0) return;
  await ownerBarrier;
  for (const r of records) memChapters.set(r.id, r);
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_CHAPTERS, 'readwrite');
    const store = tx.objectStore(STORE_CHAPTERS);
    for (const r of records) store.put(r);
    await txDone(tx);
    idbWriteFailed = false;
  } catch {
    idbWriteFailed = true;
  }
}

export async function deleteCachedChapterContent(chapterId: string): Promise<void> {
  await ownerBarrier;
  memChapters.delete(chapterId);
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_CHAPTERS, 'readwrite');
    tx.objectStore(STORE_CHAPTERS).delete(chapterId);
    await txDone(tx);
  } catch { /* noop */ }
}

// ── Персистентная очередь синхронизации (Outbox) ───────────────────

function mergeOutboxItem(existing: OutboxItem | undefined, next: OutboxItem): OutboxItem {
  if (!existing || existing.kind !== next.kind) return next;
  if (existing.kind === 'chapter_update' && next.kind === 'chapter_update') {
    return {
      ...next,
      patch: { ...existing.patch, ...next.patch },
      // Сохраняем исходную серверную точку отсчёта для оптимистичной блокировки.
      baseUpdatedAt: existing.baseUpdatedAt ?? next.baseUpdatedAt,
      queuedAt: existing.queuedAt,
    };
  }
  if (existing.kind === 'draft_update' && next.kind === 'draft_update') {
    return {
      ...next,
      patch: { ...existing.patch, ...next.patch },
      queuedAt: existing.queuedAt,
    };
  }
  return next;
}

export function upsertOutboxItem(item: OutboxItem): Promise<void> {
  const wasKnown = knownOutboxKeys.has(item.id);
  knownOutboxKeys.add(item.id);

  return enqueueByKey(item.id, async () => {
    await ownerBarrier;
    const db = await openDb();
    if (!db) {
      memOutbox.set(item.id, mergeOutboxItem(memOutbox.get(item.id), item));
      if (!wasKnown) notifyOutboxChanged();
      return;
    }
    try {
      // get и put в одном onsuccess без await между ними — защита от TransactionInactiveError в Safari.
      const merged = await new Promise<OutboxItem>((resolve, reject) => {
        const tx = db.transaction(STORE_OUTBOX, 'readwrite');
        const store = tx.objectStore(STORE_OUTBOX);
        let resultItem = item;
        const getReq = store.get(item.id);
        getReq.onsuccess = () => {
          resultItem = mergeOutboxItem(getReq.result as OutboxItem | undefined, item);
          store.put(resultItem);
        };
        getReq.onerror = () => reject(getReq.error);
        tx.oncomplete = () => resolve(resultItem);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
      });
      memOutbox.set(item.id, merged);
      idbWriteFailed = false;
      if (!wasKnown) notifyOutboxChanged();
    } catch {
      idbWriteFailed = true;
      memOutbox.set(item.id, mergeOutboxItem(memOutbox.get(item.id), item));
      if (!wasKnown) notifyOutboxChanged();
    }
  });
}

export function replaceOutboxItem(item: OutboxItem): Promise<void> {
  const wasKnown = knownOutboxKeys.has(item.id);
  knownOutboxKeys.add(item.id);

  return enqueueByKey(item.id, async () => {
    await ownerBarrier;
    memOutbox.set(item.id, item);
    const db = await openDb();
    if (!db) {
      if (!wasKnown) notifyOutboxChanged();
      return;
    }
    try {
      const tx = db.transaction(STORE_OUTBOX, 'readwrite');
      tx.objectStore(STORE_OUTBOX).put(item);
      await txDone(tx);
      idbWriteFailed = false;
    } catch {
      idbWriteFailed = true;
    }
    if (!wasKnown) notifyOutboxChanged();
  });
}

export function removeOutboxItem(id: string): Promise<void> {
  const hadKey = knownOutboxKeys.delete(id);

  return enqueueByKey(id, async () => {
    await ownerBarrier;
    const hadMem = memOutbox.delete(id);
    const db = await openDb();
    if (!db) {
      if (hadKey || hadMem) notifyOutboxChanged();
      return;
    }
    try {
      const tx = db.transaction(STORE_OUTBOX, 'readwrite');
      tx.objectStore(STORE_OUTBOX).delete(id);
      await txDone(tx);
    } catch { /* noop */ }
    notifyOutboxChanged();
  });
}

export async function getOutboxItem(id: string): Promise<OutboxItem | null> {
  await ownerBarrier;
  if (idbWriteFailed) return memOutbox.get(id) ?? null;
  const db = await openDb();
  if (!db) return memOutbox.get(id) ?? null;
  try {
    const tx = db.transaction(STORE_OUTBOX, 'readonly');
    const row = await txRequest<OutboxItem | undefined>(tx.objectStore(STORE_OUTBOX).get(id));
    if (row) knownOutboxKeys.add(row.id);
    return row ?? memOutbox.get(id) ?? null;
  } catch {
    return memOutbox.get(id) ?? null;
  }
}

export async function listOutboxItems(bookId?: string): Promise<OutboxItem[]> {
  await ownerBarrier;
  let rows: OutboxItem[];
  const db = idbWriteFailed ? null : await openDb();
  if (!db) {
    rows = Array.from(memOutbox.values()).filter((r) => !bookId || r.bookId === bookId);
  } else {
    try {
      const tx = db.transaction(STORE_OUTBOX, 'readonly');
      const store = tx.objectStore(STORE_OUTBOX);
      rows = bookId
        ? await txRequest<OutboxItem[]>(store.index('byBook').getAll(bookId))
        : await txRequest<OutboxItem[]>(store.getAll());
      for (const r of rows) knownOutboxKeys.add(r.id);
    } catch {
      rows = Array.from(memOutbox.values()).filter((r) => !bookId || r.bookId === bookId);
    }
  }
  return rows.sort((a, b) => a.queuedAt - b.queuedAt);
}

async function countOutboxItems(bookId?: string): Promise<number> {
  await ownerBarrier;
  const db = idbWriteFailed ? null : await openDb();
  if (!db) {
    if (!bookId) return memOutbox.size;
    let n = 0;
    for (const r of memOutbox.values()) if (r.bookId === bookId) n += 1;
    return n;
  }
  try {
    const tx = db.transaction(STORE_OUTBOX, 'readonly');
    const store = tx.objectStore(STORE_OUTBOX);
    return bookId
      ? await txRequest<number>(store.index('byBook').count(bookId))
      : await txRequest<number>(store.count());
  } catch {
    if (!bookId) return memOutbox.size;
    let n = 0;
    for (const r of memOutbox.values()) if (r.bookId === bookId) n += 1;
    return n;
  }
}

// ── Служебные метаданные и изоляция пользователей ──────────────────

async function getMetaRaw<T>(key: string): Promise<T | null> {
  const db = await openDb();
  if (!db) return (memMeta.get(key) as T | undefined) ?? null;
  try {
    const tx = db.transaction(STORE_META, 'readonly');
    const row = await txRequest<MetaRecord | undefined>(tx.objectStore(STORE_META).get(key));
    return row ? (row.value as T) : null;
  } catch {
    return (memMeta.get(key) as T | undefined) ?? null;
  }
}

async function setMetaRaw(key: string, value: unknown): Promise<void> {
  memMeta.set(key, value);
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put({ key, value } satisfies MetaRecord);
    await txDone(tx);
  } catch { /* noop */ }
}

export async function setBookOfflineMeta(meta: BookOfflineMeta): Promise<void> {
  await ownerBarrier;
  await setMetaRaw(`book:${meta.bookId}`, meta);
}

async function clearStoresRaw(): Promise<void> {
  memChapters.clear();
  memOutbox.clear();
  memMeta.clear();
  knownOutboxKeys.clear();
  idbWriteFailed = false;
  clearAllDrafts();
  const db = await openDb();
  if (!db) {
    notifyOutboxChanged();
    return;
  }
  try {
    const tx = db.transaction([STORE_CHAPTERS, STORE_OUTBOX, STORE_META], 'readwrite');
    tx.objectStore(STORE_CHAPTERS).clear();
    tx.objectStore(STORE_OUTBOX).clear();
    tx.objectStore(STORE_META).clear();
    await txDone(tx);
  } catch { /* noop */ }
  notifyOutboxChanged();
}

/**
 * Гарантирует, что на общем устройстве офлайн-кэш принадлежит текущему пользователю.
 * Все чтения/записи offlineStore ждут завершения проверки, чтобы не возникло гонки.
 */
export function ensureOfflineStoreOwner(userId: string): Promise<void> {
  const check = ownerBarrier.catch(() => {}).then(async () => {
    const prev = await getMetaRaw<string>('ownerUserId');
    if (prev && prev !== userId) {
      await clearStoresRaw();
    }
    if (prev !== userId) {
      await setMetaRaw('ownerUserId', userId);
    }
  });
  ownerBarrier = check;
  return check;
}

export function clearOfflineStore(): Promise<void> {
  const op = ownerBarrier.catch(() => {}).then(() => clearStoresRaw());
  ownerBarrier = op;
  return op;
}

/** Реактивный счётчик несинхронизированных правок в очереди (для баннера и статуса). */
export function useOfflinePendingCount(bookId?: string): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    let alive = true;
    const refresh = () => {
      void countOutboxItems(bookId).then((n) => {
        if (alive) setCount(n);
      });
    };
    refresh();
    window.addEventListener(OFFLINE_OUTBOX_EVENT, refresh);
    return () => {
      alive = false;
      window.removeEventListener(OFFLINE_OUTBOX_EVENT, refresh);
    };
  }, [bookId]);

  return count;
}

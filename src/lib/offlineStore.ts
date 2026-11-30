// Локальное хранилище для офлайн-режима (IndexedDB с fallback в память).
//
// Хранилища:
// - chapters: тексты глав книги для мгновенного переключения без сети.
// - outbox: персистентная очередь правок (create / update / delete для глав, сцен и заметок)
//   со схлопыванием по ключу сущности (в т.ч. create + update → один create, create + delete → no-op).
// - meta: служебные данные (владелец кэша, статус предзагрузки книги, кэш React Query).

import { useEffect, useState } from 'react';
import type { ChapterPatch, ChapterStatus } from './chapters';
import type { DraftScenePatch } from './draftScenes';
import type { NoteKind } from './notes';
import { clearAllDrafts } from './chapterDrafts';

const DB_NAME = 'avtorstudio-offline';
const DB_VERSION = 1;
const STORE_CHAPTERS = 'chapters';
const STORE_OUTBOX = 'outbox';
const STORE_META = 'meta';

export const OFFLINE_OUTBOX_EVENT = 'as-offline-outbox-change';
const OFFLINE_CACHE_EVENT = 'as-offline-cache-change';

interface CachedChapterRecord {
  id: string;
  bookId: string;
  content: string;
  updatedAt: string | null;
  cachedAt: number;
}

interface ChapterCreatePayload {
  id: string;
  title: string;
  position: number;
  content: string;
  words: number;
  status: ChapterStatus;
  synopsis: string;
}

interface DraftCreatePayload {
  id: string;
  title: string;
  content: string;
  words: number;
  position: number;
}

interface NoteCreatePayload {
  id: string;
  kind: NoteKind;
  text: string;
  position: number;
  custom_label: string | null;
  custom_color: string | null;
  chapter_id: string | null;
}

interface NoteUpdatePatch {
  kind: NoteKind;
  text: string;
  custom_label: string | null;
  custom_color: string | null;
}

export type OutboxItem =
  | {
      id: string;
      kind: 'chapter_create';
      entityId: string;
      bookId: string;
      payload: ChapterCreatePayload;
      queuedAt: number;
    }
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
      kind: 'chapter_delete';
      entityId: string;
      bookId: string;
      queuedAt: number;
    }
  | {
      id: string;
      kind: 'draft_create';
      entityId: string;
      bookId: string;
      payload: DraftCreatePayload;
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
    }
  | {
      id: string;
      kind: 'draft_delete';
      entityId: string;
      bookId: string;
      queuedAt: number;
    }
  | {
      id: string;
      kind: 'note_create';
      entityId: string;
      bookId: string;
      payload: NoteCreatePayload;
      queuedAt: number;
    }
  | {
      id: string;
      kind: 'note_update';
      entityId: string;
      bookId: string;
      patch: NoteUpdatePatch;
      queuedAt: number;
    }
  | {
      id: string;
      kind: 'note_delete';
      entityId: string;
      bookId: string;
      queuedAt: number;
    };

export type OutboxDeleteItem = Extract<
  OutboxItem,
  { kind: 'chapter_delete' | 'draft_delete' | 'note_delete' }
>;

interface BookOfflineMeta {
  bookId: string;
  chapterCount: number;
  preloadedAt: number;
}

export interface BookOfflineStats {
  cachedChapters: number;
  totalBytes: number;
  preloadedAt: number | null;
}

interface MetaRecord {
  key: string;
  value: unknown;
}

// Fallback в память для окружений без IndexedDB (приватный режим старых браузеров, jsdom).
const memChapters = new Map<string, CachedChapterRecord>();
const memOutbox = new Map<string, OutboxItem>();
const memMeta = new Map<string, unknown>();

const knownOutboxKeys = new Set<string>();
const keyChains = new Map<string, Promise<void>>();
let ownerBarrier: Promise<void> = Promise.resolve();
let idbWriteFailed = false;
let dbPromise: Promise<IDBDatabase | null> | null = null;

export function hasIndexedDb(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

export function newClientUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Fallback RFC4122 v4 для нестандартных сред
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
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

function notifyCacheChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(OFFLINE_CACHE_EVENT));
}

export function chapterOutboxKey(chapterId: string): string {
  return `chapter:${chapterId}`;
}

export function draftOutboxKey(draftId: string): string {
  return `draft:${draftId}`;
}

export function noteOutboxKey(noteId: string): string {
  return `note:${noteId}`;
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
  const existed = memChapters.has(record.id);
  memChapters.set(record.id, record);
  const db = await openDb();
  if (!db) {
    if (!existed) notifyCacheChanged();
    return;
  }
  try {
    const tx = db.transaction(STORE_CHAPTERS, 'readwrite');
    tx.objectStore(STORE_CHAPTERS).put(record);
    await txDone(tx);
    idbWriteFailed = false;
  } catch {
    idbWriteFailed = true;
  }
  if (!existed) notifyCacheChanged();
}

export async function putCachedChapterContentsBulk(records: CachedChapterRecord[]): Promise<void> {
  if (records.length === 0) return;
  await ownerBarrier;
  for (const r of records) memChapters.set(r.id, r);
  const db = await openDb();
  if (!db) {
    notifyCacheChanged();
    return;
  }
  try {
    const tx = db.transaction(STORE_CHAPTERS, 'readwrite');
    const store = tx.objectStore(STORE_CHAPTERS);
    for (const r of records) store.put(r);
    await txDone(tx);
    idbWriteFailed = false;
  } catch {
    idbWriteFailed = true;
  }
  notifyCacheChanged();
}

export async function deleteCachedChapterContent(chapterId: string): Promise<void> {
  await ownerBarrier;
  memChapters.delete(chapterId);
  const db = await openDb();
  if (!db) {
    notifyCacheChanged();
    return;
  }
  try {
    const tx = db.transaction(STORE_CHAPTERS, 'readwrite');
    tx.objectStore(STORE_CHAPTERS).delete(chapterId);
    await txDone(tx);
  } catch { /* noop */ }
  notifyCacheChanged();
}

// ── Персистентная очередь синхронизации (Outbox) ───────────────────

function isDeleteKind(kind: OutboxItem['kind']): boolean {
  return kind === 'chapter_delete' || kind === 'draft_delete' || kind === 'note_delete';
}

function mergeOutboxItem(existing: OutboxItem | undefined, next: OutboxItem): OutboxItem {
  if (!existing) return next;

  // Защита tombstone: отложенное обновление никогда не должно воскрешать уже удалённую сущность.
  if (isDeleteKind(existing.kind) && !isCreateKind(next.kind)) {
    return existing;
  }

  // Глава, созданная в офлайне + правки текста/заголовка → остаётся один chapter_create!
  if (existing.kind === 'chapter_create' && next.kind === 'chapter_update') {
    return {
      ...existing,
      payload: {
        ...existing.payload,
        ...(next.patch.title !== undefined && { title: next.patch.title }),
        ...(next.patch.content !== undefined && { content: next.patch.content }),
        ...(next.patch.words !== undefined && { words: next.patch.words }),
        ...(next.patch.status !== undefined && { status: next.patch.status }),
        ...(next.patch.position !== undefined && { position: next.patch.position }),
        ...(next.patch.synopsis !== undefined && { synopsis: next.patch.synopsis }),
      },
    };
  }

  // Черновик сцены, созданный в офлайне + правки → один draft_create!
  if (existing.kind === 'draft_create' && next.kind === 'draft_update') {
    return {
      ...existing,
      payload: {
        ...existing.payload,
        ...(next.patch.title !== undefined && { title: next.patch.title }),
        ...(next.patch.content !== undefined && { content: next.patch.content }),
        ...(next.patch.words !== undefined && { words: next.patch.words }),
        ...(next.patch.position !== undefined && { position: next.patch.position }),
      },
    };
  }

  // Заметка, созданная в офлайне + правки → один note_create!
  if (existing.kind === 'note_create' && next.kind === 'note_update') {
    return {
      ...existing,
      payload: {
        ...existing.payload,
        kind: next.patch.kind,
        text: next.patch.text,
        custom_label: next.patch.custom_label,
        custom_color: next.patch.custom_color,
      },
    };
  }

  if (existing.kind !== next.kind) return next;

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
  if (existing.kind === 'note_update' && next.kind === 'note_update') {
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

function isCreateKind(kind: OutboxItem['kind']): boolean {
  return kind === 'chapter_create' || kind === 'draft_create' || kind === 'note_create';
}

/**
 * Постановка удаления в outbox:
 * если сущность была создана в офлайне (лежит *_create) и никогда не отправлялась на сервер,
 * просто отменяем её создание; иначе сохраняем *_delete для отправки при возврате сети.
 */
export function queueOfflineDelete(deleteItem: OutboxDeleteItem): Promise<void> {
  return enqueueByKey(deleteItem.id, async () => {
    await ownerBarrier;
    const db = await openDb();
    if (!db) {
      const existing = memOutbox.get(deleteItem.id);
      if (existing && isCreateKind(existing.kind)) {
        memOutbox.delete(deleteItem.id);
        knownOutboxKeys.delete(deleteItem.id);
      } else {
        memOutbox.set(deleteItem.id, deleteItem);
        knownOutboxKeys.add(deleteItem.id);
      }
      notifyOutboxChanged();
      return;
    }
    try {
      const cancelled = await new Promise<boolean>((resolve, reject) => {
        const tx = db.transaction(STORE_OUTBOX, 'readwrite');
        const store = tx.objectStore(STORE_OUTBOX);
        let didCancel = false;
        const getReq = store.get(deleteItem.id);
        getReq.onsuccess = () => {
          const existing = getReq.result as OutboxItem | undefined;
          if (existing && isCreateKind(existing.kind)) {
            didCancel = true;
            store.delete(deleteItem.id);
          } else {
            store.put(deleteItem);
          }
        };
        getReq.onerror = () => reject(getReq.error);
        tx.oncomplete = () => resolve(didCancel);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
      });
      if (cancelled) {
        memOutbox.delete(deleteItem.id);
        knownOutboxKeys.delete(deleteItem.id);
      } else {
        memOutbox.set(deleteItem.id, deleteItem);
        knownOutboxKeys.add(deleteItem.id);
      }
      idbWriteFailed = false;
    } catch {
      idbWriteFailed = true;
      const existing = memOutbox.get(deleteItem.id);
      if (existing && isCreateKind(existing.kind)) {
        memOutbox.delete(deleteItem.id);
        knownOutboxKeys.delete(deleteItem.id);
      } else {
        memOutbox.set(deleteItem.id, deleteItem);
        knownOutboxKeys.add(deleteItem.id);
      }
    }
    notifyOutboxChanged();
  });
}

export function replaceOutboxItem(item: OutboxItem): Promise<void> {
  knownOutboxKeys.add(item.id);

  return enqueueByKey(item.id, async () => {
    await ownerBarrier;
    memOutbox.set(item.id, item);
    const db = await openDb();
    if (!db) {
      notifyOutboxChanged();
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
    // Всегда уведомляем подписчиков (например, смена chapter_create → chapter_update разблокирует note_create).
    notifyOutboxChanged();
  });
}

/**
 * Повторяет поведение FK `notes.chapter_id ON DELETE SET NULL` для заметок в outbox,
 * когда их глава удаляется в офлайне — защищает от poison pill FK 23503.
 */
export async function detachOutboxNotesFromChapter(bookId: string, chapterId: string): Promise<void> {
  const items = await listOutboxItems(bookId);
  for (const item of items) {
    if (item.kind === 'note_create' && item.payload.chapter_id === chapterId) {
      await replaceOutboxItem({
        ...item,
        payload: { ...item.payload, chapter_id: null },
      });
    }
  }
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

// ── Служебные метаданные, статистика и изоляция пользователей ──────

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

async function deleteMetaRaw(key: string): Promise<void> {
  memMeta.delete(key);
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).delete(key);
    await txDone(tx);
  } catch { /* noop */ }
}

// Хуки, которые вызываются при очистке офлайн-хранилища (например, отмена таймера персистера).
const clearHooks = new Set<() => void>();

export function registerOfflineClearHook(cb: () => void): void {
  clearHooks.add(cb);
}

export async function getOfflineMeta<T>(key: string): Promise<T | null> {
  await ownerBarrier;
  return getMetaRaw<T>(key);
}

export function setOfflineMeta(key: string, value: unknown): Promise<void> {
  return enqueueByKey(`meta:${key}`, async () => {
    await ownerBarrier;
    await setMetaRaw(key, value);
  });
}

export function deleteOfflineMeta(key: string): Promise<void> {
  return enqueueByKey(`meta:${key}`, async () => {
    await ownerBarrier;
    await deleteMetaRaw(key);
  });
}

export async function setBookOfflineMeta(meta: BookOfflineMeta): Promise<void> {
  await ownerBarrier;
  await setMetaRaw(`book:${meta.bookId}`, meta);
  notifyCacheChanged();
}

export async function getBookOfflineStats(
  bookId: string,
  activeChapterIds?: ReadonlySet<string>,
): Promise<BookOfflineStats> {
  const [chapters, meta] = await Promise.all([
    listCachedChaptersForBook(bookId),
    getOfflineMeta<BookOfflineMeta>(`book:${bookId}`),
  ]);
  const relevant = activeChapterIds
    ? chapters.filter((ch) => activeChapterIds.has(ch.id))
    : chapters;
  let totalBytes = 0;
  for (const ch of relevant) {
    // Приблизительный размер UTF-8 в байтах (кириллица ~2 байта/символ).
    totalBytes += ch.content.length * 2;
  }
  return {
    cachedChapters: relevant.length,
    totalBytes,
    preloadedAt: meta?.preloadedAt ?? null,
  };
}

async function clearStoresRaw(): Promise<void> {
  for (const cb of clearHooks) cb();
  memChapters.clear();
  memOutbox.clear();
  memMeta.clear();
  knownOutboxKeys.clear();
  idbWriteFailed = false;
  clearAllDrafts();
  try { localStorage.removeItem('REACT_QUERY_OFFLINE_CACHE'); } catch { /* noop */ }
  const db = await openDb();
  if (!db) {
    notifyOutboxChanged();
    notifyCacheChanged();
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
  notifyCacheChanged();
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

/** Реактивная статистика офлайн-кэша книги (для индикатора на дашборде). */
export function useBookOfflineStats(
  bookId: string | undefined,
  chapterIds?: readonly string[],
): BookOfflineStats {
  const [stats, setStats] = useState<BookOfflineStats>({
    cachedChapters: 0,
    totalBytes: 0,
    preloadedAt: null,
  });

  const idsKey = chapterIds ? chapterIds.join('|') : '';

  useEffect(() => {
    if (!bookId) {
      setStats({ cachedChapters: 0, totalBytes: 0, preloadedAt: null });
      return;
    }
    let alive = true;
    const idSet = chapterIds ? new Set(chapterIds) : undefined;
    const refresh = () => {
      void getBookOfflineStats(bookId, idSet).then((next) => {
        if (alive) setStats(next);
      });
    };
    refresh();
    window.addEventListener(OFFLINE_CACHE_EVENT, refresh);
    return () => {
      alive = false;
      window.removeEventListener(OFFLINE_CACHE_EVENT, refresh);
    };
    // idsKey стабильно отражает состав chapterIds
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookId, idsKey]);

  return stats;
}

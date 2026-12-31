// Локальное хранилище для офлайн-режима (IndexedDB с fallback в память).
//
// Хранилища:
// - chapters: тексты глав книги для мгновенного переключения без сети.
// - outbox: персистентная очередь правок (create / update / delete для глав, сцен,
//   заметок, персонажей и событий хронологии) со схлопыванием по ключу сущности
//   (в т.ч. create + update → один create, create + delete → no-op).
// - meta: служебные данные (владелец кэша, статус предзагрузки книги, кэш React Query,
//   журнал конфликтов после офлайн-синхронизации).

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ChapterPatch, ChapterStatus } from './chapters';
import type { DraftScenePatch } from './draftScenes';
import type { ArticlePatch, ArticlePayload } from './encyclopedia';
import type { NoteKind } from './notes';
import type { CharacterPatch, CharacterRole } from './characters';
import type { TimelineEventPatch, TimelineEventType } from './timeline';
import type { LocationPatch } from './locations';
import type { ConnectionPatch } from './connections';
import {
  clearAllDrafts, clearDraft, forgetDraftAside, forgetLostText, listDrafts, listDraftsAside, listLostTexts, setDraftAside,
  type ChapterDraft,
} from './chapterDrafts';
import { adoptSpellcheckOwner, forgetSpellcheckChoice } from './spellcheckSetting';
import { htmlToText } from './htmlUtils';
import { longTextOf, mergeSeen, type SeenText } from './longText';
import { containsWhole } from './textContainment';
import { countWords } from './textCount';
import { newClientUuid } from './uuid';
import { forgetAllWritingPlaces, forgetWritingPlace } from './writingPlace';

const DB_NAME = 'avtorstudio-offline';
const DB_VERSION = 1;
const STORE_CHAPTERS = 'chapters';
const STORE_OUTBOX = 'outbox';
const STORE_META = 'meta';

export const OFFLINE_OUTBOX_EVENT = 'as-offline-outbox-change';
const OFFLINE_CACHE_EVENT = 'as-offline-cache-change';
const OFFLINE_CONFLICTS_EVENT = 'as-offline-conflicts-change';
const CONFLICTS_META_KEY = 'offline-conflicts';
const MAX_CONFLICTS_RECORDS = 50;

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

/**
 * Правка заметки. Записи из старых версий приложения несут вид и текст целиком;
 * `position` (перестановка) может идти отдельно, без текста.
 */
interface NoteUpdatePatch {
  kind?: NoteKind;
  text?: string;
  custom_label?: string | null;
  custom_color?: string | null;
  position?: number;
}

interface CharacterCreatePayload {
  id: string;
  name: string;
  role: CharacterRole;
  position: number;
  age: number | null;
  quote: string;
  appearance: string;
  personality: string;
  interior_life: string;
  exterior_life: string;
  gap: string;
  backstory: string;
  notes: string;
  avatar_url: string | null;
  aliases: string[];
}

interface TimelineCreatePayload {
  id: string;
  era: string;
  title: string;
  description: string;
  type: TimelineEventType;
  chapter_id: string | null;
  position: number;
  /** Нет в записях, созданных до F-18. */
  character_ids?: string[];
  location_id?: string | null;
}

export interface OfflineConflictRecord {
  id: string;
  bookId: string;
  /**
   * Не задан — глава. Для сцены `chapterId` и `chapterTitle` — это сама сцена. `note` — персонаж,
   * событие, локация или заметка (foreignText.ts): `chapterId` — её id, копия лежит в «Заметках».
   */
  kind?: 'draft' | 'note';
  /**
   * Сцену удалили: `here` — мы, а невиденный чужой текст сохранён копией; `elsewhere` — в
   * другом месте, а наш текст сохранён копией. `chapterId` тогда — id копии.
   */
  deleted?: 'here' | 'elsewhere' | 'chapter' | 'chapter-elsewhere';
  chapterId: string;
  chapterTitle: string;
  versionLabel: string;
  createdAt: number;
}

interface OfflineBackupSnapshot {
  format: 'avtorstudio-offline-backup';
  version: 1;
  exportedAt: string;
  bookId: string | null;
  bookTitle: string | null;
  pendingCount: number;
  items: OutboxItem[];
}

interface UnsentChapterEdit {
  patch: ChapterPatch;
  baseUpdatedAt: string | null;
  baseContent?: string | null;
  sentContent?: string | null;
  /** Уже записана в главу перед удалением: после него текст лежит в корзине, спасать нечего. */
  delivered?: boolean;
}

export type OutboxItem = (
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
      /** Текст, от которого начата правка. */
      baseContent?: string | null;
      /** Текст последней отправки: она могла дойти, даже если ответа мы не увидели. */
      sentContent?: string | null;
      queuedAt: number;
    }
  | {
      id: string;
      kind: 'chapter_delete';
      entityId: string;
      bookId: string;
      /** Что удаляющий видел (см. DeleteGuard); не задано — удалять без проверки. */
      seen?: string[];
      /** Правка, не дошедшая до сервера: дописывается в главу перед удалением, чтобы попасть в корзину. */
      unsent?: UnsentChapterEdit;
      /** Глава так и не создана на сервере: без создания ей в корзину не попасть. */
      unsentCreate?: ChapterCreatePayload;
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
      /** null — запись старой версии приложения или только что созданная сцена. */
      baseUpdatedAt: string | null;
      baseContent?: string | null;
      sentContent?: string | null;
      queuedAt: number;
    }
  | {
      id: string;
      kind: 'draft_delete';
      entityId: string;
      bookId: string;
      /** Что удаляющий видел (см. DeleteGuard); не задано — удалять без проверки. */
      seen?: string[];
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
      /** Что длинные поля показывали до первой правки в очереди (foreignText.ts). */
      seen?: SeenText;
      queuedAt: number;
    }
  | {
      id: string;
      kind: 'note_delete';
      entityId: string;
      bookId: string;
      queuedAt: number;
    }
  | {
      id: string;
      kind: 'character_create';
      entityId: string;
      bookId: string;
      payload: CharacterCreatePayload;
      queuedAt: number;
    }
  | {
      id: string;
      kind: 'character_update';
      entityId: string;
      bookId: string;
      patch: CharacterPatch;
      seen?: SeenText;
      queuedAt: number;
    }
  | {
      id: string;
      kind: 'character_delete';
      entityId: string;
      bookId: string;
      queuedAt: number;
    }
  | {
      id: string;
      kind: 'timeline_create';
      entityId: string;
      bookId: string;
      payload: TimelineCreatePayload;
      queuedAt: number;
    }
  | {
      id: string;
      kind: 'timeline_update';
      entityId: string;
      bookId: string;
      patch: TimelineEventPatch;
      seen?: SeenText;
      queuedAt: number;
    }
  | {
      id: string;
      kind: 'timeline_delete';
      entityId: string;
      bookId: string;
      queuedAt: number;
    }
  | {
      id: string;
      kind: 'article_create';
      entityId: string;
      bookId: string;
      payload: ArticlePayload;
      queuedAt: number;
    }
  | {
      id: string;
      kind: 'article_update';
      entityId: string;
      bookId: string;
      patch: ArticlePatch;
      seen?: SeenText;
      queuedAt: number;
    }
  | {
      id: string;
      kind: 'article_delete';
      entityId: string;
      bookId: string;
      queuedAt: number;
    }
  // Карта офлайн не правится: сюда попадает только то, что не успело уйти до ухода со страницы.
  | {
      id: string;
      kind: 'location_update';
      entityId: string;
      bookId: string;
      patch: LocationPatch;
      seen?: SeenText;
      queuedAt: number;
    }
  | {
      id: string;
      kind: 'connection_update';
      entityId: string;
      bookId: string;
      patch: ConnectionPatch;
      queuedAt: number;
    }
  // Текст, вытесненный из очереди другой вкладкой (L-36): уходит в «Версии» главы или
  // сценой-копией. `entityId` — глава или сцена, откуда он.
  | {
      id: string;
      kind: 'chapter_copy';
      entityId: string;
      bookId: string;
      payload: { content: string; title?: string };
      queuedAt: number;
    }
  | {
      id: string;
      kind: 'draft_copy';
      entityId: string;
      bookId: string;
      payload: { content: string; title?: string; position?: number };
      queuedAt: number;
    }
) & {
  rev?: number;
  /** Цепочка правок, набравшая текст записи (TextAuthor). */
  writer?: string;
  /** Когда в запись лёг её текст: `queuedAt` остаётся от первой правки. */
  textAt?: number;
};

/**
 * Кто пишет текст главы или сцены в общую очередь. `writer` — цепочка правок одного редактора,
 * новая после каждой подстановки текста извне; `seen` — подставленный текст. Чужой неотправленный
 * текст, которого редактор не видел, при замене или снятии записи перекладывается в копию.
 */
export interface TextAuthor {
  writer: string;
  seen?: string;
  /** Что цепочка записала в прошлый раз: не меняв, чужую запись этим текстом не перезаписывают. */
  wrote?: string;
  /** Название — для сцены-копии. */
  title?: string;
  /** Чужой текст переложен в копию. */
  onCopy?: () => void;
}

export type OutboxDeleteItem = Extract<
  OutboxItem,
  { kind: 'chapter_delete' | 'draft_delete' | 'note_delete' | 'character_delete' | 'timeline_delete' | 'article_delete' }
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
// Ключи, удаление которых запрошено, но ещё не дошло до хранилища. Для остального кода записи уже
// нет: ни доделывающаяся прежняя запись, ни чтение не должны вернуть ключ в knownOutboxKeys.
const pendingRemovals = new Map<string, symbol>();
// Ключи *_create, которые прямо сейчас отправляются на сервер (чтобы удаление во время полёта ставило tombstone).
const inFlightCreateKeys = new Set<string>();
// Ключи удалений, которые прямо сейчас идут в этой вкладке (чтобы restoreKeptEditsRaw не угонял их в outbox).
const inFlightDeleteKeys = new Map<string, Set<symbol>>();
// Записи, которые пока нельзя отправлять: их судьбу решает идущий запрос этой вкладки (возврат главы из корзины).
const heldOutboxKeys = new Set<string>();
const keyChains = new Map<string, Promise<void>>();
let ownerBarrier: Promise<void> = Promise.resolve();
let initializedOwnerId: string | null = null;
let tabId = newClientUuid();
let idbWriteFailed = false;
let idbOpened = false;
// Записи очереди, чья последняя запись в базу не прошла: они только в памяти вкладки, и успех
// другой записи (кэш, служебные данные) этого не отменяет.
const memoryOnlyKeys = new Set<string>();
let reportedState: OfflineStorageState | null = null;
let dbPromise: Promise<IDBDatabase | null> | null = null;

/** Помечает ключ удаления как активный в этой вкладке; возвращённая функция снимает пометку. */
export function markDeleteInFlight(id: string): () => void {
  const token = Symbol();
  let set = inFlightDeleteKeys.get(id);
  if (!set) {
    set = new Set();
    inFlightDeleteKeys.set(id, set);
  }
  set.add(token);
  return () => {
    const cur = inFlightDeleteKeys.get(id);
    if (!cur) return;
    cur.delete(token);
    if (cur.size === 0) inFlightDeleteKeys.delete(id);
  };
}

/** Придерживает отправку записи; возвращённая функция отпускает её и будит фоновый синк. */
export function holdOutboxKey(id: string): () => void {
  heldOutboxKeys.add(id);
  return () => {
    if (heldOutboxKeys.delete(id)) notifyOutboxChanged();
  };
}

export function isOutboxKeyHeld(id: string): boolean {
  return heldOutboxKeys.has(id);
}

export function markOutboxCreateInFlight(id: string): void {
  inFlightCreateKeys.add(id);
}

export function unmarkOutboxCreateInFlight(id: string): void {
  inFlightCreateKeys.delete(id);
}

export function hasIndexedDb(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

export { newClientUuid };

const OFFLINE_STORAGE_EVENT = 'as-offline-storage-change';

/** Локального хранилища нет; база ещё открывается; пишет; не пишет. */
export type OfflineStorageState = 'absent' | 'opening' | 'ready' | 'failed';

export function getOfflineStorageState(): OfflineStorageState {
  if (!hasIndexedDb()) return 'absent';
  if (idbWriteFailed || memoryOnlyKeys.size > 0) return 'failed';
  return idbOpened ? 'ready' : 'opening';
}

/** Можно ли обещать, что неотправленное переживёт закрытие вкладки. */
export function isOfflineStoragePersistent(): boolean {
  return getOfflineStorageState() === 'ready';
}

function reportStorageState(): void {
  const state = getOfflineStorageState();
  if (state === reportedState) return;
  reportedState = state;
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(OFFLINE_STORAGE_EVENT));
}

function setWriteFailed(failed: boolean): void {
  idbWriteFailed = failed;
  reportStorageState();
}

const storageLost = () => {
  const state = getOfflineStorageState();
  return state === 'absent' || state === 'failed';
};

const subscribeStorage = (onChange: () => void) => {
  window.addEventListener(OFFLINE_STORAGE_EVENT, onChange);
  return () => window.removeEventListener(OFFLINE_STORAGE_EVENT, onChange);
};

/** true, когда неотправленное живёт только в этой вкладке (пока база открывается — false). */
export function useOfflineStorageLost(): boolean {
  return useSyncExternalStore(subscribeStorage, storageLost);
}

export function hasOutboxItemSync(id: string): boolean {
  return knownOutboxKeys.has(id);
}

function enqueueByKey(key: string, task: () => Promise<void>): Promise<void> {
  // Захватываем барьер на момент постановки: операции после ensureOfflineStoreOwner/clearOfflineStore
  // ждут новый барьер, а сам барьер безопасно ждёт только уже начатые до него операции без deadlock.
  const barrier = ownerBarrier;
  const prev = keyChains.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(() => barrier.catch(() => {})).then(task);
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
          idbOpened = false;
          reportStorageState();
        };
        idbOpened = true;
        reportStorageState();
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        setWriteFailed(true);
        resolve(null);
      };
      req.onblocked = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      setWriteFailed(true);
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

function notifyConflictsChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(OFFLINE_CONFLICTS_EVENT));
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
    setWriteFailed(false);
  } catch {
    setWriteFailed(true);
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
    setWriteFailed(false);
  } catch {
    setWriteFailed(true);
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

function isDeleteKind(kind: OutboxItem['kind']): kind is OutboxDeleteItem['kind'] {
  return (
    kind === 'chapter_delete'
    || kind === 'draft_delete'
    || kind === 'note_delete'
    || kind === 'character_delete'
    || kind === 'timeline_delete'
    || kind === 'article_delete'
  );
}

function withNextRev(existing: OutboxItem | undefined, next: OutboxItem): OutboxItem {
  const rev = Math.max(existing?.rev ?? 0, next.rev ?? 0) + 1;
  return { ...next, rev };
}

type TextBase = { baseUpdatedAt: string | null; baseContent?: string | null; sentContent?: string | null };

// Сохраняем исходную серверную точку отсчёта для оптимистичной блокировки: updated_at и текст
// берутся парой от первой правки.
function mergeTextBase(existing: TextBase, next: TextBase): TextBase {
  const first = existing.baseUpdatedAt ? existing : next;
  return {
    baseUpdatedAt: first.baseUpdatedAt,
    baseContent: first.baseContent,
    sentContent: next.sentContent ?? existing.sentContent,
  };
}

function mergeOutboxItemRaw(existing: OutboxItem | undefined, next: OutboxItem): OutboxItem {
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
        ...(next.patch.kind !== undefined && { kind: next.patch.kind }),
        ...(next.patch.text !== undefined && { text: next.patch.text }),
        ...(next.patch.custom_label !== undefined && { custom_label: next.patch.custom_label }),
        ...(next.patch.custom_color !== undefined && { custom_color: next.patch.custom_color }),
        ...(next.patch.position !== undefined && { position: next.patch.position }),
      },
    };
  }

  // Персонаж, созданный в офлайне + правки карточки → один character_create!
  if (existing.kind === 'character_create' && next.kind === 'character_update') {
    const p = next.patch;
    return {
      ...existing,
      payload: {
        ...existing.payload,
        ...(p.name !== undefined && { name: p.name }),
        ...(p.role !== undefined && { role: p.role }),
        ...(p.position !== undefined && { position: p.position }),
        ...(p.age !== undefined && { age: p.age }),
        ...(p.quote !== undefined && { quote: p.quote }),
        ...(p.appearance !== undefined && { appearance: p.appearance }),
        ...(p.personality !== undefined && { personality: p.personality }),
        ...(p.interior_life !== undefined && { interior_life: p.interior_life }),
        ...(p.exterior_life !== undefined && { exterior_life: p.exterior_life }),
        ...(p.gap !== undefined && { gap: p.gap }),
        ...(p.backstory !== undefined && { backstory: p.backstory }),
        ...(p.notes !== undefined && { notes: p.notes }),
        ...(p.avatar_url !== undefined && { avatar_url: p.avatar_url }),
        ...(p.aliases !== undefined && { aliases: p.aliases }),
      },
    };
  }

  // Событие хронологии, созданное в офлайне + правки → один timeline_create!
  if (existing.kind === 'timeline_create' && next.kind === 'timeline_update') {
    return { ...existing, payload: { ...existing.payload, ...next.patch } };
  }

  // Статья энциклопедии, созданная в офлайне + правки → один article_create!
  if (existing.kind === 'article_create' && next.kind === 'article_update') {
    return { ...existing, payload: { ...existing.payload, ...next.patch } };
  }

  if (existing.kind !== next.kind) return next;

  if (existing.kind === 'chapter_update' && next.kind === 'chapter_update') {
    return {
      ...next,
      patch: { ...existing.patch, ...next.patch },
      ...mergeTextBase(existing, next),
      queuedAt: existing.queuedAt,
    };
  }
  if (existing.kind === 'draft_update' && next.kind === 'draft_update') {
    return {
      ...next,
      patch: { ...existing.patch, ...next.patch },
      ...mergeTextBase(existing, next),
      queuedAt: existing.queuedAt,
    };
  }
  if (existing.kind === 'note_update' && next.kind === 'note_update') {
    return {
      ...next,
      patch: { ...existing.patch, ...next.patch },
      seen: mergeSeen(existing.seen, next.seen),
      queuedAt: existing.queuedAt,
    };
  }
  if (existing.kind === 'character_update' && next.kind === 'character_update') {
    return {
      ...next,
      patch: { ...existing.patch, ...next.patch },
      seen: mergeSeen(existing.seen, next.seen),
      queuedAt: existing.queuedAt,
    };
  }
  if (existing.kind === 'timeline_update' && next.kind === 'timeline_update') {
    return {
      ...next,
      patch: { ...existing.patch, ...next.patch },
      seen: mergeSeen(existing.seen, next.seen),
      queuedAt: existing.queuedAt,
    };
  }
  if (existing.kind === 'article_update' && next.kind === 'article_update') {
    return {
      ...next,
      patch: { ...existing.patch, ...next.patch },
      seen: mergeSeen(existing.seen, next.seen),
      queuedAt: existing.queuedAt,
    };
  }
  if (existing.kind === 'location_update' && next.kind === 'location_update') {
    return {
      ...next,
      patch: { ...existing.patch, ...next.patch },
      seen: mergeSeen(existing.seen, next.seen),
      queuedAt: existing.queuedAt,
    };
  }
  if (existing.kind === 'connection_update' && next.kind === 'connection_update') {
    return { ...next, patch: { ...existing.patch, ...next.patch }, queuedAt: existing.queuedAt };
  }
  return next;
}

function mergeOutboxItem(existing: OutboxItem | undefined, next: OutboxItem): OutboxItem {
  const merged = mergeOutboxItemRaw(existing, next);
  // Если tombstone проигнорировал запоздалый update — ревизию не трогаем.
  if (existing && merged === existing) return existing;
  return withNextRev(existing, merged);
}

/** Только пустые абзацы: набирать было нечего. */
const isBlankHtml = (html: string) => !html.replace(/<\/?(p|br|div)[^>]*>/gi, '').trim();

/** Текст главы или сцены, лежащий в записи очереди. */
function queuedText(item: OutboxItem | undefined): string | undefined {
  switch (item?.kind) {
    case 'chapter_create':
    case 'draft_create':
    case 'chapter_copy':
    case 'draft_copy':
      return item.payload.content;
    case 'chapter_update':
    case 'draft_update':
      return item.patch.content;
    default:
      return undefined;
  }
}

/** `chapter:<id>` → `chapter_copy:<id>:<writer>`: по копии на цепочку правок. */
const copyKey = (key: string, writer: string) => `${key.replace(':', '_copy:')}:${writer}`;

/** В записи текст другой цепочки правок, которого этот редактор не видел. */
export function holdsUnseenText(item: OutboxItem, by: TextAuthor): boolean {
  const text = queuedText(item);
  return item.writer !== by.writer && text !== undefined && !(by.seen !== undefined && containsWhole(by.seen, text));
}

/**
 * Копия текста, который пропал бы из очереди: его набрала другая вкладка, `by` его не видела, и
 * в том, что остаётся (`text`), его целиком нет. null — терять нечего.
 */
function displacedCopy(existing: OutboxItem | undefined, text: string | undefined, by: TextAuthor): OutboxItem | null {
  if (!existing || !holdsUnseenText(existing, by)) return null;
  if (existing.kind !== 'chapter_create' && existing.kind !== 'chapter_update'
    && existing.kind !== 'draft_create' && existing.kind !== 'draft_update') return null;
  const content = queuedText(existing);
  if (content === undefined || isBlankHtml(content)) return null;
  // Ровно то, от чего начинали: набранного в нём нет.
  if ((existing.kind === 'chapter_update' || existing.kind === 'draft_update') && content === existing.baseContent) return null;
  if (text !== undefined && containsWhole(text, content)) return null;
  const fields: { title?: string; position?: number } = 'payload' in existing ? existing.payload : existing.patch;
  const common = {
    id: copyKey(existing.id, existing.writer ?? newClientUuid()),
    entityId: existing.entityId,
    bookId: existing.bookId,
    queuedAt: Date.now(),
    // Свой у каждой перезаписи: completeOutboxItem по совпавшему rev снял бы и ещё не отправленную.
    rev: 1 + Math.floor(Math.random() * 1e9),
  };
  const title = by.title ?? fields.title;
  return existing.kind === 'chapter_create' || existing.kind === 'chapter_update'
    ? { ...common, kind: 'chapter_copy', payload: { content, title } }
    : { ...common, kind: 'draft_copy', payload: { content, title, position: fields.position } };
}

/** Своя прежняя копия не нужна, когда записываемый текст содержит её целиком. */
function ownCopyToDrop(key: string, text: string | undefined, by: TextAuthor) {
  return text !== undefined ? { id: copyKey(key, by.writer), within: text } : undefined;
}

/** Преобразует *_create в *_update, если за время полёта create на сервер пользователь допечатал новые поля.
 * `baseUpdatedAt: null` здесь намеренно (B-48, отклонено): строку только что создали мы, `updated_at` ответа
 * сюда не доходит, а чужой правке между созданием и догоняющей правкой взяться неоткуда. */
function convertCreateToUpdate(item: OutboxItem): OutboxItem {
  const nextRev = (item.rev ?? 0) + 1;
  switch (item.kind) {
    case 'chapter_create': {
      const { id: _id, ...patch } = item.payload;
      return {
        id: item.id,
        kind: 'chapter_update',
        entityId: item.entityId,
        bookId: item.bookId,
        patch,
        baseUpdatedAt: null,
        queuedAt: item.queuedAt,
        rev: nextRev,
        writer: item.writer,
        textAt: item.textAt,
      };
    }
    case 'draft_create': {
      const { id: _id, ...patch } = item.payload;
      return {
        id: item.id,
        kind: 'draft_update',
        entityId: item.entityId,
        bookId: item.bookId,
        patch,
        baseUpdatedAt: null,
        queuedAt: item.queuedAt,
        rev: nextRev,
        writer: item.writer,
        textAt: item.textAt,
      };
    }
    case 'note_create':
      return {
        id: item.id,
        kind: 'note_update',
        entityId: item.entityId,
        bookId: item.bookId,
        patch: {
          kind: item.payload.kind,
          text: item.payload.text,
          custom_label: item.payload.custom_label,
          custom_color: item.payload.custom_color,
          position: item.payload.position,
        },
        queuedAt: item.queuedAt,
        rev: nextRev,
      };
    case 'character_create': {
      const { id: _id, ...patch } = item.payload;
      return {
        id: item.id,
        kind: 'character_update',
        entityId: item.entityId,
        bookId: item.bookId,
        patch,
        queuedAt: item.queuedAt,
        rev: nextRev,
      };
    }
    case 'timeline_create': {
      const { id: _id, ...patch } = item.payload;
      return {
        id: item.id,
        kind: 'timeline_update',
        entityId: item.entityId,
        bookId: item.bookId,
        patch,
        queuedAt: item.queuedAt,
        rev: nextRev,
      };
    }
    case 'article_create': {
      const { id: _id, ...patch } = item.payload;
      return {
        id: item.id,
        kind: 'article_update',
        entityId: item.entityId,
        bookId: item.bookId,
        patch,
        queuedAt: item.queuedAt,
        rev: nextRev,
      };
    }
    default:
      return item;
  }
}

// ── Атомарная правка одной записи outbox ────────────────────────────
//
// Каждая операция очереди — «прочитать запись по ключу, решить, записать или удалить».
// Решение (decide) пишется один раз и применяется к одному из двух хранилищ:
// IndexedDB (в одной readwrite-транзакции) или памяти (если IndexedDB недоступна
// или транзакция упала). Зеркало в памяти и индекс известных ключей обновляются здесь же.

/**
 * `put` — сохранить запись; `delete` — убрать; null — ничего не менять. Вместе с этим в той же
 * транзакции: `copy` — сохранить вытесненный текст, `drop` — убрать копию, вошедшую в `within`.
 */
type OutboxDecision =
  | (({ put: OutboxItem } | { delete: true }) & { copy?: OutboxItem | null; drop?: { id: string; within: string } })
  | null;

function isCovered(item: OutboxItem | undefined, within: string): boolean {
  const text = queuedText(item);
  return text !== undefined && containsWhole(within, text);
}

/** Вытесненное и вошедшее в новый текст — зеркалу в памяти и индексу ключей. */
function applyCopiesToMemory(decision: OutboxDecision): void {
  if (!decision) return;
  const { copy, drop } = decision;
  if (drop && isCovered(memOutbox.get(drop.id), drop.within)) {
    memOutbox.delete(drop.id);
    knownOutboxKeys.delete(drop.id);
  }
  if (copy) {
    memOutbox.set(copy.id, copy);
    knownOutboxKeys.add(copy.id);
  }
}

function applyDecisionToMemory(id: string, decision: OutboxDecision): void {
  if (!decision) return;
  applyCopiesToMemory(decision);
  if ('delete' in decision) {
    memOutbox.delete(id);
    knownOutboxKeys.delete(id);
  } else {
    memOutbox.set(id, decision.put);
    if (!pendingRemovals.has(id)) knownOutboxKeys.add(id);
  }
}

/** Новая запись по ключу: сразу «в очереди», прежний запрос на удаление её не касается. */
function claimOutboxKey(id: string): void {
  pendingRemovals.delete(id);
  knownOutboxKeys.add(id);
}

function decideInIndexedDb(
  db: IDBDatabase,
  id: string,
  decide: (existing: OutboxItem | undefined) => OutboxDecision,
): Promise<OutboxDecision> {
  // get и put в одном onsuccess без await между ними — защита от TransactionInactiveError в Safari.
  return new Promise<OutboxDecision>((resolve, reject) => {
    const tx = db.transaction(STORE_OUTBOX, 'readwrite');
    const store = tx.objectStore(STORE_OUTBOX);
    let decision: OutboxDecision = null;
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      decision = decide(getReq.result as OutboxItem | undefined);
      if (!decision) return;
      if ('delete' in decision) store.delete(id);
      else store.put(decision.put);
      const { copy, drop } = decision;
      if (copy) store.put(copy);
      if (drop) {
        const dropReq = store.get(drop.id);
        dropReq.onsuccess = () => {
          if (isCovered(dropReq.result as OutboxItem | undefined, drop.within)) store.delete(drop.id);
        };
      }
    };
    getReq.onerror = () => reject(getReq.error);
    tx.oncomplete = () => resolve(decision);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/**
 * Последовательно по ключу (enqueueByKey) и после барьера смены владельца применяет решение
 * к IndexedDB, а при её отсутствии или сбое — к памяти. `notify: 'always'` уведомляет
 * подписчиков всегда, `'on-change'` — только если запись изменилась.
 */
function mutateOutboxKey(
  id: string,
  decide: (existing: OutboxItem | undefined) => OutboxDecision,
  notify: 'always' | 'on-change' = 'always',
): Promise<void> {
  return enqueueByKey(id, async () => {
    const db = await openDb();
    let decision: OutboxDecision;
    if (!db) {
      decision = decide(memOutbox.get(id));
    } else {
      try {
        decision = await decideInIndexedDb(db, id, decide);
        memoryOnlyKeys.delete(id);
        setWriteFailed(false);
      } catch {
        decision = decide(memOutbox.get(id));
        if (decision && 'put' in decision) memoryOnlyKeys.add(id);
        else memoryOnlyKeys.delete(id);
        if (decision?.copy) memoryOnlyKeys.add(decision.copy.id);
        setWriteFailed(true);
      }
    }
    applyDecisionToMemory(id, decision);
    if (notify === 'always' || decision) notifyOutboxChanged();
  });
}

/** Та же запись без своего прежнего текста и отсчёта под него: название и статус доходят. */
function withoutText(item: OutboxItem): OutboxItem {
  if (item.kind !== 'chapter_update' && item.kind !== 'draft_update') return item;
  const { content: _c, words: _w, ...patch } = item.patch;
  return { ...item, patch, sentContent: undefined };
}

/** Склейка записи с тем, что уже в очереди; с `by` чужой невиденный текст уходит в копию. */
function decideUpsert(existing: OutboxItem | undefined, item: OutboxItem, by?: TextAuthor): NonNullable<OutboxDecision> {
  const merged = mergeOutboxItem(existing, item);
  // Удалённое не воскрешается, а запись без текста текст и его автора не меняет.
  const text = queuedText(item);
  if (merged === existing) return { put: merged };
  if (text === undefined) return { put: { ...merged, writer: existing?.writer, textAt: existing?.textAt } };
  if (!by) return { put: { ...merged, writer: undefined, textAt: item.queuedAt } };
  // Набирать здесь после прошлой записи не набирали, а в очереди уже другой вкладки: оставить её.
  if (existing && existing.writer !== by.writer && by.wrote === text) {
    return { put: { ...mergeOutboxItem(existing, withoutText(item)), writer: existing.writer, textAt: existing.textAt } };
  }
  const put: OutboxItem = { ...merged, writer: by.writer, textAt: item.queuedAt };
  const copy = displacedCopy(existing, text, by);
  // Отсчёт и «своя отправка» принадлежали вытесненному тексту: у нового они свои.
  if (copy && (put.kind === 'chapter_update' || put.kind === 'draft_update')
    && (item.kind === 'chapter_update' || item.kind === 'draft_update')) {
    put.sentContent = item.sentContent;
    if (item.baseUpdatedAt) {
      put.baseUpdatedAt = item.baseUpdatedAt;
      put.baseContent = item.baseContent;
    }
  }
  return { put, copy, drop: ownCopyToDrop(item.id, text, by) };
}

/** `by` — для набранного текста главы и сцены: чужой невиденный не пропадает (L-36). */
export function upsertOutboxItem(item: OutboxItem, by?: TextAuthor): Promise<void> {
  claimOutboxKey(item.id);
  let copied = false;
  return mutateOutboxKey(item.id, (existing) => {
    const decision = decideUpsert(existing, item, by);
    copied = Boolean(decision.copy);
    return decision;
  }).then(() => { if (copied) by?.onCopy?.(); });
}

/** `rev` не растёт: это пометка той же отправки, а не новая запись, и `completeOutboxItem` её уберёт. */
export function markUnsentDelivered(id: string): Promise<void> {
  return mutateOutboxKey(id, (existing) => (
    existing?.kind === 'chapter_delete' && existing.unsent
      ? { put: { ...existing, unsent: { ...existing.unsent, delivered: true } } }
      : null
  ), 'on-change');
}

function isCreateKind(kind: OutboxItem['kind']): boolean {
  return (
    kind === 'chapter_create'
    || kind === 'draft_create'
    || kind === 'note_create'
    || kind === 'character_create'
    || kind === 'timeline_create'
    || kind === 'article_create'
  );
}

function decideOfflineDelete(
  existing: OutboxItem | undefined,
  deleteItem: OutboxDeleteItem,
  inFlightCreate: boolean,
): OutboxDecision {
  const next = deleteItem.kind === 'chapter_delete'
    ? keepUnsentChapter(existing, deleteItem)
    : (deleteItem.kind === 'draft_delete' && existing?.kind === 'draft_delete' && !deleteItem.seen && existing.seen
      ? { ...deleteItem, seen: existing.seen }
      : deleteItem);
  const neverSent = existing && isCreateKind(existing.kind) && !inFlightCreate;
  return neverSent && !(next.kind === 'chapter_delete' && next.unsentCreate)
    ? { delete: true }
    : { put: withNextRev(existing, next) };
}

/**
 * Постановка удаления в outbox:
 * если сущность была создана в офлайне (лежит *_create) и её создание ещё не улетело на сервер,
 * просто отменяем её создание; иначе сохраняем *_delete (tombstone) для отправки на сервер.
 */
export function queueOfflineDelete(deleteItem: OutboxDeleteItem): Promise<void> {
  // Create, бывший в полёте хоть в какой-то момент, мог дойти до сервера — тогда нужен tombstone.
  const wasInFlight = inFlightCreateKeys.has(deleteItem.id);
  const inFlightCreate = () => wasInFlight || inFlightCreateKeys.has(deleteItem.id);
  let decision: OutboxDecision = null;
  return mutateOutboxKey(deleteItem.id, (existing) => {
    decision = decideOfflineDelete(existing, deleteItem, inFlightCreate());
    return decision;
  }).then(() => {
    if ((decision && 'delete' in decision) || (isOfflineStoragePersistent() && !memoryOnlyKeys.has(deleteItem.id))) {
      forgetKeptDelete(deleteItem.kind, deleteItem.entityId);
    }
  });
}

type ChapterDeleteItem = Extract<OutboxItem, { kind: 'chapter_delete' }>;

/** Удаление занимает в очереди место правки главы: неотправленный текст переезжает в него. */
function keepUnsentChapter(existing: OutboxItem | undefined, item: ChapterDeleteItem): ChapterDeleteItem {
  if (existing?.kind === 'chapter_update') {
    const { patch, baseUpdatedAt, baseContent, sentContent } = existing;
    return { ...item, unsent: { patch, baseUpdatedAt, baseContent, sentContent } };
  }
  if (existing?.kind === 'chapter_create') {
    // Новую главу без текста и синопсиса досылать незачем: возвращать из корзины нечего.
    const { content, synopsis } = existing.payload;
    const empty = !content.replace(/<\/?(p|br|div)[^>]*>/gi, '').trim() && !synopsis?.trim();
    return empty ? item : { ...item, unsentCreate: existing.payload };
  }
  if (existing?.kind !== 'chapter_delete') return item;
  return {
    ...item,
    seen: item.seen ?? existing.seen,
    unsent: existing.unsent,
    unsentCreate: existing.unsentCreate,
  };
}

/**
 * Атомарно завершает синхронизацию элемента outbox:
 * - если за время сетевого запроса запись не менялась (rev совпал) — удаляет её;
 * - если во время полёта *_create пользователь допечатал новые поля — переводит запись в *_update;
 * - если за время полёта запись обновили или поставили tombstone *_delete — оставляет свежую запись в очереди.
 */
export function completeOutboxItem(sentItem: OutboxItem): Promise<void> {
  const sentRev = sentItem.rev ?? 0;
  // И после создания: копия сцены, ещё не бывшей на сервере, иначе вернулась бы при запуске.
  if (sentItem.kind === 'draft_update' || sentItem.kind === 'draft_create') forgetKeptEdit('draft_update', sentItem.entityId);
  if (isDeleteKind(sentItem.kind)) forgetKeptDelete(sentItem.kind, sentItem.entityId);
  return mutateOutboxKey(sentItem.id, (existing) => {
    if (!existing) return { delete: true };
    if ((existing.rev ?? 0) === sentRev) return { delete: true };
    if (isDeleteKind(existing.kind)) return { put: rebaseSentText(existing, sentItem) };
    if (isCreateKind(sentItem.kind) && isCreateKind(existing.kind)) {
      const next = convertCreateToUpdate(existing);
      // Отправленный при создании текст уже наш: следующая правка не должна счесть его чужим.
      if (next.kind === 'draft_update' && sentItem.kind === 'draft_create') {
        next.sentContent = sentItem.payload.content;
      }
      return { put: rebaseSeen(next, sentItem) };
    }
    return { put: rebaseSentText(rebaseSeen(existing, sentItem), sentItem) };
  });
}

const SEEN_TABLES = {
  note_update: 'notes',
  character_update: 'characters',
  timeline_update: 'timeline_events',
  article_update: 'encyclopedia_articles',
  location_update: 'locations',
} as const;

/** Отправленный текст теперь на сервере: для оставшегося в очереди он и есть точка отсчёта. */
function rebaseSeen(item: OutboxItem, sent: OutboxItem): OutboxItem {
  if (item.kind !== 'note_update' && item.kind !== 'character_update' && item.kind !== 'timeline_update'
    && item.kind !== 'article_update' && item.kind !== 'location_update') return item;
  const data = 'payload' in sent ? sent.payload : 'patch' in sent ? sent.patch : {};
  const table = SEEN_TABLES[item.kind];
  const delivered = longTextOf(table, data);
  return Object.keys(delivered).length ? { ...item, seen: { ...item.seen, ...delivered } } : item;
}

/**
 * Отправленный текст главы или сцены уже на сервере, хотя `updated_at` у оставшейся в очереди правки
 * прежний. Помечаем его «своим»: иначе следующая отправка сочтёт его чужим и создаст лишнюю копию (B-48).
 * Пара `baseUpdatedAt` и `baseContent` остаётся от первой правки.
 */
function rebaseSentText(item: OutboxItem, sent: OutboxItem): OutboxItem {
  if (item.kind === 'chapter_delete' && item.unsent && sent.kind === 'chapter_update'
    && typeof sent.patch.content === 'string') {
    return { ...item, unsent: { ...item.unsent, sentContent: sent.patch.content } };
  }
  if ((item.kind !== 'chapter_update' && item.kind !== 'draft_update') || sent.kind !== item.kind) return item;
  const text = (sent as typeof item).patch.content;
  return typeof text === 'string' ? { ...item, sentContent: text } : item;
}

/**
 * Создание главы или сцены могут отправить две вкладки разом, и вторая перезапишет текст первой
 * без сверки: чужой невиденный текст из записи `*_create` до отправки уходит в копию.
 */
export function copyForeignCreate(id: string, by: TextAuthor, sent: string): Promise<void> {
  let copied = false;
  return mutateOutboxKey(id, (existing) => {
    if (existing?.kind !== 'chapter_create' && existing?.kind !== 'draft_create') return null;
    // Запись без подписи получает её здесь: иначе каждый повтор отправки заводил бы новую копию.
    const signed = existing.writer ? existing : { ...existing, writer: newClientUuid() };
    const copy = displacedCopy(signed, sent, by);
    copied = Boolean(copy);
    return copy ? { put: signed, copy } : null;
  }, 'on-change').then(() => { if (copied) by.onCopy?.(); });
}

export function replaceOutboxItem(item: OutboxItem, by?: TextAuthor): Promise<void> {
  claimOutboxKey(item.id);
  if (!isDeleteKind(item.kind)) forgetKeptDeleteByOutboxId(item.id);
  let copied = false;
  // Всегда уведомляем подписчиков (например, смена chapter_create → chapter_update разблокирует note_create).
  return mutateOutboxKey(item.id, (existing) => {
    const text = queuedText(item);
    // Без времени текста любой старый черновик считался бы новее записи (`catchUpWithDraft`).
    const textAt = text === undefined ? existing?.textAt : item.queuedAt;
    if (!by) return { put: withNextRev(existing, { ...item, textAt }) };
    const copy = displacedCopy(existing, text, by);
    copied = Boolean(copy);
    return {
      put: withNextRev(existing, { ...item, textAt, writer: text === undefined ? existing?.writer : by.writer }),
      copy,
      drop: ownCopyToDrop(item.id, text, by),
    };
  }).then(() => { if (copied) by?.onCopy?.(); });
}

/**
 * Правка главы без текста (название, статус) дошла до сервера. Свою запись снять, а если в ней
 * неотправленный текст другой вкладки, оставить его в очереди: он ещё не отправлен и не вытеснен.
 */
export function completeMetaPatch(id: string, by: TextAuthor, sent: ChapterPatch): Promise<void> {
  return mutateOutboxKey(id, (existing) => {
    if (!existing || isDeleteKind(existing.kind)) return null;
    if (existing.kind !== 'chapter_update' || !holdsUnseenText(existing, by)) return { delete: true };
    const left = Object.entries(existing.patch).filter(([key, value]) => sent[key as keyof ChapterPatch] !== value);
    return { put: { ...existing, patch: Object.fromEntries(left) } };
  });
}

/** Атомарно трансформирует существующую запись в outbox (если она не удалена и предикат вернул новое значение). */
function patchOutboxItemIfExists(
  id: string,
  transform: (existing: OutboxItem) => OutboxItem | null,
): Promise<void> {
  return mutateOutboxKey(id, (existing) => {
    if (!existing) return null;
    const updated = transform(existing);
    return updated ? { put: withNextRev(existing, updated) } : null;
  }, 'on-change');
}

/**
 * Повторяет поведение FK `notes.chapter_id ON DELETE SET NULL` для заметок в outbox,
 * когда их глава удаляется в офлайне — защищает от poison pill FK 23503.
 */
export async function detachOutboxNotesFromChapter(bookId: string, chapterId: string): Promise<void> {
  const items = await listOutboxItems(bookId);
  for (const item of items) {
    if (item.kind === 'note_create' && item.payload.chapter_id === chapterId) {
      await patchOutboxItemIfExists(item.id, (cur) => (
        cur.kind === 'note_create' && cur.payload.chapter_id === chapterId
          ? { ...cur, payload: { ...cur.payload, chapter_id: null } }
          : null
      ));
    }
  }
}

/**
 * Повторяет поведение FK `timeline_events.chapter_id ON DELETE SET NULL` для событий хронологии
 * в outbox, когда их глава удаляется в офлайне — защищает от poison pill FK 23503.
 */
export async function detachOutboxTimelineFromChapter(bookId: string, chapterId: string): Promise<void> {
  const items = await listOutboxItems(bookId);
  for (const item of items) {
    if (
      (item.kind === 'timeline_create' && item.payload.chapter_id === chapterId)
      || (item.kind === 'timeline_update' && item.patch.chapter_id === chapterId)
    ) {
      await patchOutboxItemIfExists(item.id, (cur) => {
        if (cur.kind === 'timeline_create' && cur.payload.chapter_id === chapterId) {
          return { ...cur, payload: { ...cur.payload, chapter_id: null } };
        }
        if (cur.kind === 'timeline_update' && cur.patch.chapter_id === chapterId) {
          return { ...cur, patch: { ...cur.patch, chapter_id: null } };
        }
        return null;
      });
    }
  }
}

/**
 * Снимает запись. С `by` — после отправки: `sent` уже на сервере, а чужой текст, который редактор
 * не видел и который в `sent` не вошёл, перед снятием перекладывается в копию. `created` —
 * отправкой было создание: другая вкладка могла отправить своё поверх без сверки, поэтому
 * копия своего текста остаётся.
 */
export function removeOutboxItem(id: string, by?: TextAuthor, sent?: string, created = false): Promise<void> {
  const hadKey = knownOutboxKeys.delete(id);
  const removal = Symbol();
  pendingRemovals.set(id, removal);
  // Правка сцены больше не нужна — не нужна и её синхронная копия.
  if (id.startsWith('draft:')) forgetKeptEdit('draft_update', id.slice('draft:'.length));
  forgetKeptDeleteByOutboxId(id);

  const release = (existing: OutboxItem | undefined): NonNullable<OutboxDecision> => (by
    ? { delete: true, copy: displacedCopy(existing, sent, by), drop: created ? undefined : ownCopyToDrop(id, sent, by) }
    : { delete: true });

  return enqueueByKey(id, async () => {
    try {
      const mirrored = memOutbox.get(id);
      const hadMem = memOutbox.delete(id);
      const db = await openDb();
      let decision: OutboxDecision;
      if (!db) {
        decision = release(mirrored);
        applyCopiesToMemory(decision);
        if (hadKey || hadMem || decision.copy || decision.drop) notifyOutboxChanged();
      } else {
        try {
          decision = await decideInIndexedDb(db, id, release);
          applyCopiesToMemory(decision);
        } catch {
          // Запись осталась в базе; копия — хотя бы в памяти вкладки.
          decision = release(mirrored);
          applyCopiesToMemory(decision);
          if (decision.copy) {
            memoryOnlyKeys.add(decision.copy.id);
            setWriteFailed(true);
          }
        }
        notifyOutboxChanged();
      }
      if (decision?.copy) by?.onCopy?.();
    } finally {
      if (pendingRemovals.get(id) === removal) pendingRemovals.delete(id);
    }
  });
}

export async function getOutboxItem(id: string): Promise<OutboxItem | null> {
  const item = await readOutboxItem(id);
  return pendingRemovals.has(id) ? null : item;
}

async function readOutboxItem(id: string): Promise<OutboxItem | null> {
  await ownerBarrier;
  if (idbWriteFailed) return memOutbox.get(id) ?? null;
  const db = await openDb();
  if (!db) return memOutbox.get(id) ?? null;
  try {
    const tx = db.transaction(STORE_OUTBOX, 'readonly');
    const row = await txRequest<OutboxItem | undefined>(tx.objectStore(STORE_OUTBOX).get(id));
    if (row && !pendingRemovals.has(id)) knownOutboxKeys.add(row.id);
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
      for (const r of rows) if (!pendingRemovals.has(r.id)) knownOutboxKeys.add(r.id);
    } catch {
      rows = Array.from(memOutbox.values()).filter((r) => !bookId || r.bookId === bookId);
    }
  }
  return rows.filter((r) => !pendingRemovals.has(r.id)).sort((a, b) => a.queuedAt - b.queuedAt);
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
  if (idbWriteFailed) return (memMeta.get(key) as T | undefined) ?? null;
  const db = await openDb();
  if (!db) return (memMeta.get(key) as T | undefined) ?? null;
  try {
    const tx = db.transaction(STORE_META, 'readonly');
    const row = await txRequest<MetaRecord | undefined>(tx.objectStore(STORE_META).get(key));
    return row ? (row.value as T) : ((memMeta.get(key) as T | undefined) ?? null);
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
    setWriteFailed(false);
  } catch {
    setWriteFailed(true);
  }
}

async function deleteMetaRaw(key: string): Promise<void> {
  memMeta.delete(key);
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).delete(key);
    await txDone(tx);
    setWriteFailed(false);
  } catch {
    setWriteFailed(true);
  }
}

// Хуки, которые вызываются при очистке офлайн-хранилища: отмена таймера персистера, сброс очередей
// в памяти (иначе уходящая страница запишет стёртый текст обратно).
const clearHooks = new Set<() => void>();
const unsavedProbes = new Set<() => boolean>();
let wipes = 0;

/** Взять перед запросом: true — с тех пор хранилище стирали, и хвост этого запроса писать на устройство нельзя. */
export function watchOfflineWipe(): () => boolean {
  const seen = wipes;
  return () => wipes !== seen;
}

export function registerOfflineClearHook(cb: () => void): () => void {
  clearHooks.add(cb);
  return () => { clearHooks.delete(cb); };
}

/** Очередь, живущая в памяти, сообщает, есть ли в ней несохранённое: об этом спрашивает выход из аккаунта. */
export function registerUnsavedProbe(probe: () => boolean): () => void {
  unsavedProbes.add(probe);
  return () => { unsavedProbes.delete(probe); };
}

export function hasUnsavedInMemory(): boolean {
  return [...unsavedProbes].some((probe) => probe());
}

// ── Другие вкладки ─────────────────────────────────────────────────
// Хранилище у вкладок общее, а очереди в памяти и счётчик стираний у каждой свои.
const tabs = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('as-account');
const signOutListeners = new Set<(sessionId: string | null) => void>();
tabs?.addEventListener('message', (e: MessageEvent) => {
  if (e.data === 'unsaved?') {
    if (hasUnsavedInMemory()) tabs.postMessage('unsaved');
  } else if (e.data === 'signed-out') {
    for (const cb of signOutListeners) cb(null);
  } else if (e.data?.type === 'signed-out') {
    const sessionId = typeof e.data.sessionId === 'string' ? e.data.sessionId : null;
    for (const cb of signOutListeners) cb(sessionId);
  } else if (e.data?.type === 'delete-in-flight?' && Array.isArray(e.data.ids)) {
    const active = e.data.ids.filter(
      (id: unknown): id is string => typeof id === 'string' && inFlightDeleteKeys.has(id),
    );
    if (active.length > 0) tabs.postMessage({ type: 'delete-in-flight', ids: active });
  } else if (e.data?.type === 'delete-orphaned' && initializedOwnerId) {
    scheduleRestoreKeptEdits();
  }
});

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    if (inFlightDeleteKeys.size === 0) return;
    inFlightDeleteKeys.clear();
    tabs?.postMessage({ type: 'delete-orphaned' });
  });
}

// shortcut: молчание дольше этого значит «терять нечего». Браузер замораживает вкладку после минут
// в фоне: главы к этому времени записаны на устройство, карточки отправлены (кроме отказа сервера).
const TAB_ANSWER_MS = 1000;
const FOREIGN_DELETE_PROBE_MS = 150;

function probeActiveForeignDeletes(ids: readonly string[]): Promise<Set<string>> {
  if (!tabs || ids.length === 0) return Promise.resolve(new Set());
  const pending = new Set(ids);
  const active = new Set<string>();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      tabs.removeEventListener('message', hear);
      resolve(active);
    };
    const hear = (e: MessageEvent) => {
      if (e.data?.type !== 'delete-in-flight' || !Array.isArray(e.data.ids)) return;
      for (const id of e.data.ids) {
        if (typeof id === 'string' && pending.has(id)) active.add(id);
      }
      if (active.size >= pending.size) finish();
    };
    const timer = setTimeout(finish, FOREIGN_DELETE_PROBE_MS);
    tabs.addEventListener('message', hear);
    tabs.postMessage({ type: 'delete-in-flight?', ids });
  });
}

export function otherTabsHaveUnsaved(): Promise<boolean> {
  if (!tabs) return Promise.resolve(false);
  return new Promise((resolve) => {
    const finish = (answer: boolean) => {
      clearTimeout(timer);
      tabs.removeEventListener('message', hear);
      resolve(answer);
    };
    const hear = (e: MessageEvent) => { if (e.data === 'unsaved') finish(true); };
    const timer = setTimeout(() => finish(false), TAB_ANSWER_MS);
    tabs.addEventListener('message', hear);
    tabs.postMessage('unsaved?');
  });
}

/**
 * `sessionId` — сеанс, из которого вышли: вкладка, которую браузер заморозил и разбудил уже после нового
 * входа, получит это сообщение с опозданием и по нему не должна стирать данные нового сеанса (B-47).
 */
export function announceSignOut(sessionId: string | null = null): void {
  tabs?.postMessage(sessionId ? { type: 'signed-out', sessionId } : 'signed-out');
}

export function onSignOutElsewhere(cb: (sessionId: string | null) => void): () => void {
  signOutListeners.add(cb);
  return () => { signOutListeners.delete(cb); };
}

export async function getOfflineMeta<T>(key: string): Promise<T | null> {
  await ownerBarrier;
  return getMetaRaw<T>(key);
}

export function setOfflineMeta(key: string, value: unknown): Promise<void> {
  return enqueueByKey(`meta:${key}`, async () => {
    await setMetaRaw(key, value);
  });
}

export function deleteOfflineMeta(key: string): Promise<void> {
  return enqueueByKey(`meta:${key}`, async () => {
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
  wipes += 1;
  for (const cb of clearHooks) cb();
  memChapters.clear();
  memOutbox.clear();
  memMeta.clear();
  knownOutboxKeys.clear();
  inFlightCreateKeys.clear();
  inFlightDeleteKeys.clear();
  heldOutboxKeys.clear();
  memoryOnlyKeys.clear();
  setWriteFailed(false);
  clearAllDrafts();
  forgetAllWritingPlaces();
  forgetSpellcheckChoice();
  try { localStorage.removeItem('REACT_QUERY_OFFLINE_CACHE'); } catch { /* noop */ }
  const db = await openDb();
  if (!db) {
    notifyOutboxChanged();
    notifyCacheChanged();
    notifyConflictsChanged();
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
  notifyConflictsChanged();
}

// ── Правки на случай закрытия вкладки ──────────────────────────────
// IndexedDB и сеть асинхронны и при уходе со страницы не успевают: у свободной сцены отставшая
// запись откатывала текст после перезагрузки, а перед записью длинного поля карточки, места или
// события идёт чтение, ответ на которое уходящая страница уже не получит (L-35). Поэтому правка
// пишется ещё и синхронно (у глав для этого chapterDrafts), а при следующем запуске переезжает
// в outbox. Префикс `as-draft:` — чтобы выход из аккаунта стирал и эти копии.
export type KeptEdit = Extract<OutboxItem, {
  kind: 'draft_update' | 'character_update' | 'timeline_update' | 'article_update' | 'location_update' | 'connection_update';
}> & {
  /** Свободная сцена: текст, подставленный в редактор извне (TextAuthor.seen). */
  authorSeen?: string;
};

const KEPT_KEY = /^as-draft:(scene|character|timeline|article|location|connection):/;
const KEPT_DELETE_KEY = /^as-draft:delete:(chapter|draft|note|character|timeline|article):/;

const DELETE_KIND_BY_PREFIX: Record<string, OutboxDeleteItem['kind']> = {
  chapter: 'chapter_delete',
  draft: 'draft_delete',
  note: 'note_delete',
  character: 'character_delete',
  timeline: 'timeline_delete',
  article: 'article_delete',
};

const keptKey = (kind: KeptEdit['kind'], entityId: string) =>
  `as-draft:${kind === 'draft_update' ? 'scene' : kind.slice(0, -'_update'.length)}:${entityId}`;

const keptDeleteKey = (kind: OutboxDeleteItem['kind'], entityId: string) =>
  `as-draft:delete:${kind.slice(0, -'_delete'.length)}:${entityId}`;

function forgetKeptDeleteByOutboxId(id: string): void {
  const sep = id.indexOf(':');
  if (sep <= 0) return;
  const kind = DELETE_KIND_BY_PREFIX[id.slice(0, sep)];
  if (kind) forgetKeptDelete(kind, id.slice(sep + 1));
}

export function keepEditForNextLaunch(item: KeptEdit): void {
  try {
    localStorage.setItem(keptKey(item.kind, item.entityId), JSON.stringify(item));
  } catch { /* квота или приватный режим: остаются обычные пути отправки */ }
}

export function forgetKeptEdit(kind: KeptEdit['kind'], entityId: string): void {
  try { localStorage.removeItem(keptKey(kind, entityId)); } catch { /* noop */ }
}

type StoredKeptDelete = OutboxDeleteItem & { tabId?: string };

/** Синхронная запись намерения удалить: переживает немедленное закрытие или перезагрузку (B-61). */
export function keepDeleteForNextLaunch(item: OutboxDeleteItem): void {
  try {
    localStorage.setItem(keptDeleteKey(item.kind, item.entityId), JSON.stringify({ ...item, tabId }));
  } catch { /* квота или приватный режим: остаются обычные пути отправки */ }
}

export function forgetKeptDelete(kind: OutboxDeleteItem['kind'], entityId: string): void {
  try {
    const key = keptDeleteKey(kind, entityId);
    if (localStorage.getItem(key) === null) return;
    localStorage.removeItem(key);
    notifyOutboxChanged();
  } catch { /* noop */ }
}

function listKeptEdits(): KeptEdit[] {
  const found: KeptEdit[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !KEPT_KEY.test(key)) continue;
      const item = JSON.parse(localStorage.getItem(key) ?? 'null') as KeptEdit | null;
      if (item?.patch && keptKey(item.kind, item.entityId) === key) found.push(item);
    }
  } catch { /* повреждённая запись или нет доступа */ }
  return found;
}

function stripTabId(record: StoredKeptDelete): OutboxDeleteItem {
  if (!('tabId' in record)) return record;
  const { tabId: _tabId, ...item } = record;
  return item as OutboxDeleteItem;
}

function readKeptDeleteRecord(kind: OutboxDeleteItem['kind'], entityId: string): StoredKeptDelete | null {
  try {
    const key = keptDeleteKey(kind, entityId);
    const item = JSON.parse(localStorage.getItem(key) ?? 'null') as StoredKeptDelete | null;
    return item && isDeleteKind(item.kind) && keptDeleteKey(item.kind, item.entityId) === key ? item : null;
  } catch {
    return null;
  }
}

function listKeptDeleteRecords(): StoredKeptDelete[] {
  const found: StoredKeptDelete[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !KEPT_DELETE_KEY.test(key)) continue;
      try {
        const item = JSON.parse(localStorage.getItem(key) ?? 'null') as StoredKeptDelete | null;
        if (item && isDeleteKind(item.kind) && keptDeleteKey(item.kind, item.entityId) === key) found.push(item);
      } catch { /* повреждённая запись */ }
    }
  } catch { /* нет доступа к localStorage */ }
  return found;
}

function listKeptDeletes(): OutboxDeleteItem[] {
  return listKeptDeleteRecords().map(stripTabId);
}

function listKeptDeletesForBook(
  bookId: string,
  kind?: OutboxDeleteItem['kind'],
): OutboxDeleteItem[] {
  return listKeptDeletes().filter((item) => item.bookId === bookId && (!kind || item.kind === kind));
}

function mergeOutboxWithKeptDeletes(
  outbox: readonly OutboxItem[],
  keptDeletes: readonly OutboxDeleteItem[],
): OutboxItem[] {
  if (keptDeletes.length === 0) return outbox as OutboxItem[];
  const outboxDeleteIds = new Set(outbox.filter((i) => isDeleteKind(i.kind)).map((i) => i.id));
  const extra = keptDeletes.filter((d) => !outboxDeleteIds.has(d.id));
  if (extra.length === 0) return outbox as OutboxItem[];
  const extraIds = new Set(extra.map((d) => d.id));
  return [...outbox.filter((i) => !extraIds.has(i.id)), ...extra];
}

/** Записи outbox книги вместе с ещё не перенесёнными синхронными удалениями из localStorage. */
export async function listOutboxWithKeptDeletes(
  bookId: string,
  deleteKind?: OutboxDeleteItem['kind'],
): Promise<OutboxItem[]> {
  const outbox = await listOutboxItems(bookId);
  return mergeOutboxWithKeptDeletes(outbox, listKeptDeletesForBook(bookId, deleteKind));
}

function sameDeleteSeen(a: OutboxDeleteItem, b: OutboxDeleteItem): boolean {
  const seenA = 'seen' in a ? a.seen : undefined;
  const seenB = 'seen' in b ? b.seen : undefined;
  if (seenA === seenB) return true;
  if (!seenA || !seenB || seenA.length !== seenB.length) return false;
  return seenA.every((v, i) => v === seenB[i]);
}

/**
 * Черновик главы пишется в localStorage сразу, а запись очереди в IndexedDB при перезагрузке страницы
 * может не успеть. Тогда очередь отстаёт на последние слова, и без сверки они пропадали: отправка
 * отставшего текста стирала и черновик (T-51). 'aside' — текст другой цепочки правок: его в «Версии».
 */
function catchUpWithDraft(existing: OutboxItem | undefined, draft: ChapterDraft): OutboxItem | 'aside' | null {
  if (existing?.kind !== 'chapter_update' && existing?.kind !== 'chapter_create') return null;
  const text = queuedText(existing);
  if (text === draft.content || draft.savedAt <= (existing.textAt ?? 0)) return null;
  if (text === undefined) {
    if (existing.kind !== 'chapter_update' || existing.baseUpdatedAt !== draft.base) return null;
  } else if (!draft.writer || draft.writer !== existing.writer) {
    if (containsWhole(text, draft.content)) return null;
    if (!containsWhole(draft.content, text)) return 'aside';
  }
  const fields = { content: draft.content, words: countWords(draft.content) };
  const common = { writer: draft.writer ?? existing.writer, textAt: draft.savedAt };
  if (existing.kind === 'chapter_create') {
    return withNextRev(existing, { ...existing, ...common, payload: { ...existing.payload, ...fields } });
  }
  return withNextRev(existing, {
    ...existing,
    ...common,
    patch: { ...existing.patch, ...fields },
    // Между записями сервер принял прежний текст: черновик уже отсчитан от новой версии.
    ...(draft.base && draft.base !== existing.baseUpdatedAt && { baseUpdatedAt: draft.base, baseContent: null }),
  });
}

/** Только внутри цепочки ownerBarrier. */
async function restoreChapterDraftsRaw(): Promise<void> {
  const drafts = listDrafts();
  const db = drafts.length ? await openDb() : null;
  if (!db) return;
  for (const { chapterId, draft } of drafts) {
    const id = `chapter:${chapterId}`;
    let aside = false;
    try {
      const decision = await decideInIndexedDb(db, id, (existing) => {
        const next = catchUpWithDraft(existing, draft);
        aside = next === 'aside';
        return next && next !== 'aside' ? { put: next } : null;
      });
      applyDecisionToMemory(id, decision);
      if (decision) notifyOutboxChanged();
    } catch { continue; /* черновик остаётся на месте */ }
    if (aside) setDraftAside(chapterId, draft);
  }
}

/** Только внутри цепочки ownerBarrier: обычная запись в outbox сама ждёт этот барьер. */
async function restoreKeptEditsRaw(): Promise<void> {
  const kept = listKeptEdits();
  const keptDeletes = listKeptDeleteRecords();
  if (kept.length === 0 && keptDeletes.length === 0) return;
  const foreignIds = keptDeletes
    .filter((d) => !inFlightDeleteKeys.has(d.id) && d.tabId && d.tabId !== tabId)
    .map((d) => d.id);
  const activeForeignIds = foreignIds.length > 0 ? await probeActiveForeignDeletes(foreignIds) : new Set<string>();
  const db = await openDb();
  let changed = false;
  for (const { authorSeen, ...item } of kept) {
    const by = item.writer ? { writer: item.writer, seen: authorSeen } : undefined;
    const merge = (existing: OutboxItem | undefined): OutboxDecision => {
      // После отложенной копии тот же редактор успел записать более новый текст.
      if (by && existing?.writer === by.writer && (existing.textAt ?? 0) >= item.queuedAt) return null;
      // Другая вкладка набирала поверх этого текста: её продолжение новее отложенной копии.
      if (by && existing && existing.writer !== by.writer && isCovered(item, queuedText(existing) ?? '')) return null;
      return decideUpsert(existing, item, by);
    };
    let decision: OutboxDecision;
    try {
      decision = db ? await decideInIndexedDb(db, item.id, merge) : merge(memOutbox.get(item.id));
    } catch {
      continue; // запись остаётся до следующего запуска
    }
    applyDecisionToMemory(item.id, decision);
    forgetKeptEdit(item.kind, item.entityId);
    changed = true;
  }
  for (const rawRecord of keptDeletes) {
    if (inFlightDeleteKeys.has(rawRecord.id) || activeForeignIds.has(rawRecord.id)) continue;
    // Перечитываем после асинхронного опроса вкладок: владелец мог уже завершить или обновить запись.
    const latest = readKeptDeleteRecord(rawRecord.kind, rawRecord.entityId);
    if (!latest) continue;
    if (latest.tabId && latest.tabId !== rawRecord.tabId && latest.tabId !== tabId) continue;
    const item = stripTabId(latest);
    const decide = (existing: OutboxItem | undefined): OutboxDecision => {
      if (existing && isDeleteKind(existing.kind) && existing.kind === item.kind && existing.entityId === item.entityId) {
        const next = item.kind === 'chapter_delete'
          ? keepUnsentChapter(existing, item)
          : (item.kind === 'draft_delete' && existing.kind === 'draft_delete' && !item.seen && existing.seen
            ? { ...item, seen: existing.seen }
            : item);
        if (sameDeleteSeen(existing, next)) return null;
      }
      return decideOfflineDelete(existing, item, false);
    };
    let decision: OutboxDecision;
    let persistedToIdb = false;
    if (!db) {
      decision = decide(memOutbox.get(item.id));
    } else {
      try {
        decision = await decideInIndexedDb(db, item.id, decide);
        memoryOnlyKeys.delete(item.id);
        setWriteFailed(false);
        persistedToIdb = true;
      } catch {
        decision = decide(memOutbox.get(item.id));
        if (decision && 'put' in decision) memoryOnlyKeys.add(item.id);
        else if (decision && 'delete' in decision) memoryOnlyKeys.delete(item.id);
        setWriteFailed(true);
      }
    }
    applyDecisionToMemory(item.id, decision);
    if (decision) changed = true;
    if ((decision && 'delete' in decision) || (persistedToIdb && !memoryOnlyKeys.has(item.id))) {
      forgetKeptDelete(item.kind, item.entityId);
    }
  }
  if (changed) notifyOutboxChanged();
}

function scheduleRestoreKeptEdits(): Promise<void> {
  const prevBarrier = ownerBarrier;
  const pendingKeyOps = Array.from(keyChains.values());
  const op = prevBarrier.catch(() => {}).then(async () => {
    if (pendingKeyOps.length > 0) await Promise.allSettled(pendingKeyOps);
    await restoreKeptEditsRaw();
  });
  ownerBarrier = op;
  return op;
}

/** Книгу удалили: на устройстве не должно остаться ни её текста, ни неотправленных правок. */
export async function forgetBookOnDevice(bookId: string, chapterIds: readonly string[]): Promise<void> {
  const [items, cached] = await Promise.all([listOutboxItems(bookId), listCachedChaptersForBook(bookId)]);
  // Черновики лежат по id главы, а не книги.
  const ids = [...chapterIds, ...cached.map((c) => c.id), ...items.map((i) => i.entityId)];
  for (const id of ids) {
    clearDraft(id);
    for (const aside of listDraftsAside(id)) forgetDraftAside(aside.key);
  }
  for (const edit of listKeptEdits()) if (edit.bookId === bookId) forgetKeptEdit(edit.kind, edit.entityId);
  for (const del of listKeptDeletes()) if (del.bookId === bookId) forgetKeptDelete(del.kind, del.entityId);
  for (const text of listLostTexts()) if (text.bookId === bookId) forgetLostText(text.key);
  forgetWritingPlace(bookId);
  await Promise.all([
    ...items.map((i) => removeOutboxItem(i.id)),
    ...cached.map((c) => deleteCachedChapterContent(c.id)),
    deleteOfflineMeta(`book:${bookId}`),
    clearBookOfflineConflicts(bookId),
  ]);
}

/**
 * Гарантирует, что на общем устройстве офлайн-кэш принадлежит текущему пользователю.
 * Все чтения/записи offlineStore ждут завершения проверки, чтобы не возникло гонки.
 * Повторные вызовы для уже инициализированного `userId` (StrictMode, getSession, TOKEN_REFRESHED)
 * возвращают текущий барьер без повторного запуска restoreKeptEditsRaw.
 */
export function ensureOfflineStoreOwner(userId: string): Promise<void> {
  if (initializedOwnerId === userId) return ownerBarrier;
  initializedOwnerId = userId;
  const prevBarrier = ownerBarrier;
  const pendingKeyOps = Array.from(keyChains.values());
  const check = prevBarrier.catch(() => {}).then(async () => {
    if (pendingKeyOps.length > 0) await Promise.allSettled(pendingKeyOps);
    const prev = await getMetaRaw<string>('ownerUserId');
    if (prev && prev !== userId) {
      await clearStoresRaw();
    }
    if (prev !== userId) {
      await setMetaRaw('ownerUserId', userId);
    }
    adoptSpellcheckOwner(userId);
    await restoreChapterDraftsRaw();
    await restoreKeptEditsRaw();
  });
  ownerBarrier = check;
  return check;
}

export function clearOfflineStore(): Promise<void> {
  initializedOwnerId = null;
  const prevBarrier = ownerBarrier;
  const pendingKeyOps = Array.from(keyChains.values());
  const op = prevBarrier.catch(() => {}).then(async () => {
    if (pendingKeyOps.length > 0) await Promise.allSettled(pendingKeyOps);
    await clearStoresRaw();
  });
  ownerBarrier = op;
  return op;
}

/** Только для тестов: имитирует перезагрузку вкладки без очистки сохранённых данных. */
export function resetOfflineStoreLaunchForTest(): void {
  initializedOwnerId = null;
  inFlightDeleteKeys.clear();
  tabId = newClientUuid();
}

/** Реактивный счётчик несинхронизированных правок в очереди (для баннера и статуса). */
export function useOfflinePendingCount(bookId?: string): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    let alive = true;
    let reqId = 0;
    const refresh = () => {
      const id = ++reqId;
      void countOutboxItems(bookId).then((n) => {
        if (alive && id === reqId) setCount(n);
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

/** Реактивный список записей outbox для книги (для оверлея кэша в useCharacters / useTimelineEvents). */
export function useOutboxBookItems(bookId: string | undefined): OutboxItem[] {
  const [items, setItems] = useState<OutboxItem[]>(() => (bookId ? listKeptDeletesForBook(bookId) : []));
  const lastBookRef = useRef(bookId);

  useEffect(() => {
    if (!bookId) {
      lastBookRef.current = bookId;
      setItems([]);
      return;
    }
    if (lastBookRef.current !== bookId) {
      lastBookRef.current = bookId;
      setItems(listKeptDeletesForBook(bookId));
    }
    let alive = true;
    let reqId = 0;
    const refresh = () => {
      const id = ++reqId;
      void listOutboxWithKeptDeletes(bookId).then((next) => {
        if (alive && id === reqId) setItems(next);
      });
    };
    refresh();
    window.addEventListener(OFFLINE_OUTBOX_EVENT, refresh);
    return () => {
      alive = false;
      window.removeEventListener(OFFLINE_OUTBOX_EVENT, refresh);
    };
  }, [bookId]);

  return items;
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
    let reqId = 0;
    const idSet = chapterIds ? new Set(chapterIds) : undefined;
    const refresh = () => {
      const id = ++reqId;
      void getBookOfflineStats(bookId, idSet).then((next) => {
        if (alive && id === reqId) setStats(next);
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

// ── Журнал конфликтов после долгого офлайна ─────────────────────────

/** Фиксирует конфликт синхронизации главы (серверная версия сохранена в «Версиях»). */
export function recordOfflineConflict(
  record: Omit<OfflineConflictRecord, 'id'>,
): Promise<void> {
  return enqueueByKey(`meta:${CONFLICTS_META_KEY}`, async () => {
    const prev = (await getMetaRaw<OfflineConflictRecord[]>(CONFLICTS_META_KEY)) ?? [];
    const existing = prev.find(
      (c) => c.bookId === record.bookId && c.chapterId === record.chapterId,
    );
    const nextItem: OfflineConflictRecord = {
      ...record,
      id: existing?.id ?? newClientUuid(),
    };
    const filtered = prev.filter(
      (c) => !(c.bookId === record.bookId && c.chapterId === record.chapterId),
    );
    const next = [nextItem, ...filtered].slice(0, MAX_CONFLICTS_RECORDS);
    await setMetaRaw(CONFLICTS_META_KEY, next);
    notifyConflictsChanged();
  });
}

export async function listOfflineConflicts(bookId?: string): Promise<OfflineConflictRecord[]> {
  await ownerBarrier;
  const all = (await getMetaRaw<OfflineConflictRecord[]>(CONFLICTS_META_KEY)) ?? [];
  const list = bookId ? all.filter((c) => c.bookId === bookId) : all;
  return [...list].sort((a, b) => b.createdAt - a.createdAt);
}

export function dismissOfflineConflict(conflictId: string): Promise<void> {
  return enqueueByKey(`meta:${CONFLICTS_META_KEY}`, async () => {
    const prev = (await getMetaRaw<OfflineConflictRecord[]>(CONFLICTS_META_KEY)) ?? [];
    const next = prev.filter((c) => c.id !== conflictId);
    if (next.length === prev.length) return;
    await setMetaRaw(CONFLICTS_META_KEY, next);
    notifyConflictsChanged();
  });
}

export function dismissOfflineConflictByChapter(chapterId: string): Promise<void> {
  return enqueueByKey(`meta:${CONFLICTS_META_KEY}`, async () => {
    const prev = (await getMetaRaw<OfflineConflictRecord[]>(CONFLICTS_META_KEY)) ?? [];
    const next = prev.filter((c) => c.chapterId !== chapterId);
    if (next.length === prev.length) return;
    await setMetaRaw(CONFLICTS_META_KEY, next);
    notifyConflictsChanged();
  });
}

export function clearBookOfflineConflicts(bookId: string): Promise<void> {
  return enqueueByKey(`meta:${CONFLICTS_META_KEY}`, async () => {
    const prev = (await getMetaRaw<OfflineConflictRecord[]>(CONFLICTS_META_KEY)) ?? [];
    const next = prev.filter((c) => c.bookId !== bookId);
    if (next.length === prev.length) return;
    await setMetaRaw(CONFLICTS_META_KEY, next);
    notifyConflictsChanged();
  });
}

export function useOfflineConflicts(bookId?: string): OfflineConflictRecord[] {
  const [items, setItems] = useState<OfflineConflictRecord[]>([]);

  useEffect(() => {
    let alive = true;
    let reqId = 0;
    const refresh = () => {
      const id = ++reqId;
      void listOfflineConflicts(bookId).then((next) => {
        if (alive && id === reqId) setItems(next);
      });
    };
    refresh();
    window.addEventListener(OFFLINE_CONFLICTS_EVENT, refresh);
    return () => {
      alive = false;
      window.removeEventListener(OFFLINE_CONFLICTS_EVENT, refresh);
    };
  }, [bookId]);

  return items;
}

// ── Локальный экстренный бэкап несинхронизированной очереди ────────

// Поля очереди, в которых набранное автором. Числа (position главы) отсеиваются по типу.
const TEXT_FIELDS = [
  'title', 'name', 'age', 'position', 'synopsis', 'content', 'text', 'quote', 'appearance', 'personality',
  'interior_life', 'exterior_life', 'gap', 'backstory', 'notes', 'description',
  'category', 'body',
];

/** Набранное из очереди простым текстом — чтобы автор мог унести его из вкладки. */
export function outboxPlainText(items: OutboxItem[]): string {
  return items.map((item) => {
    const fields = ('payload' in item ? item.payload : 'patch' in item ? item.patch : {}) as Record<string, unknown>;
    return TEXT_FIELDS.map((key) => {
      const value = fields[key];
      if (typeof value !== 'string') return '';
      return (key === 'content' ? htmlToText(value) : value).trim();
    }).filter(Boolean).join('\n\n');
  }).filter(Boolean).join('\n\n———\n\n');
}

export async function buildOfflineBackupSnapshot(
  bookId?: string,
  bookTitle?: string | null,
): Promise<OfflineBackupSnapshot> {
  const items = await listOutboxItems(bookId);
  return {
    format: 'avtorstudio-offline-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    bookId: bookId ?? null,
    bookTitle: bookTitle ?? null,
    pendingCount: items.length,
    items,
  };
}

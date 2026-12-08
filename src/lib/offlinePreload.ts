// Фоновая предзагрузка текстов глав открытой книги в IndexedDB.
// Когда пользователь открывает книгу в онлайне, недостающие и обновлённые главы
// тихо докачиваются пачками, чтобы при внезапном переходе в офлайн (самолёт, поезд)
// вся рукопись уже была доступна на устройстве.

import { useEffect, useRef } from 'react';
import { listChaptersContentByIds, type ChapterMeta } from './chapters';
import {
  deleteCachedChapterContent,
  listCachedChaptersForBook,
  listOutboxItems,
  putCachedChapterContentsBulk,
  setBookOfflineMeta,
  watchOfflineWipe,
} from './offlineStore';
import { offlineChapters } from './offlineEntities';
import { isNavigatorOffline } from './useOnlineStatus';

const PRELOAD_BATCH_SIZE = 15;
let storagePersistRequested = false;
const inFlightBooks = new Map<string, Promise<number>>();

function requestPersistentStorageOnce(): void {
  if (storagePersistRequested) return;
  storagePersistRequested = true;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      void navigator.storage.persist().catch(() => {});
    }
  } catch { /* noop */ }
}

export function preloadBookChaptersOffline(
  bookId: string,
  chapters: ChapterMeta[],
  isCancelled: () => boolean = () => false,
): Promise<number> {
  if (!bookId || chapters.length === 0) return Promise.resolve(0);
  if (isNavigatorOffline()) return Promise.resolve(0);

  const running = inFlightBooks.get(bookId);
  if (running) return running;

  const wiped = watchOfflineWipe();
  const stopped = () => isCancelled() || wiped();
  const task = (async (): Promise<number> => {
    requestPersistentStorageOnce();

    const [cached, outbox] = await Promise.all([
      listCachedChaptersForBook(bookId),
      listOutboxItems(bookId),
    ]);
    if (stopped()) return 0;

    const cachedMap = new Map(cached.map((c) => [c.id, c]));
    const activeIds = new Set(chapters.map((c) => c.id));
    const dirtyIds = new Set(
      outbox
        .filter((item) => item.kind === 'chapter_update' || item.kind === 'chapter_create' || item.kind === 'chapter_delete')
        .map((item) => item.entityId),
    );

    // Удаляем из IDB устаревшие главы, которых больше нет в книге (удалены на другом устройстве).
    for (const c of cached) {
      if (!activeIds.has(c.id) && !dirtyIds.has(c.id)) {
        await deleteCachedChapterContent(c.id);
      }
    }

    const staleIds: string[] = [];
    for (const ch of chapters) {
      // Не перезаписываем главы, в которых есть локальные несинхронизированные правки.
      if (dirtyIds.has(ch.id)) continue;
      const hit = cachedMap.get(ch.id);
      if (!hit || hit.updatedAt !== ch.updated_at) {
        staleIds.push(ch.id);
      }
    }

    let loadedCount = 0;
    for (let i = 0; i < staleIds.length; i += PRELOAD_BATCH_SIZE) {
      if (stopped()) return loadedCount;
      if (isNavigatorOffline()) return loadedCount;

      const batch = staleIds.slice(i, i + PRELOAD_BATCH_SIZE);
      const rows = await listChaptersContentByIds(bookId, batch);
      if (stopped()) return loadedCount;

      // Повторно сверяемся с outbox на случай, если автор начал править главу во время загрузки.
      const latestOutbox = await listOutboxItems(bookId);
      const latestDirty = new Set(latestOutbox.map((item) => item.id));
      const now = Date.now();
      const toStore = rows
        .filter((r) => !latestDirty.has(offlineChapters.key(r.id)))
        .map((r) => ({
          id: r.id,
          bookId,
          content: r.content,
          updatedAt: r.updated_at,
          cachedAt: now,
        }));

      if (toStore.length > 0) {
        await putCachedChapterContentsBulk(toStore);
        loadedCount += toStore.length;
      }
    }

    if (!stopped()) {
      await setBookOfflineMeta({
        bookId,
        chapterCount: chapters.length,
        preloadedAt: Date.now(),
      });
    }
    return loadedCount;
  })().finally(() => {
    inFlightBooks.delete(bookId);
  });

  inFlightBooks.set(bookId, task);
  return task;
}

/**
 * Тихо кэширует главы книги в IndexedDB при открытии в онлайне (и при возврате сети).
 */
export function useOfflineBookPreload(
  bookId: string | undefined,
  chapters: ChapterMeta[] | undefined,
): void {
  const chaptersRef = useRef(chapters);
  chaptersRef.current = chapters;

  // Подпись состава и версий глав: запускаем предзагрузку только когда список реально изменился.
  const signature = chapters
    ? chapters.map((c) => `${c.id}:${c.updated_at}`).join('|')
    : '';

  useEffect(() => {
    if (!bookId || !signature) return;
    let cancelled = false;

    const run = () => {
      const current = chaptersRef.current;
      if (!current || current.length === 0) return;
      void preloadBookChaptersOffline(bookId, current, () => cancelled).catch(() => {
        // Фоновая предзагрузка не должна мешать работе в редакторе.
      });
    };

    // Не конкурируем с первым рендером активной главы — стартуем после небольшой паузы.
    const timer = setTimeout(run, 1200);
    window.addEventListener('online', run);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      window.removeEventListener('online', run);
    };
  }, [bookId, signature]);
}

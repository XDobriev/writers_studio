// Глобальная фоновая синхронизация outbox для книг, которые НЕ открыты
// сейчас в активном редакторе (Editor/Focus/Split).
// Закрывает сценарий: автор правил Книгу A в офлайне, ушёл на полку /books или
// в Книгу B, затем появилась сеть — правки Книги A всё равно отправятся в облако.

import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from './supabase';
import { useAuth } from './auth';
import { useOnlineStatus } from './useOnlineStatus';
import { countWords, getChapterState, updateChapterMeta } from './chapters';
import { createVersion } from './versions';
import { clearDraft } from './chapterDrafts';
import { updateDraftScene } from './draftScenes';
import { QUERY_KEYS } from './queries';
import {
  listOutboxItems,
  putCachedChapterContent,
  removeOutboxItem,
  type OutboxItem,
} from './offlineStore';

const activeAutosaveBooks = new Map<string, number>();

/** Регистрирует книгу, за синхронизацию которой сейчас отвечает смонтированный useChapterAutosave. */
export function registerActiveAutosaveBook(bookId: string): () => void {
  activeAutosaveBooks.set(bookId, (activeAutosaveBooks.get(bookId) ?? 0) + 1);
  return () => {
    const next = (activeAutosaveBooks.get(bookId) ?? 1) - 1;
    if (next <= 0) activeAutosaveBooks.delete(bookId);
    else activeAutosaveBooks.set(bookId, next);
  };
}

function isBookOwnedByActiveEditor(bookId: string): boolean {
  return (activeAutosaveBooks.get(bookId) ?? 0) > 0;
}

const timeLabel = (d: Date) => d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

async function syncOneBackgroundItem(item: OutboxItem, userId: string): Promise<boolean> {
  if (isBookOwnedByActiveEditor(item.bookId)) return false;

  if (item.kind === 'chapter_update') {
    const guarded = item.patch.content !== undefined;
    let meta = await updateChapterMeta(item.entityId, item.patch, guarded ? item.baseUpdatedAt : undefined);
    if (!meta && guarded) {
      // Убеждаемся, что сессия активна, прежде чем считать null конфликтом/удалением.
      const { data } = await supabase.auth.getSession();
      if (!data.session?.access_token) throw new Error('Auth session not ready');

      const server = await getChapterState(item.entityId);
      if (!server) {
        // Глава удалена на сервере — удаляем застрявшую запись из очереди, текст остался в localStorage-черновике.
        await removeOutboxItem(item.id);
        return true;
      }
      if (server.content && server.content !== item.patch.content) {
        await createVersion(
          item.entityId,
          userId,
          server.content,
          countWords(server.content),
          'manual',
          `Из другого окна · ${timeLabel(new Date())}`,
        );
      }
      meta = await updateChapterMeta(item.entityId, item.patch);
    }
    if (!meta) return false;
    if (item.patch.content !== undefined) {
      clearDraft(item.entityId);
      await putCachedChapterContent({
        id: item.entityId,
        bookId: item.bookId,
        content: item.patch.content,
        updatedAt: meta.updated_at,
        cachedAt: Date.now(),
      });
    }
    await removeOutboxItem(item.id);
    return true;
  }

  if (item.kind === 'draft_update') {
    await updateDraftScene(item.entityId, item.patch);
    await removeOutboxItem(item.id);
    return true;
  }

  return false;
}

export function useGlobalOfflineSync(): void {
  const { session, isOfflineSession } = useAuth();
  const isOnline = useOnlineStatus();
  const queryClient = useQueryClient();
  const runningRef = useRef(false);

  const userId = session?.user?.id;
  const accessToken = session?.access_token;

  useEffect(() => {
    if (!isOnline || isOfflineSession || !userId || !accessToken) return;
    if (runningRef.current) return;

    let cancelled = false;
    const run = async () => {
      runningRef.current = true;
      try {
        const items = await listOutboxItems();
        const syncedBooks = new Set<string>();
        for (const item of items) {
          if (cancelled || navigator.onLine === false) break;
          if (isBookOwnedByActiveEditor(item.bookId)) continue;
          try {
            const ok = await syncOneBackgroundItem(item, userId);
            if (ok && item.bookId) syncedBooks.add(item.bookId);
          } catch {
            // Оставляем элемент в outbox — повторим при следующем online/фокусе.
          }
        }
        for (const bId of syncedBooks) {
          void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapters(bId) });
          void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.draftScenes(bId) });
        }
      } finally {
        runningRef.current = false;
      }
    };

    // Небольшая пауза, чтобы активный редактор успел зарегистрироваться при переходе.
    const timer = setTimeout(() => { void run(); }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOnline, isOfflineSession, userId, accessToken, queryClient]);
}

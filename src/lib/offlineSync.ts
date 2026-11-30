// Глобальная фоновая синхронизация outbox:
// 1. Для книг вне активного редактора (Editor/Focus/Split) синхронизирует все операции (главы, сцены, заметки).
// 2. Для заметок (note_create / note_update / note_delete) и офлайн-удалений (chapter_delete / draft_delete)
//    синхронизирует всегда (useChapterAutosave ими не управляет).
// Порядок выполнения соблюдает FK: chapter_create → draft_create → note_create → *_update → *_delete.

import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from './supabase';
import { useAuth } from './auth';
import { useOnlineStatus } from './useOnlineStatus';
import { countWords, createChapter, deleteChapter, getChapterState, updateChapterMeta } from './chapters';
import { createVersion } from './versions';
import { clearDraft } from './chapterDrafts';
import { createDraftScene, deleteDraftScene, updateDraftScene } from './draftScenes';
import { createNote, deleteNote, updateNote } from './notes';
import { QUERY_KEYS } from './queries';
import {
  OFFLINE_OUTBOX_EVENT,
  deleteCachedChapterContent,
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

const SYNC_PRIORITY: Record<OutboxItem['kind'], number> = {
  chapter_create: 1,
  draft_create: 2,
  note_create: 3,
  chapter_update: 4,
  draft_update: 4,
  note_update: 4,
  note_delete: 5,
  draft_delete: 5,
  chapter_delete: 5,
};

const timeLabel = (d: Date) => d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

function isEditorManagedItem(item: OutboxItem): boolean {
  return (
    item.kind === 'chapter_create'
    || item.kind === 'chapter_update'
    || item.kind === 'draft_create'
    || item.kind === 'draft_update'
  );
}

async function syncOneBackgroundItem(
  item: OutboxItem,
  userId: string,
  pendingChapterCreateIds: Set<string>,
): Promise<'chapters' | 'drafts' | 'notes' | null> {
  if (isEditorManagedItem(item) && isBookOwnedByActiveEditor(item.bookId)) return null;

  switch (item.kind) {
    case 'chapter_create': {
      const created = await createChapter(item.bookId, userId, item.payload);
      clearDraft(item.entityId);
      await putCachedChapterContent({
        id: created.id,
        bookId: item.bookId,
        content: created.content,
        updatedAt: created.updated_at,
        cachedAt: Date.now(),
      });
      await removeOutboxItem(item.id);
      pendingChapterCreateIds.delete(item.entityId);
      return 'chapters';
    }

    case 'chapter_update': {
      const guarded = item.patch.content !== undefined;
      let meta = await updateChapterMeta(item.entityId, item.patch, guarded ? item.baseUpdatedAt : undefined);
      if (!meta && guarded) {
        const { data } = await supabase.auth.getSession();
        if (!data.session?.access_token) throw new Error('Auth session not ready');

        const server = await getChapterState(item.entityId);
        if (!server) {
          await removeOutboxItem(item.id);
          return 'chapters';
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
      if (!meta) return null;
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
      return 'chapters';
    }

    case 'chapter_delete': {
      await deleteChapter(item.entityId);
      clearDraft(item.entityId);
      await deleteCachedChapterContent(item.entityId);
      await removeOutboxItem(item.id);
      return 'chapters';
    }

    case 'draft_create': {
      await createDraftScene(item.bookId, userId, item.payload);
      await removeOutboxItem(item.id);
      return 'drafts';
    }

    case 'draft_update': {
      try {
        await updateDraftScene(item.entityId, item.patch);
      } catch (err) {
        if ((err as { code?: string })?.code === 'PGRST116') {
          const { data } = await supabase.auth.getSession();
          if (data.session?.access_token) {
            await removeOutboxItem(item.id);
            return 'drafts';
          }
        }
        throw err;
      }
      await removeOutboxItem(item.id);
      return 'drafts';
    }

    case 'draft_delete': {
      await deleteDraftScene(item.entityId);
      await removeOutboxItem(item.id);
      return 'drafts';
    }

    case 'note_create': {
      // Если заметка привязана к главе, которая ещё ждёт chapter_create — пропустим до завершения создания главы.
      if (item.payload.chapter_id && pendingChapterCreateIds.has(item.payload.chapter_id)) {
        return null;
      }
      try {
        await createNote(
          item.bookId,
          item.payload.kind,
          item.payload.text,
          item.payload.custom_label ?? undefined,
          item.payload.custom_color ?? undefined,
          item.payload.chapter_id ?? undefined,
          { id: item.payload.id, userId, position: item.payload.position },
        );
      } catch (err) {
        // Глава удалена на другом устройстве (FK 23503) — сохраняем заметку как общую по книге.
        if ((err as { code?: string })?.code === '23503' && item.payload.chapter_id) {
          await createNote(
            item.bookId,
            item.payload.kind,
            item.payload.text,
            item.payload.custom_label ?? undefined,
            item.payload.custom_color ?? undefined,
            undefined,
            { id: item.payload.id, userId, position: item.payload.position },
          );
        } else {
          throw err;
        }
      }
      await removeOutboxItem(item.id);
      return 'notes';
    }

    case 'note_update': {
      try {
        await updateNote(
          item.entityId,
          item.patch.kind,
          item.patch.text,
          item.patch.custom_label ?? undefined,
          item.patch.custom_color ?? undefined,
        );
      } catch (err) {
        if ((err as { code?: string })?.code === 'PGRST116') {
          const { data } = await supabase.auth.getSession();
          if (data.session?.access_token) {
            await removeOutboxItem(item.id);
            return 'notes';
          }
        }
        throw err;
      }
      await removeOutboxItem(item.id);
      return 'notes';
    }

    case 'note_delete': {
      await deleteNote(item.entityId);
      await removeOutboxItem(item.id);
      return 'notes';
    }
  }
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

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let rerunPending = false;

    const scheduleRun = () => {
      if (cancelled) return;
      if (runningRef.current) {
        rerunPending = true;
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { void run(); }, 400);
    };

    const run = async () => {
      if (runningRef.current || cancelled) return;
      runningRef.current = true;
      rerunPending = false;
      try {
        const rawItems = await listOutboxItems();
        if (rawItems.length === 0) return;

        const items = [...rawItems].sort((a, b) => {
          const pa = SYNC_PRIORITY[a.kind];
          const pb = SYNC_PRIORITY[b.kind];
          return pa !== pb ? pa - pb : a.queuedAt - b.queuedAt;
        });

        const pendingChapterCreateIds = new Set(
          items.filter((it) => it.kind === 'chapter_create').map((it) => it.entityId),
        );

        const dirtyChapters = new Set<string>();
        const dirtyDrafts = new Set<string>();
        const dirtyNotes = new Set<string>();

        for (const item of items) {
          if (cancelled || navigator.onLine === false) break;
          try {
            const domain = await syncOneBackgroundItem(item, userId, pendingChapterCreateIds);
            if (domain === 'chapters' && item.bookId) dirtyChapters.add(item.bookId);
            if (domain === 'drafts' && item.bookId) dirtyDrafts.add(item.bookId);
            if (domain === 'notes' && item.bookId) dirtyNotes.add(item.bookId);
          } catch {
            // Оставляем элемент в outbox — повторим при следующем online / изменении очереди.
          }
        }

        for (const bId of dirtyChapters) {
          void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapters(bId) });
        }
        for (const bId of dirtyDrafts) {
          void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.draftScenes(bId) });
        }
        for (const bId of dirtyNotes) {
          void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.notes(bId) });
        }
      } finally {
        runningRef.current = false;
        if (rerunPending && !cancelled) {
          rerunPending = false;
          scheduleRun();
        }
      }
    };

    scheduleRun();
    window.addEventListener(OFFLINE_OUTBOX_EVENT, scheduleRun);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener(OFFLINE_OUTBOX_EVENT, scheduleRun);
    };
  }, [isOnline, isOfflineSession, userId, accessToken, queryClient]);
}

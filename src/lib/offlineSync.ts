// Глобальная фоновая синхронизация outbox:
// 1. Для книг вне активного редактора (Editor/Focus/Split) синхронизирует все операции
//    (главы, сцены, заметки, персонажи, события хронологии).
// 2. Для заметок, персонажей, хронологии и офлайн-удалений синхронизирует всегда
//    (useChapterAutosave ими не управляет).
// Порядок выполнения соблюдает FK:
// chapter_create → character_create / draft_create → note_create / timeline_create → *_update → *_delete.

import { useEffect, useRef } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { supabase } from './supabase';
import { useAuth } from './auth';
import { useOnlineStatus } from './useOnlineStatus';
import { countWords, createChapter, deleteChapter, getChapterState, updateChapterMeta, type ChapterMeta } from './chapters';
import { createVersion } from './versions';
import { clearDraft } from './chapterDrafts';
import { invalidateAfterChapterDelete } from './chapterMutations';
import { createDraftScene, deleteDraftScene, updateDraftScene } from './draftScenes';
import { createNote, deleteNote, updateNote } from './notes';
import { createCharacter, deleteCharacter, updateCharacter } from './characters';
import { createTimelineEvent, deleteTimelineEvent, updateTimelineEvent } from './timeline';
import { QUERY_KEYS } from './queries';
import {
  OFFLINE_OUTBOX_EVENT,
  completeOutboxItem,
  deleteCachedChapterContent,
  listOutboxItems,
  markOutboxCreateInFlight,
  putCachedChapterContent,
  recordOfflineConflict,
  unmarkOutboxCreateInFlight,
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
  character_create: 2,
  draft_create: 2,
  note_create: 3,
  timeline_create: 3,
  chapter_update: 4,
  draft_update: 4,
  note_update: 4,
  character_update: 4,
  timeline_update: 4,
  note_delete: 5,
  timeline_delete: 5,
  draft_delete: 5,
  character_delete: 5,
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

type SyncDomain = 'chapters' | 'drafts' | 'notes' | 'characters' | 'timeline';

async function hasActiveSession(): Promise<boolean> {
  const { data } = await supabase.auth.getSession();
  return Boolean(data.session?.access_token);
}

async function withCreateInFlight<T>(id: string, fn: () => Promise<T>): Promise<T> {
  markOutboxCreateInFlight(id);
  try {
    return await fn();
  } finally {
    unmarkOutboxCreateInFlight(id);
  }
}

async function syncOneBackgroundItem(
  item: OutboxItem,
  userId: string,
  pendingChapterCreateIds: Set<string>,
  queryClient: QueryClient,
): Promise<SyncDomain | null> {
  if (isEditorManagedItem(item) && isBookOwnedByActiveEditor(item.bookId)) return null;

  switch (item.kind) {
    case 'chapter_create': {
      try {
        const created = await withCreateInFlight(item.id, () =>
          createChapter(item.bookId, userId, item.payload),
        );
        clearDraft(item.entityId);
        await putCachedChapterContent({
          id: created.id,
          bookId: item.bookId,
          content: created.content,
          updatedAt: created.updated_at,
          cachedAt: Date.now(),
        });
      } catch (err) {
        if ((err as { code?: string })?.code === '23503' && await hasActiveSession()) {
          await completeOutboxItem(item);
          pendingChapterCreateIds.delete(item.entityId);
          return 'chapters';
        }
        throw err;
      }
      await completeOutboxItem(item);
      pendingChapterCreateIds.delete(item.entityId);
      return 'chapters';
    }

    case 'chapter_update': {
      const guarded = item.patch.content !== undefined;
      let meta = await updateChapterMeta(item.entityId, item.patch, guarded ? item.baseUpdatedAt : undefined);
      if (!meta && guarded) {
        if (!(await hasActiveSession())) throw new Error('Auth session not ready');

        const server = await getChapterState(item.entityId);
        if (!server) {
          await completeOutboxItem(item);
          return 'chapters';
        }
        if (server.content && server.content !== item.patch.content) {
          const versionLabel = `Из другого окна · ${timeLabel(new Date())}`;
          await createVersion(
            item.entityId,
            userId,
            server.content,
            countWords(server.content),
            'manual',
            versionLabel,
          );
          if (item.bookId) {
            const chapterTitle =
              queryClient.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(item.bookId))
                ?.find((c) => c.id === item.entityId)?.title
              ?? 'Глава';
            await recordOfflineConflict({
              bookId: item.bookId,
              chapterId: item.entityId,
              chapterTitle,
              versionLabel,
              createdAt: Date.now(),
            });
          }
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
      await completeOutboxItem(item);
      return 'chapters';
    }

    case 'chapter_delete': {
      await deleteChapter(item.entityId);
      invalidateAfterChapterDelete(queryClient, item.bookId);
      clearDraft(item.entityId);
      await deleteCachedChapterContent(item.entityId);
      await completeOutboxItem(item);
      return 'chapters';
    }

    case 'draft_create': {
      try {
        await withCreateInFlight(item.id, () =>
          createDraftScene(item.bookId, userId, item.payload),
        );
      } catch (err) {
        if ((err as { code?: string })?.code === '23503' && await hasActiveSession()) {
          await completeOutboxItem(item);
          return 'drafts';
        }
        throw err;
      }
      await completeOutboxItem(item);
      return 'drafts';
    }

    case 'draft_update': {
      try {
        await updateDraftScene(item.entityId, item.patch);
      } catch (err) {
        if ((err as { code?: string })?.code === 'PGRST116' && await hasActiveSession()) {
          await completeOutboxItem(item);
          return 'drafts';
        }
        throw err;
      }
      await completeOutboxItem(item);
      return 'drafts';
    }

    case 'draft_delete': {
      await deleteDraftScene(item.entityId);
      await completeOutboxItem(item);
      return 'drafts';
    }

    case 'note_create': {
      // Если заметка привязана к главе, которая ещё ждёт chapter_create — пропустим до завершения создания главы.
      if (item.payload.chapter_id && pendingChapterCreateIds.has(item.payload.chapter_id)) {
        return null;
      }
      try {
        await withCreateInFlight(item.id, () =>
          createNote(
            item.bookId,
            item.payload.kind,
            item.payload.text,
            item.payload.custom_label ?? undefined,
            item.payload.custom_color ?? undefined,
            item.payload.chapter_id ?? undefined,
            { id: item.payload.id, userId, position: item.payload.position },
          ),
        );
      } catch (err) {
        if ((err as { code?: string })?.code === '23503') {
          if (item.payload.chapter_id) {
            // Глава удалена на другом устройстве — сохраняем заметку как общую по книге.
            try {
              await withCreateInFlight(item.id, () =>
                createNote(
                  item.bookId,
                  item.payload.kind,
                  item.payload.text,
                  item.payload.custom_label ?? undefined,
                  item.payload.custom_color ?? undefined,
                  undefined,
                  { id: item.payload.id, userId, position: item.payload.position },
                ),
              );
            } catch (retryErr) {
              if ((retryErr as { code?: string })?.code === '23503' && await hasActiveSession()) {
                await completeOutboxItem(item);
                return 'notes';
              }
              throw retryErr;
            }
          } else if (await hasActiveSession()) {
            await completeOutboxItem(item);
            return 'notes';
          } else {
            throw err;
          }
        } else {
          throw err;
        }
      }
      await completeOutboxItem(item);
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
        if ((err as { code?: string })?.code === 'PGRST116' && await hasActiveSession()) {
          await completeOutboxItem(item);
          return 'notes';
        }
        throw err;
      }
      await completeOutboxItem(item);
      return 'notes';
    }

    case 'note_delete': {
      await deleteNote(item.entityId);
      await completeOutboxItem(item);
      return 'notes';
    }

    case 'character_create': {
      try {
        await withCreateInFlight(item.id, () =>
          createCharacter(item.bookId, userId, item.payload),
        );
      } catch (err) {
        if ((err as { code?: string })?.code === '23503' && await hasActiveSession()) {
          await completeOutboxItem(item);
          return 'characters';
        }
        throw err;
      }
      await completeOutboxItem(item);
      return 'characters';
    }

    case 'character_update': {
      try {
        await updateCharacter(item.entityId, item.patch);
      } catch (err) {
        if ((err as { code?: string })?.code === 'PGRST116' && await hasActiveSession()) {
          await completeOutboxItem(item);
          return 'characters';
        }
        throw err;
      }
      await completeOutboxItem(item);
      return 'characters';
    }

    case 'character_delete': {
      await deleteCharacter(item.entityId);
      await completeOutboxItem(item);
      return 'characters';
    }

    case 'timeline_create': {
      if (item.payload.chapter_id && pendingChapterCreateIds.has(item.payload.chapter_id)) {
        return null;
      }
      try {
        await withCreateInFlight(item.id, () =>
          createTimelineEvent(item.bookId, userId, item.payload),
        );
      } catch (err) {
        if ((err as { code?: string })?.code === '23503') {
          if (item.payload.chapter_id) {
            // Глава удалена на другом устройстве — сохраняем событие без привязки к главе.
            try {
              await withCreateInFlight(item.id, () =>
                createTimelineEvent(item.bookId, userId, { ...item.payload, chapter_id: null }),
              );
            } catch (retryErr) {
              if ((retryErr as { code?: string })?.code === '23503' && await hasActiveSession()) {
                await completeOutboxItem(item);
                return 'timeline';
              }
              throw retryErr;
            }
          } else if (await hasActiveSession()) {
            await completeOutboxItem(item);
            return 'timeline';
          } else {
            throw err;
          }
        } else {
          throw err;
        }
      }
      await completeOutboxItem(item);
      return 'timeline';
    }

    case 'timeline_update': {
      if (item.patch.chapter_id && pendingChapterCreateIds.has(item.patch.chapter_id)) {
        return null;
      }
      try {
        await updateTimelineEvent(item.entityId, item.patch);
      } catch (err) {
        const code = (err as { code?: string })?.code;
        if (code === '23503' && item.patch.chapter_id) {
          try {
            await updateTimelineEvent(item.entityId, { ...item.patch, chapter_id: null });
          } catch (retryErr) {
            if ((retryErr as { code?: string })?.code === 'PGRST116' && await hasActiveSession()) {
              await completeOutboxItem(item);
              return 'timeline';
            }
            throw retryErr;
          }
        } else if (code === 'PGRST116' && await hasActiveSession()) {
          await completeOutboxItem(item);
          return 'timeline';
        } else {
          throw err;
        }
      }
      await completeOutboxItem(item);
      return 'timeline';
    }

    case 'timeline_delete': {
      await deleteTimelineEvent(item.entityId);
      await completeOutboxItem(item);
      return 'timeline';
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
        const dirtyCharacters = new Set<string>();
        const dirtyTimeline = new Set<string>();

        for (const item of items) {
          if (cancelled || navigator.onLine === false) break;
          try {
            const domain = await syncOneBackgroundItem(item, userId, pendingChapterCreateIds, queryClient);
            if (domain === 'chapters' && item.bookId) dirtyChapters.add(item.bookId);
            if (domain === 'drafts' && item.bookId) dirtyDrafts.add(item.bookId);
            if (domain === 'notes' && item.bookId) dirtyNotes.add(item.bookId);
            if (domain === 'characters' && item.bookId) dirtyCharacters.add(item.bookId);
            if (domain === 'timeline' && item.bookId) dirtyTimeline.add(item.bookId);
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
        for (const bId of dirtyCharacters) {
          void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.characters(bId) });
          void queryClient.invalidateQueries({ queryKey: ['character-search', bId] });
          void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.matchableCharacters(bId) });
          void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterPovMap(bId) });
          void queryClient.invalidateQueries({ queryKey: ['chapter-members'] });
        }
        if (dirtyCharacters.size > 0) {
          void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.hasAnyCharacter(userId) });
        }
        for (const bId of dirtyTimeline) {
          void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.timelineEvents(bId) });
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

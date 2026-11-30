import { useCallback, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { arrayMove } from '@dnd-kit/sortable';
import type { DragEndEvent } from '@dnd-kit/core';
import type { NavigateFunction } from 'react-router-dom';
import {
  createChapter,
  deleteChapter,
  updateChapter,
  reorderChapters,
  renumberChapters,
  type Chapter,
  type ChapterMeta,
  type ChapterPatch,
} from './chapters';
import {
  createDraftScene,
  deleteDraftScene,
  convertDraftSceneToChapter,
  insertDraftSceneIntoChapter,
  type DraftScene,
  type DraftConvertPlacement,
  type DraftInsertPosition,
} from './draftScenes';
import { QUERY_KEYS } from './queries';
import {
  clearStoredLastChapterIfMatches,
  createChapterWithCache,
  removeChapterFromCache,
  invalidateAfterChapterDelete,
  invalidateChaptersCache,
  updateChaptersTitlesWithCache,
} from './chapterMutations';
import {
  getNextChapterTitle,
  recalculateBookChapterTitles,
  getChaptersNeedingRenumber,
  type ChapterType,
} from './chapterNumbering';
import { clearDraft } from './chapterDrafts';
import type { Note } from './notes';
import type { TimelineEvent } from './timeline';
import {
  chapterOutboxKey,
  deleteCachedChapterContent,
  detachOutboxNotesFromChapter,
  detachOutboxTimelineFromChapter,
  dismissOfflineConflictByChapter,
  draftOutboxKey,
  hasOutboxItemSync,
  newClientUuid,
  putCachedChapterContent,
  queueOfflineDelete,
  upsertOutboxItem,
} from './offlineStore';

function isOfflineNow(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export interface UseOutlineMutationsOptions {
  bookId: string | undefined;
  userId: string | undefined;
  chapters: ChapterMeta[] | undefined;
  draftScenes?: DraftScene[];
  navigate?: NavigateFunction;
  setError?: (msg: string) => void;
  onCancelChapterSave?: (id: string, opts?: { clearOutbox?: boolean }) => void;
  onCancelDraftSave?: (id: string, opts?: { clearOutbox?: boolean }) => void;
  onRebaseChapter?: (chapterId: string, updatedAt: string, words?: number) => void;
}

export function useOutlineMutations({
  bookId,
  userId,
  chapters,
  draftScenes,
  navigate,
  setError = () => {},
  onCancelChapterSave,
  onCancelDraftSave,
  onRebaseChapter,
}: UseOutlineMutationsOptions) {
  const queryClient = useQueryClient();
  const creatingRef = useRef(false);

  const createChapterAction = useCallback(async (navigateOnCreate = true): Promise<Chapter | null> => {
    if (!bookId || !userId || creatingRef.current) return null;
    creatingRef.current = true;
    try {
      const title = getNextChapterTitle(chapters ?? []);
      const position = chapters?.length ?? 0;
      if (isOfflineNow()) {
        const now = new Date().toISOString();
        const id = newClientUuid();
        const localChapter: Chapter = {
          id,
          book_id: bookId,
          user_id: userId,
          title,
          position,
          synopsis: '',
          content: '',
          words: 0,
          status: 'draft',
          created_at: now,
          updated_at: now,
        };
        createChapterWithCache(queryClient, bookId, localChapter);
        await putCachedChapterContent({
          id,
          bookId,
          content: '',
          updatedAt: now,
          cachedAt: Date.now(),
        });
        await upsertOutboxItem({
          id: chapterOutboxKey(id),
          kind: 'chapter_create',
          entityId: id,
          bookId,
          payload: {
            id,
            title,
            position,
            content: '',
            words: 0,
            status: 'draft',
            synopsis: '',
          },
          queuedAt: Date.now(),
        });
        if (navigateOnCreate && navigate) {
          navigate(`/books/${bookId}/editor?chapter=${id}`);
        }
        return localChapter;
      }

      const created = await createChapter(bookId, userId, { title, position });
      createChapterWithCache(queryClient, bookId, created);
      if (navigateOnCreate && navigate) {
        navigate(`/books/${bookId}/editor?chapter=${created.id}`);
      }
      return created;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Неизвестная ошибка');
      return null;
    } finally {
      creatingRef.current = false;
    }
  }, [bookId, userId, chapters, queryClient, navigate, setError]);

  const deleteChapterAction = useCallback(async (id: string): Promise<boolean> => {
    if (!bookId) return false;
    const queuedInOutbox = hasOutboxItemSync(chapterOutboxKey(id));
    const useOfflinePath = isOfflineNow() || queuedInOutbox;
    if (useOfflinePath) onCancelChapterSave?.(id, { clearOutbox: false });
    else onCancelChapterSave?.(id);
    const prevChapters = queryClient.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(bookId));
    const removedIndex = prevChapters ? prevChapters.findIndex((c) => c.id === id) : -1;
    const removedChapter = removedIndex >= 0 && prevChapters ? prevChapters[removedIndex] : undefined;
    const prevContent = queryClient.getQueryData<{ id: string; content: string }>(
      QUERY_KEYS.chapterContent(id),
    );
    removeChapterFromCache(queryClient, bookId, id);
    if (useOfflinePath) {
      clearStoredLastChapterIfMatches(bookId, id);
      clearDraft(id);
      // Повторяем FK ON DELETE SET NULL для локальных заметок и событий хронологии, привязанных к этой главе.
      queryClient.setQueryData<Note[]>(QUERY_KEYS.notes(bookId), (prev) =>
        prev ? prev.map((n) => (n.chapter_id === id ? { ...n, chapter_id: null } : n)) : prev,
      );
      queryClient.setQueryData<TimelineEvent[]>(QUERY_KEYS.timelineEvents(bookId), (prev) =>
        prev ? prev.map((e) => (e.chapter_id === id ? { ...e, chapter_id: null } : e)) : prev,
      );
      await detachOutboxNotesFromChapter(bookId, id);
      await detachOutboxTimelineFromChapter(bookId, id);
      await deleteCachedChapterContent(id);
      await dismissOfflineConflictByChapter(id);
      await queueOfflineDelete({
        id: chapterOutboxKey(id),
        kind: 'chapter_delete',
        entityId: id,
        bookId,
        queuedAt: Date.now(),
      });
      return true;
    }
    try {
      await deleteChapter(id);
      clearStoredLastChapterIfMatches(bookId, id);
      invalidateAfterChapterDelete(queryClient, bookId);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Неизвестная ошибка');
      if (removedChapter) {
        queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(bookId), (prev) => {
          if (!prev) return prev;
          if (prev.some((c) => c.id === id)) return prev;
          const next = [...prev];
          const insertAt = Math.min(Math.max(removedIndex, 0), next.length);
          next.splice(insertAt, 0, removedChapter);
          return next;
        });
      }
      if (prevContent !== undefined) {
        queryClient.setQueryData(QUERY_KEYS.chapterContent(id), prevContent);
      }
      invalidateChaptersCache(queryClient, bookId);
      return false;
    }
  }, [bookId, onCancelChapterSave, queryClient, setError]);

  // Правка метаданных главы (название, статус, синопсис) с оптимистичным кэшем.
  const onPatch = useCallback(async (id: string, patch: Omit<ChapterPatch, 'content' | 'words'>) => {
    if (!bookId) return;
    const prevMeta = queryClient.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(bookId))?.find((c) => c.id === id);
    queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(bookId), (prev) =>
      (prev ?? []).map((c) => (c.id === id ? { ...c, ...patch } : c)),
    );
    if (isOfflineNow() || hasOutboxItemSync(chapterOutboxKey(id))) {
      await upsertOutboxItem({
        id: chapterOutboxKey(id),
        kind: 'chapter_update',
        entityId: id,
        bookId,
        patch,
        baseUpdatedAt: prevMeta?.updated_at ?? null,
        queuedAt: Date.now(),
      });
      return;
    }
    try {
      await updateChapter(id, patch);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Неизвестная ошибка');
      invalidateChaptersCache(queryClient, bookId);
    }
  }, [bookId, queryClient, setError]);

  const onRename = useCallback((id: string, title: string) => onPatch(id, { title }), [onPatch]);

  const onDragEnd = useCallback(async (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || !bookId || !chapters || active.id === over.id) return;

    const oldIndex = chapters.findIndex((c) => c.id === active.id);
    const newIndex = chapters.findIndex((c) => c.id === over.id);
    const reordered = arrayMove(chapters, oldIndex, newIndex).map((c, i) => ({ ...c, position: i }));

    queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(bookId), reordered);
    try {
      await reorderChapters(reordered.map((c) => ({ id: c.id, position: c.position })));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Неизвестная ошибка');
      invalidateChaptersCache(queryClient, bookId);
    }
  }, [bookId, chapters, queryClient, setError]);

  const onPovChanged = useCallback(() => {
    if (bookId) void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterPovMap(bookId) });
  }, [queryClient, bookId]);

  const onRenumber = useCallback(async () => {
    if (!bookId || !chapters) return;
    const toUpdate = getChaptersNeedingRenumber(chapters);
    if (toUpdate.length === 0) return;
    updateChaptersTitlesWithCache(queryClient, bookId, toUpdate);
    try {
      await renumberChapters(toUpdate);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Неизвестная ошибка');
      invalidateChaptersCache(queryClient, bookId);
    }
  }, [bookId, chapters, queryClient, setError]);

  const onTypeChange = useCallback(async (chapterId: string, type: ChapterType) => {
    if (!bookId || !chapters) return;
    const { updates, nextChapters } = recalculateBookChapterTitles(chapters, chapterId, type);
    if (updates.length === 0) return;

    queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(bookId), nextChapters);
    try {
      await renumberChapters(updates);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Неизвестная ошибка');
      invalidateChaptersCache(queryClient, bookId);
    }
  }, [bookId, chapters, queryClient, setError]);

  const createDraft = useCallback(async (title?: string): Promise<DraftScene | null> => {
    if (!bookId || !userId) return null;
    try {
      const position = draftScenes?.length ?? 0;
      const defaultTitle = title || `Сцена ${position + 1}`;
      if (isOfflineNow()) {
        const now = new Date().toISOString();
        const id = newClientUuid();
        const localDraft: DraftScene = {
          id,
          book_id: bookId,
          user_id: userId,
          title: defaultTitle,
          content: '',
          words: 0,
          position,
          created_at: now,
          updated_at: now,
        };
        queryClient.setQueryData<DraftScene[]>(QUERY_KEYS.draftScenes(bookId), (prev) => [
          ...(prev ?? []),
          localDraft,
        ]);
        await upsertOutboxItem({
          id: draftOutboxKey(id),
          kind: 'draft_create',
          entityId: id,
          bookId,
          payload: { id, title: defaultTitle, content: '', words: 0, position },
          queuedAt: Date.now(),
        });
        return localDraft;
      }

      const created = await createDraftScene(bookId, userId, {
        title: defaultTitle,
        position,
      });
      queryClient.setQueryData<DraftScene[]>(QUERY_KEYS.draftScenes(bookId), (prev) => [
        ...(prev ?? []),
        created,
      ]);
      return created;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось создать черновик');
      return null;
    }
  }, [bookId, userId, draftScenes?.length, queryClient, setError]);

  const deleteDraft = useCallback(async (id: string): Promise<boolean> => {
    if (!bookId) return false;
    const useOfflinePath = isOfflineNow() || hasOutboxItemSync(draftOutboxKey(id));
    // При офлайн-удалении не очищаем outbox до queueOfflineDelete, чтобы draft_create + draft_delete аннулировались.
    onCancelDraftSave?.(id, { clearOutbox: !useOfflinePath });
    queryClient.setQueryData<DraftScene[]>(
      QUERY_KEYS.draftScenes(bookId),
      (prev) => (prev ? prev.filter((d) => d.id !== id) : prev),
    );
    if (useOfflinePath) {
      await queueOfflineDelete({
        id: draftOutboxKey(id),
        kind: 'draft_delete',
        entityId: id,
        bookId,
        queuedAt: Date.now(),
      });
      return true;
    }
    try {
      await deleteDraftScene(id);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось удалить черновик');
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.draftScenes(bookId) });
      return false;
    }
  }, [bookId, onCancelDraftSave, queryClient, setError]);

  const convertDraftToChapter = useCallback(async (
    sceneId: string,
    placement: DraftConvertPlacement,
  ): Promise<{ chapter: Chapter; nextChapters: ChapterMeta[] } | null> => {
    if (!bookId || !chapters) return null;
    const scene = draftScenes?.find((d) => d.id === sceneId);
    if (!scene) return null;
    onCancelDraftSave?.(sceneId);
    try {
      const { chapter, nextChapters } = await convertDraftSceneToChapter(scene, chapters, placement);
      queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(bookId), nextChapters);
      queryClient.setQueryData<{ id: string; content: string }>(
        QUERY_KEYS.chapterContent(chapter.id),
        { id: chapter.id, content: chapter.content },
      );
      queryClient.setQueryData<DraftScene[]>(
        QUERY_KEYS.draftScenes(bookId),
        (prev) => (prev ? prev.filter((d) => d.id !== sceneId) : prev),
      );
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.book(bookId) });
      void queryClient.invalidateQueries({ queryKey: ['books'] });
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.writingSnapshots(bookId) });
      return { chapter, nextChapters };
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось преобразовать черновик');
      invalidateChaptersCache(queryClient, bookId);
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.draftScenes(bookId) });
      return null;
    }
  }, [bookId, chapters, draftScenes, onCancelDraftSave, queryClient, setError]);

  const insertDraftToChapter = useCallback(async (
    sceneId: string,
    targetChapterId: string,
    position: DraftInsertPosition,
  ): Promise<Chapter | null> => {
    if (!bookId) return null;
    const scene = draftScenes?.find((d) => d.id === sceneId);
    if (!scene) return null;
    onCancelDraftSave?.(sceneId);
    try {
      const updated = await insertDraftSceneIntoChapter(scene, targetChapterId, position);
      queryClient.setQueryData<DraftScene[]>(
        QUERY_KEYS.draftScenes(bookId),
        (prev) => (prev ? prev.filter((d) => d.id !== sceneId) : prev),
      );
      queryClient.setQueryData<{ id: string; content: string }>(
        QUERY_KEYS.chapterContent(targetChapterId),
        { id: targetChapterId, content: updated.content },
      );
      queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(bookId), (prev) =>
        prev
          ? prev.map((c) =>
              c.id === targetChapterId
                ? { ...c, words: updated.words, updated_at: updated.updated_at }
                : c,
            )
          : prev,
      );
      onRebaseChapter?.(targetChapterId, updated.updated_at, updated.words);
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.book(bookId) });
      void queryClient.invalidateQueries({ queryKey: ['books'] });
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.writingSnapshots(bookId) });
      return updated;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось вставить черновик в главу');
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterContent(targetChapterId) });
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.draftScenes(bookId) });
      return null;
    }
  }, [bookId, draftScenes, onCancelDraftSave, onRebaseChapter, queryClient, setError]);

  return {
    // Канонические методы структуры
    createChapter: createChapterAction,
    deleteChapter: deleteChapterAction,
    renameChapter: onRename,
    patchChapter: onPatch,
    changeChapterType: onTypeChange,
    reorderChaptersDrag: onDragEnd,
    renumberChaptersAuto: onRenumber,
    createDraft,
    deleteDraft,
    convertDraftToChapter,
    insertDraftToChapter,
    // Алиасы обратной совместимости для useOutlineMutations
    onCreate: createChapterAction,
    onDelete: deleteChapterAction,
    onRename,
    onPatch,
    onDragEnd,
    onPovChanged,
    onRenumber,
    onTypeChange,
  };
}


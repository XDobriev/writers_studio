import { useCallback, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { arrayMove } from '@dnd-kit/sortable';
import type { DragEndEvent } from '@dnd-kit/core';
import type { NavigateFunction } from 'react-router-dom';
import {
  renumberChapters,
  type Chapter,
  type ChapterMeta,
  type ChapterPatch,
} from './chapters';
import {
  convertDraftSceneToChapter,
  deleteChapterKeeping,
  insertDraftSceneIntoChapter,
  readSceneForMove,
  type DraftScene,
  type DraftConvertPlacement,
  type DraftInsertPosition,
} from './draftScenes';
import { fetchChapterList, invalidateBookStats, invalidateChapterCharacterLinks, QUERY_KEYS } from './queries';
import {
  clearStoredLastChapterIfMatches,
  createChapterWithCache,
  removeChapterFromCache,
  invalidateAfterChapterDelete,
  invalidateChaptersCache,
  queueChapterDeleteOffline,
} from './chapterMutations';
import {
  getNextChapterTitle,
  recalculateBookChapterTitles,
  getChaptersNeedingRenumber,
  type ChapterType,
} from './chapterNumbering';
import {
  forgetKeptDelete,
  getCachedChapterContent,
  keepDeleteForNextLaunch,
  markDeleteInFlight,
  newClientUuid,
  putCachedChapterContent,
  watchOfflineWipe,
} from './offlineStore';
import { chaptersMutations, draftsMutations } from './offlineAdapters';
import { offlineChapters, offlineDrafts } from './offlineEntities';
import { isOfflineNow } from './offlineMutations';
import { isNetworkFailure, isRequestAborted } from './useOnlineStatus';
import { useMutationEnv } from './useMutationEnv';
import { toUserMessage } from './errors';
import { NEW_CHAPTER_STATE } from './newChapterFocus';

const SOURCE = 'structure';

export interface UseOutlineMutationsOptions {
  bookId: string | undefined;
  userId: string | undefined;
  chapters: ChapterMeta[] | undefined;
  draftScenes?: DraftScene[];
  navigate?: NavigateFunction;
  setError?: (msg: string, source?: string) => void;
  /** Снять прошлое сообщение о сбое, когда автор пробует снова. */
  clearFailure?: (source: string) => void;
  /** Возвращает «вернуть неотправленное» на случай, если удаление не состоится. */
  onCancelChapterSave?: (id: string, opts?: { clearOutbox?: boolean }) => (() => void) | void;
  onCancelDraftSave?: (id: string, opts?: { clearOutbox?: boolean }) => void;
  onRebaseChapter?: (chapterId: string, updatedAt: string, words?: number) => void;
  /** Что редактор видел в сцене; без этого сверка перед удалением идёт со списком. */
  draftSeenTexts?: (id: string) => string[];
  /** То же для главы; без этого сверка идёт с текстом из кэша. */
  chapterSeenTexts?: (id: string) => string[];
  onDraftNotice?: (message: string) => void;
}

export function useOutlineMutations({
  bookId,
  userId,
  chapters,
  draftScenes,
  navigate,
  setError = () => {},
  clearFailure,
  onCancelChapterSave,
  onCancelDraftSave,
  onRebaseChapter,
  draftSeenTexts,
  chapterSeenTexts,
  onDraftNotice,
}: UseOutlineMutationsOptions) {
  const queryClient = useQueryClient();
  const env = useMutationEnv(bookId);
  const creatingRef = useRef(false);
  const creatingDraftRef = useRef(false);

  // Новая попытка (`null`) снимает прошлое «не получилось». Уведомление о сохранённой копии — нет: в нём сказано,
  // где искать текст, и закрывает его автор.
  const reportFailure = useCallback((message: string | null) => {
    if (message !== null) setError(message, SOURCE);
    else clearFailure?.(SOURCE);
  }, [setError, clearFailure]);

  const createChapterAction = useCallback(async (navigateOnCreate = true): Promise<Chapter | null> => {
    if (!env || !bookId || !userId || creatingRef.current) return null;
    creatingRef.current = true;
    reportFailure(null);
    try {
      // Список ещё не загружен — без него новая глава стала бы «Главой 1» на позиции 0.
      // Офлайн дозагрузить нечем, остаётся пустой список.
      const list = chapters ?? (isOfflineNow(env)
        ? queryClient.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(bookId))
        : await queryClient.fetchQuery({
            queryKey: QUERY_KEYS.chapters(bookId),
            queryFn: () => fetchChapterList(bookId, queryClient),
          }));
      const title = getNextChapterTitle(list ?? []);
      const position = list?.length ?? 0;
      const { row } = await chaptersMutations.create(env, {
        userId,
        payload: { id: newClientUuid(), title, position, content: '', words: 0, status: 'draft', synopsis: '' },
        addToCache: (r) => createChapterWithCache(queryClient, bookId, r as Chapter),
        // Текст новой главы нужен редактору сразу, до отправки очереди.
        beforeQueue: (r) => putCachedChapterContent({
          id: r.id,
          bookId,
          content: '',
          updatedAt: r.updated_at,
          cachedAt: Date.now(),
        }),
      });
      if (navigateOnCreate && navigate) {
        navigate(`/books/${bookId}/editor?chapter=${row.id}`, { state: { [NEW_CHAPTER_STATE]: row.id } });
      }
      return row as Chapter;
    } catch (e) {
      reportFailure(toUserMessage(e, 'Глава не создана. Попробуйте ещё раз.'));
      return null;
    } finally {
      creatingRef.current = false;
    }
  }, [env, bookId, userId, chapters, queryClient, navigate, reportFailure]);

  const showKeptCopy = useCallback((copy: DraftScene, notice: string) => {
    if (!bookId) return;
    queryClient.setQueryData<DraftScene[]>(QUERY_KEYS.draftScenes(bookId), (prev) =>
      prev && !prev.some((d) => d.id === copy.id) ? [...prev, copy] : prev,
    );
    // На страницах без редактора места для уведомления нет — показываем в строке ошибки.
    (onDraftNotice ?? setError)(notice);
  }, [bookId, queryClient, onDraftNotice, setError]);

  const deleteChapterAction = useCallback(async (id: string): Promise<boolean> => {
    if (!env || !bookId) return false;
    reportFailure(null);
    const wiped = watchOfflineWipe();
    // До отмены сохранения: она забывает, что показывал редактор.
    const seen = chapterSeenTexts?.(id) ?? [];
    // Решение синхронное: отмена автосохранения должна пройти до любого await.
    const useOfflinePath = isOfflineNow(env) || offlineChapters.isQueuedSync(id);
    const restoreUnsent = useOfflinePath
      ? onCancelChapterSave?.(id, { clearOutbox: false })
      : onCancelChapterSave?.(id);
    const prevChapters = queryClient.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(bookId));
    const removedIndex = prevChapters ? prevChapters.findIndex((c) => c.id === id) : -1;
    const removedChapter = removedIndex >= 0 && prevChapters ? prevChapters[removedIndex] : undefined;
    const prevContent = queryClient.getQueryData<{ id: string; content: string }>(
      QUERY_KEYS.chapterContent(id),
    );
    if (seen.length === 0 && prevContent?.content !== undefined) seen.push(prevContent.content);
    const keepDelete = () => keepDeleteForNextLaunch({
      id: offlineChapters.key(id),
      kind: 'chapter_delete',
      entityId: id,
      bookId,
      ...(seen.length > 0 ? { seen: [...seen] } : null),
      queuedAt: Date.now(),
    });
    const releaseDelete = markDeleteInFlight(offlineChapters.key(id));
    try {
      // Намерение удалить пишем синхронно до любого await: немедленная перезагрузка или
      // закрытие вкладки до ответа сервера не вернут главу (B-61).
      keepDelete();
      removeChapterFromCache(queryClient, bookId, id);
      if (seen.length === 0) {
        const text = (await getCachedChapterContent(id))?.content;
        if (wiped()) return true;
        if (text !== undefined) {
          seen.push(text);
          keepDelete();
        }
      }
      if (useOfflinePath) {
        await queueChapterDeleteOffline(queryClient, bookId, id, seen);
        return true;
      }
      try {
        await deleteChapterKeeping(id, {
          seen,
          onKept: (copy) => showKeptCopy(copy, `В удалённой главе был текст, которого не было на этом экране. Он сохранён свободной сценой «${copy.title}».`),
        });
        if (wiped()) return true;
        forgetKeptDelete('chapter_delete', id);
        clearStoredLastChapterIfMatches(bookId, id);
        invalidateAfterChapterDelete(queryClient, bookId);
        return true;
      } catch (e) {
        if (wiped()) return true;
        if (isOfflineNow(env) || isNetworkFailure(e) || isRequestAborted(e)) {
          await queueChapterDeleteOffline(queryClient, bookId, id, seen);
          return true;
        }
        forgetKeptDelete('chapter_delete', id);
        reportFailure(toUserMessage(e));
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
        restoreUnsent?.();
        invalidateChaptersCache(queryClient, bookId);
        return false;
      }
    } finally {
      releaseDelete();
    }
  }, [env, bookId, chapterSeenTexts, showKeptCopy, onCancelChapterSave, queryClient, reportFailure]);

  // Правка метаданных главы (название, статус, синопсис) с оптимистичным кэшем.
  // Сеть недоступна или глава ещё в очереди — правка уходит в outbox, настоящая ошибка попадает в setError.
  // Ответ false — правка не принята и откатилась: набранное должна сохранить форма.
  const onPatch = useCallback(async (id: string, patch: Omit<ChapterPatch, 'content' | 'words'>): Promise<boolean> => {
    if (!env) return false;
    reportFailure(null);
    try {
      await chaptersMutations.update(env, id, patch);
      return true;
    } catch (e) {
      reportFailure(toUserMessage(e));
      return false;
    }
  }, [env, reportFailure]);

  const onRename = useCallback((id: string, title: string) => onPatch(id, { title }), [onPatch]);

  const onDragEnd = useCallback(async (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || !env || !chapters || active.id === over.id) return;

    reportFailure(null);
    const oldIndex = chapters.findIndex((c) => c.id === active.id);
    const newIndex = chapters.findIndex((c) => c.id === over.id);
    const reordered = arrayMove(chapters, oldIndex, newIndex).map((c, i) => ({ ...c, position: i }));
    try {
      await chaptersMutations.reorder(env, reordered, chapters);
    } catch (e) {
      reportFailure(toUserMessage(e));
    }
  }, [env, chapters, reportFailure]);

  const onPovChanged = useCallback(async () => {
    if (bookId) await invalidateChapterCharacterLinks(queryClient, bookId);
  }, [queryClient, bookId]);

  const onRenumber = useCallback(async () => {
    if (!env || !chapters) return;
    const toUpdate = getChaptersNeedingRenumber(chapters);
    if (toUpdate.length === 0) return;
    reportFailure(null);
    try {
      await chaptersMutations.batch(
        env,
        toUpdate.map((u) => ({ id: u.id, patch: { title: u.title } })),
        { send: () => renumberChapters(toUpdate) },
      );
    } catch (e) {
      reportFailure(toUserMessage(e));
    }
  }, [env, chapters, reportFailure]);

  const onTypeChange = useCallback(async (chapterId: string, type: ChapterType) => {
    if (!env || !chapters) return;
    const { updates, nextChapters } = recalculateBookChapterTitles(chapters, chapterId, type);
    if (updates.length === 0) return;
    reportFailure(null);
    try {
      await chaptersMutations.batch(
        env,
        updates.map((u) => ({ id: u.id, patch: { title: u.title } })),
        { nextRows: nextChapters, send: () => renumberChapters(updates) },
      );
    } catch (e) {
      reportFailure(toUserMessage(e));
    }
  }, [env, chapters, reportFailure]);

  const createDraft = useCallback(async (title?: string): Promise<DraftScene | null> => {
    if (!env || !userId || creatingDraftRef.current) return null;
    creatingDraftRef.current = true;
    reportFailure(null);
    try {
      const position = draftScenes?.length ?? 0;
      const defaultTitle = title || `Сцена ${position + 1}`;
      const { row } = await draftsMutations.create(env, {
        userId,
        payload: { id: newClientUuid(), title: defaultTitle, content: '', words: 0, position },
      });
      return row;
    } catch (e) {
      reportFailure(toUserMessage(e, 'Не удалось создать черновик. Попробуйте ещё раз.'));
      return null;
    } finally {
      creatingDraftRef.current = false;
    }
  }, [env, userId, draftScenes?.length, reportFailure]);

  const keptDuringMove = useCallback((copy: DraftScene) => {
    showKeptCopy(copy, `Пока шёл перенос, сцену дописали. Этот текст сохранён отдельной сценой «${copy.title}».`);
  }, [showKeptCopy]);

  const deleteDraft = useCallback(async (id: string): Promise<boolean> => {
    if (!env || !bookId) return false;
    reportFailure(null);
    const useOfflinePath = isOfflineNow(env) || offlineDrafts.isQueuedSync(id);
    // До отмены сохранения: она забывает, что показывал редактор.
    const seen = draftSeenTexts?.(id) ?? [];
    const cached = queryClient.getQueryData<DraftScene[]>(QUERY_KEYS.draftScenes(bookId))?.find((d) => d.id === id);
    if (seen.length === 0 && typeof cached?.content === 'string') seen.push(cached.content);
    const guard = userId ? {
      seen,
      userId,
      onKept: (copy: DraftScene) => showKeptCopy(copy, `Эту сцену дописали в другом окне или на другом устройстве. Перед удалением тот текст сохранён отдельной сценой «${copy.title}».`),
    } : undefined;
    // При офлайн-удалении не очищаем outbox до queueOfflineDelete, чтобы draft_create + draft_delete аннулировались.
    onCancelDraftSave?.(id, { clearOutbox: !useOfflinePath });
    try {
      await draftsMutations.remove(env, id, { guard });
      return true;
    } catch (e) {
      reportFailure(toUserMessage(e, 'Не удалось удалить черновик. Попробуйте ещё раз.'));
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.draftScenes(bookId) });
      return false;
    }
  }, [env, bookId, userId, draftSeenTexts, showKeptCopy, onCancelDraftSave, queryClient, reportFailure]);

  const convertDraftToChapter = useCallback(async (
    sceneId: string,
    placement: DraftConvertPlacement,
  ): Promise<{ chapter: Chapter; nextChapters: ChapterMeta[] } | null> => {
    if (!bookId || !chapters) return null;
    const scene = draftScenes?.find((d) => d.id === sceneId);
    if (!scene) return null;
    reportFailure(null);
    try {
      const fresh = await readSceneForMove(scene);
      const { chapter, nextChapters } = await convertDraftSceneToChapter(fresh, chapters, placement, keptDuringMove);
      // Загрузка списка, начатая до конвертации, затёрла бы новую главу.
      await queryClient.cancelQueries({ queryKey: QUERY_KEYS.chapters(bookId) });
      queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(bookId), nextChapters);
      queryClient.setQueryData<{ id: string; content: string; updatedAt?: string }>(
        QUERY_KEYS.chapterContent(chapter.id),
        { id: chapter.id, content: chapter.content, updatedAt: chapter.updated_at },
      );
      queryClient.setQueryData<DraftScene[]>(
        QUERY_KEYS.draftScenes(bookId),
        (prev) => (prev ? prev.filter((d) => d.id !== sceneId) : prev),
      );
      void invalidateBookStats(queryClient, bookId);
      return { chapter, nextChapters };
    } catch (e) {
      reportFailure(toUserMessage(e, 'Не удалось преобразовать черновик. Попробуйте ещё раз.'));
      invalidateChaptersCache(queryClient, bookId);
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.draftScenes(bookId) });
      return null;
    }
  }, [bookId, chapters, draftScenes, keptDuringMove, queryClient, reportFailure]);

  const insertDraftToChapter = useCallback(async (
    sceneId: string,
    targetChapterId: string,
    position: DraftInsertPosition,
  ): Promise<Chapter | null> => {
    if (!bookId) return null;
    const scene = draftScenes?.find((d) => d.id === sceneId);
    if (!scene) return null;
    reportFailure(null);
    try {
      const fresh = await readSceneForMove(scene);
      const updated = await insertDraftSceneIntoChapter(fresh, targetChapterId, position, keptDuringMove);
      queryClient.setQueryData<DraftScene[]>(
        QUERY_KEYS.draftScenes(bookId),
        (prev) => (prev ? prev.filter((d) => d.id !== sceneId) : prev),
      );
      queryClient.setQueryData<{ id: string; content: string; updatedAt?: string }>(
        QUERY_KEYS.chapterContent(targetChapterId),
        { id: targetChapterId, content: updated.content, updatedAt: updated.updated_at },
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
      void invalidateBookStats(queryClient, bookId);
      return updated;
    } catch (e) {
      reportFailure(toUserMessage(e, 'Не удалось вставить черновик в главу. Попробуйте ещё раз.'));
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterContent(targetChapterId) });
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.draftScenes(bookId) });
      return null;
    }
  }, [bookId, draftScenes, keptDuringMove, onRebaseChapter, queryClient, reportFailure]);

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
    reportFailure,
  };
}


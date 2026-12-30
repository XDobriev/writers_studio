import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { countWords, getChapterContentOfflineAware, type ChapterMeta, type ChapterStatus } from './chapters';
import type { DraftConvertPlacement, DraftInsertPosition, DraftScene } from './draftScenes';
import { countBlocks, revealInsertedScene, type InsertedScene } from './revealInsertedScene';
import type { ChapterType } from './chapterNumbering';
import { lastChapterStorageKey } from './chapterMutations';
import { listDeletedChapters } from './deletedChapters';
import { QUERY_KEYS } from './queries';
import { useOutlineMutations } from './useOutlineMutations';
import { offlineChapters, offlineDrafts } from './offlineEntities';
import { getOutboxItem, listOutboxItems } from './offlineStore';
import { isNavigatorOffline } from './useOnlineStatus';
import { useChapterAutosave } from './useChapterAutosave';
import { useAwaitedChapter } from './useAwaitedChapter';
import { useChapterSession } from './useChapterSession';

// Рабочее место главы для Editor: что открыто (глава или свободная сцена), переходы между ними,
// структурные правки (статус, тип, создание, удаление, вставка сцены) и сохранение.
//
// Скрывает:
// - выбор через параметры URL `chapter` / `draft` и запись `lastChapter_<bookId>` в localStorage;
// - сброс незаписанного текста перед сменой главы/сцены (flush очереди глав и сцен);
// - перенос сцены в книгу: по одному, только когда сцена и текст глав уже на сервере (главы из
//   очереди создания досылаются), затем переход в нужную главу;
// - структурные мутации (useOutlineMutations), подключённые к автосохранению: отмена записи
//   удаляемой главы, новая точка отсчёта после записи мимо очереди;
// - сессию письма главы (useChapterSession) и ручное сохранение;
// - префетч последней главы при холодном старте.
// Экран только отображает результат.

const CHAPTER_NOT_SAVED = 'Глава ещё не сохранена на сервере. Дождитесь сохранения и повторите.';

type Param = 'chapter' | 'draft';
/** `string` — установить, `null` — убрать, не указано — не трогать. */
type ParamChanges = Partial<Record<Param, string | null>>;

function withParams(search: URLSearchParams, changes: ParamChanges): URLSearchParams {
  const next = new URLSearchParams(search);
  for (const [name, value] of Object.entries(changes)) {
    if (value === undefined) continue;
    if (value === null) next.delete(name);
    else next.set(name, value);
  }
  return next;
}

export interface UseChapterWorkspaceOptions {
  bookId: string | undefined;
  userId: string | undefined;
  isPro: boolean;
  isOfflineSession: boolean;
  chapters: ChapterMeta[] | undefined;
  /** Список глав сверен с сервером после открытия (или читать неоткуда); до этого не сбрасываем главу на первую. */
  chaptersChecked?: boolean;
  draftScenes: DraftScene[];
  draftsLoaded: boolean;
  setError: (message: string, source?: string) => void;
  /** Снять сообщение о сбое прошлого действия. О несохранённом тексте здесь не сообщают: у него своя плашка. */
  clearFailure: (source: string) => void;
  /** Снимок версии создан (например, показать тост). */
  onVersionCreated?: () => void;
}

export function useChapterWorkspace({
  bookId,
  userId,
  isPro,
  isOfflineSession,
  chapters,
  chaptersChecked = true,
  draftScenes,
  draftsLoaded,
  setError,
  clearFailure,
  onVersionCreated,
}: UseChapterWorkspaceOptions) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useSearchParams();

  // Холодный старт без chapter в URL: текст последней главы грузится параллельно со списком,
  // иначе получилась бы цепочка список → редирект → текст. Один раз при монтировании.
  useEffect(() => {
    if (!bookId || search.get('chapter')) return;
    const storedId = localStorage.getItem(lastChapterStorageKey(bookId));
    if (!storedId) return;
    void queryClient.prefetchQuery({
      queryKey: QUERY_KEYS.chapterContent(storedId),
      queryFn: () => getChapterContentOfflineAware(storedId, bookId),
      staleTime: 30_000,
      networkMode: 'offlineFirst',
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeDraftId = search.get('draft');
  const activeId = activeDraftId ? null : search.get('chapter');
  const activeIdRef = useRef<string | null>(activeId);
  activeIdRef.current = activeId;
  const activeDraftIdRef = useRef<string | null>(activeDraftId);
  activeDraftIdRef.current = activeDraftId;
  const [deletingChapterId, setDeletingChapterId] = useState<string | null>(null);
  const [missingNotice, setMissingNotice] = useState<{ bookId: string; message: string } | null>(null);
  const checkedMissingRef = useRef<string | null>(null);
  const selectionSeqRef = useRef(0);
  const activeBookIdRef = useRef<string | undefined>(bookId);
  activeBookIdRef.current = bookId;
  // Глава, в которую сейчас вставляют сцену: её редактор снят, пока вставка не закончится.
  const [insertingInto, setInsertingInto] = useState<string | null>(null);
  // Сцена, которую сейчас переносят в книгу. Из кэша она пропадает раньше, чем роутер применит
  // новый URL (кэш — срочное обновление, URL — переход React): без отметки «сцена пропала»
  // открыла бы первую главу поверх выбранной. Ref, а не state: снятие отметки через state
  // тоже обогнало бы URL.
  const movingDraftRef = useRef<string | null>(null);
  // Идущий перенос, от нажатия до конца. Второй читал бы главу до записи первого.
  const moveInProgressRef = useRef<string | null>(null);
  // Куда ушли перенесённые сцены: старая запись истории откроет главу с их текстом.
  const movedToRef = useRef(new Map<string, string>());

  const autosave = useChapterAutosave({ bookId, userId, isPro, isOfflineSession });
  const { flush, flushDraft, scheduleDraft, cancelDraft } = autosave;

  // Глава из URL или запомненная, которой нет в ещё не проверенном списке: ждём, а не подменяем (T-39).
  const chapterPending = useAwaitedChapter({
    bookId,
    wantedId: activeDraftId || (deletingChapterId && activeId === deletingChapterId)
      ? null
      : activeId ?? (bookId ? localStorage.getItem(lastChapterStorageKey(bookId)) : null),
    chapters,
    checked: chaptersChecked,
    outboxRestored: autosave.outboxRestored !== false,
    isOfflineSession,
  });

  // Нет открытой главы — вернуть в последнюю открытую, иначе в первую. Сцена пропала — в первую.
  useEffect(() => {
    if (activeDraftId) {
      if (activeDraftId === movingDraftRef.current) return;
      if (draftsLoaded && !draftScenes.some((d) => d.id === activeDraftId)) {
        const fallback = movedToRef.current.get(activeDraftId) ?? chapters?.[0]?.id;
        setSearch(withParams(search, { draft: null, chapter: fallback }), { replace: true });
      }
      return;
    }
    movingDraftRef.current = null;
    if (!chapters) return;
    if (deletingChapterId && activeId === deletingChapterId) return;
    const exists = chapters.some((c) => c.id === activeId);
    const storedId = bookId ? localStorage.getItem(lastChapterStorageKey(bookId)) : null;
    if (chapterPending || chapters.length === 0) return;
    const nextChapter = exists
      ? chapters.find((c) => c.id === activeId)!
      : (chapters.find((c) => c.id === storedId) ?? chapters[0]);
    const nextId = nextChapter.id;
    const missingId = !exists
      ? (activeId ?? (storedId && storedId !== nextId ? storedId : null))
      : null;
    // Последней считается и глава, открытая по ссылке (заметки, структура), а не только из панели.
    if (bookId) localStorage.setItem(lastChapterStorageKey(bookId), nextId);
    if (!exists) setSearch(withParams(search, { chapter: nextId }), { replace: true });

    // Если запомненная (или открытая по ссылке) глава лежит в корзине — объясняем, почему открылась другая (B-27).
    if (
      missingId && bookId
      && checkedMissingRef.current !== missingId
      && !isOfflineSession && !isNavigatorOffline()
    ) {
      checkedMissingRef.current = missingId;
      const targetBookId = bookId;
      const seq = selectionSeqRef.current;
      const fromLink = Boolean(activeId);
      const openedTitle = nextChapter.title.trim() || 'Без названия';
      void listDeletedChapters(targetBookId)
        .then((deleted) => {
          if (activeBookIdRef.current !== targetBookId || selectionSeqRef.current !== seq) return;
          const trashed = deleted.find((d) => d.chapterId === missingId);
          if (!trashed) return;
          const trashedTitle = trashed.title.trim() || 'Без названия';
          const prefix = fromLink ? 'Глава' : 'Предыдущая глава';
          setMissingNotice({
            bookId: targetBookId,
            message: `${prefix} «${trashedTitle}» сейчас в корзине — открыта «${openedTitle}». Её можно вернуть в структуре книги.`,
          });
        })
        .catch(() => { /* не мешаем работе редактора, если корзина недоступна */ });
    }
  }, [chapters, chapterPending, activeId, activeDraftId, deletingChapterId, draftScenes, draftsLoaded, search, setSearch, bookId, isOfflineSession]);

  const activeChapter = useMemo(
    () => (chapters && activeId ? chapters.find((c) => c.id === activeId) ?? null : null),
    [chapters, activeId],
  );
  const activeDraft = useMemo(
    () => (activeDraftId ? draftScenes.find((d) => d.id === activeDraftId) ?? null : null),
    [draftScenes, activeDraftId],
  );

  // Уход с главы сбрасывает её очередь в useChapterSession (onBeforeSwitch), поэтому здесь —
  // только сцены; при уходе со сцены сбрасываются обе очереди.
  const selectChapter = useCallback((id: string) => {
    void flushDraft();
    selectionSeqRef.current += 1;
    setMissingNotice(null);
    if (bookId) localStorage.setItem(lastChapterStorageKey(bookId), id);
    setSearch(withParams(search, { draft: null, chapter: id }), { replace: false });
  }, [search, setSearch, bookId, flushDraft]);

  const selectDraft = useCallback((id: string) => {
    void flush();
    void flushDraft();
    selectionSeqRef.current += 1;
    setMissingNotice(null);
    setSearch(withParams(search, { chapter: null, draft: id }), { replace: false });
  }, [search, setSearch, flush, flushDraft]);

  const structure = useOutlineMutations({
    bookId,
    userId,
    chapters,
    draftScenes,
    setError,
    clearFailure,
    onCancelChapterSave: autosave.cancelChapter,
    onCancelDraftSave: cancelDraft,
    onRebaseChapter: autosave.rebase,
    draftSeenTexts: autosave.seenDraftTexts,
    chapterSeenTexts: autosave.seenChapterTexts,
    onDraftNotice: autosave.setNotice,
  });
  const { reportFailure } = structure;

  const createChapter = useCallback(async () => {
    if (!bookId || !userId) return undefined;
    await flushDraft();
    const created = await structure.createChapter(false);
    if (created) setSearch(withParams(search, { draft: null, chapter: created.id }), { replace: false });
    return created?.id;
  }, [bookId, userId, flushDraft, structure, search, setSearch]);

  const createDraft = useCallback(async () => {
    if (!bookId || !userId) return;
    await flush();
    await flushDraft();
    const created = await structure.createDraft();
    if (created) setSearch(withParams(search, { chapter: null, draft: created.id }), { replace: false });
  }, [bookId, userId, flush, flushDraft, structure, search, setSearch]);

  const deleteDraft = useCallback(async (id: string) => {
    if (!bookId) return;
    const remaining = draftScenes.filter((d) => d.id !== id);
    await structure.deleteDraft(id);
    if (activeDraftId === id) {
      const firstChapter = chapters && chapters.length > 0 ? chapters[0].id : undefined;
      setSearch(withParams(search, {
        draft: remaining.length > 0 ? remaining[0].id : null,
        chapter: remaining.length > 0 ? undefined : firstChapter,
      }), { replace: false });
    }
  }, [bookId, draftScenes, structure, activeDraftId, chapters, search, setSearch]);

  // Перенос удаляет сцену и выбрасывает её очередь отправки. Начинать его можно только с сетью
  // и когда текст сцены уже на сервере, иначе неудача оставила бы правки лишь на экране.
  const runMove = useCallback(async (sceneId: string, task: () => Promise<void>) => {
    if (moveInProgressRef.current) {
      if (moveInProgressRef.current !== sceneId) reportFailure('Предыдущий перенос ещё идёт. Подождите немного и повторите.');
      return;
    }
    if (isNavigatorOffline() || isOfflineSession) {
      reportFailure('Нет соединения с сервером. Проверьте интернет и повторите.');
      return;
    }
    moveInProgressRef.current = sceneId;
    reportFailure(null);
    try {
      await task();
    } finally {
      moveInProgressRef.current = null;
    }
  }, [isOfflineSession, reportFailure]);

  /** Дожидается, пока сцена окажется на сервере; `false` — не получилось. */
  const sendScene = useCallback(async (sceneId: string) => {
    await flushDraft();
    if (!offlineDrafts.isQueuedSync(sceneId)) return true;
    // Пустую сцену, созданную при сбое сети, редактор не шлёт, пока в ней нет правки.
    const queued = await getOutboxItem(offlineDrafts.key(sceneId));
    if (queued?.kind === 'draft_create') {
      scheduleDraft(sceneId, { title: queued.payload.title });
      await flushDraft();
    }
    if (!offlineDrafts.isQueuedSync(sceneId)) return true;
    reportFailure('Сцена ещё не сохранена на сервере. Дождитесь сохранения и повторите.');
    return false;
  }, [flushDraft, scheduleDraft, reportFailure]);

  // Главу, созданную при сбое сети, редактор не шлёт, пока в ней нет правки. Без неё вставке некуда
  // писать, а превращение не может сдвинуть главы: сервер отклоняет весь сдвиг, уже создав новую.
  /** Досылает такие главы и остальную очередь глав; `false` — какая-то из новых не дошла. */
  const sendChapters = useCallback(async () => {
    const queued = bookId ? await listOutboxItems(bookId) : [];
    const created = queued.flatMap((item) => (item.kind === 'chapter_create' ? [item] : []));
    created.forEach((item) => autosave.schedule(item.entityId, { title: item.payload.title }));
    await flush();
    return !created.some((item) => offlineChapters.isQueuedSync(item.entityId));
  }, [bookId, autosave, flush]);

  /** Переносит сцену в книгу и открывает главу, где оказался текст; `null` — перенос не удался. */
  const moveDraft = useCallback(async (sceneId: string, move: () => Promise<string | null>) => {
    movingDraftRef.current = sceneId;
    const chapterId = await move();
    if (!chapterId) {
      movingDraftRef.current = null;
      return;
    }
    movedToRef.current.set(sceneId, chapterId);
    // Открыта сама сцена — её запись истории заменяем: «Назад» не должен вести в пропавшую.
    // Перенос из меню сайдбара идёт поверх другой страницы, её в истории оставляем.
    setSearch(withParams(search, { draft: null, chapter: chapterId }), {
      replace: activeDraftIdRef.current === sceneId,
    });
  }, [search, setSearch]);

  const convertDraftToChapter = useCallback((sceneId: string, placement: DraftConvertPlacement) => (
    runMove(sceneId, async () => {
      if (!await sendChapters()) {
        reportFailure(CHAPTER_NOT_SAVED);
        return;
      }
      if (!await sendScene(sceneId)) return;
      await moveDraft(sceneId, async () => {
        const res = await structure.convertDraftToChapter(sceneId, placement);
        return res ? res.chapter.id : null;
      });
    })
  ), [runMove, sendChapters, reportFailure, sendScene, moveDraft, structure]);

  const draftScenesRef = useRef(draftScenes);
  draftScenesRef.current = draftScenes;
  /** Куда прокрутить главу, когда редактор получит её текст со вставленной сценой. */
  const insertedRef = useRef<InsertedScene | null>(null);

  const insertDraftIntoChapter = useCallback((
    sceneId: string,
    targetChapterId: string,
    position: DraftInsertPosition,
  ) => (
    runMove(sceneId, async () => {
      // Редактор целевой главы засеян прежним текстом: набранное в нём легло бы поверх вставки и
      // стёрло сцену, уже удалённую из черновиков. Снимаем его — вернувшись, он возьмёт новый текст.
      setInsertingInto(targetChapterId);
      try {
        // Неотправленный текст главы тоже лёг бы поверх вставки.
        if (!await sendChapters() || autosave.hasUnsaved()) {
          reportFailure(CHAPTER_NOT_SAVED);
          return;
        }
        if (!await sendScene(sceneId)) return;
        await moveDraft(sceneId, async () => {
          const scene = draftScenesRef.current.find((d) => d.id === sceneId);
          const updated = await structure.insertDraftToChapter(sceneId, targetChapterId, position);
          if (!updated) return null;
          insertedRef.current = scene && position === 'end'
            ? { chapterId: targetChapterId, blocks: countBlocks(scene.content ?? '') }
            : null;
          return targetChapterId;
        });
      } finally {
        setInsertingInto(null);
      }
    })
  ), [runMove, sendChapters, autosave, reportFailure, sendScene, moveDraft, structure]);

  const changeDraftContent = useCallback((html: string) => {
    if (!activeDraft || !bookId) return;
    scheduleDraft(activeDraft.id, { content: html, words: countWords(html) });
  }, [activeDraft, bookId, scheduleDraft]);

  const changeDraftTitle = useCallback((title: string) => {
    if (!activeDraft || !bookId) return;
    scheduleDraft(activeDraft.id, { title });
  }, [activeDraft, bookId, scheduleDraft]);

  const { trackShownDraft } = autosave;
  const draftSeeded = useCallback((scene: DraftScene) => {
    trackShownDraft(scene.id, { content: scene.content, updatedAt: scene.updated_at });
  }, [trackShownDraft]);

  // Текст только активной главы: до загрузки (ready) редактор не засеивается, локальный
  // черновик, не дошедший до сервера, подмешивается в useChapterSession.
  const session = useChapterSession(autosave, {
    chapterId: activeId,
    bookId,
    updatedAt: chapters?.find((c) => c.id === activeId)?.updated_at,
    userId,
    isPro,
    onVersionCreated,
    onBeforeSwitch: () => { void flush(); },
  });
  const { onEdit, onSeed, skipSwitchSnapshot } = session;

  const contentSeeded = useCallback(() => {
    onSeed();
    const inserted = insertedRef.current;
    insertedRef.current = null;
    if (inserted && inserted.chapterId === activeId) revealInsertedScene(inserted);
  }, [onSeed, activeId]);

  const changeContent = useCallback((html: string) => {
    if (!activeChapter) return;
    onEdit(html);
  }, [activeChapter, onEdit]);

  const changeTitle = useCallback((title: string) => {
    if (!activeChapter) return;
    autosave.schedule(activeChapter.id, { title });
  }, [activeChapter, autosave]);

  const beforeRestore = useCallback(async () => {
    if (activeId) return autosave.discard(activeId);
  }, [activeId, autosave]);

  const changeStatus = useCallback(async (id: string, status: ChapterStatus) => {
    await structure.patchChapter(id, { status });
  }, [structure]);

  const changeType = useCallback(async (id: string, type: ChapterType) => {
    await structure.changeChapterType(id, type);
  }, [structure]);

  const prefetchChapter = useCallback((id: string) => {
    void queryClient.prefetchQuery({
      queryKey: QUERY_KEYS.chapterContent(id),
      queryFn: () => getChapterContentOfflineAware(id, bookId),
      staleTime: 30_000,
      networkMode: 'offlineFirst',
    });
  }, [queryClient, bookId]);

  const deleteChapter = useCallback(async (id: string) => {
    setDeletingChapterId(id);
    const restoreSnapshot = id === activeIdRef.current ? skipSwitchSnapshot(id) : () => {};
    try {
      const ok = await structure.deleteChapter(id);
      if (!ok) {
        if (activeIdRef.current === id) restoreSnapshot();
        return;
      }
      const latestChapters = (bookId
        ? queryClient.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(bookId))
        : undefined) ?? [];
      const remaining = latestChapters.filter((c) => c.id !== id);
      if (activeIdRef.current === id) {
        if (bookId) {
          if (remaining.length > 0) localStorage.setItem(lastChapterStorageKey(bookId), remaining[0].id);
          else localStorage.removeItem(lastChapterStorageKey(bookId));
        }
        setSearch((prev) => {
          if (prev.get('chapter') !== id) return prev;
          return withParams(prev, { chapter: remaining.length > 0 ? remaining[0].id : null });
        }, { replace: true });
      }
    } finally {
      setDeletingChapterId((cur) => (cur === id ? null : cur));
    }
  }, [structure, bookId, queryClient, setSearch, skipSwitchSnapshot]);

  /** Ctrl+S, «Повторить», событие `online`: сбросить очередь открытой главы или сцены. */
  const saveNow = useCallback(() => {
    if (activeDraft) void flushDraft();
    else void flush();
  }, [activeDraft, flushDraft, flush]);

  const clearMissingChapterNotice = useCallback(() => setMissingNotice(null), []);

  return {
    chapterPending,
    autosave,
    activeChapter,
    activeDraft,
    missingChapterNotice: missingNotice && missingNotice.bookId === bookId ? missingNotice.message : null,
    clearMissingChapterNotice,
    content: session.content,
    contentReady: session.ready && !(insertingInto && insertingInto === activeId),
    contentSeeded,
    onExternalText: session.onExternalText,
    draftSeeded,
    saveState: activeDraft ? autosave.draftSaveState : autosave.saveState,
    savedAt: activeDraft ? autosave.draftSavedAt : autosave.savedAt,
    saveNow,
    changeContent,
    changeTitle,
    changeDraftContent,
    changeDraftTitle,
    beforeRestore,
    chapterActions: {
      onSelectChapter: selectChapter,
      onCreateChapter: createChapter,
      onStatusChange: changeStatus,
      onTypeChange: changeType,
      onDeleteChapter: deleteChapter,
      onChapterHover: prefetchChapter,
    },
    draftActions: {
      onSelectDraft: selectDraft,
      onCreateDraft: createDraft,
      onDeleteDraft: deleteDraft,
      onConvertDraftToChapter: convertDraftToChapter,
      onInsertDraftIntoChapter: insertDraftIntoChapter,
    },
  };
}

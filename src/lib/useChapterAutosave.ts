import { useCallback, useEffect, useRef, useState } from 'react';
import { useIsRestoring, useQueryClient } from '@tanstack/react-query';
import { supabase, type Book } from './supabase';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config';
import { recordWritingProgress, writingProgressArgs, type WritingProgressOperation } from './books';
import { todayLocalISODate } from './dates';
import {
  countWords,
  getChapterStateIfChanged,
  type ChapterMeta,
  type ChapterPatch,
  type SaveState,
} from './chapters';
import { invalidateChapterCharacterLinks, QUERY_KEYS } from './queries';
import {
  clearDraft,
  decideDraft,
  forgetDraftAside,
  listDraftsAside,
  listLostTexts,
  readDraft,
  setDraftAside,
  writeDraft,
  type ChapterDraft,
  type DraftDecision,
} from './chapterDrafts';
import { createVersion } from './versions';
import { listMatchableCharacters, syncBacklinks } from './crossrefs';
import type { DraftScene, DraftScenePatch } from './draftScenes';
import {
  forgetKeptEdit,
  getOfflineStorageState,
  getOutboxItem,
  hasOutboxItemSync,
  isOfflineStoragePersistent,
  keepEditForNextLaunch,
  listOutboxItems,
  putCachedChapterContent,
  completeMetaPatch,
  removeOutboxItem,
  replaceOutboxItem,
  upsertOutboxItem,
  copyForeignCreate,
  holdsUnseenText,
  registerOfflineClearHook,
  registerUnsavedProbe,
  watchOfflineWipe,
  newClientUuid,
  type TextAuthor,
} from './offlineStore';
import { registerBookAutosaveBridge } from './bookSearchStore';
import { registerActiveAutosaveBook } from './offlineSync';
import { isGoneOnServer, sendChapterPatch, sendDraftPatch, sendKeepalivePatches } from './chapterSync';
import { createSaveQueue, type SaveFlight, type SaveQueueEvent } from './saveQueue';
import { offlineChapters, offlineDrafts } from './offlineEntities';
import { isNavigatorOffline } from './useOnlineStatus';


// Единое автосохранение глав редактора.
//
// Инварианты (каждый закрывает сценарий потери текста):
// - очередь патчей по id главы: смена главы не выбрасывает незаписанный патч старой;
// - один запрос в полёте: ответы не приходят «не по порядку» и не откатывают новый текст;
// - ответ сервера не пишется в кэш контента — источник правды для текста редактор;
//   в метаданные не мержатся поля, которые ещё ждут отправки (заголовок не «прыгает»);
// - оптимистичная блокировка по updated_at: если главу или свободную сцену правили в другом
//   окне/устройстве, чужой текст сначала сохраняется (версия главы / копия сцены), потом
//   пишется наш — ничего не теряется. updated_at двигают и правки метаданных (статус,
//   нумерация — useOutlineMutations): если на сервере тот же текст, что мы загрузили или
//   записали, это не конфликт (chapterSync);
// - точка отсчёта блокировки — то, чем засеян редактор (trackShownChapter / trackShownDraft),
//   а не то, что лежит в кэше к моменту первой правки: кэш перечитывается под открытым
//   редактором, и свежий updated_at пропустил бы перезапись чужого текста;
// - правка без текста (название, статус) пишется без условия, поэтому точку отсчёта не двигает;
// - главу переписали не здесь (chapterSignal): без несохранённого текста редактор берёт новый
//   вместе с точкой отсчёта (refreshShownChapter), иначе только предупреждаем. Отсчёт двигается,
//   только если редактор текст действительно принял;
// - без сети вкладки делят одну запись очереди на главу: вкладка, в которой ничего не набрано
//   (typedRef), берёт набранное в другой (takeQueued) и не пишет в очередь прежний текст.
//   Одновременный набор в двух вкладках не склеивается: в записи остаётся текст последней, а
//   невиденный ею чужой хранилище перекладывает в копию (TextAuthor, L-36). Поэтому каждая запись,
//   замена и снятие текста в очереди идут с textAuthor (кроме удаления самой главы или сцены);
// - сцену удалили в другом месте: набранный здесь текст уходит новой сценой, и следующие
//   правки из того же редактора пишутся в неё (rescuedRef);
// - с удалённой главой так же (rescuedChapterRef); если недоступна сама книга, текст остаётся
//   на устройстве и его показывает LostTextNotice;
// - сущность удалили, пока её запрос в полёте: ответ ничего не пишет ни в кэш, ни в очередь
//   (cancelled); создание, уже ушедшее на сервер, получает удаление в очередь после ответа;
// - пока запрос редактора в полёте, его запись в outbox фоновой очереди не отдаётся: книга
//   передаётся ей после idle() обеих очередей, иначе уход с редактора шлёт один текст дважды;
// - локальный черновик (chapterDrafts) до подтверждения сервером;
// - ошибки — повтор с нарастающей паузой и сразу при возвращении сети.
//
// Очередь, debounce и повторы живут в saveQueue.ts (по экземпляру на главы и на сцены);
// keepalive-отправка при закрытии вкладки — в chapterSync.ts. Здесь — React-адаптер:
// кэш React Query, локальный черновик, outbox, прогресс письма, подписки на события.

const DRAFT_THROTTLE_MS = 800;

/** Что осталось от выброшенной правки: `seen` — тексты, которые мы знаем за свои на сервере. */
export interface RestoreHold {
  seen: string[];
  resume: () => void;
}

// Редактор получил текст без его updated_at: такая база заведомо не совпадёт с сервером,
// и первое сохранение сравнит тексты вместо того, чтобы довериться чужой отметке времени.
const UNKNOWN_BASE = '1970-01-01T00:00:00Z';

const CHAPTER_COPY_NOTICE = 'В другой вкладке набрали другой текст этой главы. Он сохранится в «Версиях», здесь — ваш.';
const DRAFT_COPY_NOTICE = 'В другой вкладке набрали другой текст этой сцены. Он сохранится отдельной сценой-копией, здесь — ваш.';

/** Цепочка правок редактора над одной главой или сценой: что в него подставили и что он записал. */
type Lineage = { writer: string; seen?: string; wrote?: string };

const BOOK_UNAVAILABLE_NOTICE = 'Эта книга вам больше недоступна: вас убрали из соавторов или книгу удалили. Правки в неё не сохраняются.';

// fromDraft — текст из локального черновика (chapters.ts): на сервере его может не быть.
type ShownText = { content: string; updatedAt?: string | null; fromDraft?: boolean };
type ContentCache = { id: string; content: string; updatedAt?: string | null; fromDraft?: boolean };

const timeLabel = (d: Date) => d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
// Отложенные черновики, которые сейчас пишутся в «Версии»: повторное открытие главы их не задваивает.
const archivingDrafts = new Set<string>();

type ChapterFlight = SaveFlight<ChapterPatch> & { createBookId?: string };
type DraftFlight = SaveFlight<DraftScenePatch> & { createBookId?: string };

// Событие очереди → состояние индикатора. «Ошибка» остаётся видимой, пока повтор не подтверждён.
function applyQueueEvent(
  event: SaveQueueEvent,
  setState: (u: SaveState | ((prev: SaveState) => SaveState)) => void,
  setSavedAt: (d: Date) => void,
) {
  switch (event) {
    case 'saving': setState((prev) => (prev === 'error' ? prev : 'saving')); break;
    case 'saved': setState('saved'); setSavedAt(new Date()); break;
    case 'offline': setState('offline'); break;
    case 'offline-stamped': setState('offline'); setSavedAt(new Date()); break;
    case 'error': setState('error'); break;
    case 'settled': setState((prev) => (prev === 'saving' || prev === 'error' ? 'idle' : prev)); break;
  }
}

type WordPatch = { content?: string; words?: number };
type ProgressDocument = Pick<WritingProgressOperation, 'bookId' | 'docKind' | 'docId'> & {
  words: number | undefined;
  queued: Set<WritingProgressOperation>;
  sealed: WeakSet<WordPatch>;
};

function progressDocument(
  bookId: string, docKind: 'chapter' | 'draft', docId: string, words: number | undefined,
): ProgressDocument {
  return { bookId, docKind, docId, words, queued: new Set(), sealed: new WeakSet() };
}

// A patch can reach pagehide before or after its document save. Freeze its delta once,
// even if a newer patch for this document has already advanced the word count.
function queueProgress(doc: ProgressDocument, patch: WordPatch, words?: number) {
  if (doc.sealed.has(patch) || (patch.words === undefined && patch.content === undefined)) return;
  const nextWords = words ?? patch.words ?? countWords(patch.content ?? '');
  if (doc.words !== undefined && nextWords !== doc.words) {
    doc.queued.add({
      bookId: doc.bookId, docKind: doc.docKind, docId: doc.docId,
      delta: nextWords - doc.words, date: todayLocalISODate(), operationId: crypto.randomUUID(),
    });
  }
  doc.words = nextWords;
  doc.sealed.add(patch);
}

export function useChapterAutosave({
  bookId,
  userId,
  isPro,
  isOfflineSession = false,
}: {
  bookId: string | undefined;
  userId: string | undefined;
  isPro: boolean;
  isOfflineSession?: boolean;
}) {
  const queryClient = useQueryClient();
  const isRestoring = useIsRestoring();
  const ctxRef = useRef({ bookId, userId, isPro, isOfflineSession });
  ctxRef.current = { bookId, userId, isPro, isOfflineSession };

  const shouldHoldNetworkSync = () => isNavigatorOffline() || Boolean(ctxRef.current.isOfflineSession);
  const hydratingRef = useRef(false);
  const hydratePromiseRef = useRef<Promise<void> | null>(null);
  // Главы, чей ещё не отправленный текст набран в этой вкладке, а не взят из очереди.
  const typedRef = useRef(new Set<string>());
  // Что сейчас стоит в редакторе и как заменить это извне.
  const shownTextRef = useRef(new Map<string, string>());
  const shownRef = useRef<{ id: string; show: (content: string) => boolean } | null>(null);
  // То же, что typedRef, для свободных сцен.
  const typedDraftRef = useRef(new Set<string>());
  // Что лежит в редакторе сцены: набранное в другой вкладке он не подхватывает.
  const shownDraftRef = useRef(new Map<string, string>());
  // Удалённые здесь главы и сцены: их правки из очереди не поднимаются. Очередь читается асинхронно,
  // и правка, прочитанная до записи об удалении, ушла бы на сервер и стёрла эту запись.
  const removedRef = useRef(new Set<string>());
  // Цепочки правок по ключу очереди (chapter:<id>, draft:<id>).
  const lineagesRef = useRef(new Map<string, Lineage>());
  // Очередь с устройства уже наложена на кэш: до этого редактор свободной сцены не засеивается,
  // иначе он покажет отставший текст и следующей правкой затрёт неотправленный.
  const [outboxRestored, setOutboxRestored] = useState(false);
  const prevOfflineSessionRef = useRef(isOfflineSession);

  const baseRef = useRef(new Map<string, string>());
  // Текст главы, который, по нашим сведениям, сейчас на сервере: загруженный при первой правке
  // или записанный последним. По нему chapterSync отличает чужой текст от сдвига updated_at
  // правкой метаданных.
  const knownContentRef = useRef(new Map<string, string>());
  const chapterProgressRef = useRef(new Map<string, ProgressDocument>());
  const draftTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  // Главы, чьё создание ещё не ушло на сервер: keepalive-PATCH им не нужен (строки нет).
  const queuedCreateRef = useRef(new Set<string>());
  const tokenRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  const draftProgressRef = useRef(new Map<string, ProgressDocument>());
  // Точка отсчёта свободной сцены: updated_at и текст, от которых начата правка.
  const draftBaseRef = useRef(new Map<string, { updatedAt: string | null; content: string | null }>());
  // Текст последней отправки без подтверждения (главы и сцены): он мог дойти до сервера.
  const sentContentRef = useRef(new Map<string, string>());
  // Названия правленых сцен: удалённой или перенесённой в списке уже нет, а копии нужно имя.
  const draftTitleRef = useRef(new Map<string, string>());
  // Удалённая сцена → сцена, в которую спасён набранный текст.
  const rescuedRef = useRef(new Map<string, string>());
  // То же для удалённой главы: нужна вся сцена, дописанное сверяется с её updated_at.
  const rescuedChapterRef = useRef(new Map<string, DraftScene>());

  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [draftSaveState, setDraftSaveState] = useState<SaveState>('idle');
  const [draftSavedAt, setDraftSavedAt] = useState<Date | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Очереди создаются один раз; обработчики подставляются из актуального рендера через ref.
  const handlersRef = useRef<{
    sendChapter: (flight: ChapterFlight) => Promise<boolean>;
    sendDraft: (flight: DraftFlight) => Promise<boolean>;
    persistDraft: (id: string) => void;
    dropGoneDraft: (id: string, content: string | undefined) => void;
  } | null>(null);
  const [chapterQueue] = useState(() => createSaveQueue<ChapterPatch, ChapterFlight>({
    send: (flight) => handlersRef.current!.sendChapter(flight),
    isHeld: () => isNavigatorOffline() || Boolean(ctxRef.current.isOfflineSession),
    isActive: () => mountedRef.current,
    report: (event) => applyQueueEvent(event, setSaveState, setSavedAt),
    reportSavedOnlyWhenSent: true,
    onRequeue: (id) => handlersRef.current!.persistDraft(id),
    onHeld: (ids) => { for (const id of ids) handlersRef.current!.persistDraft(id); },
    onFlightEnd: async (flight) => {
      if (flight.cancelled && flight.createBookId) {
        // Создание уже ушло на сервер. Поставить удаление после ответа на INSERT.
        await upsertOutboxItem({
          id: offlineChapters.key(flight.id),
          kind: 'chapter_delete',
          entityId: flight.id,
          bookId: flight.createBookId,
          queuedAt: Date.now(),
        });
      }
    },
  }));
  const [draftQueue] = useState(() => createSaveQueue<DraftScenePatch, DraftFlight>({
    send: (flight) => handlersRef.current!.sendDraft(flight),
    isHeld: () => isNavigatorOffline() || Boolean(ctxRef.current.isOfflineSession),
    isActive: () => mountedRef.current,
    report: (event) => applyQueueEvent(event, setDraftSaveState, setDraftSavedAt),
    // Если сцену удалили на другом устройстве (PGRST116 при валидной сессии),
    // убираем её из очереди, чтобы не создавать бесконечный цикл ошибок.
    handleError: async (e, flight) => {
      if (!(await isGoneOnServer(e, 'PGRST116'))) return false;
      handlersRef.current!.dropGoneDraft(flight.id, flight.patch.content);
      return true;
    },
    onFlightEnd: async (flight) => {
      if (flight.cancelled && flight.createBookId) {
        // Создание уже ушло на сервер, а сцену успели удалить: поставить удаление после ответа,
        // иначе на сервере останется «осиротевшая» сцена (B-35).
        await upsertOutboxItem({
          id: offlineDrafts.key(flight.id),
          kind: 'draft_delete',
          entityId: flight.id,
          bookId: flight.createBookId,
          queuedAt: Date.now(),
        });
      }
    },
  }));

  // Если текст отложен на устройстве, причину и его самого показывает LostTextNotice.
  const noticeBookUnavailable = useCallback((id: string) => {
    if (!listLostTexts().some((t) => t.id === id)) setNotice(BOOK_UNAVAILABLE_NOTICE);
  }, []);

  const lineageOf = useCallback((key: string): Lineage => {
    let lineage = lineagesRef.current.get(key);
    if (!lineage) {
      lineage = { writer: newClientUuid() };
      lineagesRef.current.set(key, lineage);
    }
    return lineage;
  }, []);

  // Редактор получил текст не из своего набора: дальше это новая цепочка правок.
  const startLineage = useCallback((key: string, shown: string) => {
    lineagesRef.current.set(key, { writer: newClientUuid(), seen: shown });
  }, []);

  const textAuthor = useCallback((key: string, title?: string): TextAuthor => {
    const { writer, seen, wrote } = lineageOf(key);
    const message = key.startsWith('chapter:') ? CHAPTER_COPY_NOTICE : DRAFT_COPY_NOTICE;
    return { writer, seen, wrote, title, onCopy: () => { if (mountedRef.current) setNotice(message); } };
  }, [lineageOf]);

  const draftAuthor = useCallback((id: string): TextAuthor => {
    const b = ctxRef.current.bookId;
    const title = draftTitleRef.current.get(id)
      ?? (b ? queryClient.getQueryData<DraftScene[]>(QUERY_KEYS.draftScenes(b))?.find((d) => d.id === id)?.title : undefined);
    return textAuthor(offlineDrafts.key(id), title);
  }, [queryClient, textAuthor]);

  const metaOf = useCallback((id: string): ChapterMeta | undefined => {
    const b = ctxRef.current.bookId;
    if (!b) return undefined;
    return queryClient.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(b))?.find((c) => c.id === id);
  }, [queryClient]);

  const baseOf = useCallback((id: string): string | null => {
    return baseRef.current.get(id) ?? metaOf(id)?.updated_at ?? null;
  }, [metaOf]);

  const persistDraftAsync = useCallback(async (id: string): Promise<void> => {
    const t = draftTimersRef.current.get(id);
    if (t) { clearTimeout(t); draftTimersRef.current.delete(id); }
    const flying = chapterQueue.liveInFlight();
    let patch = chapterQueue.pending.get(id)
      ?? (flying?.id === id ? flying.patch : undefined);
    if (!patch) return;
    // Текст, взятый из очереди, обратно не пишем: другая вкладка могла положить туда новее.
    if (patch.content !== undefined && !typedRef.current.has(id)) {
      const { content: _c, words: _w, ...rest } = patch;
      if (Object.keys(rest).length === 0) return;
      patch = rest;
    }
    const base = baseOf(id);
    const b = ctxRef.current.bookId ?? '';
    const writes: Promise<unknown>[] = [];
    // До того как отметить записанное: прежнее `wrote` отличает набранное от повторной записи.
    const by = textAuthor(offlineChapters.key(id));
    if (patch.content !== undefined) {
      lineageOf(offlineChapters.key(id)).wrote = patch.content;
      writeDraft(id, patch.content, base);
      writes.push(putCachedChapterContent({
        id,
        bookId: b,
        content: patch.content,
        updatedAt: base,
        cachedAt: Date.now(),
      }));
    }
    writes.push(upsertOutboxItem({
      id: offlineChapters.key(id),
      kind: 'chapter_update',
      entityId: id,
      bookId: b,
      patch,
      baseUpdatedAt: base,
      baseContent: knownContentRef.current.get(id) ?? null,
      sentContent: sentContentRef.current.get(id) ?? null,
      queuedAt: Date.now(),
    }, by));
    await Promise.allSettled(writes);
  }, [baseOf, chapterQueue, lineageOf, textAuthor]);

  const persistDraft = useCallback((id: string) => {
    void persistDraftAsync(id);
  }, [persistDraftAsync]);

  const scheduleLocalDraft = useCallback((id: string) => {
    if (draftTimersRef.current.has(id)) return;
    draftTimersRef.current.set(id, setTimeout(() => {
      draftTimersRef.current.delete(id);
      persistDraft(id);
    }, DRAFT_THROTTLE_MS));
  }, [persistDraft]);

  const mergeMetaFromServer = useCallback((meta: ChapterMeta) => {
    const b = meta.book_id || ctxRef.current.bookId;
    if (!b) return;
    const waiting = chapterQueue.pending.get(meta.id) ?? {};
    const safe: Partial<ChapterMeta> = { ...meta };
    for (const key of Object.keys(waiting) as (keyof ChapterPatch)[]) {
      if (key !== 'content') delete safe[key];
    }
    queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(b), (prev) => {
      if (!prev) return [meta];
      if (!prev.some((c) => c.id === meta.id)) return [...prev, meta];
      return prev.map((c) => (c.id === meta.id ? { ...c, ...safe } : c));
    });
  }, [queryClient, chapterQueue]);

  const runBacklinks = useCallback(async (id: string, content: string, bookIdOverride?: string) => {
    const b = bookIdOverride || ctxRef.current.bookId;
    if (!b) return;
    const characters = await queryClient.fetchQuery({
      queryKey: QUERY_KEYS.matchableCharacters(b),
      queryFn: () => listMatchableCharacters(b),
      staleTime: 60_000,
    });
    if (characters.length === 0) return;
    await syncBacklinks(id, b, content, characters);
    void invalidateChapterCharacterLinks(queryClient, b, id);
  }, [queryClient]);

  const syncBookWordsCache = useCallback((b: string) => {
    const chaptersList = queryClient.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(b));
    if (chaptersList) {
      const totalWords = chaptersList.reduce((sum, c) => sum + (c.words ?? 0), 0);
      queryClient.setQueryData<Book>(QUERY_KEYS.book(b), (prev) =>
        prev ? { ...prev, words: totalWords } : prev,
      );
      const uId = ctxRef.current.userId;
      if (uId) {
        queryClient.setQueryData<Book[]>(QUERY_KEYS.books(uId), (prev) =>
          prev ? prev.map((bk) => (bk.id === b ? { ...bk, words: totalWords } : bk)) : prev,
        );
      }
    } else {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.book(b) });
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.booksAll() });
    }
  }, [queryClient]);

  const recordSavedProgress = useCallback(async (doc: ProgressDocument, patch: WordPatch, words: number) => {
    queueProgress(doc, patch, words);
    for (const operation of [...doc.queued]) {
      try {
        await recordWritingProgress(operation);
        doc.queued.delete(operation);
        void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.writingSnapshots(doc.bookId) });
      } catch {
        // Keep the same operation for a retry even when only the acknowledgement was lost.
      }
    }
  }, [queryClient]);

  const sendOne = useCallback(async (flight: ChapterFlight): Promise<boolean> => {
    const { id, patch } = flight;
    const b = ctxRef.current.bookId ?? '';
    const uId = ctxRef.current.userId;
    // До первого await: цепочка правок, чей патч уходит, и то, что показывает редактор.
    const by = textAuthor(offlineChapters.key(id));
    const typedHere = typedRef.current.has(id);
    const shown = shownTextRef.current.get(id);
    const queued = await getOutboxItem(offlineChapters.key(id));
    if (flight.cancelled) return false;
    const queuedCreate = queued?.kind === 'chapter_create' ? queued.payload : null;
    if (queuedCreate) queuedCreateRef.current.add(id);
    else queuedCreateRef.current.delete(id);
    // Создание уйдёт на сервер: при отмене в полёте очередь поставит удаление после ответа.
    if (queuedCreate && b) flight.createBookId = b;
    if (queuedCreate) await copyForeignCreate(offlineChapters.key(id), by, patch.content ?? queuedCreate.content);
    // «Своя отправка» из записи своя, когда уходит ровно её текст (после перезагрузки редактор его
    // не «видел») или невиденного в записи нет. Иначе сервер с ней — конфликт.
    const sentContent = sentContentRef.current.get(id)
      ?? (queued?.kind === 'chapter_update' && (queued.patch.content === patch.content || !holdsUnseenText(queued, by))
        ? queued.sentContent ?? null : null);
    // Уходит текст другой вкладки, а редактор здесь показывает прежний: точку отсчёта он не двигает,
    // иначе следующая буква перезапишет отправленное без копии (то же у сцен, sendDraftOne).
    const writtenContent = patch.content ?? queuedCreate?.content;
    const behind = !typedHere && shown !== undefined && writtenContent !== undefined && shown !== writtenContent;
    if (patch.content !== undefined && !behind) sentContentRef.current.set(id, patch.content);

    const result = await sendChapterPatch({
      id,
      bookId: b,
      userId: uId,
      patch,
      baseUpdatedAt: baseOf(id),
      queuedCreate,
      knownServerContent: knownContentRef.current.get(id) ?? null,
      sentContent,
      chapterTitle: () => metaOf(id)?.title ?? 'Глава',
      isCancelled: () => flight.cancelled,
      rescuedInto: rescuedChapterRef.current.get(id) ?? null,
    });
    if (result.status === 'gone') {
      if (flight.cancelled) return false;
      // Писать в главу некуда: текст уже в свободной сцене или отложен на устройстве (chapterSync).
      queuedCreateRef.current.delete(id);
      if (!chapterQueue.pending.has(id)) {
        typedRef.current.delete(id);
        const timer = draftTimersRef.current.get(id);
        if (timer) { clearTimeout(timer); draftTimersRef.current.delete(id); }
        clearDraft(id);
        void removeOutboxItem(offlineChapters.key(id), by, patch.content);
      }
      const { rescued } = result;
      if (rescued) {
        rescuedChapterRef.current.set(id, rescued);
        queryClient.setQueryData<DraftScene[]>(QUERY_KEYS.draftScenes(b), (prev) => {
          if (!prev) return prev;
          return prev.some((d) => d.id === rescued.id)
            ? prev.map((d) => (d.id === rescued.id ? rescued : d))
            : [...prev, rescued];
        });
        setNotice(`Эту главу удалили в другом окне или на другом устройстве. Ваш текст сохранён свободной сценой «${rescued.title}»; всё, что допишете здесь, уйдёт в неё.`);
      } else if (result.bookUnavailable) {
        noticeBookUnavailable(id);
      } else if (!rescuedChapterRef.current.has(id)) {
        setNotice('Эту главу удалили в другом окне или на другом устройстве.');
      }
      return false;
    }
    if (result.status === 'saved' && result.conflict) {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterVersions(id) });
      setNotice('Эту главу меняли в другом окне или на другом устройстве. Их версия сохранена в «Версиях», в главе — ваш текст.');
    }
    if (flight.cancelled) return false;
    // Ошибка возвращает патч в очередь (как у сцены): иначе правка пропала бы из неё, не попав
    // ни на сервер, ни на устройство — запись на устройство отстаёт от отправки на 100 мс.
    if (result.status === 'unsaved') throw new Error('Глава изменилась во время сохранения');
    if (result.status !== 'saved') return false;
    queuedCreateRef.current.delete(id);
    if (chapterQueue.pending.get(id)?.content === undefined) typedRef.current.delete(id);
    const { meta } = result;
    // Правка без текста пишется без условия: чужой текст мог лечь раньше неё, поэтому
    // точку отсчёта двигают только запись текста и создание главы.
    if (writtenContent !== undefined) {
      if (!behind) {
        baseRef.current.set(id, meta.updated_at);
        knownContentRef.current.set(id, writtenContent);
      } else if (!baseRef.current.has(id)) {
        // У главы, созданной без сети, отсчёта ещё нет: с заведомо старым запись сверится с сервером.
        baseRef.current.set(id, UNKNOWN_BASE);
      }
      sentContentRef.current.delete(id);
      queryClient.setQueryData<ContentCache>(QUERY_KEYS.chapterContent(id), (prev) =>
        prev ? { ...prev, updatedAt: meta.updated_at } : prev,
      );
    }
    mergeMetaFromServer(meta);
    const resolvedBookId = meta.book_id || b;
    if (patch.content !== undefined || patch.words !== undefined) {
      const doc = chapterProgressRef.current.get(id);
      if (doc) await recordSavedProgress(doc, patch, meta.words);
      if (flight.cancelled) return false;
      if (resolvedBookId) syncBookWordsCache(resolvedBookId);
    }
    const pendingForChapter = chapterQueue.pending.get(id);
    if (patch.content !== undefined) {
      const newer = pendingForChapter?.content;
      if (newer === undefined) clearDraft(id);
      else writeDraft(id, newer, meta.updated_at);
      void putCachedChapterContent({
        id,
        bookId: resolvedBookId,
        content: newer ?? patch.content,
        updatedAt: meta.updated_at,
        cachedAt: Date.now(),
      });
      void runBacklinks(id, patch.content, resolvedBookId).catch(() => { /* бэклинки некритичны */ });
    } else if (queued?.kind === 'chapter_create') {
      void putCachedChapterContent({
        id,
        bookId: resolvedBookId,
        content: queued.payload.content,
        updatedAt: meta.updated_at,
        cachedAt: Date.now(),
      });
    }
    if (!pendingForChapter && writtenContent === undefined) {
      void completeMetaPatch(offlineChapters.key(id), by, patch);
    } else if (!pendingForChapter) {
      void removeOutboxItem(offlineChapters.key(id), by, writtenContent, Boolean(queuedCreate));
    } else {
      void replaceOutboxItem({
        id: offlineChapters.key(id),
        kind: 'chapter_update',
        entityId: id,
        bookId: resolvedBookId,
        patch: pendingForChapter,
        baseUpdatedAt: baseOf(id),
        baseContent: knownContentRef.current.get(id) ?? null,
        queuedAt: Date.now(),
      }, by);
    }
    return true;
  }, [baseOf, metaOf, noticeBookUnavailable, queryClient, mergeMetaFromServer, recordSavedProgress, runBacklinks, syncBookWordsCache, chapterQueue, textAuthor]);

  const flush = chapterQueue.flush;
  const flushDraft = draftQueue.flush;

  const schedule = useCallback((id: string, patch: ChapterPatch) => {
    const b = ctxRef.current.bookId;
    if (b && (patch.content !== undefined || patch.words !== undefined) && !chapterProgressRef.current.has(id)) {
      // Если контент главы уже в кэше, считаем базу актуальным countWords по исходному HTML:
      // старые главы в БД могли быть посчитаны багованным countWords (мягкие переносы, инлайн-теги,
      // склейка при импорте) — так первая правка не даст ложного скачка или отрицательной дельты.
      const cachedContent = queryClient.getQueryData<{ id: string; content: string }>(QUERY_KEYS.chapterContent(id));
      const currentWords = cachedContent ? countWords(cachedContent.content) : metaOf(id)?.words;
      chapterProgressRef.current.set(id, progressDocument(b, 'chapter', id, currentWords));
    }
    // До перезаписи кэша текста: пока мы ничего не записывали, в нём лежит то, что отдал сервер —
    // кроме текста из черновика, которого сервер мог и не видеть.
    const loaded = queryClient.getQueryData<ContentCache>(QUERY_KEYS.chapterContent(id));
    if (!knownContentRef.current.has(id) && loaded && !loaded.fromDraft) {
      knownContentRef.current.set(id, loaded.content);
    }
    if (b) {
      const { content: _c, ...metaPatch } = patch;
      if (Object.keys(metaPatch).length > 0) {
        queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(b), (prev) =>
          prev ? prev.map((c) => (c.id === id ? { ...c, ...metaPatch } : c)) : prev,
        );
      }
    }
    if (patch.content !== undefined) {
      const content = patch.content;
      typedRef.current.add(id);
      shownTextRef.current.set(id, content);
      queryClient.setQueryData<ContentCache>(
        QUERY_KEYS.chapterContent(id),
        (prev) => ({ ...prev, id, content }),
      );
    }
    if (!baseRef.current.has(id)) {
      // Черновик набран поверх версии, записанной в нём, а не поверх той, что в списке глав.
      const known = loaded?.fromDraft ? loaded.updatedAt ?? UNKNOWN_BASE : metaOf(id)?.updated_at;
      if (known) baseRef.current.set(id, known);
    }
    chapterQueue.put(id, patch);
    // Запись в IndexedDB/localStorage троттлится (DRAFT_THROTTLE_MS), чтобы не открывать
    // 2 readwrite-транзакции на каждый символ. Для метаданных без текста пишем сразу.
    if (patch.content === undefined) {
      persistDraft(id);
    } else {
      scheduleLocalDraft(id);
    }
    chapterQueue.arm();
  }, [queryClient, metaOf, persistDraft, scheduleLocalDraft, chapterQueue]);

  const scheduleContent = useCallback((id: string, html: string) => {
    schedule(id, { content: html, words: countWords(html) });
  }, [schedule]);

  // Редактор получил текст главы. Пока есть неотправленные правки, на экране наш же текст,
  // и точка отсчёта остаётся прежней.
  const trackShownChapter = useCallback((id: string, shown: ShownText) => {
    if (shownTextRef.current.get(id) !== shown.content) startLineage(offlineChapters.key(id), shown.content);
    shownTextRef.current.set(id, shown.content);
    if (chapterQueue.pending.has(id) || chapterQueue.liveInFlight()?.id === id
      || hasOutboxItemSync(offlineChapters.key(id))) return;
    baseRef.current.set(id, shown.updatedAt ?? UNKNOWN_BASE);
    if (shown.fromDraft) knownContentRef.current.delete(id);
    else knownContentRef.current.set(id, shown.content);
    sentContentRef.current.delete(id);
    const doc = chapterProgressRef.current.get(id);
    if (doc) doc.words = countWords(shown.content);
  }, [chapterQueue, startLineage]);

  // Другая вкладка набрала поверх той же (или более новой) версии и положила в очередь: пока здесь
  // ничего не набрано, редактор берёт её текст вместе с точкой отсчёта.
  const takeQueued = useCallback(async (id: string, show: (content: string) => boolean) => {
    const busy = () => typedRef.current.has(id) || removedRef.current.has(id)
      || chapterQueue.liveInFlight()?.id === id;
    if (busy()) return;
    const item = await getOutboxItem(offlineChapters.key(id));
    if (!mountedRef.current || busy()) return;
    // Ещё не созданной главы на сервере нет: в очереди всегда самый свежий её текст.
    const update = item?.kind === 'chapter_update' ? item : null;
    const content = item?.kind === 'chapter_create' ? item.payload.content : update?.patch.content;
    if (content === undefined || content === shownTextRef.current.get(id)) return;
    if (update) {
      const queuedOn = update.baseUpdatedAt;
      const base = baseOf(id);
      // Запись поверх более старой версии, чем показана здесь, не новее показанного.
      if (!queuedOn || !base || (queuedOn !== base && !(Date.parse(queuedOn) > Date.parse(base)))) return;
    }
    if (!show(content)) return;
    shownTextRef.current.set(id, content);
    startLineage(offlineChapters.key(id), content);
    if (update?.baseUpdatedAt) {
      baseRef.current.set(id, update.baseUpdatedAt);
      if (update.baseContent != null) knownContentRef.current.set(id, update.baseContent);
      else knownContentRef.current.delete(id);
      if (update.sentContent != null) sentContentRef.current.set(id, update.sentContent);
      else sentContentRef.current.delete(id);
    }
    const words = countWords(content);
    const waiting = chapterQueue.pending.get(id);
    if (waiting?.content !== undefined) chapterQueue.pending.set(id, { ...waiting, content, words });
    const doc = chapterProgressRef.current.get(id);
    if (doc) doc.words = words;
    queryClient.setQueryData<ContentCache>(
      QUERY_KEYS.chapterContent(id),
      { id, content, updatedAt: update?.baseUpdatedAt },
    );
    const b = ctxRef.current.bookId;
    if (b) {
      queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(b), (prev) =>
        prev?.map((c) => (c.id === id ? { ...c, words } : c)),
      );
      syncBookWordsCache(b);
    }
    setNotice('Показан текст, набранный в другой вкладке.');
  }, [baseOf, chapterQueue, queryClient, syncBookWordsCache, startLineage]);

  // Открытую главу могли переписать в другой вкладке или на другом устройстве. Пока здесь ничего
  // не набрано, редактор берёт новый текст вместе с точкой отсчёта; с несохранённой правкой только
  // предупреждаем, чужой вариант уйдёт в «Версии» при отправке.
  const refreshOnce = useCallback(async (id: string, show: (content: string) => boolean) => {
    // Без сети о чужой правке можно узнать только из очереди на устройстве.
    if (shouldHoldNetworkSync()) {
      await takeQueued(id, show);
      return;
    }
    const known = knownContentRef.current.get(id);
    const base = baseOf(id);
    if (known === undefined || !base || removedRef.current.has(id)) return;
    const server = await getChapterStateIfChanged(id, base);
    // Пока шёл запрос, глава могла записаться отсюда: тогда ответ уже устарел.
    if (!server || !mountedRef.current || removedRef.current.has(id) || knownContentRef.current.get(id) !== known) return;
    if (server.content === known) {
      baseRef.current.set(id, server.updated_at);
      return;
    }
    const flying = chapterQueue.liveInFlight();
    const typed = chapterQueue.pending.get(id)?.content ?? (flying?.id === id ? flying.patch.content : undefined);
    if (typed !== undefined) {
      if (server.content !== typed && server.content !== sentContentRef.current.get(id)) {
        setNotice('Эту главу изменили в другом окне или на другом устройстве. Когда ваш текст сохранится, тот вариант окажется в «Версиях».');
      }
      return;
    }
    if (!show(server.content)) return;
    shownTextRef.current.set(id, server.content);
    startLineage(offlineChapters.key(id), server.content);
    baseRef.current.set(id, server.updated_at);
    knownContentRef.current.set(id, server.content);
    sentContentRef.current.delete(id);
    const words = countWords(server.content);
    const doc = chapterProgressRef.current.get(id);
    if (doc) doc.words = words;
    queryClient.setQueryData<ContentCache>(
      QUERY_KEYS.chapterContent(id),
      { id, content: server.content, updatedAt: server.updated_at },
    );
    const b = ctxRef.current.bookId;
    if (b) {
      queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(b), (prev) =>
        prev?.map((c) => (c.id === id ? { ...c, words, updated_at: server.updated_at } : c)),
      );
      syncBookWordsCache(b);
      void putCachedChapterContent({ id, bookId: b, content: server.content, updatedAt: server.updated_at, cachedAt: Date.now() });
    }
    setNotice('Текст главы обновлён: его изменили в другом окне или на другом устройстве.');
  }, [baseOf, chapterQueue, queryClient, syncBookWordsCache, takeQueued, startLineage]);

  const refreshChainRef = useRef(Promise.resolve());
  // Строго по очереди: ответ на ранний сигнал не должен отменить ответ на более свежий.
  const refreshShownChapter = useCallback((id: string, show: (content: string) => boolean) => {
    shownRef.current = { id, show };
    refreshChainRef.current = refreshChainRef.current
      .then(() => refreshOnce(id, show))
      .catch(() => { /* сеть: проверим при следующем сигнале */ });
    return refreshChainRef.current;
  }, [refreshOnce]);

  // Перед восстановлением версии или удалением главы: выбросить незаписанный патч
  // и дождаться запроса в полёте — иначе он долетит после restore/delete.
  // `resume` нужен, когда запись, ради которой выбрасывали, не состоялась: набранное
  // возвращается в очередь с прежней точкой отсчёта.
  const discard = useCallback(async (id: string, discardAll = false): Promise<RestoreHold> => {
    const pending = chapterQueue.pending;
    const by = textAuthor(offlineChapters.key(id));
    let dropped: string | undefined;
    const dropUnsent = () => {
      const p = pending.get(id);
      // Первым берётся самое свежее: вернувшийся после ошибки запрос старше набранного за ним.
      dropped ??= p?.content;
      if (p) {
        if (discardAll) {
          pending.delete(id);
          void removeOutboxItem(offlineChapters.key(id), by);
        } else {
          const { content: _c, words: _w, ...rest } = p;
          if (Object.keys(rest).length > 0) {
            pending.set(id, rest);
            void replaceOutboxItem({
              id: offlineChapters.key(id),
              kind: 'chapter_update',
              entityId: id,
              bookId: ctxRef.current.bookId ?? '',
              patch: rest,
              baseUpdatedAt: baseOf(id),
              queuedAt: Date.now(),
            }, by);
          } else {
            pending.delete(id);
            void removeOutboxItem(offlineChapters.key(id), by);
          }
        }
      } else {
        void removeOutboxItem(offlineChapters.key(id), by);
      }
    };
    dropUnsent();
    await chapterQueue.idle();
    // Упавший запрос вернул свой патч в очередь: повтор лёг бы поверх того, что запишут следом.
    if (pending.get(id)?.content !== undefined) dropUnsent();
    // Очередь опустела — повторять нечего, баннер ошибки больше не нужен.
    chapterQueue.settle();
    clearDraft(id);
    const base = baseRef.current.get(id);
    const known = knownContentRef.current.get(id);
    const sent = sentContentRef.current.get(id);
    const doc = chapterProgressRef.current.get(id);
    baseRef.current.delete(id);
    knownContentRef.current.delete(id);
    sentContentRef.current.delete(id);
    chapterProgressRef.current.delete(id);
    queuedCreateRef.current.delete(id);
    lineagesRef.current.delete(offlineChapters.key(id));
    return {
      seen: [known, sent].filter((text): text is string => text !== undefined),
      resume: () => {
        if (base !== undefined) baseRef.current.set(id, base);
        if (known !== undefined) knownContentRef.current.set(id, known);
        if (sent !== undefined) sentContentRef.current.set(id, sent);
        if (doc) chapterProgressRef.current.set(id, doc);
        if (dropped === undefined || removedRef.current.has(id) || pending.get(id)?.content !== undefined) return;
        schedule(id, { content: dropped, words: countWords(dropped) });
        persistDraft(id);
      },
    };
  }, [baseOf, chapterQueue, persistDraft, schedule, textAuthor]);

  // При удалении главы: отменить отложенное и летящее сохранение и локальный черновик,
  // чтобы после DELETE в БД не улетел запоздалый PATCH и не всплыли ложные баннеры.
  // clearOutbox=false сохраняет очередь до обработки офлайн-удаления.
  // Возвращает «вернуть неотправленное»: сервер отказал в удалении — набранное снова уходит в очередь.
  const cancelChapter = useCallback((id: string, opts?: { clearOutbox?: boolean }) => {
    const flight = chapterQueue.liveInFlight();
    const unsent: ChapterPatch = { ...(flight?.id === id ? flight.patch : null), ...chapterQueue.pending.get(id) };
    const { bookId: canceledIn } = ctxRef.current;
    const base = baseRef.current.get(id);
    const known = knownContentRef.current.get(id);
    const progress = chapterProgressRef.current.get(id);
    const restore = () => {
      removedRef.current.delete(id);
      if (Object.keys(unsent).length === 0 || ctxRef.current.bookId !== canceledIn) return;
      if (base !== undefined) baseRef.current.set(id, base);
      if (known !== undefined) knownContentRef.current.set(id, known);
      if (progress) chapterProgressRef.current.set(id, progress);
      // Набранное, пока шёл запрос, новее возвращаемого.
      schedule(id, { ...unsent, ...chapterQueue.pending.get(id) });
      persistDraft(id);
    };
    // Офлайн-удаление досылает неотправленное: набранное в пределах троттлинга тоже должно быть в очереди.
    if (opts?.clearOutbox === false) persistDraft(id);
    removedRef.current.add(id);
    chapterQueue.drop(id);
    const flying = chapterQueue.inFlight;
    if (flying?.id === id) flying.cancelled = true;
    const draftTimer = draftTimersRef.current.get(id);
    if (draftTimer) {
      clearTimeout(draftTimer);
      draftTimersRef.current.delete(id);
    }
    clearDraft(id);
    baseRef.current.delete(id);
    knownContentRef.current.delete(id);
    sentContentRef.current.delete(id);
    chapterProgressRef.current.delete(id);
    queuedCreateRef.current.delete(id);
    typedRef.current.delete(id);
    lineagesRef.current.delete(offlineChapters.key(id));
    rescuedChapterRef.current.delete(id);
    if (opts?.clearOutbox !== false) {
      void removeOutboxItem(offlineChapters.key(id));
    }
    chapterQueue.settle(!chapterQueue.inFlight || chapterQueue.inFlight.cancelled);
    return restore;
  }, [chapterQueue, persistDraft, schedule]);

  // Глава записана мимо очереди (восстановление версии, вставка черновика):
  // новая точка отсчёта для блокировки и для дельты слов.
  const rebase = useCallback((id: string, updatedAt: string, words?: number) => {
    baseRef.current.set(id, updatedAt);
    // Текст изменён мимо очереди: прежнее знание о серверном тексте устарело.
    knownContentRef.current.delete(id);
    sentContentRef.current.delete(id);
    // Набранное до этой записи выброшено: вкладка снова может брать набранное в другой.
    if (chapterQueue.pending.get(id)?.content === undefined) typedRef.current.delete(id);
    lineagesRef.current.delete(offlineChapters.key(id));
    const b = ctxRef.current.bookId;
    if (b && words !== undefined) chapterProgressRef.current.set(id, progressDocument(b, 'chapter', id, words));
    else chapterProgressRef.current.delete(id);
  }, [chapterQueue]);

  const hasUnsaved = chapterQueue.hasUnsaved;

  // Автосохранение черновиков свободных сцен (draft_scenes)
  const sendDraftOne = useCallback(async (flight: DraftFlight): Promise<boolean> => {
    const { id, patch } = flight;
    const ctxBookId = ctxRef.current.bookId;
    const uId = ctxRef.current.userId;
    const wiped = watchOfflineWipe();
    // До первого await: набранное, пока идёт запрос, к этому патчу не относится.
    const typedHere = typedDraftRef.current.has(id);
    const shown = shownDraftRef.current.get(id);
    const by = draftAuthor(id);
    const queued = await getOutboxItem(offlineDrafts.key(id));
    if (flight.cancelled) return false;
    const queuedCreate = queued?.kind === 'draft_create' ? queued.payload : null;
    // Создание уйдёт на сервер: при удалении в полёте очередь поставит удаление после ответа.
    if (queuedCreate && ctxBookId) flight.createBookId = ctxBookId;
    if (queuedCreate) await copyForeignCreate(offlineDrafts.key(id), by, patch.content ?? queuedCreate.content);
    const base = draftBaseRef.current.get(id);
    const sentContent = sentContentRef.current.get(id)
      ?? (queued?.kind === 'draft_update' && (queued.patch.content === patch.content || !holdsUnseenText(queued, by))
        ? queued.sentContent ?? null : null);
    // Уходит текст другой вкладки, а редактор здесь показывает прежний. «Своим» такой текст не
    // считается и точку отсчёта не двигает: иначе следующая буква перезапишет его без копии.
    const writtenContent = patch.content ?? queuedCreate?.content;
    const behind = !typedHere && shown !== undefined && writtenContent !== undefined && shown !== writtenContent;
    if (patch.content !== undefined && !behind) sentContentRef.current.set(id, patch.content);
    const target = rescuedRef.current.get(id) ?? id;
    const result = await sendDraftPatch({
      id: target,
      title: (ctxBookId
        ? queryClient.getQueryData<DraftScene[]>(QUERY_KEYS.draftScenes(ctxBookId))?.find((d) => d.id === target)?.title
        : undefined) ?? draftTitleRef.current.get(id),
      bookId: ctxBookId ?? '',
      userId: uId,
      patch,
      baseUpdatedAt: base?.updatedAt ?? null,
      knownServerContent: base?.content ?? null,
      sentContent,
      queuedCreate,
      isCancelled: () => flight.cancelled,
    });
    // Сцену удалили, пока шёл запрос: ответ не пишет ни в кэш, ни в очередь (там уже удаление).
    if (flight.cancelled) return false;
    if (wiped()) return false;
    if (result.status === 'gone' && !result.rescued) {
      void removeOutboxItem(offlineDrafts.key(id), by, patch.content);
      draftBaseRef.current.delete(id);
      sentContentRef.current.delete(id);
      if (result.bookUnavailable) noticeBookUnavailable(target);
      return false;
    }
    // Ошибка возвращает патч в очередь: повтор заново разберёт конфликт.
    if (result.status === 'unsaved') throw new Error('Сцена изменилась во время сохранения');
    const updated = result.status === 'saved' ? result.scene : result.rescued!;
    const copy = result.status === 'saved' ? result.copy : null;
    if (result.status === 'gone') {
      rescuedRef.current.set(id, updated.id);
      setNotice(`Эту сцену удалили или перенесли в главу. Ваш текст сохранён отдельной сценой «${updated.title}» — продолжайте в ней.`);
    }
    if (draftQueue.pending.get(id)?.content === undefined) typedDraftRef.current.delete(id);
    if (writtenContent !== undefined) {
      // У сцены, созданной без сети, отсчёта ещё нет: с заведомо старым запись сверится с сервером.
      draftBaseRef.current.set(id, behind
        ? base ?? { updatedAt: UNKNOWN_BASE, content: shown }
        : { updatedAt: updated.updated_at, content: writtenContent });
      sentContentRef.current.delete(id);
    }
    const b = updated.book_id || ctxBookId;
    if (b && copy) {
      queryClient.setQueryData<DraftScene[]>(QUERY_KEYS.draftScenes(b), (prev) => {
        if (!prev) return prev;
        return prev.some((d) => d.id === copy.id)
          ? prev.map((d) => (d.id === copy.id ? copy : d))
          : [...prev, copy];
      });
      setNotice(`Эту сцену меняли в другом окне или на другом устройстве. Их текст сохранён отдельной сценой «${copy.title}», здесь — ваш текст.`);
    }
    if (b) {
      const waiting = draftQueue.pending.get(id) ?? {};
      const safe: Partial<DraftScene> = { ...updated };
      for (const key of Object.keys(waiting) as (keyof DraftScenePatch)[]) {
        delete safe[key];
      }
      queryClient.setQueryData<DraftScene[]>(QUERY_KEYS.draftScenes(b), (prev) => {
        if (!prev) return [updated];
        // updated.id отличается от id, когда пишем в спасённую сцену.
        return prev.some((d) => d.id === updated.id)
          ? prev.map((d) => (d.id === updated.id ? { ...d, ...safe } : d))
          : [...prev, updated];
      });
    }
    const newer = draftQueue.pending.get(id);
    if (!newer) {
      void removeOutboxItem(offlineDrafts.key(id), by, writtenContent, Boolean(queuedCreate));
    } else {
      // Следующая отправка читает запись сразу и не должна застать прежнюю draft_create:
      // повторное создание записало бы текст без сверки с сервером.
      await replaceOutboxItem({
        id: offlineDrafts.key(id),
        kind: 'draft_update',
        entityId: id,
        bookId: b ?? '',
        patch: newer,
        baseUpdatedAt: draftBaseRef.current.get(id)?.updatedAt ?? null,
        baseContent: draftBaseRef.current.get(id)?.content ?? null,
        queuedAt: Date.now(),
      }, by);
    }
    if (patch.content !== undefined || patch.words !== undefined) {
      const newWords = updated.words ?? patch.words ?? (patch.content !== undefined ? countWords(patch.content) : 0);
      const doc = draftProgressRef.current.get(id);
      if (doc && updated.id === id) await recordSavedProgress(doc, patch, newWords);
    }
    return true;
  }, [noticeBookUnavailable, queryClient, recordSavedProgress, draftQueue, draftAuthor]);

  const dropGoneDraft = useCallback((id: string, content: string | undefined) => {
    void removeOutboxItem(offlineDrafts.key(id), draftAuthor(id), content);
  }, [draftAuthor]);

  handlersRef.current = { sendChapter: sendOne, sendDraft: sendDraftOne, persistDraft, dropGoneDraft };

  const trackShownDraft = useCallback((id: string, shown: ShownText) => {
    if (shownDraftRef.current.get(id) !== shown.content) startLineage(offlineDrafts.key(id), shown.content);
    shownDraftRef.current.set(id, shown.content);
    if (draftQueue.pending.has(id) || draftQueue.liveInFlight()?.id === id
      || hasOutboxItemSync(offlineDrafts.key(id))) return;
    draftBaseRef.current.set(id, { updatedAt: shown.updatedAt ?? null, content: shown.content });
    sentContentRef.current.delete(id);
    const doc = draftProgressRef.current.get(id);
    if (doc) doc.words = countWords(shown.content);
  }, [draftQueue, startLineage]);

  // Что этот редактор видел или писал в сцену и главу: для проверки перед удалением.
  const seenTexts = useCallback((id: string, known: string | null | undefined) =>
    [known, sentContentRef.current.get(id)].filter((text): text is string => typeof text === 'string'), []);
  const seenDraftTexts = useCallback(
    (id: string) => seenTexts(id, draftBaseRef.current.get(id)?.content), [seenTexts]);
  const seenChapterTexts = useCallback(
    (id: string) => seenTexts(id, knownContentRef.current.get(id)), [seenTexts]);

  const scheduleDraft = useCallback((id: string, patch: DraftScenePatch) => {
    const b = ctxRef.current.bookId;
    // До перезаписи кэша: если редактор не сообщил, что показывает, отсчёт — от кэша.
    const existing = b
      ? queryClient.getQueryData<DraftScene[]>(QUERY_KEYS.draftScenes(b))?.find((d) => d.id === id)
      : undefined;
    if (existing && !draftBaseRef.current.has(id)) {
      draftBaseRef.current.set(id, { updatedAt: existing.updated_at, content: existing.content });
    }
    const title = patch.title ?? existing?.title;
    if (title !== undefined) draftTitleRef.current.set(id, title);
    const base = draftBaseRef.current.get(id);
    if (b && (patch.content !== undefined || patch.words !== undefined) && !draftProgressRef.current.has(id)) {
      const shown = base?.content ?? existing?.content;
      const currentWords = typeof shown === 'string' ? countWords(shown) : existing?.words;
      draftProgressRef.current.set(id, progressDocument(b, 'draft', id, currentWords));
    }
    if (b) {
      queryClient.setQueryData<DraftScene[]>(QUERY_KEYS.draftScenes(b), (prev) =>
        prev ? prev.map((d) => (d.id === id ? { ...d, ...patch } : d)) : prev,
      );
    }
    // Синхронная копия с прошлого ухода со страницы старее того, что набирают сейчас.
    if (patch.content !== undefined) {
      forgetKeptEdit('draft_update', id);
      typedDraftRef.current.add(id);
      shownDraftRef.current.set(id, patch.content);
    }
    const by = draftAuthor(id);
    if (patch.content !== undefined) lineageOf(offlineDrafts.key(id)).wrote = patch.content;
    draftQueue.put(id, patch);
    void upsertOutboxItem({
      id: offlineDrafts.key(id),
      kind: 'draft_update',
      entityId: id,
      bookId: b ?? '',
      patch,
      baseUpdatedAt: base?.updatedAt ?? null,
      baseContent: base?.content ?? null,
      sentContent: sentContentRef.current.get(id) ?? null,
      queuedAt: Date.now(),
    }, by);
    draftQueue.arm();
  }, [queryClient, draftQueue, lineageOf, draftAuthor]);

  const cancelDraft = useCallback((id?: string, opts?: { clearOutbox?: boolean }) => {
    const shouldClear = opts?.clearOutbox !== false;
    // Запрос в полёте нельзя отозвать, но его ответ больше ничего не пишет (sendDraftOne).
    const flying = draftQueue.inFlight;
    if (flying && (id === undefined || flying.id === id)) flying.cancelled = true;
    if (id !== undefined) {
      removedRef.current.add(id);
      draftQueue.drop(id);
      forgetKeptEdit('draft_update', id);
      if (shouldClear) void removeOutboxItem(offlineDrafts.key(id));
      draftProgressRef.current.delete(id);
      draftBaseRef.current.delete(id);
      sentContentRef.current.delete(id);
      rescuedRef.current.delete(id);
      typedDraftRef.current.delete(id);
      lineagesRef.current.delete(offlineDrafts.key(id));
      draftQueue.settle();
      return;
    }
    if (shouldClear) {
      for (const draftId of draftQueue.pending.keys()) {
        void removeOutboxItem(offlineDrafts.key(draftId));
      }
    }
    draftQueue.dropAll();
    draftProgressRef.current.clear();
    draftBaseRef.current.clear();
    rescuedRef.current.clear();
    typedDraftRef.current.clear();
    draftQueue.settle();
  }, [draftQueue]);

  const hasUnsavedDraft = draftQueue.hasUnsaved;

  // Уход со страницы: outbox мог не успеть за набором, пишем неотправленные сцены синхронно.
  const keepUnsentDrafts = useCallback(() => {
    for (const { id, patch } of draftQueue.outstanding()) {
      // Текст, взятый из очереди, на следующий запуск не откладываем: там может лежать более свежий.
      // Без IndexedDB очередь живёт в памяти вкладки, и другой копии у него нет.
      if (patch.content === undefined
        || (!typedDraftRef.current.has(id) && getOfflineStorageState() === 'ready')) continue;
      const base = draftBaseRef.current.get(id);
      const lineage = lineageOf(offlineDrafts.key(id));
      keepEditForNextLaunch({
        id: offlineDrafts.key(id),
        kind: 'draft_update',
        entityId: id,
        bookId: ctxRef.current.bookId ?? '',
        patch,
        baseUpdatedAt: base?.updatedAt ?? null,
        baseContent: base?.content ?? null,
        sentContent: sentContentRef.current.get(id) ?? null,
        queuedAt: Date.now(),
        writer: lineage.writer,
        authorSeen: lineage.seen,
      });
    }
  }, [draftQueue, lineageOf]);

  // Восстановление несинхронизированной очереди из IndexedDB (при открытии книги и возврате в сеть).
  // Дедуплицируется через hydratingRef и пропускает сущности, которые уже в полёте,
  // чтобы избежать двойной отправки и отката свежего текста старым снимком.
  const hydrateOutbox = useCallback(async () => {
    const b = ctxRef.current.bookId;
    if (!b) return;
    if (hydratingRef.current) {
      await hydratePromiseRef.current?.catch(() => {});
      return;
    }
    hydratingRef.current = true;
    const run = (async () => {
    try {
      const items = await listOutboxItems(b);
      if (!mountedRef.current || items.length === 0) return;
      // Открытой главе, где ничего не набрано, сначала показать то, что сейчас уйдёт из очереди:
      // иначе первая же буква легла бы поверх отправленного.
      const open = shownRef.current;
      if (open) await takeQueued(open.id, open.show);

      const pendingChapters = chapterQueue.pending;
      const pendingDrafts = draftQueue.pending;
      let hasChapters = false;
      let hasDrafts = false;
      for (const item of items) {
        if (removedRef.current.has(item.entityId) && item.kind !== 'chapter_delete') continue;
        if (item.kind === 'chapter_create') {
          if (chapterQueue.inFlight?.id === item.entityId) continue;
          hasChapters = true;
          queuedCreateRef.current.add(item.entityId);
          const existing = pendingChapters.get(item.entityId);
          const basePatch: ChapterPatch = {
            title: item.payload.title,
            content: item.payload.content,
            words: item.payload.words,
            status: item.payload.status,
            position: item.payload.position,
            synopsis: item.payload.synopsis,
          };
          const merged = { ...basePatch, ...(existing ?? {}) };
          // Как и у chapter_update ниже: не набранный здесь текст берётся из записи.
          if (!typedRef.current.has(item.entityId)) {
            merged.content = item.payload.content;
            merged.words = item.payload.words;
          }
          pendingChapters.set(item.entityId, merged);

          queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(b), (prev) => {
            const list = prev ?? [];
            if (list.some((c) => c.id === item.entityId)) {
              return list.map((c) => (c.id === item.entityId ? {
                ...c,
                title: merged.title ?? c.title,
                words: merged.words ?? c.words,
                status: merged.status ?? c.status,
                synopsis: merged.synopsis ?? c.synopsis,
              } : c));
            }
            const now = new Date(item.queuedAt).toISOString();
            return [...list, {
              id: item.entityId,
              book_id: b,
              user_id: ctxRef.current.userId ?? '',
              title: merged.title ?? item.payload.title,
              position: merged.position ?? item.payload.position,
              synopsis: merged.synopsis ?? item.payload.synopsis,
              words: merged.words ?? item.payload.words,
              status: merged.status ?? item.payload.status,
              created_at: now,
              updated_at: now,
            }];
          });
          queryClient.setQueryData<{ id: string; content: string }>(
            QUERY_KEYS.chapterContent(item.entityId),
            { id: item.entityId, content: merged.content ?? item.payload.content },
          );
        } else if (item.kind === 'chapter_update') {
          if (chapterQueue.inFlight?.id === item.entityId) continue;
          hasChapters = true;
          // Неотправленная правка из очереди старше того, что уже показал редактор:
          // отсчёт берётся из неё.
          if (item.baseUpdatedAt && !pendingChapters.has(item.entityId)) {
            baseRef.current.set(item.entityId, item.baseUpdatedAt);
            if (item.baseContent != null) knownContentRef.current.set(item.entityId, item.baseContent);
            else knownContentRef.current.delete(item.entityId);
          }
          const existing = pendingChapters.get(item.entityId);
          const merged = { ...item.patch, ...(existing ?? {}) };
          // Не набранный здесь текст в очереди вкладки — копия записи на устройстве; та свежее.
          if (!typedRef.current.has(item.entityId) && item.patch.content !== undefined) {
            merged.content = item.patch.content;
            merged.words = item.patch.words;
          }
          pendingChapters.set(item.entityId, merged);

          const { content, ...metaPatch } = merged;
          if (Object.keys(metaPatch).length > 0) {
            queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(b), (prev) =>
              prev ? prev.map((c) => (c.id === item.entityId ? { ...c, ...metaPatch } : c)) : prev,
            );
          }
          if (content !== undefined) {
            queryClient.setQueryData<ContentCache>(
              QUERY_KEYS.chapterContent(item.entityId),
              { id: item.entityId, content, updatedAt: item.baseUpdatedAt },
            );
          }
        } else if (item.kind === 'chapter_delete') {
          queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(b), (prev) =>
            prev ? prev.filter((c) => c.id !== item.entityId) : prev,
          );
        } else if (item.kind === 'draft_create') {
          if (draftQueue.inFlight?.id === item.entityId) continue;
          hasDrafts = true;
          const existing = pendingDrafts.get(item.entityId);
          const basePatch: DraftScenePatch = {
            title: item.payload.title,
            content: item.payload.content,
            words: item.payload.words,
            position: item.payload.position,
          };
          const merged = { ...basePatch, ...(existing ?? {}) };
          // Как у глав: не набранный здесь текст берётся из записи.
          if (!typedDraftRef.current.has(item.entityId)) {
            merged.content = item.payload.content;
            merged.words = item.payload.words;
          }
          pendingDrafts.set(item.entityId, merged);

          queryClient.setQueryData<DraftScene[]>(QUERY_KEYS.draftScenes(b), (prev) => {
            const list = prev ?? [];
            if (list.some((d) => d.id === item.entityId)) {
              return list.map((d) => (d.id === item.entityId ? { ...d, ...merged } : d));
            }
            const now = new Date(item.queuedAt).toISOString();
            return [...list, {
              id: item.entityId,
              book_id: b,
              user_id: ctxRef.current.userId ?? '',
              title: merged.title ?? item.payload.title,
              content: merged.content ?? item.payload.content,
              words: merged.words ?? item.payload.words,
              position: merged.position ?? item.payload.position,
              created_at: now,
              updated_at: now,
            }];
          });
        } else if (item.kind === 'draft_update') {
          if (draftQueue.inFlight?.id === item.entityId) continue;
          hasDrafts = true;
          const existing = pendingDrafts.get(item.entityId);
          if (!existing) {
            draftBaseRef.current.set(item.entityId, {
              updatedAt: item.baseUpdatedAt,
              content: item.baseContent ?? null,
            });
          }
          const merged = { ...item.patch, ...(existing ?? {}) };
          if (!typedDraftRef.current.has(item.entityId) && item.patch.content !== undefined) {
            merged.content = item.patch.content;
            merged.words = item.patch.words;
          }
          pendingDrafts.set(item.entityId, merged);
          queryClient.setQueryData<DraftScene[]>(QUERY_KEYS.draftScenes(b), (prev) =>
            prev ? prev.map((d) => (d.id === item.entityId ? { ...d, ...merged } : d)) : prev,
          );
        } else if (item.kind === 'draft_delete') {
          queryClient.setQueryData<DraftScene[]>(QUERY_KEYS.draftScenes(b), (prev) =>
            prev ? prev.filter((d) => d.id !== item.entityId) : prev,
          );
        }
      }

      if (shouldHoldNetworkSync()) {
        if (hasChapters) setSaveState('offline');
        if (hasDrafts) setDraftSaveState('offline');
      } else {
        if (hasChapters) void flush();
        if (hasDrafts) void flushDraft();
      }
    } finally {
      hydratingRef.current = false;
      hydratePromiseRef.current = null;
      if (mountedRef.current) setOutboxRestored(true);
    }
    })();
    hydratePromiseRef.current = run;
    await run;
  }, [queryClient, flush, flushDraft, chapterQueue, draftQueue, takeQueued]);

  // Ждём завершения асинхронного восстановления PersistQueryClientProvider (!isRestoring),
  // чтобы гидрация outbox ложилась поверх восстановленного списка глав, а не затирала его.
  useEffect(() => {
    if (!bookId || isRestoring) return;
    void hydrateOutbox();
  }, [bookId, isRestoring, hydrateOutbox]);

  // Единая подписка на состояние авторизации: обновляем tokenRef и запускаем синк после рефреша JWT.
  useEffect(() => {
    let alive = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (alive) tokenRef.current = data.session?.access_token ?? null;
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      tokenRef.current = session?.access_token ?? null;
      if ((event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN') && session?.access_token && !shouldHoldNetworkSync()) {
        chapterQueue.resetFailures();
        draftQueue.resetFailures();
        void hydrateOutbox().then(() => {
          void flush();
          void flushDraft();
        });
      }
    });
    return () => { alive = false; subscription.unsubscribe(); };
  }, [hydrateOutbox, flush, flushDraft, chapterQueue, draftQueue]);

  // Реагируем именно на переход isOfflineSession: true → false (завершился рефреш токена).
  useEffect(() => {
    const wasOffline = prevOfflineSessionRef.current;
    prevOfflineSessionRef.current = isOfflineSession;
    if (!wasOffline || isOfflineSession || isNavigatorOffline()) return;
    chapterQueue.resetFailures();
    draftQueue.resetFailures();
    void hydrateOutbox().then(() => {
      void flush();
      void flushDraft();
    });
  }, [isOfflineSession, hydrateOutbox, flush, flushDraft, chapterQueue, draftQueue]);

  useEffect(() => {
    const onOnline = () => {
      chapterQueue.resetFailures();
      draftQueue.resetFailures();
      if (ctxRef.current.isOfflineSession) return;
      void hydrateOutbox().then(() => {
        void flush();
        void flushDraft();
      });
    };
    const onHidden = () => {
      if (document.visibilityState !== 'hidden') return;
      for (const id of chapterQueue.pending.keys()) persistDraft(id);
      const flying = chapterQueue.liveInFlight();
      if (flying) persistDraft(flying.id);
      keepUnsentDrafts();
      if (!shouldHoldNetworkSync()) {
        void flush();
        void flushDraft();
      }
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const items = chapterQueue.outstanding();
      const draftItems = draftQueue.outstanding();
      if (items.length === 0 && draftItems.length === 0) return;
      for (const { id } of items) persistDraft(id);
      keepUnsentDrafts();
      // В офлайне (при исправной записи в IDB) всё уже сохранено на устройстве —
      // не пугаем пользователя системным диалогом «Покинуть сайт?».
      if (isNavigatorOffline() && isOfflineStoragePersistent()) return;
      const token = tokenRef.current;
      if (token) {
        sendKeepalivePatches({
          token,
          chapters: items.map(({ id, patch }) => ({
            id,
            patch,
            baseUpdatedAt: baseOf(id),
            queuedCreate: queuedCreateRef.current.has(id),
          })),
          drafts: draftItems.map(({ id, patch }) => ({
            id: rescuedRef.current.get(id) ?? id,
            patch,
            baseUpdatedAt: draftBaseRef.current.get(id)?.updatedAt ?? null,
          })),
        });
      }
      // Нативный диалог «Покинуть сайт?»: текст ещё не подтверждён сервером.
      e.preventDefault();
      e.returnValue = '';
    };
    const keepaliveInFlight = new Set<WritingProgressOperation>();
    const onPageHide = () => {
      const token = tokenRef.current;
      if (!token) return;
      const sendOutstanding = (
        docs: Map<string, ProgressDocument>,
        inFlight: { id: string; patch: WordPatch } | null,
        pending: Map<string, WordPatch>,
      ) => {
        if (inFlight) {
          const doc = docs.get(inFlight.id);
          if (doc) queueProgress(doc, inFlight.patch);
        }
        for (const [id, patch] of pending) {
          const doc = docs.get(id);
          if (doc) queueProgress(doc, patch);
        }
        for (const doc of docs.values()) {
          for (const operation of doc.queued) {
            if (keepaliveInFlight.has(operation)) continue;
            keepaliveInFlight.add(operation);
            void fetch(`${SUPABASE_URL}/rest/v1/rpc/record_writing_progress_once`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                apikey: SUPABASE_ANON_KEY,
                Authorization: `Bearer ${token}`,
                Prefer: 'return=minimal',
              },
              body: JSON.stringify(writingProgressArgs(operation)),
              keepalive: true,
            }).then((response) => {
              if (response.ok) {
                doc.queued.delete(operation);
                void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.writingSnapshots(doc.bookId) });
              }
            }).catch(() => {}).finally(() => keepaliveInFlight.delete(operation));
          }
        }
      };
      sendOutstanding(chapterProgressRef.current, chapterQueue.liveInFlight(), chapterQueue.pending);
      sendOutstanding(draftProgressRef.current, draftQueue.liveInFlight(), draftQueue.pending);
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [hydrateOutbox, flush, flushDraft, persistDraft, keepUnsentDrafts, baseOf, queryClient, chapterQueue, draftQueue]);

  // Книга за редактором: глобальный фоновый синк не отправляет её главы и сцены, чтобы не
  // дублировать запросы. Отдаём её, только когда запросы редактора закончились: запись в outbox
  // живёт до ответа, и отданная раньше она ушла бы на сервер второй раз (B-33). Переход через
  // микрозадачу даёт отработать flush из очистки соседних эффектов: он запускает отправку
  // ожидающего патча синхронно, и idle() её увидит.
  useEffect(() => {
    if (!bookId) return;
    const release = registerActiveAutosaveBook(bookId);
    return () => {
      void Promise.resolve()
        .then(() => Promise.allSettled([chapterQueue.idle(), draftQueue.idle()]))
        .then(release);
    };
  }, [bookId, chapterQueue, draftQueue]);

  // Координация с поиском и заменой по книге: сброс очередей до чтения/замены и
  // обновление опорных версий / очередей после записи или постановки неактивной главы/сцены в outbox.
  useEffect(() => {
    if (!bookId) return;
    return registerBookAutosaveBridge(bookId, {
      flush: async () => {
        if (hydratePromiseRef.current) await hydratePromiseRef.current.catch(() => {});
        const timerIds = [...draftTimersRef.current.keys()];
        if (timerIds.length > 0) await Promise.allSettled(timerIds.map((id) => persistDraftAsync(id)));
        await Promise.allSettled([flush(), flushDraft(), chapterQueue.idle(), draftQueue.idle()]);
        // В офлайне или после сетевой ошибки дожидаемся записи оставшихся правок в outbox/IDB,
        // иначе чтение корпуса увидит устаревший кэш до коммита транзакции.
        const pendingChapterIds = [...chapterQueue.pending.keys()];
        // Взятое из очереди в ней уже лежит, и другая вкладка могла положить туда новее.
        const pendingDraftEntries = [...draftQueue.pending.entries()]
          .filter(([id]) => typedDraftRef.current.has(id));
        if (pendingChapterIds.length > 0 || pendingDraftEntries.length > 0) {
          const b = ctxRef.current.bookId ?? '';
          await Promise.allSettled([
            ...pendingChapterIds.map((id) => persistDraftAsync(id)),
            ...pendingDraftEntries.map(([id, patch]) => {
              const base = draftBaseRef.current.get(id);
              return upsertOutboxItem({
                id: offlineDrafts.key(id),
                kind: 'draft_update',
                entityId: id,
                bookId: b,
                patch,
                baseUpdatedAt: base?.updatedAt ?? null,
                baseContent: base?.content ?? null,
                sentContent: sentContentRef.current.get(id) ?? null,
                queuedAt: Date.now(),
              }, draftAuthor(id));
            }),
          ]);
        }
      },
      syncSaved: (kind, id, saved) => {
        if (kind === 'chapter') {
          baseRef.current.set(id, saved.updatedAt);
          knownContentRef.current.set(id, saved.content);
          sentContentRef.current.delete(id);
          const doc = chapterProgressRef.current.get(id);
          if (doc) doc.words = saved.words;
          shownTextRef.current.set(id, saved.content);
          startLineage(offlineChapters.key(id), saved.content);
        } else {
          draftBaseRef.current.set(id, { updatedAt: saved.updatedAt, content: saved.content });
          sentContentRef.current.delete(id);
          startLineage(offlineDrafts.key(id), saved.content);
          const doc = draftProgressRef.current.get(id);
          if (doc) doc.words = saved.words;
        }
      },
      syncQueued: async (kind, id, queued) => {
        if (kind === 'chapter') {
          const t = draftTimersRef.current.get(id);
          if (t) { clearTimeout(t); draftTimersRef.current.delete(id); }
          const item = await getOutboxItem(offlineChapters.key(id));
          if (!mountedRef.current) return;
          if (item?.kind === 'chapter_create') queuedCreateRef.current.add(id);
          const outboxPatch: ChapterPatch = item?.kind === 'chapter_create'
            ? {
                title: item.payload.title,
                content: item.payload.content,
                words: item.payload.words,
                status: item.payload.status,
                position: item.payload.position,
                synopsis: item.payload.synopsis,
              }
            : item?.kind === 'chapter_update'
              ? item.patch
              : {};
          if (!chapterQueue.pending.has(id)) {
            const base = item?.kind === 'chapter_update'
              ? (item.baseUpdatedAt ?? queued.baseUpdatedAt ?? UNKNOWN_BASE)
              : (queued.baseUpdatedAt ?? UNKNOWN_BASE);
            const baseContent = item?.kind === 'chapter_update' && item.baseContent !== undefined
              ? item.baseContent
              : queued.baseContent;
            baseRef.current.set(id, base);
            if (baseContent != null) knownContentRef.current.set(id, baseContent);
            else knownContentRef.current.delete(id);
          }
          // Подтягиваем метаданные из outbox (title/status), чтобы removeOutboxItem после отправки их не потерял.
          typedRef.current.add(id);
          shownTextRef.current.set(id, queued.content);
          startLineage(offlineChapters.key(id), queued.content);
          chapterQueue.put(id, { ...outboxPatch, content: queued.content, words: queued.words });
          const doc = chapterProgressRef.current.get(id);
          if (doc) doc.words = queued.words;
          chapterQueue.arm();
        } else {
          const item = await getOutboxItem(offlineDrafts.key(id));
          if (!mountedRef.current) return;
          const outboxPatch: DraftScenePatch = item?.kind === 'draft_create'
            ? {
                title: item.payload.title,
                content: item.payload.content,
                words: item.payload.words,
                position: item.payload.position,
              }
            : item?.kind === 'draft_update'
              ? item.patch
              : {};
          if (!draftQueue.pending.has(id)) {
            const baseUpdatedAt = item?.kind === 'draft_update'
              ? (item.baseUpdatedAt ?? queued.baseUpdatedAt)
              : queued.baseUpdatedAt;
            const baseContent = item?.kind === 'draft_update' && item.baseContent !== undefined
              ? item.baseContent
              : queued.baseContent;
            draftBaseRef.current.set(id, { updatedAt: baseUpdatedAt, content: baseContent });
          }
          typedDraftRef.current.add(id);
          startLineage(offlineDrafts.key(id), queued.content);
          draftQueue.put(id, { ...outboxPatch, content: queued.content, words: queued.words });
          const doc = draftProgressRef.current.get(id);
          if (doc) doc.words = queued.words;
          draftQueue.arm();
        }
      },
    });
  }, [bookId, chapterQueue, draftQueue, flush, flushDraft, persistDraftAsync, startLineage, lineageOf, draftAuthor]);

  useEffect(() => {
    mountedRef.current = true;
    const draftTimers = draftTimersRef.current;
    // Выход из аккаунта: спросить про неотправленное и после очистки ничего не дописывать.
    const unregisterProbe = registerUnsavedProbe(() => chapterQueue.hasUnsaved() || draftQueue.hasUnsaved());
    const unregisterClear = registerOfflineClearHook(() => {
      for (const timer of draftTimers.values()) clearTimeout(timer);
      draftTimers.clear();
      // Отменённое создание значит «главу удалили» (см. onFlightEnd). Выход — не удаление.
      for (const queue of [chapterQueue, draftQueue]) {
        const flying = queue.liveInFlight();
        if (flying) {
          flying.createBookId = undefined;
          flying.cancelled = true;
        }
        queue.dropAll();
      }
    });
    return () => {
      mountedRef.current = false;
      chapterQueue.stopTimer();
      draftQueue.stopTimer();
      for (const id of draftTimers.keys()) persistDraft(id);
      // Уход со страницы: дописать очередь. Если сеть упала — текст в черновике,
      // восстановится при следующем открытии главы.
      // Пока запрос идёт, выход должен знать о нём. idle(): без сети flush не ждёт старый запрос.
      void Promise.allSettled([flush(), flushDraft(), chapterQueue.idle(), draftQueue.idle()])
        .then(() => { unregisterProbe(); unregisterClear(); });
    };
  }, [flush, flushDraft, persistDraft, chapterQueue, draftQueue]);

  return {
    schedule,
    scheduleContent,
    flush,
    discard,
    cancelChapter,
    rebase,
    hasUnsaved,
    saveState,
    savedAt,
    notice,
    clearNotice: useCallback(() => setNotice(null), []),
    setNotice,
    trackShownChapter,
    refreshShownChapter,
    // Черновики сцен
    outboxRestored,
    trackShownDraft,
    seenDraftTexts,
    seenChapterTexts,
    scheduleDraft,
    flushDraft,
    cancelDraft,
    hasUnsavedDraft,
    draftSaveState,
    draftSavedAt,
  };
}

export type ChapterAutosave = ReturnType<typeof useChapterAutosave>;

// Показан сам черновик (больше на устройстве ничего не нашлось): это неотправленная правка,
// а не «совпадает с сервером». Без этого после перезапуска без сети он не уходил сам (L-32).
function decideLoaded(chapterId: string, loaded: ContentCache, listUpdatedAt: string | null | undefined): DraftDecision {
  const draft = readDraft(chapterId);
  if (loaded.fromDraft) {
    return draft && draft.content === loaded.content ? { kind: 'restore', draft } : { kind: 'none' };
  }
  return decideDraft(draft, loaded.content, loaded.updatedAt ?? listUpdatedAt ?? null);
}

// Текст главы для посева в редактор с учётом локального черновика.
// Решение принимается один раз на открытие главы (до посева), побочные эффекты — после.
export function useRecoveredChapterContent(
  chapterId: string | null | undefined,
  serverData: ContentCache | undefined,
  serverUpdatedAt: string | null | undefined,
  autosave: Pick<ChapterAutosave, 'schedule' | 'setNotice'>,
  ctx: { userId: string | undefined; isPro: boolean },
): { content: string; ready: boolean } {
  const queryClient = useQueryClient();
  const loaded = !!chapterId && serverData?.id === chapterId;
  const decisionRef = useRef<{ id: string; decision: DraftDecision } | null>(null);

  if (loaded && decisionRef.current?.id !== chapterId) {
    // Если глава уже стоит в персистентной очереди outbox, синхронизацией и конфликтами
    // управляет единый путь useChapterAutosave — не дублируем decideDraft / createVersion.
    const inOutbox = hasOutboxItemSync(offlineChapters.key(chapterId));
    // Сверяемся с версией самого текста: список глав может отставать от него.
    decisionRef.current = {
      id: chapterId,
      decision: inOutbox
        ? { kind: 'none' }
        : decideLoaded(chapterId, serverData, serverUpdatedAt),
    };
  }
  const decision = loaded && decisionRef.current?.id === chapterId ? decisionRef.current.decision : null;

  const handledRef = useRef<string | null>(null);
  const { schedule, setNotice } = autosave;
  const { userId } = ctx;
  useEffect(() => {
    if (!chapterId || !decision || handledRef.current === chapterId) return;
    handledRef.current = chapterId;
    if (decision.kind === 'restore') {
      const html = decision.draft.content;
      schedule(chapterId, { content: html, words: countWords(html) });
      setNotice(`Восстановлен текст, который не успел сохраниться (${timeLabel(new Date(decision.draft.savedAt))}).`);
    }
    // Откладываем сразу, до первой набранной буквы: она переписала бы черновик.
    const conflicted = decision.kind === 'conflict' ? decision.draft : null;
    const aside = conflicted ? setDraftAside(chapterId, conflicted) : false;
    if (!userId) return;
    const archive = (key: string, draft: ChapterDraft, forget: () => void) => {
      if (archivingDrafts.has(key)) return;
      archivingDrafts.add(key);
      void createVersion(chapterId, userId, draft.content, countWords(draft.content), 'manual',
        `Несохранённый черновик · ${timeLabel(new Date(draft.savedAt))}`)
        .then(() => {
          forget();
          void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterVersions(chapterId) });
          setNotice('Найден несохранённый текст, но глава с тех пор менялась. Он сохранён в «Версиях» главы.');
        })
        .catch(() => {
          setNotice('Найден несохранённый текст, но сохранить его в «Версии» пока не вышло. Он остаётся на этом устройстве: попробуем ещё раз, когда вы снова откроете главу.');
        })
        .finally(() => { archivingDrafts.delete(key); });
    };
    for (const { key, draft } of listDraftsAside(chapterId)) archive(key, draft, () => forgetDraftAside(key));
    if (conflicted && !aside) {
      // Переложить не вышло: пишем с основного места и чистим его, только если там всё то же.
      archive(chapterId, conflicted, () => {
        const current = readDraft(chapterId);
        if (current
          && current.content === conflicted.content
          && current.base === conflicted.base
          && current.savedAt === conflicted.savedAt) {
          clearDraft(chapterId);
        }
      });
    }
  }, [chapterId, decision, schedule, setNotice, userId, queryClient]);

  if (!loaded || !decision) return { content: serverData?.content ?? '', ready: false };
  if (decision.kind === 'restore' && handledRef.current !== chapterId) {
    return { content: decision.draft.content, ready: true };
  }
  return { content: serverData.content, ready: true };
}

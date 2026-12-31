// Тексты книги для поиска: то, что автор увидит, открыв главу, — вместе с неотправленным.
// Главу, текст которой взять неоткуда, не пропускаем молча, а считаем непроверенной.
import type { QueryClient } from '@tanstack/react-query';
import { flushBookAutosave } from './bookSearchStore';
import { readKeepingEdits } from './cacheMerge';
import { decideDraft, readDraft } from './chapterDrafts';
import { listChaptersContentByIds, type ChapterMeta, type ChapterText } from './chapters';
import type { DraftScene } from './draftScenes';
import { offlineChapters, offlineDrafts, offlineTimeline } from './offlineEntities';
import { preloadBookChaptersOffline } from './offlinePreload';
import { listCachedChaptersForBook, listOutboxItems, type OutboxItem } from './offlineStore';
import {
  fetchChapterList,
  fetchDraftScenesWithOfflineOverlay,
  fetchTimelineEventsWithOfflineOverlay,
  QUERY_KEYS,
} from './queries';
import type { TimelineEvent } from './timeline';
import { isNavigatorOffline } from './useOnlineStatus';

export interface SearchSource {
  kind: 'chapter' | 'draft' | 'timeline';
  id: string;
  title: string;
  html: string;
  /** Точка отсчёта версии для безопасной замены (главы и свободные сцены). */
  updatedAt?: string | null;
  /** Текст на сервере, поверх которого сделана локальная правка (outbox / черновик). */
  knownServerContent?: string | null;
  /** Исходное событие хронологии (только для `kind === 'timeline'`). */
  timelineEvent?: TimelineEvent;
}

export interface BookCorpus {
  /** Главы в порядке книги, затем свободные сцены. */
  sources: SearchSource[];
  chapters: ChapterMeta[];
  uncheckedChapters: number;
  draftsUnchecked: boolean;
  /** Список глав не удалось обновить (или его нет): в книге может быть больше, чем проверено. */
  listStale: boolean;
  /** Почему часть не проверена. */
  reason: 'offline' | 'error';
}

interface Options {
  queryClient: QueryClient;
  bookId: string;
  openChapterId: string | null;
  openDraftId: string | null;
}

const BATCH = 15;

async function chapterList(queryClient: QueryClient, bookId: string, offline: boolean) {
  const queryKey = QUERY_KEYS.chapters(bookId);
  if (!offline) {
    try {
      // Пишем в общий кэш: переход к найденному открывает главу из этого списка.
      const chapters = await queryClient.fetchQuery({ queryKey, queryFn: () => fetchChapterList(bookId, queryClient), staleTime: 0 });
      return { chapters, listStale: false };
    } catch { /* ниже — то, что есть на устройстве */ }
  }
  const cached = queryClient.getQueryData<ChapterMeta[]>(queryKey);
  return { chapters: cached ?? [], listStale: !offline || cached === undefined };
}

interface ChapterEntry {
  html: string;
  updatedAt: string | null;
  knownServerContent?: string | null;
}

function queuedChapter(outbox: readonly OutboxItem[], chapterId: string): ChapterEntry | undefined {
  const key = offlineChapters.key(chapterId);
  const item = outbox.find((i) => i.id === key);
  if (item?.kind === 'chapter_create') {
    return { html: item.payload.content, updatedAt: null, knownServerContent: null };
  }
  if (item?.kind === 'chapter_update' && item.patch.content !== undefined) {
    return { html: item.patch.content, updatedAt: item.baseUpdatedAt, knownServerContent: item.baseContent ?? null };
  }
  return undefined;
}

async function chapterSources(options: Options, chapters: ChapterMeta[], outbox: OutboxItem[], offline: boolean) {
  const { queryClient, bookId, openChapterId } = options;
  const deleted = new Set(outbox.filter((i) => i.kind === 'chapter_delete').map((i) => i.entityId));
  const known = offlineChapters.overlay(bookId, chapters as never, outbox).filter((c) => !deleted.has(c.id)) as ChapterMeta[];

  if (!offline) {
    // Докачиваем новое и изменённое. Неудачу не бросаем: недостающее видно по кэшу.
    await preloadBookChaptersOffline(bookId, chapters).catch(() => {});
  }
  const cache = new Map((await listCachedChaptersForBook(bookId)).map((r) => [r.id, r]));
  const entries = new Map<string, ChapterEntry>();
  const missing: ChapterMeta[] = [];

  for (const chapter of known) {
    const open = chapter.id === openChapterId
      ? queryClient.getQueryData<ChapterText>(QUERY_KEYS.chapterContent(chapter.id))
      : undefined;
    const copy = cache.get(chapter.id);
    // Без сети годится и устаревшая копия.
    const fresh = copy && (offline || Date.parse(copy.updatedAt ?? '') >= Date.parse(chapter.updated_at));
    if (open !== undefined) {
      const updatedAt = open.fromDraft
        ? (open.updatedAt ?? null)
        : (open.updatedAt !== undefined ? open.updatedAt : chapter.updated_at);
      entries.set(chapter.id, {
        html: open.content,
        updatedAt,
        ...(open.fromDraft ? { knownServerContent: copy?.content ?? null } : null),
      });
      continue;
    }
    const queued = queuedChapter(outbox, chapter.id);
    if (queued !== undefined) {
      entries.set(chapter.id, queued);
      continue;
    }
    const draft = readDraft(chapter.id);
    const copyVersion = offline ? (copy?.updatedAt ?? chapter.updated_at) : chapter.updated_at;
    if (draft && (copy
      ? decideDraft(draft, copy.content, copyVersion).kind === 'restore'
      : offline)) {
      entries.set(chapter.id, {
        html: draft.content,
        updatedAt: draft.base,
        knownServerContent: copy?.content ?? null,
      });
    } else if (fresh) {
      entries.set(chapter.id, { html: copy.content, updatedAt: copy.updatedAt ?? null });
    } else {
      missing.push(chapter);
    }
  }

  // Предзагрузка пропускает главы из очереди (там может быть только переименование) и могла
  // идти по прежнему списку — недостающее берём напрямую, не трогая кэш.
  const missingById = new Map(missing.map((c) => [c.id, c]));
  for (let i = 0; !offline && i < missing.length; i += BATCH) {
    try {
      const rows = await listChaptersContentByIds(bookId, missing.slice(i, i + BATCH).map((c) => c.id));
      for (const row of rows) {
        entries.set(row.id, {
          html: row.content,
          updatedAt: row.updated_at ?? missingById.get(row.id)?.updated_at ?? null,
        });
      }
    } catch { break; }
  }

  const sources: SearchSource[] = [];
  for (const chapter of known) {
    const entry = entries.get(chapter.id);
    if (entry !== undefined) {
      sources.push({
        kind: 'chapter',
        id: chapter.id,
        title: chapter.title,
        html: entry.html,
        updatedAt: entry.updatedAt,
        ...(entry.knownServerContent !== undefined ? { knownServerContent: entry.knownServerContent } : null),
      });
    }
  }
  return { sources, chapters: known, uncheckedChapters: known.length - sources.length };
}

async function draftSources(options: Options, outbox: OutboxItem[], offline: boolean) {
  const { queryClient, bookId, openDraftId } = options;
  const queryKey = QUERY_KEYS.draftScenes(bookId);
  const cached = queryClient.getQueryData<DraftScene[]>(queryKey);
  // То, что на экране, новее ответа сервера.
  const open = cached?.find((d) => d.id === openDraftId);

  let scenes: DraftScene[] | undefined;
  if (!offline) {
    try {
      const rows = await fetchDraftScenesWithOfflineOverlay(bookId);
      scenes = open ? rows.map((d) => (d.id === open.id ? open : d)) : rows;
      queryClient.setQueryData(queryKey, scenes);
    } catch { /* ниже — то, что есть на устройстве */ }
  }
  const unchecked = scenes === undefined && cached === undefined;
  scenes ??= offlineDrafts.overlay(bookId, cached ?? [], outbox);
  const queuedById = new Map<string, OutboxItem>();
  for (const item of outbox) {
    if (item.kind === 'draft_create' || item.kind === 'draft_update') queuedById.set(item.entityId, item);
  }
  return {
    sources: scenes.map((d): SearchSource => {
      const queued = queuedById.get(d.id);
      if (queued?.kind === 'draft_create') {
        return { kind: 'draft', id: d.id, title: d.title, html: d.content, updatedAt: null, knownServerContent: null };
      }
      if (queued?.kind === 'draft_update' && queued.patch.content !== undefined) {
        return {
          kind: 'draft', id: d.id, title: d.title, html: d.content,
          updatedAt: queued.baseUpdatedAt, knownServerContent: queued.baseContent ?? null,
        };
      }
      return { kind: 'draft', id: d.id, title: d.title, html: d.content, updatedAt: d.updated_at };
    }),
    draftsUnchecked: unchecked,
  };
}

export async function loadTimelineSources(
  queryClient: QueryClient,
  bookId: string,
): Promise<{ sources: SearchSource[]; unchecked: boolean; reason: 'offline' | 'error' }> {
  const offline = isNavigatorOffline();
  const queryKey = QUERY_KEYS.timelineEvents(bookId);
  const cached = queryClient.getQueryData<TimelineEvent[]>(queryKey);
  const outbox = await listOutboxItems(bookId);
  let events: TimelineEvent[] | undefined;
  if (!offline) {
    try {
      // Поиск открывают и в самой хронологии: правка, сделанная за время запроса, остаётся.
      events = await readKeepingEdits(
        () => queryClient.getQueryData<TimelineEvent[]>(queryKey),
        () => fetchTimelineEventsWithOfflineOverlay(bookId),
      );
      queryClient.setQueryData(queryKey, events);
    } catch { /* ниже — то, что есть на устройстве */ }
  }
  const unchecked = events === undefined && cached === undefined;
  events ??= offlineTimeline.overlay(bookId, cached ?? [], outbox);
  return {
    sources: events.map((e): SearchSource => ({
      kind: 'timeline',
      id: e.id,
      title: e.title || 'Без названия',
      html: '',
      timelineEvent: e,
    })),
    unchecked,
    reason: offline ? 'offline' : 'error',
  };
}

export async function loadBookCorpus(options: Options): Promise<BookCorpus> {
  await flushBookAutosave(options.bookId);
  const offline = isNavigatorOffline();
  const list = await chapterList(options.queryClient, options.bookId, offline);
  const outbox = await listOutboxItems(options.bookId);
  const chapters = await chapterSources(options, list.chapters, outbox, offline);
  const drafts = await draftSources(options, outbox, offline);
  return {
    sources: [...chapters.sources, ...drafts.sources],
    chapters: chapters.chapters,
    uncheckedChapters: chapters.uncheckedChapters,
    draftsUnchecked: drafts.draftsUnchecked,
    listStale: list.listStale,
    reason: offline ? 'offline' : 'error',
  };
}

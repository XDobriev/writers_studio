// Безопасная замена совпадений по главам, свободным сценам и событиям хронологии (F-16).
// Открытую главу/сцену отдаёт живому редактору (с Ctrl+Z и автосохранением); остальные пишет
// через те же пути, что автосохранение (оптимистичная блокировка, защита чужого текста, офлайн-очередь).
import type { QueryClient } from '@tanstack/react-query';
import type { Node as PmNode } from '@tiptap/pm/model';
import { replaceHitsInDoc, replacePlainHits, type SearchHit } from './bookSearch';
import type { SearchSource } from './bookSearchSources';
import {
  applyOpenEditorReplace,
  flushBookAutosave,
  notifyBookAutosaveQueued,
  notifyBookAutosaveSaved,
} from './bookSearchStore';
import { clearDraft, writeDraft } from './chapterDrafts';
import { countWords, type ChapterMeta } from './chapters';
import { sendChapterPatch, sendDraftPatch } from './chapterSync';
import { listMatchableCharacters, syncBacklinks } from './crossrefs';
import type { DraftScene } from './draftScenes';
import { offlineChapters, offlineDrafts, offlineTimeline } from './offlineEntities';
import { isOfflineNow } from './offlineMutations';
import { getOutboxItem, newClientUuid, putCachedChapterContent, watchOfflineWipe, type TextAuthor } from './offlineStore';
import { invalidateBookStats, invalidateChapterCharacterLinks, QUERY_KEYS } from './queries';
import { updateTimelineEvent, type TimelineEvent, type TimelineEventPatch } from './timeline';
import { isNetworkFailure } from './useOnlineStatus';
import { createVersion } from './versions';

// Неизвестная отметка времени главы (как в useChapterAutosave): заставит sendChapterPatch
// сверить текст на сервере вместо безусловной перезаписи.
const UNKNOWN_BASE = '1970-01-01T00:00:00Z';

interface ReplaceTarget {
  source: SearchSource;
  /** Разобранный ProseMirror-документ для глав и свободных сцен. */
  doc?: PmNode;
  hits: readonly SearchHit[];
}

export interface ReplaceBookOptions {
  bookId: string;
  userId: string | undefined;
  isOfflineSession?: boolean;
  queryClient: QueryClient;
  targets: readonly ReplaceTarget[];
  replacement: string;
}

export interface ReplaceBookResult {
  replacedHits: number;
  chaptersUpdated: number;
  draftsUpdated: number;
  timelineUpdated: number;
  conflicts: number;
  draftConflicts: number;
  rescued: number;
  queuedOffline: number;
  queuedOnline: number;
  failedTitles: string[];
}

const titleOf = (source: SearchSource) => source.title.trim() || 'Без названия';

function upsertDraftSceneCache(queryClient: QueryClient, bookId: string, scene: DraftScene) {
  queryClient.setQueryData<DraftScene[]>(QUERY_KEYS.draftScenes(bookId), (prev) => {
    if (!prev) return prev;
    return prev.some((d) => d.id === scene.id)
      ? prev.map((d) => (d.id === scene.id ? scene : d))
      : [...prev, scene];
  });
}

/**
 * Текст прочитан при открытии окна, а очередь у вкладок общая: набранное после этого в другой
 * вкладке замена не видела, и оно должно уйти в копию, а не пропасть (L-36).
 */
function replaceAuthor(source: SearchSource, onCopy: () => void): TextAuthor {
  return { writer: newClientUuid(), seen: source.html, title: titleOf(source), onCopy };
}

async function queueChapterOffline(
  queryClient: QueryClient,
  bookId: string,
  source: SearchSource,
  nextHtml: string,
  words: number,
  baseUpdatedAt: string,
  baseContent: string | null,
  onCopy: () => void,
) {
  queryClient.setQueryData(QUERY_KEYS.chapterContent(source.id), {
    id: source.id,
    content: nextHtml,
    updatedAt: source.updatedAt ?? null,
  });
  queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(bookId), (prev) =>
    prev?.map((c) => (c.id === source.id ? { ...c, words } : c)),
  );
  writeDraft(source.id, nextHtml, baseUpdatedAt);
  await putCachedChapterContent({
    id: source.id,
    bookId,
    content: nextHtml,
    updatedAt: source.updatedAt ?? null,
    cachedAt: Date.now(),
  });
  await offlineChapters.queueUpdate(bookId, source.id, {
    patch: { content: nextHtml, words },
    baseUpdatedAt,
    baseContent,
  }, replaceAuthor(source, onCopy));
  await notifyBookAutosaveQueued(bookId, 'chapter', source.id, {
    content: nextHtml,
    words,
    baseUpdatedAt,
    baseContent,
  });
}

async function queueDraftOffline(
  queryClient: QueryClient,
  bookId: string,
  source: SearchSource,
  nextHtml: string,
  words: number,
  baseUpdatedAt: string | null,
  baseContent: string | null,
  onCopy: () => void,
) {
  queryClient.setQueryData<DraftScene[]>(QUERY_KEYS.draftScenes(bookId), (prev) =>
    prev?.map((d) => (d.id === source.id ? { ...d, content: nextHtml, words } : d)),
  );
  await offlineDrafts.queueUpdate(bookId, source.id, {
    patch: { content: nextHtml, words },
    baseUpdatedAt,
    baseContent,
  }, replaceAuthor(source, onCopy));
  await notifyBookAutosaveQueued(bookId, 'draft', source.id, {
    content: nextHtml,
    words,
    baseUpdatedAt,
    baseContent,
  });
}

async function queueTimelineOffline(
  queryClient: QueryClient,
  bookId: string,
  event: TimelineEvent,
  patch: TimelineEventPatch,
  seen: { description?: string } | undefined,
) {
  queryClient.setQueryData<TimelineEvent[]>(QUERY_KEYS.timelineEvents(bookId), (prev) =>
    prev?.map((e) => (e.id === event.id ? { ...e, ...patch } : e)),
  );
  await offlineTimeline.queueUpdate(bookId, event.id, { patch, ...(seen ? { seen } : null) });
}

export async function replaceBookMatches({
  bookId,
  userId,
  isOfflineSession,
  queryClient,
  targets,
  replacement,
}: ReplaceBookOptions): Promise<ReplaceBookResult> {
  const wiped = watchOfflineWipe();
  await flushBookAutosave(bookId);
  const result: ReplaceBookResult = {
    replacedHits: 0,
    chaptersUpdated: 0,
    draftsUpdated: 0,
    timelineUpdated: 0,
    conflicts: 0,
    draftConflicts: 0,
    rescued: 0,
    queuedOffline: 0,
    queuedOnline: 0,
    failedTitles: [],
  };
  const savedChapters: { id: string; content: string }[] = [];
  const chapterCopied = () => { result.conflicts += 1; };
  const draftCopied = () => { result.draftConflicts += 1; };

  for (const { source, doc, hits } of targets) {
    if (wiped()) break;
    if (hits.length === 0) continue;

    if (source.kind === 'chapter') {
      if (!doc) continue;
      const effectiveHits = hits.filter((h) => h.match !== replacement);
      if (effectiveHits.length === 0) continue;
      const nextHtml = replaceHitsInDoc(doc, effectiveHits, replacement);
      if (nextHtml === source.html) continue;
      const open = applyOpenEditorReplace('chapter', source.id, nextHtml, source.html);
      if (open === 'applied') {
        result.chaptersUpdated += 1;
        result.replacedHits += effectiveHits.length;
      } else if (open === 'stale') {
        result.failedTitles.push(titleOf(source));
      }
      if (open) continue;
      const words = countWords(nextHtml);
      const baseUpdatedAt = source.updatedAt ?? UNKNOWN_BASE;
      const knownServerContent = source.knownServerContent !== undefined ? source.knownServerContent : source.html;
      const sentContent = source.knownServerContent !== undefined ? source.html : undefined;
      const offlineNow = isOfflineNow({ isOfflineSession });
      // Главу, ждущую `chapter_create`, сервер ещё не видел: снимать на нём нечего.
      const notCreated = !offlineNow
        && (await getOutboxItem(offlineChapters.key(source.id)))?.kind === 'chapter_create';
      // При сети окно обещает, что прежний текст останется в «Версиях»: без снимка главу не меняем,
      // ни напрямую, ни через очередь. Снимок виден на любом тарифе.
      if (!offlineNow && userId && !notCreated) {
        try {
          await createVersion(source.id, userId, source.html, countWords(source.html), 'manual');
        } catch {
          if (wiped()) break;
          result.failedTitles.push(titleOf(source));
          continue;
        }
        void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterVersions(source.id) });
      }
      // Только после снимка: пока он писался, фоновая отправка могла доставить правку из очереди,
      // и замена с прежней базой приняла бы наш же текст за чужой.
      const alreadyQueued = !offlineNow && await offlineChapters.isQueued(source.id);
      if (offlineNow || alreadyQueued) {
        await queueChapterOffline(queryClient, bookId, source, nextHtml, words, baseUpdatedAt, knownServerContent, chapterCopied);
        result.chaptersUpdated += 1;
        result.replacedHits += effectiveHits.length;
        if (offlineNow) result.queuedOffline += 1;
        else result.queuedOnline += 1;
        continue;
      }
      try {
        const sent = await sendChapterPatch({
          id: source.id,
          bookId,
          userId,
          patch: { content: nextHtml, words },
          baseUpdatedAt,
          knownServerContent,
          ...(sentContent !== undefined ? { sentContent } : null),
          chapterTitle: () => titleOf(source),
          isCancelled: wiped,
        });
        if (wiped()) break;
        if (sent.status === 'saved') {
          if (sent.conflict) result.conflicts += 1;
          queryClient.setQueryData(QUERY_KEYS.chapterContent(source.id), {
            id: source.id,
            content: nextHtml,
            updatedAt: sent.meta.updated_at,
          });
          queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(bookId), (prev) =>
            prev?.map((c) => (c.id === source.id
              ? { ...c, words: sent.meta.words, updated_at: sent.meta.updated_at }
              : c)),
          );
          await putCachedChapterContent({
            id: source.id,
            bookId,
            content: nextHtml,
            updatedAt: sent.meta.updated_at,
            cachedAt: Date.now(),
          });
          clearDraft(source.id);
          notifyBookAutosaveSaved(bookId, 'chapter', source.id, {
            content: nextHtml,
            updatedAt: sent.meta.updated_at,
            words: sent.meta.words,
          });
          void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterVersions(source.id) });
          savedChapters.push({ id: source.id, content: nextHtml });
          result.chaptersUpdated += 1;
          result.replacedHits += effectiveHits.length;
        } else if (sent.status === 'gone' && sent.rescued) {
          upsertDraftSceneCache(queryClient, bookId, sent.rescued);
          clearDraft(source.id);
          result.rescued += 1;
        } else {
          result.failedTitles.push(titleOf(source));
        }
      } catch (err) {
        if (wiped()) break;
        const nowOffline = isOfflineNow({ isOfflineSession });
        if (nowOffline || isNetworkFailure(err)) {
          await queueChapterOffline(queryClient, bookId, source, nextHtml, words, baseUpdatedAt, knownServerContent, chapterCopied);
          result.chaptersUpdated += 1;
          result.replacedHits += effectiveHits.length;
          if (nowOffline) result.queuedOffline += 1;
          else result.queuedOnline += 1;
        } else {
          result.failedTitles.push(titleOf(source));
        }
      }
      continue;
    }

    if (source.kind === 'draft') {
      if (!doc) continue;
      const effectiveHits = hits.filter((h) => h.match !== replacement);
      if (effectiveHits.length === 0) continue;
      const nextHtml = replaceHitsInDoc(doc, effectiveHits, replacement);
      if (nextHtml === source.html) continue;
      const open = applyOpenEditorReplace('draft', source.id, nextHtml, source.html);
      if (open === 'applied') {
        result.draftsUpdated += 1;
        result.replacedHits += effectiveHits.length;
      } else if (open === 'stale') {
        result.failedTitles.push(titleOf(source));
      }
      if (open) continue;
      const words = countWords(nextHtml);
      const baseUpdatedAt = source.updatedAt ?? null;
      const knownServerContent = source.knownServerContent !== undefined ? source.knownServerContent : source.html;
      const sentContent = source.knownServerContent !== undefined ? source.html : undefined;
      const offlineNow = isOfflineNow({ isOfflineSession });
      const alreadyQueued = !offlineNow && await offlineDrafts.isQueued(source.id);
      if (offlineNow || alreadyQueued) {
        await queueDraftOffline(queryClient, bookId, source, nextHtml, words, baseUpdatedAt, knownServerContent, draftCopied);
        result.draftsUpdated += 1;
        result.replacedHits += effectiveHits.length;
        if (offlineNow) result.queuedOffline += 1;
        else result.queuedOnline += 1;
        continue;
      }
      try {
        const sent = await sendDraftPatch({
          id: source.id,
          bookId,
          userId,
          patch: { content: nextHtml, words },
          baseUpdatedAt,
          knownServerContent,
          ...(sentContent !== undefined ? { sentContent } : null),
          title: source.title,
          isCancelled: wiped,
        });
        if (wiped()) break;
        if (sent.status === 'saved') {
          if (sent.copy) {
            result.draftConflicts += 1;
            upsertDraftSceneCache(queryClient, bookId, sent.copy);
          }
          queryClient.setQueryData<DraftScene[]>(QUERY_KEYS.draftScenes(bookId), (prev) =>
            prev?.map((d) => (d.id === source.id ? sent.scene : d)),
          );
          notifyBookAutosaveSaved(bookId, 'draft', source.id, {
            content: nextHtml,
            updatedAt: sent.scene.updated_at,
            words: sent.scene.words,
          });
          result.draftsUpdated += 1;
          result.replacedHits += effectiveHits.length;
        } else if (sent.status === 'gone' && sent.rescued) {
          upsertDraftSceneCache(queryClient, bookId, sent.rescued);
          result.rescued += 1;
        } else {
          result.failedTitles.push(titleOf(source));
        }
      } catch (err) {
        if (wiped()) break;
        const nowOffline = isOfflineNow({ isOfflineSession });
        if (nowOffline || isNetworkFailure(err)) {
          await queueDraftOffline(queryClient, bookId, source, nextHtml, words, baseUpdatedAt, knownServerContent, draftCopied);
          result.draftsUpdated += 1;
          result.replacedHits += effectiveHits.length;
          if (nowOffline) result.queuedOffline += 1;
          else result.queuedOnline += 1;
        } else {
          result.failedTitles.push(titleOf(source));
        }
      }
      continue;
    }

    if (source.kind === 'timeline' && source.timelineEvent) {
      const event = source.timelineEvent;
      const titleHits = hits.filter((h) => h.field === 'title' && h.match !== replacement);
      const descHits = hits.filter((h) => h.field === 'description' && h.match !== replacement);
      const patch: TimelineEventPatch = {};
      let seen: { description?: string } | undefined;
      let changedHits = 0;
      if (titleHits.length > 0) {
        const nextTitle = replacePlainHits(event.title, titleHits, replacement);
        if (nextTitle !== event.title) {
          patch.title = nextTitle;
          changedHits += titleHits.length;
        }
      }
      if (descHits.length > 0) {
        const prevDesc = event.description ?? '';
        const nextDesc = replacePlainHits(prevDesc, descHits, replacement);
        if (nextDesc !== prevDesc) {
          patch.description = nextDesc;
          seen = { description: prevDesc };
          changedHits += descHits.length;
        }
      }
      if (Object.keys(patch).length === 0) continue;

      const offlineNow = isOfflineNow({ isOfflineSession });
      const alreadyQueued = !offlineNow && await offlineTimeline.isQueued(event.id);
      if (offlineNow || alreadyQueued) {
        await queueTimelineOffline(queryClient, bookId, event, patch, seen);
        result.timelineUpdated += 1;
        result.replacedHits += changedHits;
        if (offlineNow) result.queuedOffline += 1;
        else result.queuedOnline += 1;
        continue;
      }
      try {
        const updated = await updateTimelineEvent(event.id, patch, seen);
        if (wiped()) break;
        queryClient.setQueryData<TimelineEvent[]>(QUERY_KEYS.timelineEvents(bookId), (prev) =>
          prev?.map((e) => (e.id === event.id ? updated : e)),
        );
        result.timelineUpdated += 1;
        result.replacedHits += changedHits;
      } catch (err) {
        if (wiped()) break;
        const nowOffline = isOfflineNow({ isOfflineSession });
        if (nowOffline || isNetworkFailure(err)) {
          await queueTimelineOffline(queryClient, bookId, event, patch, seen);
          result.timelineUpdated += 1;
          result.replacedHits += changedHits;
          if (nowOffline) result.queuedOffline += 1;
          else result.queuedOnline += 1;
        } else {
          result.failedTitles.push(titleOf(source));
        }
      }
    }
  }

  if (!wiped() && savedChapters.length > 0) {
    void invalidateBookStats(queryClient, bookId);
    void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterTexts(bookId) });
    try {
      const characters = await queryClient.fetchQuery({
        queryKey: QUERY_KEYS.matchableCharacters(bookId),
        queryFn: () => listMatchableCharacters(bookId),
        staleTime: 60_000,
      });
      if (characters.length > 0) {
        for (const ch of savedChapters) {
          if (wiped()) break;
          await syncBacklinks(ch.id, bookId, ch.content, characters).catch(() => {});
        }
        void invalidateChapterCharacterLinks(queryClient, bookId);
      }
    } catch { /* связи обновятся при следующем сохранении */ }
  } else if (!wiped() && result.chaptersUpdated > 0) {
    void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterTexts(bookId) });
  }

  return result;
}

// Безопасная замена совпадений по главам, свободным сценам и событиям хронологии (F-16).
// Открытую главу/сцену отдаёт живому редактору (с Ctrl+Z и автосохранением); остальные пишет
// через те же пути, что автосохранение (оптимистичная блокировка, защита чужого текста, офлайн-очередь).
import type { QueryClient } from '@tanstack/react-query';
import type { Node as PmNode } from '@tiptap/pm/model';
import { replaceHitsInDoc, replacePlainHits, type SearchHit } from './bookSearch';
import type { SearchSource } from './bookSearchSources';
import { applyOpenEditorReplace } from './bookSearchStore';
import { clearDraft, writeDraft } from './chapterDrafts';
import { announceChapterSaved } from './chapterSignal';
import { countWords, type ChapterMeta } from './chapters';
import { sendChapterPatch, sendDraftPatch } from './chapterSync';
import { listMatchableCharacters, syncBacklinks } from './crossrefs';
import type { DraftScene } from './draftScenes';
import { offlineChapters, offlineDrafts, offlineTimeline } from './offlineEntities';
import { isOfflineNow } from './offlineMutations';
import { putCachedChapterContent, watchOfflineWipe } from './offlineStore';
import { invalidateBookStats, invalidateChapterCharacterLinks, QUERY_KEYS } from './queries';
import { updateTimelineEvent, type TimelineEvent, type TimelineEventPatch } from './timeline';
import { isNetworkFailure } from './useOnlineStatus';
import { createVersion } from './versions';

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
  queuedOffline: number;
  failedTitles: string[];
}

const titleOf = (source: SearchSource) => source.title.trim() || 'Без названия';

async function queueChapterOffline(
  queryClient: QueryClient,
  bookId: string,
  source: SearchSource,
  nextHtml: string,
  words: number,
) {
  const baseUpdatedAt = source.updatedAt ?? null;
  queryClient.setQueryData(QUERY_KEYS.chapterContent(source.id), {
    id: source.id,
    content: nextHtml,
    updatedAt: baseUpdatedAt ?? undefined,
  });
  queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(bookId), (prev) =>
    prev?.map((c) => (c.id === source.id ? { ...c, words } : c)),
  );
  writeDraft(source.id, nextHtml, baseUpdatedAt);
  await putCachedChapterContent({
    id: source.id,
    bookId,
    content: nextHtml,
    updatedAt: baseUpdatedAt ?? new Date().toISOString(),
    cachedAt: Date.now(),
  });
  await offlineChapters.queueUpdate(bookId, source.id, {
    patch: { content: nextHtml, words },
    baseUpdatedAt,
    baseContent: source.html,
  });
}

async function queueDraftOffline(
  queryClient: QueryClient,
  bookId: string,
  source: SearchSource,
  nextHtml: string,
  words: number,
) {
  const baseUpdatedAt = source.updatedAt ?? null;
  queryClient.setQueryData<DraftScene[]>(QUERY_KEYS.draftScenes(bookId), (prev) =>
    prev?.map((d) => (d.id === source.id ? { ...d, content: nextHtml, words } : d)),
  );
  await offlineDrafts.queueUpdate(bookId, source.id, {
    patch: { content: nextHtml, words },
    baseUpdatedAt,
    baseContent: source.html,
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
  const result: ReplaceBookResult = {
    replacedHits: 0,
    chaptersUpdated: 0,
    draftsUpdated: 0,
    timelineUpdated: 0,
    conflicts: 0,
    draftConflicts: 0,
    queuedOffline: 0,
    failedTitles: [],
  };
  const savedChapters: { id: string; content: string }[] = [];

  for (const { source, doc, hits } of targets) {
    if (wiped()) break;
    if (hits.length === 0) continue;

    if (source.kind === 'chapter') {
      if (!doc) continue;
      const nextHtml = replaceHitsInDoc(doc, hits, replacement);
      if (nextHtml === source.html) continue;
      if (applyOpenEditorReplace('chapter', source.id, nextHtml)) {
        result.chaptersUpdated += 1;
        result.replacedHits += hits.length;
        continue;
      }
      const words = countWords(nextHtml);
      const offline = isOfflineNow({ isOfflineSession }) || await offlineChapters.isQueued(source.id);
      if (offline) {
        await queueChapterOffline(queryClient, bookId, source, nextHtml, words);
        result.chaptersUpdated += 1;
        result.replacedHits += hits.length;
        result.queuedOffline += 1;
        continue;
      }
      try {
        // Автоснимок до замены: виден на любом тарифе, позволяет откатить главу из «Версий».
        if (userId) {
          await createVersion(source.id, userId, source.html, countWords(source.html), 'manual').catch(() => {});
        }
        const sent = await sendChapterPatch({
          id: source.id,
          bookId,
          userId,
          patch: { content: nextHtml, words },
          baseUpdatedAt: source.updatedAt ?? null,
          knownServerContent: source.html,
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
          announceChapterSaved(source.id);
          void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterVersions(source.id) });
          savedChapters.push({ id: source.id, content: nextHtml });
          result.chaptersUpdated += 1;
          result.replacedHits += hits.length;
        } else {
          result.failedTitles.push(titleOf(source));
        }
      } catch (err) {
        if (wiped()) break;
        if (isOfflineNow({ isOfflineSession }) || isNetworkFailure(err)) {
          await queueChapterOffline(queryClient, bookId, source, nextHtml, words);
          result.chaptersUpdated += 1;
          result.replacedHits += hits.length;
          result.queuedOffline += 1;
        } else {
          result.failedTitles.push(titleOf(source));
        }
      }
      continue;
    }

    if (source.kind === 'draft') {
      if (!doc) continue;
      const nextHtml = replaceHitsInDoc(doc, hits, replacement);
      if (nextHtml === source.html) continue;
      if (applyOpenEditorReplace('draft', source.id, nextHtml)) {
        result.draftsUpdated += 1;
        result.replacedHits += hits.length;
        continue;
      }
      const words = countWords(nextHtml);
      const offline = isOfflineNow({ isOfflineSession }) || await offlineDrafts.isQueued(source.id);
      if (offline) {
        await queueDraftOffline(queryClient, bookId, source, nextHtml, words);
        result.draftsUpdated += 1;
        result.replacedHits += hits.length;
        result.queuedOffline += 1;
        continue;
      }
      try {
        const sent = await sendDraftPatch({
          id: source.id,
          bookId,
          userId,
          patch: { content: nextHtml, words },
          baseUpdatedAt: source.updatedAt ?? null,
          knownServerContent: source.html,
          title: source.title,
          isCancelled: wiped,
        });
        if (wiped()) break;
        if (sent.status === 'saved') {
          if (sent.copy) result.draftConflicts += 1;
          queryClient.setQueryData<DraftScene[]>(QUERY_KEYS.draftScenes(bookId), (prev) =>
            prev?.map((d) => (d.id === source.id ? sent.scene : d)),
          );
          result.draftsUpdated += 1;
          result.replacedHits += hits.length;
        } else {
          result.failedTitles.push(titleOf(source));
        }
      } catch (err) {
        if (wiped()) break;
        if (isOfflineNow({ isOfflineSession }) || isNetworkFailure(err)) {
          await queueDraftOffline(queryClient, bookId, source, nextHtml, words);
          result.draftsUpdated += 1;
          result.replacedHits += hits.length;
          result.queuedOffline += 1;
        } else {
          result.failedTitles.push(titleOf(source));
        }
      }
      continue;
    }

    if (source.kind === 'timeline' && source.timelineEvent) {
      const event = source.timelineEvent;
      const titleHits = hits.filter((h) => h.field === 'title');
      const descHits = hits.filter((h) => h.field === 'description');
      const patch: TimelineEventPatch = {};
      let seen: { description?: string } | undefined;
      if (titleHits.length > 0) {
        const nextTitle = replacePlainHits(event.title, titleHits, replacement);
        if (nextTitle !== event.title) patch.title = nextTitle;
      }
      if (descHits.length > 0) {
        const prevDesc = event.description ?? '';
        const nextDesc = replacePlainHits(prevDesc, descHits, replacement);
        if (nextDesc !== prevDesc) {
          patch.description = nextDesc;
          seen = { description: prevDesc };
        }
      }
      if (Object.keys(patch).length === 0) continue;

      const offline = isOfflineNow({ isOfflineSession }) || await offlineTimeline.isQueued(event.id);
      if (offline) {
        await queueTimelineOffline(queryClient, bookId, event, patch, seen);
        result.timelineUpdated += 1;
        result.replacedHits += hits.length;
        result.queuedOffline += 1;
        continue;
      }
      try {
        const updated = await updateTimelineEvent(event.id, patch, seen);
        if (wiped()) break;
        queryClient.setQueryData<TimelineEvent[]>(QUERY_KEYS.timelineEvents(bookId), (prev) =>
          prev?.map((e) => (e.id === event.id ? updated : e)),
        );
        result.timelineUpdated += 1;
        result.replacedHits += hits.length;
      } catch (err) {
        if (wiped()) break;
        if (isOfflineNow({ isOfflineSession }) || isNetworkFailure(err)) {
          await queueTimelineOffline(queryClient, bookId, event, patch, seen);
          result.timelineUpdated += 1;
          result.replacedHits += hits.length;
          result.queuedOffline += 1;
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

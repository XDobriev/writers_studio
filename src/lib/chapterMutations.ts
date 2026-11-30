import type { QueryClient } from '@tanstack/react-query';
import { QUERY_KEYS } from './queries';
import type { Chapter, ChapterMeta } from './chapters';
import { relationshipEventsKey } from './useRelationshipHistory';

export const lastChapterStorageKey = (bookId: string) => `lastChapter_${bookId}`;

export function clearStoredLastChapterIfMatches(bookId: string, chapterId: string): void {
  try {
    const key = lastChapterStorageKey(bookId);
    if (localStorage.getItem(key) === chapterId) {
      localStorage.removeItem(key);
    }
  } catch {
    // localStorage может быть недоступен в ограниченной среде
  }
}

export function createChapterWithCache(
  queryClient: QueryClient,
  bookId: string,
  created: Chapter,
): void {
  const { content: _, ...createdMeta } = created;
  queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(bookId), (prev) => [
    ...(prev ?? []),
    createdMeta,
  ]);
}

export function removeChapterFromCache(
  queryClient: QueryClient,
  bookId: string,
  chapterId: string,
): void {
  queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(bookId), (prev) =>
    prev ? prev.filter((c) => c.id !== chapterId) : prev,
  );
  queryClient.removeQueries({ queryKey: QUERY_KEYS.chapterContent(chapterId) });
  queryClient.removeQueries({ queryKey: QUERY_KEYS.chapterVersions(chapterId) });
  queryClient.removeQueries({ queryKey: QUERY_KEYS.chapterMembers(chapterId) });
}

// В БД удаление главы обнуляет chapter_id у событий и заметок, каскадом удаляет
// связи с персонажами и пересчитывает слова книги и writing_snapshots —
// освежаем всё это в кэше только после подтверждённого удаления.
export function invalidateAfterChapterDelete(
  queryClient: QueryClient,
  bookId: string,
): void {
  for (const key of [
    QUERY_KEYS.timelineEvents(bookId),
    QUERY_KEYS.notes(bookId),
    QUERY_KEYS.chapterPovMap(bookId),
    QUERY_KEYS.book(bookId),
    ['books'],
    QUERY_KEYS.writingSnapshots(bookId),
    QUERY_KEYS.chapterCharactersAll(),
    relationshipEventsKey(bookId),
  ]) {
    void queryClient.invalidateQueries({ queryKey: key });
  }
}

export function invalidateChaptersCache(queryClient: QueryClient, bookId: string): void {
  void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapters(bookId) });
}

export function updateChaptersTitlesWithCache(
  queryClient: QueryClient,
  bookId: string,
  updates: Array<{ id: string; title: string }>,
): void {
  if (updates.length === 0) return;
  const titleMap = new Map(updates.map((u) => [u.id, u.title]));
  queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(bookId), (prev) =>
    prev ? prev.map((c) => (titleMap.has(c.id) ? { ...c, title: titleMap.get(c.id)! } : c)) : prev,
  );
}

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { loadChapterTextEntries } from './crossrefs';
import { locationChapters, type ChapterRef } from './locationMentions';
import type { Location } from './locations';
import { QUERY_KEYS } from './queries';

/**
 * В каких главах упоминается каждое место карты. Считается в браузере по текстам глав, ничего не пишет
 * в базу. Ключ внутри `chapterTexts(bookId)`: те же правки глав его сбрасывают, а в IndexedDB он не сохраняется.
 */
export function useLocationChapters(bookId: string | undefined, locations: Pick<Location, 'id' | 'name'>[]) {
  const query = useQuery({
    queryKey: [...QUERY_KEYS.chapterTexts(bookId ?? ''), 'entries'],
    queryFn: () => loadChapterTextEntries(bookId!),
    enabled: !!bookId && locations.length > 0,
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const byLocation = useMemo<Map<string, ChapterRef[]>>(
    () => locationChapters(query.data ?? [], locations),
    [query.data, locations],
  );
  return { byLocation, isPending: query.isPending && locations.length > 0 };
}

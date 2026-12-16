import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { loadChapterTextEntries } from './crossrefs';
import { locationChapters, type ChapterRef } from './locationMentions';
import type { Location } from './locations';
import { QUERY_KEYS } from './queries';

/**
 * Тексты глав с названиями. Сохранение главы этот ключ не сбрасывает, поэтому при каждом открытии
 * тексты перечитываются (прежние видны, пока идёт запрос). В IndexedDB ключ `chapterTexts(bookId)` не сохраняется.
 */
export function useChapterTextEntries(bookId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: [...QUERY_KEYS.chapterTexts(bookId ?? ''), 'entries'],
    queryFn: () => loadChapterTextEntries(bookId!),
    enabled: !!bookId && enabled,
    staleTime: 5 * 60_000,
    refetchOnMount: 'always',
    gcTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

/** В каких главах упоминается каждое место карты. Считается в браузере по текстам глав, ничего не пишет в базу. */
export function useLocationChapters(bookId: string | undefined, locations: Pick<Location, 'id' | 'name'>[]) {
  const query = useChapterTextEntries(bookId, locations.length > 0);
  const byLocation = useMemo<Map<string, ChapterRef[]>>(
    () => locationChapters(query.data ?? [], locations),
    [query.data, locations],
  );
  return { byLocation, isPending: query.isPending && locations.length > 0 };
}

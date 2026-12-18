import { useEffect, useMemo, useState } from 'react';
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

const RENAME_SETTLE_MS = 600;

/**
 * Название места набирают по буквам, а пересчёт идёт по текстам всех глав: переименование ждёт
 * паузы в наборе, новый состав мест — нет.
 */
function useSettledPlaces<T extends { id: string }>(places: T[]): T[] {
  const [settled, setSettled] = useState(places);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(places), RENAME_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [places]);
  const sameSet = settled.length === places.length && settled.every((p, i) => p.id === places[i].id);
  return sameSet ? settled : places;
}

/** В каких главах упоминается каждое место карты. Считается в браузере по текстам глав, ничего не пишет в базу. */
export function useLocationChapters(bookId: string | undefined, locations: Pick<Location, 'id' | 'name'>[]) {
  const query = useChapterTextEntries(bookId, locations.length > 0);
  const places = useSettledPlaces(locations);
  const byLocation = useMemo<Map<string, ChapterRef[]>>(
    () => locationChapters(query.data ?? [], places),
    [query.data, places],
  );
  return { byLocation, isPending: query.isPending && locations.length > 0 };
}

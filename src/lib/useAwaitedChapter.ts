import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ChapterMeta } from './chapters';
import { QUERY_KEYS, useCheckedOnOpen } from './queries';
import { isNavigatorOffline } from './useOnlineStatus';

/**
 * Список глав сверен с сервером после открытия — или сверить не выходит. Одна попытка React Query
 * уже включает повторы supabase-js; ждать остальные (до полуминуты) с пустым листом незачем.
 */
export function useChaptersChecked(
  query: Parameters<typeof useCheckedOnOpen>[0] & { failureCount: number },
  bookId: string | undefined,
): boolean {
  const checked = useCheckedOnOpen(query, bookId);
  return checked || query.failureCount > 0;
}

/**
 * `true` — главы `wantedId` в списке нет, но списку ещё нельзя верить: кэш не сверен с сервером
 * или не наложена очередь outbox. Подменять главу другой рано (T-39). Один раз на главу
 * просит свежий список: свежий по возрасту кэш сам бы не перечитался.
 */
export function useAwaitedChapter({ bookId, wantedId, chapters, checked, outboxRestored, isOfflineSession }: {
  bookId: string | undefined;
  wantedId: string | null;
  chapters: ChapterMeta[] | undefined;
  /** См. `useChaptersChecked`. */
  checked: boolean;
  outboxRestored: boolean;
  isOfflineSession: boolean;
}): boolean {
  const queryClient = useQueryClient();
  const offline = isOfflineSession || isNavigatorOffline();
  const verified = checked || offline;
  const awaited = !!wantedId && !!chapters && !chapters.some((c) => c.id === wantedId)
    && (!verified || !outboxRestored);
  const askedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!awaited || verified || !bookId) return;
    const key = `${bookId}:${wantedId}`;
    if (askedRef.current === key) return;
    askedRef.current = key;
    void queryClient.refetchQueries({ queryKey: QUERY_KEYS.chapters(bookId) });
  }, [awaited, verified, bookId, wantedId, queryClient]);
  return awaited;
}

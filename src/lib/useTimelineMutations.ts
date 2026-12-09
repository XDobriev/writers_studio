import { useCallback, useMemo, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { DEFAULT_EVENT_TITLE, type TimelineEvent, type TimelineEventPatch } from './timeline';
import { newClientUuid } from './offlineStore';
import { timelineMutations } from './offlineAdapters';
import type { MutationEnv } from './offlineMutations';
import type { SeenText } from './longText';

interface UseTimelineMutationsOptions {
  bookId: string | undefined;
  userId: string | undefined;
  isOfflineSession?: boolean;
  setError: (msg: string) => void;
}

const message = (e: unknown) => (e instanceof Error ? e.message : 'Неизвестная ошибка');

/**
 * Мутации событий хронологии. Правило «сеть или outbox», оптимистичный кэш и merge ответа —
 * в offlineMutations; здесь только намерения страницы (создать, править, удалить, переставить).
 */
export function useTimelineMutations({ bookId, userId, isOfflineSession = false, setError }: UseTimelineMutationsOptions) {
  const queryClient = useQueryClient();
  const deletedIdsRef = useRef(new Set<string>());
  const env = useMemo<MutationEnv | null>(
    () => (bookId ? { queryClient, bookId, isOfflineSession } : null),
    [queryClient, bookId, isOfflineSession],
  );

  /** Ошибки (в том числе plan_limit) пробрасываются: страница решает, что показать. */
  const createEvent = useCallback(async (position: number): Promise<TimelineEvent | null> => {
    if (!env || !userId) return null;
    const { row } = await timelineMutations.create(env, {
      userId,
      payload: {
        id: newClientUuid(),
        era: '',
        title: DEFAULT_EVENT_TITLE,
        description: '',
        type: 'plot',
        chapter_id: null,
        position,
      },
    });
    return row;
  }, [env, userId]);

  const updateEvent = useCallback(async (id: string, patch: TimelineEventPatch, seen?: SeenText): Promise<void> => {
    if (!env || deletedIdsRef.current.has(id)) return;
    try {
      await timelineMutations.update(env, id, patch, { seen });
    } catch (e) {
      // Набранное не откатываем: карточка вернёт патч в очередь и повторит запись.
      setError(message(e));
      throw e;
    }
  }, [env, setError]);

  /** Бросает при настоящей ошибке; id тогда снова считается живым. */
  const removeEvent = useCallback(async (id: string): Promise<void> => {
    if (!env) return;
    deletedIdsRef.current.add(id);
    try {
      await timelineMutations.remove(env, id);
    } catch (e) {
      deletedIdsRef.current.delete(id);
      throw e;
    }
  }, [env]);

  const reorderEvents = useCallback(async (next: TimelineEvent[], prev: TimelineEvent[]): Promise<void> => {
    if (!env) return;
    try {
      await timelineMutations.reorder(env, next, prev);
    } catch (e) {
      setError(message(e));
    }
  }, [env, setError]);

  return { createEvent, updateEvent, removeEvent, reorderEvents };
}

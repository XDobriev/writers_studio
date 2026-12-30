import { useCallback, useRef } from 'react';
import type { TimelineEvent, TimelineEventPatch } from './timeline';
import { newClientUuid } from './offlineStore';
import { timelineMutations } from './offlineAdapters';
import { useMutationEnv } from './useMutationEnv';
import { toUserMessage } from './errors';
import type { SeenText } from './longText';

interface UseTimelineMutationsOptions {
  bookId: string | undefined;
  userId: string | undefined;
  setError: (msg: string, source: string) => void;
  /**
   * Снять сообщение о сбое, когда запись прошла: правки повторяются сами, автор об этом не узнал бы.
   * Только о том же действии: фоновая запись одного события не прячет «не удалось удалить» другое.
   */
  clearFailure: (...sources: string[]) => void;
}

/** Чей это сбой: по источнику удачная запись узнаёт своё сообщение. */
export const TIMELINE_FAILURE = {
  create: 'event-create',
  order: 'event-order',
  edit: (id: string) => `event-edit:${id}`,
  remove: (id: string) => `event-remove:${id}`,
};

/**
 * Мутации событий хронологии. Правило «сеть или outbox», оптимистичный кэш и merge ответа —
 * в offlineMutations; здесь только намерения страницы (создать, править, удалить, переставить).
 */
export function useTimelineMutations({ bookId, userId, setError, clearFailure }: UseTimelineMutationsOptions) {
  const deletedIdsRef = useRef(new Set<string>());
  const env = useMutationEnv(bookId);

  /** Ошибки (в том числе plan_limit) пробрасываются: страница решает, что показать. */
  const createEvent = useCallback(async (position: number): Promise<TimelineEvent | null> => {
    if (!env || !userId) return null;
    const { row } = await timelineMutations.create(env, {
      userId,
      payload: {
        id: newClientUuid(),
        era: '',
        title: '',
        description: '',
        type: 'plot',
        chapter_id: null,
        position,
      },
    });
    clearFailure(TIMELINE_FAILURE.create);
    return row;
  }, [env, userId, clearFailure]);

  const updateEvent = useCallback(async (id: string, patch: TimelineEventPatch, seen?: SeenText): Promise<void> => {
    if (!env || deletedIdsRef.current.has(id)) return;
    try {
      await timelineMutations.update(env, id, patch, { seen });
      clearFailure(TIMELINE_FAILURE.edit(id));
    } catch (e) {
      // Набранное не откатываем: карточка вернёт патч в очередь и повторит запись.
      setError(toUserMessage(e), TIMELINE_FAILURE.edit(id));
      throw e;
    }
  }, [env, setError, clearFailure]);

  /** Бросает при настоящей ошибке (сообщение ставит страница); id тогда снова считается живым. */
  const removeEvent = useCallback(async (id: string): Promise<void> => {
    if (!env) return;
    deletedIdsRef.current.add(id);
    try {
      await timelineMutations.remove(env, id);
      clearFailure(TIMELINE_FAILURE.remove(id), TIMELINE_FAILURE.edit(id));
    } catch (e) {
      deletedIdsRef.current.delete(id);
      throw e;
    }
  }, [env, clearFailure]);

  const reorderEvents = useCallback(async (next: TimelineEvent[], prev: TimelineEvent[]): Promise<void> => {
    if (!env) return;
    try {
      await timelineMutations.reorder(env, next, prev);
      clearFailure(TIMELINE_FAILURE.order);
    } catch (e) {
      setError(toUserMessage(e), TIMELINE_FAILURE.order);
    }
  }, [env, setError, clearFailure]);

  return { createEvent, updateEvent, removeEvent, reorderEvents };
}

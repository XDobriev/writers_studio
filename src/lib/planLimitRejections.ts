// Создания из outbox, которые сервер отклонил лимитом Free. Запись остаётся в очереди (после
// Pro она уйдёт сама), а автору надо сказать причину. В памяти хватает: после перезагрузки
// очередь отправляется заново и отметка появляется снова.
import { useEffect, useReducer } from 'react';
import { OFFLINE_OUTBOX_EVENT, hasOutboxItemSync, type OutboxItem } from './offlineStore';
import { isPlanLimitError } from './profiles';

export type RejectedCreate = Extract<OutboxItem, { kind: 'character_create' | 'timeline_create' }>;

// Свой, а не OFFLINE_OUTBOX_EVENT: тот запускает отправку, и отказ зациклился бы.
const EVENT = 'as-plan-limit-rejection';
const rejected = new Map<string, RejectedCreate>();

/** Итог каждой попытки отправки: отметка живёт, только пока последний отказ — по лимиту. */
export function trackPlanLimit(item: OutboxItem, err?: unknown): void {
  if ((item.kind === 'character_create' || item.kind === 'timeline_create') && isPlanLimitError(err)) {
    rejected.set(item.id, item);
  } else if (!rejected.delete(item.id)) {
    return;
  }
  window.dispatchEvent(new CustomEvent(EVENT));
}

/** Отклонённые записи, которые всё ещё в очереди (удалённая и отправленная выпадают сами). */
export function usePlanLimitRejections(bookId?: string): RejectedCreate[] {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    window.addEventListener(EVENT, rerender);
    window.addEventListener(OFFLINE_OUTBOX_EVENT, rerender);
    return () => {
      window.removeEventListener(EVENT, rerender);
      window.removeEventListener(OFFLINE_OUTBOX_EVENT, rerender);
    };
  }, []);
  return [...rejected.values()].filter((it) => hasOutboxItemSync(it.id) && (!bookId || it.bookId === bookId));
}

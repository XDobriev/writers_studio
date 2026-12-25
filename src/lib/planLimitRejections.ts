// Создания из outbox, которые сервер отклонил лимитом Free. Запись остаётся в очереди (после
// Pro она уйдёт сама), а автору надо сказать причину. В памяти хватает: после перезагрузки
// очередь отправляется заново и отметка появляется снова.
import { useEffect, useReducer, useState } from 'react';
import { OFFLINE_OUTBOX_EVENT, hasOutboxItemSync, listOutboxItems, type OutboxItem } from './offlineStore';
import { isPlanLimitError } from './profiles';

export type RejectedCreate = Extract<OutboxItem, { kind: 'character_create' | 'timeline_create' | 'article_create' }>;

const isLimited = (item: OutboxItem): item is RejectedCreate =>
  item.kind === 'character_create' || item.kind === 'timeline_create' || item.kind === 'article_create';

// Свой, а не OFFLINE_OUTBOX_EVENT: тот запускает отправку, и отказ зациклился бы.
const EVENT = 'as-plan-limit-rejection';
const rejected = new Map<string, RejectedCreate>();

/**
 * Итог каждой попытки отправки: отметка живёт, только пока последний отказ — по лимиту.
 * Возвращает true, когда отметка появилась впервые.
 */
export function trackPlanLimit(item: OutboxItem, err?: unknown): boolean {
  let added = false;
  if (isLimited(item) && isPlanLimitError(err)) {
    added = !rejected.has(item.id);
    rejected.set(item.id, item);
  } else if (!rejected.delete(item.id)) {
    return false;
  }
  window.dispatchEvent(new CustomEvent(EVENT));
  return added;
}

// Другая вкладка меняет очередь молча: при возврате на эту перечитываем её.
async function forgetGone(): Promise<void> {
  if (!rejected.size) return;
  const queued = new Set((await listOutboxItems()).map((it) => it.id));
  const gone = [...rejected.keys()].filter((id) => !queued.has(id));
  if (!gone.length) return;
  for (const id of gone) rejected.delete(id);
  window.dispatchEvent(new CustomEvent(EVENT));
  window.dispatchEvent(new CustomEvent(OFFLINE_OUTBOX_EVENT));
}

/** Эту запись сервер не примет, пока действует лимит: ждать её отправки бесполезно. */
export const isPlanLimitRejected = (item: OutboxItem): boolean => rejected.has(item.id);

/** Отклонённые записи, которые всё ещё в очереди (удалённая и отправленная выпадают сами). */
export function usePlanLimitRejections(bookId?: string): RejectedCreate[] {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const recheck = () => { void forgetGone(); };
    window.addEventListener(EVENT, rerender);
    window.addEventListener(OFFLINE_OUTBOX_EVENT, rerender);
    window.addEventListener('focus', recheck);
    return () => {
      window.removeEventListener(EVENT, rerender);
      window.removeEventListener(OFFLINE_OUTBOX_EVENT, rerender);
      window.removeEventListener('focus', recheck);
    };
  }, []);
  return [...rejected.values()].filter((it) => hasOutboxItemSync(it.id) && (!bookId || it.bookId === bookId));
}

/**
 * Сколько правок действительно ждёт отправки. Считается по одному снимку очереди: разность
 * двух счётчиков, обновляющихся в разное время, мигала «Синхронизацией» после удаления.
 */
export function useSendingCount(bookId?: string, skip?: (item: OutboxItem) => boolean): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let alive = true;
    let reqId = 0;
    const refresh = () => {
      const id = ++reqId;
      void listOutboxItems(bookId).then((items) => {
        if (alive && id === reqId) setCount(items.filter((it) => !rejected.has(it.id) && !skip?.(it)).length);
      });
    };
    refresh();
    window.addEventListener(EVENT, refresh);
    window.addEventListener(OFFLINE_OUTBOX_EVENT, refresh);
    return () => {
      alive = false;
      window.removeEventListener(EVENT, refresh);
      window.removeEventListener(OFFLINE_OUTBOX_EVENT, refresh);
    };
  }, [bookId, skip]);
  return count;
}

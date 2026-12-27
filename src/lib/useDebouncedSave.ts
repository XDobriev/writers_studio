import { useCallback, useEffect, useRef } from 'react';
import {
  forgetKeptEdit, keepEditForNextLaunch, registerOfflineClearHook, registerUnsavedProbe, upsertOutboxItem, type KeptEdit,
} from './offlineStore';
import { mergeSeen, type SeenText } from './longText';

const RETRY_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 30_000];

/** `seen` — что длинные поля показывали до первой несохранённой правки (foreignText.ts). */
type Entry<P> = { patch: P; seen?: SeenText };

/** Куда переедет незаписанная правка, если страница уйдёт раньше ответа сервера. */
export type KeepAs = { kind: Exclude<KeptEdit['kind'], 'draft_update'>; bookId: string };

/** Когда поле записи правили в последний раз — в любом экземпляре хука этой вкладки. */
const lastEdits = new Map<string, number>();
let editSeq = 0;

/** Более поздняя правка поверх более ранней. */
function layer<P>(older: Entry<P> | undefined, newer: Entry<P> | undefined): Entry<P> {
  return { patch: { ...older?.patch, ...newer?.patch } as P, seen: mergeSeen(older?.seen, newer?.seen) };
}

// Отложенное сохранение сущностей (персонажи, локации, связи, события, замысел).
// Очередь по id: смена сущности не выбрасывает незаписанный патч предыдущей.
// Один запрос в полёте: ответы не приходят «не по порядку».
// Ошибка — патч возвращается в очередь, повтор с нарастающей паузой.
// Ушли в другой раздел, а сервер отказал: повторять здесь некому, правка уходит в outbox.
// Уход со страницы: незаписанное синхронно откладывается в localStorage (`keepAs`), потому что
// асинхронные шаги записи уходящая страница уже не выполнит (L-35).
// pendingPatchRef/targetIdRef — патч и id последней правки, для keepalive (Plan).
export function useDebouncedSave<P extends object>(
  onFlush: (id: string, patch: P, seen?: SeenText) => Promise<void>,
  delay = 700,
  keepAs?: (id: string) => KeepAs | null,
) {
  const onFlushRef = useRef(onFlush);
  onFlushRef.current = onFlush;
  const keepAsRef = useRef(keepAs);
  keepAsRef.current = keepAs;

  const inFlightRef = useRef<[string, Entry<P>] | null>(null);
  const keptRef = useRef(new Map<string, KeepAs['kind']>());
  const queueRef = useRef(new Map<string, Entry<P>>());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loopRef = useRef<Promise<void> | null>(null);
  const failuresRef = useRef(0);
  // Растёт при сбросе всей очереди: запрос, упавший после сброса, свой патч не возвращает.
  const generationRef = useRef(0);
  const mountedRef = useRef(true);
  const leftAtRef = useRef(0);
  const pendingPatchRef = useRef<P | null>(null);
  const targetIdRef = useRef<string | null>(null);

  const syncMirror = useCallback(() => {
    const id = targetIdRef.current;
    pendingPatchRef.current = id ? queueRef.current.get(id)?.patch ?? null : null;
  }, []);

  /** Кладёт в очередь более позднюю правку поверх более ранней. */
  const put = useCallback((id: string, older: Entry<P> | undefined, newer: Entry<P> | undefined) => {
    queueRef.current.set(id, layer(older, newer));
  }, []);

  const forget = useCallback((id: string) => {
    const kind = keptRef.current.get(id);
    if (!kind) return;
    keptRef.current.delete(id);
    forgetKeptEdit(kind, id);
  }, []);

  /** Синхронно, пока страница ещё жива: и то, что в полёте, и то, что ждёт своей очереди. */
  const keepForNextLaunch = useCallback(() => {
    const unsaved = new Map<string, Entry<P>>(inFlightRef.current ? [inFlightRef.current] : []);
    for (const [id, entry] of queueRef.current) unsaved.set(id, layer(unsaved.get(id), entry));
    for (const [id, entry] of unsaved) {
      const target = keepAsRef.current?.(id);
      if (!target) continue;
      const name = target.kind.slice(0, -'_update'.length);
      keepEditForNextLaunch({
        ...target, id: `${name}:${id}`, entityId: id, patch: entry.patch, seen: entry.seen, queuedAt: Date.now(),
      } as KeptEdit);
      keptRef.current.set(id, target.kind);
    }
  }, []);

  /** Раздел закрыт, отправка упала: дальше правку повторяет фоновая отправка очереди. */
  const handOver = useCallback(async () => {
    for (const [id, { patch, seen }] of [...queueRef.current]) {
      const target = keepAsRef.current?.(id);
      if (!target) continue;
      queueRef.current.delete(id);
      const name = target.kind.slice(0, -'_update'.length);
      // Вернулся и поправил то же поле заново, пока старая запись ждала отказа: новее та правка.
      const rest = Object.fromEntries(Object.entries(patch)
        .filter(([field]) => (lastEdits.get(`${id}:${field}`) ?? 0) <= leftAtRef.current));
      if (Object.keys(rest).length > 0) {
        await upsertOutboxItem({
          ...target, id: `${name}:${id}`, entityId: id, patch: rest, seen, queuedAt: Date.now(),
        } as KeptEdit);
      }
      forget(id);
    }
  }, [forget]);

  const drain = useCallback(async () => {
    while (queueRef.current.size > 0) {
      const [id, entry] = queueRef.current.entries().next().value as [string, Entry<P>];
      queueRef.current.delete(id);
      syncMirror();
      const generation = generationRef.current;
      inFlightRef.current = [id, entry];
      try {
        await (entry.seen ? onFlushRef.current(id, entry.patch, entry.seen) : onFlushRef.current(id, entry.patch));
      } catch (e) {
        if (generation !== generationRef.current) return;
        put(id, entry, queueRef.current.get(id));
        syncMirror();
        throw e;
      } finally {
        inFlightRef.current = null;
      }
      if (!queueRef.current.has(id)) forget(id);
    }
  }, [put, syncMirror, forget]);

  const flush = useCallback(async (): Promise<void> => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    // while: другой ожидавший flush мог уже запустить следующую отправку.
    while (loopRef.current) await loopRef.current.catch(() => {});
    if (queueRef.current.size === 0) return;
    const loop = drain();
    loopRef.current = loop;
    try {
      await loop;
      failuresRef.current = 0;
    } catch {
      failuresRef.current += 1;
      if (!mountedRef.current) { await handOver(); return; }
      const wait = RETRY_DELAYS_MS[Math.min(failuresRef.current - 1, RETRY_DELAYS_MS.length - 1)];
      if (!timerRef.current) timerRef.current = setTimeout(() => { void flush(); }, wait);
    } finally {
      if (loopRef.current === loop) loopRef.current = null;
    }
  }, [drain, handOver]);

  const scheduleSave = useCallback((id: string, patch: P, seen?: SeenText) => {
    // Смена сущности: незаписанный патч прежней отправляется сразу, а не ждёт таймер.
    const switched = targetIdRef.current !== null && targetIdRef.current !== id && queueRef.current.has(targetIdRef.current);
    targetIdRef.current = id;
    put(id, queueRef.current.get(id), { patch, seen });
    editSeq += 1;
    for (const field of Object.keys(patch)) lastEdits.set(`${id}:${field}`, editSeq);
    syncMirror();
    if (timerRef.current) clearTimeout(timerRef.current);
    const wait = failuresRef.current > 0
      ? RETRY_DELAYS_MS[Math.min(failuresRef.current - 1, RETRY_DELAYS_MS.length - 1)]
      : delay;
    timerRef.current = setTimeout(() => { void flush(); }, switched ? 0 : wait);
  }, [flush, delay, put, syncMirror]);

  // Без id — сбросить всю очередь; с id — только патч этой сущности (удаление).
  // Возвращает, как вернуть снятую правку, если удалить не вышло.
  const cancel = useCallback((id?: string): (() => void) | undefined => {
    if (id !== undefined) {
      const entry = queueRef.current.get(id);
      forget(id);
      queueRef.current.delete(id);
      if (targetIdRef.current === id) targetIdRef.current = null;
      syncMirror();
      if (queueRef.current.size === 0 && timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      return entry && (() => scheduleSave(id, entry.patch, entry.seen));
    }
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    for (const kept of [...keptRef.current.keys()]) forget(kept);
    queueRef.current.clear();
    inFlightRef.current = null;
    generationRef.current += 1;
    pendingPatchRef.current = null;
    targetIdRef.current = null;
    return undefined;
  }, [syncMirror, forget, scheduleSave]);

  useEffect(() => {
    mountedRef.current = true;
    const unregisterProbe = registerUnsavedProbe(() => queueRef.current.size > 0 || loopRef.current !== null);
    const unregisterClear = registerOfflineClearHook(() => { cancel(); });
    const onOnline = () => { failuresRef.current = 0; void flush(); };
    window.addEventListener('online', onOnline);
    // Перезагрузка и закрытие вкладки не ждут паузы набора: отправляем сразу и, пока правка
    // не подтверждена, откладываем копию и просим браузер спросить перед уходом.
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (queueRef.current.size === 0 && loopRef.current === null) return;
      keepForNextLaunch();
      void flush();
      event.preventDefault();
      event.returnValue = '';
    };
    const onHidden = () => { if (document.visibilityState === 'hidden') void flush(); };
    window.addEventListener('beforeunload', onBeforeUnload);
    // Мобильные браузеры beforeunload не присылают. Своя функция на запуск эффекта: отложенное
    // снятие прошлого запуска (StrictMode) не должно снять нынешний обработчик.
    const onPageHide = () => keepForNextLaunch();
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onHidden);
      mountedRef.current = false;
      leftAtRef.current = editSeq;
      if (timerRef.current) clearTimeout(timerRef.current);
      // Пока уходящая отправка не закончена, о ней должны знать выход из аккаунта и уход со
      // страницы: вкладка по-прежнему спрашивает перед закрытием.
      void flush().finally(() => {
        window.removeEventListener('beforeunload', onBeforeUnload);
        window.removeEventListener('pagehide', onPageHide);
        unregisterProbe();
        unregisterClear();
      });
    };
  }, [flush, cancel, keepForNextLaunch]);

  return { scheduleSave, flush, cancel };
}

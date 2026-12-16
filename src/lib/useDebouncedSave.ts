import { useCallback, useEffect, useRef } from 'react';
import { registerOfflineClearHook, registerUnsavedProbe } from './offlineStore';
import { mergeSeen, type SeenText } from './longText';

const RETRY_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 30_000];

/** `seen` — что длинные поля показывали до первой несохранённой правки (foreignText.ts). */
type Entry<P> = { patch: P; seen?: SeenText };

// Отложенное сохранение сущностей (персонажи, локации, связи, события, замысел).
// Очередь по id: смена сущности не выбрасывает незаписанный патч предыдущей.
// Один запрос в полёте: ответы не приходят «не по порядку».
// Ошибка — патч возвращается в очередь, повтор с нарастающей паузой.
// pendingPatchRef/targetIdRef — патч и id последней правки, для keepalive (Plan).
export function useDebouncedSave<P extends object>(
  onFlush: (id: string, patch: P, seen?: SeenText) => Promise<void>,
  delay = 700,
) {
  const onFlushRef = useRef(onFlush);
  onFlushRef.current = onFlush;

  const queueRef = useRef(new Map<string, Entry<P>>());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loopRef = useRef<Promise<void> | null>(null);
  const failuresRef = useRef(0);
  // Растёт при сбросе всей очереди: запрос, упавший после сброса, свой патч не возвращает.
  const generationRef = useRef(0);
  const mountedRef = useRef(true);
  const pendingPatchRef = useRef<P | null>(null);
  const targetIdRef = useRef<string | null>(null);

  const syncMirror = useCallback(() => {
    const id = targetIdRef.current;
    pendingPatchRef.current = id ? queueRef.current.get(id)?.patch ?? null : null;
  }, []);

  /** Кладёт в очередь более позднюю правку поверх более ранней. */
  const put = useCallback((id: string, older: Entry<P> | undefined, newer: Entry<P> | undefined) => {
    queueRef.current.set(id, {
      patch: { ...older?.patch, ...newer?.patch } as P,
      seen: mergeSeen(older?.seen, newer?.seen),
    });
  }, []);

  const drain = useCallback(async () => {
    while (queueRef.current.size > 0) {
      const [id, entry] = queueRef.current.entries().next().value as [string, Entry<P>];
      queueRef.current.delete(id);
      syncMirror();
      const generation = generationRef.current;
      try {
        await (entry.seen ? onFlushRef.current(id, entry.patch, entry.seen) : onFlushRef.current(id, entry.patch));
      } catch (e) {
        if (generation !== generationRef.current) return;
        put(id, entry, queueRef.current.get(id));
        syncMirror();
        throw e;
      }
    }
  }, [put, syncMirror]);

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
      if (!mountedRef.current) return;
      const wait = RETRY_DELAYS_MS[Math.min(failuresRef.current - 1, RETRY_DELAYS_MS.length - 1)];
      if (!timerRef.current) timerRef.current = setTimeout(() => { void flush(); }, wait);
    } finally {
      if (loopRef.current === loop) loopRef.current = null;
    }
  }, [drain]);

  // Без id — сбросить всю очередь; с id — только патч этой сущности (удаление).
  const cancel = useCallback((id?: string) => {
    if (id !== undefined) {
      queueRef.current.delete(id);
      if (targetIdRef.current === id) targetIdRef.current = null;
      syncMirror();
      if (queueRef.current.size === 0 && timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      return;
    }
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    queueRef.current.clear();
    generationRef.current += 1;
    pendingPatchRef.current = null;
    targetIdRef.current = null;
  }, [syncMirror]);

  const scheduleSave = useCallback((id: string, patch: P, seen?: SeenText) => {
    // Смена сущности: незаписанный патч прежней отправляется сразу, а не ждёт таймер.
    const switched = targetIdRef.current !== null && targetIdRef.current !== id && queueRef.current.has(targetIdRef.current);
    targetIdRef.current = id;
    put(id, queueRef.current.get(id), { patch, seen });
    syncMirror();
    if (timerRef.current) clearTimeout(timerRef.current);
    const wait = failuresRef.current > 0
      ? RETRY_DELAYS_MS[Math.min(failuresRef.current - 1, RETRY_DELAYS_MS.length - 1)]
      : delay;
    timerRef.current = setTimeout(() => { void flush(); }, switched ? 0 : wait);
  }, [flush, delay, put, syncMirror]);

  useEffect(() => {
    mountedRef.current = true;
    const unregisterProbe = registerUnsavedProbe(() => queueRef.current.size > 0 || loopRef.current !== null);
    const unregisterClear = registerOfflineClearHook(() => cancel());
    const onOnline = () => { failuresRef.current = 0; void flush(); };
    window.addEventListener('online', onOnline);
    // Перезагрузка и закрытие вкладки не ждут паузы набора: отправляем сразу и, пока правка
    // не подтверждена, просим браузер спросить перед уходом.
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (queueRef.current.size === 0 && loopRef.current === null) return;
      void flush();
      event.preventDefault();
      event.returnValue = '';
    };
    const onHidden = () => { if (document.visibilityState === 'hidden') void flush(); };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onHidden);
      mountedRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
      // Пока уходящая отправка не закончена, выход из аккаунта должен о ней знать, а закрытие
      // вкладки — по-прежнему спрашивать.
      void flush().finally(() => {
        window.removeEventListener('beforeunload', onBeforeUnload);
        unregisterProbe();
        unregisterClear();
      });
    };
  }, [flush, cancel]);

  return { scheduleSave, flush, cancel };
}

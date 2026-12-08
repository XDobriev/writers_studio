// Очередь сохранения правок по id сущности (глава, свободная сцена) — без React.
//
// Скрыто здесь: карта несохранённых патчей, один запрос в полёте, debounce,
// повтор с нарастающей паузой, счётчик неудач, правила flush.
// Что именно отправлять и куда писать результат — решает вызывающий (`send`),
// а состояние для интерфейса получает через `report`.
//
// Инварианты (их проверяет saveQueue.test.ts):
// - патчи одной сущности склеиваются (поздние поля побеждают), смена сущности ничего не выбрасывает;
// - одновременно в полёте не больше одного запроса: следующий уходит после ответа;
// - при ошибке патч возвращается в очередь, не затирая то, что напечатали за время запроса;
// - ошибка повторяется с паузой из `retryDelaysMs`, счётчик сбрасывается после успеха;
// - пока `isHeld()` (нет сети) ничего не отправляется — патчи остаются в очереди.

export const DEBOUNCE_MS = 700;
export const RETRY_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 30_000];

/** Запрос в полёте. `cancelled` выставляет вызывающий (удаление сущности). */
export interface SaveFlight<P> {
  id: string;
  patch: P;
  cancelled: boolean;
}

/**
 * Что показать пользователю:
 * - saving: «сохраняется» (ошибка остаётся видимой, пока повтор не подтверждён);
 * - saved: очередь отправлена;
 * - offline: ждём сеть;
 * - offline-stamped: то же, но правка только что принята локально (обновить время);
 * - error: отправка не удалась, будет повтор;
 * - settled: нечего показывать — «saving» и «error» гасим в «idle».
 */
export type SaveQueueEvent = 'saving' | 'saved' | 'offline' | 'offline-stamped' | 'error' | 'settled';

export interface SaveQueueOptions<P extends object, F extends SaveFlight<P>> {
  /** Отправка одного патча; true — записано на сервер. Ошибка (throw) — повтор позже. */
  send: (flight: F) => Promise<boolean>;
  /** Создать запись о полёте (по умолчанию — `{ id, patch, cancelled: false }`). */
  makeFlight?: (id: string, patch: P) => F;
  /** Нет сети или офлайн-сессия: не отправлять. */
  isHeld: () => boolean;
  /** Компонент жив: после ухода со страницы состояние не трогаем и не ретраим. */
  isActive: () => boolean;
  report: (event: SaveQueueEvent) => void;
  /**
   * Ошибка отправки обработана вызывающим (цель правки исчезла): патч снят с очереди,
   * переходим к следующему. Вызывается после проверки `cancelled`.
   */
  handleError?: (error: unknown, flight: F) => Promise<boolean>;
  /** Патч вернулся в очередь после ошибки — сохранить его локально. */
  onRequeue?: (id: string) => void;
  /** Конец полёта (в том числе отменённого), до снятия флага «в полёте». */
  onFlightEnd?: (flight: F) => Promise<void>;
  /** flush при `isHeld()`: сохранить ожидающие патчи локально. */
  onHeld?: (ids: string[]) => void;
  /** true: «saved» только если что-то реально записано (иначе «settled»). */
  reportSavedOnlyWhenSent?: boolean;
  debounceMs?: number;
  retryDelaysMs?: number[];
  /** Таймеры подменяются в тестах; по умолчанию — глобальные (читаются в момент вызова). */
  timers?: {
    set: (fn: () => void, ms: number) => unknown;
    clear: (handle: unknown) => void;
  };
}

export interface SaveQueue<P extends object, F extends SaveFlight<P>> {
  /** Несохранённые патчи по id (порядок вставки = порядок отправки). */
  readonly pending: Map<string, P>;
  /** Запрос в полёте (может быть помечен `cancelled`). */
  readonly inFlight: F | null;
  /** Запрос в полёте, если его не отменили. */
  liveInFlight(): F | null;
  /** Патч в полёте и ожидающие: всё, что сервер ещё не подтвердил. */
  outstanding(): { id: string; patch: P }[];
  hasUnsaved(): boolean;
  /** Склеить патч с ожидающим по этому id. */
  put(id: string, patch: P): void;
  /** Принять правку: показать «сохраняется» и запустить debounce (или «офлайн», если сети нет). */
  arm(): void;
  flush(): Promise<void>;
  /** Снять патч с очереди; пустая очередь останавливает таймер. */
  drop(id: string): void;
  /** Снять все патчи и остановить таймер. */
  dropAll(): void;
  /** Очередь пуста (и выполнено `extra`) — обнулить неудачи и погасить «saving»/«error». */
  settle(extra?: boolean): void;
  resetFailures(): void;
  /** Остановить таймер (уход со страницы). */
  stopTimer(): void;
  /** Ждать завершения идущей отправки (ошибки игнорируются). */
  idle(): Promise<void>;
}

export function retryDelay(failures: number, delays: number[] = RETRY_DELAYS_MS): number {
  return delays[Math.min(failures - 1, delays.length - 1)];
}

export function createSaveQueue<P extends object, F extends SaveFlight<P> = SaveFlight<P>>(
  opts: SaveQueueOptions<P, F>,
): SaveQueue<P, F> {
  const debounceMs = opts.debounceMs ?? DEBOUNCE_MS;
  const delays = opts.retryDelaysMs ?? RETRY_DELAYS_MS;
  const setTimer = opts.timers?.set ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = opts.timers?.clear ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const makeFlight = opts.makeFlight ?? ((id: string, patch: P) => ({ id, patch, cancelled: false }) as F);

  const pending = new Map<string, P>();
  let inFlight: F | null = null;
  let loop: Promise<boolean> | null = null;
  let timer: unknown = null;
  let failures = 0;

  const stopTimer = () => {
    if (timer !== null) { clearTimer(timer); timer = null; }
  };

  async function drain(): Promise<boolean> {
    let savedAny = false;
    while (pending.size > 0) {
      if (opts.isHeld()) break;
      const [id, patch] = pending.entries().next().value as [string, P];
      pending.delete(id);
      const flight = makeFlight(id, patch);
      inFlight = flight;
      if (opts.isActive()) opts.report('saving');
      try {
        if (await opts.send(flight)) savedAny = true;
        failures = 0;
      } catch (e) {
        if (flight.cancelled) continue;
        if (opts.handleError && await opts.handleError(e, flight)) {
          failures = 0;
          continue;
        }
        // Вернуть патч в очередь, не затирая то, что напечатали за время запроса.
        const newer = pending.get(id);
        pending.set(id, { ...patch, ...(newer ?? {}) });
        opts.onRequeue?.(id);
        throw e;
      } finally {
        if (opts.onFlightEnd) await opts.onFlightEnd(flight);
        if (inFlight === flight) inFlight = null;
      }
    }
    return savedAny;
  }

  async function flush(): Promise<void> {
    stopTimer();
    if (opts.isHeld()) {
      opts.onHeld?.([...pending.keys()]);
      if (opts.isActive() && pending.size > 0) opts.report('offline');
      return;
    }
    // while: другой ожидавший flush мог уже запустить следующую отправку.
    while (loop) await loop.catch(() => {});
    if (pending.size === 0) return;
    const current = drain();
    loop = current;
    try {
      const savedAny = await current;
      if (opts.isActive() && pending.size === 0) {
        opts.report(savedAny || !opts.reportSavedOnlyWhenSent ? 'saved' : 'settled');
      } else if (opts.isActive() && opts.isHeld()) {
        opts.report('offline');
      }
    } catch {
      failures += 1;
      // После ухода со страницы не ретраим вечно: текст уже сохранён локально.
      if (!opts.isActive()) return;
      if (opts.isHeld()) {
        opts.report('offline');
        return;
      }
      opts.report('error');
      if (timer === null) timer = setTimer(() => { void flush(); }, retryDelay(failures, delays));
    } finally {
      if (loop === current) loop = null;
    }
  }

  return {
    pending,
    get inFlight() { return inFlight; },
    liveInFlight: () => (inFlight && !inFlight.cancelled ? inFlight : null),
    outstanding() {
      const items: { id: string; patch: P }[] = [];
      if (inFlight && !inFlight.cancelled) items.push({ id: inFlight.id, patch: inFlight.patch });
      for (const [id, patch] of pending) items.push({ id, patch });
      return items;
    },
    hasUnsaved: () => pending.size > 0 || (inFlight !== null && !inFlight.cancelled),
    put(id, patch) {
      pending.set(id, { ...(pending.get(id) ?? {}), ...patch } as P);
    },
    arm() {
      if (opts.isHeld()) {
        stopTimer();
        opts.report('offline-stamped');
        return;
      }
      opts.report('saving');
      stopTimer();
      const delay = failures > 0 ? retryDelay(failures, delays) : debounceMs;
      timer = setTimer(() => { void flush(); }, delay);
    },
    flush,
    drop(id) {
      pending.delete(id);
      if (pending.size === 0) stopTimer();
    },
    dropAll() {
      stopTimer();
      pending.clear();
    },
    settle(extra = true) {
      if (pending.size > 0 || !extra) return;
      failures = 0;
      if (opts.isActive()) opts.report('settled');
    },
    resetFailures() { failures = 0; },
    stopTimer,
    idle: async () => { while (loop) await loop.catch(() => {}); },
  };
}

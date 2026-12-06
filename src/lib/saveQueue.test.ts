import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createSaveQueue, retryDelay, DEBOUNCE_MS, RETRY_DELAYS_MS, type SaveQueueEvent, type SaveFlight } from './saveQueue';

type Patch = { title?: string; content?: string };

function setup(over: Partial<Parameters<typeof createSaveQueue<Patch, SaveFlight<Patch>>>[0]> = {}) {
  const events: SaveQueueEvent[] = [];
  const state = { held: false, active: true };
  const sent: { id: string; patch: Patch }[] = [];
  const defaultSend = vi.fn(async (f: SaveFlight<Patch>) => { sent.push({ id: f.id, patch: f.patch }); return true; });
  const send = (over.send ?? defaultSend) as typeof defaultSend;
  const queue = createSaveQueue<Patch>({
    isHeld: () => state.held,
    isActive: () => state.active,
    report: (e) => events.push(e),
    ...over,
    send,
  });
  return { queue, events, state, sent, send };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('saveQueue', () => {
  it('склеивает патчи одной сущности, поздние поля побеждают', async () => {
    const { queue, sent } = setup();
    queue.put('a', { title: 'один', content: 'x' });
    queue.put('a', { title: 'два' });
    queue.arm();
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(sent).toEqual([{ id: 'a', patch: { title: 'два', content: 'x' } }]);
  });

  it('debounce: каждая новая правка сдвигает отправку', async () => {
    const { queue, send } = setup();
    queue.put('a', { content: '1' });
    queue.arm();
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS - 100);
    queue.put('a', { content: '2' });
    queue.arm();
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS - 100);
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].patch).toEqual({ content: '2' });
  });

  it('один запрос в полёте: следующая сущность уходит после ответа', async () => {
    let release!: () => void;
    const order: string[] = [];
    const { queue } = setup({
      send: async (f) => {
        order.push(`start:${f.id}`);
        if (f.id === 'a') await new Promise<void>((r) => { release = r; });
        order.push(`end:${f.id}`);
        return true;
      },
    });
    queue.put('a', { content: '1' });
    queue.put('b', { content: '2' });
    const flushing = queue.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual(['start:a']);
    expect(queue.inFlight?.id).toBe('a');
    expect(queue.hasUnsaved()).toBe(true);
    release();
    await flushing;
    expect(order).toEqual(['start:a', 'end:a', 'start:b', 'end:b']);
    expect(queue.hasUnsaved()).toBe(false);
  });

  it('ошибка: патч возвращается без затирания свежих правок, повтор с нарастающей паузой', async () => {
    const calls: Patch[] = [];
    let fail = 2;
    const onRequeue = vi.fn();
    const { queue, events } = setup({
      onRequeue,
      send: async (f) => {
        calls.push(f.patch);
        if (calls.length === 1) queue.put('a', { content: 'новее' });
        if (fail-- > 0) throw new Error('net');
        return true;
      },
    });
    queue.put('a', { title: 'T', content: 'старое' });
    await queue.flush();
    expect(events).toContain('error');
    expect(onRequeue).toHaveBeenCalledWith('a');
    expect(queue.pending.get('a')).toEqual({ title: 'T', content: 'новее' });

    await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0] - 1);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(2); // вторая неудача → пауза уже 2 с
    await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[1] - 1);
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(3);
    expect(calls[2]).toEqual({ title: 'T', content: 'новее' });
    expect(events.at(-1)).toBe('saved');
    expect(queue.hasUnsaved()).toBe(false);
  });

  it('пока есть неудачи, arm() ждёт паузу повтора, а не debounce', async () => {
    const { queue, send } = setup({ send: vi.fn(async () => { throw new Error('x'); }) });
    queue.put('a', { content: '1' });
    await queue.flush();
    queue.arm();
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0] - DEBOUNCE_MS);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('resetFailures возвращает обычный debounce', async () => {
    const { queue, send } = setup({ send: vi.fn(async () => { throw new Error('x'); }) });
    queue.put('a', { content: '1' });
    await queue.flush();
    queue.resetFailures();
    queue.arm();
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('нет сети: ничего не отправляет, показывает offline, onHeld получает id', async () => {
    const onHeld = vi.fn();
    const { queue, state, events, send } = setup({ onHeld });
    state.held = true;
    queue.put('a', { content: '1' });
    queue.arm();
    expect(events).toEqual(['offline-stamped']);
    await queue.flush();
    expect(onHeld).toHaveBeenCalledWith(['a']);
    expect(events.at(-1)).toBe('offline');
    expect(send).not.toHaveBeenCalled();
    expect(queue.pending.has('a')).toBe(true);

    state.held = false;
    await queue.flush();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('сеть пропала посреди очереди: остаток остаётся, итог — offline', async () => {
    const { queue, state, events } = setup({
      send: async () => { state.held = true; return true; },
    });
    queue.put('a', { content: '1' });
    queue.put('b', { content: '2' });
    await queue.flush();
    expect(queue.pending.has('b')).toBe(true);
    expect(events.at(-1)).toBe('offline');
  });

  it('после ухода со страницы (isActive=false) не ретраит и не трогает состояние', async () => {
    const { queue, state, events, send } = setup({ send: vi.fn(async () => { throw new Error('x'); }) });
    queue.put('a', { content: '1' });
    state.active = false;
    await queue.flush();
    expect(events).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(queue.pending.has('a')).toBe(true);
  });

  it('отменённый полёт при ошибке не возвращается в очередь', async () => {
    const onRequeue = vi.fn();
    const { queue } = setup({
      onRequeue,
      send: async (f) => { f.cancelled = true; throw new Error('x'); },
    });
    queue.put('a', { content: '1' });
    await queue.flush();
    expect(queue.pending.size).toBe(0);
    expect(onRequeue).not.toHaveBeenCalled();
    expect(queue.hasUnsaved()).toBe(false);
  });

  it('handleError снимает патч и сбрасывает счётчик неудач', async () => {
    const { queue, events } = setup({
      send: async () => { throw new Error('gone'); },
      handleError: async () => true,
    });
    queue.put('a', { content: '1' });
    await queue.flush();
    expect(queue.pending.size).toBe(0);
    expect(events).not.toContain('error');
    expect(events.at(-1)).toBe('saved');
  });

  it('reportSavedOnlyWhenSent: если ничего не записано, итог — settled', async () => {
    const { queue, events } = setup({ send: async () => false, reportSavedOnlyWhenSent: true });
    queue.put('a', { content: '1' });
    await queue.flush();
    expect(events.at(-1)).toBe('settled');
  });

  it('параллельный flush ждёт идущий и не шлёт дубль', async () => {
    let release!: () => void;
    const { queue, send } = setup({
      send: vi.fn(() => new Promise<boolean>((r) => { release = () => r(true); })),
    });
    queue.put('a', { content: '1' });
    const first = queue.flush();
    await vi.advanceTimersByTimeAsync(0);
    const second = queue.flush();
    release();
    await Promise.all([first, second]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('drop снимает патч и останавливает таймер пустой очереди; settle гасит ошибку', async () => {
    const { queue, events, send } = setup();
    queue.put('a', { content: '1' });
    queue.arm();
    queue.drop('a');
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS * 2);
    expect(send).not.toHaveBeenCalled();
    queue.settle();
    expect(events.at(-1)).toBe('settled');
    queue.put('b', {});
    events.length = 0;
    queue.settle();
    expect(events).toEqual([]);
  });

  it('outstanding: полёт и ожидающие; отменённый полёт не считается', async () => {
    let release!: () => void;
    const { queue } = setup({ send: () => new Promise<boolean>((r) => { release = () => r(true); }) });
    queue.put('a', { content: '1' });
    queue.put('b', { content: '2' });
    const flushing = queue.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.outstanding().map((i) => i.id)).toEqual(['a', 'b']);
    queue.inFlight!.cancelled = true;
    expect(queue.outstanding().map((i) => i.id)).toEqual(['b']);
    expect(queue.liveInFlight()).toBeNull();
    release();
    await vi.advanceTimersByTimeAsync(0);
    release();
    await flushing;
  });

  it('retryDelay берёт последнюю паузу для большого числа неудач', () => {
    expect(retryDelay(1)).toBe(1_000);
    expect(retryDelay(99)).toBe(30_000);
  });

  it('подменяемые таймеры: debounce идёт через переданные set/clear', () => {
    const set = vi.fn(() => 'h');
    const clear = vi.fn();
    const { queue } = setup({ timers: { set, clear } });
    queue.put('a', {});
    queue.arm();
    queue.arm();
    expect(set).toHaveBeenCalledTimes(2);
    expect(set).toHaveBeenCalledWith(expect.any(Function), DEBOUNCE_MS);
    expect(clear).toHaveBeenCalledWith('h');
  });
});

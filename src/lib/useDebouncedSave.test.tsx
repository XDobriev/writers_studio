// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { act, createElement, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { useDebouncedSave } from './useDebouncedSave';
import { clearOfflineStore, getOutboxItem, hasUnsavedInMemory } from './offlineStore';

describe('useDebouncedSave и выход из аккаунта', () => {
  async function mount(onFlush: (id: string, patch: { description: string }) => Promise<void>) {
    let schedule!: (id: string, patch: { description: string }) => void;
    function Harness() {
      schedule = useDebouncedSave<{ description: string }>(onFlush).scheduleSave;
      return null;
    }
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(createElement(Harness)); });
    return { root, schedule: () => schedule('l1', { description: 'только в памяти' }) };
  }

  it('несохранённая правка видна проверке и сбрасывается очисткой хранилища', async () => {
    const onFlush = vi.fn(async () => {});
    const { root, schedule } = await mount(onFlush);
    expect(hasUnsavedInMemory()).toBe(false);
    act(schedule);
    expect(hasUnsavedInMemory()).toBe(true);

    await act(async () => { await clearOfflineStore(); });
    await act(async () => { root.unmount(); });

    expect(onFlush).not.toHaveBeenCalled();
    expect(hasUnsavedInMemory()).toBe(false);
  });

  it('снятую перед удалением правку можно вернуть, без возврата она не уходит', async () => {
    const onFlush = vi.fn(async () => {});
    let api!: ReturnType<typeof useDebouncedSave<{ description: string }>>;
    function Harness() { api = useDebouncedSave<{ description: string }>(onFlush); return null; }
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(createElement(Harness)); });
    api.scheduleSave('l1', { description: 'правка' });
    const restore = api.cancel('l1');
    await act(async () => { await api.flush(); });
    expect(onFlush).not.toHaveBeenCalled();
    restore!();
    await act(async () => { await api.flush(); });
    expect(onFlush).toHaveBeenCalledExactlyOnceWith('l1', { description: 'правка' });
    expect(api.cancel('l1')).toBeUndefined();
    await act(async () => { root.unmount(); });
  });

  it('запрос, упавший после очистки, не возвращает патч в очередь', async () => {
    let reject!: (e: Error) => void;
    const onFlush = vi.fn(() => new Promise<void>((_ok, fail) => { reject = fail; }));
    vi.useFakeTimers();
    const { root, schedule } = await mount(onFlush);
    act(schedule);
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    vi.useRealTimers();

    await act(async () => { await clearOfflineStore(); });
    await act(async () => { reject(new Error('offline')); });
    await act(async () => { root.unmount(); });

    expect(onFlush).toHaveBeenCalledTimes(1);
  });

  it('уход со страницы при двух ожидающих отправках: вторая видна проверке до конца', async () => {
    const requests: { ok: () => void; fail: (e: Error) => void }[] = [];
    vi.useFakeTimers();
    const { root, schedule } = await mount(() => new Promise<void>((ok, fail) => { requests.push({ ok, fail }); }));
    act(schedule);
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    act(schedule);
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    await act(async () => { root.unmount(); });
    await act(async () => { requests[0].fail(new Error('offline')); await vi.advanceTimersByTimeAsync(0); });
    vi.useRealTimers();
    expect(requests).toHaveLength(2);
    expect(hasUnsavedInMemory()).toBe(true);

    await act(async () => { requests[1].ok(); });
    expect(hasUnsavedInMemory()).toBe(false);
  });

  it('правка, отправляемая при уходе со страницы, видна проверке до конца отправки', async () => {
    let resolve!: () => void;
    const { root, schedule } = await mount(() => new Promise<void>((ok) => { resolve = ok; }));
    act(schedule);
    await act(async () => { root.unmount(); });
    expect(hasUnsavedInMemory()).toBe(true);

    await act(async () => { resolve(); });
    expect(hasUnsavedInMemory()).toBe(false);
  });
});

describe('useDebouncedSave и перезагрузка вкладки', () => {
  async function mount(onFlush: () => Promise<void>) {
    let schedule!: () => void;
    function Harness() {
      const { scheduleSave } = useDebouncedSave<{ name: string }>(onFlush);
      schedule = () => scheduleSave('c1', { name: 'Мира' });
      return null;
    }
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(createElement(Harness)); });
    return { root, schedule: () => act(schedule) };
  }

  const leave = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event;
  };

  it('правка, не успевшая уйти, отправляется сразу, а браузер предупреждает', async () => {
    let done!: () => void;
    const onFlush = vi.fn(() => new Promise<void>((resolve) => { done = resolve; }));
    const { root, schedule } = await mount(onFlush);
    schedule();

    let event!: Event;
    await act(async () => { event = leave(); });
    expect(onFlush).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);

    await act(async () => { done(); });
    expect(leave().defaultPrevented).toBe(false);
    await act(async () => { root.unmount(); });
  });

  it('предупреждение держится и после ухода со страницы, пока отправка не закончена', async () => {
    let resolve!: () => void;
    const host = document.createElement('div');
    let schedule!: (id: string, patch: { description: string }) => void;
    const onFlush = () => new Promise<void>((ok) => { resolve = ok; });
    function Harness() {
      schedule = useDebouncedSave<{ description: string }>(onFlush).scheduleSave;
      return null;
    }
    const root = createRoot(host);
    await act(async () => { root.render(createElement(Harness)); });
    act(() => schedule('l1', { description: 'имя героя' }));
    await act(async () => { root.unmount(); });

    const ask = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(ask()).toBe(true);
    await act(async () => { resolve(); });
    expect(ask()).toBe(false);
  });

  it('переход на другую вкладку отправляет правку без ожидания', async () => {
    const onFlush = vi.fn(async () => {});
    const { root, schedule } = await mount(onFlush);
    schedule();
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    expect(onFlush).toHaveBeenCalledTimes(1);
    await act(async () => { root.unmount(); });
  });
});

describe('useDebouncedSave и уход до конца записи (L-35)', () => {
  type Patch = { appearance?: string; name?: string };
  const KEY = 'as-draft:character:c1';
  const kept = () => JSON.parse(localStorage.getItem(KEY) ?? 'null') as { patch: Patch; seen?: Record<string, string>; bookId: string; kind: string } | null;

  async function mount(onFlush: (id: string, patch: Patch) => Promise<void>) {
    let api!: ReturnType<typeof useDebouncedSave<Patch>>;
    function Harness() {
      api = useDebouncedSave<Patch>(onFlush, 700, () => ({ kind: 'character_update', bookId: 'b1' }));
      return null;
    }
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(createElement(Harness)); });
    return { root, api: () => api };
  }

  const leave = (type: 'beforeunload' | 'pagehide' = 'beforeunload') => {
    window.dispatchEvent(new Event(type, { cancelable: true }));
  };

  beforeEach(() => localStorage.clear());

  it('уход во время записи синхронно откладывает правку на следующий запуск', async () => {
    let done!: () => void;
    const { root, api } = await mount(() => new Promise<void>((ok) => { done = ok; }));
    act(() => api().scheduleSave('c1', { appearance: 'рыжая' }, { appearance: '' }));

    leave();
    expect(kept()).toMatchObject({ kind: 'character_update', bookId: 'b1', patch: { appearance: 'рыжая' }, seen: { appearance: '' } });

    // Вопрос браузера отменили, страница жива: запись дошла — откладывать больше нечего.
    await act(async () => { done(); });
    expect(kept()).toBeNull();
    await act(async () => { root.unmount(); });
  });

  it('откладывается и то, что в полёте, и набранное следом; точка отсчёта — от первой правки', async () => {
    const { root, api } = await mount(() => new Promise<void>(() => {}));
    act(() => api().scheduleSave('c1', { appearance: 'рыжая' }, { appearance: '' }));
    act(() => { void api().flush(); });
    act(() => api().scheduleSave('c1', { name: 'Мира' }));
    act(() => api().scheduleSave('c1', { appearance: 'рыжая, высокая' }, { appearance: 'рыжая' }));

    leave('pagehide');
    expect(kept()).toMatchObject({ patch: { appearance: 'рыжая, высокая', name: 'Мира' }, seen: { appearance: '' } });
    await act(async () => { root.unmount(); });
  });

  it('после перехода в другой раздел незаконченная запись всё ещё откладывается', async () => {
    let done!: () => void;
    const { root, api } = await mount(() => new Promise<void>((ok) => { done = ok; }));
    act(() => api().scheduleSave('c1', { appearance: 'рыжая' }));
    await act(async () => { root.unmount(); });

    leave();
    expect(kept()).not.toBeNull();
    await act(async () => { done(); });
    expect(kept()).toBeNull();
  });

  it('ушли в другой раздел, а сервер отказал: правка уходит в очередь отправки', async () => {
    const { root, api } = await mount(async () => { throw new Error('500'); });
    act(() => api().scheduleSave('refused', { appearance: 'рыжая' }, { appearance: '' }));
    await act(async () => { root.unmount(); });

    await vi.waitFor(async () => expect(await getOutboxItem('character:refused')).toMatchObject({
      kind: 'character_update', bookId: 'b1', entityId: 'refused', patch: { appearance: 'рыжая' }, seen: { appearance: '' },
    }));
  });

  it('запоздалый отказ не перекрывает поле, которое после возвращения поправили заново', async () => {
    let refuse!: (e: Error) => void;
    const { root, api } = await mount(() => new Promise<void>((_ok, fail) => { refuse = fail; }));
    act(() => api().scheduleSave('back', { appearance: 'рыжая', name: 'Мира' }));
    await act(async () => { root.unmount(); });

    const again = await mount(async () => {});
    act(() => again.api().scheduleSave('back', { name: 'Мирра' }));
    await act(async () => { refuse(new Error('500')); });

    await vi.waitFor(async () => expect((await getOutboxItem('character:back') as { patch?: Patch } | null)?.patch)
      .toEqual({ appearance: 'рыжая' }));
    await act(async () => { again.root.unmount(); });
  });

  it('повторный запуск эффектов (StrictMode) не снимает обработчик ухода', async () => {
    let schedule!: () => void;
    function Harness() {
      const api = useDebouncedSave<Patch>(() => new Promise<void>(() => {}), 700, () => ({ kind: 'character_update', bookId: 'b1' }));
      // Свой id: обработчики незаконченных записей из соседних тестов ещё висят на window.
      schedule = () => api.scheduleSave('strict', { appearance: 'рыжая' });
      return null;
    }
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(createElement(StrictMode, null, createElement(Harness))); });
    act(() => schedule());

    leave('pagehide');
    expect(localStorage.getItem('as-draft:character:strict')).not.toBeNull();
    await act(async () => { root.unmount(); });
  });

  it('удалённая запись не возвращается после перезагрузки', async () => {
    const { root, api } = await mount(() => new Promise<void>(() => {}));
    act(() => api().scheduleSave('c1', { appearance: 'рыжая' }));
    leave();
    act(() => api().cancel('c1'));
    expect(kept()).toBeNull();
    await act(async () => { root.unmount(); });
  });
});

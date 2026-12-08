// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { useDebouncedSave } from './useDebouncedSave';
import { clearOfflineStore, hasUnsavedInMemory } from './offlineStore';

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

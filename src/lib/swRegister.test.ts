// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

describe('swRegister', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('не перезагружает страницу при первой установке SW (controllerchange без applySwUpdate), но перезагружает после applySwUpdate', async () => {
    const listeners = new Map<string, Set<() => void>>();
    const postMessage = vi.fn();
    const reload = vi.fn();
    const waitingWorker = { postMessage } as unknown as ServiceWorker;

    const reg = {
      waiting: waitingWorker,
      installing: null,
      addEventListener: vi.fn(),
      update: vi.fn().mockResolvedValue(undefined),
    };

    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: {},
        register: vi.fn().mockResolvedValue(reg),
        addEventListener: (type: string, cb: () => void) => {
          if (!listeners.has(type)) listeners.set(type, new Set());
          listeners.get(type)!.add(cb);
        },
      },
    });
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, reload },
    });

    const { registerServiceWorker, applySwUpdate } = await import('./swRegister');
    registerServiceWorker(true);
    await Promise.resolve();
    await Promise.resolve();

    // Имитируем controllerchange от clients.claim() при первой установке
    for (const cb of listeners.get('controllerchange') ?? []) cb();
    expect(reload).not.toHaveBeenCalled();

    // Пользователь нажал «Обновить»
    applySwUpdate();
    expect(postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });

    for (const cb of listeners.get('controllerchange') ?? []) cb();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

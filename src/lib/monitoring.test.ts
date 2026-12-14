// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

const init = vi.hoisted(() => vi.fn<(options: { sendDefaultPii?: boolean }) => void>());
vi.mock('./sentryClient', () => ({
  init,
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  addBreadcrumb: vi.fn(),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
  init.mockClear();
});

describe('startMonitoring', () => {
  it('в dev-сборке ничего не отправляет: ошибки локальных проверок не попадают в боевой Sentry', async () => {
    vi.stubEnv('PROD', false);
    vi.stubEnv('VITE_SENTRY_DSN', 'https://key@example.invalid/1');
    vi.stubGlobal('requestIdleCallback', (cb: () => void) => cb());
    const listen = vi.spyOn(window, 'addEventListener');
    const { startMonitoring } = await import('./monitoring');
    startMonitoring();
    expect(listen).not.toHaveBeenCalled();
    expect(init).not.toHaveBeenCalled();
    listen.mockRestore();
  });

  it('запускает Sentry без отправки PII', async () => {
    vi.stubEnv('PROD', true);
    vi.stubEnv('VITE_SENTRY_DSN', 'https://key@example.invalid/1');
    vi.stubGlobal('requestIdleCallback', (cb: () => void) => cb());
    const { startMonitoring } = await import('./monitoring');
    startMonitoring();
    await vi.waitFor(() => expect(init).toHaveBeenCalled());
    expect(init.mock.calls[0][0].sendDefaultPii).toBe(false);
  });
});

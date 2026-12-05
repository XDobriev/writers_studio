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
});

describe('startMonitoring', () => {
  it('запускает Sentry без отправки PII', async () => {
    vi.stubEnv('VITE_SENTRY_DSN', 'https://key@example.invalid/1');
    vi.stubGlobal('requestIdleCallback', (cb: () => void) => cb());
    const { startMonitoring } = await import('./monitoring');
    startMonitoring();
    await vi.waitFor(() => expect(init).toHaveBeenCalled());
    expect(init.mock.calls[0][0].sendDefaultPii).toBe(false);
  });
});

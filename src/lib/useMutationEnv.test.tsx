// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { useMutationEnv, useOfflineNow } from './useMutationEnv';

const session = vi.hoisted(() => ({ offline: false }));
vi.mock('./auth', () => ({ useIsOfflineSession: () => session.offline }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  session.offline = false;
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
});

function renderHooks(bookId: string | undefined) {
  const client = new QueryClient();
  const out = {} as { env: ReturnType<typeof useMutationEnv>; offlineNow: () => boolean };
  function Harness() {
    out.env = useMutationEnv(bookId);
    out.offlineNow = useOfflineNow();
    return null;
  }
  const root = createRoot(document.createElement('div'));
  act(() => root.render(<QueryClientProvider client={client}><Harness /></QueryClientProvider>));
  return { out, client, unmount: () => act(() => root.unmount()) };
}

it('useMutationEnv берёт офлайн-сессию из контекста авторизации, а не из параметра', () => {
  session.offline = true;
  const { out, client, unmount } = renderHooks('book-1');
  expect(out.env).toEqual({ queryClient: client, bookId: 'book-1', isOfflineSession: true });
  unmount();
});

it('useMutationEnv без книги возвращает null', () => {
  const { out, unmount } = renderHooks(undefined);
  expect(out.env).toBeNull();
  unmount();
});

it('useOfflineNow: офлайн-сессия или браузер без сети — «сети нет», иначе нет', () => {
  const { out, unmount } = renderHooks('book-1');
  expect(out.offlineNow()).toBe(false);
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true, writable: true });
  expect(out.offlineNow()).toBe(true);
  unmount();

  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
  session.offline = true;
  const second = renderHooks('book-1');
  expect(second.out.offlineNow()).toBe(true);
  second.unmount();
});

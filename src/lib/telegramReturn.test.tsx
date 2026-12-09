// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, useSyncExternalStore } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';

// Сессия вне React: переживает «перезагрузку страницы», как настоящая.
const store = vi.hoisted(() => {
  let session: object | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => session,
    set: (next: object | null) => { session = next; listeners.forEach((listener) => listener()); },
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    signIn: vi.fn(),
  };
});
vi.mock('./auth', () => ({
  useAuth: () => ({
    session: useSyncExternalStore(store.subscribe, store.get),
    initializing: false,
    sessionExpired: false,
    signInWithTelegram: store.signIn,
  }),
  translateAuthError: (s: string) => s,
}));

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubEnv('VITE_TELEGRAM_BOT_USERNAME', 'test_bot');
  vi.resetModules();
  sessionStorage.clear();
  store.set(null);
  store.signIn.mockReset().mockImplementation(async () => { store.set({ user: { id: 'u' } }); return { error: null }; });
});

afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.unstubAllEnvs(); });

/** Одна загрузка страницы: модули приложения заново, как после настоящего перехода по адресу. */
async function loadPage() {
  vi.resetModules();
  const { captureTelegramCallback } = await import('./telegramCallback');
  const { useTelegramAuth } = await import('./useTelegramAuth');
  const { usePostAuthRedirect } = await import('./usePostAuthRedirect');
  const { AuthGuard } = await import('../components/AuthGuard');
  const { useLocation } = await import('react-router-dom');
  captureTelegramCallback();

  function Login() {
    const telegram = useTelegramAuth((useLocation().state as { from?: string } | null)?.from);
    usePostAuthRedirect(telegram.busy);
    return <div ref={telegram.tgSlotRef}>вход</div>;
  }

  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(
    <BrowserRouter>
      <Routes>
        <Route path="/invite/:token" element={<AuthGuard><p>приглашение</p></AuthGuard>} />
        <Route path="/books" element={<p>полка</p>} />
        <Route path="/login" element={<Login />} />
      </Routes>
    </BrowserRouter>,
  ));
}

/** Telegram уводит со страницы и возвращает на data-auth-url с подписанными полями. */
async function returnFromTelegram() {
  const authUrl = new URL(host.querySelector('script')!.getAttribute('data-auth-url')!);
  const fields = { id: '123', auth_date: String(Math.floor(Date.now() / 1000)), first_name: 'Иван', hash: 'a'.repeat(64) };
  for (const [key, value] of Object.entries(fields)) authUrl.searchParams.set(key, value);
  act(() => root.unmount());
  document.body.innerHTML = '';
  window.history.pushState(null, '', authUrl);
  await loadPage();
}

it('после входа через Telegram открывает приглашение, по которому пришли', async () => {
  window.history.replaceState(null, '', '/invite/abc');
  await loadPage();
  expect(window.location.pathname).toBe('/login');

  await returnFromTelegram();

  expect(window.location.pathname).toBe('/invite/abc');
  expect(host.textContent).toBe('приглашение');
});

it('не теряет приглашение, если первый вход через Telegram не удался', async () => {
  window.history.replaceState(null, '', '/invite/abc');
  await loadPage();
  store.signIn.mockImplementationOnce(async () => ({ error: 'consent_required' }));
  await returnFromTelegram();
  expect(window.location.pathname).toBe('/login');

  await returnFromTelegram();

  expect(window.location.pathname).toBe('/invite/abc');
});

it('прежний адрес не всплывает при входе, начатом без приглашения', async () => {
  window.history.replaceState(null, '', '/invite/abc');
  await loadPage();
  act(() => root.unmount());
  document.body.innerHTML = '';
  window.history.replaceState(null, '', '/login');
  await loadPage();

  await returnFromTelegram();

  expect(window.location.pathname).toBe('/books');
});

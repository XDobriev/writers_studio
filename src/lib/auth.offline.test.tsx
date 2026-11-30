// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Session } from '@supabase/supabase-js';

const getSession = vi.fn();
const refreshSession = vi.fn();
const signOutMock = vi.fn();
let authListener: ((event: string, session: Session | null) => void) | null = null;

vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      getSession: () => getSession(),
      refreshSession: () => refreshSession(),
      signOut: () => signOutMock(),
      onAuthStateChange: (cb: (event: string, session: Session | null) => void) => {
        authListener = cb;
        return { data: { subscription: { unsubscribe: () => { authListener = null; } } } };
      },
    },
  },
}));

vi.mock('./ambientSound', () => ({ stopAmbientSound: vi.fn() }));

import { AuthProvider, useAuth } from './auth';
import { clearOfflineStore, getCachedChapterContent, putCachedChapterContent } from './offlineStore';

function setOnline(online: boolean): void {
  Object.defineProperty(navigator, 'onLine', {
    value: online,
    configurable: true,
    writable: true,
  });
}

function seedExpiredLocalSession(): string {
  const url = (import.meta.env.VITE_SUPABASE_URL ?? '') as string;
  if (!url) return '';
  const key = `sb-${new URL(url).hostname.split('.')[0]}-auth-token`;
  const fakeSession = {
    access_token: 'expired-jwt',
    refresh_token: 'refresh-1',
    expires_at: Math.floor(Date.now() / 1000) - 3600,
    user: { id: 'offline-user-1', email: 'author@example.com' },
  };
  localStorage.setItem(key, JSON.stringify(fakeSession));
  return key;
}

let root: Root;
let container: HTMLDivElement;
let latestAuth: ReturnType<typeof useAuth>;

function Probe() {
  latestAuth = useAuth();
  return null;
}

beforeEach(async () => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://avtorstudio.com/sb');
  localStorage.clear();
  await clearOfflineStore();
  getSession.mockReset();
  refreshSession.mockReset();
  signOutMock.mockReset().mockResolvedValue({});
  authListener = null;
  setOnline(true);
  container = document.createElement('div');
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllEnvs();
  setOnline(true);
  localStorage.clear();
});

describe('AuthProvider (офлайн-сессия)', () => {
  it('в офлайне с истёкшим JWT сохраняет сессию и обновляет токен при возврате сети', async () => {
    const seededKey = seedExpiredLocalSession();
    expect(seededKey).toBe('sb-avtorstudio-auth-token');

    setOnline(false);
    getSession.mockResolvedValue({ data: { session: null }, error: { message: 'Failed to fetch', status: 0 } });

    await act(async () => {
      root.render(createElement(AuthProvider, null, createElement(Probe)));
    });

    expect(latestAuth.initializing).toBe(false);
    expect(latestAuth.isOfflineSession).toBe(true);
    expect(latestAuth.user?.id).toBe('offline-user-1');
    expect(latestAuth.sessionExpired).toBe(false);

    // GoTrue выбросил SIGNED_OUT в офлайне — не выкидываем пользователя
    await act(async () => {
      authListener?.('SIGNED_OUT', null);
    });
    expect(latestAuth.isOfflineSession).toBe(true);
    expect(latestAuth.user?.id).toBe('offline-user-1');

    // Возвращается сеть → refreshSession возвращает свежий токен
    const freshSession = {
      access_token: 'fresh-jwt',
      refresh_token: 'refresh-2',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: 'offline-user-1', email: 'author@example.com' },
    } as unknown as Session;
    refreshSession.mockResolvedValue({ data: { session: freshSession }, error: null });

    setOnline(true);
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      await Promise.resolve();
    });

    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(latestAuth.isOfflineSession).toBe(false);
    expect(latestAuth.session?.access_token).toBe('fresh-jwt');
  });

  it('явный signOut очищает локальный офлайн-кэш глав', async () => {
    const validSession = {
      access_token: 'ok-jwt',
      refresh_token: 'r1',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: 'u-signout', email: 'a@b.c' },
    } as unknown as Session;
    getSession.mockResolvedValue({ data: { session: validSession }, error: null });
    await putCachedChapterContent({
      id: 'ch-secret',
      bookId: 'b1',
      content: '<p>Приватная глава</p>',
      updatedAt: 'v1',
      cachedAt: 1,
    });

    await act(async () => {
      root.render(createElement(AuthProvider, null, createElement(Probe)));
    });
    await act(async () => {
      await latestAuth.signOut();
    });

    expect(await getCachedChapterContent('ch-secret')).toBeNull();
  });
});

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
      signOut: (...args: unknown[]) => signOutMock(...args),
      onAuthStateChange: (cb: (event: string, session: Session | null) => void) => {
        authListener = cb;
        return { data: { subscription: { unsubscribe: () => { authListener = null; } } } };
      },
    },
  },
}));

vi.mock('./ambientSound', () => ({ stopAmbientSound: vi.fn() }));

import { AuthProvider, useAuth } from './auth';
import { clearOfflineStore, getCachedChapterContent, listOutboxItems, putCachedChapterContent, registerUnsavedProbe, upsertOutboxItem } from './offlineStore';
import { readDraft, writeDraft } from './chapterDrafts';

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
    // Только этот браузер: по умолчанию supabase-js отзывает сеансы на всех устройствах.
    expect(signOutMock).toHaveBeenCalledWith({ scope: 'local' });
  });
});

describe('signOut при неотправленном тексте', () => {
  const session = {
    access_token: 'ok-jwt',
    refresh_token: 'r1',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: 'u-unsent', email: 'a@b.c' },
  } as unknown as Session;

  async function start() {
    getSession.mockResolvedValue({ data: { session }, error: null });
    await act(async () => {
      root.render(createElement(AuthProvider, null, createElement(Probe)));
    });
  }

  const queueScene = () => upsertOutboxItem({
    id: 'draft:s1', kind: 'draft_update', entityId: 's1', bookId: 'b1',
    patch: { content: '<p>только здесь</p>' }, baseUpdatedAt: null, queuedAt: 1,
  });

  async function beginSignOut() {
    let done: Promise<void> | undefined;
    await act(async () => { done = latestAuth.signOut(); await new Promise((r) => setTimeout(r, 20)); });
    return () => done!;
  }

  async function click(label: string) {
    const button = [...container.querySelectorAll('button')].find((b) => b.textContent === label);
    expect(button, `кнопка «${label}»`).toBeDefined();
    await act(async () => { button!.click(); });
  }

  it('спрашивает и при отмене ничего не удаляет', async () => {
    await start();
    await queueScene();
    const finished = await beginSignOut();

    expect(signOutMock).not.toHaveBeenCalled();
    await click('Отмена');
    await act(finished);

    expect(signOutMock).not.toHaveBeenCalled();
    expect(await listOutboxItems()).toHaveLength(1);
  });

  it('после подтверждения выходит и очищает очередь', async () => {
    await start();
    await queueScene();
    const finished = await beginSignOut();
    await click('Выйти и удалить');
    await act(finished);

    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(await listOutboxItems()).toHaveLength(0);
  });

  it('правка, ждущая отправки только в памяти, тоже повод спросить', async () => {
    await start();
    const unregister = registerUnsavedProbe(() => true);
    try {
      const finished = await beginSignOut();
      await click('Отмена');
      await act(finished);
      expect(signOutMock).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
  });

  it('локальный черновик главы без очереди тоже повод спросить', async () => {
    await start();
    writeDraft('ch1', '<p>черновик</p>', null);
    const finished = await beginSignOut();
    await click('Отмена');
    await act(finished);

    expect(readDraft('ch1')?.content).toBe('<p>черновик</p>');
  });
});

// Вторая вкладка — вторая копия offlineStore: память и счётчик стираний свои, хранилище общее.
describe('выход и другие вкладки', () => {
  const session = {
    access_token: 'ok-jwt',
    refresh_token: 'r1',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: 'u-tabs', email: 'a@b.c' },
  } as unknown as Session;

  async function openOtherTab() {
    vi.resetModules();
    return import('./offlineStore');
  }

  async function start() {
    getSession.mockResolvedValue({ data: { session }, error: null });
    await act(async () => {
      root.render(createElement(AuthProvider, null, createElement(Probe)));
    });
  }

  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it('спрашивает о тексте, который есть только в памяти другой вкладки', async () => {
    const other = await openOtherTab();
    const unregister = other.registerUnsavedProbe(() => true);
    await start();
    let done: Promise<void> | undefined;
    await act(async () => { done = latestAuth.signOut(); await wait(500); });

    const cancel = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Отмена');
    expect(cancel).toBeDefined();
    await act(async () => { cancel!.click(); await done; });
    expect(signOutMock).not.toHaveBeenCalled();
    unregister();
  });

  it('после выхода другая вкладка стирает свои очереди и помечает начатые запросы', async () => {
    const other = await openOtherTab();
    const cancelQueue = vi.fn();
    other.registerOfflineClearHook(cancelQueue);
    const stopListening = other.onSignOutElsewhere(() => { void other.clearOfflineStore(); });
    const wiped = other.watchOfflineWipe();
    await start();

    await act(async () => { await latestAuth.signOut(); await wait(50); });

    expect(cancelQueue).toHaveBeenCalled();
    expect(wiped()).toBe(true);
    stopListening();
  });

  it('выход в другой вкладке выводит и эту и стирает её данные', async () => {
    const other = await openOtherTab();
    await start();
    writeDraft('ch1', '<p>черновик</p>', null);

    await act(async () => { other.announceSignOut(); await wait(50); });

    expect(latestAuth.session).toBeNull();
    expect(latestAuth.sessionExpired).toBe(false);
    expect(readDraft('ch1')).toBeNull();
  });

  // B-47: вкладку, замороженную браузером, будит старое «signed-out», когда в соседней уже новый сеанс.
  const jwtOf = (sessionId: string) =>
    `h.${btoa(JSON.stringify({ session_id: sessionId })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.s`;
  const sessionWith = (sessionId: string) => ({ ...session, access_token: jwtOf(sessionId) }) as unknown as Session;
  const storeSession = (value: Session) => localStorage.setItem('sb-avtorstudio-auth-token', JSON.stringify(value));

  it('запоздалое «signed-out» от прежнего сеанса не стирает данные нового', async () => {
    const other = await openOtherTab();
    getSession.mockResolvedValue({ data: { session: sessionWith('old') }, error: null });
    await act(async () => { root.render(createElement(AuthProvider, null, createElement(Probe))); });
    storeSession(sessionWith('new'));
    writeDraft('ch1', '<p>новый сеанс</p>', null);

    await act(async () => { other.announceSignOut('old'); await wait(50); });

    expect(latestAuth.session).not.toBeNull();
    expect(readDraft('ch1')?.content).toBe('<p>новый сеанс</p>');
  });

  it('«signed-out» текущего сеанса по-прежнему выводит и стирает данные', async () => {
    const other = await openOtherTab();
    getSession.mockResolvedValue({ data: { session: sessionWith('same') }, error: null });
    await act(async () => { root.render(createElement(AuthProvider, null, createElement(Probe))); });
    storeSession(sessionWith('same'));
    writeDraft('ch1', '<p>черновик</p>', null);

    await act(async () => { other.announceSignOut('same'); await wait(50); });

    expect(latestAuth.session).toBeNull();
    expect(readDraft('ch1')).toBeNull();
  });

  it('двойной вызов signOut выходит один раз, а signingOut показывает «занято»', async () => {
    await start();
    let release!: () => void;
    signOutMock.mockReturnValue(new Promise((resolve) => { release = () => resolve({}); }));

    let first!: Promise<void>;
    let second!: Promise<void>;
    await act(async () => { first = latestAuth.signOut(); second = latestAuth.signOut(); await wait(1200); });
    expect(latestAuth.signingOut).toBe(true);
    await act(async () => { release(); await Promise.all([first, second]); });

    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(latestAuth.signingOut).toBe(false);
  });
});

describe('выход, когда supabase-js не удаляет сессию', () => {
  it('пока supabase-js пытается обновить токен, ничего не стёрто', async () => {
    const key = seedExpiredLocalSession();
    getSession.mockResolvedValue({ data: { session: null }, error: null });
    await act(async () => {
      root.render(createElement(AuthProvider, null, createElement(Probe)));
    });
    writeDraft('ch1', '<p>черновик</p>', null);
    seedExpiredLocalSession();
    let fail!: () => void;
    getSession.mockReturnValue(new Promise((resolve) => {
      fail = () => resolve({ data: { session: null }, error: { message: 'Failed to fetch', status: 0 } });
    }));

    let done: Promise<void> | undefined;
    await act(async () => { done = latestAuth.signOut(); await new Promise((r) => setTimeout(r, 20)); });
    const leave = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Выйти и удалить');
    await act(async () => { leave!.click(); });

    // Закрыть вкладку сейчас — и всё на месте.
    expect(readDraft('ch1')).not.toBeNull();
    expect(localStorage.getItem(key)).not.toBeNull();

    await act(async () => { fail(); await done; });
    expect(readDraft('ch1')).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
  });

  it.each([['без сети', false], ['сеть есть, сервер не отвечает', true]])('%s: выходит целиком', async (_name, online) => {
    const key = seedExpiredLocalSession();
    setOnline(false);
    getSession.mockResolvedValue({ data: { session: null }, error: { message: 'Failed to fetch', status: 0 } });
    await act(async () => {
      root.render(createElement(AuthProvider, null, createElement(Probe)));
    });
    expect(latestAuth.isOfflineSession).toBe(true);

    setOnline(online);
    // Как auth-js с просроченным токеном без связи: ошибка, сессия на месте, события нет.
    signOutMock.mockResolvedValue({ error: { message: 'Failed to fetch', status: 0 } });
    await act(async () => { await latestAuth.signOut(); });

    expect(localStorage.getItem(key)).toBeNull();
    expect(latestAuth.session).toBeNull();
    expect(latestAuth.isOfflineSession).toBe(false);
  });
});

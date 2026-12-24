// @vitest-environment jsdom
// Проба Pro включается без нажатия: один вызов, только со своей книгой, и сама ничего не рисует.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({ startAutoTrial: vi.fn(), profile: {} as Record<string, unknown>, offlineSession: false }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1' }, isOfflineSession: api.offlineSession }) }));
vi.mock('../lib/profiles', async (original) => ({
  ...await original<typeof import('../lib/profiles')>(),
  getProfile: () => Promise.resolve(api.profile),
  startAutoTrial: () => api.startAutoTrial(),
}));

import { QUERY_KEYS } from '../lib/queries';
import { AutoTrial } from './AutoTrial';

const free = { user_id: 'u1', plan: 'free', plan_expires_at: null, trial_started_at: null, trial_ends_at: null, trial_used: false };
const trial = { trial_started_at: '2040-01-01T00:00:00Z', trial_ends_at: '2040-01-08T00:00:00Z', trial_used: true };
const book = (over = {}) => ({ id: 'b1', user_id: 'u1', is_sample: false, words: 0, imported_words: 0, ...over });

let root: Root;
let host: HTMLDivElement;
let client: QueryClient;

async function open(path: string, theBook: object, profile: object = free) {
  api.profile = { ...profile };
  client.setQueryData(QUERY_KEYS.profile('u1'), profile);
  client.setQueryData(QUERY_KEYS.book('b1'), theBook);
  client.setQueryData(QUERY_KEYS.books('u1'), [theBook]);
  await act(async () => {
    root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><AutoTrial /></MemoryRouter></QueryClientProvider>);
  });
}
const setWords = (words: number) => act(async () => { client.setQueryData(QUERY_KEYS.book('b1'), book({ words })); await new Promise((r) => setTimeout(r, 5)); });

beforeEach(() => {
  host = document.createElement('div');
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  api.offlineSession = false;
  api.startAutoTrial.mockReset().mockImplementation(() => { api.profile = { ...free, ...trial }; return Promise.resolve(trial); });
});
afterEach(() => { act(() => root.unmount()); client.clear(); vi.restoreAllMocks(); });

describe('AutoTrial', () => {
  it('включает пробу на 500-м слове прямо в редакторе, один раз и молча', async () => {
    await open('/books/b1/editor', book({ words: 499 }));
    expect(api.startAutoTrial).not.toHaveBeenCalled();
    await setWords(500);
    await setWords(501);
    expect(api.startAutoTrial).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(QUERY_KEYS.profile('u1'))).toMatchObject(trial);
    expect(host.innerHTML).toBe('');
  });

  it('включает на полке тем, у кого текст уже был', async () => {
    await open('/books', book({ words: 800 }));
    expect(api.startAutoTrial).toHaveBeenCalledTimes(1);
  });

  it('сервер ответил «рано» или сбоем: спрашивает снова после следующего сохранения', async () => {
    api.startAutoTrial.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('network'));
    await open('/books/b1/editor', book({ words: 500 }));
    await setWords(510);
    await setWords(520);
    expect(api.startAutoTrial).toHaveBeenCalledTimes(3);
    expect(client.getQueryData(QUERY_KEYS.profile('u1'))).toMatchObject(trial);
  });

  it.each([
    ['чужая книга', '/books/b1/editor', book({ words: 900, user_id: 'other' }), free],
    ['учебная книга', '/books/b1/editor', book({ words: 900, is_sample: true }), free],
    ['проба уже была', '/books', book({ words: 900 }), { ...free, trial_used: true }],
    ['истёкший Pro', '/books', book({ words: 900 }), { ...free, plan: 'pro', plan_expires_at: '2020-01-01T00:00:00Z' }],
    ['страница вне книг', '/profile', book({ words: 900 }), free],
  ])('%s: не вызывается', async (_name, path, theBook, profile) => {
    await open(path, theBook, profile);
    expect(api.startAutoTrial).not.toHaveBeenCalled();
  });

  it('без сети и в офлайн-сессии ждёт', async () => {
    api.offlineSession = true;
    await open('/books', book({ words: 900 }));
    expect(api.startAutoTrial).not.toHaveBeenCalled();
    api.offlineSession = false;
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => root.unmount()); root = createRoot(host);
    await open('/books', book({ words: 900 }));
    expect(api.startAutoTrial).not.toHaveBeenCalled();
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(api.startAutoTrial).toHaveBeenCalledTimes(1);
  });
});

// @vitest-environment jsdom
// Открытую главу переписали не здесь (другая вкладка, другое устройство): чистый редактор берёт
// новый текст и новую точку отсчёта, редактор с несохранённой правкой только предупреждает (B-49).
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ChapterMeta, ChapterPatch } from './chapters';

vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: { access_token: 't' } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
  },
}));

type ServerState = { content: string; updated_at: string };
const updateChapterMeta = vi.fn<(id: string, patch: ChapterPatch, expected?: string | null) => Promise<ChapterMeta | null>>();
const getChapterStateIfChanged = vi.fn<(id: string, since: string) => Promise<ServerState | null>>();
vi.mock('./chapters', async (orig) => ({
  ...(await orig<typeof import('./chapters')>()),
  updateChapterMeta: (id: string, patch: ChapterPatch, expected?: string | null) => updateChapterMeta(id, patch, expected),
  getChapterStateIfChanged: (id: string, since: string) => getChapterStateIfChanged(id, since),
}));
vi.mock('./versions', () => ({ createVersion: () => Promise.resolve() }));
vi.mock('./crossrefs', () => ({
  listMatchableCharacters: () => Promise.resolve([]),
  syncBacklinks: () => Promise.resolve(),
}));
vi.mock('./books', async (orig) => ({
  ...(await orig<typeof import('./books')>()),
  recordWritingProgress: () => Promise.resolve(0),
}));

import { useChapterAutosave, type ChapterAutosave } from './useChapterAutosave';
import { QUERY_KEYS } from './queries';
import { clearOfflineStore } from './offlineStore';

const meta = (updated_at: string): ChapterMeta => ({
  id: 'c1', book_id: 'b1', user_id: 'u1', title: 'Глава', position: 0, synopsis: '',
  words: 1, status: 'draft', created_at: '2026-01-01T00:00:00Z', updated_at,
});

const OLD = '<p>Текст</p>';
const THEIRS = '<p>Текст из другой вкладки</p>';

let root: Root;
let api: ChapterAutosave;
let qc: QueryClient;

function Harness() {
  api = useChapterAutosave({ bookId: 'b1', userId: 'u1', isPro: true });
  return null;
}

beforeEach(async () => {
  vi.useFakeTimers();
  localStorage.clear();
  await clearOfflineStore();
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
  updateChapterMeta.mockReset().mockResolvedValue(meta('v3'));
  getChapterStateIfChanged.mockReset().mockResolvedValue({ content: THEIRS, updated_at: 'v2' });
  qc = new QueryClient();
  qc.setQueryData(QUERY_KEYS.chapters('b1'), [meta('v1')]);
  qc.setQueryData(QUERY_KEYS.chapterContent('c1'), { id: 'c1', content: OLD, updatedAt: 'v1' });
  root = createRoot(document.createElement('div'));
  act(() => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(Harness))); });
  act(() => { api.trackShownChapter('c1', { content: OLD, updatedAt: 'v1' }); });
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

const refresh = (show: (content: string) => boolean) => act(() => api.refreshShownChapter('c1', show));
const type = (content: string) => act(() => { api.scheduleContent('c1', content); });
/** Отправляет очередь и возвращает updated_at, с условием на который ушла запись. */
const sentBase = async () => {
  await act(async () => { await api.flush(); });
  return updateChapterMeta.mock.calls.at(-1)?.[2];
};

describe('главу переписали не здесь', () => {
  it('ничего не набрано: редактор берёт новый текст, и следующая правка пишется поверх него', async () => {
    const show = vi.fn(() => true);
    await refresh(show);

    expect(show).toHaveBeenCalledExactlyOnceWith(THEIRS);
    expect(getChapterStateIfChanged).toHaveBeenCalledWith('c1', 'v1');
    expect(qc.getQueryData(QUERY_KEYS.chapterContent('c1'))).toEqual({ id: 'c1', content: THEIRS, updatedAt: 'v2' });
    expect(qc.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters('b1'))?.[0].words).toBe(4);
    expect(api.notice).toContain('Текст главы обновлён');

    type('<p>Текст из другой вкладки и отсюда</p>');
    expect(await sentBase()).toBe('v2');
  });

  it('ждёт отправки только название — текст всё равно берётся', async () => {
    act(() => { api.schedule('c1', { title: 'Новое название' }); });
    const show = vi.fn(() => true);
    await refresh(show);
    expect(show).toHaveBeenCalledExactlyOnceWith(THEIRS);
  });

  it('набранное ещё не отправлено: текст не заменяется, автор предупреждён', async () => {
    type('<p>Текст отсюда</p>');
    const show = vi.fn(() => true);
    await refresh(show);

    expect(show).not.toHaveBeenCalled();
    expect(api.notice).toContain('изменили в другом окне');
    // Точка отсчёта прежняя: при отправке чужой вариант уйдёт в «Версии», а не пропадёт.
    expect(await sentBase()).toBe('v1');
  });

  it('набирать начали, пока шёл запрос: ответ не трогает редактор', async () => {
    let reply!: (state: ServerState) => void;
    getChapterStateIfChanged.mockImplementationOnce(() => new Promise((resolve) => { reply = resolve; }));
    const show = vi.fn(() => true);
    let done!: Promise<void>;
    await act(async () => { done = api.refreshShownChapter('c1', show); });
    type('<p>Текст отсюда</p>');
    await act(async () => { reply({ content: THEIRS, updated_at: 'v2' }); await done; });

    expect(show).not.toHaveBeenCalled();
    expect(await sentBase()).toBe('v1');
  });

  it('сдвинулся только updated_at: редактор не трогается, точка отсчёта новая', async () => {
    getChapterStateIfChanged.mockResolvedValue({ content: OLD, updated_at: 'v2' });
    const show = vi.fn(() => true);
    await refresh(show);

    expect(show).not.toHaveBeenCalled();
    expect(api.notice).toBeNull();
    type('<p>Текст отсюда</p>');
    expect(await sentBase()).toBe('v2');
  });

  it('редактор текст не принял: точка отсчёта прежняя', async () => {
    await refresh(() => false);
    type('<p>Текст отсюда</p>');
    expect(await sentBase()).toBe('v1');
  });

  it('два сигнала подряд: второй смотрит уже от нового текста и берёт самый свежий', async () => {
    const LATEST = '<p>Самый свежий</p>';
    getChapterStateIfChanged
      .mockResolvedValueOnce({ content: THEIRS, updated_at: 'v2' })
      .mockResolvedValueOnce({ content: LATEST, updated_at: 'v3' });
    const show = vi.fn((_content: string) => true);
    await act(async () => {
      await Promise.all([api.refreshShownChapter('c1', show), api.refreshShownChapter('c1', show)]);
    });

    expect(getChapterStateIfChanged.mock.calls.map((c) => c[1])).toEqual(['v1', 'v2']);
    expect(show).toHaveBeenLastCalledWith(LATEST);
  });

  it('без сети не спрашивает; ошибка запроса не выходит наружу', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true, writable: true });
    await refresh(() => true);
    expect(getChapterStateIfChanged).not.toHaveBeenCalled();

    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
    getChapterStateIfChanged.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(refresh(() => true)).resolves.not.toThrow();
  });
});

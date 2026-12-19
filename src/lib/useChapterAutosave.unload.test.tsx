// @vitest-environment jsdom
// Закрытие вкладки: keepalive-отправка несохранённого текста (beforeunload).
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ChapterMeta, ChapterPatch } from './chapters';

vi.mock('./config', () => ({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon-key' }));
vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: { access_token: 'tok' } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
  },
}));
const updateChapterMeta = vi.fn<(id: string, patch: ChapterPatch, expected?: string | null) => Promise<ChapterMeta | null>>();
const createChapterMock = vi.fn<(...a: unknown[]) => Promise<unknown>>();
vi.mock('./chapters', async (orig) => ({
  ...(await orig<typeof import('./chapters')>()),
  updateChapterMeta: (id: string, patch: ChapterPatch, expected?: string | null) => updateChapterMeta(id, patch, expected),
  createChapter: (...a: unknown[]) => createChapterMock(...a),
  getChapterState: () => Promise.resolve(null),
}));
const storage = vi.hoisted(() => ({ persistent: true }));
vi.mock('./offlineStore', async (orig) => ({
  ...(await orig<typeof import('./offlineStore')>()),
  isOfflineStoragePersistent: () => storage.persistent,
}));
vi.mock('./versions', () => ({ createVersion: () => Promise.resolve() }));
vi.mock('./crossrefs', () => ({
  listMatchableCharacters: () => Promise.resolve([]),
  syncBacklinks: () => Promise.resolve(),
}));
const updateDraftScene = vi.fn<(id: string, patch: unknown) => Promise<unknown>>();
vi.mock('./draftScenes', () => ({
  updateDraftScene: (id: string, patch: unknown) => updateDraftScene(id, patch),
  createDraftScene: () => Promise.resolve({}),
}));

import { useChapterAutosave, type ChapterAutosave } from './useChapterAutosave';
import { QUERY_KEYS } from './queries';
import { clearOfflineStore, upsertOutboxItem } from './offlineStore';
import { offlineChapters } from './offlineEntities';

const meta = (id: string, updated_at: string): ChapterMeta => ({
  id, book_id: 'b1', user_id: 'u1', title: 'Глава', position: 0, synopsis: '',
  words: 0, status: 'draft', created_at: '2026-01-01T00:00:00Z', updated_at,
});

let root: Root;
let api: ChapterAutosave;
let qc: QueryClient;
let fetchSpy: MockInstance<typeof fetch>;

function Harness() {
  api = useChapterAutosave({ bookId: 'b1', userId: 'u1', isPro: true });
  return null;
}

const setOnline = (v: boolean) => Object.defineProperty(navigator, 'onLine', { value: v, configurable: true, writable: true });
const fire = () => {
  const e = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(e);
  return e;
};
const patchCalls = () => fetchSpy.mock.calls.filter(([, init]) => init?.method === 'PATCH');

beforeEach(async () => {
  vi.useFakeTimers();
  localStorage.clear();
  await clearOfflineStore();
  setOnline(true);
  storage.persistent = true;
  updateChapterMeta.mockReset();
  createChapterMock.mockReset();
  updateDraftScene.mockReset();
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
  qc = new QueryClient();
  qc.setQueryData(QUERY_KEYS.chapters('b1'), [meta('c1', 'v1')]);
  root = createRoot(document.createElement('div'));
  act(() => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(Harness))); });
  await act(async () => { await Promise.resolve(); });
});

afterEach(() => {
  act(() => root.unmount());
  fetchSpy.mockRestore();
  vi.useRealTimers();
});

describe('beforeunload: keepalive', () => {
  it('без несохранённого — ничего не отправляет и не показывает диалог', () => {
    const e = fire();
    expect(patchCalls()).toHaveLength(0);
    expect(e.defaultPrevented).toBe(false);
  });

  it('несохранённый текст главы и сцены уходит keepalive PATCH, диалог показывается', () => {
    act(() => {
      api.scheduleContent('c1', '<p>текст</p>');
      api.scheduleDraft('d1', { content: '<p>сцена</p>' });
    });
    const e = fire();
    const calls = patchCalls();
    expect(calls.map(([u]) => String(u))).toEqual([
      'https://x.supabase.co/rest/v1/chapters?id=eq.c1&updated_at=eq.v1',
      'https://x.supabase.co/rest/v1/draft_scenes?id=eq.d1',
    ]);
    expect(calls[0][1]).toMatchObject({
      method: 'PATCH',
      keepalive: true,
      body: JSON.stringify({ content: '<p>текст</p>', words: 1 }),
      headers: { Authorization: 'Bearer tok', apikey: 'anon-key', Prefer: 'return=minimal' },
    });
    expect(e.defaultPrevented).toBe(true);
  });

  it('офлайн при исправном локальном хранилище: без запросов и без диалога', () => {
    setOnline(false);
    act(() => api.scheduleContent('c1', '<p>текст</p>'));
    const e = fire();
    expect(patchCalls()).toHaveLength(0);
    expect(e.defaultPrevented).toBe(false);
  });

  it('офлайн без локального хранилища: закрытие спрашивает подтверждение', () => {
    storage.persistent = false;
    setOnline(false);
    act(() => api.scheduleContent('c1', '<p>текст</p>'));
    expect(fire().defaultPrevented).toBe(true);
  });

  it('глава ждёт chapter_create: keepalive PATCH не шлётся, текст остаётся в очереди', async () => {
    setOnline(false);
    await upsertOutboxItem({
      id: offlineChapters.key('new1'),
      kind: 'chapter_create',
      entityId: 'new1',
      bookId: 'b1',
      payload: { id: 'new1', title: 'Новая', position: 1, content: '', words: 0, status: 'draft', synopsis: '' },
      queuedAt: 1,
    });
    createChapterMock.mockReturnValue(new Promise(() => {})); // создание «висит» в полёте
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      setOnline(true);
      await vi.advanceTimersByTimeAsync(50);
    });
    act(() => api.scheduleContent('c1', '<p>обычная</p>'));
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    const e = fire();
    const urls = patchCalls().map(([u]) => String(u));
    expect(urls.some((u) => u.includes('id=eq.new1'))).toBe(false);
    expect(urls.some((u) => u.includes('id=eq.c1'))).toBe(true);
    expect(e.defaultPrevented).toBe(true);
    expect(api.hasUnsaved()).toBe(true);
  });

  // T-39: немедленная перезагрузка после ввода сохраняет HTML и порядок абзацев без сдвига строки.
  it('немедленная перезагрузка после правки в середине главы сохраняет HTML и абзац без смещения', () => {
    const before = Array.from({ length: 20 }, (_, i) => `<p>[Абзац ${i + 1}] Текст абзаца ${i + 1}.</p>`).join('');
    const edited = before.replace(
      '<p>[Абзац 10] Текст абзаца 10.</p>',
      '<p>[Абзац 10] Текст абзаца 10. Контрольная строка.</p>',
    );
    act(() => api.scheduleContent('c1', edited));
    fire();

    const calls = patchCalls();
    expect(calls).toHaveLength(1);
    const body = JSON.parse(String(calls[0][1]?.body)) as { content: string };
    expect(body.content).toBe(edited);
    expect(body.content).toContain('<p>[Абзац 10] Текст абзаца 10. Контрольная строка.</p><p>[Абзац 11]');

    const rawDraft = localStorage.getItem('as-draft:c1');
    expect(rawDraft).not.toBeNull();
    const draft = JSON.parse(rawDraft!) as { content: string; base: string | null };
    expect(draft.content).toBe(edited);
    expect(draft.base).toBe('v1');
  });
});

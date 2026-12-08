import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';

vi.mock('./config', () => ({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon-key' }));
vi.mock('./supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } }));
vi.mock('./versions', () => ({ createVersion: vi.fn() }));
vi.mock('./offlineStore', () => ({ recordOfflineConflict: vi.fn() }));
vi.mock('./draftScenes', () => ({ createDraftScene: vi.fn(), updateDraftScene: vi.fn() }));

import {
  KEEPALIVE_BUDGET,
  buildChapterPatchRequest,
  buildDraftPatchRequest,
  isGuardedPatch,
  sendKeepalivePatches,
} from './chapterSync';

let fetchSpy: MockInstance<typeof fetch>;
beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
});
afterEach(() => fetchSpy.mockRestore());

const headers = (token: string) => ({
  'Content-Type': 'application/json',
  apikey: 'anon-key',
  Authorization: `Bearer ${token}`,
  Prefer: 'return=minimal',
});

describe('buildChapterPatchRequest', () => {
  it('текст: PATCH с блокировкой по updated_at, заголовки и тело как у обычного запроса', () => {
    const patch = { content: '<p>Привет</p>', words: 1 };
    const req = buildChapterPatchRequest('c1', patch, '2026-01-01T00:00:00+00:00', 'tok');
    expect(req.url).toBe(
      `https://x.supabase.co/rest/v1/chapters?id=eq.c1&updated_at=eq.${encodeURIComponent('2026-01-01T00:00:00+00:00')}`,
    );
    expect(req.init).toEqual({ method: 'PATCH', headers: headers('tok'), body: JSON.stringify(patch), keepalive: true });
  });

  it('метаданные без текста пишутся без условия, даже если база известна', () => {
    const req = buildChapterPatchRequest('c1', { title: 'Новое' }, 'v1', 'tok');
    expect(req.url).toBe('https://x.supabase.co/rest/v1/chapters?id=eq.c1');
    expect(isGuardedPatch({ title: 'Новое' })).toBe(false);
    expect(isGuardedPatch({ content: '' })).toBe(true);
  });

  it('текст без известной базы — без условия', () => {
    expect(buildChapterPatchRequest('c1', { content: 'x' }, null, 'tok').url)
      .toBe('https://x.supabase.co/rest/v1/chapters?id=eq.c1');
  });

  it('сцена: текст пишется с блокировкой по updated_at', () => {
    const req = buildDraftPatchRequest('d1', { content: 'x' }, 'v1', 'tok');
    expect(req.url).toBe('https://x.supabase.co/rest/v1/draft_scenes?id=eq.d1&updated_at=eq.v1');
    expect(req.init).toEqual({ method: 'PATCH', headers: headers('tok'), body: '{"content":"x"}', keepalive: true });
  });

  it('сцена: название без текста пишется без условия', () => {
    expect(buildDraftPatchRequest('d1', { title: 'Новое' }, 'v1', 'tok').url)
      .toBe('https://x.supabase.co/rest/v1/draft_scenes?id=eq.d1');
  });
});

describe('sendKeepalivePatches', () => {
  it('отправляет главы и сцены keepalive-запросами', () => {
    const sent = sendKeepalivePatches({
      token: 'tok',
      chapters: [{ id: 'c1', patch: { content: 'a' }, baseUpdatedAt: 'v1' }],
      drafts: [{ id: 'd1', patch: { content: 'b' } }],
    });
    expect(sent).toBe(2);
    expect(fetchSpy.mock.calls.map(([url]) => String(url))).toEqual([
      'https://x.supabase.co/rest/v1/chapters?id=eq.c1&updated_at=eq.v1',
      'https://x.supabase.co/rest/v1/draft_scenes?id=eq.d1',
    ]);
    expect(fetchSpy.mock.calls.every(([, init]) => init?.keepalive === true)).toBe(true);
  });

  it('глава, ждущая chapter_create, пропускается: строки на сервере ещё нет', () => {
    const sent = sendKeepalivePatches({
      token: 'tok',
      chapters: [
        { id: 'new', patch: { content: 'a' }, baseUpdatedAt: null, queuedCreate: true },
        { id: 'c1', patch: { content: 'b' }, baseUpdatedAt: 'v1' },
      ],
      drafts: [],
    });
    expect(sent).toBe(1);
    expect(String(fetchSpy.mock.calls[0][0])).toContain('id=eq.c1');
  });

  it('бюджет: слишком большое тело пропускается без списания, остальные уходят', () => {
    const big = 'я'.repeat(KEEPALIVE_BUDGET / 2); // тело > бюджета
    const sent = sendKeepalivePatches({
      token: 'tok',
      chapters: [
        { id: 'big', patch: { content: big }, baseUpdatedAt: null },
        { id: 'c1', patch: { content: 'мало' }, baseUpdatedAt: null },
      ],
      drafts: [{ id: 'd1', patch: { content: 'мало' } }],
    });
    expect(sent).toBe(2);
    expect(fetchSpy.mock.calls.map(([url]) => String(url))).not.toContainEqual(expect.stringContaining('id=eq.big'));
  });

  it('бюджет общий для глав и сцен', () => {
    const body = 'x'.repeat(20_000); // ~40 КБ с учётом ×2
    const sent = sendKeepalivePatches({
      token: 'tok',
      chapters: [{ id: 'c1', patch: { content: body }, baseUpdatedAt: null }],
      drafts: [{ id: 'd1', patch: { content: body } }],
    });
    expect(sent).toBe(1);
  });

  it('сетевая ошибка keepalive не приводит к необработанному отказу', async () => {
    fetchSpy.mockRejectedValue(new Error('net'));
    expect(() => sendKeepalivePatches({
      token: 'tok', chapters: [{ id: 'c1', patch: { content: 'a' }, baseUpdatedAt: null }], drafts: [],
    })).not.toThrow();
    await Promise.resolve();
  });
});

// @vitest-environment jsdom
// Перенос свободной сцены в книгу: настоящие useChapterWorkspace, useOutlineMutations, роутер и
// кэш; подменена только сеть. Без `act`: он склеивает обновления и прячет порядок, в котором
// браузер их применяет (кэш — срочно, смена URL — переходом, который рендер редактора прерывает).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import type { ChapterMeta } from './chapters';
import type { DraftScene } from './draftScenes';

vi.mock('./supabase', () => ({ supabase: {}, ensureAuthReady: vi.fn() }));
vi.mock('./auth', () => ({ useIsOfflineSession: () => false }));

vi.mock('./useChapterAutosave', () => ({
  useChapterAutosave: () => ({
    flush: () => Promise.resolve(),
    flushDraft: () => Promise.resolve(),
    cancelDraft: () => {},
    cancelChapter: () => {},
    rebase: () => {},
  }),
}));
vi.mock('./useChapterSession', () => ({
  useChapterSession: () => ({ content: '', ready: true, onEdit: () => {}, skipSwitchSnapshot: () => () => {} }),
}));

const network = vi.hoisted(() => ({ insert: vi.fn(), convert: vi.fn() }));
vi.mock('./draftScenes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./draftScenes')>()),
  insertDraftSceneIntoChapter: network.insert,
  convertDraftSceneToChapter: network.convert,
}));

import { useChapterWorkspace } from './useChapterWorkspace';
import { QUERY_KEYS } from './queries';

const ch = (id: string, position: number): ChapterMeta => ({
  id, book_id: 'b1', user_id: 'u1', title: id, position, synopsis: '', words: 1, status: 'draft',
  created_at: 'x', updated_at: 'x',
});
const BOOK = [ch('c1', 0), ch('c2', 1), ch('c3', 2)];
const SCENE = { id: 'd1', book_id: 'b1', content: '<p>s</p>' } as DraftScene;

let root: Root;
let ws: ReturnType<typeof useChapterWorkspace>;
let search = '';
let navigate: NavigateFunction;
let qc: QueryClient;

/** Кусок экрана, который рендерится дольше кванта планировщика React (5 мс), как редактор. */
function SlowPart() {
  const until = performance.now() + 8;
  while (performance.now() < until) { /* занят */ }
  return null;
}

function Probe() {
  search = useLocation().search;
  navigate = useNavigate();
  const chapters = useQuery<ChapterMeta[]>({
    queryKey: QUERY_KEYS.chapters('b1'), queryFn: () => BOOK, staleTime: Infinity,
  });
  const drafts = useQuery<DraftScene[]>({
    // Перезапрос после неудачи отдаёт то, что лежит «на сервере»: сцена там осталась.
    queryKey: QUERY_KEYS.draftScenes('b1'), queryFn: () => [SCENE], staleTime: Infinity,
  });
  ws = useChapterWorkspace({
    bookId: 'b1', userId: 'u1', isPro: true, isOfflineSession: false,
    chapters: chapters.data, draftScenes: drafts.data ?? [], draftsLoaded: drafts.isSuccess, setError: () => {},
  });
  return createElement('div', null, ...[0, 1, 2, 3].map((i) => createElement(SlowPart, { key: `${search}-${i}` })));
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 300));
const params = () => new URLSearchParams(search);

async function openScene() {
  qc.setQueryData(QUERY_KEYS.chapters('b1'), BOOK);
  qc.setQueryData(QUERY_KEYS.draftScenes('b1'), [SCENE]);
  root.render(createElement(QueryClientProvider, { client: qc },
    createElement(MemoryRouter, { initialEntries: ['/books/b1/editor?draft=d1'] }, createElement(Probe))));
  await settle();
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(document.createElement('div'));
});
afterEach(() => { root.unmount(); qc.clear(); });

describe('перенос свободной сцены в книгу', () => {
  it.each(['c1', 'c2', 'c3'])('вставка в главу %s открывает именно её', async (target) => {
    network.insert.mockResolvedValue({ id: target, content: '<p>s</p>', words: 1, updated_at: 'y' });
    await openScene();
    await ws.draftActions.onInsertDraftIntoChapter('d1', target, 'end');
    await settle();
    expect(params().get('chapter')).toBe(target);
    expect(params().get('draft')).toBeNull();
  });

  it('превращение сцены в главу открывает новую главу', async () => {
    const created = ch('c9', 3);
    network.convert.mockResolvedValue({
      chapter: { ...created, content: '<p>s</p>' },
      nextChapters: [...BOOK, created],
    });
    await openScene();
    await ws.draftActions.onConvertDraftToChapter('d1', { mode: 'end' });
    await settle();
    expect(params().get('chapter')).toBe('c9');
    expect(params().get('draft')).toBeNull();
  });

  it('вставка не удалась: сцена остаётся открытой, а пропав позже — уступает первой главе', async () => {
    network.insert.mockRejectedValue(new Error('Failed to fetch'));
    await openScene();
    await ws.draftActions.onInsertDraftIntoChapter('d1', 'c2', 'end');
    await settle();
    expect(params().get('draft')).toBe('d1');

    qc.setQueryData(QUERY_KEYS.draftScenes('b1'), []);
    await settle();
    expect(params().get('chapter')).toBe('c1');
    expect(params().get('draft')).toBeNull();
  });

  it('«Назад» к уже перенесённой сцене открывает первую главу, а не пустой экран', async () => {
    network.insert.mockResolvedValue({ id: 'c2', content: '<p>s</p>', words: 1, updated_at: 'y' });
    await openScene();
    await ws.draftActions.onInsertDraftIntoChapter('d1', 'c2', 'end');
    await settle();
    navigate(-1);
    await settle();
    expect(params().get('chapter')).toBe('c1');
    expect(params().get('draft')).toBeNull();
  });
});

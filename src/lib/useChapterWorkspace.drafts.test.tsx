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
vi.mock('./auth', async (orig) => ({ ...(await orig<typeof import('./auth')>()), useIsOfflineSession: () => false }));

const spies = vi.hoisted(() => ({
  cancelDraft: vi.fn(),
  setError: vi.fn(),
  clearFailure: vi.fn(),
  scheduleDraft: vi.fn(),
  flushDraft: vi.fn(() => Promise.resolve()),
  hasUnsaved: vi.fn(() => false),
  flush: vi.fn(() => Promise.resolve()),
  schedule: vi.fn(),
}));
vi.mock('./useChapterAutosave', () => ({
  useChapterAutosave: () => ({
    flush: spies.flush,
    schedule: spies.schedule,
    flushDraft: spies.flushDraft,
    scheduleDraft: spies.scheduleDraft,
    hasUnsaved: spies.hasUnsaved,
    cancelDraft: spies.cancelDraft,
    cancelChapter: () => {},
    rebase: () => {},
  }),
}));
vi.mock('./useChapterSession', () => ({
  useChapterSession: () => ({ content: '', ready: true, onEdit: () => {}, skipSwitchSnapshot: () => () => {} }),
}));

const network = vi.hoisted(() => ({ insert: vi.fn(), convert: vi.fn() }));
// Перед превращением сцены в главу список глав читается заново.
vi.mock('./chapters', async (orig) => ({
  ...(await orig<typeof import('./chapters')>()),
  listChaptersMeta: () => Promise.resolve(BOOK),
}));
vi.mock('./draftScenes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./draftScenes')>()),
  readSceneForMove: (scene: DraftScene) => Promise.resolve(scene),
  insertDraftSceneIntoChapter: network.insert,
  convertDraftSceneToChapter: network.convert,
}));

import { useChapterWorkspace } from './useChapterWorkspace';
import { QUERY_KEYS } from './queries';
import { clearOfflineStore, removeOutboxItem, upsertOutboxItem } from './offlineStore';
import { offlineChapters, offlineDrafts } from './offlineEntities';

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
let offlineSession = false;
let qc: QueryClient;

/** Кусок экрана, который рендерится дольше кванта планировщика React (5 мс), как редактор. */
function SlowPart() {
  const until = performance.now() + 8;
  while (performance.now() < until) { /* занят */ }
  return null;
}

const setError = (message: string) => { spies.setError(message); };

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
    bookId: 'b1', userId: 'u1', isPro: true, isOfflineSession: offlineSession,
    chapters: chapters.data, draftScenes: drafts.data ?? [], draftsLoaded: drafts.isSuccess, setError, clearFailure: spies.clearFailure,
  });
  return createElement('div', null, ...[0, 1, 2, 3].map((i) => createElement(SlowPart, { key: `${search}-${i}` })));
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 300));
const params = () => new URLSearchParams(search);

async function openScene(history = ['/books/b1/editor?draft=d1']) {
  qc.setQueryData(QUERY_KEYS.chapters('b1'), BOOK);
  qc.setQueryData(QUERY_KEYS.draftScenes('b1'), [SCENE]);
  root.render(createElement(QueryClientProvider, { client: qc },
    createElement(MemoryRouter, { initialEntries: history, initialIndex: history.length - 1 }, createElement(Probe))));
  await settle();
}

beforeEach(async () => {
  vi.resetAllMocks();
  offlineSession = false;
  spies.flushDraft.mockImplementation(() => Promise.resolve());
  spies.hasUnsaved.mockImplementation(() => false);
  spies.flush.mockImplementation(() => Promise.resolve());
  await clearOfflineStore();
  localStorage.clear();
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(document.createElement('div'));
});
afterEach(() => { root.unmount(); qc.clear(); vi.restoreAllMocks(); });

const insertOk = () => network.insert.mockResolvedValue({ id: 'c3', content: '<p>s</p>', words: 1, updated_at: 'y' });
const MOVES = [
  ['вставка', () => ws.draftActions.onInsertDraftIntoChapter('d1', 'c3', 'end')],
  ['превращение', () => ws.draftActions.onConvertDraftToChapter('d1', { mode: 'end' })],
] as const;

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

  it.each(MOVES)('без сети %s не начинается: очередь сцены цела, сообщение сразу', async (_name, move) => {
    await openScene();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await move();
    expect(spies.setError).toHaveBeenCalledWith('Нет соединения с сервером. Проверьте интернет и повторите.');
    expect(spies.cancelDraft).not.toHaveBeenCalled();
    expect(network.insert).not.toHaveBeenCalled();
    expect(network.convert).not.toHaveBeenCalled();
    await settle();
    expect(params().get('draft')).toBe('d1');
  });

  it.each(MOVES)('правка сцены не дошла до сервера — %s не начинается', async (_name, move) => {
    await openScene();
    await upsertOutboxItem({
      id: offlineDrafts.key('d1'), kind: 'draft_update', entityId: 'd1', bookId: 'b1',
      patch: { content: '<p>новое</p>' }, baseUpdatedAt: null, queuedAt: 1,
    });
    await move();
    expect(spies.setError).toHaveBeenCalledWith('Сцена ещё не сохранена на сервере. Дождитесь сохранения и повторите.');
    expect(spies.cancelDraft).not.toHaveBeenCalled();
    expect(network.insert).not.toHaveBeenCalled();
    expect(network.convert).not.toHaveBeenCalled();
    expect(offlineDrafts.isQueuedSync('d1')).toBe(true);
  });

  it('«Назад» после переноса возвращает туда, где был автор до сцены', async () => {
    insertOk();
    await openScene(['/books/b1/editor?chapter=c2', '/books/b1/editor?draft=d1']);
    await ws.draftActions.onInsertDraftIntoChapter('d1', 'c3', 'end');
    await settle();
    navigate(-1);
    await settle();
    expect(params().get('chapter')).toBe('c2');
    expect(params().get('draft')).toBeNull();
  });

  it('старая запись истории с перенесённой сценой открывает главу с её текстом', async () => {
    insertOk();
    await openScene(['/books/b1/editor?draft=d1', '/books/b1/editor?chapter=c2', '/books/b1/editor?draft=d1']);
    await ws.draftActions.onInsertDraftIntoChapter('d1', 'c3', 'end');
    await settle();
    navigate(-2);
    await settle();
    expect(params().get('chapter')).toBe('c3');
    expect(params().get('draft')).toBeNull();
  });

  it('перенос не открытой сцены (меню сайдбара): «Назад» возвращает туда, где был автор', async () => {
    insertOk();
    await openScene(['/books/b1/editor?chapter=c1', '/books/b1/editor?chapter=c2']);
    await ws.draftActions.onInsertDraftIntoChapter('d1', 'c3', 'end');
    await settle();
    expect(params().get('chapter')).toBe('c3');
    navigate(-1);
    await settle();
    expect(params().get('chapter')).toBe('c2');
  });

  const queueEmptyScene = () => upsertOutboxItem({
    id: offlineDrafts.key('d1'), kind: 'draft_create', entityId: 'd1', bookId: 'b1',
    payload: { id: 'd1', title: 'Сцена 1', content: '', words: 0, position: 0 }, queuedAt: 1,
  });

  it('сцена, созданная при сбое сети, досылается перед переносом', async () => {
    insertOk();
    await openScene();
    await queueEmptyScene();
    // Первый flushDraft ничего не шлёт (правок нет), после scheduleDraft — отправляет создание.
    spies.flushDraft.mockImplementation(async () => {
      if (spies.scheduleDraft.mock.calls.length > 0) await removeOutboxItem(offlineDrafts.key('d1'));
    });
    await ws.draftActions.onInsertDraftIntoChapter('d1', 'c3', 'end');
    await settle();
    expect(spies.scheduleDraft).toHaveBeenCalledWith('d1', { title: 'Сцена 1' });
    expect(network.insert).toHaveBeenCalledTimes(1);
    expect(params().get('chapter')).toBe('c3');
  });

  it('создание так и не дошло — перенос не начинается', async () => {
    await openScene();
    await queueEmptyScene();
    await ws.draftActions.onInsertDraftIntoChapter('d1', 'c3', 'end');
    expect(spies.setError).toHaveBeenCalledWith('Сцена ещё не сохранена на сервере. Дождитесь сохранения и повторите.');
    expect(network.insert).not.toHaveBeenCalled();
  });

  it('текст главы не дошёл до сервера — вставка не начинается, иначе он затёр бы сцену', async () => {
    await openScene();
    spies.hasUnsaved.mockImplementation(() => true);
    await ws.draftActions.onInsertDraftIntoChapter('d1', 'c3', 'end');
    expect(spies.setError).toHaveBeenCalledWith('Глава ещё не сохранена на сервере. Дождитесь сохранения и повторите.');
    expect(network.insert).not.toHaveBeenCalled();
    expect(spies.cancelDraft).not.toHaveBeenCalled();
  });

  it('повторный запуск, пока перенос идёт, ничего не дублирует', async () => {
    let finish: (value: unknown) => void = () => {};
    network.insert.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    await openScene();
    const first = ws.draftActions.onInsertDraftIntoChapter('d1', 'c3', 'end');
    await settle();
    await ws.draftActions.onInsertDraftIntoChapter('d1', 'c3', 'end');
    await ws.draftActions.onConvertDraftToChapter('d1', { mode: 'end' });
    finish({ id: 'c3', content: '<p>s</p>', words: 1, updated_at: 'y' });
    await first;
    await settle();
    expect(network.insert).toHaveBeenCalledTimes(1);
    expect(network.convert).not.toHaveBeenCalled();
    expect(params().get('chapter')).toBe('c3');
  });

  it('другую сцену во время переноса не берут и объясняют почему', async () => {
    let finish: (value: unknown) => void = () => {};
    network.insert.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    await openScene();
    const first = ws.draftActions.onInsertDraftIntoChapter('d1', 'c3', 'end');
    await settle();
    await ws.draftActions.onInsertDraftIntoChapter('d2', 'c3', 'end');
    expect(spies.setError).toHaveBeenCalledWith('Предыдущий перенос ещё идёт. Подождите немного и повторите.');
    finish({ id: 'c3', content: '<p>s</p>', words: 1, updated_at: 'y' });
    await first;
    expect(network.insert).toHaveBeenCalledTimes(1);
  });

  it('офлайн-сессия (токен истёк без сети) — перенос не начинается', async () => {
    offlineSession = true;
    await openScene();
    await ws.draftActions.onInsertDraftIntoChapter('d1', 'c3', 'end');
    expect(spies.setError).toHaveBeenCalledWith('Нет соединения с сервером. Проверьте интернет и повторите.');
    expect(network.insert).not.toHaveBeenCalled();
  });

  it('после неудачи перенос можно повторить, и сообщение о ней снимается', async () => {
    network.insert.mockRejectedValueOnce(new Error('Failed to fetch'));
    network.insert.mockResolvedValueOnce({ id: 'c3', content: '<p>s</p>', words: 1, updated_at: 'y' });
    await openScene();
    await ws.draftActions.onInsertDraftIntoChapter('d1', 'c3', 'end');
    await settle();
    expect(spies.setError).toHaveBeenCalledTimes(1);
    spies.clearFailure.mockClear();
    spies.clearFailure.mockClear();
    await ws.draftActions.onInsertDraftIntoChapter('d1', 'c3', 'end');
    await settle();
    expect(params().get('chapter')).toBe('c3');
    expect(spies.clearFailure).toHaveBeenCalledWith('structure');
  });

  it('текст главы не дошёл, потом дошёл: повтор переноса снимает «глава не сохранена»', async () => {
    network.insert.mockResolvedValueOnce({ id: 'c3', content: '<p>s</p>', words: 1, updated_at: 'y' });
    spies.hasUnsaved.mockImplementationOnce(() => true);
    await openScene();
    await ws.draftActions.onInsertDraftIntoChapter('d1', 'c3', 'end');
    await settle();
    expect(spies.setError).toHaveBeenCalledTimes(1);
    await ws.draftActions.onInsertDraftIntoChapter('d1', 'c3', 'end');
    await settle();
    expect(spies.clearFailure).toHaveBeenCalledWith('structure');
  });

  it('список сцен перечитали до конца переноса — главу 1 не открывают по пути', async () => {
    let finish: (value: unknown) => void = () => {};
    network.insert.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    await openScene();
    const moving = ws.draftActions.onInsertDraftIntoChapter('d1', 'c3', 'end');
    await settle();
    // Сцену на сервере уже удалили, а перенос ещё не вернулся.
    qc.setQueryData(QUERY_KEYS.draftScenes('b1'), []);
    await settle();
    expect(params().get('draft')).toBe('d1');
    finish({ id: 'c3', content: '<p>s</p>', words: 1, updated_at: 'y' });
    await moving;
    await settle();
    expect(params().get('chapter')).toBe('c3');
  });

  const queueNewChapter = (bookId = 'b1') => upsertOutboxItem({
    id: offlineChapters.key('c3'), kind: 'chapter_create', entityId: 'c3', bookId,
    payload: { id: 'c3', title: 'Новая', content: '', words: 0, position: 2, synopsis: '', status: 'draft' },
    queuedAt: 1,
  });
  const movesOk = () => {
    insertOk();
    const created = ch('c9', 3);
    network.convert.mockResolvedValue({ chapter: { ...created, content: '<p>s</p>' }, nextChapters: [...BOOK, created] });
  };

  it.each(MOVES)('глава, созданная при сбое сети, досылается раньше, чем начнётся %s', async (_name, move) => {
    movesOk();
    await openScene();
    await queueNewChapter();
    // Как настоящая очередь: создание уходит, только когда главу в неё поставили.
    spies.flush.mockImplementation(async () => {
      if (spies.schedule.mock.calls.length > 0) await removeOutboxItem(offlineChapters.key('c3'));
    });
    await move();
    expect(spies.schedule).toHaveBeenCalledWith('c3', { title: 'Новая' });
    expect([...network.insert.mock.calls, ...network.convert.mock.calls]).toHaveLength(1);
    expect(spies.setError).not.toHaveBeenCalled();
  });

  it.each(MOVES)('создание главы так и не дошло — %s не начинается', async (_name, move) => {
    movesOk();
    await openScene();
    await queueNewChapter();
    await move();
    expect(spies.setError).toHaveBeenCalledWith('Глава ещё не сохранена на сервере. Дождитесь сохранения и повторите.');
    expect(network.insert).not.toHaveBeenCalled();
    expect(network.convert).not.toHaveBeenCalled();
    expect(spies.cancelDraft).not.toHaveBeenCalled();
  });

  it('новую главу другой книги перенос не трогает', async () => {
    movesOk();
    await openScene();
    await queueNewChapter('b2');
    await ws.draftActions.onInsertDraftIntoChapter('d1', 'c2', 'end');
    expect(spies.schedule).not.toHaveBeenCalled();
    expect(network.insert).toHaveBeenCalledTimes(1);
  });
});

// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

type Row = Record<string, unknown> & { id: string; title: string };
/** Таблица books в памяти: импорт обязан убрать за собой недоделанную книгу. */
const server = vi.hoisted(() => ({ books: [] as Row[], offline: false, updates: vi.fn(), chapters: vi.fn() }));
vi.mock('./supabase', () => ({
  storagePathFromPublicUrl: vi.fn(),
  ensureAuthReady: async () => undefined,
  supabase: {
    from: (table: string) => {
      let rows = () => (table === 'books' ? server.books : []);
      const filter = (get: typeof rows, key: string, value: unknown) => () => get().filter((b) => b[key] === value);
      const answer = <T,>(data: () => T) => (server.offline ? { data: null, error: new TypeError('Failed to fetch') } : { data: data(), error: null });
      const query = (done: () => unknown) => {
        const q = {
          eq: (key: string, value: unknown) => { rows = filter(rows, key, value); return q; },
          limit: () => q,
          maybeSingle: async () => answer(() => rows()[0] ?? null),
          then: (ok: (v: unknown) => unknown) => Promise.resolve(answer(done)).then(ok),
        };
        return q;
      };
      return {
        select: () => query(() => rows()),
        delete: () => query(() => { const gone = rows(); server.books = server.books.filter((b) => !gone.includes(b)); }),
      };
    },
  },
}));
vi.mock('./books', () => ({
  createBook: async (book: Row) => { server.books.push(book); return book; },
  updateBook: async (id: string, patch: object) => {
    server.updates(patch);
    return Object.assign(server.books.find((b) => b.id === id)!, patch);
  },
}));
vi.mock('./chapters', () => ({ createChaptersBulk: server.chapters }));
vi.mock('./chapterImages', () => ({
  uploadImportedImages: (_u: string, _b: string, htmls: string[]) => Promise.resolve({ htmls, skipped: 2 }),
}));

import { readImportNotice } from './importNotice';
import { cleanUnfinishedBooks } from './unfinishedRestore';
import { useManuscriptImport } from './useManuscriptImport';

let imp: ReturnType<typeof useManuscriptImport>;
let path = '';
let root: Root;
function Probe() {
  imp = useManuscriptImport({ userId: 'u1', isPro: false, cover: 'c', onNeedUpgrade: () => {} });
  const { pathname, search } = useLocation();
  path = pathname + search;
  return null;
}
const titles = () => server.books.map((b) => b.title);

beforeEach(async () => {
  localStorage.clear();
  server.books = [];
  server.offline = false;
  server.updates.mockReset();
  server.chapters.mockReset().mockResolvedValue([{ id: 'c1' }]);
  root = createRoot(document.createElement('div'));
  act(() => root.render(
    <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/books']}><Probe /></MemoryRouter></QueryClientProvider>,
  ));
  const file = new File(['Глава 1\n\nШёл дождь.\n\nГлава 2\n\nДождь кончился.'], 'роман.txt', { type: 'text/plain' });
  await act(async () => { await imp.loadFile(file); });
  expect(imp.state.kind).toBe('preview');
});
afterEach(() => act(() => root.unmount()));

it('после импорта открывается экран «главы и герои», а сообщение о картинках ждёт в редакторе', async () => {
  await act(async () => { await imp.create(); });
  const [book] = server.books;
  expect(path).toBe(`/books/${book.id}/found-heroes`);
  expect(readImportNotice(book.id)).toBeTruthy();
  expect(book).toMatchObject({ title: 'роман', imported_words: 4 });
});

it('вкладку закрыли посреди импорта: у книги понятное название, следующий заход на полку её убирает', async () => {
  server.chapters.mockReturnValue(new Promise(() => {})); // вкладки больше нет, ответа никто не ждёт
  act(() => { void imp.create(); });
  await vi.waitFor(() => expect(server.chapters).toHaveBeenCalled());
  expect(titles()).toEqual(['Импорт не завершён: роман']);
  // Замка у закрытой вкладки нет; без Web Locks запись считается брошенной через час.
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 60 * 60 * 1000);
  expect(await cleanUnfinishedBooks('u1')).toBe(true);
  vi.restoreAllMocks();
  expect(titles()).toEqual([]);
});

it('главы не записались: книги на полке нет, предпросмотр остался', async () => {
  server.chapters.mockRejectedValue(new Error('boom'));
  await act(async () => { await imp.create(); });
  expect(titles()).toEqual([]);
  expect(imp.state.kind).toBe('preview');
  expect(imp.error).toBeTruthy();
});

it('сеть пропала и убрать книгу не вышло: автор знает её название и что файл цел', async () => {
  server.chapters.mockImplementation(async () => { server.offline = true; throw new TypeError('Failed to fetch'); });
  await act(async () => { await imp.create(); });
  expect(titles()).toEqual(['Импорт не завершён: роман']);
  expect(String(imp.error)).toContain('«Импорт не завершён: роман»');
  expect(String(imp.error)).toContain('Файл с рукописью цел');
  // Повтор начинает заново и не оставляет двух книг.
  server.offline = false;
  server.chapters.mockReset().mockResolvedValue([{ id: 'c1' }]);
  await act(async () => { await imp.create(); });
  expect(titles()).toEqual(['роман']);
});

it('сбой последней записи не выбрасывает уже загруженные главы', async () => {
  server.updates.mockImplementationOnce(() => { throw new TypeError('Failed to fetch'); });
  await act(async () => { await imp.create(); });
  expect(titles()).toEqual(['роман']);
  expect(server.chapters).toHaveBeenCalledTimes(1);
});

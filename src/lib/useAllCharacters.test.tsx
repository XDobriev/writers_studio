// @vitest-environment jsdom
// В книге больше 50 персонажей: меню и подсчёты получают всех, а не первую страницу.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';

const { listCharactersPage } = vi.hoisted(() => ({ listCharactersPage: vi.fn() }));
vi.mock('./supabase', () => ({ supabase: {}, storagePathFromPublicUrl: vi.fn() }));
vi.mock('./characters', async (original) => ({
  ...(await original<typeof import('./characters')>()),
  listCharactersPage,
}));

import { QUERY_KEYS, useAllCharacters } from './queries';

const cast = Array.from({ length: 120 }, (_, i) => ({ id: `c${i}`, book_id: 'b1', name: `Герой ${i}`, position: i }));
let root: Root;
let latest: ReturnType<typeof useAllCharacters>;

function Probe() { latest = useAllCharacters('b1'); return null; }
async function mount(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  root = createRoot(document.createElement('div'));
  await act(async () => { root.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>); });
}
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
afterEach(() => { act(() => root.unmount()); listCharactersPage.mockReset(); });

it('догружает все страницы и останавливается', async () => {
  listCharactersPage.mockImplementation(async (_book: string, from: number, to: number) => cast.slice(from, to + 1));
  await mount();
  await vi.waitFor(() => expect(latest.data).toHaveLength(120));
  await settle();
  expect(listCharactersPage.mock.calls.map(([, from]) => from)).toEqual([0, 50, 100]);
});

it('сбой второй страницы оставляет первую и не повторяет запрос без конца', async () => {
  listCharactersPage.mockImplementation(async (_book: string, from: number, to: number) => {
    if (from > 0) throw new Error('сбой');
    return cast.slice(from, to + 1);
  });
  await mount();
  await vi.waitFor(() => expect(latest.error).toBeTruthy());
  await settle();
  expect(latest.data).toHaveLength(50);
  expect(listCharactersPage).toHaveBeenCalledTimes(2);
});

// Карточку открыли из кэша, список перечитывается: ответ стирал начало описания, набранного за это время.
it('опоздавший список не затирает набранное в карточке', async () => {
  const client = new QueryClient();
  const hero = { ...cast[0], appearance: 'старое', role: 'minor' };
  const put = (row: object) => client.setQueryData(QUERY_KEYS.characters('b1'), { pages: [[row]], pageParams: [0] }, { updatedAt: 1 });
  put(hero);
  let answer!: (rows: object[]) => void;
  listCharactersPage.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
  await mount(client);
  await vi.waitFor(() => expect(listCharactersPage).toHaveBeenCalled());
  act(() => { put({ ...hero, appearance: 'Высокий, седой' }); });
  await act(async () => { answer([{ ...hero, role: 'secondary' }]); });
  await settle();
  expect(latest.data).toEqual([{ ...hero, appearance: 'Высокий, седой', role: 'secondary' }]);
});

// B-69: пока грузится следующая часть списка, автор правит героя из уже загруженной.
const read = (client: QueryClient) => client.getQueryData<{ pages: (typeof cast)[]; pageParams: number[] }>(QUERY_KEYS.characters('b1'));
const edit = (client: QueryClient, id: string, name: string) => act(() => {
  client.setQueryData(QUERY_KEYS.characters('b1'), { ...read(client)!, pages: read(client)!.pages.map((page) => page.map((row) => (row.id === id ? { ...row, name } : row))) });
});
/** Сервер отвечает по команде: `answers[n]()` — ответ на n-й запрос. */
function serverByHand() {
  const answers: ((error?: Error) => void)[] = [];
  listCharactersPage.mockImplementation((_book: string, from: number, to: number) => new Promise((resolve, reject) => {
    answers.push((error) => (error ? reject(error) : resolve(cast.slice(from, to + 1))));
  }));
  const answer = async (n: number, error?: Error) => {
    await vi.waitFor(() => expect(answers.length).toBeGreaterThan(n));
    await act(async () => { answers[n](error); });
  };
  return { answers, answer };
}

it('следующая страница не затирает правку героя из уже загруженной', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { answers, answer } = serverByHand();
  await mount(client);
  await answer(0);
  await vi.waitFor(() => expect(answers).toHaveLength(2));
  edit(client, 'c3', 'Высокий');
  await answer(1);
  await vi.waitFor(() => expect(latest.data).toHaveLength(100));
  expect(latest.data![3].name).toBe('Высокий');
});

it('правка не теряется, когда следующая страница пришла со второй попытки', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 0 } } });
  const { answers, answer } = serverByHand();
  await mount(client);
  await answer(0);
  await vi.waitFor(() => expect(answers).toHaveLength(2));
  edit(client, 'c3', 'Высокий');
  await answer(1, new Error('сбой'));
  await answer(2);
  await vi.waitFor(() => expect(latest.data).toHaveLength(100));
  expect(latest.data![3].name).toBe('Высокий');
});

it('перечитывание всех страниц не затирает правку, сделанную после ответа первой', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(QUERY_KEYS.characters('b1'), { pages: [cast.slice(0, 50), cast.slice(50, 100), cast.slice(100)], pageParams: [0, 50, 100] }, { updatedAt: 1 });
  const { answers, answer } = serverByHand();
  await mount(client);
  await answer(0);
  await vi.waitFor(() => expect(answers).toHaveLength(2));
  edit(client, 'c3', 'Высокий');
  await answer(1);
  await answer(2);
  await settle();
  expect(latest.fetchStatus).toBe('idle');
  expect(latest.data).toHaveLength(120);
  expect(latest.data![3].name).toBe('Высокий');
});

it('без сети список ждёт её, а не падает с ошибкой', async () => {
  listCharactersPage.mockImplementation(async (_book: string, from: number, to: number) => cast.slice(from, to + 1));
  onlineManager.setOnline(false);
  try {
    await mount();
    await settle();
    expect(latest.fetchStatus).toBe('paused');
    expect(listCharactersPage).not.toHaveBeenCalled();
  } finally {
    act(() => onlineManager.setOnline(true));
  }
  await vi.waitFor(() => expect(latest.data).toHaveLength(120));
});

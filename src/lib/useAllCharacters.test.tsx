// @vitest-environment jsdom
// В книге больше 50 персонажей: меню и подсчёты получают всех, а не первую страницу.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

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

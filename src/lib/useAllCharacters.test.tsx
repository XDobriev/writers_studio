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

import { useAllCharacters } from './queries';

const cast = Array.from({ length: 120 }, (_, i) => ({ id: `c${i}`, book_id: 'b1', name: `Герой ${i}`, position: i }));
let root: Root;
let latest: ReturnType<typeof useAllCharacters>;

function Probe() { latest = useAllCharacters('b1'); return null; }
async function mount() {
  root = createRoot(document.createElement('div'));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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

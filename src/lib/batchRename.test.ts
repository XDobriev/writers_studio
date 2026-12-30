// B-77: пакетное переименование — один запрос. Раньше их было по одному на строку, и сбой любого
// оставлял главы с одинаковыми номерами, а категорию энциклопедии разделённой надвое.
import { beforeEach, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), calls: [] as unknown[] }));
vi.mock('./supabase', () => ({ supabase: { rpc: db.rpc, from: db.from }, ensureAuthReady: vi.fn() }));

import { renumberChapters } from './chapters';
import { renameCategory } from './encyclopedia';

beforeEach(() => { vi.clearAllMocks(); });

const UPDATES = [
  { id: 'c1', title: 'Глава 1', book_id: 'b1', user_id: 'u1' },
  { id: 'c2', title: 'Глава 2', book_id: 'b1', user_id: 'u1' },
];

const SHOWN = [{ id: 'c1', title: 'Глава 5' }, { id: 'c2', title: 'Глава 6' }, { id: 'c3', title: 'Эпилог' }];

it('перенумерация глав уходит одним запросом и называет, какие названия видел автор', async () => {
  db.rpc.mockResolvedValue({ error: null });
  await renumberChapters(UPDATES, SHOWN);
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('rename_chapters', {
    updates: [{ id: 'c1', from: 'Глава 5', title: 'Глава 1' }, { id: 'c2', from: 'Глава 6', title: 'Глава 2' }],
  });
});

it('отказ сервера бросается: список перечитают', async () => {
  const error = new Error('нет');
  db.rpc.mockResolvedValue({ error });
  await expect(renumberChapters(UPDATES, SHOWN)).rejects.toBe(error);
});

it('категория меняется одним запросом и только в своей книге', async () => {
  const eq = vi.fn();
  const chain = { eq: (...a: unknown[]) => { eq(...a); return chain; }, then: (ok: (v: unknown) => void) => ok({ error: null }) };
  const update = vi.fn(() => chain);
  db.from.mockReturnValue({ update });
  await renameCategory('b1', 'Улики', 'Находки');
  expect(db.from).toHaveBeenCalledExactlyOnceWith('encyclopedia_articles');
  expect(update).toHaveBeenCalledExactlyOnceWith({ category: 'Находки' });
  expect(eq.mock.calls).toEqual([['book_id', 'b1'], ['category', 'Улики']]);
});

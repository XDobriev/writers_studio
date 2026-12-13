// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const rpc = vi.hoisted(() => vi.fn());
vi.mock('../lib/supabase', () => ({ supabase: { rpc, from: vi.fn() } }));

const { TrashDialog } = await import('./TrashDialog');

const rows = [
  { id: 't1', chapter_id: 'c1', title: 'Пропавшая глава', words: 41, deleted_at: new Date().toISOString() },
];

function answer(overrides: Partial<Record<string, unknown>> = {}) {
  rpc.mockImplementation((name: string) => Promise.resolve(
    (overrides[name] as object | undefined)
      ?? { data: name === 'list_deleted_chapters' ? rows : 'c1', error: null },
  ));
}

let root: Root | null = null;

async function open(canPurge = true) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(createElement(QueryClientProvider, { client },
      createElement(TrashDialog, { bookId: 'b1', open: true, onClose: () => {}, canPurge })));
  });
}

const text = () => document.body.textContent ?? '';
const button = (name: string) => [...document.querySelectorAll('button')]
  .find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name);
const click = async (name: string) => {
  await vi.waitFor(() => expect(button(name), name).toBeTruthy());
  await act(async () => { button(name)!.click(); });
};
const shows = (expected: string | RegExp) => vi.waitFor(async () => {
  await act(async () => {});
  if (typeof expected === 'string') expect(text()).toContain(expected);
  else expect(text()).toMatch(expected);
});

const calls = (name: string) => rpc.mock.calls.filter(([n]) => n === name);

beforeEach(() => { rpc.mockReset(); answer(); });
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('TrashDialog', () => {
  it('показывает удалённую главу: название, объём и когда удалена', async () => {
    await open();
    await shows('Пропавшая глава');
    await shows(/41 слово · удалена сегодня в/);
  });

  it('пустая корзина', async () => {
    answer({ list_deleted_chapters: { data: [], error: null } });
    await open();
    await shows('Корзина пуста.');
  });

  it('«Вернуть» возвращает главу и сообщает, где её искать', async () => {
    await open();
    await click('Вернуть главу «Пропавшая глава»');
    expect(calls('restore_deleted_chapter')).toEqual([['restore_deleted_chapter', { p_id: 't1' }]]);
    await shows('возвращена в конец книги');
  });

  it('отказ сервера показывает понятный текст', async () => {
    answer({ restore_deleted_chapter: { data: null, error: { message: 'chapter_exists', code: 'P0001' } } });
    await open();
    await click('Вернуть главу «Пропавшая глава»');
    await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toBe('Эта глава уже есть в книге.'));
  });

  it('«Удалить навсегда» требует подтверждения', async () => {
    await open();
    await click('Удалить навсегда главу «Пропавшая глава»');
    expect(calls('purge_deleted_chapter')).toHaveLength(0);
    await click('Да, удалить');
    await vi.waitFor(() => expect(calls('purge_deleted_chapter')).toEqual([['purge_deleted_chapter', { p_id: 't1' }]]));
  });

  it('соавтору «Удалить навсегда» не предлагается', async () => {
    await open(false);
    await shows('Пропавшая глава');
    expect(button('Удалить навсегда главу «Пропавшая глава»')).toBeUndefined();
  });

  it('без сети объясняет, почему список пуст, и не спрашивает сервер', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await open();
    await shows('Корзина доступна при подключении к сети.');
    expect(rpc).not.toHaveBeenCalled();
  });
});

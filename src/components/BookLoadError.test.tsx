// @vitest-environment jsdom
// Экран «раздел не загрузился»: понятная причина и повтор только сорвавшихся запросов.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../lib/monitoring', () => ({ captureMessage: vi.fn() }));
import { BookLoadError } from './BookLoadError';

const chapters = vi.fn();
const book = vi.fn();
function Page() {
  const b = useQuery({ queryKey: ['book'], queryFn: book });
  const c = useQuery({ queryKey: ['chapters'], queryFn: chapters });
  if (c.error && !c.data) return <BookLoadError error={c.error} backTo="/books/b" backLabel="К книге" />;
  return <p>{b.data && c.data ? 'Книга открыта' : 'Загрузка…'}</p>;
}

let root: Root;
let host: HTMLDivElement;
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 20)); });
const mount = async () => {
  act(() => root.render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><Page /></MemoryRouter>
    </QueryClientProvider>,
  ));
  await settle();
};
beforeEach(() => { book.mockReset().mockResolvedValue({}); chapters.mockReset(); host = document.createElement('div'); root = createRoot(host); });
afterEach(() => act(() => root.unmount()));

it('вместо «internal error» — понятный текст, «Повторить» открывает раздел', async () => {
  chapters.mockRejectedValueOnce(new Error('internal error')).mockResolvedValue([]);
  await mount();
  expect(host.textContent).not.toContain('internal error');
  expect(host.textContent).toContain('Сервер не ответил');
  expect(host.querySelector('a')!.getAttribute('href')).toBe('/books/b');

  act(() => host.querySelector('button')!.click());
  await settle();
  expect(host.textContent).toBe('Книга открыта');
  expect(book).toHaveBeenCalledTimes(1);
});

it('удалённую книгу повторять не предлагает', async () => {
  chapters.mockRejectedValue(Object.assign(new Error('нет'), { code: 'NOT_FOUND' }));
  await mount();
  expect(host.textContent).toContain('Книга не найдена');
  expect(host.querySelector('button')).toBeNull();
});

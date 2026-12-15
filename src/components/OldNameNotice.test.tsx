// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OldNameNotice } from './OldNameNotice';

const db = vi.hoisted(() => ({ loadChapterTextEntries: vi.fn() }));
vi.mock('../lib/crossrefs', () => db);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let el: HTMLDivElement;
let client: QueryClient;

beforeEach(() => {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  db.loadChapterTextEntries.mockReset().mockResolvedValue([
    { id: 'c1', title: 'Начало', position: 0, text: 'Мира проснулась.' },
    { id: 'c2', title: 'Конец', position: 1, text: 'Никого.' },
  ]);
});

afterEach(() => {
  act(() => root.unmount());
  client.clear();
  el.remove();
});

const render = async (name: string, aliases: string[] = []) => {
  await act(async () => {
    root.render(
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <OldNameNotice name={name} aliases={aliases} bookId="b1" />
        </QueryClientProvider>
      </MemoryRouter>,
    );
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
  // Обновления из act применяются на выходе: запросу нужен ещё один такт.
  await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
};

describe('OldNameNotice', () => {
  it('после переименования называет главы с прежним именем и ведёт в них', async () => {
    await render('Мира');
    expect(el.textContent).toBe('');
    expect(db.loadChapterTextEntries).not.toHaveBeenCalled();

    await render('Зоя');
    expect(el.textContent).toContain('«Мира»');
    const link = el.querySelector('a')!;
    expect(link.textContent).toBe('Начало');
    expect(link.getAttribute('href')).toBe('/books/b1/editor?chapter=c1');
  });

  it('прежнее имя в «других именах» — молчит', async () => {
    await render('Мира');
    await render('Зоя', ['Мира']);
    expect(el.textContent).toBe('');
  });
});

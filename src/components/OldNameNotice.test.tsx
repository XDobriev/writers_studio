// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OldNameNotice } from './OldNameNotice';
import { closeBookSearch, getBookSearchInitial, useBookSearchOpen } from '../lib/bookSearchStore';

const db = vi.hoisted(() => ({ loadChapterTextEntries: vi.fn() }));
const timelineDb = vi.hoisted(() => ({ listTimelineEvents: vi.fn() }));
vi.mock('../lib/crossrefs', () => db);
vi.mock('../lib/timeline', async (orig) => ({
  ...(await orig<typeof import('../lib/timeline')>()),
  listTimelineEvents: (...args: unknown[]) => timelineDb.listTimelineEvents(...args),
}));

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
  timelineDb.listTimelineEvents.mockReset().mockResolvedValue([]);
  closeBookSearch();
});

afterEach(() => {
  act(() => {
    closeBookSearch();
    root.unmount();
  });
  client.clear();
  el.remove();
});

const render = async (name: string, aliases: string[] = [], onAddAlias?: (alias: string) => void) => {
  await act(async () => {
    root.render(
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <OldNameNotice name={name} aliases={aliases} bookId="b1" onAddAlias={onAddAlias} />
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

  it('F-16: предлагает оставить прежнее имя в «других» и открыть замену по главам и хронологии', async () => {
    timelineDb.listTimelineEvents.mockResolvedValue([
      { id: 'e1', book_id: 'b1', user_id: 'u1', era: '', title: 'Встреча', description: 'Союз Стена и Иней', type: 'character', chapter_id: null, position: 0, created_at: '', updated_at: '' },
    ]);
    db.loadChapterTextEntries.mockResolvedValue([
      { id: 'c1', title: 'Глава 1', position: 0, text: 'Иней Ворон ждала у башни.' },
    ]);
    const onAddAlias = vi.fn();
    let opened = false;
    function Probe() { opened = useBookSearchOpen(); return null; }

    await act(async () => {
      root.render(
        <MemoryRouter>
          <QueryClientProvider client={client}>
            <Probe />
            <OldNameNotice name="Иней Ворон" aliases={[]} bookId="b1" onAddAlias={onAddAlias} />
          </QueryClientProvider>
        </MemoryRouter>,
      );
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 710)); });

    await act(async () => {
      root.render(
        <MemoryRouter>
          <QueryClientProvider client={client}>
            <Probe />
            <OldNameNotice name="Рута Ворон" aliases={[]} bookId="b1" onAddAlias={onAddAlias} />
          </QueryClientProvider>
        </MemoryRouter>,
      );
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 710)); });

    expect(el.textContent).toContain('Глава 1');
    expect(el.textContent).toContain('хронологии (1 событие)');

    const buttons = [...el.querySelectorAll('button')];
    const addBtn = buttons.find((b) => b.textContent?.includes('других именах'))!;
    const replaceBtn = buttons.find((b) => b.textContent?.includes('Найти и заменить'))!;

    await act(async () => { addBtn.click(); });
    expect(onAddAlias).toHaveBeenCalledWith('Иней Ворон');

    await act(async () => { replaceBtn.click(); });
    expect(opened).toBe(true);
    expect(getBookSearchInitial()).toEqual({
      query: 'Иней',
      replace: 'Рута',
      mode: 'replace',
    });
  });
});

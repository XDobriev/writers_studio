// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// D-18: соавтор, поверх чьего варианта записали свой, узнаёт об этом и о том, где копия.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const db = vi.hoisted(() => ({
  rows: {} as Record<string, unknown[]>,
  calls: [] as unknown[][],
}));
vi.mock('../lib/supabase', () => ({
  supabase: {
    from: (table: string) => {
      const query: Record<string, unknown> = {
        then: (done: (r: unknown) => unknown) => Promise.resolve({ data: db.rows[table] ?? [], error: null }).then(done),
      };
      for (const method of ['select', 'eq', 'neq', 'like', 'gte']) {
        query[method] = (...args: unknown[]) => { db.calls.push([table, method, ...args]); return query; };
      }
      return query;
    },
  },
}));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));

import { CoauthorCopyNotice } from './CoauthorCopyNotice';

const version = { id: 'v1', chapter_id: 'c1', created_at: '2026-12-11T10:00:00Z', chapters: { title: 'Буря' } };

let root: Root | null = null;
let box: HTMLDivElement;

async function open(path = '/books/b1/editor') {
  box = document.createElement('div');
  root = createRoot(box);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={[path]}><CoauthorCopyNotice /></MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}
const close = () => { act(() => root?.unmount()); root = null; };
const hide = () => act(async () => { box.querySelector<HTMLButtonElement>('button[aria-label="Скрыть уведомление"]')!.click(); });

beforeEach(() => { db.rows = {}; db.calls = []; localStorage.clear(); });
afterEach(close);

describe('плашка «соавтор переписал»', () => {
  it('называет главу и ведёт в неё, ищет только чужие копии этой книги', async () => {
    db.rows.chapter_versions = [version];
    await open();

    expect(box.textContent).toContain('Соавтор переписал главу «Буря». Прежний вариант — в «Версиях».');
    expect(box.querySelector('a')?.getAttribute('href')).toBe('/books/b1/editor?chapter=c1');
    for (const table of ['chapter_versions', 'draft_scenes', 'notes']) {
      expect(db.calls).toContainEqual([table, 'neq', 'user_id', 'me']);
    }
    expect(db.calls).toContainEqual(['chapter_versions', 'eq', 'chapters.book_id', 'b1']);
    expect(db.calls).toContainEqual(['draft_scenes', 'eq', 'book_id', 'b1']);
    expect(db.calls).toContainEqual(['notes', 'eq', 'book_id', 'b1']);
  });

  it('после закрытия не появляется снова, а о новой копии сообщает', async () => {
    db.rows.chapter_versions = [version];
    await open();
    await hide();
    expect(box.textContent).toBe('');
    close();

    await open();
    expect(box.textContent).toBe('');
    close();

    db.rows.notes = [{ id: 'n1', created_at: '2026-12-11T11:00:00Z' }];
    await open();
    expect(box.textContent).toContain('Прежний вариант — в «Заметках»');
    expect(box.querySelector('a')?.getAttribute('href')).toBe('/books/b1/notes');
  });

  it('несколько копий показывает по одной, начиная с самой свежей', async () => {
    db.rows.chapter_versions = [version];
    db.rows.draft_scenes = [{ id: 's2', title: 'Сон (копия из другого окна, 14:00)', updated_at: '2026-12-11T12:00:00Z' }];
    await open();

    expect(box.textContent).toContain('отдельной сценой «Сон (копия из другого окна, 14:00)»');
    expect(box.textContent).toContain('Ещё копий: 1.');
    expect(box.querySelector('a')?.getAttribute('href')).toBe('/books/b1/editor?draft=s2');
    await hide();
    expect(box.textContent).toContain('главу «Буря»');
  });

  it('вне книги ничего не показывает и не спрашивает сервер', async () => {
    db.rows.chapter_versions = [version];
    await open('/books');
    expect(box.textContent).toBe('');
    expect(db.calls).toEqual([]);
  });
});

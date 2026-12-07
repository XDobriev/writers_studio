// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { QUERY_KEYS } from '../lib/queries';
import type { Book } from '../lib/supabase';
import type { ChapterMeta } from '../lib/chapters';

vi.mock('../lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
  },
}));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('../lib/useUserDisplay', () => ({ useUserDisplay: () => ({ plan: 'pro', isPro: true }) }));
vi.mock('../lib/useBookEntitlements', () => ({ useBookEntitlements: () => ({ isPro: true, isShared: false }) }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));
vi.mock('../components/RichEditor', () => ({
  RichEditor: ({ contentKey }: { contentKey: string }) => <div data-testid="mock-rich-editor" data-chapter={contentKey} />,
}));
vi.mock('../lib/useChapterVersioning', () => ({
  useChapterVersioning: () => ({ onContentTracked: vi.fn(), onChapterSwitch: vi.fn() }),
}));
const flush = vi.fn().mockResolvedValue(undefined);
let saveState = 'idle';
vi.mock('../lib/useChapterAutosave', () => ({
  useChapterAutosave: () => ({
    scheduleContent: vi.fn(),
    flush,
    saveState,
    notice: null,
    clearNotice: vi.fn(),
  }),
  useRecoveredChapterContent: () => ({ content: '<p>Текст</p>', ready: true }),
}));

import Split from './Split';

const chapter = (id: string, position: number, words: number): ChapterMeta => ({
  id, book_id: 'b1', user_id: 'u1', title: `Глава ${position + 1}`, position, synopsis: '', words,
  status: 'draft', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
});
const book = { id: 'b1', user_id: 'u1', title: 'Роман', goal: 0, words: 0 } as unknown as Book;

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let search = '';
function Probe() { search = useLocation().search; return null; }

function renderSplit(url: string, chapters: ChapterMeta[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(QUERY_KEYS.book('b1'), book);
  qc.setQueryData(QUERY_KEYS.chapters('b1'), chapters);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[url]}>
          <Probe />
          <Routes><Route path="/books/:id/split" element={<Split />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  return container;
}

beforeEach(() => { flush.mockClear(); saveState = 'idle'; });
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
});

const two = [chapter('c1', 0, 120), chapter('c2', 1, 380)];

describe('Split', () => {
  it('показывает обе главы в панелях и строку статуса', () => {
    const el = renderSplit('/books/b1/split?left=c1&right=c2', two);
    const editors = [...el.querySelectorAll('[data-testid="mock-rich-editor"]')].map((n) => n.getAttribute('data-chapter'));
    expect(editors).toEqual(['c1', 'c2']);
    const status = el.querySelector('.status')?.textContent ?? '';
    expect(status).toContain('автосохранение');
    expect(status).toContain('слева: Глава 1 · справа: Глава 2');
    expect(el.textContent).toContain('120 сл');
    expect(el.textContent).toContain('380 сл');
  });

  it('подпись статуса следует за состоянием автосохранения', () => {
    saveState = 'saved';
    expect(renderSplit('/books/b1/split?left=c1&right=c2', two).querySelector('.status')?.textContent).toContain('● обе панели сохранены');
  });

  it('одна глава в обеих панелях заменяется другой', () => {
    renderSplit('/books/b1/split?left=c1&right=c1', two);
    const p = new URLSearchParams(search);
    expect(p.get('left')).toBe('c1');
    expect(p.get('right')).toBe('c2');
  });

  it('при одной главе предлагает открыть редактор', () => {
    const el = renderSplit('/books/b1/split', [chapter('c1', 0, 1)]);
    expect(el.textContent).toContain('Для сравнения нужно минимум две главы.');
  });

  it('Ctrl+S сохраняет, в том числе на русской раскладке; с Shift — нет', () => {
    renderSplit('/books/b1/split?left=c1&right=c2', two);
    const press = (init: KeyboardEventInit) => {
      const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
      act(() => { document.dispatchEvent(e); });
      return e;
    };
    expect(press({ ctrlKey: true, code: 'KeyS', key: 's' }).defaultPrevented).toBe(true);
    expect(flush).toHaveBeenCalledTimes(1);
    expect(press({ ctrlKey: true, code: 'KeyO', key: 'ы' }).defaultPrevented).toBe(true);
    expect(flush).toHaveBeenCalledTimes(2);
    expect(press({ ctrlKey: true, shiftKey: true, code: 'KeyS', key: 'S' }).defaultPrevented).toBe(false);
    expect(flush).toHaveBeenCalledTimes(2);
  });
});

// @vitest-environment jsdom
// Escape выходит из верхнего режима «Фокус», если его не занял открытый поверх элемент (B-55).
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { it, expect, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EditorHybrid } from './EditorHybrid';
import type { ChapterMeta } from '../lib/chapters';
import type { Book } from '../lib/supabase';

vi.mock('./RichEditor', () => ({ stripSoftHyphensFromHtml: (html: string) => html, RichEditor: () => null }));
vi.mock('./Chrome', () => ({ Sidebar: () => null, RailNav: () => null }));
vi.mock('./StatusBar', () => ({ StatusBar: () => null }));
vi.mock('./RightPanel', () => ({ RightPanel: () => null }));
vi.mock('./EditorToolbar', () => ({
  EditorToolbar: () => <span>панель инструментов</span>,
  ModeSegment: () => <span>переключатель режимов</span>,
}));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: null }) }));

it('Escape возвращает из режима «Фокус» в «Студию»', async () => {
  const chapter = { id: 'ch-1', book_id: 'b-1', title: 'Глава 1', position: 0, words: 0, status: 'draft' } as ChapterMeta;
  // jsdom не знает matchMedia; раскладка — настольная.
  window.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList;
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <EditorHybrid demo defaultMode="page" book={{ id: 'b-1', title: 'Книга' } as Book} chapters={[chapter]} activeChapter={chapter} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  const escape = (handled = false) => act(async () => {
    const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    if (handled) e.preventDefault();
    document.body.dispatchEvent(e);
  });
  expect(container.textContent).toContain('переключатель режимов');

  await escape(true); // меню или окно поверх уже забрало клавишу
  expect(container.textContent).toContain('переключатель режимов');

  expect(container.textContent).toContain('Страница — чистый лист');

  await escape();
  expect(container.textContent).toContain('панель инструментов');
  // Подсказка режима не остаётся висеть над «Студией».
  expect(container.textContent).not.toContain('Страница — чистый лист');
  act(() => root.unmount());
  container.remove();
});

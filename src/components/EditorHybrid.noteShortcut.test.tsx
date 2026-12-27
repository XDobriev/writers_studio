// @vitest-environment jsdom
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
vi.mock('./RightPanel', () => ({ RightPanel: ({ showNoteForm }: { showNoteForm?: boolean }) => (showNoteForm ? <textarea aria-label="Заметка" /> : null) }));
vi.mock('./EditorToolbar', () => ({ EditorToolbar: () => null, ModeSegment: () => null, SearchButton: () => null }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: null }) }));

// Уже 1280 px панель стоит за краем экрана, в «Фокусе» её нет совсем: Alt+N молча ничего не делал.
it.each([
  ['телефон', 390, false], ['планшет', 900, false], ['широкий экран', 1440, false],
  ['«Фокус» на планшете', 900, true], ['«Фокус» на широком экране', 1440, true],
])('Alt+N открывает форму заметки: %s', async (_name, width, focusMode) => {
  window.matchMedia = ((query: string) => {
    const [, kind, px] = query.match(/\((max|min)-width: (\d+)px\)/) ?? [];
    const matches = kind === 'max' ? width <= Number(px) : width >= Number(px);
    return { matches, media: query, addEventListener() {}, removeEventListener() {} };
  }) as unknown as typeof window.matchMedia;
  const chapter = { id: 'ch-1', book_id: 'b-1', title: 'Глава 1', position: 0, words: 0, status: 'draft' } as ChapterMeta;
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <EditorHybrid demo saveState="idle" book={{ id: 'b-1', title: 'Книга' } as Book} chapters={[chapter]} activeChapter={chapter} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  const press = (code: string) => act(async () => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { code, altKey: true, bubbles: true, cancelable: true }));
  });

  if (focusMode) await press('KeyP');
  await press('KeyN');

  expect(container.querySelectorAll('textarea[aria-label="Заметка"]')).toHaveLength(1);
  act(() => root.unmount());
  container.remove();
});

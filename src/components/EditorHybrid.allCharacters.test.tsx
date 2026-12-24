// @vitest-environment jsdom
// Имена в тексте подсвечиваются по всему составу книги, а не по первым 50 персонажам.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { it, expect, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EditorHybrid } from './EditorHybrid';
import type { Character } from '../lib/characters';
import type { ChapterMeta } from '../lib/chapters';
import type { Book } from '../lib/supabase';

const highlighted = vi.fn<(names: string[]) => void>();
vi.mock('./RichEditor', () => ({
  stripSoftHyphensFromHtml: (html: string) => html,
  RichEditor: ({ characters }: { characters?: Character[] }) => { highlighted((characters ?? []).map((c) => c.name)); return null; },
}));
vi.mock('./Chrome', () => ({ Sidebar: () => null, RailNav: () => null }));
vi.mock('./StatusBar', () => ({ StatusBar: () => null }));
vi.mock('./RightPanel', () => ({ RightPanel: () => null }));
vi.mock('./EditorToolbar', () => ({ EditorToolbar: () => null, ModeSegment: () => null }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('../lib/characters', async (original) => ({
  ...(await original<typeof import('../lib/characters')>()),
  listCharactersPage: async (_book: string, from: number, to: number) =>
    Array.from({ length: 60 }, (_, i) => ({ id: `c${i}`, book_id: 'b-1', name: `Герой ${i + 1}`, position: i })).slice(from, to + 1),
}));

it('редактор получает и 60-го персонажа', async () => {
  window.matchMedia ??= ((query: string) => ({
    matches: false, media: query, addEventListener() {}, removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
  const chapter = { id: 'ch-1', book_id: 'b-1', title: 'Глава 1', position: 0, words: 1, status: 'draft' } as ChapterMeta;
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <EditorHybrid demo book={{ id: 'b-1', title: 'Книга' } as Book} chapters={[chapter]}
            activeChapter={chapter} activeContent="<p>Текст</p>" activeContentReady />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await vi.waitFor(() => expect(highlighted.mock.lastCall?.[0]).toHaveLength(60));
  expect(highlighted.mock.lastCall?.[0]).toContain('Герой 60');
  act(() => root.unmount());
});

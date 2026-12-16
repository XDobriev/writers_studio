// @vitest-environment jsdom
// B-50: число слов в статусной строке считается по тексту на экране, как и знаки. Список глав
// может отставать (его поднимают из кэша на устройстве), и тогда рядом стояли «1 слово» и 35 знаков.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { it, expect, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EditorHybrid } from './EditorHybrid';
import type { ChapterMeta } from '../lib/chapters';
import type { Book } from '../lib/supabase';

const shown = vi.fn<(words: number) => void>();
vi.mock('./RichEditor', () => ({
  stripSoftHyphensFromHtml: (html: string) => html,
  RichEditor: () => null,
}));
vi.mock('./Chrome', () => ({ Sidebar: () => null, RailNav: () => null }));
vi.mock('./StatusBar', () => ({ StatusBar: ({ words }: { words: number }) => { shown(words); return null; } }));
vi.mock('./RightPanel', () => ({ RightPanel: () => null }));
vi.mock('./EditorToolbar', () => ({ EditorToolbar: () => null, ModeSegment: () => null }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: null }) }));

it('слова считаются по тексту, а пока он грузится — берутся из списка', async () => {
  window.matchMedia ??= ((query: string) => ({
    matches: false, media: query, addEventListener() {}, removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
  const chapter = { id: 'ch-1', book_id: 'b-1', title: 'Глава 1', position: 0, words: 1, status: 'draft' } as ChapterMeta;
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const client = new QueryClient();
  const render = (content: string, ready: boolean) => act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <EditorHybrid demo book={{ id: 'b-1', title: 'Книга' } as Book} chapters={[chapter]}
            activeChapter={chapter} activeContent={content} activeContentReady={ready} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });

  await render('', false);
  expect(shown).toHaveBeenLastCalledWith(1);

  await render('<p>один два три</p><p>четыре пять шесть семь</p>', true);
  expect(shown).toHaveBeenLastCalledWith(7);
  act(() => root.unmount());
});

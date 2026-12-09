// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { it, expect, vi } from 'vitest';
import { act, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EditorHybrid } from './EditorHybrid';
import type { Editor } from './RichEditor';
import type { ChapterMeta } from '../lib/chapters';
import type { Book } from '../lib/supabase';

// Так ведёт себя TipTap без окна текста: чтение view.dom бросает исключение.
const destroyed = {
  isDestroyed: true,
  get view(): never {
    throw new Error("[tiptap error]: The editor view is not available. Cannot access view['dom'].");
  },
} as unknown as Editor;

vi.mock('./RichEditor', () => ({
  stripSoftHyphensFromHtml: (html: string) => html,
  RichEditor: ({ onEditor }: { onEditor?: (e: Editor) => void }) => {
    useEffect(() => onEditor?.(destroyed), [onEditor]);
    return <div data-testid="sheet" />;
  },
}));
vi.mock('./Chrome', () => ({ Sidebar: () => null, RailNav: () => null }));
vi.mock('./StatusBar', () => ({ StatusBar: () => null }));
vi.mock('./RightPanel', () => ({ RightPanel: () => null }));
vi.mock('./EditorToolbar', () => ({ EditorToolbar: () => null, ModeSegment: () => null }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: null }) }));

it('уничтоженный редактор не роняет страницу главы', async () => {
  window.matchMedia ??= ((query: string) => ({
    matches: false, media: query, addEventListener() {}, removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
  const chapter = { id: 'ch-1', book_id: 'b-1', title: 'Глава 1', position: 0, words: 0, status: 'draft' } as ChapterMeta;
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);

  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <EditorHybrid demo book={{ id: 'b-1', title: 'Книга' } as Book} chapters={[chapter]} activeChapter={chapter} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });

  expect(container.querySelector('[data-testid="sheet"]')).not.toBeNull();
  act(() => root.unmount());
});

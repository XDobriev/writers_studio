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
vi.mock('./RightPanel', () => ({ RightPanel: () => <textarea aria-label="Заметка" /> }));
vi.mock('./EditorToolbar', () => ({
  EditorToolbar: ({ onToggleRight }: { onToggleRight?: () => void }) => <button id="toggle-right" onClick={onToggleRight} />,
  ModeSegment: () => null,
}));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: null }) }));

// B-17: перерисовка редактора (автосохранение) не должна уводить фокус из поля в выехавшей панели.
it('перерисовка редактора не выбивает фокус из правой панели на планшете', async () => {
  window.matchMedia = ((query: string) => {
    const [, kind, px] = query.match(/\((max|min)-width: (\d+)px\)/) ?? [];
    const matches = kind === 'max' ? 1000 <= Number(px) : 1000 >= Number(px);
    return { matches, media: query, addEventListener() {}, removeEventListener() {} };
  }) as unknown as typeof window.matchMedia;
  const chapter = { id: 'ch-1', book_id: 'b-1', title: 'Глава 1', position: 0, words: 0, status: 'draft' } as ChapterMeta;
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const client = new QueryClient();
  const show = (saveState: 'idle' | 'saving') => act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <EditorHybrid demo saveState={saveState} book={{ id: 'b-1', title: 'Книга' } as Book} chapters={[chapter]} activeChapter={chapter} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });

  await show('idle');
  await act(async () => { container.querySelector<HTMLButtonElement>('#toggle-right')!.click(); });
  const note = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Заметка"]')!;
  note.focus();

  await show('saving');

  expect(document.activeElement).toBe(note);
  act(() => root.unmount());
});

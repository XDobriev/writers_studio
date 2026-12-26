// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EditorHybrid } from './EditorHybrid';
import type { ChapterMeta } from '../lib/chapters';
import type { Book } from '../lib/supabase';

// Лист прокручивается в общем контейнере, который смену главы переживает: без сброса
// «Следующая глава» открывалась там, куда браузер прижал прежнюю прокрутку.
vi.mock('./RichEditor', () => ({
  stripSoftHyphensFromHtml: (html: string) => html,
  RichEditor: ({ footerSlot }: { footerSlot?: React.ReactNode }) => <>{footerSlot}</>,
}));
vi.mock('./Chrome', () => ({ RailNav: () => null, Sidebar: () => null }));
vi.mock('./StatusBar', () => ({ StatusBar: () => null }));
vi.mock('./RightPanel', () => ({ RightPanel: () => null }));
vi.mock('./EditorToolbar', () => ({ EditorToolbar: () => null, ModeSegment: () => null }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: null }) }));

const ch = (id: string, position: number) => ({ id, book_id: 'b-1', title: id, position, words: 0, status: 'draft' }) as ChapterMeta;
const chapters = [ch('ch-1', 0), ch('ch-2', 1)];

describe('EditorHybrid — новая глава открывается с начала', () => {
  let root: Root;
  let container: HTMLDivElement;
  const client = new QueryClient();
  const onSelectChapter = vi.fn();

  beforeEach(() => {
    onSelectChapter.mockClear();
    window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  const show = (active: string, content = '<p>текст</p>') => act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <EditorHybrid
            book={{ id: 'b-1', title: 'Книга' } as Book}
            chapters={chapters}
            activeChapter={chapters.find((c) => c.id === active)}
            activeContent={content}
            activeContentReady
            chapterActions={{ onSelectChapter }}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  const sheet = () => container.querySelector<HTMLDivElement>('.sheet-wrap')!;

  it('переход по кнопке «Следующая глава» возвращает прокрутку в начало', async () => {
    await show('ch-1');
    sheet().scrollTop = 1658;
    act(() => { container.querySelector<HTMLButtonElement>('.sheet-next')!.click(); });
    expect(onSelectChapter).toHaveBeenCalledWith('ch-2');
    await show('ch-2');
    expect(sheet().scrollTop).toBe(0);
  });

  it('правка той же главы прокрутку не сбивает', async () => {
    await show('ch-1');
    sheet().scrollTop = 700;
    await show('ch-1', '<p>текст дописан</p>');
    expect(sheet().scrollTop).toBe(700);
  });
});

// @vitest-environment jsdom
// T-39: пока главу из адреса ищут в свежем списке, лист не пишет «Глав пока нет».
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EditorHybrid } from './EditorHybrid';
import type { ChapterMeta } from '../lib/chapters';
import type { Book } from '../lib/supabase';

vi.mock('./RichEditor', () => ({ stripSoftHyphensFromHtml: (html: string) => html, RichEditor: () => null }));
vi.mock('./Chrome', () => ({ Sidebar: () => null, RailNav: () => null }));
vi.mock('./StatusBar', () => ({ StatusBar: () => null }));
vi.mock('./RightPanel', () => ({ RightPanel: () => null }));
vi.mock('./EditorToolbar', () => ({ EditorToolbar: () => null, ModeSegment: () => null }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: null }) }));

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: false, media: query, addEventListener() {}, removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

function render(chapters: ChapterMeta[] | undefined, chapterPending: boolean) {
  return act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <EditorHybrid demo book={{ id: 'b-1', title: 'Книга' } as Book} chapters={chapters}
            activeChapter={null} chapterPending={chapterPending} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

const chapter = { id: 'ch-1', book_id: 'b-1', title: 'Глава 1', position: 0, words: 1, status: 'draft' } as ChapterMeta;

describe('EditorHybrid: глава ещё не нашлась', () => {
  it.each([
    ['устаревший список без неё', [chapter]],
    ['устаревший пустой список', []],
  ])('%s — скелет вместо «Глав пока нет»', async (_name, chapters) => {
    await render(chapters, true);
    expect(host.textContent).not.toContain('Глав пока нет');
    expect(host.querySelector('.sheet .skeleton')).not.toBeNull();
  });

  it('глав действительно нет — говорит об этом', async () => {
    await render([], false);
    expect(host.textContent).toContain('Глав пока нет');
  });

  it('пустая книга: текст на листе берёт цвета бумаги, а не тёмной оболочки', async () => {
    await render([], false);
    const sheet = [...host.querySelectorAll<HTMLElement>('.sheet')].find((el) => el.textContent?.includes('Глав пока нет'));
    expect(sheet).toBeDefined();
    expect(sheet?.outerHTML).toContain('var(--paper-ink');
    expect(sheet?.outerHTML).not.toContain('var(--ink');
  });
});

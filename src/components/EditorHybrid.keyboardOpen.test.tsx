// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EditorHybrid } from './EditorHybrid';
import type { ChapterActions, ChapterMeta } from '../lib/chapters';
import type { Book } from '../lib/supabase';

// B-52: глава, открытая с клавиатуры, сама переводит курсор в текст, как только он загружен.
const focus = vi.fn();
const fakeEditors = new Map<string, unknown>();
function fakeEditor(key: string) {
  if (!fakeEditors.has(key)) {
    const dom = document.createElement('div');
    dom.setAttribute('data-content-key', key);
    fakeEditors.set(key, { isDestroyed: false, isEmpty: false, commands: { focus }, view: { dom } });
  }
  return fakeEditors.get(key);
}

vi.mock('./RichEditor', () => ({
  stripSoftHyphensFromHtml: (html: string) => html,
  RichEditor: ({ contentKey, onEditor }: { contentKey: string; onEditor?: (e: unknown) => void }) => {
    useEffect(() => {
      onEditor?.(fakeEditor(contentKey));
      return () => onEditor?.(null);
    }, [contentKey, onEditor]);
    return null;
  },
}));
vi.mock('./Chrome', () => ({
  RailNav: () => null,
  Sidebar: ({ chapterActions }: { chapterActions?: ChapterActions }) => (
    <button id="open-ch-2" onClick={() => { chapterActions?.onSelectChapter?.('ch-2'); chapterActions?.onOpenedByKeyboard?.('ch-2'); }} />
  ),
}));
vi.mock('./StatusBar', () => ({ StatusBar: () => null }));
vi.mock('./RightPanel', () => ({ RightPanel: () => null }));
vi.mock('./EditorToolbar', () => ({ EditorToolbar: () => null, ModeSegment: () => null }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: null }) }));

const ch = (id: string, position: number) => ({ id, book_id: 'b-1', title: id, position, words: 0, status: 'draft' }) as ChapterMeta;
const chapters = [ch('ch-1', 0), ch('ch-2', 1)];

describe('EditorHybrid — открытие главы с клавиатуры (B-52)', () => {
  let root: Root;
  let container: HTMLDivElement;
  const client = new QueryClient();

  beforeEach(() => {
    focus.mockClear();
    fakeEditors.clear();
    window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.useRealTimers(); });

  const show = (active: string, ready: boolean) => act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <EditorHybrid
            book={{ id: 'b-1', title: 'Книга' } as Book}
            chapters={chapters}
            activeChapter={chapters.find((c) => c.id === active)}
            activeContentReady={ready}
            chapterActions={{ onSelectChapter: vi.fn() }}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  const openByKeyboard = () => act(async () => { container.querySelector<HTMLButtonElement>('#open-ch-2')!.click(); });

  it('ждёт загрузки текста новой главы и переводит курсор в её начало один раз', async () => {
    await show('ch-1', true);
    await openByKeyboard();
    // Выбранная глава ещё не открыта: редактор прежней главы фокус не получает.
    expect(focus).not.toHaveBeenCalled();

    await show('ch-2', false);
    expect(focus).not.toHaveBeenCalled();

    await show('ch-2', true);
    expect(focus).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenCalledWith('start', { scrollIntoView: false });

    await show('ch-2', true);
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('фоновая загрузка без запроса с клавиатуры фокус не трогает', async () => {
    await show('ch-1', false);
    await show('ch-1', true);
    await show('ch-2', true);
    expect(focus).not.toHaveBeenCalled();
  });

  it('если автор нажал другую клавишу, пока текст грузился, фокус не отбирается', async () => {
    await show('ch-1', true);
    await openByKeyboard();
    await show('ch-2', false);
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })); });
    await show('ch-2', true);
    expect(focus).not.toHaveBeenCalled();
  });

  it('запрос устаревает: текст пришёл через минуту — фокус не отбирается', async () => {
    vi.useFakeTimers();
    await show('ch-1', true);
    await openByKeyboard();
    await show('ch-2', false);
    await act(async () => { vi.advanceTimersByTime(8000); });
    await show('ch-2', true);
    expect(focus).not.toHaveBeenCalled();
  });
});

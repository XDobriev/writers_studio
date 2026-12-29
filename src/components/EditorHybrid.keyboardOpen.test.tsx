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
    <>
      <button id="open-ch-2" onClick={() => { chapterActions?.onSelectChapter?.('ch-2'); chapterActions?.onOpenedByKeyboard?.('ch-2'); }} />
      <button id="new-chapter" onClick={() => { void chapterActions?.onCreateChapter?.(); }} />
    </>
  ),
}));
vi.mock('./StatusBar', () => ({ StatusBar: () => null }));
vi.mock('./RightPanel', () => ({ RightPanel: () => null }));
vi.mock('./EditorToolbar', () => ({ EditorToolbar: () => null, ModeSegment: () => null, SearchButton: () => null }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: null }) }));

const ch = (id: string, position: number) => ({ id, book_id: 'b-1', title: id, position, words: 0, status: 'draft' }) as ChapterMeta;
const chapters = [ch('ch-1', 0), ch('ch-2', 1)];

describe('EditorHybrid — открытие главы с клавиатуры (B-52)', () => {
  let root: Root;
  let container: HTMLDivElement;
  const client = new QueryClient();
  let finishCreate: (id: string | undefined) => void;
  const createChapter = () => new Promise<string | undefined>((resolve) => { finishCreate = resolve; });
  let media: (query: string) => boolean;

  beforeEach(() => {
    focus.mockClear();
    fakeEditors.clear();
    media = () => false;
    window.matchMedia = ((query: string) => ({ matches: media(query), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.useRealTimers(); });

  const show = (active: string, ready: boolean, openedByKeyboard?: string) => act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <EditorHybrid
            book={{ id: 'b-1', title: 'Книга' } as Book}
            chapters={chapters}
            activeChapter={chapters.find((c) => c.id === active)}
            activeContentReady={ready}
            chapterActions={{ onSelectChapter: vi.fn(), onCreateChapter: createChapter }}
            openedByKeyboard={openedByKeyboard}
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

  describe('новая глава', () => {
    const pressNew = () => act(async () => { container.querySelector<HTMLButtonElement>('#new-chapter')!.click(); });
    const created = (id: string | undefined) => act(async () => { finishCreate(id); });
    const otherField = (tag: string) => {
      const field = container.appendChild(document.createElement(tag));
      field.tabIndex = -1;
      field.focus();
      return field;
    };

    it('из меню редактора: курсор встаёт в её текст', async () => {
      await show('ch-1', true);
      await pressNew();
      await created('ch-2');
      expect(focus).not.toHaveBeenCalled();
      await show('ch-2', true);
      expect(focus).toHaveBeenCalledTimes(1);
      expect(focus).toHaveBeenCalledWith('start', { scrollIntoView: false });
    });

    it('не создалась — курсор на месте', async () => {
      await show('ch-1', true);
      await pressNew();
      await created(undefined);
      await show('ch-2', true);
      expect(focus).not.toHaveBeenCalled();
    });

    it('пока создавалась, автор ушёл в другое поле — фокус не отбирается', async () => {
      await show('ch-1', true);
      await pressNew();
      otherField('textarea');
      await created('ch-2');
      await show('ch-2', true);
      expect(focus).not.toHaveBeenCalled();
    });

    it('создана из поля названия (Ctrl+Enter) — курсор переходит в текст', async () => {
      await show('ch-1', true);
      otherField('textarea');
      await pressNew();
      await created('ch-2');
      await show('ch-2', true);
      expect(focus).toHaveBeenCalledTimes(1);
    });

    it('на сенсорном экране курсор не ставится: клавиатура закрыла бы пол-экрана', async () => {
      media = (query) => query === '(pointer: coarse)';
      await show('ch-1', true);
      await pressNew();
      await created('ch-2');
      await show('ch-2', true);
      expect(focus).not.toHaveBeenCalled();
    });

    it('на телефоне меню глав закрывается, как после «Новая сцена»', async () => {
      media = (query) => query.includes('max-width');
      await show('ch-1', true);
      const drawer = () => container.querySelector('[role="dialog"][aria-label="Навигация"]');
      await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="Главы"]')!.click(); });
      expect(drawer()).not.toBeNull();
      await pressNew();
      expect(drawer()).toBeNull();
    });

    it('с доски: редактор открылся, пока фокус уже в поле поиска, — фокус не отбирается', async () => {
      const field = document.body.appendChild(document.createElement('input'));
      field.focus();
      await show('ch-2', true, 'ch-2');
      expect(focus).not.toHaveBeenCalled();
      field.remove();
      act(() => root.unmount());
      root = createRoot(container);
      await show('ch-2', true, 'ch-2');
      expect(focus).toHaveBeenCalledTimes(1);
    });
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

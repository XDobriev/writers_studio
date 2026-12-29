// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Book } from '../lib/supabase';
import type { ChapterActions, ChapterMeta } from '../lib/chapters';
import { QUERY_KEYS } from '../lib/queries';
import { Sidebar } from '../components/Sidebar/Sidebar';

const getBookMock = vi.fn();
const listChaptersMetaMock = vi.fn();
const getChapterContentMock = vi.fn();
const deleteChapterMock = vi.fn();
const updateChapterMetaMock = vi.fn();
const createVersionMock = vi.fn((..._args: unknown[]) => Promise.resolve());

vi.mock('../lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: { access_token: 'tok' } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
  },
  ensureAuthReady: vi.fn(),
}));

vi.mock('../lib/auth', async (orig) => ({
  ...(await orig<typeof import('../lib/auth')>()),
  useAuth: () => ({ user: { id: 'user-1' } }),
}));

vi.mock('../lib/useBookEntitlements', () => ({ useBookEntitlements: () => ({ isPro: true, ownerPlan: null }) }));

vi.mock('../lib/useUserDisplay', () => ({
  useUserDisplay: () => ({
    displayName: 'Автор',
    initials: 'А',
    avatarUrl: null,
    plan: 'pro',
    isPro: true,
    planLoaded: true,
  }),
}));

vi.mock('../lib/books', () => ({
  getBook: (...args: unknown[]) => getBookMock(...args),
  listBooks: vi.fn(() => Promise.resolve([])),
  listWritingSnapshots: vi.fn(() => Promise.resolve([])),
  updateBook: vi.fn(),
  getBookContentCounts: vi.fn(),
  listSeries: vi.fn(),
  recordWritingProgress: vi.fn(() => Promise.resolve()),
  writingProgressArgs: vi.fn((op: unknown) => op),
}));

vi.mock('../lib/chapters', async (orig) => ({
  ...(await orig<typeof import('../lib/chapters')>()),
  listChaptersMeta: (...args: unknown[]) => listChaptersMetaMock(...args),
  getChapterContent: (...args: unknown[]) => getChapterContentMock(...args),
  deleteChapter: (...args: unknown[]) => deleteChapterMock(...args),
  updateChapterMeta: (...args: unknown[]) => updateChapterMetaMock(...args),
}));

vi.mock('../lib/draftScenes', () => ({
  listDraftScenes: vi.fn(() => Promise.resolve([])),
  createDraftScene: vi.fn(),
  deleteDraftScene: vi.fn(),
  // Сверка текста перед удалением главы проверяется в draftSceneConflict.
  deleteChapterKeeping: (id: string) => deleteChapterMock(id),
  updateDraftScene: vi.fn(),
  convertDraftSceneToChapter: vi.fn(),
  insertDraftSceneIntoChapter: vi.fn(),
}));

vi.mock('../lib/versions', () => ({
  createVersion: (...args: unknown[]) => createVersionMock(...args),
  createVersionKeepAlive: vi.fn(),
  listVersions: vi.fn(() => Promise.resolve([])),
}));

vi.mock('../lib/crossrefs', () => ({
  listMatchableCharacters: vi.fn(() => Promise.resolve([])),
  syncBacklinks: vi.fn(() => Promise.resolve()),
}));

vi.mock('../lib/profiles', () => ({
  getProfile: vi.fn(() => Promise.resolve(null)),
  getRegistrationOpen: vi.fn(() => Promise.resolve(true)),
}));

vi.mock('../lib/useFeatureFlag', () => ({
  useFeatureFlag: () => ({ enabled: false, loading: false }),
}));

vi.mock('../components/Sidebar/SidebarFoot', () => ({
  SidebarFoot: () => createElement('div', { 'data-testid': 'sidebar-foot' }),
}));

vi.mock('../components/EditorHybrid', () => ({
  EditorHybrid: ({
    book,
    chapters,
    activeChapter,
    chapterActions,
    onContentChange,
    notices,
    openedByKeyboard,
  }: {
    book?: Book | null;
    chapters?: ChapterMeta[];
    activeChapter?: ChapterMeta | null;
    chapterActions?: ChapterActions;
    onContentChange?: (html: string) => void;
    notices?: ReactNode;
    openedByKeyboard?: string | null;
  }) =>
    createElement(
      'div',
      { 'data-testid': 'editor-hybrid-stub', 'data-cursor-for': openedByKeyboard ?? '' },
      notices,
      createElement(Sidebar, {
        book,
        chapters,
        activeChapterId: activeChapter?.id ?? null,
        chapterActions,
        demo: true,
      }),
      createElement(
        'button',
        {
          type: 'button',
          'data-testid': 'simulate-edit',
          onClick: () => onContentChange?.('<p>Несохранённый текст</p>'),
        },
        'Edit',
      ),
    ),
}));

import Editor from './Editor';

const BOOK_ID = 'book-1';
const LAST_CHAPTER_KEY = `lastChapter_${BOOK_ID}`;

const dummyBook: Book = {
  id: BOOK_ID,
  user_id: 'user-1',
  imported_words: 0, is_sample: false,
  title: 'Тихий город',
  author: 'Автор',
  genre: 'Роман',
  genres: ['Роман'],
  cover: null,
  daily_goal: 500,
  goal: 50000,
  words: 1000,
  share_token: null,
  map_bg_url: null,
  map_template: null,
  series_id: null,
  series_order: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-11-30T00:00:00Z',
};

function makeChapter(id: string, position: number, title: string): ChapterMeta {
  return {
    id,
    book_id: BOOK_ID,
    user_id: 'user-1',
    title,
    position,
    synopsis: '',
    words: 500,
    status: 'draft',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-11-30T00:00:00Z',
  };
}

let latestSearch = '';
let latestState: unknown;
function LocationProbe() {
  const loc = useLocation();
  latestSearch = loc.search;
  latestState = loc.state;
  return null;
}

describe('Editor — удаление главы, отмена autosave и очистка URL / localStorage', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    localStorage.clear();
    latestSearch = '';

    getBookMock.mockResolvedValue(dummyBook);
    getChapterContentMock.mockImplementation((id: string) =>
      Promise.resolve({ id, content: '<p>Исходный текст</p>' }),
    );
    deleteChapterMock.mockResolvedValue(undefined);
    updateChapterMetaMock.mockResolvedValue(null);

    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
    }
    container?.remove();
    queryClient.clear();
    vi.useRealTimers();
  });

  function mountEditor(chapters: ChapterMeta[], initialUrl: string | { pathname: string; search: string; state: unknown }) {
    listChaptersMetaMock.mockResolvedValue(chapters);
    queryClient.setQueryData(QUERY_KEYS.book(BOOK_ID), dummyBook);
    queryClient.setQueryData(QUERY_KEYS.chapters(BOOK_ID), chapters);
    queryClient.setQueryData(QUERY_KEYS.draftScenes(BOOK_ID), []);
    for (const c of chapters) {
      queryClient.setQueryData(QUERY_KEYS.chapterContent(c.id), { id: c.id, content: '<p>Исходный текст</p>' });
    }

    act(() => {
      root!.render(
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(
            MemoryRouter,
            { initialEntries: [initialUrl] },
            createElement(LocationProbe),
            createElement(
              Routes,
              null,
              createElement(Route, { path: '/books/:id/editor', element: createElement(Editor) }),
            ),
          ),
        ),
      );
    });
  }

  describe('новая глава с доски или из структуры', () => {
    const newChapter = { pathname: `/books/${BOOK_ID}/editor`, search: '?chapter=c2', state: { newChapter: 'c2' } };
    const cursorFor = () => container!.querySelector('[data-testid="editor-hybrid-stub"]')!.getAttribute('data-cursor-for');
    const open = async (touch = false) => {
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: touch && query === '(pointer: coarse)' }));
      mountEditor([makeChapter('c1', 0, 'Глава 1'), makeChapter('c2', 1, 'Глава 2')], newChapter);
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    };

    afterEach(() => vi.unstubAllGlobals());

    it('редактор получает её для курсора, а метка уходит из истории: обновление и «Назад» не повторят', async () => {
      await open();
      expect(cursorFor()).toBe('c2');
      expect(latestSearch).toBe('?chapter=c2');
      expect(latestState).toBeNull();
    });

    it('на сенсорном экране курсор не ставится: клавиатура закрыла бы пол-экрана', async () => {
      await open(true);
      expect(cursorFor()).toBe('');
      expect(latestState).toBeNull();
    });
  });

  // T-39: перечитывание ради пропавшей главы не должно превращать сбой сети в экран ошибки.
  it('глава из URL не в списке, а перечитать не вышло — редактор остаётся и открывает первую', async () => {
    mountEditor([makeChapter('c1', 0, 'Глава 1'), makeChapter('c2', 1, 'Глава 2')], `/books/${BOOK_ID}/editor?chapter=c3`);
    listChaptersMetaMock.mockRejectedValue(new Error('Failed to fetch'));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(listChaptersMetaMock).toHaveBeenCalled();
    expect(container!.textContent).not.toContain('Ошибка');
    expect(latestSearch).toBe('?chapter=c1');
  });

  it('отменяет отложенный autosave при удалении активной главы и переключает URL и localStorage на оставшуюся', async () => {
    const ch1 = makeChapter('ch-1', 0, 'Глава 1');
    const ch2 = makeChapter('ch-2', 1, 'Глава 2');
    localStorage.setItem(LAST_CHAPTER_KEY, 'ch-1');

    mountEditor([ch1, ch2], `/books/${BOOK_ID}/editor?chapter=ch-1`);

    // Набираем текст — запускается отложенный autosave для ch-1
    const editBtn = container!.querySelector<HTMLButtonElement>('[data-testid="simulate-edit"]')!;
    act(() => {
      editBtn.click();
    });

    // Сразу удаляем ch-1 через сайдбар
    const firstStatusBtn = container!.querySelectorAll<HTMLButtonElement>('button[aria-label^="Статус главы"]')[0];
    act(() => {
      firstStatusBtn.click();
    });
    const deleteItem = Array.from(container!.querySelectorAll<HTMLButtonElement>('div[role="menu"] button')).find(
      (b) => b.textContent?.trim() === 'Удалить главу',
    )!;
    act(() => {
      deleteItem.click();
    });
    const confirmBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('div[role="menu"] button')).find(
      (b) => b.textContent?.trim() === 'Удалить',
    )!;
    await act(async () => {
      confirmBtn.click();
    });

    // Проматываем время больше debounce autosave (700ms)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });

    expect(deleteChapterMock).toHaveBeenCalledExactlyOnceWith('ch-1');
    expect(updateChapterMetaMock).not.toHaveBeenCalled();
    expect(createVersionMock).not.toHaveBeenCalled();
    expect(latestSearch).toBe('?chapter=ch-2');
    expect(localStorage.getItem(LAST_CHAPTER_KEY)).toBe('ch-2');
  });

  it('при удалении последней главы очищает параметр chapter из URL и удаляет lastChapter из localStorage', async () => {
    const ch1 = makeChapter('ch-1', 0, 'Глава 1');
    localStorage.setItem(LAST_CHAPTER_KEY, 'ch-1');

    mountEditor([ch1], `/books/${BOOK_ID}/editor?chapter=ch-1`);
    expect(latestSearch).toBe('?chapter=ch-1');

    const statusBtn = container!.querySelector<HTMLButtonElement>('button[aria-label^="Статус главы"]')!;
    act(() => {
      statusBtn.click();
    });
    const deleteItem = Array.from(container!.querySelectorAll<HTMLButtonElement>('div[role="menu"] button')).find(
      (b) => b.textContent?.trim() === 'Удалить главу',
    )!;
    act(() => {
      deleteItem.click();
    });
    const confirmBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('div[role="menu"] button')).find(
      (b) => b.textContent?.trim() === 'Удалить',
    )!;
    await act(async () => {
      confirmBtn.click();
    });

    expect(deleteChapterMock).toHaveBeenCalledExactlyOnceWith('ch-1');
    expect(new URLSearchParams(latestSearch).get('chapter')).toBeNull();
    expect(localStorage.getItem(LAST_CHAPTER_KEY)).toBeNull();
  });

  it('при ошибке удаления последней главы не очищает URL/localStorage и показывает ErrorBanner', async () => {
    deleteChapterMock.mockRejectedValueOnce(new Error('Не удалось удалить главу'));
    const ch1 = makeChapter('ch-1', 0, 'Глава 1');
    localStorage.setItem(LAST_CHAPTER_KEY, 'ch-1');

    mountEditor([ch1], `/books/${BOOK_ID}/editor?chapter=ch-1`);

    const statusBtn = container!.querySelector<HTMLButtonElement>('button[aria-label^="Статус главы"]')!;
    act(() => {
      statusBtn.click();
    });
    const deleteItem = Array.from(container!.querySelectorAll<HTMLButtonElement>('div[role="menu"] button')).find(
      (b) => b.textContent?.trim() === 'Удалить главу',
    )!;
    act(() => {
      deleteItem.click();
    });
    const confirmBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('div[role="menu"] button')).find(
      (b) => b.textContent?.trim() === 'Удалить',
    )!;
    await act(async () => {
      confirmBtn.click();
    });

    expect(container!.querySelector('[role="alert"]')?.textContent).toContain('Не удалось удалить главу');
    expect(latestSearch).toBe('?chapter=ch-1');
    expect(localStorage.getItem(LAST_CHAPTER_KEY)).toBe('ch-1');
  });

  it('при ошибке удаления активной главы в книге с 2+ главами не переключает преждевременно URL и localStorage', async () => {
    let rejectDelete!: (e: Error) => void;
    deleteChapterMock.mockImplementationOnce(
      () => new Promise<void>((_res, rej) => { rejectDelete = rej; }),
    );
    const ch1 = makeChapter('ch-1', 0, 'Глава 1');
    const ch2 = makeChapter('ch-2', 1, 'Глава 2');
    localStorage.setItem(LAST_CHAPTER_KEY, 'ch-1');

    mountEditor([ch1, ch2], `/books/${BOOK_ID}/editor?chapter=ch-1`);

    const statusBtn = container!.querySelectorAll<HTMLButtonElement>('button[aria-label^="Статус главы"]')[0];
    act(() => { statusBtn.click(); });
    const deleteItem = Array.from(container!.querySelectorAll<HTMLButtonElement>('div[role="menu"] button')).find(
      (b) => b.textContent?.trim() === 'Удалить главу',
    )!;
    act(() => { deleteItem.click(); });
    const confirmBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('div[role="menu"] button')).find(
      (b) => b.textContent?.trim() === 'Удалить',
    )!;
    act(() => { confirmBtn.click(); });

    // Пока DELETE в полёте, useEffect не должен преждевременно редиректить на ch-2
    expect(latestSearch).toBe('?chapter=ch-1');
    expect(localStorage.getItem(LAST_CHAPTER_KEY)).toBe('ch-1');

    await act(async () => {
      rejectDelete(new Error('Ошибка сети'));
      await Promise.resolve();
    });

    expect(container!.querySelector('[role="alert"]')?.textContent).toContain('Ошибка сети');
    expect(latestSearch).toBe('?chapter=ch-1');
    expect(localStorage.getItem(LAST_CHAPTER_KEY)).toBe('ch-1');
    expect(queryClient.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(BOOK_ID))?.map((c) => c.id)).toEqual(['ch-1', 'ch-2']);
  });

  it('если пользователь переключился на ch-3 пока DELETE ch-1 в полёте, завершение удаления не возвращает его на ch-2', async () => {
    let resolveDelete!: () => void;
    deleteChapterMock.mockImplementationOnce(
      () => new Promise<void>((res) => { resolveDelete = res; }),
    );
    const ch1 = makeChapter('ch-1', 0, 'Глава 1');
    const ch2 = makeChapter('ch-2', 1, 'Глава 2');
    const ch3 = makeChapter('ch-3', 2, 'Глава 3');
    localStorage.setItem(LAST_CHAPTER_KEY, 'ch-1');

    mountEditor([ch1, ch2, ch3], `/books/${BOOK_ID}/editor?chapter=ch-1`);

    act(() => { container!.querySelectorAll<HTMLButtonElement>('button[aria-label^="Статус главы"]')[0].click(); });
    act(() => {
      Array.from(container!.querySelectorAll<HTMLButtonElement>('div[role="menu"] button'))
        .find((b) => b.textContent?.trim() === 'Удалить главу')!.click();
    });
    act(() => {
      Array.from(container!.querySelectorAll<HTMLButtonElement>('div[role="menu"] button'))
        .find((b) => b.textContent?.trim() === 'Удалить')!.click();
    });

    // Пользователь кликает на Глава 3, пока DELETE ch-1 ещё идёт
    const ch3Btn = Array.from(container!.querySelectorAll<HTMLButtonElement>('aside.sb .sb-item')).find(
      (b) => b.textContent?.includes('Глава 3'),
    )!;
    act(() => { ch3Btn.click(); });
    expect(latestSearch).toBe('?chapter=ch-3');

    await act(async () => {
      resolveDelete();
      await Promise.resolve();
    });

    expect(latestSearch).toBe('?chapter=ch-3');
    expect(localStorage.getItem(LAST_CHAPTER_KEY)).toBe('ch-3');
  });
});

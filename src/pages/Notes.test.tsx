// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Book } from '../lib/supabase';
import type { ChapterMeta } from '../lib/chapters';
import type { Note } from '../lib/notes';
import { QUERY_KEYS } from '../lib/queries';

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

let mockIsMobile = false;

const getBookMock = vi.fn();
const listChaptersMetaMock = vi.fn();
const deleteChapterMock = vi.fn();
const updateChapterMock = vi.fn();
const renumberChaptersMock = vi.fn();
const fetchNotesMock = vi.fn();

vi.mock('../lib/supabase', () => ({
  supabase: {},
  ensureAuthReady: vi.fn(),
}));

vi.mock('../lib/auth', async (orig) => ({
  ...(await orig<typeof import('../lib/auth')>()),
  useAuth: () => ({ user: { id: 'user-1' } }),
}));

vi.mock('../lib/books', () => ({
  getBook: (...args: unknown[]) => getBookMock(...args),
  listBooks: vi.fn(() => Promise.resolve([])),
  listWritingSnapshots: vi.fn(() => Promise.resolve([])),
  updateBook: vi.fn(),
  uploadBookCover: vi.fn(),
  getBookContentCounts: vi.fn(),
  listSeries: vi.fn(),
}));

vi.mock('../lib/chapters', async (orig) => ({
  ...(await orig<typeof import('../lib/chapters')>()),
  listChaptersMeta: (...args: unknown[]) => listChaptersMetaMock(...args),
  deleteChapter: (...args: unknown[]) => deleteChapterMock(...args),
  updateChapter: (...args: unknown[]) => updateChapterMock(...args),
  renumberChapters: (...args: unknown[]) => renumberChaptersMock(...args),
}));

vi.mock('../lib/notes', async (orig) => ({
  ...(await orig<typeof import('../lib/notes')>()),
  fetchNotes: (...args: unknown[]) => fetchNotesMock(...args),
}));

vi.mock('../lib/profiles', () => ({
  getProfile: vi.fn(() => Promise.resolve(null)),
  getRegistrationOpen: vi.fn(() => Promise.resolve(true)),
}));

vi.mock('../lib/useResponsive', () => ({
  useResponsive: () => ({ isMobile: mockIsMobile }),
}));

vi.mock('../lib/useFeatureFlag', () => ({
  useFeatureFlag: () => ({ enabled: false, loading: false }),
}));

vi.mock('../components/Sidebar/SidebarFoot', () => ({
  SidebarFoot: () => createElement('div', { 'data-testid': 'sidebar-foot' }),
}));

// Сверка текста перед удалением главы проверяется в draftSceneConflict.
vi.mock('../lib/draftScenes', async (orig) => ({
  ...(await orig<typeof import('../lib/draftScenes')>()),
  deleteChapterKeeping: (id: string) => deleteChapterMock(id),
}));

import Notes from './Notes';

const BOOK_ID = 'book-1';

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
  words: 1500,
  share_token: null,
  map_bg_url: null,
  map_template: null,
  series_id: null,
  series_order: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-11-30T00:00:00Z',
};

function makeChapters(): ChapterMeta[] {
  return [
    {
      id: 'ch-1',
      book_id: BOOK_ID,
      user_id: 'user-1',
      title: 'Глава 1. Начало',
      position: 0,
      synopsis: '',
      words: 1000,
      status: 'draft',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-11-29T00:00:00Z',
    },
    {
      id: 'ch-2',
      book_id: BOOK_ID,
      user_id: 'user-1',
      title: 'Глава 2. Продолжение',
      position: 1,
      synopsis: '',
      words: 500,
      status: 'progress',
      created_at: '2026-01-02T00:00:00Z',
      updated_at: '2026-11-30T00:00:00Z',
    },
  ];
}

const dummyNotes: Note[] = [
  {
    id: 'n-1',
    book_id: BOOK_ID,
    user_id: 'user-1',
    chapter_id: 'ch-1',
    kind: 'idea',
    text: 'Заметка к первой главе',
    custom_label: null,
    custom_color: null,
    position: 0,
    created_at: '2026-11-29T00:00:00Z',
    updated_at: '2026-11-29T00:00:00Z',
  },
  {
    id: 'n-2',
    book_id: BOOK_ID,
    user_id: 'user-1',
    chapter_id: 'ch-2',
    kind: 'todo',
    text: 'Заметка ко второй главе',
    custom_label: null,
    custom_color: null,
    position: 1,
    created_at: '2026-11-30T00:00:00Z',
    updated_at: '2026-11-30T00:00:00Z',
  },
];

describe('Notes — действия с главами в сайдбаре и сброс фильтра', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    mockIsMobile = false;
    const chapters = makeChapters();
    getBookMock.mockResolvedValue(dummyBook);
    listChaptersMetaMock.mockResolvedValue(chapters);
    fetchNotesMock.mockResolvedValue(dummyNotes);
    deleteChapterMock.mockResolvedValue(undefined);
    updateChapterMock.mockResolvedValue(undefined);
    renumberChaptersMock.mockResolvedValue(undefined);

    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
    });
    queryClient.setQueryData(QUERY_KEYS.book(BOOK_ID), dummyBook);
    queryClient.setQueryData(QUERY_KEYS.chapters(BOOK_ID), chapters);
    queryClient.setQueryData(QUERY_KEYS.notes(BOOK_ID), dummyNotes);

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
  });

  async function mountNotes() {
    await act(async () => {
      root!.render(
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(
            MemoryRouter,
            { initialEntries: [`/books/${BOOK_ID}/notes`] },
            createElement(
              Routes,
              null,
              createElement(Route, { path: '/books/:id/notes', element: createElement(Notes) }),
            ),
          ),
        ),
      );
    });
  }

  it('удаляет главу, по которой активен фильтр, и сбрасывает activeChapterId в null', async () => {
    await mountNotes();

    // Включаем фильтр по Глава 1
    const ch1Btn = Array.from(container!.querySelectorAll<HTMLButtonElement>('aside.sb .sb-item')).find(
      (b) => b.textContent?.includes('Глава 1. Начало'),
    )!;
    act(() => {
      ch1Btn.click();
    });
    expect(container!.querySelector('.collection-toolbar__chapter')?.textContent).toContain('Глава 1. Начало');

    // Удаляем Глава 1 через меню статуса
    const firstStatusBtn = container!.querySelectorAll<HTMLButtonElement>('aside.sb button[aria-label^="Статус главы"]')[0];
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

    expect(deleteChapterMock).toHaveBeenCalledExactlyOnceWith('ch-1');
    // Фильтр по удалённой главе сброшен
    expect(container!.querySelector('.collection-toolbar__chapter')).toBeNull();
    expect(container!.querySelector('aside.sb')?.textContent).not.toContain('Глава 1. Начало');
  });

  it('удаление неактивной главы сохраняет текущий фильтр по другой главе', async () => {
    await mountNotes();

    // Фильтр по Глава 1
    const ch1Btn = Array.from(container!.querySelectorAll<HTMLButtonElement>('aside.sb .sb-item')).find(
      (b) => b.textContent?.includes('Глава 1. Начало'),
    )!;
    act(() => {
      ch1Btn.click();
    });
    expect(container!.querySelector('.collection-toolbar__chapter')?.textContent).toContain('Глава 1. Начало');

    // Удаляем Глава 2
    const secondStatusBtn = container!.querySelectorAll<HTMLButtonElement>('aside.sb button[aria-label^="Статус главы"]')[1];
    act(() => {
      secondStatusBtn.click();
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

    expect(deleteChapterMock).toHaveBeenCalledExactlyOnceWith('ch-2');
    expect(container!.querySelector('.collection-toolbar__chapter')?.textContent).toContain('Глава 1. Начало');
  });

  it('при ошибке удаления показывает ErrorBanner и не сбрасывает активный фильтр', async () => {
    deleteChapterMock.mockRejectedValueOnce(new Error('Ошибка БД'));
    await mountNotes();

    const ch1Btn = Array.from(container!.querySelectorAll<HTMLButtonElement>('aside.sb .sb-item')).find(
      (b) => b.textContent?.includes('Глава 1. Начало'),
    )!;
    act(() => {
      ch1Btn.click();
    });

    const firstStatusBtn = container!.querySelectorAll<HTMLButtonElement>('aside.sb button[aria-label^="Статус главы"]')[0];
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

    expect(container!.querySelector('[role="alert"]')?.textContent).toContain('Ошибка БД');
    expect(container!.querySelector('.collection-toolbar__chapter')).not.toBeNull();
  });

  it('меняет статус и тип главы из сайдбара Notes', async () => {
    await mountNotes();

    act(() => {
      container!.querySelectorAll<HTMLButtonElement>('aside.sb button[aria-label^="Статус главы"]')[0].click();
    });
    const doneBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('div[role="menu"] button')).find(
      (b) => b.textContent?.includes('Готово'),
    )!;
    await act(async () => {
      doneBtn.click();
    });
    expect(updateChapterMock).toHaveBeenCalledWith('ch-1', { status: 'done' });

    act(() => {
      container!.querySelectorAll<HTMLButtonElement>('aside.sb button[aria-label^="Статус главы"]')[0].click();
    });
    const prologueBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('div[role="menu"] button')).find(
      (b) => b.textContent?.includes('Пролог'),
    )!;
    await act(async () => {
      prologueBtn.click();
    });
    expect(renumberChaptersMock).toHaveBeenCalled();
  });

  it('удаляет главу из MobileSidebarDrawer на мобильном экране', async () => {
    mockIsMobile = true;
    await mountNotes();

    const navBtn = container!.querySelector<HTMLButtonElement>('button[aria-label="Навигация"]')!;
    act(() => {
      navBtn.click();
    });

    const drawer = document.querySelector('[role="dialog"]')!;
    expect(drawer).toBeTruthy();

    const statusBtn = drawer.querySelectorAll<HTMLButtonElement>('button[aria-label^="Статус главы"]')[0];
    act(() => {
      statusBtn.click();
    });
    const deleteItem = Array.from(drawer.querySelectorAll<HTMLButtonElement>('div[role="menu"] button')).find(
      (b) => b.textContent?.trim() === 'Удалить главу',
    )!;
    act(() => {
      deleteItem.click();
    });
    const confirmBtn = Array.from(drawer.querySelectorAll<HTMLButtonElement>('div[role="menu"] button')).find(
      (b) => b.textContent?.trim() === 'Удалить',
    )!;
    await act(async () => {
      confirmBtn.click();
    });

    expect(deleteChapterMock).toHaveBeenCalledExactlyOnceWith('ch-1');
  });
});

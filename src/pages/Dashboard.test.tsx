// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Book } from '../lib/supabase';
import type { ChapterMeta } from '../lib/chapters';
import { QUERY_KEYS } from '../lib/queries';

let mockIsMobile = false;

const getBookMock = vi.fn();
const listWritingSnapshotsMock = vi.fn();
const listChaptersMetaMock = vi.fn();
const deleteChapterMock = vi.fn();
const updateChapterMock = vi.fn();
const renumberChaptersMock = vi.fn();
const listCharactersPageMock = vi.fn();

vi.mock('../lib/supabase', () => ({
  supabase: {},
  ensureAuthReady: vi.fn(),
}));

vi.mock('../lib/books', () => ({
  getBook: (...args: unknown[]) => getBookMock(...args),
  listBooks: vi.fn(() => Promise.resolve([])),
  listWritingSnapshots: (...args: unknown[]) => listWritingSnapshotsMock(...args),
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

vi.mock('../lib/characters', async (orig) => ({
  ...(await orig<typeof import('../lib/characters')>()),
  listCharactersPage: (...args: unknown[]) => listCharactersPageMock(...args),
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

vi.mock('../lib/auth', async (orig) => ({
  ...(await orig<typeof import('../lib/auth')>()),
  useAuth: () => ({ user: { id: 'owner' } }),
}));

vi.mock('../components/CollaboratorsModal', () => ({
  CollaboratorsModal: () => null,
}));

vi.mock('../components/Sidebar/SidebarFoot', () => ({
  SidebarFoot: () => createElement('div', { 'data-testid': 'sidebar-foot' }),
}));

vi.mock('../components/ActivityHeatmap', () => ({
  ActivityHeatmap: () => createElement('div', { 'data-testid': 'activity-heatmap' }),
}));

vi.mock('../components/EditBookModal', () => ({
  EditBookModal: () => null,
}));

// Сверка текста перед удалением главы проверяется в draftSceneConflict.
vi.mock('../lib/draftScenes', async (orig) => ({
  ...(await orig<typeof import('../lib/draftScenes')>()),
  deleteChapterKeeping: (id: string) => deleteChapterMock(id),
}));

import Dashboard from './Dashboard';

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

describe('Dashboard — действия с главами в сайдбаре', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    mockIsMobile = false;
    const chapters = makeChapters();
    getBookMock.mockResolvedValue(dummyBook);
    listChaptersMetaMock.mockResolvedValue(chapters);
    listCharactersPageMock.mockResolvedValue([]);
    listWritingSnapshotsMock.mockResolvedValue([]);
    deleteChapterMock.mockResolvedValue(undefined);
    updateChapterMock.mockResolvedValue(undefined);
    renumberChaptersMock.mockResolvedValue(undefined);

    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
    });
    queryClient.setQueryData(QUERY_KEYS.book(BOOK_ID), dummyBook);
    queryClient.setQueryData(QUERY_KEYS.chapters(BOOK_ID), chapters);
    queryClient.setQueryData(QUERY_KEYS.characters(BOOK_ID), { pages: [[]], pageParams: [0] });
    queryClient.setQueryData(QUERY_KEYS.writingSnapshots(BOOK_ID), []);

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

  function mountDashboard() {
    act(() => {
      root!.render(
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(
            MemoryRouter,
            { initialEntries: [`/books/${BOOK_ID}`] },
            createElement(
              Routes,
              null,
              createElement(Route, { path: '/books/:id', element: createElement(Dashboard) }),
              createElement(Route, { path: '/books/:id/editor', element: createElement('div', null, 'Editor') }),
            ),
          ),
        ),
      );
    });
  }

  it('удаляет главу через меню кружка статуса в сайдбаре и обновляет список глав', async () => {
    mountDashboard();

    const statusBtns = container!.querySelectorAll<HTMLButtonElement>('button[aria-label^="Статус главы"]');
    expect(statusBtns.length).toBe(2);

    act(() => {
      statusBtns[0].click();
    });

    const deleteItem = Array.from(container!.querySelectorAll<HTMLButtonElement>('div[role="menu"] button')).find(
      (b) => b.textContent?.trim() === 'Удалить главу',
    )!;
    expect(deleteItem).toBeTruthy();

    act(() => {
      deleteItem.click();
    });

    const confirmBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('div[role="menu"] button')).find(
      (b) => b.textContent?.trim() === 'Удалить',
    )!;
    expect(confirmBtn).toBeTruthy();

    await act(async () => {
      confirmBtn.click();
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(deleteChapterMock).toHaveBeenCalledExactlyOnceWith('ch-1');
    expect(container!.querySelector('[role="alert"]')).toBeNull();
    expect(listChaptersMetaMock).not.toHaveBeenCalled();
    expect(queryClient.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(BOOK_ID))?.map((c) => c.id)).toEqual(['ch-2']);
    expect(container!.querySelector('aside.sb')?.textContent).not.toContain('Глава 1. Начало');
    expect(container!.querySelector('aside.sb')?.textContent).toContain('Глава 2. Продолжение');
    // Активные запросы Dashboard (book и writingSnapshots) рефетчатся после успешного удаления
    expect(getBookMock).toHaveBeenCalledWith(BOOK_ID);
    expect(listWritingSnapshotsMock).toHaveBeenCalled();
  });

  it('меняет статус и тип главы через сайдбар Dashboard', async () => {
    mountDashboard();

    const firstStatusBtn = container!.querySelectorAll<HTMLButtonElement>('button[aria-label^="Статус главы"]')[0];
    act(() => {
      firstStatusBtn.click();
    });
    const doneBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('div[role="menu"] button')).find(
      (b) => b.textContent?.includes('Готово'),
    )!;
    await act(async () => {
      doneBtn.click();
    });
    expect(updateChapterMock).toHaveBeenCalledWith('ch-1', { status: 'done' });

    act(() => {
      container!.querySelectorAll<HTMLButtonElement>('button[aria-label^="Статус главы"]')[0].click();
    });
    const prologueBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('div[role="menu"] button')).find(
      (b) => b.textContent?.includes('Пролог'),
    )!;
    await act(async () => {
      prologueBtn.click();
    });
    expect(renumberChaptersMock).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'ch-1', title: 'Пролог. Начало' }),
      expect.objectContaining({ id: 'ch-2', title: 'Глава 1. Продолжение' }),
    ]);
  });

  it('при ошибке удаления показывает неразрушающий ErrorBanner и позволяет его закрыть', async () => {
    deleteChapterMock.mockRejectedValueOnce(new Error('Сервер недоступен'));
    mountDashboard();

    act(() => {
      container!.querySelectorAll<HTMLButtonElement>('button[aria-label^="Статус главы"]')[0].click();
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

    const alert = container!.querySelector('[role="alert"]');
    expect(alert).toBeTruthy();
    expect(alert!.textContent).toContain('Сервер недоступен');
    // Дашборд не заменён на фатальный экран ошибки
    expect(container!.textContent).toContain('Дэшборд · Тихий город');

    const closeBtn = alert!.querySelector<HTMLButtonElement>('button[aria-label="Закрыть"]')!;
    act(() => {
      closeBtn.click();
    });
    expect(container!.querySelector('[role="alert"]')).toBeNull();
  });

  it('удаляет главу из мобильного сайдбара (drawer)', async () => {
    mockIsMobile = true;
    mountDashboard();

    const navBtn = container!.querySelector<HTMLButtonElement>('button[aria-label="Навигация"]')!;
    expect(navBtn).toBeTruthy();
    act(() => {
      navBtn.click();
    });

    const drawer = container!.querySelector('[role="dialog"][aria-label="Навигация"]')!;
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

  it('Escape при открытом меню главы в мобильном drawer закрывает только меню, а не весь drawer', () => {
    mockIsMobile = true;
    mountDashboard();

    act(() => {
      container!.querySelector<HTMLButtonElement>('button[aria-label="Навигация"]')!.click();
    });
    const drawer = container!.querySelector('[role="dialog"][aria-label="Навигация"]')!;
    expect(drawer).toBeTruthy();

    const statusBtn = drawer.querySelectorAll<HTMLButtonElement>('button[aria-label^="Статус главы"]')[0];
    act(() => {
      statusBtn.click();
    });
    expect(drawer.querySelector('div[role="menu"]')).toBeTruthy();

    // Первый Escape закрывает только меню главы
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(drawer.querySelector('div[role="menu"]')).toBeNull();
    expect(container!.querySelector('[role="dialog"][aria-label="Навигация"]')).toBeTruthy();

    // Второй Escape закрывает уже сам drawer
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(container!.querySelector('[role="dialog"][aria-label="Навигация"]')).toBeNull();
  });

  it('когда доступ к книге отозван (книга есть в кэше, сервер отвечает NOT_FOUND), показывает «Книга не найдена», а не старую шапку', async () => {
    getBookMock.mockRejectedValue(Object.assign(new Error('Книга не найдена'), { code: 'NOT_FOUND', status: 404 }));
    mountDashboard();
    expect(container!.textContent).toContain('Тихий город');

    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: QUERY_KEYS.book(BOOK_ID) });
    });

    expect(container!.textContent).toContain('404');
    expect(container!.textContent).toContain('Книга не найдена');
    expect(container!.textContent).not.toContain('Ошибка загрузки');
    expect(container!.textContent).not.toContain('Тихий город');
  });
});

// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Book } from '../lib/supabase';
import type { ChapterMeta } from '../lib/chapters';
import { QUERY_KEYS } from '../lib/queries';
import { toLocalISODate } from '../lib/dates';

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
  uploadBookCover: () => Promise.reject(new Error('Failed to fetch')),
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

let uploadCover: ((f: File) => Promise<string | null>) | undefined;
vi.mock('../components/EditBookModal', () => ({
  EditBookModal: (p: { onUploadCover?: typeof uploadCover }) => { uploadCover = p.onUploadCover; return null; },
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

  const cast = Array.from({ length: 60 }, (_, i) => ({ id: `c${i}`, book_id: BOOK_ID, name: `Герой ${i}`, role: i < 3 || i > 57 ? 'protagonist' : 'secondary', position: i }));
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); }); };
  const charactersTile = () => [...container!.querySelectorAll('.dash-stat-grid > div')].find((el) => el.textContent?.startsWith('Персонажей'))?.textContent;

  const daysTile = (patch: Partial<Book>) => {
    queryClient.setQueryData(QUERY_KEYS.book(BOOK_ID), { ...dummyBook, created_at: new Date().toISOString(), ...patch });
    mountDashboard();
    return [...container!.querySelectorAll('.dash-stat-grid > div')].find((el) => el.textContent?.startsWith('Дней в работе'))?.textContent;
  };

  it('только что импортированная рукопись не выдаётся за написанное за день', () => {
    expect(daysTile({ words: 52_000, imported_words: 52_000 })).not.toContain('в среднем');
  });

  it('среднее за день склоняется по числу', () => {
    expect(daysTile({ words: 52_001, imported_words: 52_000 })).toContain('в среднем 1 слово/день');
  });

  it('книга, начатая в другом году, называет год', () => {
    const year = new Date().getFullYear() - 1;
    expect(daysTile({ created_at: new Date(year, 10, 22, 12).toISOString() })).toContain(`с 22 ноября ${year}`);
  });

  it('перевыполненная цель: процент настоящий, полоса не шире дорожки', () => {
    queryClient.setQueryData(QUERY_KEYS.book(BOOK_ID), { ...dummyBook, words: 90_500, goal: 80_000 });
    mountDashboard();
    expect(container!.textContent).toContain('113% от цели');
    expect(container!.textContent).toMatch(/90.500 \/ 80.000 · 113%/);
    const bar = [...container!.querySelectorAll<HTMLElement>('div')].find((el) => el.style.background.includes('linear-gradient(90deg'));
    expect(bar?.style.width).toBe('100%');
  });

  it('сбой загрузки обложки доходит до окна книги, а не остаётся в консоли', async () => {
    mountDashboard();
    await settle();
    await expect(uploadCover!(new File(['x'], 'c.png'))).rejects.toThrow('Failed to fetch');
  });

  it('считает всех персонажей книги, а не первые 50', async () => {
    queryClient.removeQueries({ queryKey: QUERY_KEYS.characters(BOOK_ID) });
    listCharactersPageMock.mockImplementation(async (_book: string, from: number, to: number) => cast.slice(from, to + 1));
    mountDashboard();
    await settle();
    expect(charactersTile()).toBe('Персонажей605 главных55 второстепенных');
  });

  it('остальные персонажи не загрузились: дашборд на месте, а число не выдаётся за полное', async () => {
    queryClient.removeQueries({ queryKey: QUERY_KEYS.characters(BOOK_ID) });
    listCharactersPageMock.mockImplementation(async (_book: string, from: number, to: number) => {
      if (from > 0) throw new Error('сбой');
      return cast.slice(from, to + 1);
    });
    mountDashboard();
    await settle();
    expect(queryClient.getQueryState(QUERY_KEYS.characters(BOOK_ID))?.error).toBeTruthy();
    expect(container!.textContent).not.toContain('Ошибка загрузки');
    expect(charactersTile()).toBe('Персонажей50+загружены не все—');
  });

  it.each([
    ['книги', QUERY_KEYS.book(BOOK_ID), getBookMock],
    ['глав', QUERY_KEYS.chapters(BOOK_ID), listChaptersMetaMock],
    ['графика активности', QUERY_KEYS.writingSnapshots(BOOK_ID), listWritingSnapshotsMock],
  ])('фоновое обновление %s сорвалось: загруженный дашборд остаётся на экране', async (_name, queryKey, request) => {
    mountDashboard();
    request.mockRejectedValue(new Error('сбой'));
    await act(async () => { await queryClient.invalidateQueries({ queryKey }); });
    await settle();
    expect(queryClient.getQueryState(queryKey)?.error).toBeTruthy();
    expect(container!.textContent).not.toContain('Ошибка загрузки');
    expect(charactersTile()).toBeTruthy();
  });

  it('статистика письма не пришла: главы на месте, причина и повтор — в карточке графика', async () => {
    queryClient.removeQueries({ queryKey: QUERY_KEYS.writingSnapshots(BOOK_ID) });
    listWritingSnapshotsMock.mockRejectedValue(new Error('сбой'));
    mountDashboard();
    await settle();
    expect(container!.textContent).not.toContain('Ошибка загрузки');
    expect(container!.querySelectorAll('aside.sb button[aria-label^="Статус главы"]').length).toBe(2);
    expect(container!.textContent).toContain('Историю активности не удалось загрузить.');

    listWritingSnapshotsMock.mockResolvedValue([]);
    const retry = [...container!.querySelectorAll('button')].find((b) => b.textContent === 'Повторить')!;
    act(() => retry.click());
    await settle();
    expect(container!.textContent).not.toContain('Историю активности не удалось загрузить.');
    expect(container!.textContent).toContain('Данных пока нет');
  });

  it('статистика письма не пришла без сети: обещает появиться после подключения', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    onTestFinished(() => onLine.mockRestore());
    queryClient.setDefaultOptions({ queries: { retry: false, networkMode: 'always' } });
    queryClient.removeQueries({ queryKey: QUERY_KEYS.writingSnapshots(BOOK_ID) });
    listWritingSnapshotsMock.mockRejectedValue(new TypeError('Failed to fetch'));
    mountDashboard();
    await settle();
    expect(container!.querySelector('aside.sb')).toBeTruthy();
    expect(container!.textContent).toContain('Нет сети — появится после подключения.');
  });

  it('герои не пришли: главы на месте, а карточка не выдаёт сбой за пустую картотеку', async () => {
    queryClient.removeQueries({ queryKey: QUERY_KEYS.characters(BOOK_ID) });
    listCharactersPageMock.mockRejectedValue(new Error('сбой'));
    mountDashboard();
    await settle();
    expect(container!.textContent).not.toContain('Ошибка загрузки');
    expect(container!.querySelectorAll('aside.sb button[aria-label^="Статус главы"]').length).toBe(2);
    expect(charactersTile()).toBe('Персонажей—не удалось загрузить—');
  });

  it('глав нет ни в кэше, ни на сервере: показывает ошибку', async () => {
    queryClient.removeQueries({ queryKey: QUERY_KEYS.chapters(BOOK_ID) });
    listChaptersMetaMock.mockRejectedValue(new Error('сбой'));
    mountDashboard();
    await settle();
    expect(container!.textContent).toContain('Ошибка загрузкисбой');
  });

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
    ], expect.arrayContaining([expect.objectContaining({ id: 'ch-2', title: 'Глава 2. Продолжение' })]));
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

  describe('«Продолжить писать» и прогноз цели', () => {
    const daysAgo = (n: number) => {
      const d = new Date();
      d.setDate(d.getDate() - n);
      return toLocalISODate(d);
    };
    const writtenSnapshots = (perDay: number, days: number) =>
      Array.from({ length: days }, (_, i) => ({ date: daysAgo(i), words: 1500, written_words: perDay }));

    it('ведёт в главу с самой свежей правкой и называет её по заголовку', () => {
      mountDashboard();

      const cta = container!.querySelector<HTMLAnchorElement>('a.db-continue__cta')!;
      expect(cta.textContent).toContain('Продолжить писать');
      expect(cta.getAttribute('href')).toBe(`/books/${BOOK_ID}/editor?chapter=ch-2`);
      expect(container!.querySelector('.db-continue__title')?.textContent).toBe('Глава 2. Продолжение');
      expect(container!.querySelector('.db-continue__meta')?.textContent).toContain('500 слов');
    });

    it('после удаления свежей главы переключается на предыдущую', () => {
      queryClient.setQueryData(QUERY_KEYS.chapters(BOOK_ID), makeChapters().slice(0, 1));
      mountDashboard();

      expect(container!.querySelector('a.db-continue__cta')?.getAttribute('href')).toBe(`/books/${BOOK_ID}/editor?chapter=ch-1`);
    });

    it('в пустой книге блока нет: остаётся приглашение начать', () => {
      const emptyBook = { ...dummyBook, words: 0 };
      getBookMock.mockResolvedValue(emptyBook);
      queryClient.setQueryData(QUERY_KEYS.book(BOOK_ID), emptyBook);
      queryClient.setQueryData(QUERY_KEYS.chapters(BOOK_ID), []);
      mountDashboard();

      expect(container!.querySelector('.db-continue')).toBeNull();
      expect(container!.textContent).toContain('Книга создана. Пора начинать.');
    });

    it('нереальный срок не показывает: вместо «через N дней» — сколько написано за неделю', () => {
      queryClient.setQueryData(QUERY_KEYS.writingSnapshots(BOOK_ID), writtenSnapshots(30, 3));
      mountDashboard();

      expect(container!.textContent).toContain('За 7 дней вы написали');
      expect(container!.textContent).toContain('90 слов');
      expect(container!.textContent).not.toContain('завершение через');
    });

    it('устойчивый темп показывает срок до цели', () => {
      queryClient.setQueryData(QUERY_KEYS.writingSnapshots(BOOK_ID), writtenSnapshots(3000, 3));
      mountDashboard();

      expect(container!.textContent).toContain('завершение через');
      expect(container!.textContent).not.toContain('За 7 дней вы написали');
    });
  });
});

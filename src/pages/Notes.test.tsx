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
const createNoteMock = vi.fn();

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
  createNote: (...args: unknown[]) => createNoteMock(...args),
  updateNote: vi.fn(async (id: string, kind: string, text: string) => ({ id, kind, text, chapter_id: null, created_at: '2026-01-01T00:00:00Z' })),
  deleteNote: vi.fn(async () => undefined),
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

// В jsdom у сетки нет высоты: без подмены виртуализация не рисует карточки.
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 172,
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, key: index, start: index * 172 })),
  }),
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

  it('заметка другого года показывает год', async () => {
    const year = new Date().getFullYear() - 1;
    const old = [{ ...dummyNotes[0], created_at: new Date(year, 5, 3, 12).toISOString() }];
    fetchNotesMock.mockResolvedValue(old);
    queryClient.setQueryData(QUERY_KEYS.notes(BOOK_ID), old);
    await mountNotes();
    expect(container!.textContent).toMatch(new RegExp(`3 июн\\S* ${year}`));
  });

  it('после удаления заметки фокус переходит на соседнюю, а после последней — на «Добавить заметку»', async () => {
    await mountNotes();
    const findCard = (text: string) => container!.querySelector<HTMLElement>(`[aria-label="Открыть заметку: ${text}"]`);
    const deleteNote = async (text: string) => {
      const card = findCard(text)!;
      act(() => { card.focus(); card.click(); });
      const button = (scope: string) => [...document.querySelectorAll<HTMLButtonElement>(`${scope} button`)].find((b) => b.textContent?.trim() === 'Удалить')!;
      act(() => { button('.note-modal-panel').focus(); button('.note-modal-panel').click(); });
      act(() => button('[role="alertdialog"]').focus());
      await act(async () => {
        button('[role="alertdialog"]').click();
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(findCard(text)).toBeNull();
    };
    const focused = () => document.activeElement?.getAttribute('aria-label');

    await deleteNote('Заметка к первой главе');
    expect(focused()).toBe('Открыть заметку: Заметка ко второй главе');
    await deleteNote('Заметка ко второй главе');
    expect(focused()).toBe('Добавить заметку');
  });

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

  const button = (label: string) => Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === label)!;
  const question = () => document.querySelector('[role="alertdialog"]');
  const overlay = () => container!.querySelector<HTMLElement>('.note-modal-overlay');
  const field = () => container!.querySelector<HTMLTextAreaElement>('textarea')!;

  function type(text: string) {
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), text);
      field().dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  async function editFirstNote() {
    await mountNotes();
    act(() => container!.querySelector<HTMLElement>('.note-card')!.click());
    act(() => button('Изменить').click());
  }

  it('клик мимо окна не выбрасывает правку заметки без вопроса', async () => {
    await editFirstNote();
    type('Новая мысль');
    act(() => overlay()!.click());
    expect(question()?.textContent).toContain('Закрыть без сохранения?');

    act(() => question()!.querySelector<HTMLButtonElement>('button')!.click());
    expect(field().value).toBe('Новая мысль');

    act(() => overlay()!.click());
    await act(async () => button('Не сохранять').click());
    expect(overlay()).toBeNull();
  });

  it('смена одного только типа тоже не пропадает без вопроса', async () => {
    await editFirstNote();
    const other = [...container!.querySelectorAll<HTMLButtonElement>('.note-modal-panel .note-kind-chip')]
      .find((chip) => chip.getAttribute('aria-pressed') !== 'true')!;
    act(() => other.click());
    act(() => overlay()!.click());
    expect(question()?.textContent).toContain('Закрыть без сохранения?');
  });

  it('без изменений окно закрывается сразу', async () => {
    await editFirstNote();
    act(() => overlay()!.click());
    expect(overlay()).toBeNull();
    expect(question()).toBeNull();
  });

  it.each(['Сохранить', 'Отмена', 'Escape', 'Не сохранять'])('правка закончилась (%s): окно заметки по-прежнему закрывается по Escape', async (how) => {
    await editFirstNote();
    // Отложенный фокус открытия окна не должен подменить собой проверяемый.
    await act(async () => { await new Promise((resolve) => requestAnimationFrame(resolve)); });
    const press = (el: Element) => act(() => { el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    act(() => field().focus());
    if (how === 'Escape') press(field());
    else if (how === 'Не сохранять') {
      type('Новая мысль');
      press(field());
      await act(async () => { button(how).focus(); button(how).click(); });
    } else await act(async () => { button(how).focus(); button(how).click(); });
    expect(field()).toBeNull();
    expect(document.activeElement).toBe(container!.querySelector('.note-modal-panel'));
    press(document.activeElement!);
    expect(overlay()).toBeNull();
  });

  it('Escape в новой заметке с текстом сначала спрашивает', async () => {
    await mountNotes();
    act(() => container!.querySelector<HTMLButtonElement>('[aria-label="Добавить заметку"]')!.click());
    type('Черновик мысли');
    act(() => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(question()).not.toBeNull();
    expect(field().value).toBe('Черновик мысли');
  });

  describe('форма новой заметки закрылась: фокус на «Добавить заметку»', () => {
    const addButton = () => container!.querySelector<HTMLButtonElement>('[aria-label="Добавить заметку"]')!;
    const press = (key: string, ctrlKey = false) => act(async () => {
      field().dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey, bubbles: true, cancelable: true }));
    });
    const openForm = async () => {
      await mountNotes();
      act(() => { addButton().focus(); addButton().click(); });
      expect(document.activeElement).toBe(field());
    };

    it.each(['Escape', 'Отмена', 'Escape с текстом'])('%s', async (how) => {
      await openForm();
      if (how === 'Отмена') act(() => { button('Отмена').focus(); button('Отмена').click(); });
      else {
        if (how === 'Escape с текстом') type('Черновик мысли');
        await press('Escape');
        const confirm = [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].at(-1);
        await act(async () => { confirm?.focus(); confirm?.click(); });
      }
      expect(field()).toBeNull();
      expect(document.activeElement).toBe(addButton());
    });

    it('сохранение; а если за время записи ушли в поиск, фокус остаётся там', async () => {
      const row = { id: 'n-new', text: 'Мысль', kind: 'idea' } as Note;
      await openForm();
      createNoteMock.mockResolvedValueOnce(row);
      type('Мысль');
      await press('Enter', true);
      expect(field()).toBeNull();
      expect(document.activeElement).toBe(addButton());

      act(() => addButton().click());
      let saved: (note: Note) => void = () => {};
      createNoteMock.mockImplementationOnce(() => new Promise<Note>((resolve) => { saved = resolve; }));
      type('Мысль');
      await press('Enter', true);
      expect(field().readOnly).toBe(true); // дописанное сейчас пропало бы вместе с формой
      const search = container!.querySelector<HTMLInputElement>('[aria-label="Поиск по заметкам"]')!;
      act(() => search.focus());
      await act(async () => { saved({ ...row, id: 'n-new-2' }); });
      expect(field()).toBeNull();
      expect(document.activeElement).toBe(search);
    });
  });

  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); }); };

  it.each([
    ['заметок', QUERY_KEYS.notes(BOOK_ID), fetchNotesMock],
    ['глав', QUERY_KEYS.chapters(BOOK_ID), listChaptersMetaMock],
    ['книги', QUERY_KEYS.book(BOOK_ID), getBookMock],
  ])('фоновое обновление %s сорвалось: набираемая заметка остаётся на экране', async (_name, queryKey, request) => {
    await mountNotes();
    act(() => container!.querySelector<HTMLButtonElement>('[aria-label="Добавить заметку"]')!.click());
    type('Черновик мысли');
    request.mockRejectedValue(new Error('сбой'));
    await act(async () => { await queryClient.invalidateQueries({ queryKey }); });
    await settle();
    expect(queryClient.getQueryState(queryKey)?.error).toBeTruthy();
    expect(field()?.value).toBe('Черновик мысли');
  });

  it('доступ к книге закрыт: заметки из кэша не показываются', async () => {
    await mountNotes();
    getBookMock.mockRejectedValue(Object.assign(new Error('Книга не найдена'), { code: 'NOT_FOUND' }));
    await act(async () => { await queryClient.invalidateQueries({ queryKey: QUERY_KEYS.book(BOOK_ID) }); });
    await settle();
    expect(container!.textContent).toContain('Книга не найдена');
    expect(container!.querySelector('.note-card')).toBeNull();
  });
});

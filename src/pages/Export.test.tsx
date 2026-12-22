// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Export from './Export';
import { downloadText } from '../lib/export';
import type { Book } from '../lib/supabase';
import type { Profile } from '../lib/profiles';
import type { Location } from '../lib/locations';

let mockProfile: Profile | null = null;
let mockLocations: Location[] = [];

const dummyBook: Book = {
  id: 'book-123',
  user_id: 'user-1',
  title: 'Повелитель Ветра',
  author: 'Лев Толстой',
  genre: 'Роман',
  genres: ['Роман', 'Классика'],
  cover: 'https://example.com/cover.jpg',
  map_bg_url: null,
  series_id: null,
  series_order: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
} as Book;

let mockNotes: { id: string; chapter_id: string | null; text: string; type: string }[] = [];
const dummyChapters = [
  { id: 'ch-1', book_id: 'book-123', title: 'Глава 1', position: 1, words: 1200, status: 'done', pov_character_id: null, created_at: '2026-01-01' },
];

vi.mock('../lib/auth', () => ({
  useAuth: () => ({
    user: { id: 'user-1', user_metadata: { full_name: 'Лев Толстой' } },
  }),
}));

vi.mock('../lib/queries', () => ({
  useProfile: () => ({ data: mockProfile }),
  useBook: () => ({ data: dummyBook }),
  useChapters: () => ({ data: dummyChapters }),
  useCharacters: () => ({ data: [] }),
  useNotes: () => ({ data: mockNotes }),
  useLocations: () => ({ data: mockLocations }),
  useConnections: () => ({ data: [] }),
  useStamps: () => ({ data: [] }),
  useBookContentCounts: () => ({ data: { characters: 0, locations: 0, notes: 0 } }),
  useSeries: () => ({ data: [] }),
  useChapterContent: () => ({ data: undefined, isLoading: false }),
  QUERY_KEYS: {
    profile: (id: string) => ['profile', id],
    book: (id: string) => ['book', id],
    books: (id: string) => ['books', id],
    booksAll: () => ['books'],
  },
  isBookScopedKey: () => false,
}));

vi.mock('../lib/chapters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/chapters')>()),
  listChapters: vi.fn(async () => []),
}));

vi.mock('../lib/export', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/export')>();
  return {
    ...actual,
    triggerDownload: vi.fn(),
    downloadText: vi.fn(),
  };
});

let root: Root | null = null;
let queryClient: QueryClient;

function mount(): HTMLElement {
  const el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  act(() => {
    root!.render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(
          MemoryRouter,
          { initialEntries: ['/books/book-123/export'] },
          createElement(
            Routes,
            null,
            createElement(Route, { path: '/books/:id/export', element: createElement(Export) }),
          ),
        ),
      ),
    );
  });
  return el;
}

beforeEach(() => {
  mockProfile = {
    id: 'user-1',
    plan: 'free',
    plan_expires_at: null,
    role: 'author',
    created_at: '2026-01-01',
    updated_at: '2026-01-01',
  } as unknown as Profile;
});

afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
  mockLocations = [];
  vi.clearAllMocks();
});

describe('Export page (G-9: интерактивный предпросмотр и пейволл)', () => {
  it('на тарифе Free позволяет свободно переключаться между Pro-форматами без мгновенного пейволла', () => {
    const el = mount();

    // По умолчанию выбран EPUB
    expect(el.textContent).toContain('Скачать (Pro)');

    // Ищем карточку FB2 и кликаем по ней
    const fb2Btn = Array.from(el.querySelectorAll('.export-fmt-grid .export-fmt-card')).find(
      (btn) => btn.textContent?.includes('FB2'),
    );
    expect(fb2Btn).toBeDefined();

    // Клик НЕ должен открывать UpgradePrompt
    act(() => {
      (fb2Btn as HTMLButtonElement).click();
    });

    // Модалка апгрейда НЕ открыта
    expect(document.querySelector('[role="dialog"][aria-label="Экспорт недоступен"]')).toBeNull();
    // FB2 стал выбран
    expect(fb2Btn?.getAttribute('aria-pressed')).toBe('true');
  });

  it('на тарифе Free показывает аккуратный бейдж Pro на Pro-форматах', () => {
    const el = mount();

    // Карточки форматов .EPUB, .FB2, .DOCX, .PDF
    const formatCards = el.querySelectorAll('.export-fmt-grid .export-fmt-card');
    expect(formatCards.length).toBe(4);

    formatCards.forEach((card) => {
      expect(card.querySelector('.chip--accent')?.textContent).toContain('Pro');
    });

    // Текстовые форматы (HTML, TXT, MD) не имеют Pro-бейджа
    const textBtns = el.querySelectorAll('.export-fmt-btn');
    textBtns.forEach((btn) => {
      expect(btn.querySelector('.chip--accent')).toBeNull();
    });
  });

  it('на тарифе Free кнопка скачивания Pro-формата имеет текст «Скачать (Pro)» и открывает UpgradePrompt при нажатии', () => {
    const el = mount();

    const downloadBtn = el.querySelector('.export-footer-actions .btn--primary') as HTMLButtonElement;
    expect(downloadBtn).not.toBeNull();
    expect(downloadBtn.textContent).toContain('Скачать (Pro)');

    // Нажимаем на кнопку скачивания
    act(() => {
      downloadBtn.click();
    });

    // Теперь пейволл открылся
    expect(document.querySelector('[role="dialog"][aria-label="Экспорт недоступен"]')).not.toBeNull();
  });

  it('при выборе бесплатного формата (HTML) кнопка скачивания доступна бесплатно', () => {
    const el = mount();

    const htmlBtn = Array.from(el.querySelectorAll('.export-fmt-btn')).find(
      (btn) => btn.textContent?.trim() === 'HTML',
    );
    expect(htmlBtn).toBeDefined();

    act(() => {
      (htmlBtn as HTMLButtonElement).click();
    });

    const downloadBtn = el.querySelector('.export-footer-actions .btn--primary') as HTMLButtonElement;
    expect(downloadBtn.textContent).toContain('Скачать HTML');
    expect(downloadBtn.textContent).not.toContain('(Pro)');
  });

  it('на тарифе Pro Pro-форматы не имеют замков и скачиваются напрямую', () => {
    mockProfile = {
      id: 'user-1',
      plan: 'pro',
      plan_expires_at: null,
      role: 'author',
      created_at: '2026-01-01',
      updated_at: '2026-01-01',
    } as unknown as Profile;

    const el = mount();

    // Карточки форматов не имеют бейджа Pro
    const formatCards = el.querySelectorAll('.export-fmt-grid .export-fmt-card');
    formatCards.forEach((card) => {
      expect(card.querySelector('.chip--accent')).toBeNull();
    });

    // Кнопка скачивания не имеет пометки (Pro)
    const downloadBtn = el.querySelector('.export-footer-actions .btn--primary') as HTMLButtonElement;
    expect(downloadBtn.textContent).toContain('Скачать EPUB');
    expect(downloadBtn.textContent).not.toContain('(Pro)');
  });

  it('рендерит блок интерактивного предпросмотра книги и реагирует на мобильный переключатель видов', () => {
    const el = mount();

    // Предпросмотр встроен на странице
    expect(el.querySelector('[data-testid="book-export-preview"]')).not.toBeNull();

    // Переключатель вида на мобильных
    const viewTabs = el.querySelectorAll('.export-view-tab');
    expect(viewTabs.length).toBe(2);

    const layout = el.querySelector('.export-layout');
    expect(layout?.getAttribute('data-view')).toBe('settings');

    // Кликаем по вкладке "Предпросмотр"
    act(() => {
      (viewTabs[1] as HTMLButtonElement).click();
    });

    expect(layout?.getAttribute('data-view')).toBe('preview');
  });
});

describe('Export page: подписи', () => {
  it('короткая книга в PDF — не меньше одной страницы', () => {
    dummyChapters[0].words = 37;
    const el = mount();
    const pdf = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('PDF'))!;
    act(() => { pdf.click(); });
    expect(el.querySelector('.export-footer-info')!.textContent).toContain('~1 стр.');
    dummyChapters[0].words = 1200;
  });

  it('число общих заметок согласовано со словом', () => {
    mockNotes = [{ id: 'n1', chapter_id: null, text: 'общая', type: 'note' }];
    const el = mount();
    expect(el.textContent).toContain('1 общая — отдельным разделом');
    mockNotes = [];
  });
});

describe('Export page: что теряется в текстовых форматах', () => {
  const pick = (el: HTMLElement, label: string) => {
    const btn = [...el.querySelectorAll('.export-fmt-btn')].find((b) => b.textContent === label) as HTMLButtonElement;
    act(() => { btn.click(); });
  };

  it('TXT: зачёркнутое станет обычным, картинок не будет', () => {
    const el = mount();
    pick(el, 'TXT');
    expect(el.textContent).toContain('Зачёркнутый текст станет обычным');
    expect(el.textContent).toContain('Картинки не попадают');
  });

  it('Markdown: картинки остаются ссылками на файлы Студии', () => {
    const el = mount();
    pick(el, 'Markdown');
    expect(el.textContent).toContain('Картинки останутся ссылками');
  });

  it('HTML — самостоятельный файл: про ссылки не предупреждаем, обложка внутри', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(jpeg)));
    const el = mount();
    pick(el, 'HTML');
    expect(el.textContent).not.toContain('Картинки останутся ссылками');

    await act(async () => { (el.querySelector('.export-footer-actions .btn--primary') as HTMLButtonElement).click(); });
    await vi.waitFor(() => expect(downloadText).toHaveBeenCalled());
    expect(vi.mocked(downloadText).mock.calls[0][0]).toContain('class="cover-img" src="data:image/jpeg;base64,');
    vi.unstubAllGlobals();
  });
});

describe('Export page: роль локации в сюжете (D-22)', () => {
  const toggle = (el: HTMLElement, label: string) =>
    [...el.querySelectorAll('label')].find((l) => l.textContent?.startsWith(label))?.querySelector('input');
  const click = (input: HTMLInputElement) => { act(() => { input.click(); }); };
  const downloadHtml = async (el: HTMLElement) => {
    const html = [...el.querySelectorAll('.export-fmt-btn')].find((b) => b.textContent === 'HTML') as HTMLButtonElement;
    act(() => { html.click(); });
    vi.mocked(downloadText).mockClear();
    await act(async () => { (el.querySelector('.export-footer-actions .btn--primary') as HTMLButtonElement).click(); });
    await vi.waitFor(() => expect(downloadText).toHaveBeenCalled());
    return vi.mocked(downloadText).mock.calls[0][0];
  };

  it('переключатель появляется вместе с «Локациями», выключен и решает, что уйдёт в файл', async () => {
    mockLocations = [{ id: 'l1', name: 'Маяк', type: 'other', role: 'здесь найдена карта', description: '', position: 0, x: null, y: null }] as unknown as Location[];
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
    const el = mount();
    expect(toggle(el, 'Роль локации в сюжете')).toBeUndefined();

    click(toggle(el, 'Локации в конце книги')!);
    const role = toggle(el, 'Роль локации в сюжете')!;
    expect(role.checked).toBe(false);
    const without = await downloadHtml(el);
    expect(without).toContain('Маяк');
    expect(without).not.toContain('здесь найдена карта');

    click(role);
    expect(await downloadHtml(el)).toContain('здесь найдена карта');
    vi.unstubAllGlobals();
  });
});

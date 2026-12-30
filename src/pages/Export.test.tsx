// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Export from './Export';
import { downloadText, triggerDownload } from '../lib/export';
import { listChapters } from '../lib/chapters';
import type { Chapter } from '../lib/chapters';
import type { Book } from '../lib/supabase';
import type { Profile } from '../lib/profiles';
import type { Location } from '../lib/locations';
import { writeDraft } from '../lib/chapterDrafts';
import { clearOfflineStore, removeOutboxItem, upsertOutboxItem, type OutboxItem } from '../lib/offlineStore';

let mockProfile: Profile | null = null;
let mockLocations: Location[] = [];
let mockImageChapterIds: string[] = [];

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

const failing = vi.hoisted(() => ({ notes: false, stamps: false, paused: false, retrying: false, refetch: vi.fn() }));
let mockNotes: { id: string; chapter_id: string | null; text: string; type: string }[] = [];
const dummyChapters = [
  { id: 'ch-1', book_id: 'book-123', title: 'Глава 1', position: 1, words: 1200, status: 'done', pov_character_id: null, created_at: '2026-01-01' },
];

vi.mock('../lib/auth', () => ({
  translateAuthError: (message: string) => message,
  useAuth: () => ({
    user: { id: 'user-1', user_metadata: { full_name: 'Лев Толстой' } },
  }),
}));

vi.mock('../lib/queries', () => ({
  useProfile: () => ({ data: mockProfile }),
  useBook: () => ({ data: dummyBook }),
  useChapters: () => ({ data: dummyChapters }),
  useAllCharacters: () => ({ data: [] }),
  useNotes: () => (failing.notes ? { data: undefined, errorUpdateCount: 1, isPending: failing.retrying, isFetching: failing.retrying, refetch: failing.refetch } : { data: mockNotes }),
  useLocations: () => ({ data: mockLocations }),
  useConnections: () => ({ data: [] }),
  useStamps: () => (failing.paused ? { data: undefined, errorUpdateCount: 0, isPending: true, isPaused: true } : failing.stamps ? { data: undefined, errorUpdateCount: 1, isPending: failing.retrying, isFetching: failing.retrying, refetch: failing.refetch } : { data: [] }),
  useBookContentCounts: () => ({ data: { characters: 0, locations: 0, notes: 0 } }),
  useSeries: () => ({ data: [] }),
  useImageChapterIds: () => ({ data: mockImageChapterIds }),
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
  mockImageChapterIds = [];
  failing.notes = false;
  failing.stamps = false;
  failing.retrying = false;
  failing.paused = false;
  vi.clearAllMocks();
});

describe('Язык документа с клавиатуры', () => {
  const press = (key: string) => act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
  const open = () => {
    const btn = mount().querySelector<HTMLButtonElement>('.export-lang-btn')!;
    act(() => { btn.focus(); btn.click(); });
    return btn;
  };
  const focused = () => document.activeElement?.textContent;

  it('фокус встаёт на текущий язык, стрелка ведёт дальше, выбор возвращает на кнопку', () => {
    const btn = open();
    expect(focused()).toBe('Русский');
    press('ArrowDown');
    expect(focused()).toBe('English');
    act(() => (document.activeElement as HTMLElement).click());
    expect(btn.textContent).toBe('English');
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(btn);
  });

  it('Escape закрывает список без выбора и возвращает на кнопку', () => {
    const btn = open();
    press('ArrowDown');
    press('Escape');
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(btn.textContent).toBe('Русский');
    expect(document.activeElement).toBe(btn);
  });
});

describe('Export page (G-9: интерактивный предпросмотр и пейволл)', () => {
  it('на тарифе Free позволяет свободно переключаться между Pro-форматами без мгновенного пейволла', () => {
    const el = mount();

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
    expect(document.querySelector('[role="dialog"][aria-label="Форматы для Word и читалок в Pro"]')).toBeNull();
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

  const pressed = (el: HTMLElement) =>
    [...el.querySelectorAll('[aria-pressed="true"].export-fmt-card, [aria-pressed="true"].export-fmt-btn')]
      .map((b) => b.textContent);
  const pickEpub = (el: HTMLElement) => {
    const epub = [...el.querySelectorAll('.export-fmt-grid .export-fmt-card')].find((b) => b.textContent?.includes('EPUB'));
    act(() => { (epub as HTMLButtonElement).click(); });
  };

  it('на тарифе Free экран открывается на доступном формате — HTML (D-24)', () => {
    const el = mount();

    expect(pressed(el)[0]).toBe('HTML');
    expect(el.querySelector('.export-footer-actions .btn--primary')!.textContent).toBe('Скачать HTML');
    expect(el.querySelector('.export-footer-info')!.textContent).toContain('.html');
  });

  it('на тарифе Free кнопка скачивания Pro-формата имеет текст «Скачать (Pro)» и открывает предложение пробы', () => {
    const el = mount();
    pickEpub(el);

    const downloadBtn = el.querySelector('.export-footer-actions .btn--primary') as HTMLButtonElement;
    expect(downloadBtn).not.toBeNull();
    expect(downloadBtn.textContent).toContain('Скачать (Pro)');

    // Нажимаем на кнопку скачивания
    act(() => {
      downloadBtn.click();
    });

    // Теперь пейволл открылся
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Включить 7 дней Pro бесплатно');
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

    expect(pressed(el)[0]).toContain('EPUB');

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

  it('длинное название не вытесняет настройки: в шапке две строки, объём над ним, целиком — в метаданных', () => {
    const el = mount();
    const heading = el.querySelector<HTMLElement>('.export-header h2')!;
    expect(heading.textContent).toBe('Повелитель Ветра'); // без объёма: его срезало бы вместе с хвостом названия
    expect(heading.style.webkitLineClamp).toBe('2');
    expect(el.querySelector('.export-header__title')!.firstElementChild!.textContent).toMatch(/^Экспорт книги · .+ сло/);
    expect(el.querySelector('.export-settings-col')!.textContent).toContain('НазваниеПовелитель Ветра');
  });

  it('карточка «Автор» целиком ведёт в поле ввода', async () => {
    const el = mount();
    const input = el.querySelector<HTMLInputElement>('input[aria-label="Автор"]')!;
    expect(input.closest('label')?.control).toBe(input);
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
  it('в книге с одной главой нет надписи «Все 1 глава»', () => {
    const text = mount().textContent;
    expect(text).toContain('Все главы (готовых: 1 из 1)');
    expect(text).not.toContain('Все 1');
  });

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

describe('Export page: данные не загрузились', () => {
  const row = (el: HTMLElement, label: string) => [...el.querySelectorAll('.toggle-row')].find((r) => r.textContent?.startsWith(label))!;

  it('сбой заметок не выдаётся за «нет заметок», повторить можно на месте', () => {
    failing.notes = true;
    const el = mount();
    expect(row(el, 'Примечания автора').textContent).toContain('не загрузились');
    expect(el.textContent).not.toContain('нет заметок');
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Не загрузились: заметки.');
    act(() => { [...el.querySelectorAll('button')].find((b) => b.textContent === 'Повторить')!.click(); });
    expect(failing.refetch).toHaveBeenCalledTimes(1);
  });

  it('во время повтора сообщение остаётся, второй раз нажать нельзя', () => {
    failing.notes = true;
    failing.retrying = true;
    const alert = mount().querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain('Не загрузились: заметки.');
    expect(alert.querySelector('button')!.textContent).toBe('Загружаем…');
    expect(alert.querySelector('button')!.disabled).toBe(true);
  });

  it('карту без штампов включить нельзя: в файл она ушла бы неполной', () => {
    failing.stamps = true;
    mockLocations = [{ id: 'l1', name: 'Маяк', x: 10, y: 10, role: '' } as Location];
    const el = mount();
    const map = row(el, 'Карта мира');
    expect(map.textContent).toContain('не загрузилась');
    expect(map.querySelector('input')!.disabled).toBe(true);
    expect(row(el, 'Локации').textContent).toContain('1 локация');
  });

  it('без сети про карту говорит «нет сети», а не вечное «загружаем»', () => {
    failing.paused = true;
    const map = row(mount(), 'Карта мира');
    expect(map.textContent).toContain('нет сети');
    expect(map.textContent).not.toContain('загружаем');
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

  const download = async (el: HTMLElement) => {
    await act(async () => { (el.querySelector('.export-footer-actions .btn--primary') as HTMLButtonElement).click(); });
  };
  const footerName = (el: HTMLElement) => el.querySelector('.export-footer-info')!.firstElementChild!.textContent!;
  // У тестовой книги есть обложка по настоящему адресу: без подмены fetch тест ходил бы в сеть.
  beforeEach(() => { vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 }))); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('FB2 уходит без типа XML: иначе Android сохранит «книга.fb2.xml»', async () => {
    vi.mocked(downloadText).mockClear();
    vi.mocked(listChapters).mockResolvedValue([{ ...dummyChapters[0], content: '<p>Текст</p>' }] as unknown as Chapter[]);
    mockProfile = { ...mockProfile!, plan: 'pro' };
    const el = mount();
    act(() => { [...el.querySelectorAll<HTMLButtonElement>('.export-fmt-card')].find((b) => b.textContent?.includes('FB2'))!.click(); });
    await download(el);
    await vi.waitFor(() => expect(downloadText).toHaveBeenCalled());
    expect(vi.mocked(downloadText).mock.calls[0].slice(1)).toEqual(['application/octet-stream', expect.stringMatching(/\.fb2$/)]);
    vi.mocked(downloadText).mockClear();
  });

  it('Markdown без картинок — один файл .md', async () => {
    vi.mocked(listChapters).mockResolvedValue([{ ...dummyChapters[0], content: '<p>Текст</p>' }] as unknown as Chapter[]);
    const el = mount();
    pick(el, 'Markdown');
    expect(el.textContent).toContain('скачается ZIP-архив');
    expect(footerName(el)).toMatch(/\.md$/);

    await download(el);
    await vi.waitFor(() => expect(downloadText).toHaveBeenCalled());
    expect(vi.mocked(downloadText).mock.calls[0][2]).toMatch(/\.md$/);
    expect(triggerDownload).not.toHaveBeenCalled();
  });

  it('Markdown с картинками — ZIP, и в подвале имя архива', async () => {
    mockImageChapterIds = ['ch-1'];
    const content = '<img src="https://example.com/a.png">';
    vi.mocked(listChapters).mockResolvedValue([{ ...dummyChapters[0], content }] as unknown as Chapter[]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))));
    const el = mount();
    pick(el, 'Markdown');
    expect(footerName(el)).toMatch(/\.zip$/);

    await download(el);
    await vi.waitFor(() => expect(triggerDownload).toHaveBeenCalled(), { timeout: 10_000 });
    expect(vi.mocked(triggerDownload).mock.calls[0][1]).toMatch(/\.zip$/);
    expect(downloadText).not.toHaveBeenCalled();
    expect(el.textContent).not.toContain('Не удалось скачать картинок');
    vi.unstubAllGlobals();
  });

  it('Markdown: не скачавшаяся картинка не теряется молча', async () => {
    mockImageChapterIds = ['ch-1'];
    vi.mocked(listChapters).mockResolvedValue([{ ...dummyChapters[0], content: '<img src="https://example.com/a.png">' }] as unknown as Chapter[]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
    const el = mount();
    pick(el, 'Markdown');

    await download(el);
    await vi.waitFor(() => expect(el.textContent).toContain('Не удалось скачать картинок: 1'), { timeout: 10_000 });
    vi.unstubAllGlobals();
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

describe('Export page: правки, не дошедшие до сервера', () => {
  const queue = (item: Partial<OutboxItem>) => upsertOutboxItem({
    id: 'chapter:ch-1', kind: 'chapter_update', entityId: 'ch-1', bookId: 'book-123',
    patch: { content: '<p>Новый</p>' }, baseUpdatedAt: null, queuedAt: 1, ...item,
  } as OutboxItem);
  const download = async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
    vi.mocked(listChapters).mockResolvedValue([{ ...dummyChapters[0], content: '<p>Старый</p>' }] as unknown as Chapter[]);
    const el = mount();
    const button = () => el.querySelector('.export-footer-actions .btn--primary') as HTMLButtonElement;
    vi.useFakeTimers();
    try {
      await act(async () => { button().click(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(11_000); }); // дольше, чем экспорт ждёт отправку
    } finally { vi.useRealTimers(); }
    await vi.waitFor(() => expect(button().disabled).toBe(false));
    return el;
  };

  afterEach(async () => {
    localStorage.clear();
    await clearOfflineStore();
    vi.unstubAllGlobals();
  });

  // Перешли к экспорту сразу после набора: фоновая отправка заканчивает через секунду.
  it('правка ещё отправляется: экспорт дожидается её и берёт новый текст', async () => {
    vi.mocked(downloadText).mockClear();
    await queue({});
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
    let onServer = '<p>Старый</p>';
    vi.mocked(listChapters).mockImplementation(async () => [{ ...dummyChapters[0], content: onServer }] as unknown as Chapter[]);
    const el = mount();
    const button = el.querySelector('.export-footer-actions .btn--primary') as HTMLButtonElement;
    await act(async () => { button.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
    expect(button.disabled).toBe(true);
    expect(downloadText).not.toHaveBeenCalled();
    onServer = '<p>Новый</p>';
    await act(async () => { await removeOutboxItem('chapter:ch-1'); });
    await vi.waitFor(() => expect(downloadText).toHaveBeenCalled());
    expect(vi.mocked(downloadText).mock.calls[0][0]).toContain('Новый');
    expect(el.querySelector('[role="alert"]')).toBeNull();
  });

  it.each([
    ['правка ждёт в очереди', () => queue({})],
    ['главы ещё нет на сервере', () => queue({ kind: 'chapter_create', payload: { id: 'ch-1', content: '<p>Новый</p>' } } as Partial<OutboxItem>)],
    ['набранное не дошло даже до очереди', async () => writeDraft('ch-1', '<p>Новый</p>', null)],
  ])('%s: старый текст в файл не уходит, автор видит причину', async (_name, prepare) => {
    await prepare();
    const el = await download();
    expect(downloadText).not.toHaveBeenCalled();
    const banner = el.querySelector('[role="alert"]')!;
    expect(banner.textContent).toContain('Последние правки главы «Глава 1» ещё не дошли до сервера');
    // У кнопки, а не в прокручиваемых параметрах: там её не видно.
    expect(banner.nextElementSibling?.className).toBe('export-footer');
  });

  it('чужая для файла очередь экспорту не мешает', async () => {
    await queue({ id: 'chapter:other', entityId: 'other' });
    await queue({ id: 'note:n1', kind: 'note_update', entityId: 'n1', patch: { text: 'а' } } as Partial<OutboxItem>);
    writeDraft('ch-1', '<p>Старый</p>', null);
    const el = await download();
    await vi.waitFor(() => expect(downloadText).toHaveBeenCalled());
    expect(el.textContent).not.toContain('ещё не дошли до сервера');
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

describe('Export page: фокус (B-70)', () => {
  it('«Повторить» помогло и исчезло: фокус на первом переключателе', () => {
    failing.notes = true;
    const el = mount();
    const retry = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Повторить')!;
    retry.focus();
    failing.notes = false;
    act(() => { [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('TXT'))!.click(); }); // перерисовка
    expect(retry.isConnected).toBe(false);
    expect(document.activeElement).toBe(el.querySelector('.toggle-row input'));
  });

  it('щелчок мимо списка языков возвращает фокус на кнопку', () => {
    const el = mount();
    const lang = el.querySelector<HTMLButtonElement>('.export-lang-btn')!;
    act(() => { lang.click(); });
    act(() => { (el.querySelector('[role="menu"]')!.previousElementSibling as HTMLElement).click(); });
    expect(el.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(lang);
  });
});

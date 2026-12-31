// @vitest-environment jsdom
// G-25 и G-23: автор включает пробу прямо в окне Pro, и начатое продолжается: импорт с тем же файлом, новая книга, продолжение.
// Полка, окно импорта, окно Pro и разбор файла настоящие, подменён только сервер.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const server = vi.hoisted(() => ({
  profile: {} as Record<string, unknown>,
  books: [] as Record<string, unknown>[],
  pendingFile: null as File | null,
  pendingHero: null as Record<string, unknown> | null,
  heroShown: false,
  goal: vi.fn(),
  startProTrial: vi.fn(),
  restoreArchive: vi.fn(),
}));

vi.mock('../lib/supabase', () => ({ supabase: {}, storagePathFromPublicUrl: vi.fn(), ensureAuthReady: async () => undefined }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u' } }), translateAuthError: (m: string) => m }));
vi.mock('../lib/profiles', async (orig) => ({
  ...(await orig<typeof import('../lib/profiles')>()),
  getProfile: async () => server.profile,
  startProTrial: server.startProTrial,
}));
vi.mock('../lib/queries', async (orig) => ({
  ...(await orig<typeof import('../lib/queries')>()),
  useBooks: () => ({ data: server.books, error: null, refetch: vi.fn() }),
  useMyCollaborations: () => ({ data: {} }),
  useSeries: () => ({ data: [] }),
  useHasAnyCharacter: () => ({ data: false }),
}));
vi.mock('../lib/books', async (orig) => ({
  ...(await orig<typeof import('../lib/books')>()),
  createBook: async (book: object) => book,
  updateBook: async (id: string, patch: object) => ({ id, ...patch }),
}));
vi.mock('../lib/chapters', async (orig) => ({ ...(await orig<typeof import('../lib/chapters')>()), createChaptersBulk: async () => [{ id: 'c1' }] }));
vi.mock('../lib/chapterImages', () => ({ uploadImportedImages: async (_u: string, _b: string, htmls: string[]) => ({ htmls, skipped: 0 }) }));
vi.mock('../lib/bookArchiveRestore', async (orig) => ({ ...(await orig<typeof import('../lib/bookArchiveRestore')>()), restoreArchive: server.restoreArchive }));
vi.mock('../lib/pendingManuscript', () => ({
  loadPendingManuscript: async () => server.pendingFile,
  clearPendingManuscript: async () => { server.pendingFile = null; },
}));
vi.mock('../lib/pendingHero', () => ({
  loadPendingHero: async () => server.pendingHero, savePendingHero: async () => true, clearPendingHero: async () => undefined,
}));
vi.mock('../lib/analytics', () => ({ trackGoal: server.goal }));
vi.mock('../lib/useUserDisplay', () => ({ useUserDisplay: () => ({ displayName: 'Автор', avatarUrl: null }) }));
vi.mock('../lib/useFeatureFlag', () => ({ useFeatureFlag: () => ({ enabled: false }) }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));
vi.mock('../lib/useBookMutations', () => ({ useBookMutations: () => ({}) }));
vi.mock('../components/AccountMenu', () => ({ AccountMenu: () => null }));
vi.mock('../components/BookCard', () => ({
  BookCard: (p: { onCreateSequel: () => void }) => createElement('button', { onClick: p.onCreateSequel }, 'Создать продолжение'),
}));
vi.mock('../components/TrialNotice', () => ({ TrialNotice: () => null }));
vi.mock('../components/EditBookModal', () => ({ EditBookModal: () => null }));
vi.mock('../components/OnboardingForkModal', () => ({
  OnboardingForkModal: (p: { isOpen: boolean; initialSeriesTransfer: { enabled: boolean; sourceBookId: string } }) => (p.isOpen
    ? createElement('div', { id: 'fork' }, p.initialSeriesTransfer.enabled ? `продолжение ${p.initialSeriesTransfer.sourceBookId}` : 'новая книга')
    : null),
}));
vi.mock('../components/UpgradeModal', () => ({ UpgradeModal: () => null }));
vi.mock('../components/SaveHeroModal', () => ({
  SaveHeroModal: (p: { draft: object | null; onNeedUpgrade: () => void }) => {
    if (!p.draft) return null;
    server.heroShown = true;
    return createElement('button', { onClick: p.onNeedUpgrade }, 'ГЕРОЙ НЕ ПОМЕСТИЛСЯ');
  },
}));

import JSZip from 'jszip';
import { ARCHIVE_DATA_FILE, ARCHIVE_TABLES, readBook, writeArchive, type ArchiveRows } from '../lib/bookArchive';
import { planLimits } from '../lib/profiles';
import { QUERY_KEYS } from '../lib/queries';
import Home from './Home';

const fb2 = () => new File([`<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0">
<description><title-info><book-title>Дождь в июле</book-title></title-info></description>
<body>
<section><title><p>Приезд</p></title><p>Шёл дождь.</p></section>
<section><title><p>Отъезд</p></title><p>Дождь кончился.</p></section>
</body></FictionBook>`], 'Дождь.fb2');

/** Героев больше, чем помещается на Free. */
async function zip(): Promise<File> {
  const rows = {
    ...Object.fromEntries(ARCHIVE_TABLES.map((t) => [t, []])),
    chapters: [{ id: 'c1', title: 'Первая', content: '<p>Начало</p>', words: 1 }],
    characters: Array.from({ length: 5 }, (_, i) => ({ id: `h${i}`, name: `Герой ${i + 1}` })),
  } as unknown as ArchiveRows;
  const file = new JSZip().file(ARCHIVE_DATA_FILE, writeArchive({ book: readBook({ title: 'Равновесие' }), rows }, new Date(0)));
  return new File([await file.generateAsync({ type: 'arraybuffer' })], 'Равновесие.zip');
}

const free = { user_id: 'u', plan: 'free', plan_expires_at: null, trial_started_at: null, trial_ends_at: null, trial_used: false };
const trial = () => ({
  trial_started_at: new Date().toISOString(),
  trial_ends_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
  trial_used: true,
});

const shelfBook = (is_sample: boolean) => ({ id: is_sample ? 'demo' : 'own', user_id: 'u', title: is_sample ? 'Пример' : 'Моя', words: 0, genres: [], is_sample });

let path = '';
const Where = () => { path = useLocation().pathname; return null; };

let root: Root;
let client: QueryClient;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
/** Разбор файла подгружается отдельным модулем: ждём предпросмотр, а не заданное время. */
async function previewTitle(field = '#import-title'): Promise<string | undefined> {
  for (let i = 0; i < 100 && !document.querySelector(field); i++) await settle();
  return document.querySelector<HTMLInputElement>(field)?.value;
}
const dialog = (label: string) => document.querySelector(`[role="dialog"][aria-label="${label}"]`);
const click = async (label: string) => {
  const button = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
  expect(button, `кнопка «${label}»`).toBeTruthy();
  await act(async () => button!.click());
  await settle();
};

async function mount() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(host);
  act(() => root.render(createElement(QueryClientProvider, { client },
    createElement(MemoryRouter, { initialEntries: ['/books'] }, createElement(Home), createElement(Where)))));
  await settle();
}

async function pickFile(file: File) {
  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Импорт рукописи"]')!.click());
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Выбрать файл рукописи"]')!;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  await settle();
}

beforeEach(() => {
  server.profile = { ...free };
  server.books = [shelfBook(true)];
  server.pendingFile = null;
  server.pendingHero = null;
  server.heroShown = false;
  server.goal.mockReset();
  server.startProTrial.mockReset().mockImplementation(async () => {
    const started = trial();
    server.profile = { ...server.profile, ...started };
    return started;
  });
});
afterEach(() => { act(() => root.unmount()); client.clear(); document.body.innerHTML = ''; });

it('после включения пробы импорт продолжается с тем же файлом до экрана «главы и герои»', async () => {
  await mount();
  await pickFile(fb2());
  expect(document.body.textContent).toContain('выбирать его ещё раз не нужно');

  await click('Включить 7 дней Pro бесплатно');
  expect(server.startProTrial).toHaveBeenCalledTimes(1);
  expect(await previewTitle()).toBe('Дождь в июле');
  const chapters = document.querySelector('[aria-label="Найденные главы"]')?.textContent;
  expect(chapters).toContain('Приезд');
  expect(chapters).toContain('Отъезд');

  await click('Создать книгу');
  expect(path).toMatch(/^\/books\/[\w-]{36}\/found-heroes$/);
});

it('кто пробу уже использовал, видит покупку', async () => {
  server.profile = { ...free, trial_used: true };
  await mount();
  await pickFile(fb2());
  expect(dialog('Перенос из FB2 и EPUB открывается в Pro')).toBeTruthy();
  expect(document.body.textContent).toContain('Перейти на Pro →');
  expect(document.body.textContent).not.toContain('Включить 7 дней Pro бесплатно');
});

it('после отказа файл забыт: включившийся позже Pro окно импорта не открывает', async () => {
  await mount();
  await pickFile(fb2());
  await click('Отмена');
  server.profile = { ...server.profile, ...trial() };
  await act(async () => { await client.invalidateQueries({ queryKey: QUERY_KEYS.profile('u') }); });
  await settle();
  expect(document.body.textContent).not.toContain('Читаем «Дождь.fb2»');
  expect(document.querySelector('#import-title')).toBeNull();
});

it('рукопись из калькулятора: импорт продолжается, герой ждёт своей очереди, цель засчитана', async () => {
  server.pendingFile = fb2();
  server.pendingHero = { sheet: { name: 'Марта' }, saveRequested: true };
  await mount();
  await click('Включить 7 дней Pro бесплатно');
  expect(await previewTitle()).toBe('Дождь в июле');
  expect(server.heroShown).toBe(false);

  await click('Создать книгу');
  expect(path).toMatch(/^\/books\/[\w-]{36}\/found-heroes$/);
  expect(server.goal).toHaveBeenCalledWith('calc_book_created');
});

it('место под книгу занято: после включения пробы рукопись из калькулятора открывается сама', async () => {
  server.books = [shelfBook(false)];
  server.pendingFile = fb2();
  await mount();
  expect(dialog('Начните вторую книгу')).toBeTruthy();
  expect(server.pendingFile).not.toBeNull();

  await click('Включить 7 дней Pro бесплатно');
  expect(await previewTitle()).toBe('Дождь в июле');
  // Книги ещё нет: после перезагрузки рукопись должна открыться снова.
  expect(server.pendingFile).not.toBeNull();
  await click('Создать книгу');
  expect(path).toMatch(/^\/books\/[\w-]{36}\/found-heroes$/);
  expect(server.goal).toHaveBeenCalledWith('calc_book_created');
  expect(server.pendingFile).toBeNull();
});

it('место под книгу занято: отказ стирает рукопись из калькулятора', async () => {
  server.books = [shelfBook(false)];
  server.pendingFile = fb2();
  await mount();
  await click('Отмена');
  expect(server.pendingFile).toBeNull();
  expect(document.querySelector('#import-title')).toBeNull();
});

it.each([['место занято', false], ['нужен Pro для FB2', true]])('уход к оплате (%s): рукопись из калькулятора ждёт и открывается с Pro', async (_, sampleOnly) => {
  server.books = [shelfBook(sampleOnly)];
  server.profile = { ...free, trial_used: true };
  server.pendingFile = fb2();
  await mount();
  await click('Перейти на Pro →');
  expect(server.pendingFile).not.toBeNull();

  // Вернулся после оплаты: полка открывается заново.
  act(() => root.unmount());
  document.body.innerHTML = '';
  server.profile = { ...free, plan: 'pro', plan_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(), trial_used: true };
  await mount();
  expect(await previewTitle()).toBe('Дождь в июле');
});

it('архив книги после включения пробы открывается сам и восстанавливается целиком', async () => {
  server.restoreArchive.mockResolvedValue({ book: { id: 'b2', title: 'Равновесие' }, skippedImages: 0 });
  await mount();
  await pickFile(await zip());
  expect(await previewTitle('#archive-title')).toBe('Равновесие');
  expect(document.body.textContent).toContain('Не войдут: 2 героя');

  await click('Включить Pro');
  expect(document.body.textContent).not.toContain('выберите архив ещё раз');
  await click('Включить 7 дней Pro бесплатно');
  expect(await previewTitle('#archive-title')).toBe('Равновесие');
  expect(document.body.textContent).not.toContain('Не войдут');

  await click('Восстановить книгу');
  expect(server.restoreArchive).toHaveBeenCalledWith(expect.objectContaining({ limits: planLimits(true) }));
  expect(path).toBe('/books/b2');
});

const fork = () => document.querySelector('#fork')?.textContent ?? null;

it.each([
  ['Новая книга', 'Начните вторую книгу', 'новая книга'],
  ['Создать продолжение', 'Начните второй том с героями первого', 'продолжение own'],
])('«%s» при занятом месте: после включения пробы открывается начатое', async (button, title, opened) => {
  server.books = [shelfBook(false)];
  await mount();
  await click(button);
  expect(dialog(title)).toBeTruthy();
  expect(fork()).toBeNull();

  await click('Включить 7 дней Pro бесплатно');
  expect(fork()).toBe(opened);
});

it('«Импорт рукописи» при занятом месте: после включения пробы открывается импорт', async () => {
  server.books = [shelfBook(false)];
  await mount();
  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Импорт рукописи"]')!.click());
  await click('Включить 7 дней Pro бесплатно');
  expect(document.querySelector('input[aria-label="Выбрать файл рукописи"]')).toBeTruthy();
  expect(fork()).toBeNull();
});

it('после отмены начатое забыто: проба из другого окна его не открывает', async () => {
  server.books = [shelfBook(false)];
  server.pendingHero = { sheet: { name: 'Марта' }, saveRequested: true };
  await mount();
  await click('Создать продолжение');
  await click('Отмена');
  await click('ГЕРОЙ НЕ ПОМЕСТИЛСЯ');
  await click('Включить 7 дней Pro бесплатно');
  expect(server.startProTrial).toHaveBeenCalledTimes(1);
  expect(fork()).toBeNull();
});

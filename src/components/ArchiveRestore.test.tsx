// @vitest-environment jsdom
// Окно импорта: ZIP уходит в восстановление, лимиты Free названы до начала (F-25).
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ARCHIVE_TABLES, parseArchive, readBook, writeArchive, type ArchiveRows } from '../lib/bookArchive';
import { planLimits } from '../lib/profiles';
import { QUERY_KEYS } from '../lib/queries';
import { LeftoverBookError } from '../lib/unfinishedRestore';

const m = vi.hoisted(() => ({ open: vi.fn(), restore: vi.fn(), loadFile: vi.fn(), goal: vi.fn(), notice: vi.fn() }));
vi.mock('../lib/supabase', () => ({ supabase: {}, ensureAuthReady: vi.fn() }));
vi.mock('../lib/bookArchiveRestore', () => ({ openArchive: m.open, restoreArchive: m.restore }));
vi.mock('../lib/analytics', () => ({ trackGoal: m.goal }));
vi.mock('../lib/importNotice', () => ({ saveImportNotice: m.notice }));
vi.mock('../lib/queryPersister', () => ({ flushPersistedQueryCache: vi.fn() }));
vi.mock('../lib/useManuscriptImport', () => ({
  useManuscriptImport: () => ({ state: { kind: 'idle' }, title: '', chapters: [], error: null, clearError: vi.fn(), loadFile: m.loadFile, reset: vi.fn() }),
}));
import { ImportManuscriptModal } from './ImportManuscriptModal';

const archive = (heroes: number, events: number, articles = 0) => ({
  ...parseArchive(writeArchive({
    book: readBook({ title: 'Равновесие' }),
    rows: {
      ...Object.fromEntries(ARCHIVE_TABLES.map((t) => [t, []])),
      chapters: [{ id: 'c1', words: 1200 }, { id: 'c2', words: 34 }],
      characters: Array.from({ length: heroes }, (_, i) => ({ id: `h${i}`, name: `Герой ${i + 1}` })),
      timeline_events: Array.from({ length: events }, (_, i) => ({ id: `t${i}` })),
      encyclopedia_articles: Array.from({ length: articles }, (_, i) => ({ id: `a${i}`, title: `Статья ${i}` })),
    } as unknown as ArchiveRows,
  }, new Date(0))),
  images: new Map(),
});

let root: Root;
let client: QueryClient;
let path = '';
const onClose = vi.fn();
const onNeedUpgrade = vi.fn();
function Where() { path = useLocation().pathname; return null; }
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); await new Promise((r) => setTimeout(r, 0)); });
const button = (text: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent === text);
const click = async (text: string) => { act(() => button(text)!.click()); await flush(); };

async function pick(name: string, paid = false, trialAhead = false) {
  const el = document.body.appendChild(document.createElement('div'));
  root = createRoot(el);
  act(() => root.render(
    <QueryClientProvider client={client}><MemoryRouter initialEntries={['/home']}>
      <Where />
      <ImportManuscriptModal isOpen onClose={onClose} userId="u" limits={planLimits(paid)} trialAhead={trialAhead} cover="#111" onNeedUpgrade={onNeedUpgrade} />
    </MemoryRouter></QueryClientProvider>,
  ));
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  expect(input.accept).toContain('.zip');
  Object.defineProperty(input, 'files', { value: [new File(['x'], name)] });
  act(() => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  await flush();
}

beforeEach(() => { client = new QueryClient(); client.setQueryData(QUERY_KEYS.books('u'), [{ id: 'old' }]); });
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.resetAllMocks(); });

describe('восстановление из архива', () => {
  it('рукопись идёт прежним путём, архив — в восстановление', async () => {
    await pick('Роман.docx');
    expect(m.loadFile).toHaveBeenCalledOnce();
    expect(m.open).not.toHaveBeenCalled();
  });

  it('показывает содержимое, создаёт книгу и открывает её', async () => {
    m.open.mockResolvedValue(archive(2, 1));
    m.restore.mockResolvedValue({ book: { id: 'new', title: 'Равновесие' }, skippedImages: 2 });
    await pick('Книга.ZIP');
    expect(m.loadFile).not.toHaveBeenCalled();
    const text = document.body.textContent!.replace(/\s/g, ' ');
    expect(text).toContain('2 главы, 1 234 слова');
    expect(text).toContain('2 героя');
    expect(text).not.toContain('Не войдут');
    expect(button('Включить Pro')).toBeUndefined();

    await click('Восстановить книгу');
    expect(m.restore).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'Равновесие', userId: 'u', limits: planLimits(false) }));
    expect(client.getQueryData<{ id: string }[]>(QUERY_KEYS.books('u'))!.map((b) => b.id)).toEqual(['new', 'old']);
    expect(m.notice).toHaveBeenCalledWith('new', 2);
    expect(m.goal).toHaveBeenCalledWith('archive_restored');
    expect(onClose).toHaveBeenCalledOnce();
    expect(path).toBe('/books/new');
  });

  it('на Free до начала называет, что не поместится, и кто останется', async () => {
    m.open.mockResolvedValue(archive(5, 12));
    await pick('Книга.zip');
    const note = document.querySelector('[role="note"]')!.textContent!;
    expect(note).not.toContain('Семь дней Pro');
    // Окно сменило содержимое: фокус не должен уйти на страницу под ним.
    expect(document.querySelector('[role="dialog"]')!.contains(document.activeElement)).toBe(true);
    expect(note).toContain('Не войдут: 2 героя с отношениями и 2 события.');
    expect(note).toContain('Останутся: Герой 1, Герой 2, Герой 3.');
    expect(button('Восстановить без них')).toBeTruthy();
    await click('Включить Pro');
    expect(onNeedUpgrade).toHaveBeenCalledExactlyOnceWith('archive', expect.any(File));
    expect(m.restore).not.toHaveBeenCalled();
  });

  it('статьи энциклопедии названы в содержимом и в том, что не войдёт', async () => {
    m.open.mockResolvedValue(archive(5, 12, 13));
    await pick('Книга.zip');
    expect(document.querySelector('[aria-label="Что в архиве"]')!.textContent).toContain('13 статей энциклопедии');
    const note = document.querySelector('[role="note"]')!.textContent!;
    expect(note).toContain('помещаются 3 героя, 10 событий и 10 статей энциклопедии');
    expect(note).toContain('Не войдут: 2 героя с отношениями, 2 события и 3 статьи.');
  });

  it('лишние только статьи: о них тоже сказано до начала', async () => {
    m.open.mockResolvedValue(archive(1, 0, 11));
    await pick('Книга.zip');
    expect(document.querySelector('[role="note"]')!.textContent).toContain('Не войдут: 1 статья.');
    expect(button('Восстановить без них')).toBeTruthy();
  });

  it('проба ещё впереди: предупреждает, что она включится уже после отсечения героев', async () => {
    m.open.mockResolvedValue(archive(5, 12));
    await pick('Книга.zip', false, true);
    expect(document.querySelector('[role="note"]')!.textContent).toContain('Семь дней Pro у вас ещё впереди');
  });

  it('на Pro предупреждения нет', async () => {
    m.open.mockResolvedValue(archive(5, 12));
    await pick('Книга.zip', true);
    expect(document.querySelector('[role="note"]')).toBeNull();
  });

  it('чужой файл объясняет и даёт выбрать другой', async () => {
    m.open.mockRejectedValue(new Error('Это не архив книги из Авторской студии.'));
    await pick('Фото.zip');
    expect(document.body.textContent).toContain('Это не архив книги');
    expect(button('Восстановить книгу')).toBeUndefined();
    await click('Другой файл');
    expect(document.querySelector('input[type="file"]')).toBeTruthy();
  });

  it('сеть пропала: говорит об оставшейся книге, а не общее «Нет соединения»', async () => {
    m.open.mockResolvedValue(archive(1, 0));
    m.restore.mockRejectedValue(new LeftoverBookError('На полке могла остаться книга.'));
    await pick('Книга.zip');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await click('Восстановить книгу');
    vi.restoreAllMocks();
    expect(document.body.textContent).toContain('На полке могла остаться книга.');
  });

  it('пока книга создаётся, окно не закрыть; сбой называет причину и даёт повторить', async () => {
    m.open.mockResolvedValue(archive(1, 0));
    let fail!: (e: Error) => void;
    m.restore.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    await pick('Книга.zip');
    await click('Восстановить книгу');
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(onClose).not.toHaveBeenCalled();
    expect(button('Восстанавливаем…')!.disabled).toBe(true);
    const leave = () => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; };
    expect(leave()).toBe(true);
    fail(new Error('Нет места.'));
    await flush();
    expect(leave()).toBe(false);
    expect(document.body.textContent).toContain('Не удалось восстановить книгу.');
    expect(button('Восстановить книгу')!.disabled).toBe(false);
    expect(path).toBe('/home');
  });
});

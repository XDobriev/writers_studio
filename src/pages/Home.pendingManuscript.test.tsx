// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { state, cloneSampleBook, uploadBookCover } = vi.hoisted(() => ({
  state: { books: [] as Record<string, unknown>[] | undefined, error: null as Error | null, refetch: vi.fn() },
  cloneSampleBook: vi.fn(),
  uploadBookCover: vi.fn(),
}));
const pending = vi.hoisted(() => ({ file: null as File | null, clear: vi.fn(async () => { pending.file = null; }) }));
vi.mock('../lib/pendingManuscript', () => ({
  loadPendingManuscript: async () => pending.file,
  clearPendingManuscript: pending.clear,
}));

const hero = vi.hoisted(() => ({
  draft: null as Record<string, unknown> | null,
  save: vi.fn(async () => true), clear: vi.fn(async () => undefined), goal: vi.fn(),
}));
vi.mock('../lib/pendingHero', () => ({
  loadPendingHero: async () => hero.draft, savePendingHero: hero.save, clearPendingHero: hero.clear,
}));
vi.mock('../lib/analytics', () => ({ trackGoal: hero.goal }));
vi.mock('../lib/crossrefs', () => ({ syncCharacterAcrossAllChapters: async () => undefined }));
vi.mock('../components/SaveHeroModal', () => ({
  SaveHeroModal: (p: { draft: object | null; books: { id: string }[]; onClose: () => void; onSaved: (h: object, b: object | null) => void }) =>
    (p.draft ? createElement('div', null,
      `ОКНО ГЕРОЯ, книг: ${p.books.length}`,
      createElement('button', { onClick: p.onClose }, 'ОТКАЗ ГЕРОЮ'),
      createElement('button', { onClick: () => p.onSaved({ id: 'h', book_id: 'own' }, null) }, 'ГЕРОЙ СОЗДАН')) : null),
}));

vi.mock('../lib/onboardingTemplates', () => ({
  isSampleBook: (b: { is_sample?: boolean }) => b.is_sample === true,
  cloneSampleBook,
}));

vi.mock('../lib/books', async (orig) => ({ ...(await orig<typeof import('../lib/books')>()), uploadBookCover }));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u' } }), translateAuthError: (m: string) => m }));
vi.mock('../lib/useUserDisplay', () => ({ useUserDisplay: () => ({ displayName: 'Автор', avatarUrl: null }) }));
vi.mock('../lib/useFeatureFlag', () => ({ useFeatureFlag: () => ({ enabled: false }) }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));
vi.mock('../lib/useBookMutations', () => ({ useBookMutations: () => ({}) }));
vi.mock('../lib/queries', () => ({
  QUERY_KEYS: new Proxy({}, { get: (_, key) => () => [String(key)] }),
  useBooks: () => ({ data: state.books, error: state.error, refetch: state.refetch }),
  useMyCollaborations: () => ({ data: {} }),
  useSeries: () => ({ data: [] }),
  useProfile: () => ({ data: { plan: 'free' } }),
  useHasAnyCharacter: () => ({ data: false }),
}));
vi.mock('../components/AccountMenu', () => ({ AccountMenu: () => null }));
vi.mock('../components/BookCard', () => ({ BookCard: () => null }));
vi.mock('../components/ImportManuscriptModal', () => ({
  ImportManuscriptModal: (p: { isOpen: boolean; initialFile?: File | null; onClose: () => void }) =>
    (p.isOpen ? createElement('button', { onClick: p.onClose }, `ОКНО ИМПОРТА ${p.initialFile?.name ?? ''}`) : null),
}));
vi.mock('../components/OnboardingForkModal', () => ({
  OnboardingForkModal: (p: { isOpen: boolean }) => (p.isOpen ? createElement('div', null, 'РАЗВИЛКА') : null),
}));
vi.mock('../components/UpgradePrompt', () => ({
  UpgradePrompt: (p: { open: boolean }) => (p.open ? createElement('div', null, 'ПЕЙВОЛЛ') : null),
}));
let uploadCover: ((f: File) => Promise<string | null>) | undefined;
vi.mock('../components/EditBookModal', () => ({
  EditBookModal: (p: { onUploadCover?: typeof uploadCover }) => { uploadCover = p.onUploadCover; return null; },
}));

import Home from './Home';

const book = (is_sample: boolean) => ({ id: is_sample ? 'demo' : 'own', user_id: 'u', title: 'Книга', words: 0, genres: [], is_sample });

const Where = () => createElement('i', { id: 'where' }, useLocation().pathname + useLocation().search);

let root: Root;
let host: HTMLDivElement;

function mount(books: Record<string, unknown>[] | undefined, error: Error | null = null) {
  state.books = books;
  state.error = error;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root.render(createElement(QueryClientProvider, { client: new QueryClient() },
      createElement(MemoryRouter, null, createElement(Home), createElement(Where))));
  });
}

const click = (label: string) => act(() => {
  [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(label))!.click();
});

afterEach(() => { act(() => root.unmount()); host.remove(); pending.file = null; pending.clear.mockClear(); hero.draft = null; hero.save.mockClear(); hero.clear.mockClear(); hero.goal.mockClear(); sessionStorage.clear(); });

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe('рукопись из калькулятора после входа', () => {
  it('в пустом аккаунте открывается импорт с этим файлом, а не развилка', async () => {
    pending.file = new File(['x'], 'Роман.docx');
    mount([]);
    await settle();
    expect(host.textContent).toContain('ОКНО ИМПОРТА Роман.docx');
    expect(host.textContent).not.toContain('РАЗВИЛКА');
  });

  it('отказ от импорта стирает файл', async () => {
    pending.file = new File(['x'], 'Роман.docx');
    mount([]);
    await settle();
    click('ОКНО ИМПОРТА');
    await settle();
    expect(pending.clear).toHaveBeenCalled();
    expect(host.textContent).not.toContain('ОКНО ИМПОРТА');
  });

  it('на Free с занятым слотом показывает лимит и не хранит файл дальше', async () => {
    pending.file = new File(['x'], 'Роман.docx');
    mount([book(false)]);
    await settle();
    expect(host.textContent).toContain('ПЕЙВОЛЛ');
    expect(host.textContent).not.toContain('ОКНО ИМПОРТА');
    expect(pending.clear).toHaveBeenCalled();
  });

  it('без файла новичок по-прежнему видит развилку', async () => {
    mount([]);
    await settle();
    expect(host.textContent).toContain('РАЗВИЛКА');
  });
});

describe('герой из анкеты после входа', () => {
  const draft = { sheet: { name: 'Марта' }, saveRequested: true };

  it('в пустом аккаунте открывается окно героя, а не развилка', async () => {
    hero.draft = draft;
    mount([]);
    await settle();
    expect(host.textContent).toContain('ОКНО ГЕРОЯ');
    expect(host.textContent).not.toContain('РАЗВИЛКА');
  });

  it('учебная книга в выбор не входит', async () => {
    hero.draft = draft;
    mount([book(true), book(false)]);
    await settle();
    expect(host.textContent).toContain('ОКНО ГЕРОЯ, книг: 1');
  });

  it('отказ оставляет анкету, но снимает просьбу', async () => {
    hero.draft = draft;
    mount([book(false)]);
    await settle();
    // Пока окно открыто, анкету дописали в другой вкладке.
    const newer = { ...draft, sheet: { ...draft.sheet, name: 'Марта Корн' } };
    hero.draft = newer;
    click('ОТКАЗ ГЕРОЮ');
    await settle();
    expect(host.textContent).not.toContain('ОКНО ГЕРОЯ');
    expect(hero.save).toHaveBeenCalledExactlyOnceWith({ ...newer, saveRequested: false });
    expect(hero.clear).not.toHaveBeenCalled();
  });

  it('черновик без просьбы полку не трогает', async () => {
    hero.draft = { ...draft, saveRequested: false };
    mount([]);
    await settle();
    expect(host.textContent).not.toContain('ОКНО ГЕРОЯ');
    expect(host.textContent).toContain('РАЗВИЛКА');
  });

  it('рукопись калькулятора идёт первой, герой после неё', async () => {
    hero.draft = draft;
    pending.file = new File(['x'], 'Роман.docx');
    mount([]);
    await settle();
    expect(host.textContent).toContain('ОКНО ИМПОРТА');
    expect(host.textContent).not.toContain('ОКНО ГЕРОЯ');
    click('ОКНО ИМПОРТА');
    await settle();
    expect(host.textContent).toContain('ОКНО ГЕРОЯ');
  });

  it('созданный герой открывается карточкой, черновик стирается', async () => {
    hero.draft = draft;
    mount([book(false)]);
    await settle();
    click('ГЕРОЙ СОЗДАН');
    await settle();
    expect(host.querySelector('#where')?.textContent).toBe('/books/own/characters?character=h');
    expect(hero.clear).toHaveBeenCalled();
    expect(hero.goal).toHaveBeenCalledWith('hero_created');
  });
});

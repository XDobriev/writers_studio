// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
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
  QUERY_KEYS: { books: () => ['books'], seriesList: () => ['series'] },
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
      createElement(MemoryRouter, null, createElement(Home))));
  });
}

const click = (label: string) => act(() => {
  [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(label))!.click();
});

afterEach(() => { act(() => root.unmount()); host.remove(); pending.file = null; pending.clear.mockClear(); sessionStorage.clear(); });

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

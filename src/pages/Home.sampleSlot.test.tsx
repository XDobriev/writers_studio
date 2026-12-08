// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { state, cloneSampleBook } = vi.hoisted(() => ({
  state: { books: [] as Record<string, unknown>[] },
  cloneSampleBook: vi.fn(),
}));

vi.mock('../lib/onboardingTemplates', () => ({
  isSampleBook: (b: { is_sample?: boolean }) => b.is_sample === true,
  cloneSampleBook,
}));

vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u' } }), translateAuthError: (m: string) => m }));
vi.mock('../lib/useUserDisplay', () => ({ useUserDisplay: () => ({ displayName: 'Автор', avatarUrl: null }) }));
vi.mock('../lib/useFeatureFlag', () => ({ useFeatureFlag: () => ({ enabled: false }) }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));
vi.mock('../lib/useBookMutations', () => ({ useBookMutations: () => ({}) }));
vi.mock('../lib/queries', () => ({
  QUERY_KEYS: { books: () => ['books'], seriesList: () => ['series'] },
  useBooks: () => ({ data: state.books, error: null }),
  useMyCollaborations: () => ({ data: {} }),
  useSeries: () => ({ data: [] }),
  useProfile: () => ({ data: { plan: 'free' } }),
  useHasAnyCharacter: () => ({ data: false }),
}));
vi.mock('../components/AccountMenu', () => ({ AccountMenu: () => null }));
vi.mock('../components/BookCard', () => ({ BookCard: () => null }));
vi.mock('../components/ImportManuscriptModal', () => ({
  ImportManuscriptModal: (p: { isOpen: boolean }) => (p.isOpen ? createElement('div', null, 'ОКНО ИМПОРТА') : null),
}));
vi.mock('../components/OnboardingForkModal', () => ({
  OnboardingForkModal: (p: { isOpen: boolean }) => (p.isOpen ? createElement('div', null, 'РАЗВИЛКА') : null),
}));
vi.mock('../components/UpgradePrompt', () => ({
  UpgradePrompt: (p: { open: boolean }) => (p.open ? createElement('div', null, 'ПЕЙВОЛЛ') : null),
}));
vi.mock('../components/EditBookModal', () => ({ EditBookModal: () => null }));

import Home from './Home';

const book = (is_sample: boolean) => ({ id: is_sample ? 'demo' : 'own', user_id: 'u', title: 'Книга', words: 0, genres: [], is_sample });

let root: Root;
let host: HTMLDivElement;

function mount(books: Record<string, unknown>[]) {
  state.books = books;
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

afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('Мои книги на Free: демо не занимает слот', () => {
  it('после демо импорт рукописи открывается', async () => {
    mount([book(true)]);
    click('Импорт рукописи');
    await act(async () => { await Promise.resolve(); });
    expect(host.textContent).toContain('ОКНО ИМПОРТА');
    expect(host.textContent).not.toContain('ПЕЙВОЛЛ');
  });

  it('после демо открывается создание своей книги', () => {
    mount([book(true)]);
    click('Новая книга');
    expect(host.textContent).toContain('РАЗВИЛКА');
  });

  it('вторая своя книга по-прежнему ведёт в пейволл', () => {
    mount([book(true), book(false)]);
    click('Импорт рукописи');
    expect(host.textContent).toContain('ПЕЙВОЛЛ');
  });
});

describe('Пример романа для автора со своей книгой', () => {
  const offer = () => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Открыть пример романа'));

  it('слот занят своей книгой — пример можно открыть с полки', async () => {
    cloneSampleBook.mockResolvedValueOnce(book(true));
    mount([book(false)]);

    await act(async () => { offer()!.click(); });

    expect(cloneSampleBook).toHaveBeenCalledWith('u');
    expect(host.textContent).not.toContain('ПЕЙВОЛЛ');
  });

  it('сбой клонирования виден автору, кнопка снова доступна', async () => {
    cloneSampleBook.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    mount([book(false)]);

    await act(async () => { offer()!.click(); });

    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(offer()!.disabled).toBe(false);
  });

  it('пример уже есть — второй раз не предлагается', () => {
    mount([book(false), book(true)]);
    expect(offer()).toBeUndefined();
  });

  it('слот свободен — пример доступен из развилки, строка не нужна', () => {
    mount([]);
    expect(offer()).toBeUndefined();
  });
});

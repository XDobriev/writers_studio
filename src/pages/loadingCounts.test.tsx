// @vitest-environment jsdom
// Пока список глав не пришёл, структура и доска не пишут «0 глав» и «0 сл» (B-53).
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ComponentType, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const data = vi.hoisted(() => ({ book: undefined as unknown, chapters: undefined as unknown }));

vi.mock('../lib/queries', async (original) => ({
  ...(await original<typeof import('../lib/queries')>()),
  useBook: () => ({ data: data.book }),
  useChapters: () => ({ data: data.chapters, error: null }),
  useCharacters: () => ({ data: [] }),
  useAllCharacters: () => ({ data: [] }),
  useChapterPovMap: () => ({ data: [] }),
}));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1' }, offlineSession: false }) }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));
vi.mock('../lib/useOutlineMutations', () => ({ useOutlineMutations: () => ({}) }));
vi.mock('../lib/deletedChapters', () => ({ deleteChapterQuestion: () => '', useDeletedChapters: () => ({ data: [] }) }));
vi.mock('../components/TrashDialog', () => ({ TrashDialog: () => null }));
vi.mock('../components/MobileSidebarDrawer', () => ({ MobileSidebarDrawer: () => null }));
vi.mock('../components/Chrome', () => ({
  WithMode: ({ children }: { children: ReactNode }) => children,
  Sidebar: ({ subtitle, children }: { subtitle?: string; children?: ReactNode }) =>
    createElement('aside', null, createElement('div', { className: 'test-subtitle' }, subtitle), children),
}));

import Corkboard from './Corkboard';
import Outline from './Outline';

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  data.book = undefined;
  data.chapters = undefined;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

function show(Page: ComponentType) {
  act(() => root.render(
    createElement(QueryClientProvider, { client: new QueryClient() },
      createElement(MemoryRouter, { initialEntries: ['/books/b1'] },
        createElement(Routes, null, createElement(Route, { path: '/books/:id', element: createElement(Page) })))),
  ));
}

const text = () => host.textContent ?? '';
const counts = () => [...host.querySelectorAll('.chapter-filters__count, .sb-item-meta')].map((el) => el.textContent);
const ZERO = /(^|[^\d\s.,])[\s·]*0\s*(глав|сл)/;

describe.each([['структура', Outline], ['доска', Corkboard]])('счётчики: %s', (_name, Page) => {
  it('пока главы грузятся, нулей нет', () => {
    show(Page);
    expect(text()).not.toMatch(ZERO);
    expect(counts()).not.toContain('0');
  });

  it('пришедшие главы посчитаны', () => {
    data.book = { id: 'b1', title: 'Книга', words: 12, goal: 0 };
    data.chapters = [{ id: 'c1', title: 'Глава 1', words: 12, status: 'draft', position: 0, synopsis: '', type: 'chapter' }];
    show(Page);
    expect(text()).toContain('12 сл');
  });
});

it('доска: книга ещё не пришла — слова не показаны нулём', () => {
  data.chapters = [{ id: 'c1', title: 'Глава 1', words: 12, status: 'draft', position: 0, synopsis: '', type: 'chapter' }];
  show(Corkboard);
  expect(host.querySelector('.test-subtitle')?.textContent).not.toMatch(/(^|\D)0 сл/);
});

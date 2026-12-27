// @vitest-environment jsdom
// Меню выбора POV в книге без персонажей объясняет, почему оно пустое, и ведёт к созданию.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, expect, it, vi } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const query = vi.hoisted(() => ({ characters: {} as Record<string, unknown> }));
const chapters = vi.hoisted(() => [
  { id: 'c1', title: 'Маяк', words: 1, status: 'draft', position: 0, synopsis: '', type: 'chapter' },
]);

vi.mock('../lib/queries', async (original) => ({
  ...(await original<typeof import('../lib/queries')>()),
  useBook: () => ({ data: { id: 'b1', title: 'Книга', words: 2, goal: 0 } }),
  useChapters: () => ({ data: chapters, error: null }),
  useAllCharacters: () => query.characters,
  useChapterPovMap: () => ({ data: [] }),
}));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1' }, offlineSession: false }) }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));
vi.mock('../lib/useDropdownPosition', () => ({ useDropdownPosition: (_ref: unknown, open: string | null) => (open ? {} : null) }));
vi.mock('../lib/useOutlineMutations', () => ({ useOutlineMutations: () => ({}) }));
vi.mock('../lib/deletedChapters', () => ({ deleteChapterQuestion: () => '', useDeletedChapters: () => ({ data: [] }) }));
vi.mock('../components/TrashDialog', () => ({ TrashDialog: () => null }));
vi.mock('../components/MobileSidebarDrawer', () => ({ MobileSidebarDrawer: () => null }));
vi.mock('../components/Chrome', () => ({
  WithMode: ({ children }: { children: ReactNode }) => children,
  Sidebar: () => null,
}));

import Outline from './Outline';

let root: Root;
let host: HTMLDivElement;

function openMenu(characters: Record<string, unknown>) {
  query.characters = characters;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root.render(
    createElement(QueryClientProvider, { client: new QueryClient() },
      createElement(MemoryRouter, { initialEntries: ['/books/b1'] },
        createElement(Routes, null, createElement(Route, { path: '/books/:id', element: createElement(Outline) })))),
  ));
  act(() => host.querySelector<HTMLElement>('[aria-label="Добавить POV-персонажа"]')!.click());
}
const createLink = () => host.querySelector('a[href="/books/b1/characters?create=true"]');
afterEach(() => { act(() => root.unmount()); host.remove(); });

it('без персонажей объясняет пустоту и предлагает создать первого', () => {
  openMenu({ data: [], error: null, fetchStatus: 'idle' });
  expect(host.textContent).toContain('В книге пока нет персонажей');
  expect(createLink()?.textContent).toContain('Создать персонажа');
});

it.each([
  ['список грузится', { data: undefined, error: null, fetchStatus: 'fetching' }, 'Загружаем…'],
  ['список не загрузился', { data: undefined, error: new Error('x'), fetchStatus: 'idle' }, 'Персонажи не загрузились'],
  ['нет сети', { data: undefined, error: null, fetchStatus: 'paused' }, 'Персонажи не загрузились'],
])('%s: не говорит, что персонажей нет', (_name, characters, message) => {
  openMenu(characters);
  expect(host.textContent).toContain(message);
  expect(host.textContent).not.toContain('В книге пока нет персонажей');
  expect(createLink()).toBeNull();
});

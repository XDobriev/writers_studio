// @vitest-environment jsdom
// Меню «Действия» у главы работает с клавиатуры, а фокус после него не пропадает.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const store = vi.hoisted(() => ({ chapters: [] as { id: string; title: string }[], notify: () => {} }));
const calls = vi.hoisted(() => ({ onRename: vi.fn(), onTypeChange: vi.fn(), onDelete: vi.fn() }));

vi.mock('../lib/queries', async (original) => ({
  ...(await original<typeof import('../lib/queries')>()),
  useBook: () => ({ data: { id: 'b1', title: 'Книга', words: 2, goal: 0 } }),
  useChapters: () => ({
    data: useSyncExternalStore((cb) => { store.notify = cb; return () => {}; }, () => store.chapters),
    error: null,
  }),
  useAllCharacters: () => ({ data: [] }),
  useChapterPovMap: () => ({ data: [] }),
}));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1' }, offlineSession: false }) }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));
vi.mock('../lib/useDropdownPosition', () => ({ useDropdownPosition: (_ref: unknown, open: string | null) => (open ? {} : null) }));
vi.mock('../lib/useOutlineMutations', () => ({ useOutlineMutations: () => calls }));
vi.mock('../lib/deletedChapters', () => ({ deleteChapterQuestion: () => 'Удалить?', useDeletedChapters: () => ({ data: [] }) }));
vi.mock('../components/TrashDialog', () => ({ TrashDialog: () => null }));
vi.mock('../components/MobileSidebarDrawer', () => ({ MobileSidebarDrawer: () => null }));
vi.mock('../components/Chrome', () => ({
  WithMode: ({ children }: { children: ReactNode }) => children,
  Sidebar: () => null,
}));

import Outline from './Outline';

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.clearAllMocks();
  store.chapters = ['Маяк', 'Шторм', 'Берег'].map((title, position) => ({
    id: `c${position}`, title, words: 1, status: 'draft', position, synopsis: '', type: 'chapter',
  }));
  calls.onDelete.mockImplementation(async (id: string) => { store.chapters = store.chapters.filter((c) => c.id !== id); store.notify(); });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root.render(
    createElement(QueryClientProvider, { client: new QueryClient() },
      createElement(MemoryRouter, { initialEntries: ['/books/b1'] },
        createElement(Routes, null, createElement(Route, { path: '/books/:id', element: createElement(Outline) })))),
  ));
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const triggers = () => [...host.querySelectorAll<HTMLElement>('[aria-label="Действия"]')];
const menu = () => host.querySelector('[role="menu"]');
const focused = () => document.activeElement as HTMLElement;
const openMenu = (i: number) => act(() => { triggers()[i].focus(); triggers()[i].click(); });
/** Как в браузере: Enter нажимает кнопку, только если его не погасили. */
const press = async (key: string) => { await keydown(key); await act(() => new Promise((r) => setTimeout(r, 5))); };
const keydown = (key: string) => act(async () => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  focused().dispatchEvent(event);
  if (key === 'Enter' && !event.defaultPrevented && focused() instanceof HTMLButtonElement) focused().click();
});

it('стрелки ходят по пунктам, Escape закрывает и возвращает на кнопку', async () => {
  openMenu(1);
  expect(focused().textContent).toBe('Переименовать');
  await press('ArrowDown');
  expect(menu()!.contains(focused())).toBe(true);
  expect(focused().textContent).not.toBe('Переименовать');
  await press('Escape');
  expect(menu()).toBeNull();
  expect(focused()).toBe(triggers()[1]);
});

it.each(['Enter', 'Escape'])('переименование: %s возвращает на кнопку и не открывает меню снова', async (key) => {
  openMenu(1);
  await press('Enter');
  expect(focused().getAttribute('aria-label')).toBe('Название главы');
  await press(key);
  expect(focused()).toBe(triggers()[1]);
  expect(menu()).toBeNull();
});

it('удаление: сначала «Отмена», потом фокус на соседней главе', async () => {
  openMenu(1);
  await press('End');
  await press('Enter');
  expect(focused().textContent).toBe('Отмена');
  await press('Enter');
  expect(focused().textContent).toBe('Переименовать');
  await press('End');
  await press('Enter');
  await press('ArrowUp');
  expect(focused().textContent).toBe('Удалить');
  await press('Enter');
  expect(calls.onDelete).toHaveBeenCalledWith('c1');
  expect(triggers()).toHaveLength(2);
  expect(focused()).toBe(triggers()[1]);
});

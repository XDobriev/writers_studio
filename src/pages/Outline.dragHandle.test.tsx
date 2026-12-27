// @vitest-environment jsdom
// Кто обещает программе чтения с экрана «нажмите пробел», тот по пробелу и берёт главу.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const layout = vi.hoisted(() => ({ isMobile: false, isTablet: false }));
const chapters = vi.hoisted(() => [
  { id: 'c1', title: 'Маяк', words: 1, status: 'draft', position: 0, synopsis: '', type: 'chapter' },
  { id: 'c2', title: 'Шторм', words: 1, status: 'draft', position: 1, synopsis: '', type: 'chapter' },
]);

vi.mock('../lib/queries', async (original) => ({
  ...(await original<typeof import('../lib/queries')>()),
  useBook: () => ({ data: { id: 'b1', title: 'Книга', words: 2, goal: 0 } }),
  useChapters: () => ({ data: chapters, error: null }),
  useAllCharacters: () => ({ data: [] }),
  useChapterPovMap: () => ({ data: [] }),
}));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1' }, offlineSession: false }) }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => layout }));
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

const render = () => act(() => root.render(
    createElement(QueryClientProvider, { client: new QueryClient() },
      createElement(MemoryRouter, { initialEntries: ['/books/b1'] },
        createElement(Routes, null, createElement(Route, { path: '/books/:id', element: createElement(Outline) })))),
));
beforeEach(() => {
  Element.prototype.scrollIntoView = () => {}; // в jsdom его нет, а dnd-kit зовёт при захвате с клавиатуры
  Object.assign(layout, { isMobile: false, isTablet: false });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  render();
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const promising = () => [...host.querySelectorAll<HTMLElement>('[aria-roledescription="перемещаемый элемент"]')];

it('на главу приходится одна остановка перетаскивания, и она названа по главе', () => {
  expect(promising().map((el) => el.getAttribute('aria-label'))).toEqual(['Перетащить «Маяк»', 'Перетащить «Шторм»']);
});

it('пробел на ней берёт главу', async () => {
  const handle = promising()[0]!;
  await act(async () => {
    handle.focus();
    handle.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(document.querySelector('[id^="DndLiveRegion"]')?.textContent).toContain('«Маяк»');
});

it.each(['телефоне', 'планшете'])('на %s объём и статус стоят под названием, а не отнимают у него ширину', (device) => {
  const link = () => host.querySelector<HTMLAnchorElement>('a[href="/books/b1/editor?chapter=c1"]')!;
  const title = () => [...link().querySelectorAll('div')].filter((el) => el.textContent === 'Маяк').at(-1)!;
  expect(title().parentElement!.textContent).toBe('Маяк');

  Object.assign(layout, { isMobile: device === 'телефоне', isTablet: true });
  render();
  expect(title().parentElement!.textContent).toBe('Маяк1 сл');
  expect(title().parentElement!.querySelector('[aria-label="Черновик"]')).not.toBeNull();
  expect(title().style.webkitLineClamp).toBe('2');
  expect(link().textContent!.match(/1 сл/g)).toHaveLength(1);
});

// @vitest-environment jsdom
// Меню выбора POV в книге без персонажей объясняет, почему оно пустое, и ведёт к созданию.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, expect, it, vi } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const query = vi.hoisted(() => ({ characters: {} as Record<string, unknown>, pov: { data: [] } as Record<string, unknown> }));
const chapters = vi.hoisted(() => [
  { id: 'c1', title: 'Маяк', words: 1, status: 'draft', position: 0, synopsis: '', type: 'chapter' },
]);

vi.mock('../lib/queries', async (original) => ({
  ...(await original<typeof import('../lib/queries')>()),
  useBook: () => ({ data: { id: 'b1', title: 'Книга', words: 2, goal: 0 } }),
  useChapters: () => ({ data: chapters, error: null }),
  useAllCharacters: () => query.characters,
  useChapterPovMap: () => query.pov,
}));
const pov = vi.hoisted(() => ({ set: vi.fn(), setAll: vi.fn() }));
vi.mock('../lib/pov', async (original) => ({
  ...(await original<typeof import('../lib/pov')>()),
  setPovCharacter: pov.set,
  setPovForAllChapters: pov.setAll,
}));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1' }, offlineSession: false }) }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));
vi.mock('../lib/useDropdownPosition', () => ({ useDropdownPosition: (_ref: unknown, open: string | null) => (open ? {} : null) }));
vi.mock('../lib/useOutlineMutations', () => ({ useOutlineMutations: () => ({ onPovChanged: () => {} }) }));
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

function mount(characters: Record<string, unknown>) {
  query.characters = characters;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root.render(
    createElement(QueryClientProvider, { client: new QueryClient() },
      createElement(MemoryRouter, { initialEntries: ['/books/b1'] },
        createElement(Routes, null, createElement(Route, { path: '/books/:id', element: createElement(Outline) })))),
  ));
}
function openMenu(characters: Record<string, unknown>) {
  mount(characters);
  act(() => host.querySelector<HTMLElement>('[aria-label="Добавить POV-персонажа"]')!.click());
}
const createLink = () => host.querySelector('a[href="/books/b1/characters?create=true"]');
afterEach(() => { act(() => root.unmount()); host.remove(); query.pov = { data: [] }; });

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

it('рассказчики не загрузились: «+ POV» не предлагает, иначе у главы стало бы два', () => {
  const refetch = vi.fn();
  query.pov = { data: undefined, errorUpdateCount: 1, isFetching: false, refetch };
  mount({ data: [{ id: 'a1', name: 'Анна', position: 0 }], error: null, fetchStatus: 'idle' });
  expect(host.querySelector('[aria-label="Добавить POV-персонажа"]')).toBeNull();
  expect(host.textContent).not.toContain('POV для всех');
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('не загрузились');
  act(() => { [...host.querySelectorAll('button')].find((b) => b.textContent === 'Повторить')!.click(); });
  expect(refetch).toHaveBeenCalledTimes(1);
});

it('рассказчики загружаются повторно: сообщение остаётся до ответа', () => {
  query.pov = { data: undefined, errorUpdateCount: 1, isPending: true, isFetching: true, refetch: vi.fn() };
  mount({ data: [{ id: 'a1', name: 'Анна', position: 0 }], error: null, fetchStatus: 'idle' });
  const alert = host.querySelector('[role="alert"]')!;
  expect(alert.textContent).toContain('не загрузились');
  expect(alert.querySelector('button')!.textContent).toBe('Загружаем…');
  expect(alert.querySelector('button')!.disabled).toBe(true);
});

const heroes = { data: [{ id: 'a1', name: 'Анна', position: 0 }, { id: 'a2', name: 'Марк', position: 1 }], error: null, fetchStatus: 'idle' };
const badge = () => host.querySelector<HTMLElement>('[aria-label="Добавить POV-персонажа"]')!;
const forAll = () => host.querySelector<HTMLElement>('[title="Применить один POV ко всем главам"]')!;
const focused = () => document.activeElement as HTMLElement;
const press = (key: string) => act(() => { focused().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });

it.each([['у главы', badge], ['для всех глав', forAll]])('рассказчик %s: стрелки ходят по героям, Escape возвращает на кнопку', (_name, trigger) => {
  mount(heroes);
  act(() => { trigger().focus(); trigger().click(); });
  expect(focused().textContent).toContain('Анна');
  press('ArrowDown');
  expect(focused().textContent).toContain('Марк');
  press('Escape');
  expect(host.querySelector('[role="menu"]')).toBeNull();
  expect(focused()).toBe(trigger());
});

it.each([
  ['у главы', badge, pov.set, ['c1', 'a2']],
  ['для всех глав', forAll, pov.setAll, [['c1'], 'a2']],
] as const)('рассказчик %s выбран: фокус снова на кнопке', async (_name, trigger, save, args) => {
  save.mockResolvedValue(undefined);
  mount(heroes);
  act(() => { trigger().focus(); trigger().click(); });
  press('ArrowDown');
  await act(async () => { focused().click(); });
  expect(save).toHaveBeenCalledWith(...args);
  expect(host.querySelector('[role="menu"]')).toBeNull();
  expect(focused()).toBe(trigger());
});

it('у главы уже есть рассказчик: меню открывается на нём', () => {
  query.pov = { data: [{ chapter_id: 'c1', character_id: 'a2', character_name: 'Марк', character_index: 1 }] };
  mount(heroes);
  act(() => host.querySelector<HTMLElement>('[aria-label="POV: Марк"]')!.click());
  expect(focused().textContent).toContain('Марк');
  expect(focused().getAttribute('aria-checked')).toBe('true');
});

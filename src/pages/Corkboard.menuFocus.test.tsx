// @vitest-environment jsdom
// Доска: после выбора статуса, «Отмены» и удаления фокус остаётся у карточки, а не теряется.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

type Row = { id: string; title: string; status: string };
const data = vi.hoisted(() => ({ chapters: [] as Row[], onPatch: vi.fn(), onDelete: vi.fn() }));

vi.mock('../lib/queries', async (original) => ({
  ...(await original<typeof import('../lib/queries')>()),
  useBook: () => ({ data: { id: 'b1', title: 'Книга', words: 0, goal: 0 } }),
  useChapters: () => ({ data: data.chapters, error: null }),
}));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1' }, offlineSession: false }) }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));
vi.mock('../lib/useOutlineMutations', () => ({
  useOutlineMutations: () => ({ onPatch: data.onPatch, onDelete: data.onDelete, onCreate: vi.fn(), onDragEnd: vi.fn() }),
}));
vi.mock('../components/MobileSidebarDrawer', () => ({ MobileSidebarDrawer: () => null }));
vi.mock('../components/Chrome', () => ({
  WithMode: ({ children }: { children: ReactNode }) => children,
  Sidebar: () => null,
}));

import Corkboard from './Corkboard';

let root: Root;
let host: HTMLDivElement;

const show = () => act(() => root.render(
  createElement(QueryClientProvider, { client: new QueryClient() },
    createElement(MemoryRouter, { initialEntries: ['/books/b1'] },
      createElement(Routes, null, createElement(Route, { path: '/books/:id', element: createElement(Corkboard) })))),
));
const row = (id: string, status = 'draft') => ({ id, title: id, status, words: 0, position: 0, synopsis: '', type: 'chapter' });

beforeEach(() => {
  data.chapters = [row('Первая'), row('Вторая', 'done'), row('Третья')];
  data.onPatch.mockReset().mockResolvedValue(true);
  data.onDelete.mockReset().mockImplementation(async (id: string) => {
    data.chapters = data.chapters.filter((c) => c.id !== id);
  });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  show();
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

/** Кнопки сначала получают фокус, как в браузере: без этого потерянный фокус не заметен. */
const press = (el: HTMLElement) => act(async () => { el.focus(); el.click(); });
const menuButton = (title: string) =>
  host.querySelector<HTMLElement>(`.cork-card__menu[aria-label*="${title}"]`)!;
const item = (text: string) =>
  [...host.querySelectorAll<HTMLElement>('[role="menu"] button')].find((b) => b.textContent!.trim() === text)!;
const filter = (text: string) =>
  press([...host.querySelectorAll<HTMLElement>('.chapter-filters button')].find((b) => b.textContent!.startsWith(text))!);
const remove = async (title: string) => {
  await press(menuButton(title));
  await press(item('Удалить главу'));
  await press(item('Удалить'));
  show();
};

describe('доска: фокус после меню главы', () => {
  it('выбран статус: фокус на кнопке меню той же главы', async () => {
    await press(menuButton('Первая'));
    await press(item('готово'));
    expect(data.onPatch).toHaveBeenCalledWith('Первая', { status: 'done' });
    expect(document.activeElement).toBe(menuButton('Первая'));
  });

  it('«Отмена» в вопросе об удалении: фокус на «Удалить главу»', async () => {
    await press(menuButton('Первая'));
    await press(item('Удалить главу'));
    await press(item('Отмена'));
    expect(document.activeElement).toBe(item('Удалить главу'));
    // Открытое заново меню снова начинает с текущего статуса.
    await press(menuButton('Первая'));
    await press(menuButton('Первая'));
    expect(document.activeElement).toBe(item('черновик✓'));
  });

  it('сервер отказал в удалении: фокус остаётся на меню этой главы', async () => {
    data.onDelete.mockResolvedValue(undefined);
    await remove('Первая');
    expect(document.activeElement).toBe(menuButton('Первая'));
  });

  it('глава удалена: фокус на соседней, после последней — на «Новая глава»', async () => {
    await remove('Первая');
    expect(document.activeElement).toBe(menuButton('Вторая'));
    await remove('Третья');
    expect(document.activeElement).toBe(menuButton('Вторая'));
    await remove('Вторая');
    expect(document.activeElement!.textContent).toContain('глава');
  });

  it('в статусе нет глав: после «Сбросить фильтр» фокус на «Все»', async () => {
    await filter('В работе');
    await press([...host.querySelectorAll('button')].find((b) => b.textContent === 'Сбросить фильтр')!);
    expect(document.activeElement).toBe(host.querySelector('.chapter-filters button'));
    expect(document.activeElement!.getAttribute('aria-pressed')).toBe('true');
  });

  it('под фильтром фокус переходит только на видимую карточку', async () => {
    await filter('Черновик');
    await press(menuButton('Первая'));
    await press(item('готово'));
    expect(document.activeElement).toBe(menuButton('Третья'));
    await remove('Первая');
    expect(document.activeElement).toBe(menuButton('Третья'));
  });
});

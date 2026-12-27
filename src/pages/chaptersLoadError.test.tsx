// @vitest-environment jsdom
// «Структура» и «Доска»: главы не загрузились — это не тупик, есть «Повторить».
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, type ComponentType, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const query = vi.hoisted(() => ({ chapters: {} as Record<string, unknown> }));
vi.mock('../lib/queries', async (original) => ({
  ...(await original<typeof import('../lib/queries')>()),
  useBook: () => ({ data: { id: 'b1', title: 'Книга', words: 0, goal: 0 } }),
  useChapters: () => query.chapters,
  useAllCharacters: () => ({ data: [] }),
  useChapterPovMap: () => ({ data: [] }),
}));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1' }, offlineSession: false }), translateAuthError: (m: string) => m }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));
vi.mock('../lib/useOutlineMutations', () => ({ useOutlineMutations: () => ({}) }));
vi.mock('../lib/deletedChapters', () => ({ deleteChapterQuestion: () => '', useDeletedChapters: () => ({ data: [] }) }));
vi.mock('../components/TrashDialog', () => ({ TrashDialog: () => null }));
vi.mock('../components/MobileSidebarDrawer', () => ({ MobileSidebarDrawer: () => null }));
vi.mock('../components/Chrome', () => ({ WithMode: ({ children }: { children: ReactNode }) => children, Sidebar: () => null }));

import Outline from './Outline';
import Corkboard from './Corkboard';

let root: Root;
let host: HTMLElement;
function mount(Page: ComponentType, chapters: Record<string, unknown>) {
  query.chapters = chapters;
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root.render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/books/b1']}>
        <Routes><Route path="/books/:id" element={<Page />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  ));
}
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe.each([['Структура', Outline], ['Доска', Corkboard]] as const)('%s', (_name, Page) => {
  it('главы не загрузились: объясняет и предлагает повторить', () => {
    const refetch = vi.fn();
    mount(Page, { data: undefined, error: new Error('Internal error'), refetch });
    expect(host.textContent).toContain('Главы не загрузились.');
    expect(host.textContent).not.toContain('Internal error');
    const retry = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Повторить')!;
    act(() => retry.click());
    expect(refetch).toHaveBeenCalledOnce();
  });

  it.each([
    ['база не успела', { code: '57014', message: 'canceling statement due to statement timeout' }, 'Сервер не успел ответить', false],
    ['связь пропала', new TypeError('Failed to fetch'), 'Нет соединения с сервером', true],
    ['сбой сервера', new Error('Internal error'), 'Сервер не ответил. Попробуйте ещё раз.', false],
  ])('%s: называет настоящую причину', (_kind, error, reason, blamesInternet) => {
    mount(Page, { data: undefined, error, refetch: vi.fn() });
    expect(host.textContent).toContain(reason);
    expect(host.textContent!.includes('Проверьте интернет')).toBe(blamesInternet);
  });

  it('сорвалось фоновое обновление: главы на месте, ошибки нет', () => {
    const chapter = { id: 'c1', title: 'Маяк', words: 1, status: 'draft', position: 0, synopsis: '', type: 'chapter' };
    mount(Page, { data: [chapter], error: new Error('Internal error'), refetch: vi.fn() });
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).not.toContain('Главы не загрузились.');
  });
});

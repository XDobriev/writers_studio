// @vitest-environment jsdom
// Книгу удалили или закрыли доступ: раздел говорит об этом, а не крутит загрузку вечно.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, type ComponentType, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const query = vi.hoisted(() => ({ bookError: null as unknown, chapters: {} as Record<string, unknown> }));
vi.mock('../lib/queries', async (original) => {
  const empty = () => ({ data: [], error: null });
  return {
    ...(await original<typeof import('../lib/queries')>()),
    useBook: () => ({ data: undefined, error: query.bookError }),
    useChapters: () => query.chapters,
    useAllCharacters: empty, useCharacters: empty, useCharacterSearch: empty, useRelationships: empty,
    useChapterPovMap: empty, useTimelineEvents: empty, useLocations: empty, useConnections: empty, useStamps: empty,
    useMyCollaborations: empty,
    useProfile: () => ({ data: undefined }), useBookOwnerIsPaid: () => ({ data: undefined }),
  };
});
vi.mock('../lib/supabase', () => ({ supabase: {}, storagePathFromPublicUrl: vi.fn() }));
vi.mock('../lib/auth', async (original) => ({
  ...(await original<typeof import('../lib/auth')>()),
  useAuth: () => ({ user: { id: 'u1' }, offlineSession: false, isOfflineSession: false }),
  useIsOfflineSession: () => false,
}));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));
vi.mock('../lib/deletedChapters', () => ({ deleteChapterQuestion: () => '', useDeletedChapters: () => ({ data: [] }) }));
vi.mock('../components/Chrome', () => ({ WithMode: ({ children }: { children: ReactNode }) => children, Sidebar: () => null }));

import Timeline from './Timeline';
import MapScreen from './Map';
import Characters from './Characters';
import Outline from './Outline';
import Corkboard from './Corkboard';

let root: Root;
let host: HTMLElement;
function mount(Page: ComponentType, bookError: unknown) {
  query.bookError = bookError;
  query.chapters = { data: [], error: null };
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

const notFound = Object.assign(new Error('Книга не найдена'), { code: 'NOT_FOUND' });

describe.each([
  ['Хронология', Timeline], ['Карта', MapScreen], ['Картотека', Characters], ['Структура', Outline], ['Доска', Corkboard],
] as [string, ComponentType][])('%s', (_name, Page) => {
  it('книга недоступна: объясняет и ведёт к полке', () => {
    mount(Page, notFound);
    expect(host.textContent).toContain('Книга не найдена');
    expect(host.querySelector('a[href="/books"]')).toBeTruthy();
    expect(host.querySelector('.page-spinner')).toBeNull();
  });
});

it.each([['Хронология', Timeline], ['Карта', MapScreen], ['Картотека', Characters]] as [string, ComponentType][])(
  '%s: книга не загрузилась из-за сбоя — ошибка, а не вечная загрузка', (_name, Page) => {
    mount(Page, new Error('сбой'));
    expect(host.textContent).toContain('сбой');
    expect(host.querySelector('.page-spinner')).toBeNull();
  });

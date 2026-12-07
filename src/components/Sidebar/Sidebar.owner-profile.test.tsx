// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Book } from '../../lib/supabase';
import { Sidebar } from './Sidebar';

const { useProfile, currentUser } = vi.hoisted(() => ({
  useProfile: vi.fn((_userId?: string) => ({ data: { display_name: 'Анна Автор' } })),
  currentUser: { id: 'owner' },
}));

vi.mock('../../lib/queries', async (orig) => ({
  ...(await orig<typeof import('../../lib/queries')>()),
  useProfile,
}));
vi.mock('../../lib/useFeatureFlag', () => ({ useFeatureFlag: () => ({ enabled: false, loading: false }) }));
vi.mock('../../lib/auth', async (orig) => ({
  ...(await orig<typeof import('../../lib/auth')>()),
  useAuth: () => ({ user: currentUser }),
}));
vi.mock('./SidebarFoot', () => ({ SidebarFoot: () => createElement('div') }));

const book = { id: 'book-1', user_id: 'owner', title: 'Капитан', author: null, genre: null, genres: [] } as unknown as Book;

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  useProfile.mockClear();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render() {
  act(() => root.render(createElement(QueryClientProvider, { client: new QueryClient() },
    createElement(MemoryRouter, null, createElement(Sidebar, { book, chapters: [] })))));
}

it('shows the owner their display name as the author', () => {
  currentUser.id = 'owner';
  render();
  expect(useProfile).toHaveBeenCalledWith('owner');
  expect(container.textContent).toContain('Анна Автор');
});

it('does not request the owner profile for a co-author (RLS denies it: 406)', () => {
  currentUser.id = 'co-author';
  render();
  expect(useProfile.mock.calls.every(([id]) => id !== 'owner')).toBe(true);
});

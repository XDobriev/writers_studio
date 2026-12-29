// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const state = vi.hoisted(() => ({ profile: undefined as Record<string, unknown> | undefined }));

vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u' } }), translateAuthError: (m: string) => m }));
vi.mock('../lib/useUserDisplay', () => ({ useUserDisplay: () => ({ displayName: 'Автор', avatarUrl: null }) }));
vi.mock('../lib/useFeatureFlag', () => ({ useFeatureFlag: () => ({ enabled: true }) }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));
vi.mock('../lib/useBookMutations', () => ({ useBookMutations: () => ({}) }));
vi.mock('../lib/queries', () => ({
  QUERY_KEYS: { books: () => ['books'], seriesList: () => ['series'] },
  useBooks: () => ({ data: [{ id: 'own', user_id: 'u', title: 'Книга', words: 10, genres: [], is_sample: false }], error: null, refetch: vi.fn() }),
  useMyCollaborations: () => ({ data: {} }),
  useSeries: () => ({ data: [] }),
  useProfile: () => ({ data: state.profile }),
  useHasAnyCharacter: () => ({ data: false }),
}));
vi.mock('../components/AccountMenu', () => ({ AccountMenu: () => null }));
vi.mock('../components/BookCard', () => ({ BookCard: () => null }));
vi.mock('../components/TrialNotice', () => ({ TrialNotice: () => null }));
vi.mock('../lib/installPrompt', () => ({ useInstallWay: () => null, promptInstall: vi.fn(), dismissInstall: vi.fn() }));

import Home from './Home';

let root: Root;
let host: HTMLDivElement;
afterEach(() => { act(() => root.unmount()); host.remove(); });

const newcomer = { plan: 'free', onboarded_at: null, checklist_dismissed_at: null, first_export_at: null };

it.each([
  ['профиль не пришёл — новичок ли это, неизвестно', undefined, false],
  ['автор уже освоился', { ...newcomer, onboarded_at: '2026-01-01' }, false],
  ['автор скрыл блок', { ...newcomer, checklist_dismissed_at: '2026-01-01' }, false],
  ['новичок', newcomer, true],
])('«С чего начать»: %s', (_name, profile, shown) => {
  state.profile = profile;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root.render(createElement(QueryClientProvider, { client: new QueryClient() },
    createElement(MemoryRouter, null, createElement(Home)))));
  expect(host.textContent?.includes('С чего начать')).toBe(shown);
});

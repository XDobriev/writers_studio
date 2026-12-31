// @vitest-environment jsdom
// Сбой фонового обновления не прячет хронологию: автор может в этот момент писать в карточке.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, expect, it, vi } from 'vitest';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const query = vi.hoisted(() => ({ events: {} as Record<string, unknown> }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'me' }, isOfflineSession: false }), useIsOfflineSession: () => false }));
vi.mock('../lib/queries', () => ({
  useBook: () => ({ data: { id: 'b1', user_id: 'me', title: 'Книга' } }),
  useChapters: () => ({ data: [] }),
  useAllCharacters: () => ({ data: [] }),
  useLocations: () => ({ data: [] }),
  useTimelineEvents: () => query.events,
  useProfile: () => ({ data: { user_id: 'me', plan: 'lifetime', plan_expires_at: null } }),
  useBookOwnerIsPaid: () => ({ data: true }),
}));
vi.mock('../lib/useTimelineMutations', () => ({
  useTimelineMutations: () => ({ createEvent: vi.fn(), updateEvent: vi.fn(), removeEvent: vi.fn(), reorderEvents: vi.fn() }),
}));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));
vi.mock('../components/Chrome', () => ({ Sidebar: () => null, WithMode: ({ children }: { children: ReactNode }) => children }));
vi.mock('../components/TimelineEventCard', () => ({
  TimelineEventCard: ({ event }: { event: { title: string } }) => <textarea defaultValue={event.title} />,
}));
vi.mock('../components/BookLoadError', () => ({ BookLoadError: () => <p>Ошибка загрузки</p> }));
vi.mock('../components/TimelineFilters', () => ({ TimelineFilters: () => null }));
vi.mock('../components/UpgradePrompt', () => ({ UpgradePrompt: () => null }));

import Timeline from './Timeline';

let root: Root;
let host: HTMLElement;
const render = (events: Record<string, unknown>) => {
  query.events = events;
  act(() => root.render(
    <MemoryRouter key="same" initialEntries={['/books/b1/timeline']}>
      <Routes><Route path="/books/:id/timeline" element={<Timeline />} /></Routes>
    </MemoryRouter>,
  ));
};
const mount = () => { host = document.body.appendChild(document.createElement('div')); root = createRoot(host); };
afterEach(() => { act(() => root.unmount()); host.remove(); });

it('события уже загружены: поле с набираемым текстом остаётся тем же', () => {
  const data = [{ id: 'e1', title: 'Пожар', type: 'plot', position: 0 }];
  mount();
  render({ data, error: null });
  const field = host.querySelector('textarea')!;
  expect(field).toBeTruthy();
  field.value = 'Пожар в архиве';
  render({ data, error: new Error('сбой') });
  expect(host.textContent).not.toContain('Ошибка загрузки');
  expect(host.querySelector('textarea')).toBe(field);
  expect(field.value).toBe('Пожар в архиве');
});

it('событий нет: показывает ошибку', () => {
  mount();
  render({ data: undefined, error: new Error('сбой') });
  expect(host.textContent).toContain('Ошибка загрузки');
});

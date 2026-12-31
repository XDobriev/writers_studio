// @vitest-environment jsdom
// Лимит событий берётся из тарифа книги: настоящий useBookEntitlements поверх подменённых запросов.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

let myPlan: 'free' | 'lifetime' = 'free';
let ownerIsPaid: boolean | undefined;
const createEvent = vi.fn();
const events = Array.from({ length: 10 }, (_, i) => ({ id: `e${i}`, title: `Событие ${i}`, type: 'plot', position: i }));

vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'me' }, isOfflineSession: false }), useIsOfflineSession: () => false }));
vi.mock('../lib/queries', () => ({
  useBook: () => ({ data: { id: 'b1', user_id: 'owner', title: 'Книга' } }),
  useChapters: () => ({ data: [] }),
  useAllCharacters: () => ({ data: [] }),
  useLocations: () => ({ data: [] }),
  useTimelineEvents: () => ({ data: events, error: null }),
  useProfile: () => ({ data: { user_id: 'me', plan: myPlan, plan_expires_at: null } }),
  useBookOwnerIsPaid: () => ({ data: ownerIsPaid }),
}));
vi.mock('../lib/useTimelineMutations', () => ({
  useTimelineMutations: () => ({ createEvent, updateEvent: vi.fn(), removeEvent: vi.fn(), reorderEvents: vi.fn() }),
}));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));
vi.mock('../components/Chrome', () => ({ Sidebar: () => null, WithMode: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('../components/TimelineEventCard', () => ({ TimelineEventCard: () => null }));
vi.mock('../components/TimelineFilters', () => ({ TimelineFilters: () => null }));
vi.mock('../components/UpgradePrompt', () => ({
  UpgradePrompt: ({ open, ownerPlan }: { open: boolean; ownerPlan?: string | null }) =>
    open ? <div data-testid="limit">{ownerPlan}</div> : null,
}));

import Timeline from './Timeline';

let root: Root | null = null;
let el: HTMLElement;

async function addEvent() {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={['/books/b1/timeline']}>
        <Routes><Route path="/books/:id/timeline" element={<Timeline />} /></Routes>
      </MemoryRouter>,
    );
  });
  const button = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Событие');
  await act(async () => { button!.click(); });
  return el.querySelector('[data-testid="limit"]');
}

beforeEach(() => { createEvent.mockReset(); createEvent.mockResolvedValue(null); });
afterEach(() => { act(() => root?.unmount()); document.body.innerHTML = ''; });

describe('Timeline: лимит событий в чужой книге', () => {
  it('платная книга: бесплатный соавтор создаёт 11-е событие', async () => {
    myPlan = 'free';
    ownerIsPaid = true;
    expect(await addEvent()).toBeNull();
    expect(createEvent).toHaveBeenCalledWith(10);
  });

  it('бесплатная книга: платный соавтор упирается в лимит владельца', async () => {
    myPlan = 'lifetime';
    ownerIsPaid = false;
    expect((await addEvent())?.textContent).toBe('free');
    expect(createEvent).not.toHaveBeenCalled();
  });

  it('тариф владельца неизвестен: бесплатный соавтор остаётся при своём лимите, но это не «бесплатный владелец»', async () => {
    myPlan = 'free';
    ownerIsPaid = undefined;
    expect((await addEvent())?.textContent).toBe('unknown');
    expect(createEvent).not.toHaveBeenCalled();
  });
});

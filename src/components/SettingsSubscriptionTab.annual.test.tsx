// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Profile } from '../lib/profiles';
import { SettingsSubscriptionTab } from './SettingsSubscriptionTab';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock('../lib/supabase', () => ({
  supabase: {
    functions: { invoke },
    from: () => ({
      select() { return this; },
      eq() { return this; },
      in() { return this; },
      not() { return this; },
      is() { return this; },
      order() { return this; },
      limit() { return this; },
      maybeSingle: async () => ({ data: null, error: null }),
    }),
  },
}));

vi.mock('../lib/profiles', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/profiles')>(),
  getProfile: async () => profile,
}));

vi.mock('../lib/queries', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/queries')>(),
  useProfile: () => ({ data: profile }),
}));

const currentProfile: Profile = {
  user_id: 'reader', plan: 'pro', plan_expires_at: '2040-02-03T18:00:00Z',
  plan_interval: 'monthly', grandfathered: false, recurring_inv_id: '123', cancel_at_period_end: false,
  annual_renewal_at: null, annual_renewal_amount: null, renewal_pending: false, billing_attempts: 0,
  onboarded_at: null, user_dictionary: [], display_name: null, avatar_url: null,
  checklist_dismissed_at: null, first_export_at: null, trial_started_at: null, trial_ends_at: null, trial_used: false,
};

let profile: Profile;
let container: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;
const render = () => act(async () => root.render(
  <QueryClientProvider client={queryClient}>
    <SettingsSubscriptionTab userId="reader" isActive />
  </QueryClientProvider>,
));

function button(label: string): HTMLButtonElement {
  const match = [...container.querySelectorAll('button')].find(node => node.textContent === label);
  if (!match) throw new Error(`Missing button: ${label}`);
  return match;
}

function checkbox(): HTMLInputElement {
  const match = container.querySelector<HTMLInputElement>('input[type="checkbox"]');
  if (!match) throw new Error('Missing annual renewal consent');
  return match;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  invoke.mockReset();
  invoke.mockResolvedValue({ data: { status: 'cancelled' }, error: null });
  profile = { ...currentProfile };
  queryClient = new QueryClient();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  queryClient.clear();
  container.remove();
  vi.unstubAllGlobals();
});

it('requires fresh consent for the displayed annual amount and date', async () => {
  await render();
  await act(async () => button('Перейти на годовой Pro').click());
  expect(container.textContent?.replace(/\s/g, ' ')).toContain('3 490 ₽');
  expect(container.textContent).toContain('3 февраля 2040');
  expect(button('Подтвердить переход').disabled).toBe(true);
  await act(async () => checkbox().click());
  profile = { ...profile, display_name: 'Автор' };
  await render();
  expect(checkbox().checked).toBe(true);
  invoke.mockResolvedValueOnce({
    data: { status: 'scheduled', amount: 3490, renewal_at: '2040-02-03T18:00:00Z' }, error: null,
  });
  await act(async () => button('Подтвердить переход').click());
  expect(invoke).toHaveBeenCalledWith('schedule-annual-renewal', {
    body: { amount: 3490, renewal_at: '2040-02-03T18:00:00Z', consent: true },
  });
});

it.each([
  { change: 'amount', update: { grandfathered: true }, amount: 2900, date: '2040-02-03T18:00:00Z', label: '2 900 ₽' },
  { change: 'date', update: { plan_expires_at: '2040-03-03T18:00:00Z' }, amount: 3490, date: '2040-03-03T18:00:00Z', label: '3 марта 2040' },
])('requires new consent when a profile refresh changes the annual $change', async ({ update, amount, date, label }) => {
  await render();
  await act(async () => button('Перейти на годовой Pro').click());
  await act(async () => checkbox().click());
  expect(button('Подтвердить переход').disabled).toBe(false);

  profile = { ...profile, ...update };
  await render();
  expect(container.textContent?.replace(/\s/g, ' ')).toContain(label);
  expect(checkbox().checked).toBe(false);
  expect(button('Подтвердить переход').disabled).toBe(true);
  await act(async () => button('Подтвердить переход').click());
  expect(invoke).not.toHaveBeenCalled();

  profile = { ...currentProfile };
  await render();
  expect(checkbox().checked).toBe(false);
  profile = { ...profile, ...update };
  await render();

  await act(async () => checkbox().click());
  invoke.mockResolvedValueOnce({ data: { status: 'scheduled', amount, renewal_at: date }, error: null });
  await act(async () => button('Подтвердить переход').click());
  expect(invoke).toHaveBeenCalledExactlyOnceWith('schedule-annual-renewal', {
    body: { amount, renewal_at: date, consent: true },
  });
});

it('shows the saved annual amount and lets the user keep monthly renewal', async () => {
  profile.annual_renewal_at = profile.plan_expires_at;
  profile.annual_renewal_amount = 2900;
  await render();
  expect(container.textContent?.replace(/\s/g, ' ')).toContain('2 900 ₽');
  await act(async () => button('Отменить переход').click());
  expect(invoke).toHaveBeenCalledWith('schedule-annual-renewal', {
    body: { amount: null, renewal_at: '2040-02-03T18:00:00Z', consent: false },
  });
});

it('requires reconfirmation when the server asks the user to review updated terms', async () => {
  invoke.mockResolvedValueOnce({
    data: null,
    error: { context: Response.json({ error: 'terms_changed' }, { status: 409 }) },
  });
  await render();
  await act(async () => button('Перейти на годовой Pro').click());
  await act(async () => checkbox().click());
  await act(async () => button('Подтвердить переход').click());
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('Условия продления изменились');
  expect(button('Подтвердить переход').disabled).toBe(true);
});

it('offers undo if the date passed before an annual charge was claimed', async () => {
  profile.plan_expires_at = '2020-01-01T12:00:00Z';
  profile.annual_renewal_at = profile.plan_expires_at;
  profile.annual_renewal_amount = 3490;
  await render();
  await act(async () => button('Отменить переход').click());
  expect(invoke).toHaveBeenCalledWith('schedule-annual-renewal', {
    body: { amount: null, renewal_at: '2020-01-01T12:00:00Z', consent: false },
  });
});

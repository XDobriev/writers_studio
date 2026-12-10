// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Profile } from '../lib/profiles';
import { SettingsSubscriptionTab } from './SettingsSubscriptionTab';

type Row = { id: string; confirmed_at: string | null };
type PendingRow = { refund_claimed_expiry: string | null; refund_claimed_mandate: string | null };
const rows = vi.hoisted(() => ({ refundable: null as Row | null, pending: [] as PendingRow[] }));
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock('../lib/supabase', () => ({
  supabase: {
    functions: { invoke },
    from: () => {
      // Запрос незавершённого возврата узнаём по фильтру refund_finalized_at.
      let pendingQuery = false;
      const chain = {
        select() { return chain; },
        eq() { return chain; },
        in() { return chain; },
        not() { return chain; },
        is(column: string) { if (column === 'refund_finalized_at') pendingQuery = true; return chain; },
        order() { return chain; },
        limit() { return chain; },
        maybeSingle: async () => ({ data: rows.refundable, error: null }),
        // Незавершённые возвраты читаются списком, без maybeSingle.
        then: (resolve: (result: unknown) => void) => resolve({ data: pendingQuery ? rows.pending : null, error: null }),
      };
      return chain;
    },
  },
}));

vi.mock('../lib/queries', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/queries')>(),
  useProfile: () => ({ data: profile }),
}));

const profile: Profile = {
  user_id: 'reader', plan: 'pro', plan_expires_at: '2040-02-03T18:00:00Z',
  plan_interval: 'monthly', grandfathered: true, recurring_inv_id: '123', cancel_at_period_end: false,
  annual_renewal_at: null, annual_renewal_amount: null, renewal_pending: false, billing_attempts: 0,
  onboarded_at: null, user_dictionary: [], display_name: null, avatar_url: null,
  checklist_dismissed_at: null, first_export_at: null, trial_started_at: null, trial_ends_at: null, trial_used: false,
};

let container: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;
const render = () => act(async () => root.render(
  <QueryClientProvider client={queryClient}>
    <SettingsSubscriptionTab userId="reader" isActive />
  </QueryClientProvider>,
));
const refundButton = () => [...container.querySelectorAll('button')]
  .find(node => node.textContent?.startsWith('Запросить возврат'));
const daysAgo = (days: number) => new Date(Date.now() - days * 86400_000).toISOString();
/** Возврат, запрошенный для текущего периода и карты; формат даты нарочно не тот, что в профиле. */
const currentRefund: PendingRow = { refund_claimed_expiry: '2040-02-03T18:00:00+00:00', refund_claimed_mandate: '123' };

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  rows.refundable = null;
  rows.pending = [];
  invoke.mockReset();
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

it('offers a refund for the latest payment when no refund is pending', async () => {
  rows.refundable = { id: 'new', confirmed_at: daysAgo(1) };
  await render();
  expect(refundButton()).toBeDefined();
  expect(container.textContent).not.toContain('Возврат обрабатывается');
});

it('shows the pending refund instead of offering the older payment', async () => {
  rows.pending = [currentRefund];
  rows.refundable = { id: 'old', confirmed_at: daysAgo(8) };
  await render();
  expect(refundButton()).toBeUndefined();
  expect(container.textContent).toContain('Возврат обрабатывается');
});

it('turns a refund_payment_changed caused by a pending refund into the pending status', async () => {
  rows.refundable = { id: 'old', confirmed_at: daysAgo(8) };
  await render();
  // Пока вкладка была открыта, по более новому платежу ушёл возврат.
  rows.pending = [currentRefund];
  invoke.mockResolvedValue({
    data: null,
    error: { context: new Response(JSON.stringify({ error: 'refund_payment_changed' }), { status: 409 }) },
  });
  await act(async () => refundButton()!.click());
  const confirm = [...container.ownerDocument.querySelectorAll('button')]
    .find(node => node.textContent?.trim() === 'Подтвердить возврат');
  if (!confirm) throw new Error('Missing confirm button');
  await act(async () => confirm.click());

  expect(invoke).toHaveBeenCalledWith('process-refund', expect.objectContaining({ body: { payment_id: 'old' } }));
  expect(refundButton()).toBeUndefined();
  expect(container.ownerDocument.body.textContent).toContain('Возврат обрабатывается');
  expect(container.ownerDocument.body.textContent).not.toContain('платёж изменился');
});

const hasButton = (label: string) => [...container.querySelectorAll('button')].some(node => node.textContent === label);

it('hides renewal actions and the next charge date while a refund is pending', async () => {
  await render();
  expect(hasButton('Отменить подписку')).toBe(true);
  expect(container.textContent).toContain('Следующее списание');

  await act(async () => root.unmount());
  root = createRoot(container);
  rows.pending = [currentRefund];
  await render();
  for (const label of ['Отменить подписку', 'Перейти на годовой Pro', 'Перейти на Lifetime']) {
    expect(hasButton(label)).toBe(false);
  }
  expect(container.textContent).not.toContain('Следующее списание');
  expect(container.textContent).toContain('Идёт возврат · автосписаний не будет');
  expect(container.textContent).not.toContain('Ранняя цена');
});

it('shows the same pending status right after a refund request is accepted', async () => {
  rows.refundable = { id: 'new', confirmed_at: daysAgo(1) };
  invoke.mockResolvedValue({ data: { success: true, status: 'processing' }, error: null });
  await render();
  await act(async () => refundButton()!.click());
  const confirm = [...document.querySelectorAll('button')].find(node => node.textContent?.trim() === 'Подтвердить возврат');
  await act(async () => confirm!.click());

  const status = [...container.querySelectorAll('[role="status"]')].map(node => node.textContent);
  expect(status).toContain('Возврат обрабатывается. Деньги вернутся тем же способом, которым вы платили.');
  expect(container.textContent).not.toContain('Заявка принята');
  expect(hasButton('Отменить подписку')).toBe(false);
});

it.each([
  ['повис на разборе по прошлой подписке', { refund_claimed_expiry: '2039-01-01T18:00:00+00:00', refund_claimed_mandate: '99' }],
  ['запрошен до того, как период продлили', { refund_claimed_expiry: '2040-01-03T18:00:00+00:00', refund_claimed_mandate: '123' }],
  ['отмечен вручную после чарджбэка', { refund_claimed_expiry: null, refund_claimed_mandate: null }],
])('keeps the subscription controls when the unfinished refund %s', async (_, stale: PendingRow) => {
  rows.pending = [stale];
  rows.refundable = { id: 'new', confirmed_at: daysAgo(1) };
  await render();
  expect(container.textContent).toContain('Следующее списание');
  expect(container.textContent).not.toContain('автосписаний не будет');
  expect(container.textContent).not.toContain('Возврат обрабатывается');
  expect(hasButton('Отменить подписку')).toBe(true);
  expect(hasButton('Перейти на Lifetime')).toBe(true);
  expect(refundButton()).toBeDefined();
});

it('finds the current refund among stale ones', async () => {
  rows.pending = [{ refund_claimed_expiry: null, refund_claimed_mandate: null }, currentRefund];
  await render();
  expect(container.textContent).toContain('Идёт возврат · автосписаний не будет');
});

// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PaymentSuccess from './PaymentSuccess';
import { AuthGuard } from '../components/AuthGuard';
import { usePostAuthRedirect } from '../lib/usePostAuthRedirect';

const { lookup, getProfile, auth } = vi.hoisted(() => ({
  lookup: vi.fn(), getProfile: vi.fn(),
  auth: { session: null as { user: { id: string } } | null },
}));
vi.mock('../lib/auth', () => ({
  useAuth: () => ({ session: auth.session, user: auth.session?.user, initializing: false }),
}));
vi.mock('../lib/supabase', () => ({
  supabase: {
    from: (table: string) => {
      const filters: Record<string, string> = {};
      const query = {
        select: () => query,
        eq: (field: string, value: string) => { filters[field] = value; return query; },
        abortSignal: () => query,
        maybeSingle: () => lookup(table, filters),
      };
      return query;
    },
  },
}));
vi.mock('../lib/profiles', () => ({ getProfile, hasPaidSubscription: vi.fn() }));
vi.mock('../lib/queries', () => ({ QUERY_KEYS: { profile: (id: string) => ['profile', id] } }));

type Payment = { plan: string; confirmed_at: string | null; refunded_at: string | null; duplicate_reason: string | null; manual_refund_required?: boolean };
const pending: Payment = { plan: 'pro', confirmed_at: null, refunded_at: null, duplicate_reason: null };
const paid = { ...pending, confirmed_at: '2030-01-01T12:00:00Z' };
let payments: Map<string, Payment>;
let host: HTMLDivElement;
let root: Root;
let client: QueryClient;

async function open(invoice: string) {
  await act(async () => root.render(
    <QueryClientProvider client={client}>
      <MemoryRouter key={invoice} initialEntries={[`/payment-success?InvId=${invoice}&Shp_plan=lifetime`]}>
        <PaymentSuccess />
      </MemoryRouter>
    </QueryClientProvider>,
  ));
  await advance(5);
}

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  auth.session = { user: { id: 'reader' } };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  payments = new Map<string, Payment>([['reader/1', paid], ['reader/2', pending], ['other/3', paid]]);
  getProfile.mockReset().mockResolvedValue({ plan: 'pro', plan_expires_at: '2040-01-01' });
  lookup.mockReset().mockImplementation(async (table: string, filters: Record<string, string>) => {
    if (table !== 'payments') throw new Error(table);
    return { data: payments.get(`${filters.user_id}/${filters.inv_id}`) ?? null, error: null };
  });
  client = new QueryClient();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  client.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([['pro', 'Pro'], ['pro_annual', 'Pro'], ['lifetime', 'Lifetime']])(
  'shows an already confirmed %s invoice on first open and after reopening',
  async (plan, label) => {
    payments.set('reader/1', { ...paid, plan });
    await open('1');
    expect(host.querySelector('h1')?.textContent).toBe(`Добро пожаловать в ${label}!`);
    await open('2');
    await open('1');
    expect(host.querySelector('h1')?.textContent).toBe(`Добро пожаловать в ${label}!`);
  },
);

it('keeps the opened invoice pending when another invoice activates the same plan', async () => {
  getProfile.mockResolvedValueOnce({ plan: 'free', plan_expires_at: null });
  payments.set('reader/1', pending);
  await open('2');
  payments.set('reader/1', paid);
  await advance(2_100);
  expect(host.querySelector('h1')).toBeNull();
  await advance(29_000);
  expect(host.querySelector('h1')?.textContent).toBe('Платёж обрабатывается');
  expect(host.textContent).toContain('Номер заказа: 2');
  expect(host.querySelector('a[href^="mailto:"]')).not.toBeNull();
});

it('does not show the status of an invoice belonging to another user', async () => {
  await open('3');
  expect(host.querySelector('h1')?.textContent).toBe('Платёж не найден');
});

it('recovers from a temporary request failure and sees confirmation after 30 seconds', async () => {
  await open('2');
  lookup.mockResolvedValueOnce({ data: null, error: { message: 'temporary failure' } });
  await advance(31_000);
  expect(host.querySelector('h1')?.textContent).toBe('Платёж обрабатывается');
  payments.set('reader/2', paid);
  await advance(5_100);
  expect(host.querySelector('h1')?.textContent).toBe('Добро пожаловать в Pro!');
});

it('reads the current invoice state when a confirmed invoice is reopened after a refund', async () => {
  await open('1');
  expect(host.querySelector('h1')?.textContent).toBe('Добро пожаловать в Pro!');
  await open('2');
  payments.set('reader/1', { ...paid, refunded_at: '2030-01-02T12:00:00Z' });
  await open('1');
  expect(host.querySelector('h1')?.textContent).toBe('Платёж закрыт');
});

it('keeps the owned payment invoice when a signed-out receipt requires logging in', async () => {
  auth.session = null;
  function LoginFixture() {
    const [, setSignedIn] = useState(false);
    usePostAuthRedirect();
    return <button onClick={() => { auth.session = { user: { id: 'reader' } }; setSignedIn(true); }}>Войти</button>;
  }
  await act(async () => root.render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/payment-success?InvId=1&Shp_plan=lifetime']}>
        <Routes>
          <Route path="/payment-success" element={<AuthGuard><PaymentSuccess /></AuthGuard>} />
          <Route path="/login" element={<LoginFixture />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  ));
  await act(async () => host.querySelector('button')?.click());
  await advance(5);
  expect(host.querySelector('h1')?.textContent).toBe('Добро пожаловать в Pro!');
});

it('shows a paid checkout routed to manual review as requiring review', async () => {
  payments.set('reader/1', { ...paid, manual_refund_required: true });
  await open('1');
  expect(host.querySelector('h1')?.textContent).toBe('Платёж требует проверки');
  // на возврат попадает и повторная оплата уже купленного тарифа: речь не только об активации
  expect(host.textContent).toContain('По вопросам возврата или активации');
});

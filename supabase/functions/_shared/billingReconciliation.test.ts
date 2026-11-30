import { afterEach, expect, it, vi } from 'vitest';

const { fetchOpState } = vi.hoisted(() => ({ fetchOpState: vi.fn() }));
vi.mock('./robokassa.ts', async importOriginal => ({
  ...(await importOriginal<typeof import('./robokassa.ts')>()),
  fetchOpState,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  fetchOpState.mockReset();
});

it('reconciles later pages before finishing a scheduler run', async () => {
  const env: Record<string, string> = {
    SUPABASE_URL: 'https://project.example.test',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    SCHEDULER_SECRET: 'scheduler-secret',
    ROBOKASSA_MERCHANT_LOGIN: 'test-merchant',
    ROBOKASSA_PASSWORD1: 'test-password',
    ROBOKASSA_PASSWORD2: 'test-password2',
  };
  let handler!: (req: Request) => Promise<Response>;
  vi.stubGlobal('Deno', {
    env: { get: (name: string) => env[name] },
    serve: (registered: typeof handler) => { handler = registered; },
  });

  const invoices = Array.from({ length: 25 }, (_, index) => ({
    inv_id: String(99000100 + index), plan: 'pro', amount: 399, can_retry: false,
  }));
  const requestTimes: string[] = [];
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const path = new URL(input).pathname;
    switch (path) {
      case '/rest/v1/rpc/get_pending_customer_refunds':
      case '/rest/v1/rpc/downgrade_expired_subscriptions':
        return Response.json([]);
      case '/rest/v1/feature_flags':
        return Response.json([{ enabled: false }]);
      case '/rest/v1/rpc/get_recurring_reconciliation_due':
        return Response.json(invoices.slice(0, 24));
      case '/rest/v1/rpc/claim_recurring_reconciliation_page': {
        requestTimes.push(JSON.parse(String(init?.body)).p_run_started_at);
        const offset = (requestTimes.length - 1) * 6;
        return Response.json(invoices.slice(offset, offset + 6));
      }
      case '/rest/v1/payments':
        return new Response(null, { status: 204 });
      default:
        throw new Error('Unexpected fetch: ' + path);
    }
  });
  fetchOpState.mockResolvedValue({ resultCode: 0, stateCode: 5 });

  await import('../billing-scheduler/index.ts');
  const response = await handler(new Request(env.SUPABASE_URL + '/functions/v1/billing-scheduler', {
    method: 'POST', headers: { Authorization: 'Bearer scheduler-secret' },
  }));

  expect(response.status).toBe(200);
  expect(fetchOpState.mock.calls.map(([, invId]) => invId)).toEqual(invoices.map(invoice => invoice.inv_id));
  expect(requestTimes).toHaveLength(6);
  expect(new Set(requestTimes).size).toBe(1);
});

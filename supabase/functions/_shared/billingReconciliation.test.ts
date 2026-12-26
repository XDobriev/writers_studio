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

it('a hanging charge request does not stop the charges after it', async () => {
  const env: Record<string, string> = {
    SUPABASE_URL: 'https://project.example.test',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    SCHEDULER_SECRET: 'scheduler-secret',
    ROBOKASSA_MERCHANT_LOGIN: 'test-merchant',
    ROBOKASSA_PASSWORD1: 'test-password',
  };
  let handler!: (req: Request) => Promise<Response>;
  vi.stubGlobal('Deno', {
    env: { get: (name: string) => env[name] },
    serve: (registered: typeof handler) => { handler = registered; },
  });
  // The real limit is seconds long; here it fires almost at once.
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 10);
    return controller.signal;
  });

  const due = ['a', 'b'].map((user_id) => ({
    user_id, email: null, billing_email: null, plan_expires_at: '2026-12-01T00:00:00Z',
    recurring_inv_id: 'mandate', grandfathered: false, plan_interval: 'monthly',
    pending_inv_id: null, renewal_amount: null,
  }));
  let charges = 0;
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    switch (new URL(input).pathname) {
      case '/rest/v1/rpc/get_pending_customer_refunds':
      case '/rest/v1/rpc/get_renewal_reminders_due':
      case '/rest/v1/rpc/downgrade_expired_subscriptions':
        return Response.json([]);
      case '/rest/v1/feature_flags':
        return Response.json([{ enabled: true }]);
      case '/rest/v1/rpc/get_billing_due':
        return Response.json(due);
      case '/rest/v1/rpc/claim_billing_attempt':
        return Response.json(1);
      case '/rest/v1/payments':
      case '/rest/v1/admin_audit_log':
        return new Response(null, { status: 201 });
      case '/Merchant/Recurring':
        charges += 1;
        if (charges > 1) return new Response('OK');
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('timed out')));
        });
      default:
        throw new Error('Unexpected fetch: ' + new URL(input).pathname);
    }
  });

  await import('../billing-scheduler/index.ts');
  const response = await handler(new Request(env.SUPABASE_URL + '/functions/v1/billing-scheduler', {
    method: 'POST', headers: { Authorization: 'Bearer scheduler-secret' },
  }));

  expect(await response.json()).toMatchObject({ due: 2, charged: 1, failed: 0, unknown: 1 });
}, 3000);

it('об оплате с сайта без включённого тарифа пишет владельцу, даже когда автосписания выключены', async () => {
  const env: Record<string, string> = {
    SUPABASE_URL: 'https://project.example.test',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    SCHEDULER_SECRET: 'scheduler-secret',
    ROBOKASSA_MERCHANT_LOGIN: 'test-merchant',
    ROBOKASSA_PASSWORD1: 'test-password',
    ROBOKASSA_PASSWORD2: 'test-password2',
    TELEGRAM_BOT_TOKEN: 'bot-token',
    TELEGRAM_ADMIN_CHAT_ID: '1',
  };
  let handler!: (req: Request) => Promise<Response>;
  vi.stubGlobal('Deno', {
    env: { get: (name: string) => env[name] },
    serve: (registered: typeof handler) => { handler = registered; },
  });
  const messages: string[] = [];
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const path = new URL(input).pathname;
    switch (path) {
      case '/rest/v1/feature_flags':
        return Response.json([{ enabled: false }]);
      case '/rest/v1/payments':
        return Response.json([{ id: 'p1', inv_id: '123', user_id: 'u1', plan: 'pro', amount: 399 }]);
      case '/rest/v1/admin_audit_log':
        return init?.method === 'POST' ? new Response(null, { status: 201 }) : Response.json([]);
      case '/botbot-token/sendMessage':
        messages.push(JSON.parse(String(init?.body)).text);
        return Response.json({ ok: true });
      default:
        return Response.json([]);
    }
  });
  fetchOpState.mockResolvedValue({ resultCode: 0, stateCode: 100, opKey: 'op' });

  await import('../billing-scheduler/index.ts');
  const response = await handler(new Request(env.SUPABASE_URL + '/functions/v1/billing-scheduler', {
    method: 'POST', headers: { Authorization: 'Bearer scheduler-secret' },
  }));

  expect(response.status).toBe(200);
  expect(messages).toEqual([expect.stringContaining('счёт 123')]);
});

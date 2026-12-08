// Денежные обработчики целиком: настоящие handler и клиент Supabase, подменён только fetch.
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const USER = 'a1000000-0000-4000-8000-000000000001';
const PAYMENT = 'b2000000-0000-4000-8000-000000000002';

type Call = { key: string; url: URL; body: unknown };
type Routes = Record<string, (call: Call) => Response>;

const baseEnv: Record<string, string> = {
  SUPABASE_URL: 'https://project.example.test',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  ROBOKASSA_PASSWORD2: 'pw2',
  ROBOKASSA_PASSWORD3: 'pw3',
};

/** Поднимает функцию; calls — все исходящие запросы, незаявленный в routes считается ошибкой. */
async function load(
  entry: () => Promise<unknown>,
  routes: Routes = {},
  env: Record<string, string> = {},
) {
  const calls: Call[] = [];
  let handler!: (req: Request) => Promise<Response>;
  const all = { ...baseEnv, ...env };
  vi.stubGlobal('Deno', {
    env: { get: (name: string) => all[name] },
    serve: (registered: typeof handler) => { handler = registered; },
  });
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);
    let body: unknown = init?.body;
    try { body = JSON.parse(String(init?.body)); } catch { /* не JSON */ }
    const call = { key: `${init?.method ?? 'GET'} ${url.pathname}`, url, body };
    calls.push(call);
    const route = routes[call.key];
    if (!route) throw new Error('Unexpected fetch: ' + call.key);
    return route(call);
  });
  await entry();
  return { calls, handler, keys: () => calls.map((c) => c.key) };
}

const noContent = () => new Response(null, { status: 204 });
const signedIn: Routes = { 'GET /auth/v1/user': () => Response.json({ id: USER }) };

beforeEach(() => {
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('robokassa-webhook', () => {
  const entry = () => import('../robokassa-webhook/index.ts');
  const result = (outSum: string, signature?: string) => new Request('https://x.test/robokassa-webhook', {
    method: 'POST',
    body: new URLSearchParams({
      OutSum: outSum, InvId: '123', Shp_plan: 'pro', Shp_user_id: USER,
      SignatureValue: signature
        ?? createHash('md5').update(`${outSum}:123:pw2:Shp_plan=pro:Shp_user_id=${USER}`).digest('hex'),
    }).toString(),
  });

  it('подделанная подпись не трогает базу', async () => {
    const { handler, calls } = await load(entry);
    const res = await handler(result('100000.00', '0'.repeat(32)));
    expect(await res.text()).toBe('BAD SIGN');
    expect(calls).toEqual([]);
  });

  it('сумма ниже цены тарифа не активирует его', async () => {
    const { handler, calls } = await load(entry);
    const res = await handler(result('1.00'));
    expect(await res.text()).toBe('ERROR: amount below plan price');
    expect(calls).toEqual([]);
  });

  it('верный платёж активирует тариф пользователя из подписи и отвечает OK{InvId}', async () => {
    const { handler, calls } = await load(entry, {
      'POST /rest/v1/rpc/activate_payment': () => Response.json({ status: 'activated' }),
      [`GET /auth/v1/admin/users/${USER}`]: () => Response.json({ id: USER }),
      'GET /rest/v1/profiles': () => Response.json({ recurring_inv_id: null, billing_email: null }),
    });
    const res = await handler(result('100000.00'));
    expect(await res.text()).toBe('OK123');
    expect(calls[0].body).toEqual({
      p_inv_id: '123', p_user_id: USER, p_plan: 'pro', p_amount: 100000, p_grandfather: false,
    });
  });

  it.each([
    [{ status: 'lifetime_kept' }, 'Нужен возврат'],
    [{ status: 'activated', oversold: true }, 'сверх лимита'],
  ])('о платеже %o владелец получает сообщение', async (activation, expected) => {
    const { handler, calls } = await load(entry, {
      'POST /rest/v1/rpc/activate_payment': () => Response.json(activation),
      [`GET /auth/v1/admin/users/${USER}`]: () => Response.json({ id: USER }),
      'GET /rest/v1/profiles': () => Response.json({ recurring_inv_id: null, billing_email: null }),
      'POST /botbot-token/sendMessage': () => Response.json({ ok: true }),
    }, { TELEGRAM_BOT_TOKEN: 'bot-token', TELEGRAM_ADMIN_CHAT_ID: '1' });
    expect(await (await handler(result('100000.00'))).text()).toBe('OK123');
    const sent = calls.find((c) => c.key === 'POST /botbot-token/sendMessage')?.body as { text: string } | undefined;
    expect(sent?.text).toContain(expected);
    expect(sent?.text).toContain('123');
  });

  it('сбой активации отвечает 500, чтобы Робокасса повторила', async () => {
    const { handler } = await load(entry, {
      'POST /rest/v1/rpc/activate_payment': () => Response.json({ message: 'boom' }, { status: 500 }),
    });
    expect((await handler(result('100000.00'))).status).toBe(500);
  });
});

describe('process-refund', () => {
  const entry = () => import('../process-refund/index.ts');
  const request = () => new Request('https://x.test/process-refund', {
    method: 'PUT',
    headers: { Authorization: 'Bearer user-token' },
    body: JSON.stringify({ payment_id: PAYMENT, user_id: 'someone-else' }),
  });
  const claimed: Routes = {
    ...signedIn,
    'POST /rest/v1/rpc/claim_customer_refund': () => Response.json('claimed'),
    'GET /rest/v1/payments': () => Response.json({
      id: PAYMENT, inv_id: '123', op_key: 'op', amount: 199, user_id: USER,
      refunded_at: '2026-12-01T00:00:00Z', refund_request_id: null,
    }),
    'PATCH /rest/v1/payments': () => Response.json([{ id: PAYMENT }]),
  };

  it('не свой платёж не уходит провайдеру; пользователь берётся из токена, а не из тела', async () => {
    const { handler, calls, keys } = await load(entry, {
      ...signedIn,
      'POST /rest/v1/rpc/claim_customer_refund': () => Response.json('not_found'),
    });
    expect((await handler(request())).status).toBe(422);
    expect(keys()).toEqual(['GET /auth/v1/user', 'POST /rest/v1/rpc/claim_customer_refund']);
    expect(calls[1].body).toEqual({ p_user_id: USER, p_payment_id: PAYMENT });
  });

  it('принятый возврат записывается и применяется к тарифу', async () => {
    const { handler, calls, keys } = await load(entry, {
      ...claimed,
      'POST /RefundService/Refund/Create': () => Response.json({ success: true, requestId: 'req-1' }),
      'GET /RefundService/Refund/GetState': () => Response.json({ label: 'finished' }),
      'POST /rest/v1/rpc/apply_refund': () => Response.json({ profile_updated: true }),
    });
    const res = await handler(request());
    expect(await res.json()).toMatchObject({ success: true, status: 'finished', profile_updated: true });
    expect(calls.find((c) => c.key === 'PATCH /rest/v1/payments')?.body)
      .toMatchObject({ refund_request_id: 'req-1' });
    expect(keys().filter((k) => k.endsWith('/Refund/Create'))).toHaveLength(1);
  });

  it('исход у провайдера неизвестен: захват не снимается, платёж уходит на сверку', async () => {
    const { handler, calls } = await load(entry, {
      ...claimed,
      'POST /RefundService/Refund/Create': () => { throw new Error('connection reset'); },
      'POST /rest/v1/admin_audit_log': noContent,
    });
    const res = await handler(request());
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'refund_needs_review' });
    const patches = calls.filter((c) => c.key === 'PATCH /rest/v1/payments').map((c) => c.body);
    expect(patches).toEqual([{ refund_review_reason: 'provider_unknown' }]);
  });
});

describe('cancel-subscription', () => {
  const entry = () => import('../cancel-subscription/index.ts');
  const request = (query = '') => new Request(`https://x.test/cancel-subscription${query}`, {
    method: 'POST',
    headers: { Authorization: 'Bearer user-token' },
    body: JSON.stringify({ reason: 'price' }),
  });
  const profile = (plan: string): Routes => ({
    ...signedIn,
    'GET /rest/v1/profiles': () => Response.json({ plan, recurring_inv_id: 'mandate', plan_interval: 'annual' }),
    'PATCH /rest/v1/profiles': noContent,
    'POST /rest/v1/admin_audit_log': noContent,
    'POST /rest/v1/cancellation_reasons': noContent,
  });
  const patch = (calls: Call[]) => calls.find((c) => c.key === 'PATCH /rest/v1/profiles');

  it('отмена выключает продление только своей подписки и записывает причину', async () => {
    const { handler, calls } = await load(entry, profile('pro'));
    expect((await handler(request())).status).toBe(200);
    expect(patch(calls)?.body).toEqual({ cancel_at_period_end: true });
    expect(patch(calls)?.url.searchParams.get('user_id')).toBe(`eq.${USER}`);
    expect(calls.find((c) => c.key === 'POST /rest/v1/cancellation_reasons')?.body)
      .toMatchObject({ user_id: USER, reason: 'price', plan: 'pro_annual' });
  });

  it('возобновление включает продление обратно и причину не пишет', async () => {
    const { handler, calls, keys } = await load(entry, profile('pro'));
    expect((await handler(request('?resume=true'))).status).toBe(200);
    expect(patch(calls)?.body).toEqual({ cancel_at_period_end: false });
    expect(keys()).not.toContain('POST /rest/v1/cancellation_reasons');
  });

  it('без Pro-подписки профиль не меняется', async () => {
    const { handler, calls } = await load(entry, profile('lifetime'));
    expect((await handler(request())).status).toBe(422);
    expect(patch(calls)).toBeUndefined();
  });
});

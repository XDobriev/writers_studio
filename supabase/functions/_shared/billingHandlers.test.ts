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
const telegramEnv = { TELEGRAM_BOT_TOKEN: 'bot-token', TELEGRAM_ADMIN_CHAT_ID: '1' };
const TELEGRAM = 'POST /botbot-token/sendMessage';

// supabase-js превращает исключение fetch в { error }, обработчик его только логирует:
// незаявленный запрос роняет тест здесь.
let unexpected: string[] = [];

/** Поднимает функцию; calls — все исходящие запросы. */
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
    if (!route) {
      unexpected.push(call.key);
      throw new Error('Unexpected fetch: ' + call.key);
    }
    return route(call);
  });
  await entry();
  return {
    calls,
    handler,
    keys: () => calls.map((c) => c.key),
    bodies: (key: string) => calls.filter((c) => c.key === key).map((c) => c.body),
  };
}

const noContent = () => new Response(null, { status: 204 });
const signedIn: Routes = { 'GET /auth/v1/user': () => Response.json({ id: USER }) };

beforeEach(() => {
  unexpected = [];
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
  expect(unexpected).toEqual([]);
});

describe('robokassa-webhook', () => {
  const entry = () => import('../robokassa-webhook/index.ts');
  const result = (
    outSum: string,
    { signature, password = 'pw2', plan = 'pro', extra = {} }:
    { signature?: string; password?: string; plan?: string; extra?: Record<string, string> } = {},
  ) => new Request('https://x.test/robokassa-webhook', {
    method: 'POST',
    body: new URLSearchParams({
      OutSum: outSum, InvId: '123', Shp_plan: plan, Shp_user_id: USER, ...extra,
      SignatureValue: signature
        ?? createHash('md5').update(`${outSum}:123:${password}:Shp_plan=${plan}:Shp_user_id=${USER}`).digest('hex'),
    }).toString(),
  });
  const activation = (value: object): Routes => ({
    'POST /rest/v1/rpc/activate_payment': () => Response.json(value),
    [`GET /auth/v1/admin/users/${USER}`]: () => Response.json({ id: USER }),
    'GET /rest/v1/profiles': () => Response.json({ recurring_inv_id: null, billing_email: null }),
  });

  it('подделанная подпись не трогает базу', async () => {
    const { handler, calls } = await load(entry);
    const res = await handler(result('100000.00', { signature: '0'.repeat(32) }));
    expect(await res.text()).toBe('BAD SIGN');
    expect(calls).toEqual([]);
  });

  it('тестовый режим включается только настройкой сервера, а не запросом', async () => {
    const { handler, calls } = await load(entry, {}, { ROBOKASSA_TEST_PASSWORD2: 'test2' });
    const res = await handler(result('1.00', { password: 'test2', extra: { IsTest: '1' } }));
    expect(await res.text()).toBe('BAD SIGN');
    expect(calls).toEqual([]);
  });

  const INVOICE = 'GET /rest/v1/payments';
  const invoice = (row: object | null): Routes => ({
    [INVOICE]: () => Response.json(row ? [{ user_id: USER, plan: 'lifetime', amount: 3990, ...row }] : []),
  });

  it('ссылка, выданная до повышения цены, включает тариф: сумма совпала со счётом', async () => {
    const { handler, calls, bodies } = await load(entry, { ...invoice({}), ...activation({ status: 'activated' }) });
    // Робокасса присылает сумму с шестью знаками.
    const res = await handler(result('3990.000000', { plan: 'lifetime' }));
    expect(await res.text()).toBe('OK123');
    expect(calls[0].url.searchParams.get('inv_id')).toBe('eq.123');
    expect(bodies('POST /rest/v1/rpc/activate_payment'))
      .toEqual([expect.objectContaining({ p_inv_id: '123', p_plan: 'lifetime', p_amount: 3990 })]);
  });

  it.each([
    ['счёта нет', null],
    ['в счёте другая сумма', { amount: 4990 }],
    ['счёт на другой тариф', { plan: 'pro' }],
    ['счёт другого пользователя', { user_id: PAYMENT }],
  ])('сумма ниже цены тарифа не активирует его: %s', async (_name, row) => {
    const { handler, keys } = await load(entry, invoice(row));
    const res = await handler(result('3990.00', { plan: 'lifetime' }));
    expect(await res.text()).toBe('ERROR: amount below plan price');
    expect(keys()).toEqual([INVOICE]);
  });

  it('счёт не прочитался — ответ 500, чтобы Робокасса повторила', async () => {
    const { handler, keys } = await load(entry, {
      [INVOICE]: () => Response.json({ message: 'boom' }, { status: 500 }),
    });
    expect((await handler(result('3990.00', { plan: 'lifetime' }))).status).toBe(500);
    expect(keys()).toEqual([INVOICE]);
  });

  it('платёж по действующей цене счёт заранее не читает', async () => {
    const { handler, keys } = await load(entry, activation({ status: 'activated' }));
    expect(await (await handler(result('4990.00', { plan: 'lifetime' }))).text()).toBe('OK123');
    expect(keys()).not.toContain(INVOICE);
  });

  it('верный платёж активирует тариф пользователя из подписи и отвечает OK{InvId}', async () => {
    const { handler, calls, keys } = await load(entry, activation({ status: 'activated' }), telegramEnv);
    const res = await handler(result('100000.00'));
    expect(await res.text()).toBe('OK123');
    expect(calls[0].body).toEqual({
      p_inv_id: '123', p_user_id: USER, p_plan: 'pro', p_amount: 100000, p_grandfather: false,
    });
    expect(keys()).not.toContain(TELEGRAM);
  });

  it('повторная доставка ничего не меняет: адрес из неподписанного EMail не записывается', async () => {
    const { handler, keys } = await load(entry, activation({ status: 'duplicate' }), telegramEnv);
    const res = await handler(result('100000.00', { extra: { EMail: 'other@example.test' } }));
    expect(await res.text()).toBe('OK123');
    expect(keys()).toEqual(['POST /rest/v1/rpc/activate_payment']);
  });

  it.each([
    ['pro', { status: 'lifetime_kept' }, 'Оплата Pro на аккаунте с Lifetime'],
    ['lifetime', { status: 'lifetime_kept' }, 'Повторная оплата Lifetime'],
    ['lifetime', { status: 'activated', oversold: true }, 'сверх лимита'],
  ])('о платеже %s %o владелец получает сообщение', async (plan, value, expected) => {
    const { handler, bodies } = await load(entry, {
      ...activation(value),
      [TELEGRAM]: () => Response.json({ ok: true }),
    }, telegramEnv);
    // Робокасса присылает сумму с шестью знаками.
    expect(await (await handler(result('4990.000000', { plan }))).text()).toBe('OK123');
    const [sent] = bodies(TELEGRAM) as { text: string }[];
    expect(sent.text).toContain(expected);
    expect(sent.text).toContain('счёт 123');
    expect(sent.text).not.toContain('000000');
  });

  it('недоступный Telegram не меняет ответ, а токен бота не попадает в лог', async () => {
    const { handler } = await load(entry, {
      ...activation({ status: 'lifetime_kept' }),
      [TELEGRAM]: () => { throw new TypeError('request failed for https://api.telegram.org/botbot-token/sendMessage'); },
    }, telegramEnv);
    expect(await (await handler(result('399.00'))).text()).toBe('OK123');
    await vi.waitFor(() => expect(console.warn).toHaveBeenCalled());
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain('bot-token');
  });

  it('сбой активации отвечает 500, чтобы Робокасса повторила', async () => {
    const { handler, keys } = await load(entry, {
      'POST /rest/v1/rpc/activate_payment': () => Response.json({ message: 'boom' }, { status: 500 }),
    });
    expect((await handler(result('100000.00'))).status).toBe(500);
    expect(keys()).toEqual(['POST /rest/v1/rpc/activate_payment']);
  });
});

describe('process-refund', () => {
  const entry = () => import('../process-refund/index.ts');
  const CREATE = 'POST /RefundService/Refund/Create';
  const STATE = 'GET /RefundService/Refund/GetState';
  const APPLY = 'POST /rest/v1/rpc/apply_refund';
  const PATCH = 'PATCH /rest/v1/payments';
  const request = () => new Request('https://x.test/process-refund', {
    method: 'PUT',
    headers: { Authorization: 'Bearer user-token' },
    body: JSON.stringify({ payment_id: PAYMENT, user_id: 'someone-else' }),
  });
  /** Платёж пользователя после захвата: claim — ответ claim_customer_refund. */
  const refund = (claim: string, payment: object = {}): Routes => ({
    ...signedIn,
    'POST /rest/v1/rpc/claim_customer_refund': () => Response.json(claim),
    'GET /rest/v1/payments': () => Response.json({
      id: PAYMENT, inv_id: '123', op_key: 'op', amount: 399, user_id: USER,
      refunded_at: '2026-12-01T00:00:00Z', refund_request_id: null, ...payment,
    }),
    [PATCH]: () => Response.json([{ id: PAYMENT }]),
  });
  const answer = (body: object): Routes => ({ [CREATE]: () => Response.json(body) });

  it('чужой платёж не уходит провайдеру; пользователь берётся из токена, а не из тела', async () => {
    const { handler, calls, keys } = await load(entry, {
      ...signedIn,
      'POST /rest/v1/rpc/claim_customer_refund': () => Response.json('refund_not_eligible'),
    });
    expect((await handler(request())).status).toBe(422);
    expect(keys()).toEqual(['GET /auth/v1/user', 'POST /rest/v1/rpc/claim_customer_refund']);
    expect(calls[1].body).toEqual({ p_user_id: USER, p_payment_id: PAYMENT });
  });

  it('повторный запрос, пока первый в работе, не создаёт второй возврат', async () => {
    const { handler, keys } = await load(entry, refund('existing'));
    const res = await handler(request());
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'refund_already_processing' });
    expect(keys()).not.toContain(CREATE);
  });

  it('принятый возврат идёт по OpKey этого платежа, записывается и применяется к тарифу', async () => {
    const { handler, bodies } = await load(entry, {
      ...refund('claimed'),
      ...answer({ success: true, requestId: 'req-1' }),
      [STATE]: () => Response.json({ label: 'finished' }),
      [APPLY]: () => Response.json({ profile_updated: true }),
    });
    const res = await handler(request());
    expect(await res.json()).toMatchObject({ success: true, status: 'finished', profile_updated: true });
    const [jwt] = bodies(CREATE) as string[];
    expect(JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString())).toEqual({ OpKey: 'op' });
    expect(bodies(PATCH)[0]).toMatchObject({ refund_request_id: 'req-1' });
    expect(bodies(APPLY)).toEqual([{ p_payment_id: PAYMENT, p_request_id: 'req-1' }]);
  });

  it('отменённый провайдером возврат снимает захват и не трогает тариф', async () => {
    const { handler, bodies, keys } = await load(entry, {
      ...refund('existing', { refund_request_id: 'req-1' }),
      [STATE]: () => Response.json({ label: 'canceled' }),
    });
    expect((await handler(request())).status).toBe(502);
    expect(bodies(PATCH)).toEqual([expect.objectContaining({ refunded_at: null, refund_request_id: null })]);
    expect(keys()).not.toContain(APPLY);
  });

  it('пока провайдер обрабатывает возврат, тариф не меняется', async () => {
    const { handler, keys } = await load(entry, {
      ...refund('existing', { refund_request_id: 'req-1' }),
      [STATE]: () => Response.json({ label: 'processing' }),
    });
    expect(await (await handler(request())).json()).toMatchObject({ status: 'processing' });
    expect(keys()).not.toContain(APPLY);
    expect(keys()).not.toContain(CREATE);
  });

  it('окончательный отказ провайдера снимает захват, чтобы можно было повторить', async () => {
    const { handler, bodies } = await load(entry, { ...refund('claimed'), ...answer({ success: false, message: 'no' }) });
    expect((await handler(request())).status).toBe(502);
    expect(bodies(PATCH)).toEqual([{ refunded_at: null }]);
  });

  it.each([
    ['уже создан', 'refund_already_created', 'already_created', () => Response.json({ success: false, message: 'NotEnoughOperationFunds' })],
    ['исход неизвестен', 'refund_needs_review', 'provider_unknown', () => { throw new Error('connection reset'); }],
  ])('возврат %s: захват не снимается, платёж уходит на сверку', async (_name, error, reason, create) => {
    const { handler, bodies } = await load(entry, {
      ...refund('claimed'),
      [CREATE]: create,
      'POST /rest/v1/admin_audit_log': noContent,
    });
    const res = await handler(request());
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error });
    expect(bodies(CREATE)).toHaveLength(1);
    expect(bodies(PATCH)).toEqual([{ refund_review_reason: reason }]);
  });
});

describe('cancel-subscription', () => {
  const entry = () => import('../cancel-subscription/index.ts');
  const request = (query = '') => new Request(`https://x.test/cancel-subscription${query}`, {
    method: 'POST',
    headers: { Authorization: 'Bearer user-token' },
    body: JSON.stringify({ reason: 'price' }),
  });
  const profile = (plan: string, mandate: string | null = 'mandate'): Routes => ({
    ...signedIn,
    'GET /rest/v1/profiles': () => Response.json({ plan, recurring_inv_id: mandate, plan_interval: 'annual' }),
    'PATCH /rest/v1/profiles': noContent,
    'POST /rest/v1/admin_audit_log': noContent,
    'POST /rest/v1/cancellation_reasons': noContent,
    'POST /rest/v1/rpc/claim_service_letters': () => Response.json([]),
  });
  const patch = (calls: Call[]) => calls.find((c) => c.key === 'PATCH /rest/v1/profiles');

  it('отмена выключает продление только своей подписки и записывает причину', async () => {
    const { handler, calls, bodies } = await load(entry, profile('pro'));
    expect((await handler(request())).status).toBe(200);
    expect(patch(calls)?.body).toEqual({ cancel_at_period_end: true });
    expect(patch(calls)?.url.searchParams.get('user_id')).toBe(`eq.${USER}`);
    expect(bodies('POST /rest/v1/cancellation_reasons'))
      .toEqual([expect.objectContaining({ user_id: USER, reason: 'price', plan: 'pro_annual' })]);
  });

  it('возобновление включает продление обратно и причину не пишет', async () => {
    const { handler, calls, keys } = await load(entry, profile('pro'));
    expect((await handler(request('?resume=true'))).status).toBe(200);
    expect(patch(calls)?.body).toEqual({ cancel_at_period_end: false });
    expect(keys()).not.toContain('POST /rest/v1/cancellation_reasons');
    expect(keys()).not.toContain('POST /rest/v1/rpc/claim_service_letters');
  });

  it('после отмены этому автору уходит письмо, сбой почты отмену не ломает', async () => {
    const background: Promise<unknown>[] = [];
    vi.stubGlobal('EdgeRuntime', { waitUntil: (p: Promise<unknown>) => { background.push(p); } });
    const { handler, bodies } = await load(entry, {
      ...profile('pro'),
      'POST /rest/v1/rpc/claim_service_letters': () => Response.json([
        { user_id: USER, letter: 'renewal_cancelled', ends_at: '2027-01-20T09:00:00Z', email: 'author@example.test', variant: null },
      ]),
      'POST /emails': () => Response.json({}, { status: 500 }),
      'POST /rest/v1/rpc/release_service_letter': noContent,
    }, { RESEND_API_KEY: 'resend-key' });
    expect((await handler(request())).status).toBe(200);
    await Promise.all(background);
    expect(bodies('POST /rest/v1/rpc/claim_service_letters')).toEqual([{ p_cancelled_by: USER }]);
    expect(bodies('POST /emails')).toEqual([expect.objectContaining({ to: ['author@example.test'] })]);
    expect(bodies('POST /rest/v1/rpc/release_service_letter')).toHaveLength(1);
  });

  it.each([['lifetime', 'mandate'], ['pro', null]])('тариф %s с мандатом %s: профиль не меняется', async (plan, mandate) => {
    const { handler, calls } = await load(entry, profile(plan, mandate));
    expect((await handler(request())).status).toBe(422);
    expect(patch(calls)).toBeUndefined();
  });

  it('«Возобновить» после конца периода не включает списание обратно', async () => {
    const { handler, calls } = await load(entry, {
      ...profile('pro'),
      'GET /rest/v1/profiles': () => Response.json({ plan: 'pro', recurring_inv_id: 'mandate', plan_expires_at: '2020-01-01T00:00:00Z' }),
    });
    expect((await handler(request('?resume=true'))).status).toBe(422);
    expect(patch(calls)).toBeUndefined();
  });

  describe('пауза', () => {
    const pause = (body: unknown) => new Request('https://x.test/cancel-subscription', {
      method: 'PUT', headers: { Authorization: 'Bearer user-token' }, body: JSON.stringify(body),
    });
    const routes = (result: Record<string, unknown>): Routes => ({
      ...profile('pro'),
      'GET /auth/v1/user': () => Response.json({ id: USER, email: 'author@example.test' }),
      'POST /rest/v1/rpc/set_subscription_pause': () => Response.json(result),
      'POST /emails': () => Response.json({ id: 'mail' }),
    });
    const paused = {
      status: 'paused', plan_expires_at: '2027-01-20T09:00:00Z', paused_until: '2027-03-20T09:00:00Z',
      grandfathered: true, billing_email: null,
    };

    it('оформляет паузу, записывает причину и шлёт письмо с датой и суммой', async () => {
      const background: Promise<unknown>[] = [];
      vi.stubGlobal('EdgeRuntime', { waitUntil: (p: Promise<unknown>) => { background.push(p); } });
      const { handler, calls, bodies } = await load(entry, routes(paused), { RESEND_API_KEY: 'resend-key' });
      const response = await handler(pause({ months: 2, reason: 'not_writing' }));
      await Promise.all(background);

      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ status: 'paused', paused_until: '2027-03-20T09:00:00Z' });
      expect(bodies('POST /rest/v1/rpc/set_subscription_pause')).toEqual([{ p_user_id: USER, p_months: 2 }]);
      // Отмены не было: продление включено, письма об отмене нет.
      expect(patch(calls)).toBeUndefined();
      expect(bodies('POST /rest/v1/cancellation_reasons'))
        .toEqual([expect.objectContaining({ user_id: USER, reason: 'not_writing', plan: 'pro_pause' })]);
      const mail = bodies('POST /emails')[0] as { to: string[]; text: string };
      expect(mail.to).toEqual(['author@example.test']);
      expect(mail.text).toContain('20 января 2027');
      expect(mail.text).not.toContain('г..');
      expect(mail.text.replace(/\s/g, ' ')).toContain('20 марта 2027 г. спишем 290 ₽');
    });

    it('вернуться раньше: ни причины, ни письма', async () => {
      const { handler, bodies, keys } = await load(entry, routes({ status: 'resumed', paused_until: null }));
      expect((await handler(pause({ months: 0 }))).status).toBe(200);
      expect(bodies('POST /rest/v1/rpc/set_subscription_pause')).toEqual([{ p_user_id: USER, p_months: 0 }]);
      expect(keys()).not.toContain('POST /emails');
      expect(keys()).not.toContain('POST /rest/v1/cancellation_reasons');
    });

    it.each(['not_eligible', 'renewal_started', 'not_paused'])('отказ базы %s: 409 без писем', async (status) => {
      const { handler, keys } = await load(entry, routes({ status }));
      const response = await handler(pause({ months: 1, reason: 'price' }));
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: status });
      expect(keys()).not.toContain('POST /emails');
      expect(keys()).not.toContain('POST /rest/v1/cancellation_reasons');
    });

    it.each([{ months: 4 }, { months: '1' }, {}])('тело %j: 400, базу не трогаем', async (body) => {
      const { handler, keys } = await load(entry, routes(paused));
      expect((await handler(pause(body))).status).toBe(400);
      expect(keys()).not.toContain('POST /rest/v1/rpc/set_subscription_pause');
    });

    it('браузеру разрешён PUT', async () => {
      const { handler } = await load(entry);
      const response = await handler(new Request('https://x.test/cancel-subscription', { method: 'OPTIONS' }));
      expect(response.headers.get('Access-Control-Allow-Methods')).toContain('PUT');
    });
  });
});

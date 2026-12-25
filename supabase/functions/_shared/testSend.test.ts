// Проверочное письмо ({"test_user_id"}) во всех трёх рассылках: один адресат — сам пользователь.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FOUNDER_FROM, SUPPORT_REPLY_TO } from './founderLetterEmail.ts';

const USER = 'a1000000-0000-4000-8000-000000000001';
const env: Record<string, string> = {
  SUPABASE_URL: 'https://project.example.test',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  CRON_SECRET: 'cron-secret',
  RESEND_API_KEY: 'resend-key',
};

async function run(
  entry: () => Promise<unknown>,
  body: object,
  { email = 'author@example.test', token = 'unsub' as string | null, contactEmail = null as string | null, resendStatus = 200, resendHangs = false } = {},
) {
  let handler!: (req: Request) => Promise<Response>;
  const sent: { to: string[]; subject: string; from: string; reply_to?: string; headers: Record<string, string> }[] = [];
  // Записи в профиль. Бросать из fetch бесполезно: supabase-js вернёт это как { error }.
  const writes: string[] = [];
  vi.stubGlobal('Deno', {
    env: { get: (name: string) => env[name] },
    serve: (registered: typeof handler) => { handler = registered; },
  });
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const path = new URL(input).pathname;
    switch (path) {
      case `/auth/v1/admin/users/${USER}`:
        return Response.json({ id: USER, email, user_metadata: { name: 'Анна' } });
      case '/rest/v1/profiles':
        if (init?.method && init.method !== 'GET') writes.push(init.method);
        return Response.json({ unsubscribe_token: token, contact_email: contactEmail });
      case '/rest/v1/books':
        return Response.json({ title: 'Моя книга' });
      case '/rest/v1/rpc/get_weekly_report_recipients':
        return Response.json([]);
      case '/emails':
        if (resendHangs) {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('timed out')));
          });
        }
        sent.push(JSON.parse(String(init?.body)));
        return Response.json({}, { status: resendStatus });
      default:
        throw new Error('Unexpected fetch: ' + path);
    }
  });
  await entry();
  const res = await handler(new Request(env.SUPABASE_URL, {
    method: 'POST', headers: { Authorization: 'Bearer cron-secret' }, body: JSON.stringify(body),
  }));
  return { status: res.status, body: await res.json(), sent, writes };
}

it('обращение: имя из профиля, иначе из аккаунта (у Telegram и VK это first_name), иначе начало адреса', async () => {
  const { testRecipient } = await import('./testSend.ts');
  const name = async (display_name: string | null, user_metadata: object) => {
    const db = {
      auth: { admin: { getUserById: async () => ({ data: { user: { email: 'tg-1@telegram.local', user_metadata } }, error: null }) } },
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { unsubscribe_token: 't', contact_email: 'anna@example.test', display_name } }) }) }) }),
    };
    return (await testRecipient(db as never, USER) as { name: string }).name;
  };
  expect(await name(' Анна Корн ', { first_name: 'Аня' })).toBe('Анна Корн');
  expect(await name(null, { first_name: 'Аня' })).toBe('Аня');
  expect(await name('', { name: ' ' })).toBe('anna');
});

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe.each([
  ['retention-email', () => import('../retention-email/index.ts'), { book_title: 'Моя книга' }, {}],
  ['weekly-report', () => import('../weekly-report/index.ts'), { in_selection: false }, { in_selection: false }],
  ['founder-letter', () => import('../founder-letter/index.ts'), {}, {}],
])('%s: проверочное письмо', (_name, entry, preview, delivered) => {
  it('dry_run показывает тему и ничего не отправляет', async () => {
    const r = await run(entry, { test_user_id: USER, dry_run: true });
    expect(r.body).toEqual({ test: true, dry_run: true, subject: expect.any(String), ...preview });
    expect(r.sent).toEqual([]);
  });

  it('уходит одно письмо самому пользователю со ссылкой отписки', async () => {
    const r = await run(entry, { test_user_id: USER });
    expect(r.body).toEqual({ test: true, sent: true, subject: expect.any(String), ...delivered });
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0].to).toEqual(['author@example.test']);
    expect(r.sent[0].headers['List-Unsubscribe']).toContain('token=unsub');
    expect(r.writes).toEqual([]);
  });

  it('вошедшему через Telegram уходит на подтверждённую почту', async () => {
    const r = await run(entry, { test_user_id: USER }, { email: 'tg1@telegram.local', contactEmail: 'anna@example.test' });
    expect(r.sent[0].to).toEqual(['anna@example.test']);
  });

  it.each([
    ['синтетический адрес', { email: 'tg1@telegram.local' }, 404],
    ['нет токена отписки', { token: null }, 409],
    ['отказ почтового сервиса', { resendStatus: 500 }, 502],
  ])('%s', async (_case, options, status) => {
    const r = await run(entry, { test_user_id: USER }, options);
    expect(r.status).toBe(status);
    if (status !== 502) expect(r.sent).toEqual([]);
    expect(r.writes).toEqual([]);
  });
});

it('письмо основателя уходит от основателя с адресом для ответа', async () => {
  const r = await run(() => import('../founder-letter/index.ts'), { test_user_id: USER });
  expect(r.sent[0].from).toBe(FOUNDER_FROM);
  expect(r.sent[0].reply_to).toBe(SUPPORT_REPLY_TO);
});

// Напоминания в billing-scheduler идут до списаний: зависшая почта остановила бы их.
it('зависший почтовый сервис обрывается по таймауту', async () => {
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 10);
    return controller.signal;
  });
  const r = await run(() => import('../founder-letter/index.ts'), { test_user_id: USER }, { resendHangs: true });
  expect(r.status).toBe(502);
}, 3000);

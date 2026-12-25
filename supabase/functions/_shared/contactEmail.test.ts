// confirm-contact-email: токен не уходит клиенту, согласие пишется только после отправки письма.
import { afterEach, expect, it, vi } from 'vitest';
import { confirmLink, contactEmailLetter } from './contactEmailLetter.ts';
import { parseAddress } from './email.ts';

const env: Record<string, string> = {
  SUPABASE_URL: 'https://project.example.test', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service', RESEND_API_KEY: 'resend',
};
const TOKEN = 'b2'.repeat(32);

async function run(body: unknown, { rpcError = null as string | null, resendStatus = 200, auth = 'Bearer user-jwt' } = {}) {
  let handler!: (req: Request) => Promise<Response>;
  const calls: { path: string; auth: string | null; body: Record<string, unknown> }[] = [];
  vi.stubGlobal('Deno', { env: { get: (n: string) => env[n] }, serve: (h: typeof handler) => { handler = h; } });
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const path = new URL(input).pathname;
    if (path === '/auth/v1/user') return Response.json({ id: 'u1', email: 'tg-1@telegram.local' });
    calls.push({ path, auth: new Headers(init?.headers).get('Authorization'), body: JSON.parse(String(init?.body)) });
    if (path === '/rest/v1/rpc/request_contact_email') {
      return rpcError ? Response.json({ code: 'P0001', message: rpcError }, { status: 400 }) : Response.json(TOKEN);
    }
    if (path === '/rest/v1/rpc/answer_letters') return new Response(null, { status: 204 });
    if (path === '/emails') return Response.json({}, { status: resendStatus });
    throw new Error('Unexpected fetch: ' + path);
  });
  vi.resetModules();
  await import('../confirm-contact-email/index.ts');
  const res = await handler(new Request('https://f.test', {
    method: 'POST', headers: auth ? { Authorization: auth } : {}, body: typeof body === 'string' ? body : JSON.stringify(body),
  }));
  return { status: res.status, text: await res.text(), calls };
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('отправляет письмо, затем пишет согласие от имени автора; токена в ответе нет', async () => {
  const r = await run({ email: ' Anna@Mail.ru ' });
  expect(r.status).toBe(200);
  expect(r.text).not.toContain(TOKEN);
  expect(r.calls.map((c) => c.path)).toEqual(['/rest/v1/rpc/request_contact_email', '/emails', '/rest/v1/rpc/answer_letters']);
  expect(r.calls[0]).toMatchObject({ auth: 'Bearer service', body: { p_user: 'u1', p_email: 'anna@mail.ru' } });
  expect(r.calls[1].body).toMatchObject({ to: ['anna@mail.ru'] });
  expect(String(r.calls[1].body.html)).toContain(confirmLink(TOKEN));
  expect(r.calls[2]).toMatchObject({ auth: 'Bearer user-jwt', body: { p_consent: true } });
});

it('письмо не ушло — согласие не пишется', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const r = await run({ email: 'anna@mail.ru' }, { resendStatus: 500 });
  expect(r.status).toBe(502);
  expect(r.calls.some((c) => c.path.endsWith('answer_letters'))).toBe(false);
});

it.each([['rate_limit', 429], ['recipient_limit', 429], ['not_needed', 409], ['invalid email', 400]])('отказ базы %s → %i, письма нет', async (rpcError, status) => {
  const r = await run({ email: 'anna@mail.ru' }, { rpcError });
  expect(r.status).toBe(status);
  expect(r.calls).toHaveLength(1);
});

it('без входа и с кривым телом до базы не доходит', async () => {
  expect((await run({ email: 'anna@mail.ru' }, { auth: '' })).status).toBe(401);
  for (const body of ['{', 'null', {}, { email: 5 }, { email: 'x<a@b.ru>' }, { email: 'tg-1@telegram.local' }]) {
    const r = await run(body);
    expect(r.status).toBe(400);
    expect(r.calls).toHaveLength(0);
  }
});

it('адрес приводится к одному виду, в письме нет ничего от пользователя', () => {
  expect(parseAddress(' A@B.ru ')).toBe('a@b.ru');
  expect(parseAddress(`${'a'.repeat(250)}@b.ru`)).toBeNull();
  const m = contactEmailLetter(confirmLink(TOKEN));
  expect(m.plaintext).toContain(`https://avtorstudio.com/confirm-email?token=${TOKEN}`);
  expect(m.plaintext).toContain('предложения по тарифам');
});

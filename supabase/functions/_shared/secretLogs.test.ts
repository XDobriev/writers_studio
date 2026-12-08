// Сообщение сетевой ошибки fetch содержит URL запроса, а в нём бывают секреты.
import { afterEach, expect, it, vi } from 'vitest';
import { fetchOpState } from './robokassa.ts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

const failingFetch = async (input: string | URL) => {
  throw new TypeError(`request failed for ${input}`);
};
const logged = () => {
  const log = vi.mocked(console.warn).mock.calls.concat(vi.mocked(console.error).mock.calls);
  expect(log.length).toBeGreaterThan(0);
  return log.map((args) => args.map(String).join(' ')).join('\n');
};

it('new-user-notify не пишет в лог токен бота', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const env: Record<string, string> = {
    NOTIFY_WEBHOOK_SECRET: 'hook', TELEGRAM_BOT_TOKEN: 'bot-token', TELEGRAM_ADMIN_CHAT_ID: '1',
  };
  let handler!: (req: Request) => Promise<Response>;
  vi.stubGlobal('Deno', {
    env: { get: (name: string) => env[name] },
    serve: (registered: typeof handler) => { handler = registered; },
  });
  vi.stubGlobal('fetch', failingFetch);

  await import('../new-user-notify/index.ts');
  const res = await handler(new Request('https://x.test', {
    method: 'POST', headers: { 'x-webhook-secret': 'hook' },
    body: JSON.stringify({ provider: 'email', created_at: '2026-12-01T00:00:00Z' }),
  }));

  expect(res.status).toBe(502);
  expect(logged()).not.toContain('bot-token');
});

it('OpStateExt не пишет в лог подпись, построенную на Password2', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', failingFetch);

  expect(await fetchOpState('merchant', '123', 'password2', 1)).toBeNull();
  expect(logged()).not.toContain('Signature=');
});

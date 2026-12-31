import { createHash, createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PD_CONSENT_REVISION } from './pdConsent';

const createUser = vi.fn(async (_attrs: Record<string, unknown>) => ({ data: { user: { id: 'u1' } }, error: null }));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    rpc: async () => ({ data: [], error: null }),
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
    auth: {
      admin: {
        createUser,
        generateLink: async () => ({ data: { properties: { hashed_token: 'hash' } }, error: null }),
      },
    },
  }),
}));

const BOT_TOKEN = 'test-bot-token';

function telegramBody() {
  const data = { id: 42, first_name: 'A', auth_date: Math.floor(Date.now() / 1000) };
  const check = Object.entries(data).map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = createHash('sha256').update(BOT_TOKEN).digest();
  return { ...data, hash: createHmac('sha256', secret).update(check).digest('hex') };
}

const CASES = [
  { name: 'telegram-auth', load: () => import('../telegram-auth/index'), body: telegramBody },
  { name: 'vk-auth', load: () => import('../vk-auth/index'), body: () => ({ access_token: 't', user_id: 7 }) },
];

describe.each(CASES)('$name: новый пользователь', ({ name, load, body }) => {
  let handler: (req: Request) => Promise<Response>;

  beforeEach(async () => {
    createUser.mockClear();
    vi.resetModules();
    vi.stubGlobal('Deno', {
      env: { get: (key: string) => (key === 'TELEGRAM_BOT_TOKEN' ? BOT_TOKEN : 'http://supabase.test') },
      serve: (fn: typeof handler) => { handler = fn; },
    });
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ user: { user_id: '7' } })));
    await load();
  });

  afterEach(() => vi.unstubAllGlobals());

  const call = (query: string) => handler(new Request(`http://x/${name}${query}`, { method: 'POST', body: JSON.stringify(body()) }));

  it('без согласия не создаётся', async () => {
    const res = await call('');
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'consent_required' });
    expect(createUser).not.toHaveBeenCalled();
  });

  it('старая форма не отмечается новой редакцией', async () => {
    const res = await call('?pd_consent=1');
    expect(res.status).toBe(200);
    expect(createUser.mock.calls[0][0].user_metadata).toMatchObject({ pd_consent_revision: '2026-12-08' });
  });

  it('неизвестная редакция не создаёт аккаунт', async () => {
    const res = await call('?pd_consent=1&pd_consent_revision=2099-01-01');
    expect(res.status).toBe(403);
    expect(createUser).not.toHaveBeenCalled();
  });

  it('с согласием создаётся с редакцией согласия', async () => {
    const res = await call(`?pd_consent=1&pd_consent_revision=${PD_CONSENT_REVISION}`);
    expect(res.status).toBe(200);
    expect(createUser.mock.calls[0][0].user_metadata).toMatchObject({ pd_consent_revision: PD_CONSENT_REVISION });
  });
});

import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

let handler: (request: Request) => Promise<Response>;
const send = vi.fn<typeof fetch>();
const authToken = 'local-service-token';

beforeAll(async () => {
  vi.stubGlobal('Deno', {
    env: { get: (key: string) => ({ SUPABASE_SERVICE_ROLE_KEY: authToken, RESEND_API_KEY: 'local-mail-token' })[key] },
    serve: (fn: typeof handler) => { handler = fn; },
  });
  await import('../payment-confirmation/index.ts');
});

beforeEach(() => {
  send.mockReset().mockResolvedValue(Response.json({ ok: true }));
  vi.stubGlobal('fetch', send);
});

afterAll(() => vi.unstubAllGlobals());

async function confirmation(amount: string, plan: 'pro_monthly' | 'lifetime') {
  const response = await handler(new Request('https://local.invalid/payment-confirmation', {
    method: 'POST',
    headers: { Authorization: `Bearer ${authToken}` },
    body: JSON.stringify({ user_email: 'reader@example.invalid', transaction_id: 'local-order', amount, plan }),
  }));
  expect(response.status).toBe(200);
  return JSON.parse(String(send.mock.calls[0][1]?.body)) as { html: string; text: string };
}

it.each([
  ['1.000000', '1 ₽'],
  ['1,000000', '1 ₽'],
  ['3490.500000', '3 490,50 ₽'],
  ['3490,500000', '3 490,50 ₽'],
])(
  'formats bank amount %s for both versions of the confirmation email',
  async (amount, expected) => {
    const mail = await confirmation(amount, 'pro_monthly');
    expect(mail.html.replace(/\s/g, ' ')).toContain(expected);
    expect(mail.text.replace(/\s/g, ' ')).toContain(expected);
    expect(mail.html + mail.text).not.toContain(amount);
  },
);

it('scopes the 14-day refund information to Pro in payment confirmation', async () => {
  const mail = await confirmation('1.000000', 'lifetime');
  expect(mail.html).not.toContain('14 дней');
  expect(mail.text).not.toContain('14 дней');
});

import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it.each(['pro_annual', 'lifetime'])('creates the right %s checkout following a declined renewal', async (plan) => {
  const expiry = '2000-01-01T00:00:00.000Z';
  const userId = 'a1000000-0000-4000-8000-000000000001';
  const env: Record<string, string> = {
    SUPABASE_URL: 'https://project.example.test',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    ROBOKASSA_MERCHANT_LOGIN: 'test-merchant',
    ROBOKASSA_PASSWORD1: 'test-password',
    ROBOKASSA_RECURRING_ENABLED: 'true',
  };
  let handler!: (req: Request) => Promise<Response>;
  vi.stubGlobal('Deno', {
    env: { get: (name: string) => env[name] },
    serve: (registered: typeof handler) => { handler = registered; },
  });

  let storedPayment: Record<string, unknown> | undefined;
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const path = new URL(input).pathname;
    switch (path) {
      case '/auth/v1/user':
        return Response.json({ id: userId, email: 'author@example.test' });
      case '/rest/v1/feature_flags':
        return Response.json([{ enabled: true }]);
      case '/rest/v1/profiles':
        return Response.json({
          plan: 'pro', plan_expires_at: expiry, recurring_inv_id: 'old-mandate', grandfathered: false,
          cancel_at_period_end: false, annual_renewal_at: expiry, renewal_pending: false,
        });
      case '/rest/v1/rpc/can_recover_declined_annual_renewal':
        return Response.json(true);
      case '/rest/v1/app_settings':
        return Response.json({ value: '1' });
      case '/rest/v1/recurring_consents':
        return new Response(null, { status: 201 });
      case '/rest/v1/payments':
        storedPayment = JSON.parse(String(init?.body));
        return new Response(null, { status: 201 });
      default:
        throw new Error('Unexpected fetch: ' + path);
    }
  });

  await import('../create-payment-url/index.ts');
  const response = await handler(new Request(env.SUPABASE_URL + '/functions/v1/create-payment-url', {
    method: 'POST', headers: { Authorization: 'Bearer test-token' },
    body: JSON.stringify({ plan, consent: true }),
  }));

  expect(response.status).toBe(200);
  const { url } = await response.json();
  const invoice = new URL(url);
  expect(invoice.origin).toBe('https://auth.robokassa.ru');
  expect(invoice.searchParams.get('Recurring')).toBe(plan === 'pro_annual' ? 'true' : null);
  expect(storedPayment).toMatchObject({
    inv_id: invoice.searchParams.get('InvId'), source: 'checkout', plan,
    for_expiry: plan === 'pro_annual' ? expiry : null, recurring: plan === 'pro_annual',
  });
});

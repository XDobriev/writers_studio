// Два решения billing-scheduler, за которыми стоят деньги и письма клиентам:
// считать ли списание созданным и сообщать ли об отказе банка.
import { afterEach, describe, expect, it, vi } from 'vitest';

const { fetchOpState, sendEmail } = vi.hoisted(() => ({ fetchOpState: vi.fn(), sendEmail: vi.fn() }));
vi.mock('./robokassa.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./robokassa.ts')>()),
  fetchOpState,
}));
vi.mock('./email.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./email.ts')>()),
  sendEmail,
}));

const env: Record<string, string> = {
  SUPABASE_URL: 'https://project.example.test',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  SCHEDULER_SECRET: 'scheduler-secret',
  ROBOKASSA_MERCHANT_LOGIN: 'test-merchant',
  ROBOKASSA_PASSWORD1: 'test-password',
  ROBOKASSA_PASSWORD2: 'test-password2',
};

const due = {
  user_id: 'u1', email: 'author@example.test', billing_email: null, plan_expires_at: '2026-12-10T00:00:00Z',
  recurring_inv_id: '100', grandfathered: false, plan_interval: 'monthly', pending_inv_id: null, renewal_amount: null,
};

interface Scenario {
  enabled?: boolean;
  /** Ответ Робокассы на повторное списание. */
  recurring?: Response;
  /** Незавершённый платёж на сверку. */
  pending?: { can_retry: boolean };
}

async function runScheduler({ enabled = true, recurring, pending }: Scenario) {
  const rpc: string[] = [];
  const audit: string[] = [];
  let handler!: (req: Request) => Promise<Response>;
  vi.stubGlobal('Deno', {
    env: { get: (name: string) => env[name] },
    serve: (registered: typeof handler) => { handler = registered; },
  });
  let pages = 0;
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);
    if (url.hostname !== 'project.example.test') {
      if (!recurring) throw new Error('Неожиданное списание');
      return recurring;
    }
    const path = url.pathname.replace('/rest/v1/', '');
    if (path.startsWith('rpc/')) rpc.push(path.slice(4));
    switch (path) {
      case 'feature_flags': return Response.json([{ enabled }]);
      case 'admin_audit_log':
        audit.push(JSON.parse(String(init?.body)).action);
        return new Response(null, { status: 201 });
      case 'payments': return new Response(null, { status: 201 });
      case 'rpc/claim_recurring_reconciliation_page':
        pages++;
        return Response.json(pending && pages === 1 ? [{ ...due, inv_id: '101', plan: 'pro', amount: 399, ...pending }] : []);
      case 'rpc/get_billing_due': return Response.json(recurring ? [due] : []);
      case 'rpc/claim_billing_attempt': return Response.json(1);
      case 'rpc/claim_billing_failure_notice': return Response.json(true);
      default: return Response.json([]);
    }
  });

  await import('../billing-scheduler/index.ts');
  const response = await handler(new Request(`${env.SUPABASE_URL}/functions/v1/billing-scheduler`, {
    method: 'POST', headers: { Authorization: 'Bearer scheduler-secret' },
  }));
  return { counts: await response.json(), rpc, audit };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
  fetchOpState.mockReset();
  sendEmail.mockReset();
});

describe('ответ Робокассы на повторное списание', () => {
  it('OK — списание создано', async () => {
    const { counts, audit } = await runScheduler({ recurring: new Response('OK101') });

    expect(counts).toMatchObject({ charged: 1, failed: 0 });
    expect(audit).toEqual(['recurring_charge_initiated']);
  });

  it.each([
    ['HTTP 200 с текстом ошибки', new Response('ERROR: bad signature')],
    ['HTTP 500, даже если в теле OK', new Response('OK101', { status: 500 })],
  ])('%s — не списание', async (_name, recurring) => {
    const { counts, audit } = await runScheduler({ recurring });

    expect(counts).toMatchObject({ charged: 0, failed: 1 });
    expect(audit).toEqual(['recurring_charge_failed']);
  });
});

describe('письмо «не удалось продлить» после отказа банка', () => {
  const declined = () => {
    fetchOpState.mockResolvedValue({ resultCode: 0, stateCode: 10 });
    sendEmail.mockResolvedValue({ ok: true });
  };

  it('уходит, когда биллинг включён и повтор разрешён', async () => {
    declined();
    const { counts } = await runScheduler({ pending: { can_retry: true } });

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(counts.failure_notices).toBe(1);
  });

  it.each([
    ['биллинг выключен флагом', { enabled: false, pending: { can_retry: true } }],
    ['повтор не разрешён', { pending: { can_retry: false } }],
  ])('не уходит: %s', async (_name, scenario) => {
    declined();
    const { rpc } = await runScheduler(scenario);

    expect(sendEmail).not.toHaveBeenCalled();
    expect(rpc).toContain('mark_recurring_retry_safe');
  });
});

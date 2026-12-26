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
  /** Ответ Робокассы на повторное списание; Error — запрос оборвался (таймаут, сеть). */
  recurring?: Response | Error;
  /** Незавершённый платёж на сверку. */
  pending?: { can_retry: boolean };
  /** Строки get_renewal_reminders_due. */
  reminders?: Array<Record<string, unknown>>;
}

async function runScheduler({ enabled = true, recurring, pending, reminders = [] }: Scenario) {
  const rpc: string[] = [];
  const audit: string[] = [];
  const payloads: Array<Record<string, unknown>> = [];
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
      if (recurring instanceof Error) throw recurring;
      return recurring;
    }
    const path = url.pathname.replace('/rest/v1/', '');
    if (path.startsWith('rpc/')) rpc.push(path.slice(4));
    switch (path) {
      case 'feature_flags': return Response.json([{ enabled }]);
      case 'admin_audit_log': {
        const body = JSON.parse(String(init?.body));
        audit.push(body.action);
        payloads.push(body.payload);
        return new Response(null, { status: 201 });
      }
      case 'payments': return new Response(null, { status: 201 });
      case 'rpc/claim_recurring_reconciliation_page':
        pages++;
        return Response.json(pending && pages === 1 ? [{ ...due, inv_id: '101', plan: 'pro', amount: 399, ...pending }] : []);
      case 'rpc/get_billing_due': return Response.json(recurring ? [due] : []);
      case 'rpc/claim_billing_attempt': return Response.json(1);
      case 'rpc/claim_billing_failure_notice': return Response.json(true);
      case 'rpc/get_renewal_reminders_due': return Response.json(reminders);
      case 'rpc/claim_renewal_reminder': return Response.json(true);
      default: return Response.json([]);
    }
  });

  await import('../billing-scheduler/index.ts');
  const response = await handler(new Request(`${env.SUPABASE_URL}/functions/v1/billing-scheduler`, {
    method: 'POST', headers: { Authorization: 'Bearer scheduler-secret' },
  }));
  return { counts: await response.json(), rpc, audit, payloads };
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

    expect(counts).toMatchObject({ charged: 1, failed: 0, unknown: 0 });
    expect(audit).toEqual(['recurring_charge_initiated']);
  });

  it.each([
    ['HTTP 200 с текстом ошибки', new Response('ERROR: bad signature')],
    ['HTTP 500, даже если в теле OK', new Response('OK101', { status: 500 })],
  ])('%s — не списание', async (_name, recurring) => {
    const { counts, audit } = await runScheduler({ recurring });

    expect(counts).toMatchObject({ charged: 0, failed: 1, unknown: 0 });
    expect(audit).toEqual(['recurring_charge_failed']);
  });

  it.each([
    ['таймаут запроса', Object.assign(new Error('timeout'), { name: 'TimeoutError' })],
    ['обрыв сети', new TypeError('fetch failed')],
    ['обрыв тела ответа', new Response(new ReadableStream({ start: (c) => c.error(new Error('body reset')) }))],
  ])('%s — исход неизвестен, а не сбой списания', async (_name, recurring) => {
    const { counts, audit, payloads } = await runScheduler({ recurring });

    expect(counts).toMatchObject({ charged: 0, failed: 0, unknown: 1 });
    expect(audit).toEqual(['recurring_charge_unknown']);
    expect(payloads[0]).toMatchObject({ attempt: 1 });
    expect(typeof payloads[0].inv_id).toBe('string');
    expect(typeof payloads[0].error).toBe('string');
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

describe('напоминание перед списанием', () => {
  const row = {
    user_id: 'u1', email: 'author@example.test', billing_email: null, plan_expires_at: '2027-03-20T09:00:00Z',
    plan_interval: 'monthly', grandfathered: false, renewal_amount: null,
  };

  it.each([
    [true, 'Пауза подписки Pro заканчивается 20.03.2027', 'заканчивается пауза'],
    [false, 'Подписка Pro продлится 20.03.2027', 'продлится автоматически'],
  ])('конец паузы: %s', async (resumes, subject, text) => {
    sendEmail.mockResolvedValue({ ok: true });
    const { counts } = await runScheduler({ reminders: [{ ...row, resumes }] });

    expect(counts.reminders_sent).toBe(1);
    const mail = sendEmail.mock.calls[0][0] as { subject: string; plaintext: string };
    expect(mail.subject).toBe(subject);
    expect(mail.plaintext).toContain(text);
    expect(mail.plaintext.replace(/\s/g, ' ')).toContain('спишем 399 ₽');
  });
});

describe('ограничение запуска и добор остатка (T-21)', () => {
  interface SimUser {
    user_id: string;
    plan_expires_at: string;
    last_billed_expiry: string | null;
    billing_attempts: number;
    pending_inv_id: string | null;
  }

  function makeUsers(count: number, pendingCount = 0): SimUser[] {
    const users: SimUser[] = [];
    for (let i = 0; i < count; i++) {
      const isPending = i < pendingCount;
      users.push({
        user_id: `u${i + 1}`,
        plan_expires_at: '2026-12-10T00:00:00Z',
        last_billed_expiry: null,
        billing_attempts: isPending ? 1 : 0,
        pending_inv_id: isPending ? `pend-${i + 1}` : null,
      });
    }
    return users;
  }

  function createStatefulEnv(
    users: SimUser[],
    options: {
      onRobokassa?: (userId: string, invId: string) => Response | Promise<Response>;
      onReconcilePage?: () => void;
      failClaimFor?: Set<string>;
      failPaymentsInsertFor?: Set<string>;
      nullClaimFor?: Set<string>;
    } = {},
  ) {
    const chargedUserIds: string[] = [];
    const audit: Array<{ action: string; user_id: string }> = [];

    const runOnce = async () => {
      let handler!: (req: Request) => Promise<Response>;
      vi.stubGlobal('Deno', {
        env: { get: (name: string) => env[name] },
        serve: (registered: typeof handler) => { handler = registered; },
      });

      vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
        const url = new URL(input);
        if (url.hostname !== 'project.example.test') {
          const params = new URLSearchParams(String(init?.body ?? ''));
          const userId = params.get('Shp_user_id') ?? '';
          const invId = params.get('InvId') ?? '';
          chargedUserIds.push(userId);
          if (options.onRobokassa) return await options.onRobokassa(userId, invId);
          return new Response(`OK${invId}`);
        }
        const path = url.pathname.replace('/rest/v1/', '');
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        switch (path) {
          case 'feature_flags':
            return Response.json([{ enabled: true }]);
          case 'admin_audit_log':
            audit.push({ action: body.action, user_id: body.target_user_id });
            return new Response(null, { status: 201 });
          case 'payments': {
            if (options.failPaymentsInsertFor?.has(body.user_id)) {
              return Response.json({ message: 'insert failed' }, { status: 500 });
            }
            const u = users.find((x) => x.user_id === body.user_id);
            if (u) u.pending_inv_id = body.inv_id;
            return new Response(null, { status: 201 });
          }
          case 'rpc/claim_recurring_reconciliation_page':
            options.onReconcilePage?.();
            return Response.json([]);
          case 'rpc/get_billing_due':
            // Зеркалит SQL get_billing_due в пределах 20 часов после claim:
            // строки, где last_billed_expiry = plan_expires_at и last_billed_at < 20ч назад, не возвращаются.
            return Response.json(
              users
                .filter((u) => u.last_billed_expiry !== u.plan_expires_at)
                .map((u) => ({
                  ...due,
                  user_id: u.user_id,
                  plan_expires_at: u.plan_expires_at,
                  pending_inv_id: u.pending_inv_id,
                })),
            );
          case 'rpc/claim_billing_attempt': {
            if (options.failClaimFor?.has(body.p_user_id)) {
              return Response.json({ message: 'claim error' }, { status: 500 });
            }
            if (options.nullClaimFor?.has(body.p_user_id)) {
              return Response.json(null);
            }
            const u = users.find((x) => x.user_id === body.p_user_id);
            if (!u || u.last_billed_expiry === u.plan_expires_at) {
              return Response.json(null);
            }
            u.last_billed_expiry = u.plan_expires_at;
            u.billing_attempts += 1;
            return Response.json(u.billing_attempts);
          }
          default:
            return Response.json([]);
        }
      });

      vi.resetModules();
      await import('../billing-scheduler/index.ts');
      const response = await handler(new Request(`${env.SUPABASE_URL}/functions/v1/billing-scheduler`, {
        method: 'POST', headers: { Authorization: 'Bearer scheduler-secret' },
      }));
      return await response.json();
    };

    return { runOnce, chargedUserIds, audit };
  }

  it('ограничивает число списаний за запуск (20) и добирает остаток следующим запуском без дублей', async () => {
    const users = makeUsers(25);
    const sim = createStatefulEnv(users);

    const run1 = await sim.runOnce();
    expect(run1).toMatchObject({ due: 25, charged: 20, deferred: 5, skipped: 0, failed: 0 });

    const run2 = await sim.runOnce();
    expect(run2).toMatchObject({ due: 5, charged: 5, deferred: 0, skipped: 0, failed: 0 });

    expect(sim.chargedUserIds).toHaveLength(25);
    expect(new Set(sim.chargedUserIds).size).toBe(25);
  });

  it('ограничивает запуск по времени (60 с) и добирает остаток следующим запуском без дублей', async () => {
    const users = makeUsers(5);
    let nowMs = 1_700_000_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => nowMs);

    const sim = createStatefulEnv(users, {
      onRobokassa: (_userId, invId) => {
        nowMs += 25_000;
        return new Response(`OK${invId}`);
      },
    });

    const run1 = await sim.runOnce();
    expect(run1).toMatchObject({ due: 5, charged: 3, deferred: 2, skipped: 0, failed: 0 });

    const run2 = await sim.runOnce();
    expect(run2).toMatchObject({ due: 2, charged: 2, deferred: 0, skipped: 0, failed: 0 });

    expect(sim.chargedUserIds).toHaveLength(5);
    expect(new Set(sim.chargedUserIds).size).toBe(5);
  });

  it('при сетевом обрыве посреди запуска нет ни двойного списания, ни потери остатка', async () => {
    const users = makeUsers(5);
    let nowMs = 1_700_000_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => nowMs);

    const sim = createStatefulEnv(users, {
      onRobokassa: (userId, invId) => {
        if (userId === 'u2') {
          nowMs += 70_000; // Обрыв + исчерпание бюджета времени: 3..5 должны уйти на следующий запуск
          throw new Error('network reset');
        }
        return new Response(`OK${invId}`);
      },
    });

    const run1 = await sim.runOnce();
    expect(run1).toMatchObject({ due: 5, charged: 1, failed: 0, unknown: 1, deferred: 3, skipped: 0 });

    const run2 = await sim.runOnce();
    // u1 и u2 уже claimed (не в get_billing_due в ближайшие 20 ч), u3..u5 списываются.
    expect(run2).toMatchObject({ due: 3, skipped: 0, charged: 3, deferred: 0, failed: 0 });

    // Даже если прошло > 20 ч и u2 снова попал в get_billing_due (симулируем сброс окна),
    // наличие pending_inv_id от оборвавшейся попытки не даёт списать его повторно.
    users[1].last_billed_expiry = null;
    const run3 = await sim.runOnce();
    expect(run3).toMatchObject({ due: 1, skipped: 1, charged: 0, deferred: 0, failed: 0 });

    // u2 не вызывался повторно, u1 не вызывался повторно, u3..u5 вызваны по 1 разу.
    expect(sim.chargedUserIds).toEqual(['u1', 'u2', 'u3', 'u4', 'u5']);
  });

  it('pending_inv_id в начале очереди не вытесняет остальных и не вызывает вечного пропуска', async () => {
    const users = makeUsers(28, 25);
    const sim = createStatefulEnv(users);

    const run1 = await sim.runOnce();
    expect(run1).toMatchObject({ due: 28, skipped: 25, charged: 3, deferred: 0, failed: 0 });
    expect(sim.chargedUserIds).toEqual(['u26', 'u27', 'u28']);
  });

  it('ошибка claim_billing_attempt на одном подписчике не блокирует списание остальных', async () => {
    const users = makeUsers(3);
    const sim = createStatefulEnv(users, { failClaimFor: new Set(['u1']) });

    const run1 = await sim.runOnce();
    expect(run1).toMatchObject({ due: 3, failed: 1, charged: 2, deferred: 0, skipped: 0 });
    expect(sim.chargedUserIds).toEqual(['u2', 'u3']);
  });

  it('учитывает общий wall-clock бюджет с начала запуска (115 с) после долгой сверки', async () => {
    const users = makeUsers(4);
    let nowMs = 1_700_000_000_000;
    let reconcileDelay = 100_000;
    vi.spyOn(Date, 'now').mockImplementation(() => nowMs);

    const sim = createStatefulEnv(users, {
      onReconcilePage: () => {
        nowMs += reconcileDelay; // На 1-м запуске сверка заняла 100 с до начала списаний
        reconcileDelay = 0;
      },
      onRobokassa: (_userId, invId) => {
        nowMs += 20_000; // После 1-го списания total = 120 с >= 115 с, хотя charge-бюджет только 20 с
        return new Response(`OK${invId}`);
      },
    });

    const run1 = await sim.runOnce();
    expect(run1).toMatchObject({ due: 4, charged: 1, deferred: 3, skipped: 0, failed: 0 });

    nowMs += 60_000;
    const run2 = await sim.runOnce();
    expect(run2).toMatchObject({ due: 3, charged: 3, deferred: 0, skipped: 0, failed: 0 });
    expect(new Set(sim.chargedUserIds).size).toBe(4);
  });

  it('claim_billing_attempt === null (конкурентный захват) не расходует лимит MAX_CHARGES_PER_RUN', async () => {
    const users = makeUsers(22);
    const sim = createStatefulEnv(users, { nullClaimFor: new Set(['u1', 'u2']) });

    const run1 = await sim.runOnce();
    expect(run1).toMatchObject({ due: 22, skipped: 2, charged: 20, deferred: 0, failed: 0 });
  });

  it('ошибка payments.insert фиксируется в audit и не блокирует следующих подписчиков', async () => {
    const users = makeUsers(3);
    const sim = createStatefulEnv(users, { failPaymentsInsertFor: new Set(['u1']) });

    const run1 = await sim.runOnce();
    expect(run1).toMatchObject({ due: 3, failed: 1, charged: 2, deferred: 0, skipped: 0 });
    expect(sim.chargedUserIds).toEqual(['u2', 'u3']);
    expect(sim.audit[0]).toEqual({ action: 'recurring_charge_failed', user_id: 'u1' });
  });

  it('неизвестный исход одного подписчика не блокирует остальных и оставляет строку payments', async () => {
    const users = makeUsers(3);
    const sim = createStatefulEnv(users, {
      onRobokassa: (userId, invId) => {
        if (userId === 'u1') throw new Error('timeout');
        return new Response(`OK${invId}`);
      },
    });

    const run1 = await sim.runOnce();
    expect(run1).toMatchObject({ due: 3, charged: 2, unknown: 1, failed: 0 });
    expect(sim.chargedUserIds).toEqual(['u1', 'u2', 'u3']);
    expect(sim.audit[0]).toEqual({ action: 'recurring_charge_unknown', user_id: 'u1' });
    expect(users[0].pending_inv_id).not.toBeNull();
  });
});

// Деньги получены, а тариф не включён: владелец узнаёт об этом сам, а не из жалобы.
import { createClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchOpState, notifyOwner } = vi.hoisted(() => ({ fetchOpState: vi.fn(), notifyOwner: vi.fn() }));
vi.mock('./robokassa.ts', () => ({ fetchOpState }));
vi.mock('./telegram.ts', () => ({ notifyOwner }));

import { alertUnactivatedCheckouts } from './unactivatedCheckouts.ts';

const NOW = new Date('2026-12-26T09:00:00Z');
const invoice = { id: 'p1', inv_id: '123', user_id: 'u1', plan: 'lifetime', amount: 3990 };
const PAID = { resultCode: 0, stateCode: 100, opKey: 'op' };

interface Db {
  invoices?: object[] | Response;
  /** Счёт при повторном чтении уже подтверждён. */
  confirmedMeanwhile?: boolean;
  alerted?: boolean;
  now?: Date;
}

/** Настоящий клиент Supabase, подменён только fetch. */
async function run({ invoices = [invoice], confirmedMeanwhile = false, alerted = false, now = NOW }: Db = {}) {
  const queries: URL[] = [];
  const audit: Array<Record<string, unknown>> = [];
  const db = createClient('https://project.example.test', 'service-key', {
    auth: { persistSession: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        if (init?.method === 'POST') {
          audit.push(JSON.parse(String(init.body)));
          return new Response(null, { status: 201 });
        }
        if (url.pathname.endsWith('/admin_audit_log')) return Response.json(alerted ? [{ id: 'a1' }] : []);
        if (url.searchParams.has('id')) return Response.json(confirmedMeanwhile ? [] : [{ id: 'p1' }]);
        queries.push(url);
        return invoices instanceof Response ? invoices : Response.json(invoices);
      },
    },
  });
  await alertUnactivatedCheckouts(db as never, 'shop', 'pw2', now);
  return { audit, queries };
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  fetchOpState.mockResolvedValue(PAID);
  notifyOwner.mockResolvedValue(true);
});
afterEach(() => {
  vi.restoreAllMocks();
  fetchOpState.mockReset();
  notifyOwner.mockReset();
});

describe('оплата с сайта без включённого тарифа', () => {
  it('владелец получает сообщение со счётом, тарифом и суммой, а журнал — запись', async () => {
    const { audit } = await run();
    expect(fetchOpState).toHaveBeenCalledWith('shop', '123', 'pw2');
    expect(notifyOwner).toHaveBeenCalledTimes(1);
    const text = notifyOwner.mock.calls[0][0].replace(/\s/g, ' ');
    expect(text).toContain('счёт 123');
    expect(text).toContain('Lifetime');
    expect(text).toContain('3 990 ₽');
    expect(audit).toEqual([expect.objectContaining({
      action: 'checkout_paid_not_activated', target_user_id: 'u1',
      payload: { inv_id: '123', amount: 3990, plan: 'lifetime' },
    })]);
  });

  it('берёт только неподтверждённые счета с сайта: не свежее 10 минут и не старше 90 дней', async () => {
    const { queries: [query] } = await run();
    expect(query.searchParams.get('source')).toBe('eq.checkout');
    expect(query.searchParams.get('confirmed_at')).toBe('is.null');
    expect(query.searchParams.getAll('paid_at')).toEqual([
      'gt.2026-09-27T09:00:00.000Z', 'lt.2026-12-26T08:50:00.000Z',
    ]);
  });

  it.each([
    ['не оплачен', { resultCode: 0, stateCode: 5, opKey: null }],
    ['отменён', { resultCode: 0, stateCode: 10, opKey: null }],
    ['возвращён', { resultCode: 0, stateCode: 60, opKey: 'op' }],
    ['не найден', { resultCode: 3, stateCode: null, opKey: null }],
    ['неизвестен: Робокасса не ответила', null],
  ])('счёт %s — молчим', async (_name, state) => {
    fetchOpState.mockResolvedValue(state);
    expect((await run()).audit).toEqual([]);
    expect(notifyOwner).not.toHaveBeenCalled();
  });

  it('тариф включился, пока спрашивали Робокассу, — молчим', async () => {
    expect((await run({ confirmedMeanwhile: true })).audit).toEqual([]);
    expect(notifyOwner).not.toHaveBeenCalled();
  });

  it('об одном счёте сообщает один раз', async () => {
    expect((await run({ alerted: true })).audit).toEqual([]);
    expect(notifyOwner).not.toHaveBeenCalled();
  });

  it('Telegram не принял сообщение — отметки нет, следующий запуск повторит', async () => {
    notifyOwner.mockResolvedValue(false);
    expect((await run()).audit).toEqual([]);
  });

  it('база не ответила — планировщик не падает', async () => {
    await expect(run({ invoices: Response.json({ message: 'boom' }, { status: 500 }) })).resolves.toBeTruthy();
    expect(notifyOwner).not.toHaveBeenCalled();
  });

  it('старый счёт не теряется за новыми: за несколько запусков проверены все, за раз не больше 40', async () => {
    const invoices = Array.from({ length: 95 }, (_, i) => ({ ...invoice, id: `p${i}`, inv_id: String(i) }));
    fetchOpState.mockResolvedValue(null);
    const seen = new Set<string>();
    for (let n = 0; n < 4; n++) {
      fetchOpState.mockClear();
      await run({ invoices, now: new Date(NOW.getTime() + n * 15 * 60_000) });
      expect(fetchOpState.mock.calls.length).toBeLessThanOrEqual(40);
      expect(fetchOpState).toHaveBeenCalledWith('shop', '0', 'pw2');
      fetchOpState.mock.calls.forEach(([, invId]) => seen.add(invId));
    }
    expect(seen.size).toBe(95);
  });

  it('сбой на одном счёте не мешает сообщить о другом', async () => {
    fetchOpState.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(PAID);
    await run({ invoices: [{ ...invoice, inv_id: '122' }, invoice] });
    expect(notifyOwner).toHaveBeenCalledTimes(1);
  });
});

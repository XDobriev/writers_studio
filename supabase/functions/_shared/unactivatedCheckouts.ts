import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { SYSTEM_ADMIN_ID } from './http.ts';
import { DESCRIPTIONS, formatRubles, type PaidPlan } from './pricing.ts';
import { fetchOpState } from './robokassa.ts';
import { notifyOwner } from './telegram.ts';

const ACTION = 'checkout_paid_not_activated';
const MINUTE = 60_000;
/** Робокасса повторяет ResultURL около 4 минут: раньше счёт ещё может подтвердиться сам. */
const SETTLE_MS = 10 * MINUTE;
const LOOKBACK_MS = 90 * 24 * 60 * MINUTE;
/** За запуск: самые новые счета и столько же из остальных по кругу, иначе до старой ссылки очередь не дойдёт. */
const BATCH = 20;
/** Шаг pg_cron: номер запуска выбирает следующую порцию. */
const RUN_EVERY = 15 * MINUTE;

function invoicesForRun(all: Invoice[], now: Date): Invoice[] {
  const rest = all.slice(BATCH);
  const pages = Math.max(1, Math.ceil(rest.length / BATCH));
  const page = Math.floor(now.getTime() / RUN_EVERY) % pages;
  return [...all.slice(0, BATCH), ...rest.slice(page * BATCH, (page + 1) * BATCH)];
}

type Invoice = { id: string; inv_id: string; user_id: string | null; plan: PaidPlan; amount: number };

/**
 * Оплата с сайта, за которую деньги получены, а тариф не включён (ResultURL не дошёл или отклонён):
 * сообщение владельцу, один раз на счёт. Тариф не включает — решает владелец.
 * Дочерние списания сверяет сам billing-scheduler. Не бросает: списания важнее этой проверки.
 */
export async function alertUnactivatedCheckouts(
  db: SupabaseClient, merchantLogin: string, password2: string, now = new Date(),
): Promise<void> {
  const { data, error } = await db.from('payments').select('id, inv_id, user_id, plan, amount')
    .eq('source', 'checkout').is('confirmed_at', null)
    .gt('paid_at', new Date(now.getTime() - LOOKBACK_MS).toISOString())
    .lt('paid_at', new Date(now.getTime() - SETTLE_MS).toISOString())
    .order('paid_at', { ascending: false });
  if (error) {
    console.error('[checkout-check] query failed:', error.message);
    return;
  }

  const check = async (invoice: Invoice) => {
    const state = await fetchOpState(merchantLogin, invoice.inv_id, password2);
    if (state?.resultCode !== 0 || state.stateCode !== 100) return;

    const [pending, alerted] = await Promise.all([
      // По старой ссылке могли заплатить только что: ResultURL пришёл, пока мы спрашивали статус.
      db.from('payments').select('id').eq('id', invoice.id).is('confirmed_at', null),
      db.from('admin_audit_log').select('id').eq('action', ACTION).eq('payload->>inv_id', invoice.inv_id).limit(1),
    ]);
    if (pending.error || alerted.error) throw new Error((pending.error ?? alerted.error)?.message);
    if (!pending.data?.length || alerted.data?.length) return;

    const sent = await notifyOwner(
      `Деньги получены, а тариф не включён: счёт ${invoice.inv_id}, ${DESCRIPTIONS[invoice.plan] ?? invoice.plan}, `
      + `${formatRubles(Number(invoice.amount))}. Проверьте оплату в кабинете Робокассы: включите тариф вручную или верните деньги.`,
    );
    if (!sent) return;
    const { error: auditError } = await db.from('admin_audit_log').insert({
      admin_id: SYSTEM_ADMIN_ID, admin_email: 'system', action: ACTION, target_user_id: invoice.user_id,
      payload: { inv_id: invoice.inv_id, amount: invoice.amount, plan: invoice.plan },
    });
    if (auditError) console.error('[checkout-check] audit failed:', auditError.message);
  };

  const results = await Promise.allSettled(invoicesForRun((data ?? []) as Invoice[], now).map(check));
  for (const result of results) {
    if (result.status === 'rejected') {
      console.error('[checkout-check] failed:', result.reason instanceof Error ? result.reason.message : 'unknown');
    }
  }
}

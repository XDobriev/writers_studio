import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { contactEmail, isDeliverableEmail } from './email.ts';
import { SYSTEM_ADMIN_ID, runInBackground } from './http.ts';
import { fetchOpKey, parseAmount } from './robokassa.ts';
import { createRefund, pollRefundState } from './refund.ts';
import { refundDuplicatePayment } from './duplicateRefund.ts';
import { notifyOwner } from './telegram.ts';
import { formatRubles } from './pricing.ts';

type VerifiedPayment = {
  invId: string;
  userId: string;
  plan: 'pro' | 'pro_annual' | 'lifetime';
  outSum: string;
  payerEmail?: string;
  knownOpKey?: string | null;
};

type Activation = {
  status: 'duplicate' | 'duplicate_period' | 'activated' | 'lifetime_kept';
  plan_expires_at?: string | null;
  oversold?: boolean;
  reason?: string;
};

type PaymentServices = {
  supabaseUrl: string;
  serviceKey: string;
  merchantLogin?: string;
  password2: string;
};

// Call only after authenticating the provider's confirmation for this invoice.
export async function activateRobokassaPayment(
  db: SupabaseClient,
  { invId, userId: shpUserId, plan: shpPlan, outSum, payerEmail = '', knownOpKey }: VerifiedPayment,
  { supabaseUrl, serviceKey, merchantLogin, password2 }: PaymentServices,
): Promise<Activation['status']> {
  const grandfatheringEndsAt = Deno.env.get('GRANDFATHERING_ENDS_AT');
  const inWindow = grandfatheringEndsAt ? new Date() < new Date(grandfatheringEndsAt) : false;

  const paidAmount = parseAmount(outSum);
  if (!Number.isFinite(paidAmount) || paidAmount <= 0) throw new Error('Invalid payment amount');

  const { data: result, error: activateErr } = await db.rpc('activate_payment', {
    p_inv_id: invId,
    p_user_id: shpUserId,
    p_plan: shpPlan,
    p_amount: paidAmount,
    p_grandfather: inWindow,
  });
  if (activateErr || !result?.status) throw new Error(activateErr?.message ?? 'Missing activation result');
  const activation = result as Activation;
  if (activation.status === 'duplicate') {
    console.log(`[robokassa-payment] duplicate delivery invId=${invId}, acking without mutation`);
    return activation.status;
  }
  // Оба случая разбираются вручную: без сообщения о них узнали бы только из жалобы.
  // В фоне: Telegram не должен задерживать ответ Робокассе.
  if (activation.oversold) {
    console.error(`[robokassa-payment] lifetime oversold invId=${invId}`);
    runInBackground(notifyOwner(`Lifetime продан сверх лимита: счёт ${invId}, ${formatRubles(paidAmount)}. Доступ выдан.`));
  }
  if (activation.status === 'lifetime_kept') {
    console.error(`[robokassa-payment] ${shpPlan} payment on lifetime account invId=${invId} — needs manual refund`);
    const what = shpPlan === 'lifetime' ? 'Повторная оплата Lifetime' : 'Оплата Pro на аккаунте с Lifetime';
    runInBackground(notifyOwner(`${what}: счёт ${invId}, ${formatRubles(paidAmount)}. Нужен возврат вручную.`));
  }

  // Best-effort: адрес плательщика для наших писем. Только после подписи и захвата счёта
  // (повторная доставка ушла выше), чтобы чужой запрос не переписал адрес.
  if (isDeliverableEmail(payerEmail)) {
    const { error } = await db.from('profiles').update({ billing_email: payerEmail }).eq('user_id', shpUserId);
    if (error) console.error('[robokassa-payment] billing_email update failed:', error.message);
  }

  // OpKey (нужен для возврата) — best-effort pull через OpStateExt.
  const opKey = knownOpKey === undefined && merchantLogin
    ? await fetchOpKey(merchantLogin, invId, password2) : knownOpKey ?? null;
  if (opKey) {
    const { error } = await db.from('payments').update({ op_key: opKey }).eq('inv_id', invId);
    if (error) console.error('[robokassa-payment] op_key update failed:', error.message);
  } else if (merchantLogin) {
    console.warn(`[robokassa-payment] OpKey not retrieved for invId=${invId} (process-refund will retry)`);
  }

  if (activation.status === 'duplicate_period') {
    console.error(`[robokassa-payment] duplicate payment invId=${invId} reason=${activation.reason}, refunding`);
    const audit = async (action: string, payload: Record<string, unknown>) => {
      const { error } = await db.from('admin_audit_log').insert({
        admin_id: SYSTEM_ADMIN_ID, admin_email: 'system', action, target_user_id: shpUserId, payload,
      });
      if (error) console.error(`[robokassa-payment] audit ${action} failed:`, error.message);
    };
    runInBackground(refundDuplicatePayment(
      { invId, userId: shpUserId, amount: outSum, reason: activation.reason ?? 'unknown', opKey },
      {
        password3: Deno.env.get('ROBOKASSA_PASSWORD3')?.trim() || null,
        claim: async () => {
          const { data, error } = await db.from('payments')
            .update({ refunded_at: new Date().toISOString() })
            .eq('inv_id', invId).is('refunded_at', null).select('id');
          if (error) console.error('[robokassa-payment] duplicate refund claim failed:', error.message);
          return Boolean(data?.length);
        },
        release: async () => {
          const { error } = await db.from('payments').update({ refunded_at: null }).eq('inv_id', invId);
          if (error) console.error('[robokassa-payment] duplicate refund claim rollback failed:', error.message);
        },
        saveRequestId: async (requestId) => {
          const { error } = await db.from('payments').update({ refund_request_id: requestId }).eq('inv_id', invId);
          if (error) console.error('[robokassa-payment] refund_request_id save failed:', error.message);
        },
        audit,
        notify: notifyOwner,
        createRefund,
        pollState: pollRefundState,
      },
    ).then(
      (outcome) => console.log(`[robokassa-payment] duplicate invId=${invId} refund outcome=${outcome}`),
      (e) => console.error(`[robokassa-payment] duplicate invId=${invId} refund crashed:`, e instanceof Error ? e.message : String(e)),
    ));
    return activation.status;
  }

  // Письмо об успешной оплате — через payment-confirmation, в фоне.
  const { data: userData, error: userErr } = await db.auth.admin.getUserById(shpUserId);
  if (userErr) console.warn('[robokassa-payment] getUserById failed:', userErr.message);
  const { data: prof } = await db.from('profiles').select('recurring_inv_id, billing_email').eq('user_id', shpUserId).maybeSingle();
  const userEmail = contactEmail(userData?.user?.email, prof?.billing_email);
  if (userEmail && activation.status === 'activated') {
    runInBackground(
      fetch(`${supabaseUrl}/functions/v1/payment-confirmation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${serviceKey}` },
        body: JSON.stringify({
          user_email: userEmail,
          transaction_id: invId,
          amount: outSum,
          plan: shpPlan === 'pro_annual' ? 'pro_yearly' : shpPlan === 'pro' ? 'pro_monthly' : 'lifetime',
          plan_expires_at: activation.plan_expires_at ?? undefined,
          auto_renew: Boolean(prof?.recurring_inv_id),
        }),
      }).then((r) => {
        if (!r.ok) console.warn('[robokassa-payment] payment-confirmation status', r.status);
      }).catch((e) => console.warn('[robokassa-payment] payment-confirmation error:', e instanceof Error ? e.message : String(e))),
    );
  }

  return activation.status;
}

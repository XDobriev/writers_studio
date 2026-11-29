// supabase/functions/billing-scheduler/index.ts
//
// Ежедневный биллинг. Запуск: pg_cron 06:00 UTC (20261022000900_cron_billing_retention.sql),
// резерв — ручной GitHub workflow. Bearer = SCHEDULER_SECRET. Деплой: --no-verify-jwt.
//
// Сверяем неопределённые дочерние операции через OpStateExt, включая четвёртую попытку.
// Затем отправляем напоминания и инициируем списания (до 4 попыток с паузой).
// Просроченный доступ понижаем только после допустимых попыток и сверки платежей.
//   Отказ банка (State 10 по прошлому счёту) — письмо «не удалось продлить, оплатите новой
//      картой» один раз на период (G-6, claim_billing_failure_notice). Не-OK от Recurring —
//      не отказ банка: банк отвечает уже после создания операции (OK = создана, до часа
//      ожидания, затем State 10 — docs recurring-payments, поддержка 23 и 25.10.2026).
//      Это ошибка запроса на нашей стороне — только audit recurring_charge_failed.
//
// Ответ содержит только счётчики (без user_id и ответов Робокассы).
//
// Подпись child-платежа: MerchantLogin:OutSum:InvId:Receipt(raw JSON):Password1:Shp_plan=…:Shp_user_id=…
// PreviousInvoiceID в подпись не входит.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { escapeHtml, md5hex, timingSafeEqual } from '../_shared/crypto.ts';
import { SYSTEM_ADMIN_ID, bearer, json } from '../_shared/http.ts';
import { contactEmail, sendEmail } from '../_shared/email.ts';
import { DESCRIPTIONS, formatRubles, planForInterval, priceFor, type BillingInterval } from '../_shared/pricing.ts';
import { buildReceipt, fetchOpState, newInvId } from '../_shared/robokassa.ts';
import { isDeclined, retryDecision } from '../_shared/billingRetry.ts';
import { activateRobokassaPayment } from '../_shared/activateRobokassaPayment.ts';
import { reconcileCustomerRefunds } from '../_shared/customerRefund.ts';
import { billingFailureEmail } from '../_shared/billingFailureEmail.ts';

const RECURRING_URL = 'https://auth.robokassa.ru/Merchant/Recurring';
const MAX_ATTEMPTS = 4;

type DueRow = {
  user_id: string;
  email: string | null;
  billing_email: string | null;
  plan_expires_at: string;
  recurring_inv_id: string;
  grandfathered: boolean;
  plan_interval: BillingInterval;
  pending_inv_id: string | null;
  renewal_amount: number | null;
};

type ReconciliationRow = Pick<DueRow, 'user_id' | 'email' | 'billing_email'> & {
  plan_expires_at: string | null;
  inv_id: string;
  plan: 'pro' | 'pro_annual';
  amount: number;
  can_retry: boolean;
};

type ReminderRow = {
  user_id: string;
  email: string | null;
  billing_email: string | null;
  plan_expires_at: string;
  plan_interval: BillingInterval;
  grandfathered: boolean;
  renewal_amount: number | null;
};

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow' });
}

function reminderEmail(r: ReminderRow): { subject: string; html: string; plaintext: string } {
  const sum = formatRubles(Number(r.renewal_amount ?? priceFor(planForInterval(r.plan_interval), r.grandfathered)));
  const period = r.plan_interval === 'annual' ? 'год' : 'месяц';
  const date = fmtDate(r.plan_expires_at);
  const lines = [
    `${date} подписка Pro продлится автоматически: спишем ${sum} за следующий ${period} с карты, которой вы оплачивали подписку.`,
    'Если продлевать не нужно — отмените автопродление в «Настройки → Подписка» до этой даты. Доступ сохранится до конца оплаченного периода.',
  ];
  return {
    subject: `Подписка Pro продлится ${date}`,
    html: `<!DOCTYPE html><html lang="ru"><head><meta charset="UTF-8"></head>
<body style="font-family:Georgia,serif;max-width:600px;margin:0 auto;padding:40px 20px;color:#1a1a1a;background:#fff;">
  ${lines.map((l) => `<p style="margin:0 0 20px;font-size:16px;line-height:1.6;">${escapeHtml(l)}</p>`).join('\n  ')}
  <p style="margin:0 0 20px;"><a href="https://avtorstudio.com/books" style="color:#a0522d;">Открыть студию</a></p>
  <p style="margin:0;font-size:13px;color:#666;">Вопросы — support@avtorstudio.com. Условия — avtorstudio.com/offer</p>
</body></html>`,
    plaintext: [...lines, '', 'Открыть студию: https://avtorstudio.com/books', 'Вопросы: support@avtorstudio.com'].join('\n'),
  };
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'method not allowed' });

  const merchantLogin   = Deno.env.get('ROBOKASSA_MERCHANT_LOGIN');
  const supabaseUrl     = Deno.env.get('SUPABASE_URL');
  const serviceKey      = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const schedulerSecret = Deno.env.get('SCHEDULER_SECRET');
  const isTestMode      = Deno.env.get('ROBOKASSA_IS_TEST') === 'true';
  const password1 = (isTestMode ? Deno.env.get('ROBOKASSA_TEST_PASSWORD1') : Deno.env.get('ROBOKASSA_PASSWORD1'))?.trim();
  const password2 = (isTestMode ? Deno.env.get('ROBOKASSA_TEST_PASSWORD2') : Deno.env.get('ROBOKASSA_PASSWORD2'))?.trim();

  if (!merchantLogin || !supabaseUrl || !serviceKey || !password1 || !schedulerSecret) {
    console.error('[billing-scheduler] missing env');
    return json(500, { error: 'server misconfigured' });
  }

  const token = bearer(req);
  if (!token || !timingSafeEqual(token, schedulerSecret)) return json(401, { error: 'unauthorized' });

  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const audit = async (action: string, userId: string, payload: Record<string, unknown>) => {
    const { error } = await db.from('admin_audit_log').insert({
      admin_id: SYSTEM_ADMIN_ID, admin_email: 'system', action, target_user_id: userId, payload,
    });
    if (error) console.error(`[billing-scheduler] audit ${action} failed:`, error.message);
  };

  const counts = {
    downgraded: 0, reminders_sent: 0, reminders_failed: 0, due: 0, charged: 0, failed: 0, skipped: 0, failure_notices: 0,
  };

  // G-6: «не удалось продлить» — один раз на период, только при отказе банка (State 10).
  const notifyFailure = async (p: Pick<DueRow, 'user_id' | 'email' | 'billing_email' | 'plan_expires_at'>) => {
    const to = contactEmail(p.email, p.billing_email);
    if (!to) return;
    const { data: claimed, error: claimErr } = await db.rpc('claim_billing_failure_notice', {
      p_user_id: p.user_id, p_expiry: p.plan_expires_at,
    });
    if (claimErr) console.error('[billing-scheduler] failure notice claim failed:', claimErr.message);
    if (claimErr || !claimed) return;
    const sent = await sendEmail({ to, ...billingFailureEmail(p.plan_expires_at) });
    if (sent.ok) {
      counts.failure_notices++;
      await audit('billing_failure_notified', p.user_id, { plan_expires_at: p.plan_expires_at });
      return;
    }
    console.error('[billing-scheduler] failure notice send failed:', sent.error);
    const { error } = await db.rpc('release_billing_failure_notice', { p_user_id: p.user_id, p_expiry: p.plan_expires_at });
    if (error) console.error('[billing-scheduler] failure notice release failed:', error.message);
  };

  const downgrade = async (maxAttempts: number) => {
    const { data, error } = await db.rpc('downgrade_expired_subscriptions', { p_max_attempts: maxAttempts });
    if (error) console.error('[billing-scheduler] downgrade failed:', error.message);
    else counts.downgraded = Array.isArray(data) ? data.length : 0;
  };

  await reconcileCustomerRefunds(db);

  const { data: flagRow, error: flagErr } = await db
    .from('feature_flags').select('enabled').eq('key', 'recurring_billing_enabled').maybeSingle();
  if (flagErr) {
    console.error('[billing-scheduler] flag read failed:', flagErr.message);
    return json(500, { error: 'db error', ...counts });
  }

  const { data: pending, error: pendingErr } = await db.rpc('get_recurring_reconciliation_due');
  if (pendingErr) {
    console.error('[billing-scheduler] reconciliation query failed:', pendingErr.message);
    return json(500, { error: 'db error', ...counts });
  }

  const reconcilePayment = async (payment: ReconciliationRow, password2: string) => {
    const state = await fetchOpState(merchantLogin, payment.inv_id, password2);
    const verdict = retryDecision(state);
    if (verdict === 'charge') {
      if (flagRow?.enabled && payment.can_retry && payment.plan_expires_at && isDeclined(state)) {
        await notifyFailure({ ...payment, plan_expires_at: payment.plan_expires_at });
      }
      const { error } = await db.from('payments').update({ retry_safe_at: new Date().toISOString() })
        .eq('inv_id', payment.inv_id).is('confirmed_at', null);
      if (error) console.error('[billing-scheduler] reconciliation update failed:', error.message);
      else return;
    } else if (verdict === 'paid') {
      try {
        const status = await activateRobokassaPayment(db,
          { invId: payment.inv_id, userId: payment.user_id, plan: payment.plan,
            outSum: String(payment.amount), knownOpKey: state?.opKey ?? null },
          { supabaseUrl, serviceKey, merchantLogin, password2 },
        );
        if (status !== 'duplicate') {
          await audit('recurring_paid_webhook_missing', payment.user_id, { inv_id: payment.inv_id, status });
        }
        return;
      } catch (error) {
        console.error('[billing-scheduler] recurring reconciliation failed:', error);
        counts.failed++;
      }
    } else if (verdict === 'postpone') {
      console.warn(`[billing-scheduler] OpStateExt unavailable for pending ${payment.inv_id}, retry postponed`);
    }
      const { error } = await db.from('payments').update({ recurring_checked_at: new Date().toISOString() })
      .eq('inv_id', payment.inv_id).is('confirmed_at', null);
    if (error) console.error('[billing-scheduler] reconciliation poll marker failed:', error.message);
  };

  const reconciliation = (pending ?? []) as ReconciliationRow[];
  if (password2) {
    for (let i = 0; i < reconciliation.length; i += 6) {
      const results = await Promise.allSettled(reconciliation.slice(i, i + 6).map(payment => reconcilePayment(payment, password2)));
      for (const result of results) {
        if (result.status === 'rejected') console.error('[billing-scheduler] reconciliation failed:', result.reason);
      }
    }
  }

  if (!flagRow?.enabled) {
    await downgrade(0);
    console.log('[billing-scheduler] recurring_billing_enabled=false, charges and reminders skipped');
    return json(200, { ...counts, recurring_disabled: true });
  }

  // 3. Напоминания.
  const { data: reminders, error: remErr } = await db.rpc('get_renewal_reminders_due');
  if (remErr) console.error('[billing-scheduler] reminders query failed:', remErr.message);
  for (const r of (reminders ?? []) as ReminderRow[]) {
    const to = contactEmail(r.email, r.billing_email);
    if (!to) continue;
    const reminderTerms = {
      p_user_id: r.user_id, p_expiry: r.plan_expires_at,
      p_expected_interval: r.plan_interval, p_expected_amount: r.renewal_amount ?? null,
    };
    const { data: claimed, error: claimErr } = await db.rpc('claim_renewal_reminder', reminderTerms);
    if (claimErr || !claimed) continue;
    const sent = await sendEmail({ to, ...reminderEmail(r) });
    if (sent.ok) {
      counts.reminders_sent++;
    } else {
      counts.reminders_failed++;
      console.error('[billing-scheduler] reminder send failed:', sent.error);
      const { error } = await db.rpc('release_renewal_reminder', reminderTerms);
      if (error) console.error('[billing-scheduler] reminder release failed:', error.message);
    }
  }

  // 4. Списания.
  const { data: dueRows, error: dueErr } = await db.rpc('get_billing_due', { p_max_attempts: MAX_ATTEMPTS });
  if (dueErr) {
    console.error('[billing-scheduler] billing_due query failed:', dueErr.message);
    return json(500, { error: 'db error', ...counts });
  }
  const rows = (dueRows ?? []) as DueRow[];
  counts.due = rows.length;

  for (const [i, p] of rows.entries()) {
    if (p.pending_inv_id) {
      counts.skipped++;
      continue;
    }

    const { data: attempt, error: claimErr } = await db.rpc('claim_billing_attempt', {
      p_user_id: p.user_id, p_expiry: p.plan_expires_at, p_max_attempts: MAX_ATTEMPTS,
      p_expected_interval: p.plan_interval, p_expected_amount: p.renewal_amount ?? null,
    });
    if (claimErr) {
      counts.failed++;
      console.error('[billing-scheduler] claim failed:', claimErr.message);
      continue;
    }
    if (attempt === null || attempt === undefined) {
      counts.skipped++;
      continue;
    }

    const interval: BillingInterval = p.plan_interval === 'annual' ? 'annual' : 'monthly';
    const shpPlan = planForInterval(interval);
    // BILLING_TEST_AMOUNT — только в тест-режиме.
    const renewalPrice = p.renewal_amount == null ? priceFor(shpPlan, p.grandfathered) : Number(p.renewal_amount).toFixed(2);
    const outSum = (isTestMode ? Deno.env.get('BILLING_TEST_AMOUNT') : null) ?? renewalPrice;
    const description = DESCRIPTIONS[shpPlan];
    const invId = newInvId(i);
    const receipt = buildReceipt(description, outSum, contactEmail(p.email, p.billing_email));

    const { error: payErr } = await db.from('payments').insert({
      inv_id: invId, user_id: p.user_id, amount: parseFloat(outSum), plan: shpPlan, source: 'recurring',
      for_expiry: p.plan_expires_at,
    });
    if (payErr) {
      counts.failed++;
      console.error('[billing-scheduler] payments insert failed:', payErr.message);
      await audit('recurring_charge_failed', p.user_id, { inv_id: invId, attempt, reason: 'payments_insert_failed' });
      continue;
    }

    const signature = md5hex(`${merchantLogin}:${outSum}:${invId}:${receipt.json}:${password1}:Shp_plan=${shpPlan}:Shp_user_id=${p.user_id}`);
    const body = new URLSearchParams({
      MerchantLogin:     merchantLogin,
      InvId:             invId,
      OutSum:            outSum,
      Description:       description,
      PreviousInvoiceID: p.recurring_inv_id,
      SignatureValue:    signature,
      IsTest:            isTestMode ? '1' : '0',
      Shp_plan:          shpPlan,
      Shp_user_id:       p.user_id,
    });

    try {
      const resp = await fetch(RECURRING_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `${body.toString()}&Receipt=${receipt.encoded}`,
      });
      const respText = (await resp.text()).slice(0, 300);
      if (!resp.ok || !respText.startsWith('OK')) {
        counts.failed++;
        await audit('recurring_charge_failed', p.user_id, { inv_id: invId, attempt, response: respText });
        continue;
      }
      counts.charged++;
      await audit('recurring_charge_initiated', p.user_id, {
        inv_id: invId, amount: outSum, previous_inv_id: p.recurring_inv_id, plan_interval: interval, attempt,
      });
    } catch (e) {
      counts.failed++;
      const msg = e instanceof Error ? e.message : String(e);
      await audit('recurring_charge_failed', p.user_id, { inv_id: invId, attempt, error: msg });
    }
  }

  await downgrade(MAX_ATTEMPTS);
  console.log('[billing-scheduler] done', JSON.stringify(counts));
  return json(200, counts);
});

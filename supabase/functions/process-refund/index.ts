// supabase/functions/process-refund/index.ts
//
// Возврат выбранного Pro-платежа пользователя (14 дней). Bearer пользователя, verify_jwt: true.
//   * только подтверждённые платежи (confirmed_at IS NOT NULL) — пред-созданные
//     pending-строки scheduler'а / create-payment-url не выбираются; дубли автосписания
//     (duplicate_reason, L-8) тоже: их возвращает robokassa-webhook без apply_refund;
//   * claim-first refunded_at до вызова Робокассы (двойной возврат невозможен);
//   * после одобрения — public.apply_refund: снимается ровно оплаченный этим платежом
//     период (если оплачен и следующий — Pro остаётся до новой даты), рекуррент
//     закрывается (recurring_inv_id = NULL), ранняя цена сгорает.
//   * ответ NotEnoughOperationFunds или неопределённый результат отправляется на сверку:
//     claim остаётся, автопродление отключается до решения по операции, доступ сохраняется;
//
//   * Refund error 8401 — на балансе магазина нет всей суммы возврата: claim снимается
//     (пользователь повторит после пополнения), audit refund_balance_insufficient,
//     уведомление владельцу в Telegram;
//   * статус 'processing' после 20 с поллинга считается успехом (Робокасса приняла заявку);
//     отмену такой заявки позже нужно сверять вручную (см. отчёт).
//
// Secrets: ROBOKASSA_PASSWORD3, ROBOKASSA_MERCHANT_LOGIN, ROBOKASSA_PASSWORD2 (fallback OpKey).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { SYSTEM_ADMIN_ID, bearer, corsHeaders, json } from '../_shared/http.ts';
import { fetchOpKey } from '../_shared/robokassa.ts';
import { createRefund, pollRefundState } from '../_shared/refund.ts';
import { notifyOwner } from '../_shared/telegram.ts';

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json(405, { error: 'method not allowed' }, cors);

  const supabaseUrl   = Deno.env.get('SUPABASE_URL');
  const serviceKey    = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const password3     = Deno.env.get('ROBOKASSA_PASSWORD3')?.trim();
  const merchantLogin = Deno.env.get('ROBOKASSA_MERCHANT_LOGIN');
  const isTest        = Deno.env.get('ROBOKASSA_IS_TEST') === 'true';
  const password2     = (isTest ? Deno.env.get('ROBOKASSA_TEST_PASSWORD2') : Deno.env.get('ROBOKASSA_PASSWORD2'))?.trim();

  if (!supabaseUrl || !serviceKey || !password3) {
    console.error('[process-refund] missing env');
    return json(500, { error: 'server misconfigured' }, cors);
  }

  const token = bearer(req);
  if (!token) return json(401, { error: 'missing auth' }, cors);

  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const { data: { user }, error: userError } = await db.auth.getUser(token);
  if (userError || !user) return json(401, { error: 'invalid token' }, cors);

  const body = await req.json().catch(() => null);
  const paymentId: unknown = body?.payment_id;
  if (typeof paymentId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(paymentId)) {
    return json(400, { error: 'payment_id_required' }, cors);
  }

  const findPayment = () => db.from('payments')
    .select('id, inv_id, op_key, amount, plan, confirmed_at, duplicate_reason, refunded_at, refund_request_id, refund_review_reason')
    .eq('user_id', user.id)
    .eq('id', paymentId)
    .maybeSingle();

  const refundStatus = (payment: { refund_request_id: string | null; refund_review_reason: string | null } | null) => {
    if (payment?.refund_request_id) {
      return json(200, { success: true, status: 'accepted', already_processed: true,
        profile_updated: !payment.refund_review_reason }, cors);
    }
    const error = payment?.refund_review_reason === 'already_created' ? 'refund_already_created'
      : payment?.refund_review_reason ? 'refund_needs_review' : 'refund_already_processing';
    return json(409, { error }, cors);
  };

  const { data: payment, error: payErr } = await findPayment();
  if (payErr) {
    console.error('[process-refund] payments query failed:', payErr.message);
    return json(500, { error: 'db error' }, cors);
  }
  if (!payment || !payment.confirmed_at || payment.duplicate_reason) {
    return json(422, { error: 'refund_not_eligible' }, cors);
  }
  if (payment.plan === 'lifetime') return json(403, { error: 'lifetime_non_refundable' }, cors);
  if (payment.refunded_at) return refundStatus(payment);

  const { data: profile, error: profileErr } = await db.from('profiles').select('plan').eq('user_id', user.id).single();
  if (profileErr) return json(500, { error: 'db error' }, cors);
  if (profile?.plan === 'lifetime') return json(403, { error: 'lifetime_non_refundable' }, cors);

  const cutoff = Date.now() - 14 * 24 * 60 * 60 * 1000;
  if (!['pro', 'pro_annual'].includes(payment.plan) || new Date(payment.confirmed_at).getTime() < cutoff) {
    return json(422, { error: 'refund_not_eligible' }, cors);
  }

  let opKey = payment.op_key as string | null;
  if (!opKey && merchantLogin && password2) {
    opKey = await fetchOpKey(merchantLogin, payment.inv_id, password2, 1);
    if (opKey) {
      const { error } = await db.from('payments').update({ op_key: opKey }).eq('id', payment.id);
      if (error) console.error('[process-refund] op_key save failed:', error.message);
    }
  }
  if (!opKey) return json(422, { error: 'op_key_missing' }, cors);

  const { data: claimedRefund, error: claimErr } = await db.from('payments')
    .update({ refunded_at: new Date().toISOString() })
    .eq('id', payment.id)
    .is('refunded_at', null)
    .select('id');
  if (claimErr) {
    console.error('[process-refund] refund claim failed:', claimErr.message);
    return json(500, { error: 'db error' }, cors);
  }
  if (!claimedRefund?.length) {
    const { data: existing, error } = await findPayment();
    if (error) return json(500, { error: 'db error' }, cors);
    return refundStatus(existing);
  }

  const releaseRefundClaim = async () => {
    const { error } = await db.from('payments').update({ refunded_at: null }).eq('id', payment.id);
    if (error) console.error('[process-refund] refund claim rollback failed:', error.message);
  };

  const requireReview = async (reason: 'already_created' | 'provider_unknown' | 'apply_failed', requestId?: string) => {
    const { error: markErr } = await db.from('payments')
      .update({ refund_review_reason: reason, ...(requestId ? { refund_request_id: requestId } : {}) })
      .eq('id', payment.id);
    if (markErr) console.error('[process-refund] refund review marker failed:', markErr.message);
    const { data: stopped, error: stopErr } = await db.from('profiles')
      .update({ cancel_at_period_end: true })
      .eq('user_id', user.id)
      .select('user_id');
    if (stopErr) console.error('[process-refund] stop renewal failed:', stopErr.message);
    const renewalStopped = Boolean(stopped?.length);
    const { error: auditErr } = await db.from('admin_audit_log').insert({
      admin_id: SYSTEM_ADMIN_ID,
      admin_email: 'system',
      action: 'refund_needs_review',
      target_user_id: user.id,
      payload: { inv_id: payment.inv_id, reason, renewal_stopped: renewalStopped, request_id: requestId },
    });
    if (auditErr) console.error('[process-refund] audit failed:', auditErr.message);
    await notifyOwner(`Возврат требует сверки в ЛК Робокассы. Счёт: ${payment.inv_id}. Причина: ${reason}.`);
    return renewalStopped;
  };

  let requestId: string;
  try {
    const result = await createRefund(opKey, password3);
    if (result.kind === 'already_created') {
      const renewalStopped = await requireReview('already_created');
      return json(409, { error: 'refund_already_created', renewal_stopped: renewalStopped }, cors);
    }
    if (result.kind === 'insufficient_balance') {
      console.error(`[process-refund] Refund error 8401 (balance) inv=${payment.inv_id} amount=${payment.amount}`);
      await releaseRefundClaim();
      const { error: auditErr } = await db.from('admin_audit_log').insert({
        admin_id: SYSTEM_ADMIN_ID,
        admin_email: 'system',
        action: 'refund_balance_insufficient',
        target_user_id: user.id,
        payload: { inv_id: payment.inv_id, amount: payment.amount },
      });
      if (auditErr) console.error('[process-refund] audit failed:', auditErr.message);
      await notifyOwner(`Возврат не прошёл: на балансе Робокассы меньше ${payment.amount} ₽ (inv=${payment.inv_id}). Пополнить баланс — пользователь повторит.`);
      return json(503, { error: 'refund_balance_insufficient' }, cors);
    }
    if (result.kind === 'rejected') {
      await releaseRefundClaim();
      return json(502, { error: 'robokassa_error' }, cors);
    }
    requestId = result.requestId;
  } catch (e) {
    console.error('[process-refund] Robokassa fetch failed:', e instanceof Error ? e.message : String(e));
    // Запрос мог дойти до провайдера до сетевого сбоя.
    const renewalStopped = await requireReview('provider_unknown');
    return json(409, { error: 'refund_needs_review', renewal_stopped: renewalStopped }, cors);
  }

  const label = await pollRefundState(requestId);
  if (label === 'canceled') {
    console.error(`[process-refund] refund canceled requestId=${requestId}`);
    await releaseRefundClaim();
    return json(502, { error: 'refund_canceled' }, cors);
  }

  const { data: applied, error: applyErr } = await db.rpc('apply_refund', { p_payment_id: payment.id, p_request_id: requestId });
  if (applyErr) {
    // Деньги уже возвращаются — claim не откатываем, профиль поправит админ.
    console.error(`[process-refund] apply_refund failed requestId=${requestId}:`, applyErr.message);
    const renewalStopped = await requireReview('apply_failed', requestId);
    return json(200, { success: true, status: label, profile_updated: false, renewal_stopped: renewalStopped }, cors);
  }

  console.log(`[process-refund] refund ok inv=${payment.inv_id} status=${label}`);
  return json(200, { success: true, status: label, ...(applied ?? {}) }, cors);
});

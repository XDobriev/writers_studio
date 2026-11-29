// Подтверждение и сверка возврата выбранного Pro-платежа (14 дней).
// PUT: старый обработчик, который сам выбирал счёт, принимал только POST.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { SYSTEM_ADMIN_ID, bearer, corsHeaders, json } from '../_shared/http.ts';
import { fetchOpKey } from '../_shared/robokassa.ts';
import { createRefund } from '../_shared/refund.ts';
import { flagCustomerRefund, settleCustomerRefund } from '../_shared/customerRefund.ts';
import { notifyOwner } from '../_shared/telegram.ts';

Deno.serve(async (req) => {
  const cors = { ...corsHeaders(req), 'Access-Control-Allow-Methods': 'PUT, OPTIONS' };
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'PUT') return json(405, { error: 'method not allowed' }, cors);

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
    .select('id, inv_id, op_key, amount, user_id, refunded_at, refund_request_id, refund_review_reason, refund_finalized_at, refund_claimed_expiry, refund_claimed_mandate')
    .eq('user_id', user.id)
    .eq('id', paymentId)
    .maybeSingle();

  const settle = async (requestId: string, tries = 1, delayMs = 0) => {
    const result = await settleCustomerRefund(db, paymentId, requestId, tries, delayMs);
    return result.status === 'canceled'
      ? json(502, { error: 'refund_canceled' }, cors)
      : json(200, { success: true, ...result }, cors);
  };

  const { data: claimed, error: claimError } = await db.rpc('claim_customer_refund', {
    p_user_id: user.id, p_payment_id: paymentId,
  });
  if (claimError) {
    console.error('[process-refund] claim failed:', claimError.message);
    return json(500, { error: 'db error' }, cors);
  }
  if (claimed === 'lifetime_non_refundable') return json(403, { error: claimed }, cors);
  if (claimed === 'refund_payment_changed') return json(409, { error: claimed }, cors);
  if (claimed !== 'claimed' && claimed !== 'existing') return json(422, { error: 'refund_not_eligible' }, cors);

  const { data: payment, error: payError } = await findPayment();
  if (payError || !payment?.refunded_at) return json(500, { error: 'db error' }, cors);
  if (claimed === 'existing') {
    if (payment.refund_finalized_at) {
      return json(200, { success: true, status: 'accepted', already_processed: true,
        profile_updated: !payment.refund_review_reason }, cors);
    }
    if (payment.refund_request_id) return settle(payment.refund_request_id);
    const error = payment.refund_review_reason === 'already_created' ? 'refund_already_created'
      : payment.refund_review_reason ? 'refund_needs_review' : 'refund_already_processing';
    return json(409, { error }, cors);
  }

  const releaseRefundClaim = async () => {
    const { error } = await db.from('payments').update({ refunded_at: null })
      .eq('id', payment.id).eq('refunded_at', payment.refunded_at).is('refund_request_id', null);
    if (error) console.error('[process-refund] refund claim rollback failed:', error.message);
  };
  let opKey = payment.op_key as string | null;
  if (!opKey && merchantLogin && password2) {
    opKey = await fetchOpKey(merchantLogin, payment.inv_id, password2, 1);
    if (opKey) {
      const { error } = await db.from('payments').update({ op_key: opKey }).eq('id', payment.id);
      if (error) console.error('[process-refund] op_key save failed:', error.message);
    }
  }
  if (!opKey) {
    await releaseRefundClaim();
    return json(422, { error: 'op_key_missing' }, cors);
  }

  let requestId: string;
  try {
    const result = await createRefund(opKey, password3);
    if (result.kind === 'already_created') {
      const renewalStopped = await flagCustomerRefund(db, payment, 'already_created');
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
    const renewalStopped = await flagCustomerRefund(db, payment, 'provider_unknown');
    return json(409, { error: 'refund_needs_review', renewal_stopped: renewalStopped }, cors);
  }

  const { data: stored, error: storeError } = await db.from('payments')
    .update({ refund_request_id: requestId, refund_review_reason: null })
    .eq('id', payment.id).eq('refunded_at', payment.refunded_at).is('refund_request_id', null).select('id');
  if (storeError || !stored?.length) {
    console.error('[process-refund] provider request could not be recorded:', storeError?.message);
    return json(503, { error: 'refund_already_processing' }, cors);
  }
  return settle(requestId, 4, 1500);
});

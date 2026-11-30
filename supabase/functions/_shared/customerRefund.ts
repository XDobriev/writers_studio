import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { SYSTEM_ADMIN_ID } from './http.ts';
import { pollRefundState } from './refund.ts';
import { notifyOwner } from './telegram.ts';

type RefundPayment = {
  id: string;
  user_id: string;
  inv_id: string;
  refunded_at: string;
  refund_request_id: string | null;
  refund_claimed_expiry: string | null;
  refund_claimed_mandate: string | null;
};

export async function flagCustomerRefund(
  db: SupabaseClient, payment: RefundPayment, reason: 'already_created' | 'provider_unknown',
): Promise<boolean> {
  const { data, error } = await db.from('payments').update({ refund_review_reason: reason })
    .eq('id', payment.id).eq('refunded_at', payment.refunded_at)
    .is('refund_request_id', null).is('refund_review_reason', null).select('id');
  if (error) console.error('[customer-refund] review marker failed:', error.message);
  if (error || !data?.length) return false;

  let renewalStopped = false;
  if (payment.refund_claimed_expiry && payment.refund_claimed_mandate) {
    const { data: stopped, error: stopError } = await db.from('profiles')
      .update({ cancel_at_period_end: true }).eq('user_id', payment.user_id)
      .eq('recurring_inv_id', payment.refund_claimed_mandate)
      .eq('plan_expires_at', payment.refund_claimed_expiry).eq('plan', 'pro').select('user_id');
    if (stopError) console.error('[customer-refund] stop renewal failed:', stopError.message);
    renewalStopped = Boolean(stopped?.length);
  }
  const { error: auditError } = await db.from('admin_audit_log').insert({
    admin_id: SYSTEM_ADMIN_ID, admin_email: 'system', action: 'refund_needs_review', target_user_id: payment.user_id,
    payload: { inv_id: payment.inv_id, reason, renewal_stopped: renewalStopped },
  });
  if (auditError) console.error('[customer-refund] review audit failed:', auditError.message);
  await notifyOwner(`Возврат требует сверки в ЛК Робокассы. Счёт ${payment.inv_id}. Причина ${reason}.`);
  return renewalStopped;
}

export async function settleCustomerRefund(
  db: SupabaseClient, paymentId: string, requestId: string, tries = 1, delayMs = 0,
): Promise<{ status: 'processing' | 'canceled' | 'finished'; profile_updated?: boolean; plan?: string; plan_expires_at?: string | null }> {
  const pending = async () => {
    const { error } = await db.from('payments').update({ refund_checked_at: new Date().toISOString() })
      .eq('id', paymentId).eq('refund_request_id', requestId).is('refund_finalized_at', null);
    if (error) console.error('[customer-refund] poll marker failed:', error.message);
    return { status: 'processing' as const, profile_updated: false };
  };
  const status = await pollRefundState(requestId, tries, delayMs);
  if (status === 'processing') return pending();
  if (status === 'canceled') {
    const { error } = await db.from('payments')
      .update({ refunded_at: null, refund_request_id: null, refund_review_reason: null, refund_checked_at: null })
      .eq('id', paymentId).eq('refund_request_id', requestId).is('refund_finalized_at', null);
    if (error) {
      console.error('[customer-refund] cancel update failed:', error.message);
      return pending();
    }
    return { status };
  }

  const { data, error } = await db.rpc('apply_refund', { p_payment_id: paymentId, p_request_id: requestId });
  if (error) {
    console.error('[customer-refund] apply failed:', error.message);
    return pending();
  }
  return { status, ...data };
}

export async function reconcileCustomerRefunds(db: SupabaseClient): Promise<void> {
  const { data, error } = await db.rpc('get_pending_customer_refunds');
  if (error) {
    console.error('[customer-refund] reconciliation query failed:', error.message);
    return;
  }
  const results = await Promise.allSettled(((data ?? []) as RefundPayment[]).map((payment) =>
    payment.refund_request_id
      ? settleCustomerRefund(db, payment.id, payment.refund_request_id)
      : flagCustomerRefund(db, payment, 'provider_unknown')
  ));
  for (const result of results) {
    if (result.status === 'rejected') console.error('[customer-refund] reconciliation failed:', result.reason);
  }
}

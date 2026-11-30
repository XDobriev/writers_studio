import { useState, useEffect, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from './supabase';
import { effectivePlan, getProfile, isRenewalFailed, isRenewalPending, isTrialActive } from './profiles';
import { QUERY_KEYS, useProfile } from './queries';
import type { BillingInterval } from './pricing';
import type { CancelReason } from './cancellations';

export type Plan = 'free' | 'pro' | 'lifetime';

export type AnnualRenewalTerms = { date: string; amount: number };
type LastPayment = { id: string; confirmed_at: string | null };

export interface UseSubscriptionResult {
  plan: Plan;
  planExpiresAt: string | null;
  planInterval: BillingInterval;
  annualRenewalAt: string | null;
  annualRenewalAmount: number | null;
  annualRenewalLoading: boolean;
  annualRenewalError: string | null;
  handleAnnualRenewal: (terms: AnnualRenewalTerms | null) => Promise<boolean>;
  isTrial: boolean;
  trialEndsAt: string | null;
  grandfathered: boolean;
  hasRecurring: boolean;
  renewalFailed: boolean;
  renewalPending: boolean;
  cancelAtPeriodEnd: boolean;
  planLoaded: boolean;
  lastProPayment: LastPayment | null;
  refundLoading: boolean;
  refundError: string | null;
  refundNotice: string | null;
  refundDone: boolean;
  refundPayment: LastPayment | null;
  openRefundConfirm: (payment: LastPayment) => void;
  closeRefundConfirm: () => void;
  handleRefund: () => Promise<void>;
  cancelLoading: boolean;
  cancelError: string | null;
  cancelConfirmOpen: boolean;
  setCancelConfirmOpen: (v: boolean) => void;
  handleCancel: (reason: CancelReason, comment: string) => Promise<void>;
  handleResume: () => Promise<boolean>;
}

export function useSubscription(userId: string | undefined, fetchPayments: boolean): UseSubscriptionResult {
  const queryClient = useQueryClient();
  const { data: profile } = useProfile(userId);
  const [plan, setPlan] = useState<Plan>('free');
  const [planExpiresAt, setPlanExpiresAt] = useState<string | null>(null);
  const [planInterval, setPlanInterval] = useState<BillingInterval>('monthly');
  const [annualRenewal, setAnnualRenewal] = useState<AnnualRenewalTerms | null>(null);
  const [annualRenewalLoading, setAnnualRenewalLoading] = useState(false);
  const [annualRenewalError, setAnnualRenewalError] = useState<string | null>(null);
  const [isTrial, setIsTrial] = useState(false);
  const [trialEndsAt, setTrialEndsAt] = useState<string | null>(null);
  const [grandfathered, setGrandfathered] = useState(false);
  const [hasRecurring, setHasRecurring] = useState(false);
  const [cancelAtPeriodEnd, setCancelAtPeriodEnd] = useState(false);
  const [renewalFailed, setRenewalFailed] = useState(false);
  const [renewalPending, setRenewalPending] = useState(false);
  const [planLoaded, setPlanLoaded] = useState(false);
  const [lastProPayment, setLastProPayment] = useState<LastPayment | null>(null);

  const [refundLoading, setRefundLoading] = useState(false);
  const [refundError, setRefundError] = useState<string | null>(null);
  const [refundNotice, setRefundNotice] = useState<string | null>(null);
  const [refundDone, setRefundDone] = useState(false);
  const [refundPayment, setRefundPayment] = useState<LastPayment | null>(null);

  const [cancelLoading, setCancelLoading] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);

  const applyProfile = useCallback((profile: Awaited<ReturnType<typeof getProfile>>) => {
    setPlan(effectivePlan(profile));
    setPlanExpiresAt(profile?.plan_expires_at ?? null);
    setPlanInterval(profile?.plan_interval === 'annual' ? 'annual' : 'monthly');
    setAnnualRenewal(profile?.annual_renewal_at && profile.annual_renewal_amount != null
      ? { date: profile.annual_renewal_at, amount: profile.annual_renewal_amount }
      : null);
    setIsTrial(isTrialActive(profile));
    setTrialEndsAt(profile?.trial_ends_at ?? null);
    setGrandfathered(profile?.grandfathered ?? false);
    setHasRecurring(Boolean(profile?.recurring_inv_id));
    setRenewalFailed(isRenewalFailed(profile));
    setRenewalPending(isRenewalPending(profile));
    setCancelAtPeriodEnd(profile?.cancel_at_period_end ?? false);
    setPlanLoaded(true);
  }, []);

  useEffect(() => {
    if (profile !== undefined) applyProfile(profile);
  }, [applyProfile, profile]);

  const fetchRefundPayment = useCallback(async () => {
    if (!userId) return null;
    const { data } = await supabase.from('payments')
      .select('id, confirmed_at')
      .eq('user_id', userId)
      .in('plan', ['pro', 'pro_annual'])
      .not('confirmed_at', 'is', null)
      .is('refunded_at', null)
      .is('duplicate_reason', null)
      .order('confirmed_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle();
    return data;
  }, [userId]);

  useEffect(() => {
    if (!fetchPayments) return;
    let mounted = true;
    void fetchRefundPayment().then(payment => { if (mounted) setLastProPayment(payment); });
    return () => { mounted = false; };
  }, [fetchPayments, fetchRefundPayment]);

  const handleRefund = async () => {
    if (!userId || !refundPayment || refundLoading) return;
    setRefundLoading(true);
    setRefundError(null);
    setRefundNotice(null);
    const refreshProfile = async () => {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.profile(userId) });
      try { applyProfile(await getProfile(userId)); }
      catch (e) { console.error('[useSubscription] refund profile refresh failed:', e); }
    };
    try {
      const { data, error } = await supabase.functions.invoke<{
        success: boolean; status?: string; plan?: Plan; plan_expires_at?: string | null;
        profile_updated?: boolean; renewal_stopped?: boolean;
      }>('process-refund', {
        method: 'PUT',
        body: { payment_id: refundPayment.id },
      });
      if (error) {
        let detail: { error?: string; renewal_stopped?: boolean } = {};
        try { detail = (await (error as unknown as { context: Response }).context.json()) ?? {}; } catch { /* ignore */ }
        const errCode = detail.error;
        if (errCode === 'op_key_missing') throw new Error('Возврат временно недоступен. Попробуйте через несколько минут.');
        if (errCode === 'refund_payment_changed') {
          setLastProPayment(await fetchRefundPayment());
          throw new Error('Доступный для возврата платёж изменился. Откройте подтверждение ещё раз.');
        }
        if (errCode === 'refund_not_eligible') throw new Error('Срок для возврата истёк.');
        if (errCode === 'lifetime_non_refundable') throw new Error('Lifetime-тариф не возвращается.');
        if (errCode === 'refund_balance_insufficient') throw new Error('Сейчас оформить возврат не получилось по техническим причинам. Мы уже получили уведомление и всё исправим. Попробуйте ещё раз завтра или напишите в поддержку.');
        if (errCode === 'refund_already_processing') throw new Error('Возврат по этому платежу уже обрабатывается.');
        if (errCode === 'refund_already_created' || errCode === 'refund_needs_review') {
          setLastProPayment(null);
          if (detail.renewal_stopped) setCancelAtPeriodEnd(true);
          await refreshProfile();
          const renewal = detail.renewal_stopped ? ' Автопродление отключено.' : '';
          throw new Error('Возврат по этому платежу проверяется.' + renewal);
        }
        throw new Error('Ошибка оформления возврата. Обратитесь в поддержку.');
      }
      if (!data?.success) throw new Error('Не удалось подтвердить запрос возврата.');
      if (data.status === 'processing') setRefundNotice('Заявка принята. Проверяем статус возврата.');
      else if (data.profile_updated === false) setRefundNotice('Возврат подтверждён. Остаток подписки проверяется.');

      if (data.plan && data.profile_updated !== false) {
        setPlan(data.plan);
        setPlanExpiresAt(data.plan_expires_at ?? null);
        if (data.plan !== 'lifetime') {
          setHasRecurring(false);
          setGrandfathered(false);
          setCancelAtPeriodEnd(false);
          setRenewalFailed(false);
          setRenewalPending(false);
        }
      }
      if (data.renewal_stopped) setCancelAtPeriodEnd(true);
      setLastProPayment(null);
      setRefundDone(true);
      await refreshProfile();
    } catch (e) {
      setRefundError(e instanceof Error ? e.message : 'Ошибка возврата');
    } finally {
      setRefundLoading(false);
      setRefundPayment(null);
    }
  };

  const handleAnnualRenewal = async (terms: AnnualRenewalTerms | null): Promise<boolean> => {
    const renewalAt = terms?.date ?? planExpiresAt;
    if (!userId || !renewalAt || annualRenewalLoading) return false;
    setAnnualRenewalLoading(true);
    setAnnualRenewalError(null);
    try {
      const { data, error } = await supabase.functions.invoke<
        { status: 'scheduled'; renewal_at: string; amount: number } | { status: 'cancelled' }
      >('schedule-annual-renewal', {
        body: { amount: terms?.amount ?? null, renewal_at: renewalAt, consent: terms !== null },
      });
      if (error) {
        let code: string | undefined;
        try { code = (await (error as unknown as { context: Response }).context.json())?.error; } catch { /* ignore */ }
        if (code === 'renewal_started') throw new Error('Списание уже началось.');
        if (code === 'not_eligible' || code === 'terms_changed') {
          try { applyProfile(await getProfile(userId)); } catch { /* текущее состояние остаётся доступным */ }
          throw new Error('Условия продления изменились. Проверьте дату и сумму перехода.');
        }
      }
      if (error || !data) throw new Error('Не удалось изменить период продления. Попробуйте ещё раз.');
      setAnnualRenewal(data.status === 'scheduled' ? { date: data.renewal_at, amount: data.amount } : null);
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.profile(userId) });
      return true;
    } catch (e) {
      setAnnualRenewalError(e instanceof Error ? e.message : 'Не удалось изменить период продления.');
      return false;
    } finally {
      setAnnualRenewalLoading(false);
    }
  };

  /** true — сервер подтвердил переключение. Вызывающему нужен исход, а не только setState. */
  const invokeCancelToggle = async (resume: boolean, body?: { reason: CancelReason; comment: string }): Promise<boolean> => {
    setCancelLoading(true);
    setCancelError(null);
    try {
      const url = resume ? 'cancel-subscription?resume=true' : 'cancel-subscription';
      const { data, error } = await supabase.functions.invoke(url, body ? { body } : undefined);
      if (error) {
        let errCode: string | undefined;
        try { errCode = ((await (error as unknown as { context: Response }).context.json()) as { error?: string }).error; } catch { /* ignore */ }
        if (errCode === 'no_recurring') throw new Error('У вашей подписки нет автопродления.');
        throw new Error(resume ? 'Не удалось возобновить подписку.' : 'Не удалось отменить подписку.');
      }
      const expiresAt = (data as { expires_at?: string })?.expires_at ?? null;
      setCancelAtPeriodEnd(!resume);
      if (!resume) {
        setAnnualRenewal(null);
        setRenewalPending(false);
      }
      if (userId) void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.profile(userId) });
      if (expiresAt) setPlanExpiresAt(expiresAt);
      return true;
    } catch (e) {
      setCancelError(e instanceof Error ? e.message : 'Ошибка');
      return false;
    } finally {
      setCancelLoading(false);
      setCancelConfirmOpen(false);
    }
  };

  // Причину отмены пишет cancel-subscription (service role) только после успешной отмены:
  // клиентский INSERT в cancellation_reasons отозван (20261022000100).
  const handleCancel = async (reason: CancelReason, comment: string) => {
    await invokeCancelToggle(false, { reason, comment: comment.trim().slice(0, 2000) });
  };

  const handleResume = () => invokeCancelToggle(true);

  return {
    plan, planExpiresAt, planInterval,
    annualRenewalAt: annualRenewal?.date ?? null, annualRenewalAmount: annualRenewal?.amount ?? null,
    annualRenewalLoading, annualRenewalError, handleAnnualRenewal,
    isTrial, trialEndsAt, grandfathered, hasRecurring, cancelAtPeriodEnd, renewalFailed, renewalPending, planLoaded,
    lastProPayment, refundLoading, refundError, refundNotice, refundDone,
    refundPayment,
    openRefundConfirm: setRefundPayment, closeRefundConfirm: () => setRefundPayment(null), handleRefund,
    cancelLoading, cancelError, cancelConfirmOpen, setCancelConfirmOpen,
    handleCancel, handleResume,
  };
}
